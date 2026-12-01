// Đăng nhập Yahoo bằng trình duyệt từ xa: Chromium thật + trang đăng nhập Yahoo giả lập.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { TEST_DB, resetDb, closeDb } from './db-helper.js';

const CHROMIUM = process.env.CHROMIUM_PATH
  || ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
const skip = !TEST_DB ? 'cần TEST_DATABASE_URL' : !CHROMIUM ? 'cần Chromium (đặt CHROMIUM_PATH)' : false;
const test = (name, fn) => nodeTest(name, { skip, timeout: 120000 }, fn);

// ---- Yahoo giả lập: trang đăng nhập có ô ID ở (100,100) và nút ở (100,200) ----
const blockedHits = [];
const mockYahoo = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));
  if (url.pathname === '/login') {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    return res.end(`<!doctype html><html><head><title>ログイン - Yahoo! JAPAN</title><style>body{margin:0}
      #u{position:absolute;left:100px;top:100px;width:300px;height:40px}#go{position:absolute;left:100px;top:200px;width:300px;height:40px}</style></head>
      <body><form action="/do-login" method="get"><input id="u" name="u"><button id="go" type="submit">次へ</button></form></body></html>`);
  }
  if (url.pathname === '/do-login') {
    if (url.searchParams.get('u') !== 'taro_123') {
      res.writeHead(302, { location: '/login?err=1' });
      return res.end();
    }
    res.writeHead(302, { 'set-cookie': ['Y=abc; Path=/; HttpOnly', 'T=xyz; Path=/'], location: '/user/jp/show/mystatus' });
    return res.end();
  }
  if (url.pathname === '/user/jp/show/mystatus') {
    if (!cookies.Y) {
      res.writeHead(302, { location: '/login' });
      return res.end();
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    return res.end('<html><head><title>My オク</title></head><body>ようこそ</body></html>');
  }
  blockedHits.push(url.pathname);
  res.end('');
});

process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
process.env.SECRET_KEY = 'test-secret-key-0123456789';
process.env.AUTO_BID_WORKER = '0';
process.env.SCREENSHOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'screens-'));
if (CHROMIUM) process.env.CHROMIUM_PATH = CHROMIUM;

let server;
let base;
before(async () => {
  if (skip) return;
  await new Promise((r) => mockYahoo.listen(0, '127.0.0.1', r));
  process.env.YAHOO_BASE_URL = `http://127.0.0.1:${mockYahoo.address().port}`;
  process.env.YAHOO_LOGIN_URL = `${process.env.YAHOO_BASE_URL}/login`;
  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
  await resetDb();
  await ensureAdminFromEnv();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (skip) return;
  const { closeRemoteLogin } = await import('../src/remote-login.js');
  await closeRemoteLogin();
  const { closeBrowser } = await import('../src/yahoo-bot.js');
  await closeBrowser();
  server?.close();
  mockYahoo.close();
  await closeDb();
});

function client() {
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer());
    let data = null;
    try { data = JSON.parse(buf.toString()); } catch { /* ảnh */ }
    return { status: res.status, data, buf, type: res.headers.get('content-type') };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b) };
}

test('chỉ cho tải trang của Yahoo (chặn địa chỉ khác, kể cả mạng nội bộ)', async () => {
  const { allowedHost } = await import('../src/remote-login.js');
  for (const h of ['login.yahoo.co.jp', 'auctions.yahoo.co.jp', 's.yimg.jp', 'www.google.com', 'www.gstatic.com']) assert.equal(allowedHost(h), true, h);
  for (const h of ['169.254.169.254', '10.0.0.1', 'localhost', 'evil.com', 'yahoo.co.jp.evil.com']) assert.equal(allowedHost(h), false, h);
});

test('đăng nhập Yahoo bằng trình duyệt từ xa: xem màn hình, bấm, gõ, lưu cookie (mã hóa) thành tài khoản', async () => {
  const admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  const guest = client();
  assert.equal((await guest.post('/api/admin/yahoo-login/start')).status, 401, 'khách không dùng được');
  let r = await admin.post('/api/admin/yahoo-login/start', { label: 'Yahoo chính' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const id = r.data.id;
  assert.equal(r.data.onLoginPage, true);
  const shot = await admin.get(`/api/admin/yahoo-login/${id}/screen`);
  assert.equal(shot.status, 200);
  assert.match(shot.type, /image\/jpeg/);
  assert.ok(shot.buf.length > 1000);
  // Lưu khi chưa đăng nhập -> từ chối
  assert.equal((await admin.post(`/api/admin/yahoo-login/${id}/save`)).status, 400);
  // Phím không cho phép / tọa độ sai
  assert.equal((await admin.post(`/api/admin/yahoo-login/${id}/input`, { type: 'key', key: 'F12' })).status, 400);
  assert.equal((await admin.post(`/api/admin/yahoo-login/${id}/input`, { type: 'click', x: 5000, y: 1 })).status, 400);
  // Bấm vào ô ID, gõ, bấm nút
  await admin.post(`/api/admin/yahoo-login/${id}/input`, { type: 'click', x: 150, y: 120 });
  await admin.post(`/api/admin/yahoo-login/${id}/input`, { type: 'type', text: 'taro_123' });
  r = await admin.post(`/api/admin/yahoo-login/${id}/input`, { type: 'click', x: 150, y: 220 });
  for (let i = 0; i < 20 && r.data.onLoginPage; i++) {
    await new Promise((ok) => setTimeout(ok, 200));
    r = await admin.get(`/api/admin/yahoo-login/${id}`);
  }
  assert.equal(r.data.onLoginPage, false, `đã rời trang đăng nhập: ${r.data.url}`);
  assert.match(r.data.url, /mystatus/);
  // Lưu -> kiểm tra bằng trình duyệt tự đặt giá -> tạo tài khoản
  r = await admin.post(`/api/admin/yahoo-login/${id}/save`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.loggedIn, true);
  const accs = (await admin.get('/api/admin/yahoo-accounts')).data.accounts;
  const acc = accs.find((a) => a.id === r.data.accountId);
  assert.equal(acc.label, 'Yahoo chính');
  assert.equal(acc.status, 'ok');
  assert.equal(JSON.stringify(accs).includes('abc'), false, 'không trả cookie ra ngoài');
  const { one } = await import('../src/db.js');
  const { decrypt } = await import('../src/crypto.js');
  const saved = JSON.parse(decrypt((await one('SELECT cookies_enc FROM yahoo_accounts WHERE id = ?', [acc.id])).cookies_enc));
  assert.ok(saved.some((c) => c.name === 'Y' && c.value === 'abc'));
  // Phiên đã đóng sau khi lưu
  assert.equal((await admin.get(`/api/admin/yahoo-login/${id}/screen`)).status, 404);

  // Đăng nhập lại cho tài khoản có sẵn (cập nhật, không tạo mới)
  r = await admin.post('/api/admin/yahoo-login/start', { accountId: acc.id });
  const id2 = r.data.id;
  await admin.post(`/api/admin/yahoo-login/${id2}/input`, { type: 'click', x: 150, y: 120 });
  await admin.post(`/api/admin/yahoo-login/${id2}/input`, { type: 'type', text: 'taro_123' });
  await admin.post(`/api/admin/yahoo-login/${id2}/input`, { type: 'key', key: 'Enter' });
  await new Promise((ok) => setTimeout(ok, 800));
  r = await admin.post(`/api/admin/yahoo-login/${id2}/save`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.accountId, acc.id);
  assert.equal((await admin.get('/api/admin/yahoo-accounts')).data.accounts.length, 1);
  // Hủy phiên
  r = await admin.post('/api/admin/yahoo-login/start', {});
  assert.equal((await admin.post(`/api/admin/yahoo-login/${r.data.id}/close`)).status, 200);
  assert.equal((await admin.get(`/api/admin/yahoo-login/${r.data.id}`)).status, 404);
});

test('kết nối bằng tiện ích Chrome: mã dùng một lần, nhận cookie từ chrome-extension://, lưu tài khoản; tải tiện ích .zip', async () => {
  const admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  // Tiện ích .zip gắn sẵn địa chỉ website
  const zip = await admin.get('/api/admin/yahoo-connect/extension.zip');
  assert.equal(zip.status, 200);
  assert.match(zip.type, /application\/zip/);
  const zf = path.join(os.tmpdir(), `ext-${Date.now()}.zip`);
  fs.writeFileSync(zf, zip.buf);
  const { execFileSync } = await import('node:child_process');
  const listing = execFileSync('python3', ['-c', `import zipfile,sys,json;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps({'names':z.namelist(),'m':json.loads(z.read('omise-yahoo-connect/manifest.json')),'bad':z.testzip()}))`, zf]).toString();
  const info = JSON.parse(listing);
  assert.equal(info.bad, null, 'zip không lỗi CRC');
  assert.ok(info.names.includes('omise-yahoo-connect/popup.js') && info.names.includes('omise-yahoo-connect/icon.png'));
  assert.deepEqual(info.m.permissions, ['cookies']);
  assert.ok(info.m.host_permissions.includes(`${base}/*`));
  // Khách không tạo được mã
  assert.equal((await client().post('/api/admin/yahoo-connect/token', {})).status, 401);
  const t = (await admin.post('/api/admin/yahoo-connect/token', { label: 'Yahoo phụ' })).data;
  assert.match(t.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await admin.get(`/api/admin/yahoo-connect/token/${t.ref}`)).data.used, false);
  const send = (body) => fetch(`${base}/api/yahoo-connect`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'chrome-extension://abcdefghijklmnop' }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, data: await r.json() }));
  const cookies = [{ name: 'Y', value: 'abc', domain: '127.0.0.1', path: '/', httpOnly: true, secure: false, sameSite: 'unspecified' }, { name: 'X', value: '1', domain: 'evil.com', path: '/' }];
  assert.equal((await send({ code: 'AAAA-BBBB', cookies })).status, 400, 'mã sai');
  let r = await send({ code: t.code.toLowerCase().replace('-', ' '), cookies });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.loggedIn, true);
  assert.equal(r.data.cookieCount, 1, 'chỉ giữ cookie yahoo, bỏ tên miền khác');
  assert.equal((await send({ code: t.code, cookies })).status, 400, 'mã chỉ dùng một lần');
  const st = (await admin.get(`/api/admin/yahoo-connect/token/${t.ref}`)).data;
  assert.equal(st.used, true);
  assert.equal(st.loggedIn, true);
  const acc = (await admin.get('/api/admin/yahoo-accounts')).data.accounts.find((a) => a.id === st.accountId);
  assert.equal(acc.label, 'Yahoo phụ');
  assert.equal(acc.status, 'ok');
  // Cập nhật đăng nhập cho tài khoản có sẵn
  const t2 = (await admin.post('/api/admin/yahoo-connect/token', { accountId: acc.id })).data;
  r = await send({ code: t2.code, cookies: [{ name: 'Y', value: 'abc', domain: '127.0.0.1', path: '/' }, { name: 'T', value: 'new', domain: '127.0.0.1', path: '/' }] });
  assert.equal(r.data.accountId, acc.id);
  // Cookie không hợp lệ (chưa đăng nhập) -> lưu nhưng báo chưa đăng nhập được
  const t3 = (await admin.post('/api/admin/yahoo-connect/token', { accountId: acc.id })).data;
  r = await send({ code: t3.code, cookies: [{ name: 'Z', value: '1', domain: '127.0.0.1', path: '/' }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.loggedIn, false);
});
