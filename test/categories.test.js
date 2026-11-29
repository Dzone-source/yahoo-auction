// Danh mục kiểu Yahoo với tên tiếng Việt dịch sẵn.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';
import { dictVi, TOP_CATEGORIES } from '../src/category-names.js';

const dbTest = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

nodeTest('từ điển: tên Yahoo thường gặp có tiếng Việt, tên Latin giữ nguyên', () => {
  assert.equal(dictVi('おもちゃ、ゲーム'), 'Đồ chơi, game');
  assert.equal(dictVi('ニンテンドースイッチソフト'), 'Game Nintendo Switch');
  assert.equal(dictVi('Nintendo'), 'Nintendo');
  assert.equal(dictVi('知らないカテゴリ'), null);
  assert.equal(new Set(TOP_CATEGORIES.map((c) => c.id)).size, TOP_CATEGORIES.length);
});

// Trang danh mục giả: "おもちゃ、ゲーム" với 2 danh mục con.
const searchHtml = fs.readFileSync(path.join(dir, 'search.html'), 'utf8');
function categoryPage(id, name, children) {
  return searchHtml.replace(/(<script id="__NEXT_DATA__"[^>]*>)(.*?)(<\/script>)/s, (m, a, json, c) => {
    const d = JSON.parse(json);
    const l = d.props.pageProps.initialState.search.items.listing;
    l.modules.category = { current: { id, name, count: 999 }, children };
    l.metadata.categories[0].path = [{ id: 0, name: 'すべて' }, { id, name }];
    return a + JSON.stringify(d) + c;
  });
}
const realFetch = globalThis.fetch;
let yahooCalls = 0;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (url.startsWith('https://auctions.yahoo.co.jp/category/list/25464/')) {
    yahooCalls++;
    return new Response(categoryPage(25464, 'おもちゃ、ゲーム', [
      { id: 27727, name: 'ゲーム', count: 5000 },
      { id: 2084999, name: '知らないカテゴリ', count: 12, isLeaf: true },
    ]));
  }
  if (url.startsWith('https://auctions.yahoo.co.jp/search/')) return new Response(searchHtml);
  if (url.startsWith('https://auctions.yahoo.co.jp/jp/auction/')) return new Response(fs.readFileSync(path.join(dir, 'item.html'), 'utf8'));
  if (url.startsWith('https://translate.googleapis.com/')) return new Response('', { status: 302, headers: { location: 'https://www.google.com/sorry' } });
  if (url.includes('yahoo.co.jp')) return new Response('not found', { status: 404 });
  throw new Error(`unexpected fetch ${url}`);
};
process.env.TRANSLATE_PROVIDERS = 'google';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';

let server;
let base;
let cats;
before(async () => {
  if (!TEST_DB) return;
  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
  cats = await import('../src/categories.js');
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

dbTest('/api/categories: đủ danh mục cấp 1 tiếng Việt, kể cả khi chưa tải gì từ Yahoo', async () => {
  const r = await client().get('/api/categories');
  assert.equal(r.status, 200);
  assert.equal(r.data.categories.length, TOP_CATEGORIES.length);
  const toys = r.data.categories.find((c) => c.id === 25464);
  assert.equal(toys.name, 'Đồ chơi, game');
  assert.equal(toys.icon, '🎮');
  assert.deepEqual(toys.children, []);
});

dbTest('làm mới từ Yahoo: học danh mục con, tên dịch sẵn, tên lạ để trống cho trình duyệt dịch', async () => {
  const n = await cats.refreshChildren(25464);
  assert.equal(n, 2);
  const toys = (await client().get('/api/categories')).data.categories.find((c) => c.id === 25464);
  assert.equal(toys.count, 999);
  assert.deepEqual(toys.children.map((k) => [k.id, k.name, k.count]), [[27727, 'Game', 5000], [2084999, '知らないカテゴリ', 12]]);
  // Danh mục cấp 1 khác lỗi 404 -> bỏ qua, không làm hỏng cả lượt
  yahooCalls = 0;
  assert.equal(await cats.refreshTopCategories({ force: true, delayMs: 0 }), 1);
  assert.equal(yahooCalls, 1);
});

dbTest('tìm kiếm và trang sản phẩm gắn tên danh mục tiếng Việt', async () => {
  const s = await (await realFetch(`${base}/api/search?q=nintendo`)).json();
  const byId = Object.fromEntries(s.categories.map((c) => [c.id, c.nameVi]));
  assert.equal(byId[25464], 'Đồ chơi, game');
  assert.equal(byId[21600], 'Sách, tạp chí');
  assert.ok(Array.isArray(s.categoryPath));

  const it = await (await realFetch(`${base}/api/item/u1253589055`)).json();
  assert.ok(it.categoryPath.length > 0);
  assert.equal(it.categoryPath[0].nameVi, dictVi(it.categoryPath[0].name) || it.categoryPath[0].nameVi);
  assert.ok(it.categoryPath.every((c) => 'nameVi' in c));
});

dbTest('admin sửa tên tiếng Việt; để trống thì về tên từ điển', async () => {
  const admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  assert.equal((await client().get('/api/admin/categories')).status, 401);
  let r = await admin.get('/api/admin/categories?untranslated=1');
  assert.ok(r.data.categories.some((c) => c.id === 2084999));
  assert.ok(r.data.untranslated >= 1);
  assert.equal((await admin.put('/api/admin/categories/2084999', { vi: 'Danh mục lạ' })).status, 200);
  assert.equal((await admin.put('/api/admin/categories/27727', { vi: 'Trò chơi điện tử' })).status, 200);
  let toys = (await client().get('/api/categories')).data.categories.find((c) => c.id === 25464);
  assert.deepEqual(toys.children.map((k) => k.name), ['Trò chơi điện tử', 'Danh mục lạ']);
  // Làm mới từ Yahoo không ghi đè tên sửa tay
  await cats.refreshChildren(25464);
  toys = (await client().get('/api/categories')).data.categories.find((c) => c.id === 25464);
  assert.equal(toys.children[0].name, 'Trò chơi điện tử');
  // Để trống -> về từ điển
  await admin.put('/api/admin/categories/27727', { vi: '' });
  toys = (await client().get('/api/categories')).data.categories.find((c) => c.id === 25464);
  assert.equal(toys.children[0].name, 'Game');
  assert.equal((await admin.put('/api/admin/categories/1', { vi: 'x' })).status, 404);
});
