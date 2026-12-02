// Tùy chọn giao hàng sau khi thanh toán: giao tận nơi hoặc nhận tại kho (kho do admin quản lý).
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';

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
  await closeDb();
});

function client() {
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p) };
}

let admin;
let cust;
let custId;
let wh;
const addBid = async (status) => (await query(
  `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, rate_vnd, deposit_vnd, status, created_at, updated_at)
   VALUES (?, 'x1', 'テスト', 1000, 1000, 170, 200000, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [custId, status])).insertId;

test('admin quản lý kho hàng', async () => {
  admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  assert.equal((await admin.post('/api/admin/warehouses', { name: 'K', address: 'ngắn' })).status, 400);
  let r = await admin.post('/api/admin/warehouses', { name: 'Kho Hà Nội', address: '12 Láng Hạ, Đống Đa, Hà Nội', phone: '0912345678', hours: '9:00–18:00 T2–T7', mapUrl: 'https://maps.google.com/?q=x' });
  assert.equal(r.status, 201);
  wh = r.data.warehouse;
  r = await admin.post('/api/admin/warehouses', { name: 'Kho cũ', address: '1 Đường Cũ, Quận 1, TP.HCM', active: false });
  assert.equal(r.data.warehouse.active, false);
  assert.equal((await admin.get('/api/admin/warehouses')).data.warehouses.length, 2);
  assert.equal((await client().get('/api/admin/warehouses')).status, 401);
});

test('khách chỉ chọn giao hàng khi đơn đã thanh toán; giao tận nơi và nhận tại kho', async () => {
  cust = client();
  custId = (await cust.post('/api/auth/register', { name: 'Khách', email: 'k@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true })).data.user.id;
  const won = await addBid('won');
  const paid = await addBid('completed');
  const opts = (await cust.get('/api/delivery/options')).data;
  assert.deepEqual(opts.warehouses.map((w) => w.name), ['Kho Hà Nội'], 'chỉ kho đang hoạt động');
  assert.equal(opts.warehouses[0].address, null, 'địa chỉ kho ẩn tới khi trả phí vận chuyển');
  assert.equal(opts.lastAddress.name, 'Khách');

  assert.equal((await cust.put(`/api/delivery/${won}`, { method: 'pickup', warehouseId: wh.id })).status, 400, 'chưa thanh toán');
  assert.equal((await cust.put(`/api/delivery/${paid}`, { method: 'ship', name: 'A', phone: '123', address: 'x' })).status, 400);
  let r = await cust.put(`/api/delivery/${paid}`, { method: 'ship', name: 'Nguyễn Văn A', phone: '0912 345 678', address: '5 Trần Phú, Hải Châu, Đà Nẵng', note: 'Gọi trước' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.delivery.phone, '0912345678');
  assert.equal(r.data.delivery.status, 'requested');
  // Đổi sang nhận tại kho khi còn "requested"
  r = await cust.put(`/api/delivery/${paid}`, { method: 'pickup', warehouseId: wh.id });
  assert.equal(r.data.delivery.method, 'pickup');
  assert.equal(r.data.delivery.address, 'Kho Hà Nội', 'chỉ hiện tên kho');
  assert.equal(r.data.delivery.locked, true);
  assert.equal(r.data.delivery.locked, true);
  // Kho không hoạt động -> lỗi
  const off = (await admin.get('/api/admin/warehouses')).data.warehouses.find((w) => !w.active);
  assert.equal((await cust.put(`/api/delivery/${paid}`, { method: 'pickup', warehouseId: off.id })).status, 400);
  // Danh sách đơn có thông tin giao
  const mine = (await cust.get('/api/bids?live=0')).data.bids.find((b) => b.id === paid);
  assert.equal(mine.delivery.method, 'pickup');
  // Lần sau điền sẵn địa chỉ giao tận nơi gần nhất? (đơn này đã đổi sang kho -> chưa có địa chỉ giao)
  const other = await addBid('completed');
  await cust.put(`/api/delivery/${other}`, { method: 'ship', name: 'Nguyễn Văn A', phone: '0912345678', address: '5 Trần Phú, Hải Châu, Đà Nẵng' });
  assert.equal((await cust.get('/api/delivery/options')).data.lastAddress.address, '5 Trần Phú, Hải Châu, Đà Nẵng');
});

test('admin cập nhật trạng thái giao -> khách nhận thông báo, không đổi được nữa; không xóa kho đang có đơn', async () => {
  let list = (await admin.get('/api/admin/bids?status=to_deliver')).data.bids;
  // Chưa thu phí vận chuyển Nhật–Việt -> không chuyển sẵn sàng / đã gửi được
  assert.equal((await admin.patch(`/api/admin/bids/${list[0].id}/delivery`, { status: 'ready' })).status, 400);
  for (const b of list) {
    await admin.put(`/api/admin/bids/${b.id}/intl-fee`, { weightKg: 1.2, feeVnd: 210000 });
    assert.equal((await admin.post(`/api/admin/bids/${b.id}/intl-paid`)).status, 200);
  }
  list = (await admin.get('/api/admin/bids?status=to_deliver')).data.bids;
  assert.equal(list.length, 2);
  const pickup = list.find((b) => b.delivery?.method === 'pickup');
  const ship = list.find((b) => b.delivery?.method === 'ship');
  assert.equal((await admin.patch(`/api/admin/bids/${pickup.id}/delivery`, { status: 'shipped' })).status, 400);
  assert.equal((await admin.patch(`/api/admin/bids/${pickup.id}/delivery`, { status: 'ready' })).status, 200);
  let r = await admin.patch(`/api/admin/bids/${ship.id}/delivery`, { status: 'shipped', tracking: 'GHN123456' });
  assert.equal(r.data.delivery.tracking, 'GHN123456');
  const notes = (await cust.get('/api/notifications')).data.notifications;
  assert.ok(notes.some((n) => n.type === 'delivery' && n.message.includes('GHN123456')));
  assert.ok(notes.some((n) => n.type === 'delivery' && n.message.includes('Kho Hà Nội')));
  assert.equal((await cust.put(`/api/delivery/${ship.id}`, { method: 'pickup', warehouseId: wh.id })).status, 409);
  assert.equal((await admin.del(`/api/admin/warehouses/${wh.id}`)).status, 409);
  await admin.patch(`/api/admin/bids/${pickup.id}/delivery`, { status: 'delivered' });
  await admin.patch(`/api/admin/bids/${ship.id}/delivery`, { status: 'delivered' });
  assert.equal((await admin.get('/api/admin/bids?status=to_deliver')).data.bids.length, 0);
  assert.equal((await admin.del(`/api/admin/warehouses/${wh.id}`)).status, 200);
});

test('nút Zalo: mặc định 0796969444, admin đổi/ẩn được, số sai bị từ chối', async () => {
  assert.equal((await client().get('/api/config')).data.zaloPhone, '0796969444');
  assert.equal((await admin.put('/api/admin/settings', { zaloPhone: 'abc' })).status, 400);
  assert.equal((await admin.put('/api/admin/settings', { zaloPhone: '0912 345 678' })).status, 200);
  assert.equal((await client().get('/api/config')).data.zaloPhone, '0912345678');
  await admin.put('/api/admin/settings', { zaloPhone: '' });
  assert.equal((await client().get('/api/config')).data.zaloPhone, '');
  await admin.put('/api/admin/settings', { zaloPhone: '0796969444' });
});

test('bảng giá vận chuyển Nhật–Việt: công khai, admin sửa nội dung; tắt "trả trước" thì hiện mã đơn ngay', async () => {
  const pub = (await client().get('/api/shipping-rates')).data;
  assert.match(pub.html, /175\.000 ₫\/kg/);
  assert.match(pub.html, /Đồ điện tử \(chung\).*?210\.000 ₫ \/ kg/s);
  assert.equal(pub.prepayRequired, true);
  assert.equal(pub.tiers, undefined, 'không còn mức giá theo cân');
  assert.equal(pub.special, undefined, 'không còn giá theo loại hàng');
  // Đơn mới chưa trả phí: khách không thấy mã đơn; tắt "trả trước" -> thấy ngay
  const id = await addBid('completed');
  let mine = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal(mine.code, null);
  assert.equal(mine.intl.revealed, false);
  await admin.put('/api/admin/shipping-rates', { prepayRequired: false });
  mine = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal(mine.code, `DG${String(id).padStart(6, '0')}`);
  await admin.put('/api/admin/shipping-rates', { prepayRequired: true });
});

test('admin nhập phí vận chuyển: bắt buộc nhập số tiền (không tự tính theo cân)', async () => {
  const id = await addBid('completed');
  assert.equal((await admin.put(`/api/admin/bids/${id}/intl-fee`, { weightKg: 2 })).status, 400);
  const r = await admin.put(`/api/admin/bids/${id}/intl-fee`, { weightKg: 2, feeVnd: 350000 });
  assert.equal(r.status, 200);
  assert.equal(r.data.feeVnd, 350000);
  // Phụ phí: bắt buộc ghi lý do; khách thấy tổng = cước + phụ phí, có tách dòng
  assert.equal((await admin.put(`/api/admin/bids/${id}/intl-fee`, { weightKg: 2, feeVnd: 350000, surchargeVnd: 50000 })).status, 400);
  const r2 = await admin.put(`/api/admin/bids/${id}/intl-fee`, { weightKg: 2, feeVnd: 350000, surchargeVnd: 50000, surchargeNote: 'Hàng cồng kềnh' });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.feeVnd, 400000);
  const mine = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.equal(mine.intl.feeVnd, 400000);
  assert.equal(mine.intl.shipVnd, 350000);
  assert.equal(mine.intl.surchargeVnd, 50000);
  assert.equal(mine.intl.surchargeNote, 'Hàng cồng kềnh');
  const note = (await cust.get('/api/notifications')).data.notifications[0];
  assert.match(note.message, /phụ phí 50\.000 ₫ \(Hàng cồng kềnh\)/);
  // Bỏ phụ phí -> chỉ còn cước
  const r3 = await admin.put(`/api/admin/bids/${id}/intl-fee`, { weightKg: 2, feeVnd: 350000, surchargeVnd: '' });
  assert.equal(r3.data.feeVnd, 350000);
});

test('admin đánh dấu đơn đã hoàn thành: bỏ khỏi giỏ hàng, báo khách, hành trình "hoàn thành"', async () => {
  const id = await addBid('completed');
  await query("UPDATE bid_requests SET auction_id = 'x77' WHERE id = ?", [id]);
  await query("INSERT INTO cart_items (user_id, auction_id, title, price_jpy, created_at) VALUES (?, 'x77', 'テスト', 1000, UTC_TIMESTAMP())", [custId]);
  // Chưa trả phí ship Nhật–Việt -> chưa hoàn thành được
  await admin.put(`/api/admin/bids/${id}/intl-fee`, { weightKg: 1, feeVnd: 175000 });
  assert.equal((await admin.post(`/api/admin/bids/${id}/finish`)).status, 400);
  await admin.post(`/api/admin/bids/${id}/intl-paid`);
  // Khách không tự hoàn thành được
  assert.equal((await cust.post(`/api/admin/bids/${id}/finish`)).status, 403);
  const r = await admin.post(`/api/admin/bids/${id}/finish`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await admin.post(`/api/admin/bids/${id}/finish`)).status, 409, 'không hoàn thành hai lần');
  assert.ok(!(await cust.get('/api/cart/ids')).data.ids.includes('x77'), 'đã bỏ khỏi giỏ hàng');
  const mine = (await cust.get('/api/bids?live=0')).data.bids.find((x) => x.id === id);
  assert.ok(mine.finishedAt);
  assert.equal(mine.journey.stage, 'done');
  const notes = (await cust.get('/api/notifications')).data.notifications;
  assert.ok(notes.some((n) => n.title.includes(`Đơn #${id} đã hoàn thành`)));
  // Không còn trong danh sách "Chờ giao"
  const toDeliver = (await admin.get('/api/admin/bids?status=to_deliver')).data.bids.map((x) => x.id);
  assert.ok(!toDeliver.includes(id));
  // Đơn chưa thanh toán tiền hàng thì không hoàn thành được
  const won = await addBid('won');
  assert.equal((await admin.post(`/api/admin/bids/${won}/finish`)).status, 400);
});

test('thống kê biểu đồ: tổng phí đặt hộ đã thu tính theo đơn đã thanh toán, chia theo ngày giờ Việt Nam', async () => {
  // Đơn đã thanh toán: 10.000 ¥ × 170 = 1.700.000 ₫; phí 3% + 20.000 = 71.000 ₫
  const id = (await query(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, rate_vnd, fee_percent, fee_fixed_vnd, deposit_vnd, status, created_at, updated_at)
     VALUES (?, 'x88', 'テスト', 10000, 10000, 170, 3, 20000, 200000, 'completed', UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [custId])).insertId;
  await query("INSERT INTO order_events (bid_id, kind, title, created_at) VALUES (?, 'paid', 'Đã thanh toán', UTC_TIMESTAMP())", [id]);
  const before = (await admin.get('/api/admin/stats/charts?range=7')).data;
  assert.equal(before.labels.length, 7);
  assert.equal(before.series.fee.length, 7);
  const today = before.series.fee.at(-1);
  assert.ok(today >= 71000, 'phí hôm nay có đơn vừa thanh toán');
  assert.ok(before.totals.feeAll >= 71000);
  assert.ok(before.totals.feeToday >= 71000);
  // Thêm một đơn nữa -> tổng tăng đúng 71.000
  const id2 = (await query(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, rate_vnd, fee_percent, fee_fixed_vnd, deposit_vnd, status, created_at, updated_at)
     VALUES (?, 'x89', 'テスト', 10000, 10000, 170, 3, 20000, 200000, 'completed', UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [custId])).insertId;
  await query("INSERT INTO order_events (bid_id, kind, title, created_at) VALUES (?, 'paid', 'Đã thanh toán', UTC_TIMESTAMP())", [id2]);
  const after = (await admin.get('/api/admin/stats/charts?range=365')).data;
  assert.equal(after.monthly, true);
  assert.equal(after.labels.length, 12);
  assert.equal(after.totals.feeAll - before.totals.feeAll, 71000);
  assert.ok(after.status.completed >= 2 || after.status.finished >= 0);
  assert.equal((await cust.get('/api/admin/stats/charts')).status, 403, 'khách không xem được');
});

test('quy trình đấu giá: trang công khai, popup nhắc mỗi N giờ (admin chỉnh), đánh dấu đã xem', async () => {
  const pub = (await client().get('/api/process')).data;
  assert.match(pub.html, /Quy trình đấu giá/);
  // Tiền cọc trong nội dung luôn theo cài đặt admin (kể cả bản lưu từ mặc định cũ ghi cứng 200.000 ₫)
  assert.match(pub.html, /200\.000 ₫ tiền cọc/);
  assert.doesNotMatch(pub.html, /\{\{/);
  assert.equal((await admin.put('/api/admin/settings', { bidDepositVnd: 100000 })).status, 200);
  assert.match((await client().get('/api/process')).data.html, /100\.000 ₫ tiền cọc/);
  await query("INSERT INTO settings (skey, value) VALUES ('process_html', '<h2>Quy trình riêng</h2><p>Mỗi đơn giữ <b>200.000 ₫ tiền cọc</b> nhé.</p>') ON DUPLICATE KEY UPDATE value = VALUES(value)");
  await admin.put('/api/admin/process', { popupEnabled: true }); // làm mới bộ nhớ đệm cài đặt
  assert.match((await client().get('/api/process')).data.html, /100\.000 ₫ tiền cọc/);
  await query("UPDATE settings SET value = '' WHERE skey = 'process_html'");
  assert.equal((await admin.put('/api/admin/settings', { bidDepositVnd: 200000 })).status, 200);
  assert.equal(pub.popupEnabled, true);
  assert.equal(pub.hours, 12);
  let cfg = (await cust.get('/api/config')).data;
  assert.deepEqual(cfg.process, { popupEnabled: true, hours: 12 });
  const seen = await cust.post('/api/process/seen');
  assert.equal(seen.status, 200);
  assert.ok((await cust.get('/api/config')).data.user.processSeenAt, 'đã ghi lúc xem');
  assert.equal((await client().post('/api/process/seen')).status, 401);
  // Admin đổi nội dung, số giờ; HTML nguy hiểm bị loại bỏ; hiện lại cho mọi người
  assert.equal((await admin.put('/api/admin/process', { hours: 0 })).status, 400);
  const r = await admin.put('/api/admin/process', { html: '<h2>Các bước</h2><p>Bước 1: nạp tiền cọc rồi đặt giá</p><script>alert(1)</script>', hours: 24, resetSeen: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.hours, 24);
  const after = (await client().get('/api/process')).data;
  assert.match(after.html, /Bước 1/);
  assert.doesNotMatch(after.html, /script/);
  assert.equal((await cust.get('/api/config')).data.user.processSeenAt, null, 'được hiện lại');
  assert.equal((await cust.put('/api/admin/process', { hours: 5 })).status, 403);
  await admin.put('/api/admin/process', { html: r.data.defaultHtml, hours: 12 });
  cfg = (await client().get('/process'));
  assert.equal(cfg.status, 200);
});

test('lưu dữ liệu đơn 30 ngày: đơn kết thúc quá hạn bị xóa, đơn đang xử lý giữ lại, thống kê không hụt', async () => {
  const ins = async (status, extra, deposit = 'refunded') => (await query(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, rate_vnd, fee_percent, fee_fixed_vnd, deposit_vnd, deposit_status, status, end_time, finished_at, created_at, updated_at)
     VALUES (?, ?, 'テスト', 10000, ?, 170, 3, 20000, 200000, ?, ?, ?, ?, UTC_TIMESTAMP() - INTERVAL 60 DAY, ?)`,
    [custId, `r${Math.random().toString(36).slice(2, 9)}`, extra.final ?? null, deposit, status, extra.end, extra.finished ?? null, extra.updated])).insertId;
  const old = 'UTC_TIMESTAMP() - INTERVAL 40 DAY';
  const [[{ d40 }]] = [await query(`SELECT ${old} AS d40`)];
  const [[{ d10 }]] = [await query('SELECT UTC_TIMESTAMP() - INTERVAL 10 DAY AS d10')];
  const lostOld = await ins('lost', { end: d40, updated: d40 });
  const lostNew = await ins('lost', { end: d10, updated: d10 });
  const finishedOld = await ins('completed', { end: d40, updated: d40, final: 10000, finished: d40 }, 'captured');
  const paidNotFinished = await ins('completed', { end: d40, updated: d40, final: 10000 }, 'captured');
  const wonUnpaid = await ins('won', { end: d40, updated: d40, final: 10000 }, 'held');
  await query("INSERT INTO order_events (bid_id, kind, title, created_at) VALUES (?, 'paid', 'Đã thanh toán', ?)", [finishedOld, d40]);
  await query("INSERT INTO notifications (user_id, bid_id, type, title, message, created_at) VALUES (?, ?, 'order', 't', 'm', UTC_TIMESTAMP())", [custId, lostOld]);
  const tx = (await query("INSERT INTO wallet_transactions (user_id, bid_id, type, amount_vnd, balance_after, created_at) VALUES (?, ?, 'deposit_refund', 200000, 0, UTC_TIMESTAMP())", [custId, lostOld])).insertId;

  const before = (await admin.get('/api/admin/stats/charts?range=365')).data.totals;
  const info = (await admin.get('/api/admin/retention')).data;
  assert.equal(info.days, 30, 'mặc định 30 ngày');
  assert.ok(info.due >= 2);
  assert.equal((await cust.post('/api/admin/retention/run', {})).status, 403);
  const run = await admin.post('/api/admin/retention/run', {});
  assert.equal(run.status, 200);
  assert.ok(run.data.deleted >= 2);
  const left = (await query('SELECT id FROM bid_requests')).map((r) => r.id);
  assert.ok(!left.includes(lostOld) && !left.includes(finishedOld), 'đơn quá hạn đã xóa');
  for (const id of [lostNew, paidNotFinished, wonUnpaid]) assert.ok(left.includes(id), `giữ đơn ${id}`);
  assert.equal((await query('SELECT COUNT(*) AS n FROM order_events WHERE bid_id = ?', [finishedOld]))[0].n, 0);
  assert.equal((await query('SELECT COUNT(*) AS n FROM notifications WHERE bid_id = ?', [lostOld]))[0].n, 0);
  const keptTx = await query('SELECT bid_id FROM wallet_transactions WHERE id = ?', [tx]);
  assert.equal(keptTx.length, 1, 'lịch sử ví vẫn còn');
  assert.equal(keptTx[0].bid_id, null);
  const afterT = (await admin.get('/api/admin/stats/charts?range=365')).data.totals;
  assert.equal(afterT.feeAll, before.feeAll, 'tổng phí đặt hộ không đổi sau khi xóa');
  assert.equal(afterT.goodsAll, before.goodsAll);
  // 0 = giữ mãi
  assert.equal((await admin.put('/api/admin/settings', { orderRetentionDays: -1 })).status, 400);
  assert.equal((await admin.put('/api/admin/settings', { orderRetentionDays: 0 })).status, 200);
  assert.equal((await admin.post('/api/admin/retention/run', {})).data.deleted, 0);
  assert.equal((await cust.get('/api/config')).data.orderRetentionDays, 0);
  await admin.put('/api/admin/settings', { orderRetentionDays: 30 });
});
