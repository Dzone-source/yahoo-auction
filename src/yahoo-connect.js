// Kết nối Yahoo bằng tiện ích Chrome "Omise – Kết nối Yahoo": admin đăng nhập Yahoo trên Chrome của mình, bấm tiện ích
// để gửi cookie yahoo.co.jp về website kèm "mã kết nối" dùng một lần (hết hạn 10 phút). Website không thấy mật khẩu.
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import express from 'express';
import { query, one } from './db.js';
import { HttpError, requireAdmin, rateLimit } from './auth.js';
import { encrypt, hasSecretKey } from './crypto.js';
import { parseCookieInput, exclusive, checkLogin } from './yahoo-bot.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const TOKEN_TTL_MS = 10 * 60 * 1000;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
// Mã dễ gõ/dán: 8 ký tự chữ hoa + số (bỏ ký tự dễ nhầm), dạng ABCD-EFGH.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => {
  const b = crypto.randomBytes(8);
  const s = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
};
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function siteOrigin(req) {
  const env = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  if (/^https?:\/\/[\w.-]+(:\d+)?$/.test(env)) return env;
  return `${req.protocol}://${req.get('host')}`;
}

// ---- Tiện ích Chrome (Manifest V3), tạo theo địa chỉ website ----------------------------------------
function extensionFiles(origin) {
  const manifest = {
    manifest_version: 3,
    name: 'Omise – Kết nối Yahoo',
    version: '1.0.0',
    description: 'Gửi đăng nhập Yahoo! JAPAN (cookie yahoo.co.jp) tới trang quản trị Omise bằng mã kết nối dùng một lần.',
    action: { default_popup: 'popup.html', default_title: 'Omise – Kết nối Yahoo' },
    permissions: ['cookies'],
    host_permissions: ['https://*.yahoo.co.jp/*', `${origin}/*`],
    icons: { 128: 'icon.png' },
  };
  const popupHtml = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Omise – Kết nối Yahoo</title>
<style>
body{width:300px;margin:0;padding:14px;font:14px/1.5 system-ui,sans-serif;color:#222}
h1{font-size:15px;margin:0 0 8px;color:#b7282e}
input{width:100%;box-sizing:border-box;height:38px;font-size:18px;letter-spacing:2px;text-transform:uppercase;text-align:center;border:1px solid #bbb;border-radius:6px}
button{width:100%;height:40px;margin-top:10px;border:0;border-radius:6px;background:#b7282e;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
button:disabled{opacity:.6}
.msg{margin-top:10px;font-size:13px}.ok{color:#1f7a4d}.err{color:#c0392b}.muted{color:#777;font-size:12px}
</style></head><body>
<h1>Omise – Kết nối Yahoo</h1>
<p class="muted">1. Đăng nhập Yahoo! JAPAN trên Chrome này.<br>2. Dán mã kết nối lấy ở trang quản trị Omise rồi bấm Gửi.</p>
<input id="code" placeholder="ABCD-EFGH" maxlength="12" autocomplete="off">
<button id="send">Gửi đăng nhập Yahoo tới Omise</button>
<div id="msg" class="msg"></div>
<p class="muted">Chỉ gửi cookie của yahoo.co.jp tới ${origin}. Không đọc mật khẩu hay trang web khác.</p>
<script src="popup.js"></script></body></html>`;
  const popupJs = `const SERVER = ${JSON.stringify(origin)};
const $ = (id) => document.getElementById(id);
const show = (text, cls) => { $('msg').textContent = text; $('msg').className = 'msg ' + (cls || ''); };
$('send').addEventListener('click', async () => {
  const code = $('code').value.trim();
  if (!code) return show('Hãy dán mã kết nối.', 'err');
  $('send').disabled = true;
  show('Đang gửi và kiểm tra đăng nhập (10–40 giây)…');
  try {
    const all = await chrome.cookies.getAll({ domain: 'yahoo.co.jp' });
    if (!all.length) throw new Error('Chưa có cookie Yahoo – hãy đăng nhập Yahoo! JAPAN trên Chrome này trước.');
    const cookies = all.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expirationDate: c.expirationDate, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite }));
    const r = await fetch(SERVER + '/api/yahoo-connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, cookies }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Lỗi HTTP ' + r.status);
    show(d.loggedIn ? '✅ Đã gửi. Omise kiểm tra: đăng nhập OK.' : '⚠️ Đã gửi, nhưng kiểm tra trên máy chủ: ' + (d.message || 'chưa đăng nhập được.'), d.loggedIn ? 'ok' : 'err');
    if (d.loggedIn) $('code').value = '';
  } catch (e) {
    show(e.message, 'err');
  } finally {
    $('send').disabled = false;
  }
});`;
  return [
    ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2))],
    ['popup.html', Buffer.from(popupHtml)],
    ['popup.js', Buffer.from(popupJs)],
    ['icon.png', null], // điền ở dưới (biểu tượng ứng dụng của website)
  ];
}

// ZIP tối giản (deflate) – không cần thư viện ngoài.
function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function makeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(`omise-yahoo-connect/${name}`);
    const comp = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(0, 12); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cenBuf, end]);
}

// ---- Lưu cookie vào tài khoản ---------------------------------------------------------------------
async function saveCookies(cookies, { accountId, label }) {
  let check;
  try {
    check = await exclusive(() => checkLogin(cookies));
  } catch (err) {
    check = { loggedIn: false, message: `Không kiểm tra được: ${err.message.split('\n')[0]}`, error: true };
  }
  const status = check.loggedIn ? 'ok' : check.error ? 'error' : 'expired';
  const enc = encrypt(JSON.stringify(cookies));
  let id = accountId;
  if (id && (await one('SELECT id FROM yahoo_accounts WHERE id = ?', [id]))) {
    await query('UPDATE yahoo_accounts SET cookies_enc = ?, cookie_count = ?, status = ?, last_check_at = UTC_TIMESTAMP(), last_check_message = ? WHERE id = ?',
      [enc, cookies.length, status, String(check.message).slice(0, 500), id]);
  } else {
    const count = Number((await one('SELECT COUNT(*) AS n FROM yahoo_accounts')).n);
    ({ insertId: id } = await query(
      'INSERT INTO yahoo_accounts (label, cookies_enc, cookie_count, is_default, enabled, status, last_check_at, last_check_message, created_at) VALUES (?, ?, ?, ?, 1, ?, UTC_TIMESTAMP(), ?, UTC_TIMESTAMP())',
      [label || 'Tài khoản Yahoo', enc, cookies.length, count === 0 ? 1 : 0, status, String(check.message).slice(0, 500)],
    ));
  }
  return { accountId: id, loggedIn: !!check.loggedIn, message: check.message };
}

// ---- API công khai cho tiện ích (xác thực bằng mã kết nối, không dùng cookie đăng nhập website) -----
export function yahooConnectPublicRouter() {
  const r = express.Router();
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, message: 'Thử quá nhiều lần, vui lòng đợi 15 phút.' });
  r.post('/', limiter, express.json({ limit: '300kb' }), wrap(async (req, res) => {
    const code = normCode(req.body?.code);
    if (code.length !== 8) throw new HttpError(400, 'Mã kết nối không đúng.');
    const row = await one('SELECT * FROM yahoo_connect_tokens WHERE token_hash = ?', [sha256(code)]);
    if (!row || row.used_at || Number(row.expires_at) < Date.now()) throw new HttpError(400, 'Mã kết nối không đúng, đã dùng hoặc đã hết hạn (10 phút). Tạo mã mới trong trang quản trị.');
    if (!hasSecretKey()) throw new HttpError(400, 'Máy chủ chưa có SECRET_KEY.');
    const cookies = parseCookieInput(JSON.stringify(Array.isArray(req.body?.cookies) ? req.body.cookies.slice(0, 300) : []));
    // Đánh dấu đã dùng trước (chống gửi trùng song song).
    const upd = await query('UPDATE yahoo_connect_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL', [Date.now(), row.token_hash]);
    if (!upd.affectedRows) throw new HttpError(400, 'Mã kết nối đã được dùng.');
    const result = await saveCookies(cookies, { accountId: row.account_id, label: row.label });
    await query('UPDATE yahoo_connect_tokens SET result_account_id = ?, result_ok = ?, result_message = ? WHERE token_hash = ?',
      [result.accountId, result.loggedIn ? 1 : 0, String(result.message).slice(0, 500), row.token_hash]);
    res.json({ ok: true, cookieCount: cookies.length, ...result });
  }));
  return r;
}

// ---- API quản trị ----------------------------------------------------------------------------------
export function yahooConnectAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  // Tạo mã kết nối (cho tài khoản có sẵn: accountId; hoặc tài khoản mới: label).
  r.post('/yahoo-connect/token', wrap(async (req, res) => {
    if (!hasSecretKey()) throw new HttpError(400, 'Máy chủ chưa có SECRET_KEY nên không lưu được đăng nhập. Chạy lại deploy/update.sh.');
    const accountId = req.body?.accountId ? Number(req.body.accountId) : null;
    if (accountId && !(await one('SELECT id FROM yahoo_accounts WHERE id = ?', [accountId]))) throw new HttpError(404, 'Không tìm thấy tài khoản.');
    const label = String(req.body?.label || '').trim().slice(0, 100) || null;
    await query('DELETE FROM yahoo_connect_tokens WHERE expires_at < ?', [Date.now() - 24 * 3600 * 1000]);
    const code = newCode();
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    const ref = crypto.randomBytes(9).toString('base64url');
    await query('INSERT INTO yahoo_connect_tokens (token_hash, ref, account_id, label, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [sha256(normCode(code)), ref, accountId, label, req.user.id, expiresAt, Date.now()]);
    res.json({ code, ref, expiresAt: new Date(expiresAt).toISOString() });
  }));

  // Trạng thái mã (để trang admin biết tiện ích đã gửi xong).
  r.get('/yahoo-connect/token/:ref', wrap(async (req, res) => {
    const row = await one('SELECT * FROM yahoo_connect_tokens WHERE ref = ? AND created_by = ?', [String(req.params.ref), req.user.id]);
    if (!row) throw new HttpError(404, 'Không tìm thấy mã.');
    res.json({
      used: !!row.used_at, expired: !row.used_at && Number(row.expires_at) < Date.now(),
      checking: !!row.used_at && row.result_ok === null, // đã nhận cookie, máy chủ đang kiểm tra đăng nhập
      accountId: row.result_account_id, loggedIn: row.result_ok === null ? null : !!row.result_ok, message: row.result_message,
    });
  }));

  // Tải tiện ích Chrome (.zip) – gắn sẵn địa chỉ website này.
  r.get('/yahoo-connect/extension.zip', wrap(async (req, res) => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const iconPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icon-192.png');
    const files = extensionFiles(siteOrigin(req)).map(([n, d]) => [n, d || fs.readFileSync(iconPath)]);
    res.set('content-type', 'application/zip');
    res.set('content-disposition', 'attachment; filename="omise-yahoo-connect.zip"');
    res.set('cache-control', 'no-store');
    res.send(makeZip(files));
  }));
  return r;
}
