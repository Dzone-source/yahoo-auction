// Bot Telegram cho admin: lưu token (mã hóa), tìm Chat ID, gửi thử, tự gửi tin khi có sự kiện cho admin.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
const TOKEN = '123456789:AAH_test-token_abcdefghijklmnopqrstuvwxyz';

// Máy chủ Telegram giả lập
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  const m = url.match(/^https:\/\/tg\.test\/bot([^/]+)\/(\w+)$/);
  if (!m) throw new Error(`unexpected fetch ${url}`);
  if (m[1] !== TOKEN) return Response.json({ ok: false, description: 'Unauthorized' }, { status: 401 });
  const body = JSON.parse(init.body || '{}');
  if (m[2] === 'getMe') return Response.json({ ok: true, result: { id: 1, is_bot: true, username: 'omise_admin_bot' } });
  if (m[2] === 'getUpdates') {
    return Response.json({ ok: true, result: [
      { update_id: 1, message: { chat: { id: 555111, type: 'private', first_name: 'Dũng' }, text: '/start' } },
      { update_id: 2, my_chat_member: { chat: { id: -1009998887, type: 'supergroup', title: 'Omise Admin' } } },
    ] });
  }
  if (m[2] === 'sendMessage') {
    if (body.chat_id === '404') return Response.json({ ok: false, description: 'Bad Request: chat not found' }, { status: 400 });
    sent.push(body);
    return Response.json({ ok: true, result: { message_id: sent.length } });
  }
  return Response.json({ ok: false, description: 'unknown method' }, { status: 404 });
};

process.env.TELEGRAM_API_BASE = 'https://tg.test';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';

let server;
let base;
let flushTelegram;
before(async () => {
  if (!TEST_DB) return;
  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
  ({ flushTelegram } = await import('../src/telegram.js'));
  await resetDb();
  await ensureAdminFromEnv();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  await closeDb();
});

function client() {
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await realFetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b) };
}

test('bot Telegram: cài token, tìm Chat ID, gửi thử, tự báo admin khi có khách mới', async () => {
  const admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  let st = (await admin.get('/api/admin/telegram')).data;
  assert.equal(st.tokenSet, false);
  assert.equal(st.enabled, false);

  // Token sai dạng / bị Telegram từ chối
  assert.equal((await admin.put('/api/admin/telegram', { token: 'abc' })).status, 400);
  const bad = await admin.put('/api/admin/telegram', { token: '123456789:AAH_wrong-token_abcdefghijklmnopqrstuvwx' });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /Token bot không đúng/);
  // Chưa có token/chat thì không bật được
  assert.equal((await admin.put('/api/admin/telegram', { enabled: true })).status, 400);

  st = (await admin.put('/api/admin/telegram', { token: TOKEN })).data;
  assert.equal(st.tokenSet, true);
  assert.equal(st.bot.username, 'omise_admin_bot');
  assert.ok(!JSON.stringify(st).includes(TOKEN), 'không trả token ra API');

  const det = (await admin.post('/api/admin/telegram/detect', {})).data;
  assert.deepEqual(det.chats.map((c) => c.id), ['555111', '-1009998887']);
  assert.equal(det.chats[1].name, 'Omise Admin');

  assert.equal((await admin.put('/api/admin/telegram', { chatIds: '555111, abc' })).status, 400);
  st = (await admin.put('/api/admin/telegram', { chatIds: '555111, -1009998887', enabled: true })).data;
  assert.deepEqual(st.chatIds, ['555111', '-1009998887']);
  assert.equal(st.enabled, true);

  const t = await admin.post('/api/admin/telegram/test', {});
  assert.equal(t.status, 200);
  assert.equal(t.data.sent, 2);
  assert.match(sent.at(-1).text, /Kết nối thành công/);

  // Khách mới đăng ký -> admin nhận tin Telegram (và thông báo trong trang quản trị)
  sent.length = 0;
  const c = client();
  assert.equal((await c.post('/api/auth/register', { name: 'Khách <Mới>', email: 'new@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true })).status, 201);
  await new Promise((r) => setTimeout(r, 50));
  await flushTelegram();
  assert.equal(sent.length, 2, 'gửi tới cả 2 chat');
  assert.match(sent[0].text, /Khách mới đăng ký/);
  assert.match(sent[0].text, /Khách &lt;Mới&gt;/, 'chống chèn HTML');
  assert.equal(sent[0].parse_mode, 'HTML');
  assert.ok((await admin.get('/api/notifications')).data.notifications.some((n) => n.type === 'admin_user'));

  // Tắt -> không gửi nữa; khách thường không vào được
  await admin.put('/api/admin/telegram', { enabled: false });
  sent.length = 0;
  await client().post('/api/auth/register', { name: 'Khách 2', email: 'new2@example.com', password: 'secret123', phone: '0912345679', acceptTerms: true });
  await new Promise((r) => setTimeout(r, 50));
  await flushTelegram();
  assert.equal(sent.length, 0);
  assert.equal((await c.get('/api/admin/telegram')).status, 403);

  // Xóa token -> tắt luôn
  st = (await admin.put('/api/admin/telegram', { clearToken: true })).data;
  assert.equal(st.tokenSet, false);
  assert.equal(st.enabled, false);
});
