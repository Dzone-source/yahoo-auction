import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSearchUrl,
  parseAuctionId,
  parseSearchHtml,
  parseItemHtml,
  htmlToText,
  sanitizeDescription,
  conditionVi,
} from '../src/yahoo.js';
import { splitLongText, needsTranslation } from '../src/translate.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name) => fs.readFileSync(path.join(dir, name), 'utf8');

test('parseAuctionId nhận mã và nhiều dạng URL', () => {
  assert.equal(parseAuctionId('x1254170976'), 'x1254170976');
  assert.equal(parseAuctionId('1253859155'), '1253859155');
  assert.equal(parseAuctionId('https://auctions.yahoo.co.jp/jp/auction/u1253589055?foo=1'), 'u1253589055');
  assert.equal(parseAuctionId('https://page.auctions.yahoo.co.jp/jp/auction/B1253437769'), 'b1253437769');
  assert.equal(parseAuctionId('https://auctions.yahoo.co.jp/jp/show/qanda?aID=x1254170976'), 'x1254170976');
  assert.equal(parseAuctionId('nintendo switch'), null);
  assert.equal(parseAuctionId('../../etc/passwd'), null);
});

test('buildSearchUrl ánh xạ bộ lọc sang tham số Yahoo', () => {
  const u = new URL(buildSearchUrl({ q: ' カメラ ', page: 3, sort: 'ending', condition: 'used', type: 'auction', min: '1000', max: 5000 }));
  assert.equal(u.pathname, '/search/search');
  assert.equal(u.searchParams.get('p'), 'カメラ');
  assert.equal(u.searchParams.get('b'), '101');
  assert.equal(u.searchParams.get('n'), '50');
  assert.equal(u.searchParams.get('select'), '5');
  assert.equal(u.searchParams.get('istatus'), '2');
  assert.equal(u.searchParams.get('fixed'), '2');
  assert.equal(u.searchParams.get('aucminprice'), '1000');
  assert.equal(u.searchParams.get('aucmaxprice'), '5000');

  const c = new URL(buildSearchUrl({ category: 25464 }));
  assert.equal(c.pathname, '/category/list/25464/');
  assert.equal(c.searchParams.get('select'), null);

  const qc = new URL(buildSearchUrl({ q: 'abc', category: 25464, sort: 'nope' }));
  assert.equal(qc.searchParams.get('auccat'), '25464');
  assert.equal(qc.searchParams.get('select'), null);
});

test('parseSearchHtml đọc danh sách từ __NEXT_DATA__', () => {
  const r = parseSearchHtml(fixture('search.html'));
  assert.ok(r.total > 1000);
  assert.equal(r.items.length, 5);
  const it = r.items[0];
  assert.match(it.id, /^[a-z]?\d+$/);
  assert.ok(it.title.length > 0);
  assert.match(it.image, /^https:\/\/auc-pctr\.c\.yimg\.jp\//);
  assert.equal(typeof it.price, 'number');
  assert.ok(r.categories.length > 0);
  assert.ok(r.categories[0].name);
});

test('parseItemHtml đọc ảnh, giá, mô tả', () => {
  const it = parseItemHtml(fixture('item.html'));
  assert.equal(it.id, 'u1253589055');
  assert.ok(it.images.length >= 5);
  assert.match(it.images[0].url, /^https:\/\//);
  assert.ok(it.price > 0);
  assert.ok(it.descriptionText.includes('商品説明'));
  assert.ok(!/<script/i.test(it.descriptionHtml));
  assert.ok(it.categoryPath.length > 0);
  assert.ok(it.seller.isStore);
  // Hàng shop: giá đặt 16.000 ¥ chưa thuế, gồm thuế 17.600 ¥ -> thuế 10%
  assert.equal(it.price, 16000);
  assert.equal(it.priceTaxIn, 17600);
  assert.equal(it.taxPercent, 10);
});

test('parseItemHtml: người bán cá nhân (không có giá gồm thuế) -> thuế 0', () => {
  const it = parseItemHtml(fixture('item.html').replace(/"taxinPrice":\d+/, '"taxinPrice":0'));
  assert.equal(it.taxPercent, 0);
});

test('parse báo lỗi rõ ràng khi trang không có dữ liệu', () => {
  assert.throws(() => parseSearchHtml('<html>blocked</html>'), /Không đọc được dữ liệu/);
});

test('sanitizeDescription loại bỏ mã độc, giữ ảnh và định dạng', () => {
  const html = sanitizeDescription(
    '<script>alert(1)</script><div onclick="x()">A<img src="https://x.yimg.jp/a.jpg" onerror="hack()"></div><a href="javascript:alert(1)">b</a><font color="red">c</font>',
  );
  assert.ok(!html.includes('script'));
  assert.ok(!html.includes('onclick'));
  assert.ok(!html.includes('onerror'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes('src="https://x.yimg.jp/a.jpg"'));
  assert.ok(html.includes('<font color="red">c</font>'));
});

test('htmlToText giữ xuống dòng và giải mã ký tự', () => {
  assert.equal(htmlToText('A<BR>B&nbsp;&amp;C<DIV>D</DIV><div></div><br><br><br>E'), 'A\nB &C\nD\n\nE');
});

test('conditionVi dịch tình trạng có sẵn', () => {
  assert.equal(conditionVi('USED40'), 'Có ít vết xước/bẩn');
  assert.equal(conditionVi('未使用'), 'Chưa sử dụng');
  assert.equal(conditionVi('xyz'), null);
});

test('splitLongText chia theo dòng, không vượt giới hạn', () => {
  const text = Array.from({ length: 50 }, (_, i) => `dòng ${i} ` + 'あ'.repeat(30)).join('\n');
  const parts = splitLongText(text, 200);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 200));
  assert.equal(parts.join('\n'), text);
  const long = 'x'.repeat(450);
  assert.deepEqual(splitLongText(long, 200).map((p) => p.length), [200, 200, 50]);
});

test('needsTranslation bỏ qua chuỗi không có chữ Nhật', () => {
  assert.equal(needsTranslation('Nintendo Switch 2', 'ja'), false);
  assert.equal(needsTranslation('ニンテンドー', 'ja'), true);
  assert.equal(needsTranslation('máy ảnh', 'vi'), true);
});

// ---- Phí ship tới Osaka ----
import { getShipping } from '../src/yahoo.js';
import { estimate } from '../src/bids.js';

async function withFetch(handler, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

test('getShipping: lấy phí rẻ nhất tới Osaka (prefCode=27)', async () => {
  let calledUrl = '';
  const r = await withFetch(async (url) => {
    calledUrl = String(url);
    return Response.json({ prefecture: '大阪府', aucSize: '～80cm', methods: [
      { name: 'おてがる配送ゆうパック', shippingPrice: 910, isOfficialDelivery: true },
      { name: '定形外郵便', shippingPrice: 510 },
    ] });
  }, () => getShipping({ id: 'v1243530822', chargeForShipping: 'winner', shippingInput: 'NOW' }));
  assert.match(calledUrl, /\/web\/api\/itempage\/v1\/shipments\/auction\/items\/v1243530822\?aid=v1243530822&prefCode=27$/);
  assert.equal(r.status, 'fixed');
  assert.equal(r.feeJpy, 510);
  assert.equal(r.methodName, '定形外郵便');
  assert.equal(r.prefecture, '大阪府');
});

test('getShipping: miễn phí / báo sau / trả khi nhận / lỗi', async () => {
  const fail = async () => new Response('{"error":{}}', { status: 500 });
  assert.equal((await getShipping({ id: 'a1', chargeForShipping: 'seller' })).status, 'free');
  assert.equal((await getShipping({ id: 'a1', chargeForShipping: 'winner', shippingInput: 'ARRIVAL' })).status, 'arrival');
  const later = await withFetch(async () => Response.json({ methods: [{ name: 'ゆうパックなど', aucShippingPrices: [{ price: 0 }] }] }),
    () => getShipping({ id: 'a1', chargeForShipping: 'winner', shippingInput: 'LATER' }));
  assert.equal(later.status, 'later');
  assert.equal(later.feeJpy, null);
  assert.equal((await withFetch(fail, () => getShipping({ id: 'a1', chargeForShipping: 'winner', shippingInput: 'NOW' }))).status, 'unknown');
});

test('estimate: tiền hàng + ship + phí (phí % chỉ tính trên tiền hàng)', () => {
  // 10.000 ¥ × 170 = 1.700.000; ship 910 ¥ = 154.700; phí 5% = 85.000 + 30.000
  assert.deepEqual(estimate(10000, 170, 5, 30000, 910), { goodsJpy: 10000, taxPercent: 0, goodsVnd: 1700000, shipVnd: 154700, feeVnd: 115000, payFeeJpy: 0, payFeeVnd: 0, totalVnd: 1969700 });
  // Hàng của shop: tiền hàng theo giá gồm thuế 10% (Yahoo làm tròn xuống): 72.728 ¥ -> 80.000 ¥
  const t = estimate(72728, 170, 5, 30000, 0, 0, 10);
  assert.equal(t.goodsJpy, 80000);
  assert.equal(t.goodsVnd, 80000 * 170);
  assert.equal(t.feeVnd, Math.round(80000 * 170 * 0.05) + 30000, 'phí đặt hộ tính trên giá gồm thuế');
  // Phí thanh toán 330 ¥/đơn: 330 × 170 = 56.100 ₫ cộng vào tổng
  const e = estimate(10000, 170, 5, 30000, 910, 330);
  assert.equal(e.payFeeVnd, 56100);
  assert.equal(e.totalVnd, 1969700 + 56100);
  assert.equal(estimate(10000, 170, 5, 30000, null).shipVnd, 0);
});

test('parseSearchHtml bỏ hàng Yahoo!フリマ / ショッピング không đấu giá; giữ phiên đấu giá của shop', () => {
  const html = fs.readFileSync(new URL('./fixtures/search.html', import.meta.url), 'utf8')
    .replace(/(<script id="__NEXT_DATA__"[^>]*>)(.*?)(<\/script>)/s, (m, a, json, c) => {
      const d = JSON.parse(json);
      const items = d.props.pageProps.initialState.search.items.listing.items;
      items[1].isFleamarketItem = true;
      items[2].isShoppingItem = true; // hàng ショッピング: "kết thúc" sau cả năm -> bỏ
      items[2].endTime = '2027-11-29T23:12:11+09:00';
      items[3].isShoppingItem = true; // phiên đấu giá thật của shop (kết thúc sau vài ngày) -> giữ
      return a + JSON.stringify(d) + c;
    });
  const r = parseSearchHtml(html);
  assert.equal(r.items.length, 3);
  assert.ok(!r.items.some((it) => ['1254156799', 'r1253738404'].includes(it.id)));
  assert.ok(r.items.some((it) => it.id === 'v1253732670'));
});

test('mô tả: link phiên Yahoo -> trang sản phẩm trên web; link Yahoo khác -> chữ thường', () => {
  const out = sanitizeDescription('<a href="https://auctions.yahoo.co.jp/jp/auction/x1234567890">他の出品</a>'
    + '<a href="https://auctions.yahoo.co.jp/seller/abc">出品者</a><a href="https://example.com/x">外部</a>');
  assert.match(out, /<a href="\/item\/x1234567890">他の出品<\/a>/);
  assert.match(out, /<span>出品者<\/span>/);
  assert.ok(!/yahoo/i.test(out));
  assert.match(out, /href="https:\/\/example.com\/x"/);
});

test('phí ship: chỉ "người bán trả" khi Yahoo ghi người bán chịu; cách gửi 0 ¥ của đơn người mua chịu và nhận trực tiếp bị bỏ qua', async () => {
  const realFetch = globalThis.fetch;
  let methods = [];
  globalThis.fetch = async () => Response.json({ prefecture: '大阪府', methods });
  try {
    const winner = { id: 'x1', chargeForShipping: 'winner', shippingInput: 'NOW' };
    // Người bán chịu ship -> miễn phí (không cần hỏi API)
    assert.equal((await getShipping({ ...winner, chargeForShipping: 'seller' })).status, 'free');
    // Người mua chịu, có cách gửi 0 ¥ (phí theo cỡ chưa nhập) + cách gửi có giá -> lấy cách có giá
    methods = [{ name: 'おてがる配送', shippingPrice: 0 }, { name: '宅急便（ヤマト運輸）', shippingPrice: 1300 }];
    let r = await getShipping(winner);
    assert.equal(r.status, 'fixed');
    assert.equal(r.feeJpy, 1300);
    // Chỉ có nhận trực tiếp (0 ¥) và cách gửi chưa có giá -> KHÔNG coi là miễn phí
    methods = [{ name: '手渡し', shippingPrice: 0 }, { name: 'ゆうパック' }];
    r = await getShipping(winner);
    assert.notEqual(r.status, 'free');
    assert.equal(r.feeJpy, null);
    // Người mua chịu, chỉ có cách gửi 0 ¥ -> chưa rõ, chờ người bán báo (không phải miễn phí)
    methods = [{ name: '宅急便', shippingPrice: 0 }];
    r = await getShipping({ ...winner, shippingInput: 'LATER' });
    assert.equal(r.status, 'later');
    // Nhận trực tiếp rẻ hơn nhưng bị bỏ qua -> lấy cách gửi hàng
    methods = [{ name: '店頭受取', shippingPrice: 0 }, { name: 'ゆうパケット', shippingPrice: 230 }];
    r = await getShipping({ ...winner, chargeForShipping: null });
    assert.equal(r.feeJpy, 230);
  } finally {
    globalThis.fetch = realFetch;
  }
});
