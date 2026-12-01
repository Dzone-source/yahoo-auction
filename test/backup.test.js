// Sao lưu mã nguồn + cơ sở dữ liệu lên Google Drive (máy chủ Google giả lập: OAuth + Drive API).
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
process.env.SECRET_KEY = 'test-secret-key-0123456789';
process.env.AUTO_BID_WORKER = '0';

// ---- Mã nguồn giả để kiểm tra phần loại trừ ----
const SRC = fs.mkdtempSync(path.join(os.tmpdir(), 'dgn-src-'));
fs.writeFileSync(path.join(SRC, 'package.json'), '{"name":"x"}');
fs.mkdirSync(path.join(SRC, 'src'));
fs.writeFileSync(path.join(SRC, 'src', 'server.js'), '// app');
fs.writeFileSync(path.join(SRC, '.env'), 'SECRET_KEY=top-secret');
fs.mkdirSync(path.join(SRC, 'node_modules', 'lib'), { recursive: true });
fs.writeFileSync(path.join(SRC, 'node_modules', 'lib', 'index.js'), '');
fs.mkdirSync(path.join(SRC, 'data'));
fs.writeFileSync(path.join(SRC, 'data', 'shot.png'), 'x');
process.env.BACKUP_SOURCE_DIR = SRC;

// ---- Google giả lập ----
const g = { files: [], tokenCalls: [], uploads: 0, revoked: 0 };
const readBody = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });
const google = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const body = await readBody(req);
  const json = (code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
  if (u.pathname === '/token') {
    const p = new URLSearchParams(body.toString());
    g.tokenCalls.push(Object.fromEntries(p));
    if (p.get('client_secret') !== 'sec-123') return json(401, { error: 'invalid_client' });
    if (p.get('grant_type') === 'authorization_code') {
      if (p.get('code') !== 'good-code') return json(400, { error: 'invalid_grant' });
      const idt = `x.${Buffer.from(JSON.stringify({ email: 'owner@gmail.com' })).toString('base64url')}.y`;
      return json(200, { access_token: 'at-1', refresh_token: 'rt-1', id_token: idt });
    }
    if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'rt-1') return json(200, { access_token: 'at-2' });
    return json(400, { error: 'invalid_grant' });
  }
  if (u.pathname === '/revoke') { g.revoked++; return json(200, {}); }
  if (!/^Bearer at-\d$/.test(req.headers.authorization || '') && !u.pathname.startsWith('/session/')) return json(401, { error: { message: 'no auth' } });
  if (req.method === 'POST' && u.pathname === '/drive/v3/files') return json(200, { id: 'folder-1' });
  if (req.method === 'GET' && u.pathname === '/drive/v3/files/folder-1') return json(200, { id: 'folder-1', trashed: false });
  if (req.method === 'POST' && u.pathname === '/upload/drive/v3/files') {
    const meta = JSON.parse(body.toString());
    const sid = ++g.uploads;
    g.pending = { meta, sid };
    res.writeHead(200, { location: `http://127.0.0.1:${google.address().port}/session/${sid}` });
    return res.end();
  }
  if (req.method === 'PUT' && u.pathname.startsWith('/session/')) {
    const f = { id: `file-${g.files.length + 1}`, name: g.pending.meta.name, parents: g.pending.meta.parents, bytes: body, trashed: false, createdTime: new Date(Date.now() + g.files.length).toISOString() };
    g.files.push(f);
    return json(200, { id: f.id, name: f.name, size: String(body.length) });
  }
  if (req.method === 'GET' && u.pathname === '/drive/v3/files') {
    const list = g.files.filter((f) => !f.trashed).sort((a, b) => b.createdTime.localeCompare(a.createdTime));
    return json(200, { files: list.map(({ id, name, createdTime }) => ({ id, name, createdTime })) });
  }
  if (req.method === 'PATCH' && u.pathname.startsWith('/drive/v3/files/')) {
    const f = g.files.find((x) => x.id === decodeURIComponent(u.pathname.split('/').pop()));
    if (f) f.trashed = true;
    return json(200, { id: f?.id });
  }
  json(404, { error: { message: `not found ${req.method} ${u.pathname}` } });
});

let server;
let base;
before(async () => {
  if (!TEST_DB) return;
  await new Promise((r) => google.listen(0, '127.0.0.1', r));
  const gb = `http://127.0.0.1:${google.address().port}`;
  process.env.GOOGLE_OAUTH_BASE = gb;
  process.env.GOOGLE_API_BASE = gb;
  process.env.GOOGLE_AUTH_URL = `${gb}/auth`;
  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
  await resetDb();
  await ensureAdminFromEnv();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  google.close();
  fs.rmSync(SRC, { recursive: true, force: true });
  await closeDb();
});

function client() {
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(base + p, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer());
    let data = null;
    try { data = JSON.parse(buf.toString()); } catch { /* không phải JSON */ }
    return { status: res.status, data, buf, headers: res.headers, location: res.headers.get('location') };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b) };
}

const listTar = (buf) => {
  const f = path.join(os.tmpdir(), `dgn-test-${Date.now()}.tar.gz`);
  fs.writeFileSync(f, buf);
  try {
    return execFileSync('tar', ['-tzf', f]).toString().split('\n').filter(Boolean);
  } finally {
    fs.rmSync(f, { force: true });
  }
};
const readFromTar = (buf, member) => {
  const f = path.join(os.tmpdir(), `dgn-test-${Date.now()}.tar.gz`);
  fs.writeFileSync(f, buf);
  try {
    return execFileSync('tar', ['-xzOf', f, member]).toString();
  } finally {
    fs.rmSync(f, { force: true });
  }
};

let admin;
test('lịch sao lưu: đến hạn đúng giờ Việt Nam (mỗi 6 giờ, hằng ngày, hằng tuần)', async () => {
  const { backupDue } = await import('../src/backup.js');
  const at = (s) => new Date(s);
  assert.equal(backupDue({ schedule: 'off', lastAt: null }), false);
  assert.equal(backupDue({ schedule: 'every6h', lastAt: null }, at('2026-12-01T00:00:00Z')), true);
  assert.equal(backupDue({ schedule: 'every6h', lastAt: '2026-12-01T00:00:00Z' }, at('2026-12-01T05:59:00Z')), false);
  assert.equal(backupDue({ schedule: 'every6h', lastAt: '2026-12-01T00:00:00Z' }, at('2026-12-01T06:00:00Z')), true);
  // Hằng ngày 03:00 giờ VN = 20:00 UTC hôm trước
  const daily = { schedule: 'daily', time: '03:00', lastAt: '2026-11-30T20:00:30Z' };
  assert.equal(backupDue(daily, at('2026-12-01T19:59:00Z')), false, 'chưa tới 03:00 VN hôm sau');
  assert.equal(backupDue(daily, at('2026-12-01T20:00:00Z')), true, '03:00 VN ngày 02/12');
  assert.equal(backupDue({ ...daily, lastAt: '2026-12-01T20:01:00Z' }, at('2026-12-01T23:00:00Z')), false, 'đã chạy lượt này');
  // Hằng tuần Chủ nhật 02:00 VN; 06/12/2026 là Chủ nhật -> 05/12 19:00 UTC
  const weekly = { schedule: 'weekly', time: '02:00', weekday: 0, lastAt: '2026-11-28T19:00:10Z' };
  assert.equal(backupDue(weekly, at('2026-12-04T10:00:00Z')), false);
  assert.equal(backupDue(weekly, at('2026-12-05T19:00:00Z')), true);
});

test('kết nối Google Drive bằng OAuth: lưu Client secret mã hóa, kiểm tra state, lấy email tài khoản', async () => {
  admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  assert.equal((await client().get('/api/admin/backup')).status, 401, 'khách không xem được');
  assert.equal((await admin.put('/api/admin/backup', { clientId: 'sai-dang' })).status, 400);
  let r = await admin.put('/api/admin/backup', { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'sec-123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.clientSecretSet, true);
  assert.equal(JSON.stringify(r.data).includes('sec-123'), false, 'không trả secret ra ngoài');
  r = await admin.get('/api/admin/backup/google/connect');
  assert.equal(r.status, 302);
  const auth = new URL(r.location);
  assert.equal(auth.searchParams.get('access_type'), 'offline');
  assert.match(auth.searchParams.get('scope'), /drive\.file/);
  assert.match(auth.searchParams.get('redirect_uri'), /\/api\/admin\/backup\/google\/callback$/);
  const state = auth.searchParams.get('state');
  // state sai -> từ chối
  r = await admin.get(`/api/admin/backup/google/callback?code=good-code&state=wrong`);
  assert.match(r.location, /gdrive=state/);
  // state dùng một lần: xin lại rồi gọi đúng
  const state2 = new URL((await admin.get('/api/admin/backup/google/connect')).location).searchParams.get('state');
  assert.notEqual(state2, state);
  r = await admin.get(`/api/admin/backup/google/callback?code=good-code&state=${state2}`);
  assert.match(r.location, /gdrive=ok/);
  const cfg = (await admin.get('/api/admin/backup')).data;
  assert.equal(cfg.connected, true);
  assert.equal(cfg.account, 'owner@gmail.com');
  const { getRawSetting } = await import('../src/db.js');
  assert.match(await getRawSetting('gdrive_refresh_enc'), /^enc:|^v\d|[A-Za-z0-9+/=:]{20,}/);
  assert.notEqual(await getRawSetting('gdrive_refresh_enc'), 'rt-1', 'refresh token được mã hóa');
});

test('sao lưu ngay: tải lên Drive file .tar.gz có mã nguồn (không node_modules/.env/data) và database.sql; giữ N bản mới nhất', async () => {
  await admin.put('/api/admin/backup', { keep: 1 });
  let r = await admin.post('/api/admin/backup/run');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.name, /^daugia-backup-\d{8}-\d{4}\.tar\.gz$/);
  assert.equal(g.files.length, 1);
  assert.deepEqual(g.files[0].parents, ['folder-1']);
  const names = listTar(g.files[0].bytes);
  assert.ok(names.includes('source/package.json'));
  assert.ok(names.includes('source/src/server.js'));
  assert.ok(names.includes('database.sql'));
  assert.ok(names.includes('KHOI-PHUC.txt'));
  assert.ok(!names.some((n) => n.includes('node_modules')), 'bỏ node_modules');
  assert.ok(!names.some((n) => n.endsWith('.env')), 'không kèm .env mặc định');
  assert.ok(!names.some((n) => n.startsWith('source/data')), 'bỏ dữ liệu tạm');
  const sql = readFromTar(g.files[0].bytes, 'database.sql');
  assert.match(sql, /CREATE TABLE `users`/);
  assert.match(sql, /INSERT INTO `users` .*VALUES/s);
  assert.match(sql, /admin@example\.com/);
  // Lần 2 (kèm .env) -> bản cũ vào thùng rác vì chỉ giữ 1 bản
  await admin.put('/api/admin/backup', { includeEnv: true });
  r = await admin.post('/api/admin/backup/run');
  assert.equal(r.status, 200);
  assert.equal(g.files.length, 2);
  assert.equal(g.files[0].trashed, true);
  assert.equal(g.files[1].trashed, false);
  assert.ok(listTar(g.files[1].bytes).includes('source/.env'));
  const hist = (await admin.get('/api/admin/backup')).data.history;
  assert.equal(hist.length, 2);
  assert.equal(hist[0].status, 'ok');
  assert.match(hist[0].driveUrl, /drive\.google\.com\/file\/d\/file-2/);
});

test('tải bản sao lưu về máy; lỗi Google được ghi lại; ngắt kết nối', async () => {
  const r = await admin.get('/api/admin/backup/download');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /attachment; filename="daugia-backup-/);
  assert.ok(listTar(r.buf).includes('database.sql'));
  // Client secret sai -> sao lưu thất bại, có trong lịch sử
  await admin.put('/api/admin/backup', { clientSecret: 'wrong' });
  const f = await admin.post('/api/admin/backup/run');
  assert.ok(f.status >= 400, `sao lưu phải báo lỗi (${f.status})`);
  const hist = (await admin.get('/api/admin/backup')).data.history;
  assert.equal(hist[0].status, 'failed');
  assert.match(hist[0].message, /Google/);
  await admin.put('/api/admin/backup', { clientSecret: 'sec-123' });
  assert.equal((await admin.post('/api/admin/backup/google/disconnect')).status, 200);
  assert.equal(g.revoked, 1);
  assert.equal((await admin.get('/api/admin/backup')).data.connected, false);
});
