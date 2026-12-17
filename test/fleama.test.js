import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFleamaSearchHtml, parseFleamaItemHtml, buildFleamaSearchUrl, parseFleamaId, fleamaUrl, searchFleama, getFleamaItem } from '../src/fleama.js';
import { parseAuctionId, getShipping, parseFleaFromAuctionsHtml, parseSearchHtml } from '../src/yahoo.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

test('mã Yahoo!フリマ: link / mã fm- -> mã nội bộ có tiền tố, không lẫn với mã đấu giá', () => {
  assert.equal(parseFleamaId('https://paypayfleamarket.yahoo.co.jp/item/z749112072'), 'fm-z749112072');
  assert.equal(parseFleamaId('https://paypayfleamarket.yahoo.co.jp/item/Q1255979434?x=1'), 'fm-q1255979434');
  assert.equal(parseAuctionId('fm-z749112072'), 'fm-z749112072');
  assert.equal(parseAuctionId('https://paypayfleamarket.yahoo.co.jp/item/z749112072'), 'fm-z749112072');
  assert.equal(parseAuctionId('x1254170976'), 'x1254170976');
  assert.equal(parseFleamaId('x1254170976'), null);
  assert.equal(fleamaUrl('fm-z749112072'), 'https://paypayfleamarket.yahoo.co.jp/item/z749112072');
});

test('URL tìm kiếm Yahoo!フリマ: từ khóa, sắp xếp, tình trạng, giá, chỉ hàng đang bán', () => {
  const u = new URL(buildFleamaSearchUrl({ q: 'nintendo switch', page: 2, sort: 'price_asc', condition: 'new', min: 1000, max: 5000 }));
  assert.equal(u.pathname, '/search/nintendo%20switch');
  assert.equal(u.searchParams.get('page'), '2');
  assert.equal(u.searchParams.get('sort'), 'price');
  assert.equal(u.searchParams.get('order'), 'asc');
  assert.equal(u.searchParams.get('open'), '1');
  assert.equal(u.searchParams.get('conditions'), 'NEW');
  assert.equal(u.searchParams.get('minPrice'), '1000');
  assert.equal(u.searchParams.get('maxPrice'), '5000');
  assert.equal(new URL(buildFleamaSearchUrl({ category: 2511 })).pathname, '/category/2511');
});

test('đọc kết quả tìm kiếm: giá cố định, bỏ hàng đã bán, mã có tiền tố fm-', () => {
  const r = parseFleamaSearchHtml(read('fleama-search.html'));
  assert.equal(r.total, 149999);
  assert.equal(r.items.length, 2, 'bỏ hàng SOLD');
  const it = r.items[0];
  assert.match(it.id, /^fm-[a-z]\d+$/);
  assert.equal(it.isFixedPrice, true);
  assert.equal(it.buyNowPrice, it.price);
  assert.equal(it.endTime, null);
  assert.equal(it.shipFeeJpy, 0);
  assert.match(it.image, /^https:\/\/auc-pctr\.c\.yimg\.jp\//);
});

test('đọc chi tiết sản phẩm: mua ngay = giá, gồm ship Nhật, mô tả được làm sạch', async () => {
  const it = parseFleamaItemHtml(read('fleama-item.html'));
  assert.equal(it.id, 'fm-z749112072');
  assert.equal(it.market, 'fm');
  assert.equal(it.status, 'open');
  assert.equal(it.price, 4500);
  assert.equal(it.buyNowPrice, 4500);
  assert.equal(it.initPrice, 4500);
  assert.equal(it.bids, 0);
  assert.equal(it.chargeForShipping, 'seller');
  assert.equal(it.images.length, 2);
  assert.equal(it.seller.location, '岡山県');
  assert.equal(it.conditionVi, 'Không có vết xước/bẩn rõ');
  assert.ok(!/<script/i.test(it.descriptionHtml), 'không có thẻ script');
  assert.match(it.descriptionHtml, /&lt;script&gt;/);
  const ship = await getShipping(it);
  assert.equal(ship.status, 'free');
  assert.equal(ship.feeJpy, 0);
  // Hàng đã bán -> đóng
  const sold = parseFleamaItemHtml(read('fleama-item.html').replace(/"status": ?"OPEN"/, '"status":"SOLD"'));
  assert.equal(sold.status, 'closed');
});

test('không có kết quả thật (404 + isZeroMatch) -> trống; 404 không có dữ liệu -> báo lỗi, không giả là trống', () => {
  const page = (search) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { initialState: { searchState: { search } } } })}</script>`;
  const r = parseFleamaSearchHtml(page({ isZeroMatch: true, result: { totalResultsAvailable: 0, items: [] } }));
  assert.equal(r.total, 0);
  assert.deepEqual(r.items, []);
  assert.throws(() => parseFleamaSearchHtml(page({ isZeroMatch: false, searchParams: { query: 'x' } })), (e) => e.status === 503);
  assert.equal(new URL(buildFleamaSearchUrl({ q: 'a/b' })).pathname, '/search/a%20b');
});

test('dự phòng: hàng Yahoo!フリマ trong kết quả "Mua ngay" của Yahoo! Auctions -> mã fm-, giá mua ngay', () => {
  const html = read('search.html').replace('"isFleamarketItem":false', '"isFleamarketItem":true');
  const r = parseFleaFromAuctionsHtml(html);
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.equal(it.id, 'fm-x1254170976');
  assert.equal(it.market, 'fm');
  assert.equal(it.price, 5800);
  assert.equal(it.buyNowPrice, 5800);
  assert.equal(it.endTime, null);
  assert.equal(it.url, 'https://paypayfleamarket.yahoo.co.jp/item/x1254170976');
  // Kết quả đấu giá thường vẫn bỏ hàng フリマ.
  assert.ok(!parseSearchHtml(html).items.some((x) => x.id === 'x1254170976'));
});

test('Yahoo!フリマ chặn máy chủ (tìm kiếm trống + trang sản phẩm 404): tìm qua Yahoo! Auctions, trang chi tiết rút gọn', async () => {
  const withheld = '<html><script id="__NEXT_DATA__" type="application/json">{"props":{"initialState":{"searchState":{"search":{"isZeroMatch":false,"result":{"items":[],"totalResultsAvailable":0}}}}}}</script></html>';
  const auctions = read('search.html').replace('"isFleamarketItem":false', '"isFleamarketItem":true');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith('https://paypayfleamarket.yahoo.co.jp/search/')) return new Response(withheld, { status: 404 });
    if (u.startsWith('https://paypayfleamarket.yahoo.co.jp/item/')) return new Response('<html>not found</html>', { status: 404 });
    if (u.startsWith('https://auctions.yahoo.co.jp/search/search')) return new Response(auctions, { status: 200 });
    throw new Error('unexpected ' + u);
  };
  try {
    const r = await searchFleama({ q: 'switch-fallback-test' });
    assert.equal(r.fallback, true);
    assert.deepEqual(r.items.map((i) => i.id), ['fm-x1254170976']);
    assert.equal(r.items[0].snap, undefined);
    const item = await getFleamaItem('fm-x1254170976');
    assert.equal(item.limited, true);
    assert.equal(item.status, 'open');
    assert.equal(item.price, 5800);
    assert.equal(item.buyNowPrice, 5800);
    assert.equal(item.seller.location, '大阪府');
    assert.ok(item.images[0].url.startsWith('https://auctions.c.yimg.jp/images.auctions.yahoo.co.jp/'));
    await assert.rejects(getFleamaItem('fm-z123456789'), (e) => e.status === 404);
  } finally {
    globalThis.fetch = realFetch;
  }
});
