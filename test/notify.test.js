import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

// Giá trên "Yahoo" thay đổi được trong test.
let price = 16000;
// Mỗi phiên chỉ hỏi Yahoo tối đa 1 lần / 3 phút: xóa bộ nhớ đệm để giả lập đã qua một chu kỳ đồng bộ.
const checkAfterSync = async () => {
  (await import('../src/items.js')).clearItemCache();
  return (await import('../src/notify.js')).checkOutbids();
};
const itemHtml = () => fs.readFileSync(path.join(dir, 'item.html'), 'utf8')
  .replace(/"endTime":"[^"]+"/, `"endTime":"${new Date(Date.now() + 3 * 86400e3).toISOString()}"`)
  .replace(/"status":"[a-z]+"/, '"status":"open"')
  .replace(/"price":\d+/, `"price":${price}`)
  .replace(/"bids":\d+/, `"bids":${price > 16000 ? 3 : 0}`);
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (url.startsWith('https://auctions.yahoo.co.jp/jp/auction/u1253589055')) return new Response(itemHtml(), { status: 200 });
  if (url.startsWith('https://translate.googleapis.com/')) return Response.json([[['VI', 'x']]]);
  return new Response('{}', { status: 500 });
};
process.env.TRANSLATE_PROVIDERS = 'google';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';

let server;
let base;
let notify;
before(async () => {
  if (!TEST_DB) return;
  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
  notify = await import('../src/notify.js');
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
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      cookie = pair.endsWith('=') ? '' : pair;
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* bỏ qua */
    }
    return { status: res.status, data };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b) };
}

test('bị vượt giá -> tạo thông báo một lần; nâng giá rồi bị vượt lại -> báo lại', async () => {
  const admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  const cust = client();
  const reg = await cust.post('/api/auth/register', { name: 'K', email: 'k@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  await admin.post(`/api/admin/users/${reg.data.user.id}/wallet`, { amountVnd: 1000000 });

  price = 16000;
  const bid = (await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 18000 })).data.bid;
  assert.equal(await checkAfterSync(), 0, 'chưa vượt');

  price = 19000;
  assert.equal(await checkAfterSync(), 1);
  let n = await cust.get('/api/notifications?unread=1');
  assert.equal(n.data.unread, 1);
  assert.equal(n.data.notifications[0].type, 'outbid');
  assert.equal(n.data.notifications[0].link, '/item/u1253589055');
  assert.match(n.data.notifications[0].message, /19,000 ¥.*18,000 ¥/);
  assert.equal((await cust.get('/api/bids')).data.bids[0].outbidPriceJpy, 19000);

  price = 20000; // giá tiếp tục tăng: không báo lặp
  assert.equal(await checkAfterSync(), 0);

  // Khách đọc thông báo
  assert.equal((await cust.post(`/api/notifications/${n.data.notifications[0].id}/read`)).status, 200);
  assert.equal((await cust.get('/api/notifications?unread=1')).data.unread, 0);

  // Nâng giá -> hết trạng thái vượt; bị vượt lần nữa -> báo lại
  assert.equal((await cust.patch(`/api/bids/${bid.id}`, { maxBidJpy: 25000 })).status, 200);
  assert.equal((await cust.get('/api/bids')).data.bids[0].outbidPriceJpy, null);
  assert.equal(await checkAfterSync(), 0);
  price = 26000;
  assert.equal(await checkAfterSync(), 1);
  assert.equal((await cust.get('/api/notifications?unread=1')).data.unread, 1);
  // Người khác không đọc được thông báo của khách
  const other = client();
  await other.post('/api/auth/register', { name: 'O', email: 'o@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  assert.equal((await other.get('/api/notifications')).data.notifications.length, 0);
  assert.equal((await client().get('/api/notifications')).status, 401);
  assert.equal((await cust.post('/api/notifications/read-all')).status, 200);
  assert.equal((await cust.get('/api/notifications?unread=1')).data.unread, 0);
});
