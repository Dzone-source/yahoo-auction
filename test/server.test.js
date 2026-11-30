import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name) => fs.readFileSync(path.join(dir, name), 'utf8');

// Giả lập Yahoo và Google Translate để test không cần mạng.
const realFetch = globalThis.fetch;
const calls = [];
let translateDown = false;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  calls.push(url);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (url.startsWith('https://auctions.yahoo.co.jp/search/')) return new Response(fixture('search.html'), { status: 200 });
  if (url.startsWith('https://auctions.yahoo.co.jp/jp/auction/u1253589055')) return new Response(fixture('item.html'), { status: 200 });
  if (url.startsWith('https://auctions.yahoo.co.jp/jp/auction/')) return new Response('not found', { status: 404 });
  if (url.startsWith('https://translate.googleapis.com/')) {
    if (translateDown) return new Response('', { status: 302, headers: { location: 'https://www.google.com/sorry' } });
    const q = new URLSearchParams(String(init.body)).get('q');
    const out = q.split('\n').map((line) => `VI:${line}`).join('\n');
    return Response.json([[[out, q]], null, 'ja']);
  }
  throw new Error(`unexpected fetch ${url}`);
};

process.env.TRANSLATE_PROVIDERS = 'google';
const { createApp } = await import('../src/server.js');
let server;
let base;

before(async () => {
  if (!TEST_DB) return;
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

test('GET /api/search trả về sản phẩm có tiêu đề đã dịch', async () => {
  const r = await realFetch(`${base}/api/search?q=nintendo&translate=1`);
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.items.length, 5);
  for (const it of data.items) {
    if (/[぀-ヿ一-鿿]/.test(it.title)) assert.equal(it.titleVi, `VI:${it.title.trim()}`);
  }
  assert.equal(data.translation.provider, 'google');
  assert.ok(data.categories[0].nameVi.startsWith('VI:'));
});

test('GET /api/search mặc định không dịch trên máy chủ (trình duyệt tự dịch)', async () => {
  calls.length = 0;
  const data = await (await realFetch(`${base}/api/search?q=nintendo`)).json();
  assert.equal(data.items.length, 5);
  assert.ok(data.items.every((it) => it.titleVi === null));
  assert.ok(!calls.some((u) => u.startsWith('https://translate.googleapis.com/')));
});

test('GET /api/search với qja (từ khóa tiếng Nhật do trình duyệt dịch sẵn) -> tìm bằng qja, không gọi dịch từ khóa', async () => {
  calls.length = 0;
  const r = await realFetch(`${base}/api/search?q=${encodeURIComponent('đồng hồ seiko')}&qja=${encodeURIComponent('セイコー 時計')}&translate=0`);
  const data = await r.json();
  assert.equal(data.query, 'セイコー 時計');
  assert.equal(data.queryJa, 'セイコー 時計');
  assert.equal(data.queryJaBy, 'browser');
  const yahooUrl = calls.find((u) => u.startsWith('https://auctions.yahoo.co.jp/search/'));
  assert.equal(new URL(yahooUrl).searchParams.get('p'), 'セイコー 時計');
  assert.ok(!calls.some((u) => u.startsWith('https://translate.googleapis.com/')));
});

test('GET /api/search với link Yahoo -> chuyển hướng tới trang sản phẩm', async () => {
  const r = await realFetch(`${base}/api/search?q=${encodeURIComponent('https://auctions.yahoo.co.jp/jp/auction/u1253589055')}`);
  assert.deepEqual(await r.json(), { redirect: '/item/u1253589055' });
});

test('GET /api/item/:id trả về ảnh và mô tả đã dịch', async () => {
  const r = await realFetch(`${base}/api/item/u1253589055?translate=1`);
  assert.equal(r.status, 200);
  const it = await r.json();
  assert.ok(it.images.length >= 5);
  assert.ok(it.vi.title.startsWith('VI:'));
  assert.ok(it.vi.description.includes('VI:'));
  assert.equal(it.vi.categoryPath.length, it.categoryPath.length);
});

test('dịch lỗi -> vẫn trả dữ liệu gốc kèm thông báo lỗi', async () => {
  translateDown = true;
  try {
    const r = await realFetch(`${base}/api/translate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: ['未翻訳のテキスト', '翻訳済み?'] }),
    });
    const data = await r.json();
    assert.equal(r.status, 200);
    // Không dịch được -> null; giao diện sẽ hiển thị bản gốc.
    assert.deepEqual(data.texts, [null, null]);
    assert.match(data.error, /google: Google tạm chặn/);
  } finally {
    translateDown = false;
  }
});

test('GET /api/item/:id/live trả giá hiện tại để trang tự đồng bộ mỗi phút', async () => {
  const r = await realFetch(`${base}/api/item/u1253589055/live`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const d = await r.json();
  assert.equal(typeof d.price, 'number');
  assert.equal(typeof d.bids, 'number');
  assert.equal(d.syncMs, 60000);
  assert.equal((await realFetch(`${base}/api/item/abc/live`)).status, 400);
});

test('GET /api/item với mã không tồn tại -> 404', async () => {
  const r = await realFetch(`${base}/api/item/x9999999999`);
  assert.equal(r.status, 404);
  assert.match((await r.json()).error, /Không tìm thấy/);
});

test('GET /api/item với mã sai định dạng -> 400', async () => {
  const r = await realFetch(`${base}/api/item/abc`);
  assert.equal(r.status, 400);
});

test('/img chỉ cho phép máy chủ ảnh của Yahoo', async () => {
  const r = await realFetch(`${base}/img?url=${encodeURIComponent('https://evil.example.com/a.jpg')}`);
  assert.equal(r.status, 403);
  const r2 = await realFetch(`${base}/img?url=${encodeURIComponent('http://169.254.169.254/latest')}`);
  assert.equal(r2.status, 403);
  const r3 = await realFetch(`${base}/img?url=${encodeURIComponent('https://yimg.jp.evil.com/a.jpg')}`);
  assert.equal(r3.status, 403);
});

test('POST /api/translate kiểm tra đầu vào', async () => {
  const bad = await realFetch(`${base}/api/translate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"texts":"x"}' });
  assert.equal(bad.status, 400);
  const ok = await realFetch(`${base}/api/translate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texts: ['こんにちは', 'abc'] }) });
  assert.deepEqual((await ok.json()).texts, ['VI:こんにちは', 'abc']);
});

test('trang giao diện được phục vụ cho các đường dẫn SPA', async () => {
  for (const p of ['/', '/search?q=a', '/item/u1253589055', '/terms']) {
    const r = await realFetch(base + p);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /<main id="app"/);
  }
});
