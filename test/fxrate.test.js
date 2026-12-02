// Tỷ giá theo DCOM Money Express: đọc trang, cộng thêm, cập nhật tay / tự động, chống số bất thường.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const dbTest = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
const page = fs.readFileSync(new URL('./fixtures/dcom-fx-rate.html', import.meta.url), 'utf8');
const smilesPage = fs.readFileSync(new URL('./fixtures/smiles-jpy-vnd.html', import.meta.url), 'utf8');
let dcomHtml = page;
let dcomStatus = 200;
let smilesStatus = 200;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
  if (url === 'https://dcom.test/vi/fx-rate') return new Response(dcomHtml, { status: dcomStatus });
  if (url === 'https://smiles.test/jpy-vnd/') return new Response(smilesPage, { status: smilesStatus });
  throw new Error(`unexpected fetch ${url}`);
};
process.env.DCOM_RATE_URL = 'https://dcom.test/vi/fx-rate';
process.env.SMILES_RATE_URL = 'https://smiles.test/jpy-vnd/';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
const fx = await import('../src/fxrate.js');

nodeTest('đọc tỷ giá JPY -> VND và giờ cập nhật (giờ Nhật) từ trang DCOM', () => {
  const r = fx.parseDcomRate(page);
  assert.equal(r.rate, 162);
  assert.equal(r.updatedAt, '2026-12-02T03:50:00.000Z', '12:50 giờ Nhật');
  assert.throws(() => fx.parseDcomRate('<html>bảo trì</html>'), /Không thấy dòng VND/);
  assert.throws(() => fx.parseDcomRate('<td>Viet Nam Dong (VND)</td><td>VND 0.5</td>'), /không hợp lệ/);
});

nodeTest('đọc tỷ giá dự phòng từ SmilesWallet (giờ Nhật)', () => {
  const r = fx.parseSmilesRate(smilesPage);
  assert.equal(r.rate, 161.7);
  assert.equal(r.updatedAt, '2026-12-02T08:30:00.000Z', '17:30 giờ Nhật');
  assert.throws(() => fx.parseSmilesRate('<html></html>'), /Không thấy tỷ giá VND/);
});

nodeTest('đến hạn tự cập nhật theo chu kỳ', () => {
  const now = Date.parse('2026-12-02T05:00:00Z');
  assert.equal(fx.rateAutoDue({ enabled: false, minutes: 30, last: null }, now), false);
  assert.equal(fx.rateAutoDue({ enabled: true, minutes: 30, last: null }, now), true);
  assert.equal(fx.rateAutoDue({ enabled: true, minutes: 30, last: { checkedAt: '2026-12-02T04:40:00Z' } }, now), false);
  assert.equal(fx.rateAutoDue({ enabled: true, minutes: 30, last: { checkedAt: '2026-12-02T04:30:00Z' } }, now), true);
});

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
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b) };
}

dbTest('admin: cập nhật ngay = DCOM + 10; tự động bỏ qua số lệch bất thường; lỗi DCOM giữ nguyên tỷ giá', async () => {
  const admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  let c = (await admin.get('/api/admin/rate-auto')).data;
  assert.equal(c.enabled, false, 'mặc định tắt tự cập nhật');
  assert.equal(c.markupVnd, 10);
  assert.equal(c.minutes, 30);
  assert.equal((await admin.put('/api/admin/rate-auto', { minutes: 1 })).status, 400);

  // Cập nhật thủ công: 162 + 10 = 172
  let r = await admin.post('/api/admin/rate-auto/run', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.result.dcomRate, 162);
  assert.equal(r.data.result.rate, 172);
  assert.equal(r.data.result.applied, true);
  assert.equal((await client().get('/api/config')).data.jpyToVnd, 172, 'khách thấy tỷ giá mới');
  const hist = (await admin.get('/api/admin/settings')).data.rateHistory;
  assert.equal(hist[0].rate, 172);
  assert.equal(hist[0].source, 'dcom');
  // Chạy lại khi DCOM không đổi -> không ghi lịch sử mới
  r = await admin.post('/api/admin/rate-auto/run', {});
  assert.equal(r.data.result.applied, false);
  assert.equal((await admin.get('/api/admin/settings')).data.rateHistory.length, hist.length);

  // Đổi số cộng thêm, bật tự động; DCOM lên 163 -> tự áp dụng 168 (163 + 5)
  c = (await admin.put('/api/admin/rate-auto', { markupVnd: 5, minutes: 15, enabled: true })).data;
  assert.equal(c.enabled, true);
  dcomHtml = page.replace('VND 162.0000', 'VND 163.0000');
  let res = await fx.updateRateFromDcom({ auto: true });
  assert.equal(res.rate, 168);
  assert.equal(res.applied, true);
  assert.equal((await admin.get('/api/admin/settings')).data.rateHistory[0].source, 'dcom-auto');

  // DCOM trả số lệch > 10% -> tự động KHÔNG áp dụng, báo admin; bấm tay thì áp dụng
  dcomHtml = page.replace('VND 162.0000', 'VND 250.0000');
  res = await fx.updateRateFromDcom({ auto: true });
  assert.equal(res.applied, false);
  assert.match(res.skipped, /lệch/);
  assert.equal((await client().get('/api/config')).data.jpyToVnd, 168);
  assert.ok((await admin.get('/api/notifications')).data.notifications.some((n) => n.type === 'admin_rate' && /bất thường/.test(n.title)));

  // DCOM lỗi -> tự lấy từ SmilesWallet: 161.7 + 5 = 166.7, báo admin đang dùng nguồn dự phòng
  dcomStatus = 503;
  res = await fx.updateRateFromDcom({ auto: true });
  assert.equal(res.source, 'smiles');
  assert.equal(res.dcomRate, 161.7);
  assert.equal(res.rate, 166.7);
  assert.equal(res.applied, true);
  assert.match(res.dcomError, /503/);
  assert.equal((await client().get('/api/config')).data.jpyToVnd, 166.7);
  assert.equal((await admin.get('/api/admin/settings')).data.rateHistory[0].source, 'smiles-auto');
  assert.ok((await admin.get('/api/notifications')).data.notifications.some((n) => n.type === 'admin_rate' && /SmilesWallet/.test(n.title)));

  // Cả hai nguồn lỗi -> giữ nguyên tỷ giá, ghi lỗi, báo admin
  smilesStatus = 500;
  await assert.rejects(fx.updateRateFromDcom({ auto: true }), /Không lấy được tỷ giá/);
  c = (await admin.get('/api/admin/rate-auto')).data;
  assert.equal(c.last.ok, false);
  assert.match(c.last.error, /DCOM: .*503.*SmilesWallet: .*500/);
  assert.equal((await client().get('/api/config')).data.jpyToVnd, 166.7);
  dcomStatus = 200;
  smilesStatus = 200;
  dcomHtml = page;
  // DCOM hoạt động lại -> quay về DCOM
  res = await fx.updateRateFromDcom({ auto: true });
  assert.equal(res.source, 'dcom');

  // Khách thường không vào được
  const cust = client();
  await cust.post('/api/auth/register', { name: 'Khách', email: 'fx@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  assert.equal((await cust.post('/api/admin/rate-auto/run', {})).status, 403);
  await admin.put('/api/admin/rate-auto', { enabled: false, markupVnd: 10, minutes: 30 });
});
