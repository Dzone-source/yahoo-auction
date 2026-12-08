import { test as nodeTest, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc16, vietQrPayload, cleanContent } from '../src/vietqr.js';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

// Dữ liệu mẫu chỉ có một phiên Yahoo: đổi mã phiên các đơn đã thắng để test sau đặt giá lại được.
beforeEach(async () => {
  if (!TEST_DB) return;
  const { query } = await import('../src/db.js');
  await query("UPDATE bid_requests SET auction_id = CONCAT('done', id) WHERE status IN ('won','completed')").catch(() => {});
});

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);

// ---- VietQR (không cần database) ----
nodeTest('CRC16-CCITT-FALSE đúng giá trị kiểm tra chuẩn', () => {
  assert.equal(crc16('123456789'), '29B1');
});

nodeTest('VietQR: đúng cấu trúc EMVCo cho Vietcombank, có số tiền và nội dung', () => {
  const p = vietQrPayload({ bin: '970436', account: '1026126306', amount: 500000, content: '15' });
  assert.ok(p.startsWith('000201010212'), 'phiên bản 01, mã động 12');
  assert.ok(p.includes('0010A000000727'), 'GUID NAPAS');
  assert.ok(p.includes('00069704360110' + '1026126306'), 'BIN + số tài khoản');
  assert.ok(p.includes('0208QRIBFTTA'), 'chuyển khoản tới tài khoản');
  assert.ok(p.includes('5303704'), 'VND');
  assert.ok(p.includes('5406500000'), 'số tiền');
  assert.ok(p.includes('5802VN'));
  assert.ok(p.includes('62060802' + '15'), 'nội dung = mã khách');
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)), 'CRC khớp');
  // Không số tiền -> mã tĩnh 11, không có trường 54
  const s = vietQrPayload({ bin: '970436', account: '1026126306' });
  assert.ok(s.startsWith('000201010211'));
  assert.ok(!s.includes('5406'));
});

nodeTest('nội dung chuyển khoản bỏ dấu và ký tự đặc biệt', () => {
  assert.equal(cleanContent('Nạp tiền #12 – Đức'), 'Nap tien 12 Duc');
});

// ---- API (cần MariaDB) ----
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const itemHtml = () => fs.readFileSync(path.join(dir, 'item.html'), 'utf8')
  .replace(/"endTime":"[^"]+"/, `"endTime":"${new Date(Date.now() + 3 * 86400e3).toISOString()}"`)
  .replace(/"status":"[a-z]+"/, '"status":"open"')
  .replace(/"taxinPrice":\d+/, '"taxinPrice":0'); // test này dùng hàng không thuế (thuế có test riêng ở bids.test.js)
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (url.startsWith('https://auctions.yahoo.co.jp/jp/auction/u1253589055')) return new Response(itemHtml(), { status: 200 });
  if (url.startsWith('https://translate.googleapis.com/')) return Response.json([[['VI', 'x']]]);
  throw new Error(`unexpected fetch ${url}`);
};
process.env.TRANSLATE_PROVIDERS = 'google';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
process.env.AUTO_BID_WORKER = '0';

let server;
let base;
before(async () => {
  if (!TEST_DB) return;
  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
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
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b) };
}

let admin;
let cust;
let custId;

test('chuẩn bị', async () => {
  admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  await admin.put('/api/admin/settings', { paymentFeeJpy: 0 }); // hóa đơn trong file này không gồm phí thanh toán
  cust = client();
  const r = await cust.post('/api/auth/register', { name: 'Khách', email: 'k@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  custId = r.data.user.id;
});

test('khách xem thông tin nạp tiền và mã QR: nội dung là mã khách hàng', async () => {
  let r = await cust.get('/api/topups');
  assert.equal(r.data.bank.account, '1026126306');
  assert.equal(r.data.bank.accountName, 'VU VIET DUNG');
  assert.equal(r.data.transferContent, String(custId));
  r = await cust.get('/api/topups/qr?amount=500000');
  assert.equal(r.status, 200);
  assert.match(r.data.svg, /^<svg/);
  assert.equal(r.data.imageUrl, `https://img.vietqr.io/image/970436-1026126306-compact2.png?amount=500000&addInfo=${custId}&accountName=VU+VIET+DUNG`);
  const idStr = String(custId);
  assert.ok(r.data.payload.includes(`08${String(idStr.length).padStart(2, '0')}${idStr}`), 'nội dung QR = mã khách');
  assert.ok(r.data.payload.includes('5406500000'));
  assert.equal((await cust.get('/api/topups/qr?amount=5')).status, 400);
  assert.equal((await client().get('/api/topups')).status, 401);
});

test('khách gửi yêu cầu nạp, admin duyệt -> cộng tiền; từ chối -> không cộng', async () => {
  let r = await cust.post('/api/topups', { amountVnd: 500000, note: 'CK VCB' });
  assert.equal(r.status, 201);
  const id1 = r.data.request.id;
  r = await cust.post('/api/topups', { amountVnd: 300000 });
  const id2 = r.data.request.id;

  r = await admin.get('/api/admin/topups?status=pending');
  assert.equal(r.data.requests.length, 2);
  assert.equal(r.data.requests[0].user.email, 'k@example.com');
  assert.equal(r.data.counts.pending, 2);

  r = await admin.post(`/api/admin/topups/${id1}/approve`, { amountVnd: 450000, adminNote: 'Thực nhận 450k' });
  assert.equal(r.data.request.status, 'approved');
  assert.equal(r.data.request.creditedVnd, 450000);
  assert.equal((await admin.post(`/api/admin/topups/${id1}/approve`)).status, 409); // không duyệt 2 lần
  assert.equal((await admin.post(`/api/admin/topups/${id2}/reject`, { adminNote: 'Không thấy tiền' })).status, 200);

  const w = await cust.get('/api/bids/wallet');
  assert.equal(w.data.balanceVnd, 450000);
  assert.equal(w.data.transactions[0].type, 'topup');
  const mine = await cust.get('/api/topups');
  assert.deepEqual(mine.data.requests.map((t) => t.status), ['rejected', 'approved']);

  r = await cust.post('/api/topups', { amountVnd: 100000 });
  assert.equal((await cust.post(`/api/topups/${r.data.request.id}/cancel`)).status, 200);
  assert.equal((await cust.post(`/api/topups/${r.data.request.id}/cancel`)).status, 400);
  assert.equal((await cust.get('/api/admin/topups')).status, 403);
});

test('hóa đơn: thắng có phụ phí, khách thanh toán bằng số dư (trừ cọc)', async () => {
  await admin.put('/api/admin/settings', { jpyToVnd: 170, bidFeePercent: 5, bidFeeFixedVnd: 30000 });
  let r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  const id = r.data.bid.id; // số dư 450k -> 250k
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  r = await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 2000, extraFeeVnd: 50000 });
  // 2.000 × 170 = 340.000; phí 5% = 17.000 + 30.000 = 47.000; phụ phí 50.000 -> 437.000; trừ cọc 200.000 -> 237.000
  assert.deepEqual(
    { total: r.data.bid.invoice.totalVnd, due: r.data.bid.invoice.dueVnd, dep: r.data.bid.invoice.depositAppliedVnd },
    { total: 437000, due: 237000, dep: 200000 },
  );
  const inv = await admin.get('/api/admin/invoices');
  assert.equal(inv.data.invoices[0].id, id);
  assert.equal(inv.data.totals.dueVnd, 237000);

  r = await cust.post(`/api/bids/${id}/pay`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.balanceVnd, 250000 - 237000);
  assert.equal(r.data.bid.status, 'completed');
  assert.equal(r.data.bid.depositStatus, 'captured');
  assert.equal((await cust.post(`/api/bids/${id}/pay`)).status, 400); // không trả 2 lần
  const w = await cust.get('/api/bids/wallet');
  assert.equal(w.data.transactions[0].type, 'payment');
  assert.equal(w.data.transactions[0].amountVnd, -237000);
  const paid = await admin.get('/api/admin/invoices?status=paid');
  assert.equal(paid.data.invoices[0].invoice.paid, true);
});

test('admin thu từ ví: báo thiếu số dư; nạp thêm rồi thu được', async () => {
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 400000 }); // 13k + 400k = 413k
  let r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 }); // -> 213k
  const id = r.data.bid.id;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 5000 }); // 850k + 72.5k = 922.5k - 200k = 722.5k
  r = await admin.post(`/api/admin/bids/${id}/charge-wallet`);
  assert.equal(r.status, 402);
  assert.match(r.data.error, /chưa đủ/);
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 600000 });
  r = await admin.post(`/api/admin/bids/${id}/charge-wallet`);
  assert.equal(r.status, 200);
  assert.equal(r.data.invoice.dueVnd, 722500);
  assert.equal((await cust.get('/api/bids/wallet')).data.balanceVnd, 213000 + 600000 - 722500);
});

test('hóa đơn nhỏ hơn tiền cọc: không thu thêm, hoàn phần cọc dư về ví', async () => {
  const before = (await cust.get('/api/bids/wallet')).data.balanceVnd;
  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 200000 });
  let r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  const id = r.data.bid.id;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'placed' });
  // 800 × 170 = 136.000 + 5% 6.800 + 30.000 = 172.800 < cọc 200.000
  r = await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 800 });
  assert.equal(r.data.bid.invoice.totalVnd, 172800);
  assert.equal(r.data.bid.invoice.depositAppliedVnd, 172800);
  assert.equal(r.data.bid.invoice.dueVnd, 0);
  assert.equal(r.data.bid.invoice.depositRefundVnd, 27200);
  r = await cust.post(`/api/bids/${id}/pay`);
  assert.equal(r.status, 200);
  assert.equal(r.data.balanceVnd, before + 200000 - 200000 + 27200);
});

test('admin đổi thông tin ngân hàng và tiền tố nội dung', async () => {
  assert.equal((await admin.put('/api/admin/settings', { bankAccount: 'abc' })).status, 400);
  const r = await admin.put('/api/admin/settings', { topupContentPrefix: 'DGN', bankAccountName: 'VU VIET DUNG' });
  assert.equal(r.status, 200);
  assert.equal((await cust.get('/api/topups')).data.transferContent, `DGN${custId}`);
  await admin.put('/api/admin/settings', { topupContentPrefix: '' });
});

test('thông báo: khách gửi yêu cầu nạp -> admin được báo; duyệt/từ chối -> khách được báo', async () => {
  await admin.post('/api/notifications/read-all');
  await cust.post('/api/notifications/read-all');
  const r = await cust.post('/api/topups', { amountVnd: 250000 });
  assert.equal(r.status, 201);
  const reqId = r.data.request.id;
  let notes = (await admin.get('/api/notifications?unread=1')).data.notifications;
  const n = notes.find((x) => x.type === 'admin_topup');
  assert.ok(n, 'admin nhận thông báo');
  assert.match(n.title, new RegExp(`#${reqId}.*250\\.000 ₫`));
  assert.equal(n.link, '/admin#finance');
  assert.equal((await cust.get('/api/notifications?unread=1')).data.unread, 0, 'khách không nhận thông báo của admin');

  await admin.post(`/api/admin/topups/${reqId}/approve`, { amountVnd: 250000 });
  notes = (await cust.get('/api/notifications?unread=1')).data.notifications;
  const ok = notes.find((x) => x.type === 'topup');
  assert.match(ok.title, /Đã nạp 250\.000 ₫ vào ví/);
  assert.match(ok.message, /Số dư hiện tại: [\d.]+ ₫/);

  const r2 = await cust.post('/api/topups', { amountVnd: 120000 });
  await admin.post(`/api/admin/topups/${r2.data.request.id}/reject`, { adminNote: 'Không thấy giao dịch' });
  notes = (await cust.get('/api/notifications?unread=1')).data.notifications;
  assert.ok(notes.some((x) => x.type === 'topup' && /chưa được duyệt/.test(x.title) && /Không thấy giao dịch/.test(x.message)));
});
