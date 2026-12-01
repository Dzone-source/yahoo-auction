// Sao lưu toàn bộ mã nguồn + cơ sở dữ liệu thành một file .tar.gz, tải lên Google Drive theo lịch admin chọn.
// Kết nối Google Drive bằng OAuth (quyền drive.file: chỉ thấy file do website tạo ra).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { query, one, getPool, getSettings, getRawSetting, setSetting } from './db.js';
import { HttpError, requireAdmin } from './auth.js';
import { encrypt, decrypt, hasSecretKey } from './crypto.js';
import { notifyAdmins } from './notify.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const APP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Thư mục mã nguồn đầy đủ (docker-compose gắn thư mục dự án vào đây, chỉ đọc). Không có thì dùng mã trong container.
const sourceDir = () => process.env.BACKUP_SOURCE_DIR || (fs.existsSync('/app/source/package.json') ? '/app/source' : APP_DIR);
const OAUTH_BASE = () => process.env.GOOGLE_OAUTH_BASE || 'https://oauth2.googleapis.com';
const AUTH_URL = () => process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const API_BASE = () => process.env.GOOGLE_API_BASE || 'https://www.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file openid email';
const FOLDER_NAME = 'Đấu Giá Nhật – Sao lưu';
export const SCHEDULES = ['off', 'every6h', 'every12h', 'daily', 'weekly'];
// Không đưa vào bản sao lưu: thư viện cài lại được, dữ liệu tạm, file bí mật (trừ khi admin chọn kèm .env).
const EXCLUDES = ['node_modules', '.git', './data', '*.log', '.DS_Store'];

// ---- Cấu hình ---------------------------------------------------------------------------------
export async function backupConfig() {
  const s = await getSettings();
  const raw = async (k, d = '') => (await getRawSetting(k)) ?? d;
  return {
    clientId: await raw('gdrive_client_id'),
    clientSecretSet: !!(await raw('gdrive_client_secret_enc')),
    connected: !!(await raw('gdrive_refresh_enc')),
    account: await raw('gdrive_account'),
    folderId: await raw('gdrive_folder_id'),
    schedule: SCHEDULES.includes(await raw('backup_schedule')) ? await raw('backup_schedule') : 'off',
    time: /^\d{2}:\d{2}$/.test(await raw('backup_time')) ? await raw('backup_time') : '03:00',
    weekday: Math.min(6, Math.max(0, Number(await raw('backup_weekday', '0')) || 0)),
    keep: Math.min(365, Math.max(1, Number(await raw('backup_keep', '14')) || 14)),
    includeEnv: (await raw('backup_include_env')) === '1',
    lastAt: (await raw('backup_last_at')) || null,
    siteUrl: s.siteUrl || process.env.PUBLIC_URL || '',
  };
}

function redirectUri(req, cfg) {
  const base = (cfg.siteUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  return `${base}/api/admin/backup/google/callback`;
}

// ---- Xuất cơ sở dữ liệu ra SQL -----------------------------------------------------------------
function sqlValue(pool, v) {
  if (v === null || v === undefined) return 'NULL';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? 'NULL' : `'${v.toISOString().slice(0, 19).replace('T', ' ')}'`;
  if (Buffer.isBuffer(v)) return `X'${v.toString('hex')}'`;
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return pool.escape(String(v));
}

/** Ghi toàn bộ bảng (cấu trúc + dữ liệu) ra file SQL; nhập lại được bằng `mariadb tên_db < database.sql`. */
export async function dumpDatabase(file) {
  const pool = getPool();
  const out = fs.createWriteStream(file);
  let failed = null;
  out.on('error', (err) => { failed = err; });
  const write = async (s) => {
    if (failed) throw failed;
    if (!out.write(s)) await new Promise((resolve) => out.once('drain', resolve));
  };
  await write(`-- Sao lưu cơ sở dữ liệu Đấu Giá Nhật – ${new Date().toISOString()}\n-- Thời gian lưu theo UTC.\nSET NAMES utf8mb4;\nSET time_zone = '+00:00';\nSET FOREIGN_KEY_CHECKS = 0;\n\n`);
  const [tables] = await pool.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
  let rows = 0;
  for (const t of tables) {
    const name = Object.values(t)[0];
    const [[create]] = await pool.query(`SHOW CREATE TABLE \`${name}\``);
    await write(`DROP TABLE IF EXISTS \`${name}\`;\n${create['Create Table']};\n`);
    const BATCH = 500;
    for (let offset = 0; ; offset += BATCH) {
      const [data] = await pool.query(`SELECT * FROM \`${name}\` LIMIT ${BATCH} OFFSET ${offset}`);
      if (!data.length) break;
      const cols = Object.keys(data[0]).map((c) => `\`${c}\``).join(', ');
      await write(`INSERT INTO \`${name}\` (${cols}) VALUES\n${data.map((r) => `(${Object.values(r).map((v) => sqlValue(pool, v)).join(', ')})`).join(',\n')};\n`);
      rows += data.length;
      if (data.length < BATCH) break;
    }
    await write('\n');
  }
  await write('SET FOREIGN_KEY_CHECKS = 1;\n');
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  return { tables: tables.length, rows };
}

// ---- Tạo file sao lưu ---------------------------------------------------------------------------
function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} lỗi (${code}): ${err.slice(0, 300)}`))));
  });
}

/** Tạo file .tar.gz gồm thư mục source/ (mã nguồn) và database.sql. Trả về đường dẫn và thông tin. */
export async function createArchive({ includeEnv = false } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dgn-backup-'));
  const stamp = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const name = `daugia-backup-${stamp}.tar.gz`;
  const file = path.join(work, name);
  const db = await dumpDatabase(path.join(work, 'database.sql'));
  const src = sourceDir();
  fs.writeFileSync(path.join(work, 'KHOI-PHUC.txt'), [
    'Bản sao lưu Đấu Giá Nhật',
    `Tạo lúc: ${new Date().toISOString()} (UTC)`,
    `Cơ sở dữ liệu: ${db.tables} bảng, ${db.rows} dòng (database.sql)`,
    `Mã nguồn: thư mục source/${includeEnv ? ' (có kèm file .env chứa khóa bí mật – giữ kín!)' : ' (không kèm file .env)'}`,
    '',
    'Khôi phục trên VPS mới:',
    '1. Giải nén: tar -xzf <file>.tar.gz',
    '2. Chép thư mục source/ thành /opt/yahoo-auction rồi chạy: sudo bash deploy/install.sh',
    '   (dùng lại file .env cũ – đặc biệt SECRET_KEY – để giải mã cookie Yahoo, mật khẩu SMTP)',
    '3. Nhập dữ liệu: sudo docker compose exec -T db sh -c \'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" yahoo_auction\' < database.sql',
    '',
  ].join('\n'));
  const base = path.basename(src);
  const excludes = [...EXCLUDES.map((x) => (x.startsWith('./') ? `${base}/${x.slice(2)}` : x)), ...(includeEnv ? [] : ['.env'])].flatMap((x) => ['--exclude', x]);
  // Đặt mã nguồn dưới tên "source/" trong file nén.
  await run('tar', ['-czf', file, ...excludes, '--transform', `s,^${base},source,`, '-C', path.dirname(src), base, '-C', work, 'database.sql', 'KHOI-PHUC.txt']);
  fs.rmSync(path.join(work, 'database.sql'), { force: true });
  return { file, name, work, size: fs.statSync(file).size, db };
}

// ---- Google Drive ------------------------------------------------------------------------------
async function gfetch(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout(120000) });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = data?.error_description || data?.error?.message || (typeof data?.error === 'string' ? data.error : '') || `HTTP ${res.status}`;
    throw Object.assign(new Error(`Google: ${msg}`), { status: res.status });
  }
  return { data, headers: res.headers };
}

async function clientSecret() {
  const enc = await getRawSetting('gdrive_client_secret_enc');
  if (!enc) throw new HttpError(400, 'Chưa nhập Client secret của Google.');
  return decrypt(enc);
}

async function accessToken() {
  const enc = await getRawSetting('gdrive_refresh_enc');
  if (!enc) throw new HttpError(400, 'Chưa kết nối Google Drive.');
  const body = new URLSearchParams({
    client_id: (await getRawSetting('gdrive_client_id')) || '', client_secret: await clientSecret(),
    refresh_token: decrypt(enc), grant_type: 'refresh_token',
  });
  const { data } = await gfetch(`${OAUTH_BASE()}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  return data.access_token;
}

async function ensureFolder(token) {
  const saved = await getRawSetting('gdrive_folder_id');
  if (saved) {
    try {
      const { data } = await gfetch(`${API_BASE()}/drive/v3/files/${encodeURIComponent(saved)}?fields=id,trashed`, { headers: { authorization: `Bearer ${token}` } });
      if (data && !data.trashed) return saved;
    } catch {
      /* thư mục bị xóa -> tạo lại */
    }
  }
  const { data } = await gfetch(`${API_BASE()}/drive/v3/files?fields=id`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
  });
  await setSetting('gdrive_folder_id', data.id);
  return data.id;
}

/** Tải file lên Drive (resumable upload, gửi theo luồng – không nạp cả file vào RAM). */
async function uploadToDrive(token, folderId, file, name, size) {
  const init = await fetch(`${API_BASE()}/upload/drive/v3/files?uploadType=resumable&fields=id,name,size`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'application/gzip', 'x-upload-content-length': String(size) },
    body: JSON.stringify({ name, parents: [folderId], appProperties: { dgnBackup: '1' } }),
    signal: AbortSignal.timeout(60000),
  });
  if (!init.ok) throw new Error(`Google: không bắt đầu tải lên được (HTTP ${init.status}) ${(await init.text()).slice(0, 200)}`);
  const location = init.headers.get('location');
  if (!location) throw new Error('Google không trả địa chỉ tải lên.');
  const { data } = await gfetch(location, {
    method: 'PUT', headers: { 'content-type': 'application/gzip', 'content-length': String(size) },
    body: fs.createReadStream(file), duplex: 'half', signal: AbortSignal.timeout(60 * 60 * 1000),
  });
  return data;
}

/** Giữ lại `keep` bản mới nhất trong thư mục sao lưu, xóa (vào thùng rác) bản cũ hơn. */
async function pruneDrive(token, folderId, keep) {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false and appProperties has { key='dgnBackup' and value='1' }`);
  const { data } = await gfetch(`${API_BASE()}/drive/v3/files?q=${q}&orderBy=createdTime desc&fields=files(id,name,createdTime)&pageSize=1000`, { headers: { authorization: `Bearer ${token}` } });
  const old = (data.files || []).slice(keep);
  for (const f of old) {
    await gfetch(`${API_BASE()}/drive/v3/files/${encodeURIComponent(f.id)}`, {
      method: 'PATCH', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ trashed: true }),
    }).catch(() => {});
  }
  return old.length;
}

// ---- Chạy một lần sao lưu ----------------------------------------------------------------------
let running = null;
export const backupRunning = () => !!running;

export async function runBackup({ trigger = 'manual', userId = null } = {}) {
  if (running) throw new HttpError(409, 'Đang có một bản sao lưu chạy, vui lòng đợi.');
  running = (async () => {
    const cfg = await backupConfig();
    const { insertId: id } = await query("INSERT INTO backups (started_at, status, trigger_kind, created_by) VALUES (UTC_TIMESTAMP(), 'running', ?, ?)", [trigger, userId]);
    let archive = null;
    try {
      if (!cfg.connected) throw new Error('Chưa kết nối Google Drive.');
      archive = await createArchive({ includeEnv: cfg.includeEnv });
      const token = await accessToken();
      const folderId = await ensureFolder(token);
      const up = await uploadToDrive(token, folderId, archive.file, archive.name, archive.size);
      const pruned = await pruneDrive(token, folderId, cfg.keep).catch(() => 0);
      const msg = `${archive.db.tables} bảng, ${archive.db.rows} dòng${pruned ? ` · đã xóa ${pruned} bản cũ` : ''}`;
      await query("UPDATE backups SET finished_at = UTC_TIMESTAMP(), status = 'ok', file_name = ?, size_bytes = ?, drive_file_id = ?, message = ? WHERE id = ?",
        [archive.name, archive.size, up?.id || null, msg, id]);
      await setSetting('backup_last_at', new Date().toISOString());
      return { id, ok: true, name: archive.name, size: archive.size, message: msg };
    } catch (err) {
      await query("UPDATE backups SET finished_at = UTC_TIMESTAMP(), status = 'failed', file_name = ?, size_bytes = ?, message = ? WHERE id = ?",
        [archive?.name || null, archive?.size || null, String(err.message).slice(0, 500), id]);
      if (trigger === 'schedule') {
        await notifyAdmins({ type: 'admin_backup', title: '⚠️ Sao lưu tự động thất bại', message: String(err.message).slice(0, 300), link: '/admin#backup' }).catch(() => {});
        await setSetting('backup_last_at', new Date().toISOString()); // không thử lại liên tục; chờ lượt sau
      }
      throw err;
    } finally {
      if (archive) fs.rmSync(archive.work, { recursive: true, force: true });
    }
  })();
  try {
    return await running;
  } finally {
    running = null;
  }
}

// ---- Lịch tự động -----------------------------------------------------------------------------
const VN_OFFSET = 7 * 3600 * 1000;
/** Đến hạn sao lưu chưa (giờ Việt Nam). */
export function backupDue(cfg, now = new Date()) {
  if (cfg.schedule === 'off') return false;
  const last = cfg.lastAt ? new Date(cfg.lastAt).getTime() : 0;
  if (cfg.schedule === 'every6h') return now.getTime() - last >= 6 * 3600 * 1000;
  if (cfg.schedule === 'every12h') return now.getTime() - last >= 12 * 3600 * 1000;
  const vn = new Date(now.getTime() + VN_OFFSET);
  const [hh, mm] = cfg.time.split(':').map(Number);
  // Mốc hẹn gần nhất đã qua (theo giờ VN), quy ra UTC.
  const slot = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), hh, mm) - VN_OFFSET);
  if (cfg.schedule === 'weekly') {
    let back = (vn.getUTCDay() - cfg.weekday + 7) % 7;
    if (back === 0 && slot > now) back = 7;
    slot.setTime(slot.getTime() - back * 86400000);
  } else if (slot > now) {
    slot.setTime(slot.getTime() - 86400000);
  }
  return last < slot.getTime() && now >= slot;
}

let timer = null;
export function startBackupScheduler({ intervalMs = 60 * 1000 } = {}) {
  if (timer) return;
  const tick = async () => {
    try {
      const cfg = await backupConfig();
      if (cfg.connected && backupDue(cfg) && !running) await runBackup({ trigger: 'schedule' }).catch((err) => console.error('backup:', err.message));
    } catch (err) {
      console.error('backup-scheduler:', err.message);
    }
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
}
export function stopBackupScheduler() {
  clearInterval(timer);
  timer = null;
}

// ---- API quản trị -----------------------------------------------------------------------------
export function backupAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  r.get('/backup', wrap(async (req, res) => {
    const cfg = await backupConfig();
    const rows = await query('SELECT * FROM backups ORDER BY id DESC LIMIT 30');
    res.json({
      ...cfg, redirectUri: redirectUri(req, cfg), running: !!running, secretKeyConfigured: hasSecretKey(),
      sourceDir: sourceDir(), fullSource: sourceDir() !== APP_DIR,
      history: rows.map((b) => ({
        id: b.id, status: b.status, trigger: b.trigger_kind, fileName: b.file_name, sizeBytes: b.size_bytes === null ? null : Number(b.size_bytes),
        message: b.message, startedAt: b.started_at ? new Date(b.started_at).toISOString() : null, finishedAt: b.finished_at ? new Date(b.finished_at).toISOString() : null,
        driveUrl: b.drive_file_id ? `https://drive.google.com/file/d/${b.drive_file_id}/view` : null,
      })),
    });
  }));

  r.put('/backup', wrap(async (req, res) => {
    const b = req.body || {};
    const by = req.user.id;
    if (b.clientId !== undefined) {
      const v = String(b.clientId).trim();
      if (v && !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(v)) throw new HttpError(400, 'Client ID không đúng dạng (…apps.googleusercontent.com).');
      await setSetting('gdrive_client_id', v, by);
    }
    if (b.clientSecret) {
      if (!hasSecretKey()) throw new HttpError(400, 'Máy chủ chưa có SECRET_KEY nên không lưu được Client secret.');
      await setSetting('gdrive_client_secret_enc', encrypt(String(b.clientSecret).trim()), by);
    }
    if (b.schedule !== undefined) {
      if (!SCHEDULES.includes(b.schedule)) throw new HttpError(400, 'Lịch sao lưu không hợp lệ.');
      await setSetting('backup_schedule', b.schedule, by);
    }
    if (b.time !== undefined) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.time))) throw new HttpError(400, 'Giờ sao lưu không hợp lệ (HH:MM).');
      await setSetting('backup_time', String(b.time), by);
    }
    if (b.weekday !== undefined) {
      const d = Number(b.weekday);
      if (!Number.isInteger(d) || d < 0 || d > 6) throw new HttpError(400, 'Thứ trong tuần không hợp lệ.');
      await setSetting('backup_weekday', String(d), by);
    }
    if (b.keep !== undefined) {
      const k = Number(b.keep);
      if (!Number.isInteger(k) || k < 1 || k > 365) throw new HttpError(400, 'Số bản giữ lại phải từ 1 đến 365.');
      await setSetting('backup_keep', String(k), by);
    }
    if (b.includeEnv !== undefined) await setSetting('backup_include_env', b.includeEnv ? '1' : '0', by);
    res.json(await backupConfig());
  }));

  // Bắt đầu kết nối Google: chuyển admin tới trang đồng ý của Google.
  r.get('/backup/google/connect', wrap(async (req, res) => {
    const cfg = await backupConfig();
    if (!cfg.clientId || !cfg.clientSecretSet) throw new HttpError(400, 'Hãy nhập và lưu Client ID, Client secret trước.');
    const state = crypto.randomBytes(24).toString('base64url');
    await setSetting('gdrive_oauth_state', `${state}.${Date.now() + 10 * 60 * 1000}.${req.user.id}`);
    const url = new URL(AUTH_URL());
    url.search = new URLSearchParams({
      client_id: cfg.clientId, redirect_uri: redirectUri(req, cfg), response_type: 'code', scope: SCOPE,
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
    }).toString();
    res.redirect(302, url.toString());
  }));

  r.get('/backup/google/callback', wrap(async (req, res) => {
    const back = (q) => res.redirect(302, `/admin?${q}#backup`);
    const [state, exp, uid] = String((await getRawSetting('gdrive_oauth_state')) || '').split('.');
    await setSetting('gdrive_oauth_state', '');
    if (!state || req.query.state !== state || Number(exp) < Date.now() || Number(uid) !== req.user.id) return back('gdrive=state');
    if (req.query.error || !req.query.code) return back('gdrive=denied');
    const cfg = await backupConfig();
    try {
      const { data } = await gfetch(`${OAUTH_BASE()}/token`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code: String(req.query.code), client_id: cfg.clientId, client_secret: await clientSecret(), redirect_uri: redirectUri(req, cfg), grant_type: 'authorization_code' }),
      });
      if (!data.refresh_token) return back('gdrive=norefresh');
      let account = '';
      try {
        account = JSON.parse(Buffer.from(String(data.id_token || '').split('.')[1] || '', 'base64url').toString()).email || '';
      } catch {
        /* không có email */
      }
      await setSetting('gdrive_refresh_enc', encrypt(data.refresh_token), req.user.id);
      await setSetting('gdrive_account', account, req.user.id);
      await setSetting('gdrive_folder_id', '', req.user.id);
      return back('gdrive=ok');
    } catch (err) {
      console.error('gdrive-callback:', err.message);
      return back('gdrive=error');
    }
  }));

  r.post('/backup/google/disconnect', wrap(async (req, res) => {
    const enc = await getRawSetting('gdrive_refresh_enc');
    if (enc) {
      await fetch(`${OAUTH_BASE()}/revoke?token=${encodeURIComponent(decrypt(enc))}`, { method: 'POST', signal: AbortSignal.timeout(15000) }).catch(() => {});
    }
    for (const k of ['gdrive_refresh_enc', 'gdrive_account', 'gdrive_folder_id']) await setSetting(k, '', req.user.id);
    res.json({ ok: true });
  }));

  r.post('/backup/run', wrap(async (req, res) => {
    const result = await runBackup({ trigger: 'manual', userId: req.user.id });
    res.json(result);
  }));

  // Tải bản sao lưu về máy (không cần Google Drive).
  r.get('/backup/download', wrap(async (req, res) => {
    const archive = await createArchive({ includeEnv: req.query.env === '1' });
    res.set('content-type', 'application/gzip');
    res.set('content-disposition', `attachment; filename="${archive.name}"`);
    res.set('content-length', String(archive.size));
    res.set('cache-control', 'no-store');
    const stream = fs.createReadStream(archive.file);
    const cleanup = () => fs.rmSync(archive.work, { recursive: true, force: true });
    stream.on('close', cleanup);
    stream.on('error', cleanup);
    stream.pipe(res);
  }));

  return r;
}
