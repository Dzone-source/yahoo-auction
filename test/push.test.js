// Thông báo đẩy (Web Push): đăng ký trình duyệt, gửi khi có thông báo mới, tự xóa đăng ký hết hạn.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const require = createRequire(import.meta.url);
const ece = require('http_ece');
const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);

process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
process.env.SECRET_KEY = 'test-secret-key-0123456789';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // chỉ trong test: dịch vụ push giả dùng chứng chỉ tự ký

// ---- Dịch vụ push giả (HTTPS) ----
const received = [];
let pushServer;
let pushBase;
const b64u = (buf) => Buffer.from(buf).toString('base64url');
function browserKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } };
}

let server;
let base;
let query;
before(async () => {
  if (!TEST_DB) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
  pushServer = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(req.url.startsWith('/gone') ? 410 : 201).end();
    });
  });
  await new Promise((r) => pushServer.listen(0, '127.0.0.1', r));
  pushBase = `https://127.0.0.1:${pushServer.address().port}`;

  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
  ({ query } = await import('../src/db.js'));
  await resetDb();
  await ensureAdminFromEnv();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  pushServer?.close();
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
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b) };
}

let cust;
let custId;
const phone = browserKeys();

test('khóa VAPID tự sinh, khóa bí mật được mã hóa; khách đăng ký trình duyệt', async () => {
  const k1 = (await client().get('/api/push/key')).data.publicKey;
  assert.match(k1, /^[A-Za-z0-9_-]{80,}$/);
  assert.equal((await client().get('/api/push/key')).data.publicKey, k1, 'giữ nguyên khóa');
  const priv = (await query("SELECT value FROM settings WHERE skey = 'vapid_private'"))[0].value;
  assert.ok(priv.startsWith('enc:'), 'khóa bí mật không lưu dạng thô');

  cust = client();
  custId = (await cust.post('/api/auth/register', { name: 'K', email: 'k@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true })).data.user.id;
  assert.equal((await client().post('/api/push/subscribe', { subscription: { endpoint: `${pushBase}/p/1`, keys: phone.keys } })).status, 401);
  assert.equal((await cust.post('/api/push/subscribe', { subscription: { endpoint: 'http://x', keys: phone.keys } })).status, 400);
  assert.equal((await cust.post('/api/push/subscribe', { subscription: { endpoint: `${pushBase}/p/phone`, keys: phone.keys } })).status, 200);
  // Đăng ký lại cùng trình duyệt -> không nhân đôi
  await cust.post('/api/push/subscribe', { subscription: { endpoint: `${pushBase}/p/phone`, keys: phone.keys } });
  assert.equal((await cust.get('/api/push/status')).data.devices, 1);
});

test('có thông báo mới -> gửi push đã mã hóa tới trình duyệt; giải mã ra đúng nội dung', async () => {
  const { createNotification } = await import('../src/notify.js');
  received.length = 0;
  await createNotification(custId, { type: 'journey', bidId: null, title: 'Đơn #7 đã về kho Việt Nam', message: 'Mời bạn tới lấy hàng.', link: '/orders?tab=journey' });
  assert.equal(received.length, 1);
  const r = received[0];
  assert.equal(r.url, '/p/phone');
  assert.match(r.headers.authorization, /^vapid t=.+, k=.+/);
  assert.equal(r.headers['content-encoding'], 'aes128gcm');
  const plain = ece.decrypt(r.body, { version: 'aes128gcm', privateKey: phone.ecdh, authSecret: b64u(phone.auth) });
  const payload = JSON.parse(plain.toString('utf8'));
  assert.equal(payload.title, 'Đơn #7 đã về kho Việt Nam');
  assert.equal(payload.body, 'Mời bạn tới lấy hàng.');
  assert.equal(payload.url, '/orders?tab=journey');
  // Thông báo trong web vẫn được lưu như cũ
  assert.equal((await cust.get('/api/notifications')).data.unread, 1);
});

test('trình duyệt đã hủy (410) -> tự xóa đăng ký; nút gửi thử; tắt thông báo', async () => {
  const pc = browserKeys();
  await cust.post('/api/push/subscribe', { subscription: { endpoint: `${pushBase}/gone/pc`, keys: pc.keys } });
  assert.equal((await cust.get('/api/push/status')).data.devices, 2);
  received.length = 0;
  const t = await cust.post('/api/push/test');
  assert.equal(t.data.sent, 1);
  assert.equal(received.length, 2);
  assert.equal((await cust.get('/api/push/status')).data.devices, 1, 'đăng ký 410 đã bị xóa');
  await cust.post('/api/push/unsubscribe', { endpoint: `${pushBase}/p/phone` });
  assert.equal((await cust.get('/api/push/status')).data.devices, 0);
  assert.equal((await cust.post('/api/push/test')).status, 400);
});
