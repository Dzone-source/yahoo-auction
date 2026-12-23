// Giỏ hàng: thêm/bỏ, không trùng, gộp giỏ của khách chưa đăng nhập, giá hiện tại.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const end = new Date(Date.now() + 2 * 86400e3).toISOString();
const itemHtml = () => fs.readFileSync(path.join(dir, 'item.html'), 'utf8')
  .replace(/"endTime":"[^"]+"/, `"endTime":"${end}"`).replace(/"status":"[a-z]+"/, '"status":"open"');

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (/\/jp\/auction\/(u1253589055|x1111111111)/.test(url)) return new Response(itemHtml());
  if (url.includes('/jp/auction/')) return new Response('not found', { status: 404 });
  throw new Error(`unexpected fetch ${url}`);
};
process.env.AUTH_RATE_LIMIT = '1000';

let server;
let base;
before(async () => {
  if (!TEST_DB) return;
  const { createApp } = await import('../src/server.js');
  await resetDb();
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
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), del: (p) => call('DELETE', p) };
}

let cust;
test('thêm / bỏ sản phẩm khỏi giỏ, không trùng, số lượng hiện trên /api/config', async () => {
  assert.equal((await client().get('/api/cart')).status, 401);
  cust = client();
  await cust.post('/api/auth/register', { name: 'K', email: 'k@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  assert.equal((await cust.post('/api/cart', { auctionId: 'abc' })).status, 400);
  let r = await cust.post('/api/cart', { auctionId: 'https://auctions.yahoo.co.jp/jp/auction/u1253589055' });
  assert.equal(r.status, 201);
  assert.equal(r.data.count, 1);
  r = await cust.post('/api/cart', { auctionId: 'u1253589055' });
  assert.equal(r.status, 200);
  assert.equal(r.data.added, false);
  assert.equal((await cust.get('/api/config')).data.user.cartCount, 1);
  const list = (await cust.get('/api/cart')).data.items;
  assert.equal(list.length, 1);
  assert.equal(list[0].auctionId, 'u1253589055');
  assert.ok(list[0].title.length > 0);
  assert.equal(typeof list[0].price, 'number');
  assert.equal(list[0].ended, false);
  assert.deepEqual((await cust.get('/api/cart/ids')).data.ids, ['u1253589055']);
  r = await cust.del('/api/cart/u1253589055');
  assert.equal(r.data.count, 0);
});

test('gộp giỏ hàng lưu trên trình duyệt khi đăng nhập (bỏ mã lỗi / không còn)', async () => {
  const r = await cust.post('/api/cart/merge', { ids: ['u1253589055', 'x1111111111', 'x9999999999', 'rác'] });
  assert.equal(r.data.added, 2);
  assert.equal(r.data.count, 2);
  // Khách khác không thấy giỏ của người này
  const other = client();
  await other.post('/api/auth/register', { name: 'O', email: 'o@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  assert.equal((await other.get('/api/cart')).data.items.length, 0);
});

test('phiên đã kết thúc tự bỏ khỏi giỏ hàng', async () => {
  const { query, one } = await import('../src/db.js');
  const u = await one("SELECT id FROM users WHERE email = 'k@example.com'");
  await query(
    `INSERT INTO cart_items (user_id, auction_id, title, price_jpy, end_time, created_at)
     VALUES (?, 'x2222222222', 'Hết giờ', 100, UTC_TIMESTAMP() - INTERVAL 1 MINUTE, UTC_TIMESTAMP())`,
    [u.id],
  );
  const before = Number((await one('SELECT COUNT(*) AS n FROM cart_items WHERE user_id = ?', [u.id])).n);
  assert.equal(before, 3);
  const list = (await cust.get('/api/cart')).data.items;
  assert.ok(!list.some((x) => x.auctionId === 'x2222222222'));
  assert.equal(list.length, 2);
  assert.equal((await cust.get('/api/config')).data.user.cartCount, 2);
  assert.equal(Number((await one("SELECT COUNT(*) AS n FROM cart_items WHERE auction_id = 'x2222222222'")).n), 0);
});
