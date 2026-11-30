// Hành trình đơn hàng: mã vận đơn Nhật, tự tra cứu, tới kho Nhật -> về Việt Nam -> kho Việt Nam.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';
import { parseTrackingText } from '../src/tracking.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);

nodeTest('đọc trang tra cứu: đang vận chuyển / đã giao / không tìm thấy', () => {
  let r = parseTrackingText('お問い合わせ番号 1234 2026/12/01 09:12 引受 東京中央郵便局 2026/12/01 18:40 到着 大阪支店 輸送中');
  assert.equal(r.found, true);
  assert.equal(r.delivered, false);
  assert.equal(r.statusVi, 'Đang vận chuyển');
  r = parseTrackingText('12/02 10:15 配達中 12/02 14:03 配達完了 大阪府');
  assert.equal(r.delivered, true);
  assert.equal(r.statusVi, 'Đã giao');
  assert.equal(r.when, '12/02 14:03');
  r = parseTrackingText('お問い合わせ番号が見つかりません。');
  assert.equal(r.found, false);
});

process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
const realFetch = globalThis.fetch;
let carrierPage = '<p>2026/12/01 09:12 引受 東京</p>';
let carrierCalls = 0;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (url.startsWith('https://jizen.kuronekoyamato.co.jp/')) {
    carrierCalls++;
    return new Response(`<html><body>${carrierPage}</body></html>`, { headers: { 'content-type': 'text/html' } });
  }
  throw new Error(`unexpected fetch ${url}`);
};

let server;
let base;
let query;
before(async () => {
  if (!TEST_DB) return;
  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
  ({ query } = await import('../src/db.js'));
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

let admin;
let cust;
let bidId;
test('admin nhập mã vận đơn -> tự tra cứu; khách xem hành trình', async () => {
  admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  cust = client();
  const custId = (await cust.post('/api/auth/register', { name: 'K', email: 'k@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true })).data.user.id;
  bidId = (await query(`INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, rate_vnd, deposit_vnd, status, delivery_method, delivery_address, created_at, updated_at)
    VALUES (?, 'x1', 'カメラ', 1000, 1000, 170, 200000, 'completed', 'pickup', 'Kho Hà Nội – 12 Láng Hạ', UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [custId])).insertId;

  let j = (await cust.get('/api/journey')).data.orders[0];
  assert.equal(j.journey.stage, 'paid');
  assert.equal((await admin.put(`/api/admin/bids/${bidId}/tracking`, { carrier: 'yamato', tracking: 'abc' })).status, 400);
  const r = await admin.put(`/api/admin/bids/${bidId}/tracking`, { carrier: 'yamato', tracking: '4321-5678-9012' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.journey.stage, 'to_jp');
  assert.equal(r.data.journey.tracking, '432156789012');
  assert.match(r.data.journey.trackingUrl, /kuronekoyamato.*432156789012/);
  assert.match(r.data.journey.lastStatus, /Đã nhận gửi/);
  j = (await cust.get('/api/journey')).data.orders[0];
  assert.ok(j.events.some((e) => e.kind === 'shipped_jp'));
  // Khách mở lại ngay -> không tra cứu lại (đệm 30 phút)
  const calls = carrierCalls;
  await cust.get('/api/journey');
  assert.equal(carrierCalls, calls);
});

test('hãng báo đã giao -> tự chuyển "đang về Việt Nam" + báo khách; admin đánh dấu về kho VN -> sẵn sàng lấy', async () => {
  carrierPage = '<p>12/02 10:15 配達中</p><p>12/02 14:03 配達完了</p>';
  let r = await admin.post(`/api/admin/bids/${bidId}/tracking/check`);
  assert.equal(r.data.journey.stage, 'to_vn');
  assert.ok(r.data.journey.jpArrivedAt);
  let notes = (await cust.get('/api/notifications')).data.notifications;
  assert.ok(notes.some((n) => n.title.includes('đã tới kho Nhật')));
  // Bắt buộc trả phí vận chuyển Nhật–Việt trước khi nhận: admin cân + nhập phí, khách trả bằng số dư.
  assert.equal((await cust.get(`/api/bids/${bidId}/slip`)).data.code, 'intl_unpaid');
  const fee = await admin.put(`/api/admin/bids/${bidId}/intl-fee`, { weightKg: 2.5, feeVnd: 438000 });
  assert.equal(fee.data.feeVnd, 438000);
  // Chưa thanh toán tiền hàng (đơn còn 'won') -> chưa được trả phí vận chuyển.
  await query("UPDATE bid_requests SET status = 'won' WHERE id = ?", [bidId]);
  const early = await cust.post(`/api/intl/${bidId}/pay`);
  assert.equal(early.status, 400);
  assert.equal(early.data.code, 'goods_unpaid');
  await query("UPDATE bid_requests SET status = 'completed' WHERE id = ?", [bidId]);
  assert.equal((await cust.post(`/api/intl/${bidId}/pay`)).status, 402, 'chưa đủ số dư');
  await query('UPDATE users SET balance_vnd = 500000 WHERE id = (SELECT user_id FROM bid_requests WHERE id = ?)', [bidId]);
  const pay = await cust.post(`/api/intl/${bidId}/pay`);
  assert.equal(pay.status, 200, JSON.stringify(pay.data));
  assert.equal(pay.data.balanceVnd, 62000);
  assert.equal(pay.data.intl.paid, true);
  assert.equal((await cust.post(`/api/intl/${bidId}/pay`)).status, 409, 'không trả hai lần');
  r = await admin.post(`/api/admin/bids/${bidId}/vn-arrived`);
  assert.equal(r.data.journey.stage, 'ready', 'nhận tại kho -> sẵn sàng lấy');
  notes = (await cust.get('/api/notifications')).data.notifications;
  assert.ok(notes.some((n) => n.message.includes('Mời bạn tới lấy tại Kho Hà Nội')));
  const j = (await cust.get('/api/journey')).data.orders[0];
  assert.deepEqual(j.events.map((e) => e.kind), ['shipped_jp', 'jp_update', 'jp_update', 'jp_arrived', 'to_vn', 'vn_arrived', 'ready']);
  // Khách khác không xem được
  assert.equal((await client().get('/api/journey')).status, 401);
});

nodeTest('lịch kiểm tra hằng ngày: 12:00 giờ Việt Nam', async () => {
  const { nextDailyRun } = await import('../src/tracking.js');
  // 04:59 UTC = 11:59 VN -> chạy lúc 05:00 UTC cùng ngày
  assert.equal(new Date(nextDailyRun(Date.UTC(2026, 11, 3, 4, 59))).toISOString(), '2026-12-03T05:00:00.000Z');
  // 05:00 UTC đúng giờ -> lần kế tiếp là ngày mai
  assert.equal(new Date(nextDailyRun(Date.UTC(2026, 11, 3, 5, 0))).toISOString(), '2026-12-04T05:00:00.000Z');
  // 20:00 UTC = 03:00 VN hôm sau -> 12:00 VN hôm đó
  assert.equal(new Date(nextDailyRun(Date.UTC(2026, 11, 3, 20, 0))).toISOString(), '2026-12-04T05:00:00.000Z');
});

test('admin chạy kiểm tra hằng ngày ngay: tự đánh dấu đơn đã tới kho Nhật', async () => {
  const custId = (await query('SELECT user_id FROM bid_requests WHERE id = ?', [bidId]))[0].user_id;
  const id2 = (await query(`INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, rate_vnd, deposit_vnd, status, jp_carrier, jp_tracking, jp_checked_at, created_at, updated_at)
    VALUES (?, 'x2', 'ゲーム', 1000, 1000, 170, 200000, 'completed', 'yamato', '111122223333', UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [custId])).insertId;
  carrierPage = '<p>12/03 11:20 配達完了</p>';
  let d = (await admin.get('/api/admin/tracking/daily')).data;
  assert.equal(d.at, '12:00');
  assert.equal(d.pending, 1);
  const r = await admin.post('/api/admin/tracking/daily/run');
  assert.deepEqual(r.data, { checked: 1, arrived: 1 }, 'bỏ qua bộ đệm 30 phút khi chạy hằng ngày');
  const row = (await query('SELECT jp_arrived_at FROM bid_requests WHERE id = ?', [id2]))[0];
  assert.ok(row.jp_arrived_at);
  d = (await admin.get('/api/admin/tracking/daily')).data;
  assert.equal(d.pending, 0);
  assert.equal(d.last.arrived, 1);
});

test('mã đơn hàng + phiếu nhận hàng (QR); admin tìm theo mã đơn / mã vận đơn', async () => {
  const code = `DG${String(bidId).padStart(6, '0')}`;
  const mine = (await cust.get('/api/bids?live=0')).data.bids.find((b) => b.id === bidId);
  assert.equal(mine.code, code);
  assert.equal(mine.journey.tracking, '432156789012');
  const slip = await cust.get(`/api/bids/${bidId}/slip`);
  assert.equal(slip.status, 200);
  assert.equal(slip.data.code, code);
  assert.match(slip.data.qrSvg, /^<svg/);
  assert.equal(slip.data.journey.tracking, '432156789012');
  // Khách khác không xem được phiếu
  const other = client();
  await other.post('/api/auth/register', { name: 'O', email: 'o@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  assert.equal((await other.get(`/api/bids/${bidId}/slip`)).status, 404);
  // Admin tìm theo mã đơn, "#id", mã vận đơn (có gạch nối)
  for (const q of [code, code.toLowerCase(), `#${bidId}`, '4321-5678-9012']) {
    const r = await admin.get(`/api/admin/bids?status=&q=${encodeURIComponent(q)}`);
    assert.deepEqual(r.data.bids.map((b) => b.id), [bidId], q);
  }
});
