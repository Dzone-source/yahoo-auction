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
  custId = (await cust.post('/api/auth/register', { name: 'Khách', email: 'k@example.com', password: 'secret123', acceptTerms: true })).data.user.id;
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
  assert.match(r.data.delivery.address, /^Kho Hà Nội \(địa chỉ hiện sau khi thanh toán phí vận chuyển\)$/);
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
    await admin.put(`/api/admin/bids/${b.id}/intl-fee`, { weightKg: 1.2 });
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

test('bảng giá vận chuyển Nhật–Việt: công khai, admin sửa mức giá; tắt "trả trước" thì hiện mã đơn ngay', async () => {
  const { suggestFee } = await import('../src/intlship.js');
  const tiers = [{ minKg: 1, maxKg: 9, priceVnd: 175000 }, { minKg: 10, maxKg: 15, priceVnd: 170000 }, { minKg: 16, maxKg: null, priceVnd: 165000 }];
  assert.equal(suggestFee(0.4, tiers).feeVnd, 175000, 'dưới 1kg tính 1kg');
  assert.equal(suggestFee(12, tiers).feeVnd, 2040000);
  assert.equal(suggestFee(20, tiers).feeVnd, 3300000);
  const pub = (await client().get('/api/shipping-rates')).data;
  assert.match(pub.html, /175\.000 ₫\/kg/);
  assert.equal(pub.prepayRequired, true);
  assert.equal((await admin.put('/api/admin/shipping-rates', { tiers: [{ minKg: 1, maxKg: null, priceVnd: -5 }] })).status, 400);
  assert.equal((await admin.put('/api/admin/shipping-rates', { tiers: [...tiers.slice(0, 2), { minKg: 16, maxKg: null, priceVnd: 160000 }] })).status, 200);
  assert.equal((await client().get('/api/shipping-rates')).data.tiers[2].priceVnd, 160000);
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

test('giá theo kg riêng theo loại hàng: đồ điện tử 210.000 ₫/kg (mặc định), admin sửa được', async () => {
  const pub = (await client().get('/api/shipping-rates')).data;
  const elec = pub.special.find((x) => x.name === 'Đồ điện tử (chung)');
  assert.equal(elec.priceVnd, 210000);
  assert.ok(elec.keywords.includes('家電') && elec.keywords.includes('パソコン'));
  assert.equal(pub.special.at(-1).name, 'Đồ điện tử (chung)', 'loại cụ thể ưu tiên trước đồ điện tử chung');
  assert.match(pub.html, /Đồ điện tử \(chung\).*?210\.000 ₫ \/ kg/s);
  assert.equal((await admin.put('/api/admin/shipping-rates', { special: [{ name: 'X', priceVnd: 0 }] })).status, 400);
  const r = await admin.put('/api/admin/shipping-rates', { special: [{ name: 'Đồ điện tử (chung)', priceVnd: 215000, keywords: '家電, パソコン、カメラ' }, { name: '', priceVnd: 1 }] });
  assert.deepEqual(r.data.special, [{ name: 'Đồ điện tử (chung)', priceVnd: 215000, perItemVnd: 0, keywords: ['家電', 'パソコン', 'カメラ'] }]);
  // Loại tính theo cân thường + phụ thu mỗi chiếc (giá/kg để trống).
  const ipad = pub.special.find((x) => x.name === 'iPad');
  assert.equal(ipad.priceVnd, null);
  assert.equal(ipad.perItemVnd, 450000);
  const r2 = await admin.put('/api/admin/shipping-rates', { special: [{ name: 'iPad', priceVnd: '', perItemVnd: 480000, keywords: ['iPad'] }] });
  assert.equal(r2.status, 200);
  assert.deepEqual(r2.data.special, [{ name: 'iPad', priceVnd: null, perItemVnd: 480000, keywords: ['iPad'] }]);
  assert.equal((await admin.put('/api/admin/shipping-rates', { special: [{ name: 'Y', priceVnd: 1000, perItemVnd: -5 }] })).status, 400);
  await admin.put('/api/admin/shipping-rates', { special: pub.special });
});
