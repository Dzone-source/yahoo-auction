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

test('khách chưa đăng nhập: xem được tìm kiếm, nhưng chi tiết sản phẩm cần đăng ký (chỉ có bản xem trước)', async () => {
  assert.equal((await realFetch(`${base}/api/search?q=nintendo`)).status, 200);
  const r = await realFetch(`${base}/api/item/u1253589055`);
  assert.equal(r.status, 401);
  assert.equal((await r.json()).code, 'login_required');
  assert.equal((await realFetch(`${base}/api/item/u1253589055/live`)).status, 401);
  assert.equal((await realFetch(`${base}/api/item/u1253589055/live?preview=1`)).status, 401, 'xem trước chỉ cho trang sản phẩm');
  const p = await realFetch(`${base}/api/item/u1253589055?preview=1`);
  assert.equal(p.status, 200);
  const it = await p.json();
  assert.equal(it.preview, true);
  assert.ok(it.title && it.price > 0);
  assert.equal(it.descriptionHtml, undefined, 'không lộ mô tả');
  assert.equal(it.images, undefined);
  assert.equal((await (await realFetch(`${base}/api/config`)).json()).requireLoginItem, true);
  // Tắt chế độ này: khách xem chi tiết tự do (các test bên dưới dùng chế độ này)
  const { setSetting } = await import('../src/db.js');
  await setSetting('require_login_item', '0');
  assert.equal((await realFetch(`${base}/api/item/u1253589055`)).status, 200);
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

test('GET /api/item/:id/live trả giá hiện tại để trang tự đồng bộ theo nhịp máy chủ (mặc định 3 phút)', async () => {
  const r = await realFetch(`${base}/api/item/u1253589055/live`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const d = await r.json();
  assert.equal(typeof d.price, 'number');
  assert.equal(typeof d.bids, 'number');
  assert.equal(d.syncMs, 180000);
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

test('SEO: mỗi trang có tiêu đề/mô tả/canonical riêng; trang riêng tư noindex; robots.txt và sitemap.xml', async () => {
  const home = await (await realFetch(base + '/')).text();
  assert.match(home, /<title>Đấu giá hộ Yahoo Nhật, mua đồ Nhật cũ, xách tay \| Omise<\/title>/);
  assert.match(home, /class="site-footer"[\s\S]*href="\/dau-gia-ho-yahoo"/, 'chân trang có liên kết tới trang dịch vụ');
  // Trang đích SEO: nội dung có sẵn trong HTML (không cần JavaScript), FAQ + Service + Breadcrumb
  for (const [slug, kw] of [['dau-gia-ho-yahoo', /Đấu giá hộ Yahoo/], ['xach-tay-hang-nhat', /Xách tay hàng Nhật/], ['mua-do-nhat-cu', /Mua đồ Nhật cũ/]]) {
    const lp = await (await realFetch(`${base}/${slug}`)).text();
    assert.match(lp, new RegExp(`<main id="app"[^>]*><article class="panel landing" data-slug="${slug}">`));
    assert.match(lp, /<h1>[^<]+<\/h1>/);
    assert.match(lp.match(/<title>([^<]*)<\/title>/)[1], kw);
    assert.ok(lp.match(/<title>([^<]*)<\/title>/)[1].length <= 60, `${slug}: tiêu đề ≤ 60`);
    assert.ok(lp.match(/<meta name="description" content="([^"]*)"/)[1].length <= 160, `${slug}: mô tả ≤ 160`);
    assert.match(lp, /"@type":"FAQPage"/);
    assert.match(lp, /"@type":"Service"/);
    assert.match(lp, new RegExp(`<link rel="canonical" href="[^"]+/${slug}">`));
    const api = await (await realFetch(`${base}/api/pages/${slug}`)).json();
    assert.match(api.html, /class="lp-faq"/);
  }
  assert.equal((await realFetch(`${base}/api/pages/khong-co`)).status, 404);
  assert.match(home, /<meta property="og:image:width" content="1200">/);
  // Tiêu đề ≤ 60 ký tự, mô tả ≤ 160 ký tự
  assert.ok(home.match(/<title>([^<]*)<\/title>/)[1].length <= 60);
  assert.ok(home.match(/<meta name="description" content="([^"]*)"/)[1].length <= 160);
  assert.match(home, /<link rel="canonical" href="http:\/\/[^"]+\/">/);
  assert.match(home, /"@type":"WebSite"/);
  assert.equal((home.match(/<title>/g) || []).length, 1, 'chỉ một thẻ title');
  const item = await (await realFetch(base + '/item/u1253589055')).text();
  assert.match(item, /<link rel="canonical" href="[^"]+\/item\/u1253589055">/);
  assert.match(item, /<meta property="og:type" content="product">/);
  assert.match(item, /"@type":"Product"/);
  assert.match(item, /"@type":"BreadcrumbList"/);
  assert.match(item, /"priceCurrency":"JPY"/);
  const ship = await (await realFetch(base + '/shipping')).text();
  assert.match(ship, /<title>Bảng giá ship hàng Nhật về Việt Nam \| Omise<\/title>/);
  const proc = await (await realFetch(base + '/process')).text();
  assert.match(proc, /<title>Quy trình đấu giá Yahoo Nhật Bản/);
  const sm2 = await (await realFetch(base + '/sitemap.xml')).text();
  assert.match(sm2, /\/process<\/loc>/);
  assert.match(sm2, /\/dau-gia-ho-yahoo<\/loc>/);
  assert.match(sm2, /\/mua-do-nhat-cu<\/loc>/);
  for (const p of ['/login', '/account', '/orders', '/cart']) {
    assert.match(await (await realFetch(base + p)).text(), /<meta name="robots" content="noindex, nofollow">/, p);
  }
  const robots = await (await realFetch(base + '/robots.txt')).text();
  assert.match(robots, /Disallow: \/api\//);
  assert.doesNotMatch(robots, /Disallow: \/img/, 'Google tải được ảnh sản phẩm');
  assert.match(robots, /Disallow: \/search\?q=/);
  // Trang chủ trả sẵn nội dung (h1, danh mục, dịch vụ) – không cần JavaScript
  assert.match(home, /<main id="app"[^>]*><div class="home"><section class="home-hero"><h1>/);
  assert.match(home, /href="\/search\?category=25464"/);
  assert.match(home, /max-image-preview:large/);
  // Trang danh mục: tiêu đề riêng + breadcrumb
  const cat = await (await realFetch(base + '/search?category=23632')).text();
  assert.match(cat, /<title>Điện tử, AV, máy ảnh Nhật cũ &amp; mới/);
  assert.match(cat, /"@type":"BreadcrumbList"/);
  assert.match(cat, /"@type":"CollectionPage"/);
  assert.match(robots, /Sitemap: http:\/\/.+\/sitemap\.xml/);
  const sm = await realFetch(base + '/sitemap.xml');
  assert.match(sm.headers.get('content-type'), /xml/);
  const smText = await sm.text();
  assert.match(smText, /<loc>http:\/\/[^<]+\/search\?category=23632<\/loc><lastmod>\d{4}-\d\d-\d\d<\/lastmod>/);
  // Ký tự đặc biệt trong từ khóa không phá được HTML
  const xss = await (await realFetch(base + '/search?q=%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E')).text();
  assert.doesNotMatch(xss, /<script>alert\(1\)/);
});

test('header bảo mật: CSP, chống nhúng khung, nosniff', async () => {
  for (const p of ['/', '/api/config']) {
    const r = await realFetch(base + p);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(r.headers.get('content-security-policy'), /script-src 'self'(;|$)/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-powered-by'), null);
  }
});
