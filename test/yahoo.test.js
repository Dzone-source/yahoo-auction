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
