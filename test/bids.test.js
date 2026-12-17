import { test as nodeTest, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

// Sản phẩm mẫu: giá 16.000 ¥, chưa có lượt đấu giá; đặt thời gian kết thúc là 3 ngày sau.
let endIso = new Date(Date.now() + 3 * 86400e3).toISOString();
// Mặc định coi như người bán cá nhân (không thuế); test thuế bật useTax để dùng giá gồm thuế 10% của shop.
let useTax = false;
let itemStatus = 'open';
let buyNowJpy = 0;
let fmStatus = 'OPEN'; // trạng thái sản phẩm Yahoo!フリマ mẫu // > 0: sản phẩm có giá mua ngay
let yahooFail = 0; // > 0: Yahoo trả HTTP này cho trang sản phẩm
const itemHtml = () => {
  const html = fs.readFileSync(path.join(dir, 'item.html'), 'utf8')
    .replace(/"endTime":"[^"]+"/, `"endTime":"${endIso}"`)
    .replace(/"status":"[a-z]+"/, `"status":"${itemStatus}"`)
    .replace('"price":16000', buyNowJpy ? `"bidorbuy":${buyNowJpy},"price":16000` : '"price":16000');
  return useTax ? html : html.replace(/"taxinPrice":\d+/, '"taxinPrice":0');
};

const realFetch = globalThis.fetch;
let yahooItemFetches = 0;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (url.startsWith('https://auctions.yahoo.co.jp/jp/auction/u1253589055')) { yahooItemFetches++; return new Response(yahooFail ? 'err' : itemHtml(), { status: yahooFail || 200 }); }
  if (url.startsWith('https://paypayfleamarket.yahoo.co.jp/item/z749112072')) return new Response(fs.readFileSync(path.join(dir, 'fleama-item.html'), 'utf8').replace(/"status": ?"OPEN"/, `"status":"${fmStatus}"`));
  if (url.startsWith('https://translate.googleapis.com/')) return Response.json([[['VI', 'x']]]);
  throw new Error(`unexpected fetch ${url}`);
};

process.env.TRANSLATE_PROVIDERS = 'google';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
const { createApp } = await import('../src/server.js');
const { query: dbQuery } = TEST_DB ? await import('../src/db.js') : { query: null };
// Dữ liệu mẫu chỉ có một phiên Yahoo: sau mỗi test, đổi mã phiên của các đơn đã thắng để test sau đặt giá lại được
// (máy chủ chặn đặt giá mới cho phiên khách đã thắng).
beforeEach(async () => {
  if (dbQuery) await dbQuery("UPDATE bid_requests SET auction_id = CONCAT('done', id) WHERE status IN ('won','completed')").catch(() => {});
});
const { ensureAdminFromEnv } = await import('../src/auth.js');

let server;
let base;
before(async () => {
  if (!TEST_DB) return;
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
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b) };
}

let admin;
let cust;
let custId;

test('chuẩn bị: admin cài phí, khách đăng ký', async () => {
  admin = client();
  assert.equal((await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' })).status, 200);
  // Các phép tính tiền trong file này không gồm phí thanh toán (test riêng ở cuối file).
  const r = await admin.put('/api/admin/settings', { jpyToVnd: 170, bidFeePercent: 5, bidFeeFixedVnd: 30000, paymentFeeJpy: 0, topupInstructions: 'CK Vietcombank 0123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.settings.bidDepositVnd, 200000);
  assert.equal(r.data.settings.bidMinBalanceVnd, 200000);
  assert.equal(r.data.settings.bidFeePercent, 5);
  cust = client();
  const reg = await cust.post('/api/auth/register', { name: 'Khách A', email: 'a@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  custId = reg.data.user.id;
  assert.equal(reg.data.user.balanceVnd, 0);
});

test('không đủ 200.000 ₫ thì không đặt giá được', async () => {
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 402);
  assert.match(r.data.error, /200\.000/);
  // Chưa đăng nhập -> 401
  assert.equal((await client().post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 })).status, 401);
});

test('admin nạp tiền, khách đặt giá: trừ cọc 200.000 ₫, ước tính phí đúng', async () => {
  let r = await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 250000, note: 'CK lần 1' });
  assert.equal(r.status, 200);
  assert.equal(r.data.balanceVnd, 250000);
  assert.equal(r.data.transactions[0].type, 'topup');

  assert.equal((await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 15000 })).status, 400); // dưới giá hiện tại
  r = await cust.post('/api/bids', { auctionId: 'https://auctions.yahoo.co.jp/jp/auction/u1253589055', maxBidJpy: 20000, note: 'Giao nhanh' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Đặt giá -> sản phẩm tự vào giỏ hàng
  assert.equal(r.data.cartCount, 1);
  assert.deepEqual((await cust.get('/api/cart/ids')).data.ids, ['u1253589055']);
  assert.equal(r.data.balanceVnd, 50000);
  const bid = r.data.bid;
  assert.equal(bid.status, 'pending');
  assert.equal(bid.depositStatus, 'held');
  assert.equal(bid.depositVnd, 200000);
  // 20.000 ¥ × 170 = 3.400.000; phí 5% = 170.000 + 30.000 = 200.000
  assert.deepEqual(bid.estimate, { goodsJpy: 20000, taxPercent: 0, goodsVnd: 3400000, shipVnd: 0, feeVnd: 200000, payFeeJpy: 0, payFeeVnd: 0, totalVnd: 3600000 });
  assert.equal(bid.shipStatus, 'unknown'); // test không giả lập API ship của Yahoo

  // Đơn trùng sản phẩm -> 409 (sau khi nạp thêm cho đủ số dư)
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 200000 });
  assert.equal((await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 21000 })).status, 409);

  const w = await cust.get('/api/bids/wallet');
  assert.equal(w.data.balanceVnd, 250000);
  assert.equal(w.data.settings.topupInstructions, 'CK Vietcombank 0123');
  assert.deepEqual(w.data.transactions.map((t) => t.type), ['topup', 'deposit_hold', 'topup']);
});

test('khách hủy đơn chờ duyệt -> hoàn cọc', async () => {
  // Biểu tượng "Đơn" đếm đơn đang xử lý
  assert.equal((await cust.get('/api/config')).data.user.openOrders, 1);
  assert.equal((await cust.get('/api/notifications?unread=1')).data.openOrders, 1);
  const list = await cust.get('/api/bids');
  const id = list.data.bids[0].id;
  assert.ok(list.data.bids[0].live, 'có giá hiện tại từ Yahoo');
  const r = await cust.post(`/api/bids/${id}/cancel`);
  assert.equal(r.status, 200);
  assert.equal(r.data.bid.status, 'cancelled');
  assert.equal(r.data.bid.depositStatus, 'refunded');
  assert.equal(r.data.balanceVnd, 450000);
  assert.equal((await cust.post(`/api/bids/${id}/cancel`)).status, 400);
  assert.equal((await cust.get('/api/config')).data.user.openOrders, 0, 'hủy xong không còn đơn đang xử lý');
});

test('quy trình admin: đặt giá -> thắng -> hoàn tất giữ cọc; khách không hủy được đơn đã đặt', async () => {
  let r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 18000 });
  const id = r.data.bid.id;
  assert.equal(r.data.balanceVnd, 250000);

  const q = await admin.get('/api/admin/bids?status=open');
  assert.equal(q.data.bids[0].id, id);
  assert.equal(q.data.bids[0].user.email, 'a@example.com');
  assert.equal(q.data.counts.pending, 1);

  assert.equal((await admin.post(`/api/admin/bids/${id}/status`, { status: 'won' })).status, 400); // sai thứ tự
  assert.equal((await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed', adminNote: 'Đã đặt 18.000' })).status, 200);
  assert.equal((await cust.post(`/api/bids/${id}/cancel`)).status, 400);

  // Khách đổi giá -> quay về chờ cập nhật; dưới giá hiện tại trên Yahoo thì bị từ chối
  r = await cust.patch(`/api/bids/${id}`, { maxBidJpy: 15000 });
  assert.equal(r.status, 400);
  r = await cust.patch(`/api/bids/${id}`, { maxBidJpy: 19000 });
  assert.equal(r.data.bid.status, 'pending');
  assert.equal(r.data.bid.maxBidJpy, 19000);
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });

  assert.equal((await admin.post(`/api/admin/bids/${id}/status`, { status: 'won' })).status, 400); // thiếu giá thắng
  r = await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 17500 });
  assert.equal(r.data.bid.status, 'won');
  assert.equal(r.data.bid.estimate.goodsVnd, 17500 * 170);
  r = await admin.post(`/api/admin/bids/${id}/status`, { status: 'completed' });
  assert.equal(r.data.bid.depositStatus, 'captured');
  const w = await cust.get('/api/bids/wallet');
  assert.equal(w.data.balanceVnd, 250000); // cọc đã trừ vào thanh toán, không hoàn
  // Đã thắng phiên này -> không tạo đơn đặt giá mới cho cùng phiên
  const again = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 30000 });
  assert.equal(again.status, 409);
  assert.match(again.data.error, /đã thắng/);
});

test('thắng nhưng không thanh toán -> mất cọc; thắng đã thanh toán có thể hoàn cọc về ví', async () => {
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 150000 }); // 400.000
  let r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 22000 });
  let id = r.data.bid.id;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 21000 });
  r = await admin.post(`/api/admin/bids/${id}/status`, { status: 'forfeited', adminNote: 'Quá hạn thanh toán' });
  assert.equal(r.data.bid.status, 'forfeited');
  assert.equal(r.data.bid.depositStatus, 'forfeited');
  assert.equal((await admin.post(`/api/admin/bids/${id}/status`, { status: 'completed' })).status, 400);
  assert.equal((await cust.get('/api/bids/wallet')).data.balanceVnd, 200000); // mất 200.000

  r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 22000 });
  id = r.data.bid.id;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 21000 });
  r = await admin.post(`/api/admin/bids/${id}/status`, { status: 'completed', depositAction: 'refund' });
  assert.equal(r.data.bid.depositStatus, 'refunded');
  assert.equal((await cust.get('/api/bids/wallet')).data.balanceVnd, 200000);
  // trả số dư về 250.000 như các test sau mong đợi
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 50000 });
});

test('admin: thua -> hoàn cọc; từ chối -> hoàn cọc; không trừ quá số dư', async () => {
  let r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 30000 });
  const id = r.data.bid.id;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  r = await admin.post(`/api/admin/bids/${id}/status`, { status: 'lost', adminNote: 'Bị vượt giá' });
  assert.equal(r.data.bid.depositStatus, 'refunded');
  assert.equal((await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 1 })).status, 400);

  r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 30000 });
  r = await admin.post(`/api/admin/bids/${r.data.bid.id}/status`, { status: 'rejected', adminNote: 'Hàng cấm vận chuyển' });
  assert.equal(r.data.bid.depositStatus, 'refunded');
  assert.equal((await cust.get('/api/bids/wallet')).data.balanceVnd, 250000);

  assert.equal((await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: -999999999 })).status, 400);
  r = await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: -50000, note: 'Phí khác' });
  assert.equal(r.data.balanceVnd, 200000);
});

test('phiên sắp kết thúc hoặc tắt đặt giá hộ -> từ chối', async () => {
  endIso = new Date(Date.now() + 2 * 60e3).toISOString();
  let r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 30000 });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /dưới 5 phút/);
  endIso = new Date(Date.now() + 3 * 86400e3).toISOString();
  await admin.put('/api/admin/settings', { bidsEnabled: false });
  r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 30000 });
  assert.equal(r.status, 403);
  await admin.put('/api/admin/settings', { bidsEnabled: true });
  // Người dùng thường không vào được API quản trị đơn
  assert.equal((await cust.get('/api/admin/bids')).status, 403);
  assert.equal((await cust.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 1000000 })).status, 403);
});

test('đặt giá đồng thời không làm số dư âm', async () => {
  // Số dư 200.000 ₫ chỉ đủ 1 đơn: gửi 2 đơn cùng lúc cho 2 khách hàng... dùng 1 khách, 2 sản phẩm giống nhau -> 1 thành công
  const [a, b] = await Promise.all([
    cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 40000 }),
    cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 41000 }),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.equal(statuses[0], 201);
  assert.notEqual(statuses[1], 201);
  const w = await cust.get('/api/bids/wallet');
  assert.equal(w.data.balanceVnd, 0);
});

test('khách hủy đơn đã thắng chưa thanh toán: phải xác nhận, mất cọc, admin được báo', async () => {
  const id = (await dbQuery(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, rate_vnd, deposit_vnd, deposit_status, status, created_at, updated_at)
     VALUES (?, 'x5555555555', 'テスト', 30000, 170, 200000, 'held', 'placed', UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [custId])).insertId;
  let r;
  assert.equal((await cust.post(`/api/bids/${id}/cancel`)).status, 400, 'đã đặt trên Yahoo thì không rút được');
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 29000 });
  const before = (await cust.get('/api/bids/wallet')).data.balanceVnd;
  r = await cust.post(`/api/bids/${id}/cancel`);
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'confirm_forfeit');
  r = await cust.post(`/api/bids/${id}/cancel`, { confirmForfeit: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.kind, 'forfeited');
  assert.equal(r.data.bid.status, 'forfeited');
  assert.equal(r.data.bid.depositStatus, 'forfeited');
  assert.equal(r.data.balanceVnd, before, 'không hoàn cọc, không trừ thêm');
  const notes = (await admin.get('/api/notifications')).data.notifications;
  assert.ok(notes.some((n) => n.title.includes(`Khách hủy đơn đã thắng #${id}`)));
  assert.equal((await cust.post(`/api/bids/${id}/cancel`, { confirmForfeit: true })).status, 400, 'không hủy lần hai');
});

test('hàng của shop: tiền hàng tính theo giá gồm thuế 10% (ước tính và hóa đơn)', async () => {
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 300000, note: 'test thuế' });
  const { clearItemCache } = await import('../src/items.js');
  useTax = true;
  clearItemCache();
  try {
    const item = (await cust.get('/api/item/u1253589055')).data;
    assert.equal(item.taxPercent, 10);
    assert.equal(item.priceTaxIn, 17600);
    const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const bid = r.data.bid;
    assert.equal(bid.taxPercent, 10);
    assert.equal(bid.estimate.goodsJpy, 22000, 'giá tối đa 20.000 ¥ chưa thuế -> 22.000 ¥ gồm thuế');
    assert.equal(bid.estimate.goodsVnd, 22000 * bid.rateVnd);
    // Trang khách tự cập nhật: "dấu phiên bản" đổi mỗi khi admin sửa đơn
    const v0 = (await cust.get('/api/notifications?unread=1')).data.syncVersion;
    assert.ok(v0);
    assert.equal((await cust.get('/api/notifications?unread=1')).data.syncVersion, v0, 'không đổi gì thì giữ nguyên');
    await admin.post(`/api/admin/bids/${bid.id}/status`, { status: 'placed' });
    const v1 = (await cust.get('/api/notifications?unread=1')).data.syncVersion;
    assert.notEqual(v1, v0, 'admin đặt giá -> dấu đổi');
    // Admin nhập TIỀN HÀNG KHÁCH TRẢ 19.800 ¥ (đúng số Yahoo báo) -> hóa đơn đúng 19.800 ¥, không cộng thuế thêm
    const w = await admin.post(`/api/admin/bids/${bid.id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceTaxInJpy: 19800 });
    assert.equal(w.status, 200, JSON.stringify(w.data));
    assert.equal(w.data.bid.finalTotalJpy, 19800);
    assert.notEqual((await cust.get('/api/notifications?unread=1')).data.syncVersion, v1, 'thắng -> dấu đổi');
    const inv = (await cust.get('/api/bids')).data.bids.find((b) => b.id === bid.id).invoice;
    assert.equal(inv.goodsJpy, 19800);
    assert.equal(inv.goodsVnd, Math.round(19800 * bid.rateVnd));
  } finally {
    useTax = false;
    clearItemCache();
  }
});

test('thuế cập nhật theo Yahoo: giá trực tiếp gồm thuế, bộ theo dõi đồng bộ thuế của đơn, thắng lấy thuế và giá cuối từ Yahoo', async () => {
  const { clearItemCache } = await import('../src/items.js');
  const { checkOutbids } = await import('../src/notify.js');
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 300000, note: 'test thuế 2' });
  clearItemCache();
  // Đặt khi Yahoo chưa báo thuế -> đơn thuế 0
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  assert.equal(r.data.bid.taxPercent, 0);
  useTax = true;
  clearItemCache();
  try {
    // Giá trực tiếp trả giá gồm thuế theo Yahoo
    const live = (await cust.get('/api/item/u1253589055/live')).data;
    assert.equal(live.price, 16000);
    assert.equal(live.priceTaxIn, 17600);
    assert.equal(live.taxPercent, 10);
    // Bộ theo dõi định kỳ cập nhật thuế của đơn đang xử lý
    await checkOutbids();
    let b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
    assert.equal(b.taxPercent, 10);
    assert.equal(b.estimate.goodsJpy, 22000);
    // Admin báo thắng không nhập giá: phiên còn mở -> bắt nhập; đã kết thúc -> lấy giá cuối và thuế đúng như Yahoo
    await dbQuery('UPDATE bid_requests SET tax_percent = 0 WHERE id = ?', [id]);
    await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
    assert.equal((await admin.post(`/api/admin/bids/${id}/status`, { status: 'won' })).status, 400);
    itemStatus = 'closed';
    clearItemCache();
    const won = await admin.post(`/api/admin/bids/${id}/status`, { status: 'won' });
    assert.equal(won.status, 200, JSON.stringify(won.data));
    assert.equal(won.data.bid.finalPriceJpy, 16000);
    assert.equal(won.data.bid.taxPercent, 10);
    assert.equal(won.data.bid.invoice.goodsJpy, 17600, 'hóa đơn = giá gồm thuế Yahoo hiện');
  } finally {
    useTax = false;
    itemStatus = 'open';
    clearItemCache();
  }
});

test('đơn đã đặt trên Yahoo: không hủy được (kể cả sau khi nâng giá), chỉ nâng giá; đơn chưa đặt sửa lên/xuống được', async () => {
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 300000, note: 'test hủy' });
  let r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  assert.equal(r.data.bid.placedOnYahoo, false);
  // Chưa đặt: hạ giá được, nhưng phải cao hơn giá hiện tại trên Yahoo (16.000 ¥, chưa có lượt -> tối thiểu 16.000)
  assert.equal((await cust.patch(`/api/bids/${id}`, { maxBidJpy: 15000 })).status, 400);
  r = await cust.patch(`/api/bids/${id}`, { maxBidJpy: 18000 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.bid.maxBidJpy, 18000);
  // Admin đặt trên Yahoo -> khách không hủy được; vẫn đổi giá (lên/xuống) từ giá Yahoo + bước giá
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  assert.equal((await cust.post(`/api/bids/${id}/cancel`)).status, 400);
  r = await cust.patch(`/api/bids/${id}`, { maxBidJpy: 15000 });
  assert.equal(r.status, 400, 'dưới giá hiện tại trên Yahoo');
  assert.match(r.data.error, /Giá tối đa phải lớn hơn giá hiện tại trên Yahoo/);
  r = await cust.patch(`/api/bids/${id}`, { maxBidJpy: 17000 });
  assert.equal(r.status, 200, 'hạ giá được nếu vẫn >= giá Yahoo + bước giá');
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  // Đổi giá -> quay về chờ cập nhật nhưng vẫn không hủy được; admin được báo
  r = await cust.patch(`/api/bids/${id}`, { maxBidJpy: 19000 });
  assert.equal(r.status, 200);
  assert.equal(r.data.bid.status, 'pending');
  assert.equal(r.data.bid.placedOnYahoo, true);
  const c = await cust.post(`/api/bids/${id}/cancel`);
  assert.equal(c.status, 400);
  assert.match(c.data.error, /không rút lại được/);
  assert.ok((await admin.get('/api/notifications')).data.notifications.some((n) => n.type === 'admin_raise' && n.bidId === id));
});

test('admin sửa giá đơn đã thắng (giá gồm thuế, phí ship, phụ phí): bắt buộc lý do, báo khách; đơn đã thanh toán không sửa được', async () => {
  const id = (await dbQuery(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, rate_vnd, fee_percent, fee_fixed_vnd, deposit_vnd, deposit_status, status, tax_percent, ship_fee_jpy, ship_status, ship_confirmed_at, created_at, updated_at)
     VALUES (?, 'fix1', 'テスト', 20000, 18000, 170, 0, 0, 200000, 'held', 'won', 10, 500, 'fixed', UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [custId])).insertId;
  let b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal(b.invoice.goodsJpy, 19800);
  const before = b.invoice.dueVnd;
  assert.equal((await admin.post(`/api/admin/bids/${id}/price`, { finalPriceTaxInJpy: 20900 })).status, 400, 'thiếu lý do');
  assert.equal((await cust.post(`/api/admin/bids/${id}/price`, { finalPriceTaxInJpy: 20900, reason: 'x' })).status, 403);
  const r = await admin.post(`/api/admin/bids/${id}/price`, { finalPriceTaxInJpy: 20900, shipFeeJpy: 800, extraFeeVnd: 30000, reason: 'Nhập nhầm giá' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.bid.finalTotalJpy, 20900, 'số admin nhập = tiền hàng khách trả');
  assert.equal(r.data.changes.length, 3);
  b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal(b.invoice.goodsJpy, 20900);
  assert.equal(b.invoice.shipFeeJpy, 800);
  assert.equal(b.invoice.extraFeeVnd, 30000);
  assert.ok(b.invoice.dueVnd > before);
  const n = (await cust.get('/api/notifications')).data.notifications.find((x) => x.bidId === id);
  assert.match(n.title, /cập nhật hóa đơn/);
  assert.match(n.message, /20,900 ¥.*Nhập nhầm giá/);
  assert.equal((await admin.post(`/api/admin/bids/${id}/price`, { finalPriceTaxInJpy: 20900, shipFeeJpy: 800, extraFeeVnd: 30000, reason: 'lại' })).status, 400, 'không có gì thay đổi');
  // Đơn ghi nhận thuế 10% nhưng thực tế không thuế: nhập 18.000 -> khách trả đúng 18.000
  const r2 = await admin.post(`/api/admin/bids/${id}/price`, { finalPriceTaxInJpy: 18000, reason: 'Người bán không tính thuế' });
  assert.equal(r2.status, 200);
  b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal(b.invoice.goodsJpy, 18000);
  assert.equal(b.invoice.goodsVnd, 18000 * 170);
  await dbQuery("UPDATE bid_requests SET status = 'completed' WHERE id = ?", [id]);
  const done = await admin.post(`/api/admin/bids/${id}/price`, { finalPriceTaxInJpy: 1000, reason: 'x' });
  assert.equal(done.status, 400);
  assert.match(done.data.error, /đã thanh toán/);
});

test('đổi tỷ giá: đơn chưa thanh toán tính theo tỷ giá mới, đơn đã thanh toán giữ nguyên; thanh toán báo lại nếu số tiền vừa đổi', async () => {
  const mk = (status) => dbQuery(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, final_total_jpy, rate_vnd, fee_percent, fee_fixed_vnd, deposit_vnd, deposit_status, status, ship_confirmed_at, created_at, updated_at)
     VALUES (?, ?, 'テスト', 20000, ?, ?, 160, 0, 0, 100000, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
    [custId, `rt${status.slice(0, 2)}${String(Date.now()).slice(-8)}`, status === 'pending' ? null : 10000, status === 'pending' ? null : 10000, status === 'completed' ? 'captured' : 'held', status]).then((r) => r.insertId);
  const pendingId = await mk('pending');
  const wonId = await mk('won');
  const paidId = await mk('completed');
  const v0 = (await cust.get('/api/notifications?unread=1')).data.syncVersion;
  const old = (await admin.get('/api/admin/settings')).data.settings.jpyToVnd;
  assert.equal((await admin.put('/api/admin/settings', { jpyToVnd: 175 })).status, 200);
  const poll = (await cust.get('/api/notifications?unread=1')).data;
  assert.equal(poll.jpyToVnd, 175, 'trang đang mở nhận tỷ giá mới qua vòng kiểm tra');
  assert.notEqual(poll.syncVersion, v0, 'đơn đổi tỷ giá -> trang khách tự tải lại');
  const bids = (await cust.get('/api/bids?live=0')).data.bids;
  const byId = (id) => bids.find((b) => b.id === id);
  assert.equal(byId(pendingId).rateVnd, 175);
  assert.equal(byId(wonId).rateVnd, 175);
  assert.equal(byId(wonId).invoice.goodsVnd, 10000 * 175);
  assert.equal(byId(paidId).rateVnd, 160, 'đã thanh toán: giữ tỷ giá lúc thanh toán');
  // Khách xác nhận số tiền cũ (tỷ giá 160) -> không trừ, báo số mới
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 3000000, note: 'test tỷ giá' });
  const stale = await cust.post(`/api/bids/${wonId}/pay`, { expectedDueVnd: 10000 * 160 - 100000 });
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /vừa thay đổi/);
  assert.equal(byId(wonId).status, 'won');
  const ok = await cust.post(`/api/bids/${wonId}/pay`, { expectedDueVnd: byId(wonId).invoice.dueVnd });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  await admin.put('/api/admin/settings', { jpyToVnd: 177 });
  const after = (await cust.get('/api/bids?live=0')).data.bids.find((b) => b.id === wonId);
  assert.equal(after.rateVnd, 175, 'đã thanh toán thì tỷ giá chốt, không đổi nữa');
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE id = ?", [pendingId]);
  await admin.put('/api/admin/settings', { jpyToVnd: old });
});

test('hạn thanh toán 3 ngày: hiện hạn cho khách, nhắc trước 24 giờ, quá hạn báo admin; bật tự xử lý -> mất cọc', async () => {
  const { checkPaymentDeadlines } = await import('../src/paydeadline.js');
  const s0 = (await admin.get('/api/admin/settings')).data.settings;
  assert.equal(s0.paymentDeadlineDays, 3);
  assert.equal(s0.paymentAutoForfeit, false);
  const mk = (hoursAgo) => dbQuery(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, final_total_jpy, rate_vnd, fee_percent, fee_fixed_vnd, deposit_vnd, deposit_status, status, won_at, ship_confirmed_at, created_at, updated_at)
     VALUES (?, ?, 'テスト', 20000, 10000, 10000, 170, 0, 0, 100000, 'held', 'won', UTC_TIMESTAMP() - INTERVAL ? HOUR, UTC_TIMESTAMP() - INTERVAL ? HOUR, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
    [custId, `pd${hoursAgo}${String(Date.now()).slice(-6)}`, hoursAgo, hoursAgo]).then((r) => r.insertId);
  const fresh = await mk(1);
  const soon = await mk(60);
  const late = await mk(80);
  const get = async (id) => (await cust.get('/api/bids?live=0')).data.bids.find((b) => b.id === id);
  const f = await get(fresh);
  assert.ok(Math.abs(new Date(f.payDueAt).getTime() - (Date.now() + 71 * 3600e3)) < 120e3, 'hạn = lúc thắng + 3 ngày');
  assert.equal(f.payOverdue, false);
  assert.equal((await get(late)).payOverdue, true);

  let r = await checkPaymentDeadlines();
  assert.ok(r.reminded >= 1 && r.overdue >= 1);
  const notes = (await cust.get('/api/notifications')).data.notifications;
  assert.ok(notes.some((n) => n.bidId === soon && /còn khoảng/.test(n.title)), 'nhắc đơn sắp hết hạn');
  assert.ok(!notes.some((n) => n.bidId === fresh), 'đơn mới thắng chưa nhắc');
  assert.ok(notes.some((n) => n.bidId === late && /quá hạn/.test(n.title)));
  assert.ok((await admin.get('/api/notifications')).data.notifications.some((n) => n.type === 'admin_overdue' && n.bidId === late));
  assert.equal((await get(late)).status, 'won', 'mặc định chỉ báo, không tự hủy');
  r = await checkPaymentDeadlines();
  assert.equal(r.reminded + r.overdue, 0, 'không nhắc lặp lại');

  // Bật tự xử lý quá hạn -> mất cọc
  assert.equal((await admin.put('/api/admin/settings', { paymentAutoForfeit: true })).status, 200);
  r = await checkPaymentDeadlines();
  assert.equal(r.forfeited, 1);
  const l = (await cust.get('/api/bids?live=0')).data.bids.find((b) => b.id === late);
  assert.equal(l.status, 'forfeited');
  assert.equal(l.depositStatus, 'forfeited');
  // Đổi hạn sang 5 ngày -> đơn 80 giờ chưa quá hạn nữa
  assert.equal((await admin.put('/api/admin/settings', { paymentDeadlineDays: 0 })).status, 400);
  await admin.put('/api/admin/settings', { paymentDeadlineDays: 5, paymentAutoForfeit: false });
  assert.equal((await get(soon)).payOverdue, false);
  assert.match((await client().get('/api/process')).data.html, /trong 5 ngày/);
  await admin.put('/api/admin/settings', { paymentDeadlineDays: 3 });
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE id IN (?, ?)", [fresh, soon]);
});

test('giá trực tiếp: mọi đơn / mọi trang đồng bộ 3 phút (kể cả phiên sắp kết thúc); mỗi phiên hỏi Yahoo tối đa 1 lần / 3 phút', async () => {
  const { clearItemCache, isNearEnd, syncMsFor } = await import('../src/items.js');
  assert.equal(isNearEnd(new Date(Date.now() + 30 * 60e3)), true);
  assert.equal(isNearEnd(new Date(Date.now() + 3 * 3600e3)), false);
  assert.equal(syncMsFor(new Date(Date.now() + 30 * 60e3)), 180000);
  assert.equal(syncMsFor(new Date(Date.now() + 30 * 60e3), 'khong-co-don'), 180000);
  const saved = endIso;
  try {
    clearItemCache();
    let live = (await cust.get('/api/item/u1253589055/live')).data;
    assert.equal(live.syncMs, 180000, 'còn 3 ngày: 3 phút');
    endIso = new Date(Date.now() + 40 * 60e3).toISOString();
    await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
    clearItemCache();
    live = (await cust.get('/api/item/u1253589055/live')).data;
    assert.equal(live.syncMs, 180000, 'còn 40 phút nhưng không có đơn: vẫn 3 phút (chỉ tải khi có người xem)');
    // Admin bấm "Cập nhật giá" -> đọc lại Yahoo dù đang có bản lưu đệm
    await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 300000, note: 'test giá' });
    const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    clearItemCache();
    live = (await cust.get('/api/item/u1253589055/live')).data;
    assert.equal(live.syncMs, 180000, 'trang sản phẩm luôn 3 phút – đồng bộ 30 giây chỉ ở trang Đơn');
    await admin.get('/api/admin/bids?status=open');
    const n0 = yahooItemFetches;
    await admin.get('/api/admin/bids?status=open');
    assert.equal(yahooItemFetches, n0, 'làm mới thường: dùng bản lưu đệm');
    const fr = await admin.get('/api/admin/bids?status=open&fresh=1');
    assert.equal(fr.status, 200);
    assert.equal(yahooItemFetches, n0, 'cập nhật giá: vẫn dùng bản lưu đệm (tối đa 1 lần / 3 phút mỗi phiên)');
    assert.ok(fr.data.bids.find((b) => b.id === r.data.bid.id).live, 'có giá hiện tại');
    await cust.post(`/api/bids/${r.data.bid.id}/cancel`);
  } finally {
    endIso = saved;
    clearItemCache();
  }
});

test('admin báo "bị vượt giá" trên Yahoo -> khách được báo đổi giá; đổi giá xong thì hết cảnh báo', async () => {
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 300000, note: 'test vượt giá' });
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  assert.equal((await admin.post(`/api/admin/bids/${id}/outbid`, {})).status, 400, 'chưa đặt trên Yahoo');
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  assert.equal((await cust.post(`/api/admin/bids/${id}/outbid`, {})).status, 403);
  const o = await admin.post(`/api/admin/bids/${id}/outbid`, { note: 'Có người đặt 21.000' });
  assert.equal(o.status, 200, JSON.stringify(o.data));
  assert.ok(o.data.bid.outbidPriceJpy > 0);
  const n = (await cust.get('/api/notifications')).data.notifications.find((x) => x.bidId === id && x.type === 'outbid');
  assert.ok(n, 'khách nhận thông báo bị vượt giá');
  assert.match(n.title, /trả giá cao hơn/);
  assert.match(n.message, /Đổi giá từ .* trở lên/);
  assert.match(n.message, /Có người đặt 21\.000/);
  assert.equal(n.link, '/item/u1253589055');
  let b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.ok(b.outbidPriceJpy > 0);
  // Khách đổi giá -> hết cảnh báo, đơn chờ cập nhật trên Yahoo
  const up = await cust.patch(`/api/bids/${id}`, { maxBidJpy: 22000 });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal(b.outbidPriceJpy, null);
  assert.equal(b.status, 'pending');
  assert.equal(b.placedOnYahoo, true);
});

test('admin xác nhận phí ship rồi khách mới thanh toán được; hạn thanh toán tính từ lúc xác nhận', async () => {
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 4000000, note: 'test ship' });
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  // Báo thắng, để trống phí ship -> chờ xác nhận
  const w = await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', finalPriceJpy: 18000 });
  assert.equal(w.status, 200, JSON.stringify(w.data));
  assert.equal(w.data.bid.shipConfirmed, false);
  let b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal(b.payDueAt, null, 'chưa xác nhận ship -> chưa có hạn');
  const wonNote = (await cust.get('/api/notifications')).data.notifications.find((n) => n.bidId === id && /thắng/.test(n.title));
  assert.match(wonNote.message, /xác nhận/);
  const p1 = await cust.post(`/api/bids/${id}/pay`, { expectedDueVnd: b.invoice.dueVnd });
  assert.equal(p1.status, 409);
  assert.match(p1.data.error, /chờ Omise xác nhận số tiền/);
  assert.equal((await admin.post(`/api/admin/bids/${id}/status`, { status: 'completed' })).status, 400, 'admin cũng phải xác nhận ship trước');
  // Admin xác nhận phí ship 800 ¥
  assert.equal((await admin.post(`/api/admin/bids/${id}/ship-confirm`, {})).status, 400);
  const c = await admin.post(`/api/admin/bids/${id}/ship-confirm`, { shipFeeJpy: 800 });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.bid.shipConfirmed, true);
  assert.equal(c.data.bid.shipFeeJpy, 800);
  b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.ok(Math.abs(new Date(b.payDueAt).getTime() - (Date.now() + 3 * 86400e3)) < 120e3, 'hạn = lúc xác nhận + 3 ngày');
  assert.equal(b.invoice.shipFeeJpy, 800);
  const n = (await cust.get('/api/notifications')).data.notifications.find((x) => x.bidId === id && /sẵn sàng thanh toán/.test(x.title));
  assert.ok(n, 'khách được báo hóa đơn sẵn sàng');
  const p2 = await cust.post(`/api/bids/${id}/pay`, { expectedDueVnd: b.invoice.dueVnd });
  assert.equal(p2.status, 200, JSON.stringify(p2.data));
});

test('phiên kết thúc, giá tối đa > giá cuối -> tự thắng, hóa đơn chờ admin xác nhận số tiền; không cao hơn -> báo admin kiểm tra', async () => {
  const { clearItemCache } = await import('../src/items.js');
  const { checkEndedAuctions } = await import('../src/autowin.js');
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 4000000, note: 'test autowin' });
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  // Chưa tới giờ kết thúc -> không xét
  assert.deepEqual(await checkEndedAuctions(), { won: 0, review: 0 });
  itemStatus = 'closed';
  clearItemCache();
  try {
    await dbQuery('UPDATE bid_requests SET end_time = UTC_TIMESTAMP() - INTERVAL 5 MINUTE WHERE id = ?', [id]);
    // Tắt trong cài đặt -> không làm gì
    await admin.put('/api/admin/settings', { autoWinEnabled: false });
    assert.deepEqual(await checkEndedAuctions(), { won: 0, review: 0 });
    await admin.put('/api/admin/settings', { autoWinEnabled: true });
    assert.equal((await admin.get('/api/admin/settings')).data.settings?.autoWinEnabled ?? true, true);
    assert.deepEqual(await checkEndedAuctions(), { won: 1, review: 0 });
    let b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
    assert.equal(b.status, 'won');
    assert.equal(b.finalPriceJpy, 16000);
    assert.equal(b.shipConfirmed, false, 'số tiền chờ admin xác nhận');
    assert.equal(b.payDueAt, null);
    const p1 = await cust.post(`/api/bids/${id}/pay`, { expectedDueVnd: b.invoice.dueVnd });
    assert.equal(p1.status, 409);
    assert.ok((await admin.get('/api/notifications')).data.notifications.some((n) => n.type === 'admin_autowin' && n.bidId === id));
    // Xét một lần thôi
    assert.deepEqual(await checkEndedAuctions(), { won: 0, review: 0 });
    // Admin xác nhận hóa đơn: tiền hàng 17.600 ¥ (gồm thuế), ship 500 ¥
    const c = await admin.post(`/api/admin/bids/${id}/ship-confirm`, { finalTotalJpy: 17600, shipFeeJpy: 500 });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
    assert.equal(b.shipConfirmed, true);
    assert.equal(b.invoice.goodsJpy, 17600);
    assert.equal(b.invoice.shipFeeJpy, 500);

    // Giá tối đa không cao hơn giá cuối -> giữ nguyên, báo admin kiểm tra một lần
    await dbQuery("UPDATE bid_requests SET auction_id = CONCAT('done', id) WHERE id = ?", [id]);
    itemStatus = 'open';
    clearItemCache();
    const r2 = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
    assert.equal(r2.status, 201, JSON.stringify(r2.data));
    const id2 = r2.data.bid.id;
    await admin.post(`/api/admin/bids/${id2}/status`, { status: 'placed' });
    itemStatus = 'closed';
    clearItemCache();
    await dbQuery('UPDATE bid_requests SET max_bid_jpy = 16000, end_time = UTC_TIMESTAMP() - INTERVAL 5 MINUTE WHERE id = ?', [id2]);
    assert.deepEqual(await checkEndedAuctions(), { won: 0, review: 1 });
    assert.deepEqual(await checkEndedAuctions(), { won: 0, review: 0 });
    const b2 = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id2);
    assert.equal(b2.status, 'placed');
    assert.ok((await admin.get('/api/notifications')).data.notifications.some((n) => n.type === 'admin_ended' && n.bidId === id2));
    await admin.post(`/api/admin/bids/${id2}/status`, { status: 'lost' });
  } finally {
    itemStatus = 'open';
    clearItemCache();
  }
});

test('admin hủy / hoàn tiền đơn đã thanh toán: hoàn về ví, tối đa số đã trả, bắt buộc lý do, khách được báo', async () => {
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 4000000, note: 'test refund' });
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', finalPriceJpy: 18000, shipFeeJpy: 0 });
  // Chưa thanh toán -> chưa hoàn được
  assert.equal((await admin.post(`/api/admin/bids/${id}/refund`, { amountVnd: 1, reason: 'thử' })).status, 400);
  let b = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal((await cust.post(`/api/bids/${id}/pay`, { expectedDueVnd: b.invoice.dueVnd })).status, 200);
  const info = (await admin.get(`/api/admin/bids/${id}/refund`)).data;
  assert.equal(info.refundableVnd, b.invoice.totalVnd, 'đã trả = tổng hóa đơn (cọc + phần còn lại)');
  const bal0 = (await cust.get('/api/bids/wallet')).data.balanceVnd;
  assert.equal((await admin.post(`/api/admin/bids/${id}/refund`, { amountVnd: 1000, reason: '' })).status, 400, 'bắt buộc lý do');
  assert.equal((await admin.post(`/api/admin/bids/${id}/refund`, { amountVnd: info.refundableVnd + 1, reason: 'quá' })).status, 400, 'không quá số đã trả');
  // Hoàn một phần, đơn vẫn tiếp tục
  const p = await admin.post(`/api/admin/bids/${id}/refund`, { amountVnd: 100000, cancel: false, reason: 'giảm giá do hộp móp' });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.equal(p.data.bid.status, 'completed');
  assert.equal(p.data.bid.refundedVnd, 100000);
  // Hủy đơn, hoàn phần còn lại
  const rest = (await admin.get(`/api/admin/bids/${id}/refund`)).data.refundableVnd;
  assert.equal(rest, info.refundableVnd - 100000);
  const c = await admin.post(`/api/admin/bids/${id}/refund`, { amountVnd: rest, cancel: true, reason: 'người bán hủy giao dịch' });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.bid.status, 'cancelled');
  assert.equal(c.data.bid.refundedVnd, info.refundableVnd);
  assert.equal((await cust.get('/api/bids/wallet')).data.balanceVnd - bal0, info.refundableVnd);
  const n = (await cust.get('/api/notifications')).data.notifications.find((x) => x.bidId === id && /hủy/.test(x.title));
  assert.match(n.message, /người bán hủy giao dịch/);
  assert.equal((await admin.post(`/api/admin/bids/${id}/refund`, { amountVnd: 1, reason: 'lại' })).status, 400, 'đơn đã hủy');
  assert.equal((await cust.post(`/api/admin/bids/${id}/refund`, { amountVnd: 1, reason: 'khách' })).status, 403);
});

test('Yahoo tạm từ chối (HTTP 500): trang sản phẩm dùng bản cũ, tạm dừng gửi yêu cầu, đặt giá báo lỗi rõ ràng', async () => {
  const { clearItemCache } = await import('../src/items.js');
  clearItemCache();
  assert.equal((await cust.get('/api/item/u1253589055')).status, 200);
  const { getItemCached } = await import('../src/items.js');
  yahooFail = 500;
  try {
    const fresh = await getItemCached('u1253589055', { fresh: true }).catch((e) => e);
    assert.equal(fresh.status, 503, 'lấy mới (quyết định) thì không dùng bản cũ');
    assert.match(fresh.message, /tạm từ chối/);
    const before = yahooItemFetches;
    const again = await getItemCached('u1253589055', { fresh: true }).catch((e) => e);
    assert.equal(again.status, 503);
    assert.equal(yahooItemFetches, before, 'đang tạm dừng: không gửi thêm yêu cầu tới Yahoo');
    const b = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 30000 });
    assert.equal(b.status, 503);
    assert.match(b.data.error, /thử lại sau/);
  } finally {
    yahooFail = 0;
    clearItemCache();
  }
});

test('khách tự "Cập nhật giá" đơn đang đấu: đọc lại Yahoo, giới hạn 15 giây, chỉ đơn của mình và đang đấu', async () => {
  const { clearItemCache } = await import('../src/items.js');
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 300000, note: 'test cập nhật giá' });
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  clearItemCache();
  const n0 = yahooItemFetches;
  const a = await cust.post(`/api/bids/${id}/refresh`);
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.bid.live.price, 16000);
  assert.ok(yahooItemFetches > n0, 'đọc lại Yahoo');
  const b = await cust.post(`/api/bids/${id}/refresh`);
  assert.equal(b.status, 429, 'bấm liên tục: chờ 15 giây');
  assert.match(b.data.error, /thử lại sau \d+ giây/);
  assert.equal((await admin.post(`/api/bids/${id}/refresh`)).status, 404, 'đơn của người khác');
  await cust.post(`/api/bids/${id}/cancel`);
});

test('phí thanh toán 330 ¥/đơn: chốt theo đơn lúc đặt, cộng vào ước tính và hóa đơn', async () => {
  assert.equal((await admin.put('/api/admin/settings', { paymentFeeJpy: -1 })).status, 400);
  let r = await admin.put('/api/admin/settings', { paymentFeeJpy: 330 });
  assert.equal(r.data.settings.paymentFeeJpy, 330);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 5000000 });
  await dbQuery("UPDATE bid_requests SET status = 'cancelled' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  // Khung đặt giá nhận được mức phí thanh toán hiện tại
  const box = (await cust.get('/api/bids?auctionId=u1253589055')).data;
  assert.equal(box.settings.paymentFeeJpy, 330);
  r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  assert.equal(r.data.bid.paymentFeeJpy, 330);
  assert.equal(r.data.bid.estimate.payFeeVnd, 330 * 170);
  // Admin đổi phí sau khi khách đặt -> đơn này vẫn giữ 330 ¥
  await admin.put('/api/admin/settings', { paymentFeeJpy: 500 });
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  r = await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 11000, shipFeeJpy: 0 });
  const inv = r.data.bid.invoice;
  assert.equal(inv.goodsVnd, 1870000);
  assert.equal(inv.payFeeJpy, 330);
  assert.equal(inv.payFeeVnd, 56100);
  assert.equal(inv.totalVnd, inv.goodsVnd + inv.shipVnd + inv.feeVnd + 56100);
  await admin.put('/api/admin/settings', { paymentFeeJpy: 0 });
});

test('luồng rút gọn: hàng đợi admin, bước gộp về kho VN & báo phí, khách tự xác nhận đã nhận; sửa đơn toàn quyền', async () => {
  await dbQuery("UPDATE bid_requests SET status = 'cancelled', deposit_status = 'refunded' WHERE user_id = ? AND status IN ('pending','placed')", [custId]);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 6000000, note: 'test flow' });
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.bid.id;
  const mine = async () => (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  const queue = async (k) => (await admin.get(`/api/admin/bids?queue=${k}`)).data;

  let b = await mine();
  assert.equal(b.flow.adminAction, 'approve');
  let q = await queue('approve');
  assert.ok(q.bids.some((x) => x.id === id));
  assert.ok(q.bids.every((x) => x.status === 'pending'));
  assert.equal(q.queues.bidding.waiting, true);

  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  b = await mine();
  assert.ok(['bidding', 'result'].includes(b.flow.queue));

  await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', finalPriceJpy: 18000, shipFeeJpy: 0 });
  b = await mine();
  assert.equal(b.flow.customerAction, 'pay_goods');
  assert.equal((await cust.post(`/api/bids/${id}/pay`, { expectedDueVnd: b.invoice.dueVnd })).status, 200);

  b = await mine();
  assert.equal(b.flow.queue, 'shipping');
  assert.equal(b.flow.adminAction, 'arrive_vn');
  assert.equal(b.flow.customerAction, 'choose_delivery', 'khách được mời chọn cách nhận hàng sớm');
  assert.ok((await queue('shipping')).bids.some((x) => x.id === id));

  // Kho Nhật (hàng loạt) – không bắt buộc
  assert.equal((await admin.post('/api/admin/bids/bulk-arrived', { kind: 'xx', ids: [id] })).status, 400);
  assert.equal((await cust.post('/api/admin/bids/bulk-arrived', { kind: 'jp', ids: [id] })).status, 403);
  const bulk = await admin.post('/api/admin/bids/bulk-arrived', { kind: 'jp', ids: [id, 999999999] });
  assert.equal(bulk.data.updated, 1);
  assert.equal((await mine()).flow.step, 'to_vn');

  // Khách chọn giao tận nơi trước khi hàng về
  const dv = await cust.put(`/api/delivery/${id}`, { method: 'ship', name: 'Khách A', phone: '0912345678', address: '12 Đường Láng, Đống Đa, Hà Nội' });
  assert.equal(dv.status, 200, JSON.stringify(dv.data));

  // Bước gộp: về kho VN + phí trong một lần -> một thông báo
  const before = (await cust.get('/api/notifications')).data.notifications.filter((x) => x.bidId === id).length;
  assert.equal((await admin.post(`/api/admin/bids/${id}/arrive-vn`, { feeVnd: '' })).status, 400);
  const ar = await admin.post(`/api/admin/bids/${id}/arrive-vn`, { weightKg: 1.2, feeVnd: 150000 });
  assert.equal(ar.status, 200, JSON.stringify(ar.data));
  const after = (await cust.get('/api/notifications')).data.notifications.filter((x) => x.bidId === id);
  assert.equal(after.length - before, 1, 'chỉ một thông báo');
  b = await mine();
  assert.equal(b.flow.customerAction, 'pay_intl');
  assert.equal(b.flow.queue, 'await_intl');
  assert.equal((await cust.post(`/api/intl/${id}/pay`, {})).status, 200);

  b = await mine();
  assert.equal(b.flow.queue, 'handover');
  assert.equal(b.flow.adminAction, 'ship');
  assert.equal((await cust.post(`/api/delivery/${id}/received`, {})).status, 400, 'chưa gửi hàng');
  assert.equal((await admin.patch(`/api/admin/bids/${id}/delivery`, { status: 'shipped', tracking: 'VN123' })).status, 200);
  b = await mine();
  assert.equal(b.flow.customerAction, 'received');
  assert.equal((await cust.post(`/api/delivery/${id}/received`, {})).status, 200);
  b = await mine();
  assert.equal(b.flow.stage, 'done');

  // Sửa đơn toàn quyền: bắt buộc lý do, chỉ admin, ghi thay đổi, không đụng ví
  const bal0 = (await cust.get('/api/bids/wallet')).data.balanceVnd;
  assert.equal((await admin.put(`/api/admin/bids/${id}/edit`, { finished: false })).status, 400, 'thiếu lý do');
  assert.equal((await cust.put(`/api/admin/bids/${id}/edit`, { finished: false, reason: 'x' })).status, 403);
  assert.equal((await admin.put(`/api/admin/bids/${id}/edit`, { status: 'nope', reason: 'x' })).status, 400);
  const ed = await admin.put(`/api/admin/bids/${id}/edit`, { finished: false, deliveryStatus: 'processing', intlWeightKg: 1.2, extraFeeVnd: 20000, adminNote: 'giao lại', reason: 'khách báo chưa nhận được', notify: true });
  assert.equal(ed.status, 200, JSON.stringify(ed.data));
  assert.ok(ed.data.changes.some((c) => /hoàn thành/.test(c)));
  assert.ok(!ed.data.changes.some((c) => /Cân nặng/.test(c)), 'cân nặng không đổi thì không ghi');
  assert.equal(ed.data.bid.finishedAt, null);
  assert.equal(ed.data.bid.extraFeeVnd, 20000);
  assert.equal(ed.data.bid.flow.adminAction, 'ship');
  assert.equal((await cust.get('/api/bids/wallet')).data.balanceVnd, bal0, 'không tự cộng/trừ ví');
  assert.equal((await admin.put(`/api/admin/bids/${id}/edit`, { extraFeeVnd: 20000, reason: 'x' })).status, 400, 'không có gì thay đổi');
  const st = await admin.put(`/api/admin/bids/${id}/edit`, { status: 'won', shipConfirmed: false, reason: 'tính lại hóa đơn' });
  assert.equal(st.status, 200);
  assert.equal(st.data.bid.flow.queue, 'result');
  assert.ok((await cust.get('/api/notifications')).data.notifications.some((x) => x.bidId === id && /cập nhật/.test(x.title)));
});

test('mua ngay: trả trước toàn bộ, tự ghi nhận thanh toán khi xác nhận hóa đơn, hoàn tiền dư / hoàn hết nếu không mua được', async () => {
  buyNowJpy = 20000;
  endIso = new Date(Date.now() + 3 * 86400e3).toISOString();
  itemStatus = 'open';
  try {
    const c = client();
    const reg = await c.post('/api/auth/register', { name: 'Khách MN', email: 'mn@example.com', password: 'secret123', phone: '0912345679', acceptTerms: true });
    const uid = reg.data.user.id;
    // Không đủ tiền trả trước -> 402
    await admin.post(`/api/admin/users/${uid}/wallet`, { amountVnd: 500000 });
    let r = await c.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000, buyNow: true });
    assert.equal(r.status, 402, JSON.stringify(r.data));
    await admin.post(`/api/admin/users/${uid}/wallet`, { amountVnd: 9500000 }); // 10.000.000
    // Giá không khớp giá mua ngay -> 409
    assert.equal((await c.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 19000, buyNow: true })).status, 409);
    r = await c.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000, buyNow: true, expectedHoldVnd: 1 });
    assert.equal(r.status, 409, 'số tiền hiển thị lệch -> báo đổi giá');
    r = await c.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000, buyNow: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const bid = r.data.bid;
    assert.equal(bid.buyNow, true);
    assert.equal(bid.depositVnd, bid.estimate.totalVnd, 'giữ toàn bộ chi phí ước tính');
    assert.equal(r.data.balanceVnd, 10000000 - bid.depositVnd);
    assert.equal(bid.flow.customerAction, null);
    // Không đổi giá được
    assert.equal((await c.patch(`/api/bids/${bid.id}`, { maxBidJpy: 25000 })).status, 400);

    // Admin mua được với giá thấp hơn, ship 0 -> tự hoàn tất, hoàn phần dư
    await admin.post(`/api/admin/bids/${bid.id}/status`, { status: 'placed' });
    r = await admin.post(`/api/admin/bids/${bid.id}/status`, { status: 'won', finalPriceJpy: 19000 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await admin.post(`/api/admin/bids/${bid.id}/ship-confirm`, { shipFeeJpy: 0 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.bid.status, 'completed');
    assert.equal(r.data.bid.depositStatus, 'captured');
    const w = await c.get('/api/bids/wallet');
    assert.equal(w.data.balanceVnd, 10000000 - r.data.bid.estimate.totalVnd, 'chỉ trả đúng hóa đơn thật');

    // Lần 2: không mua được -> hoàn toàn bộ
    await dbQuery("UPDATE bid_requests SET auction_id = CONCAT('done', id) WHERE status IN ('won','completed')");
    const before = (await c.get('/api/bids/wallet')).data.balanceVnd;
    r = await c.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000, buyNow: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    r = await admin.post(`/api/admin/bids/${r.data.bid.id}/status`, { status: 'rejected', adminNote: 'Người bán đã bán cho người khác' });
    assert.equal(r.data.bid.depositStatus, 'refunded');
    assert.equal((await c.get('/api/bids/wallet')).data.balanceVnd, before);

    // Ship phát sinh sau: tiền trả trước không đủ -> khách trả thêm như hóa đơn thường
    r = await c.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000, buyNow: true });
    const id3 = r.data.bid.id;
    await admin.post(`/api/admin/bids/${id3}/status`, { status: 'placed' });
    await admin.post(`/api/admin/bids/${id3}/status`, { status: 'won', finalPriceJpy: 20000 });
    r = await admin.post(`/api/admin/bids/${id3}/ship-confirm`, { shipFeeJpy: 1200 });
    assert.equal(r.data.bid.status, 'won', 'còn thiếu tiền ship -> chờ khách trả thêm');
    assert.ok(r.data.bid.invoice.dueVnd > 0);
  } finally {
    buyNowJpy = 0;
  }
});

test('Yahoo!フリマ (nhánh 2): chỉ mua giá cố định, trả trước toàn bộ, không có giờ kết thúc', async () => {
  const c = client();
  const reg = await c.post('/api/auth/register', { name: 'Khách FM', email: 'fm@example.com', password: 'secret123', phone: '0912345670', acceptTerms: true });
  await admin.post(`/api/admin/users/${reg.data.user.id}/wallet`, { amountVnd: 2000000 });
  // Mặc định Yahoo!フリマ bị ẩn: không tìm kiếm, không nhận đơn.
  assert.equal((await c.get('/api/config')).data.fleamaEnabled, false);
  assert.equal((await c.get('/api/search?q=gtx&market=fm')).status, 404);
  assert.equal((await c.post('/api/bids', { auctionId: 'fm-z749112072', maxBidJpy: 4500, buyNow: true })).status, 403);
  assert.equal((await admin.put('/api/admin/settings', { fleamaEnabled: true })).status, 200);
  assert.equal((await c.get('/api/config')).data.fleamaEnabled, true);
  const it = await c.get('/api/item/fm-z749112072');
  assert.equal(it.status, 200, JSON.stringify(it.data));
  assert.equal(it.data.market, 'fm');
  assert.equal(it.data.shipping.status, 'free');
  // Link Yahoo!フリマ dán vào ô tìm kiếm -> mở thẳng sản phẩm
  assert.equal((await c.get(`/api/search?q=${encodeURIComponent('https://paypayfleamarket.yahoo.co.jp/item/z749112072')}`)).data.redirect, '/item/fm-z749112072');
  // Không đặt giá kiểu đấu giá
  assert.equal((await c.post('/api/bids', { auctionId: 'fm-z749112072', maxBidJpy: 5000 })).status, 400);
  const r = await c.post('/api/bids', { auctionId: 'https://paypayfleamarket.yahoo.co.jp/item/z749112072', maxBidJpy: 4500, buyNow: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.bid.auctionId, 'fm-z749112072');
  assert.equal(r.data.bid.buyNow, true);
  assert.equal(r.data.bid.depositVnd, r.data.bid.estimate.totalVnd);
  assert.equal(r.data.bid.endTime, null);
  // Tự đặt giá không áp dụng cho hàng フリマ
  const q = await admin.post('/api/admin/bids/auto', { ids: [r.data.bid.id] });
  assert.ok(q.status === 400 || q.data.queued === 0, JSON.stringify(q.data));
  // Đã bán -> không đặt mua được
  fmStatus = 'SOLD';
  try {
    await dbQuery("UPDATE bid_requests SET status = 'cancelled' WHERE auction_id = 'fm-z749112072'");
    const sold = await c.post('/api/bids', { auctionId: 'fm-z749112072', maxBidJpy: 4500, buyNow: true });
    assert.equal(sold.status, 400);
    assert.match(sold.data.error, /đã được bán/);
  } finally {
    fmStatus = 'OPEN';
  }
});

test('Yahoo!フリマ mặc cả: từ 80% giá bán, giữ cọc; người bán đồng ý -> thanh toán theo giá trả; không đồng ý -> hoàn cọc', async () => {
  const c = client();
  const reg = await c.post('/api/auth/register', { name: 'Khách TG', email: 'tg@example.com', password: 'secret123', phone: '0912345671', acceptTerms: true });
  await admin.post(`/api/admin/users/${reg.data.user.id}/wallet`, { amountVnd: 500000 });
  // Giá bán 4.500 ¥ -> tối thiểu 3.600 ¥, dưới 4.500 ¥
  assert.equal((await c.post('/api/bids', { auctionId: 'fm-z749112072', maxBidJpy: 3599, offer: true })).status, 400);
  assert.equal((await c.post('/api/bids', { auctionId: 'fm-z749112072', maxBidJpy: 4500, offer: true })).status, 400);
  assert.equal((await c.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000, offer: true })).status, 400, 'chỉ hàng フリマ');
  let r = await c.post('/api/bids', { auctionId: 'fm-z749112072', maxBidJpy: 3600, offer: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const bid = r.data.bid;
  assert.equal(bid.offer, true);
  assert.equal(bid.buyNow, false);
  assert.equal(bid.depositVnd, 200000, 'chỉ giữ cọc');
  assert.equal(r.data.balanceVnd, 300000);
  assert.equal(bid.flow.customerAction, null, 'không có "bị vượt giá" dù giá bán cao hơn');
  assert.equal((await c.patch(`/api/bids/${bid.id}`, { maxBidJpy: 3800 })).status, 400);
  // Người bán đồng ý: giá thắng mặc định = giá khách trả
  await admin.post(`/api/admin/bids/${bid.id}/status`, { status: 'placed' });
  r = await admin.post(`/api/admin/bids/${bid.id}/status`, { status: 'won', shipFeeJpy: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.bid.finalPriceJpy, 3600);
  assert.equal(r.data.bid.status, 'won', 'chờ khách thanh toán phần còn lại');
  assert.ok(r.data.bid.invoice.dueVnd > 0);
  const n = (await c.get('/api/notifications')).data.notifications.find((x) => x.bidId === bid.id && /đồng ý/.test(x.title));
  assert.ok(n, 'báo người bán đồng ý');
  // Lần 2: người bán không đồng ý -> hoàn cọc
  await dbQuery("UPDATE bid_requests SET auction_id = CONCAT('done', id) WHERE status IN ('won','completed')");
  const before = (await c.get('/api/bids/wallet')).data.balanceVnd;
  r = await c.post('/api/bids', { auctionId: 'fm-z749112072', maxBidJpy: 4000, offer: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  await admin.post(`/api/admin/bids/${r.data.bid.id}/status`, { status: 'placed' });
  r = await admin.post(`/api/admin/bids/${r.data.bid.id}/status`, { status: 'lost' });
  assert.equal(r.data.bid.depositStatus, 'refunded');
  assert.equal((await c.get('/api/bids/wallet')).data.balanceVnd, before);
});
