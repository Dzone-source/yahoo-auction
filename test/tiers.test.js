// Hạng thành viên (BRONZE → TITANIUM) và phí đặt hộ theo hạng.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';
import { tierConfig, tierFor } from '../src/tiers.js';

const dbTest = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

nodeTest('tierConfig: chưa cấu hình thì suy ra từ phí chung; tierFor theo mốc chi tiêu', () => {
  const cfg = tierConfig({ memberTiersRaw: '', bidFeePercent: 5, bidFeeFixedVnd: 30000 });
  assert.deepEqual(cfg.map((t) => t.label), ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'TITANIUM']);
  assert.equal(cfg[0].feePercent, 5);
  assert.equal(cfg[0].feeFixedVnd, 30000);
  assert.ok(cfg[4].feePercent < cfg[0].feePercent);

  const t0 = tierFor({}, 0, cfg);
  assert.equal(t0.key, 'bronze');
  assert.deepEqual(t0.next, { key: 'silver', label: 'SILVER', minSpendVnd: 20_000_000, remainingVnd: 20_000_000 });
  assert.equal(tierFor({}, 20_000_000, cfg).key, 'silver');
  assert.equal(tierFor({}, 999_000_000, cfg).key, 'titanium');
  assert.equal(tierFor({}, 999_000_000, cfg).next, null);
  const manual = tierFor({ tier_override: 'gold' }, 0, cfg);
  assert.equal(manual.key, 'gold');
  assert.equal(manual.manual, true);
  assert.equal(manual.next, null);
  assert.equal(tierFor({ tier_override: 'xxx' }, 0, cfg).key, 'bronze');
});

// ---- Tích hợp với DB ----
let endIso = new Date(Date.now() + 3 * 86400e3).toISOString();
const itemHtml = () => fs.readFileSync(path.join(dir, 'item.html'), 'utf8')
  .replace(/"endTime":"[^"]+"/, `"endTime":"${endIso}"`)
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
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      cookie = pair.endsWith('=') ? '' : pair;
    }
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b) };
}

const TIERS = [
  { key: 'bronze', minSpendVnd: 0, feePercent: 8, feeFixedVnd: 50000 },
  { key: 'silver', minSpendVnd: 10_000_000, feePercent: 6, feeFixedVnd: 40000 },
  { key: 'gold', minSpendVnd: 30_000_000, feePercent: 5, feeFixedVnd: 30000 },
  { key: 'platinum', minSpendVnd: 60_000_000, feePercent: 4, feeFixedVnd: 20000 },
  { key: 'titanium', minSpendVnd: 100_000_000, feePercent: 3, feeFixedVnd: 0 },
];
let admin;
let cust;
let custId;

dbTest('admin cấu hình phí theo hạng (kiểm tra hợp lệ)', async () => {
  admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  const bad = TIERS.map((t) => (t.key === 'gold' ? { ...t, minSpendVnd: 5_000_000 } : t));
  assert.equal((await admin.put('/api/admin/settings', { memberTiers: bad })).status, 400, 'mốc phải tăng dần');
  assert.equal((await admin.put('/api/admin/settings', { memberTiers: TIERS.slice(0, 4) })).status, 400, 'đủ 5 hạng');
  assert.equal((await admin.put('/api/admin/settings', { memberTiers: TIERS.map((t) => ({ ...t, feePercent: 120 })) })).status, 400);
  const r = await admin.put('/api/admin/settings', { jpyToVnd: 170, memberTiers: TIERS });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.settings.memberTiers.map((t) => [t.label, t.feePercent]), [['BRONZE', 8], ['SILVER', 6], ['GOLD', 5], ['PLATINUM', 4], ['TITANIUM', 3]]);
  // Khách thường không sửa được
  assert.equal((await client().put('/api/admin/settings', { memberTiers: TIERS })).status, 401);
});

dbTest('khách mới là BRONZE; lên SILVER khi đơn hoàn tất đạt mốc; phí đơn mới theo hạng', async () => {
  cust = client();
  custId = (await cust.post('/api/auth/register', { name: 'K', email: 'k@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true })).data.user.id;
  let cfg = (await cust.get('/api/config')).data;
  assert.equal(cfg.user.tier.key, 'bronze');
  assert.equal(cfg.bidFeePercent, 8);
  assert.equal(cfg.tiers.length, 5);
  assert.equal(cfg.user.tier.next.key, 'silver');

  // Đơn đã hoàn tất: 40.000 ¥ × 170 = 6.800.000 ₫ (chưa đủ), thêm 20.000 ¥ = 3.400.000 -> 10.200.000 ₫
  const ins = (jpy, status) => query(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, final_price_jpy, rate_vnd, deposit_vnd, status, created_at, updated_at)
     VALUES (?, 'x1', 't', ?, ?, 170, 200000, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [custId, jpy, jpy, status]);
  await ins(40000, 'completed');
  await ins(900000, 'forfeited'); // không tính
  assert.equal((await cust.get('/api/auth/me')).data.user.tier.key, 'bronze');
  await ins(20000, 'completed');
  const me = (await cust.get('/api/auth/me')).data.user;
  assert.equal(me.tier.key, 'silver');
  assert.equal(me.tier.spentVnd, 10_200_000);
  assert.equal(me.tier.next.remainingVnd, 19_800_000);

  await admin.post(`/api/admin/users/${custId}/wallet`, { amountVnd: 500000 });
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 20000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // 3.400.000 × 6% = 204.000 + 40.000
  assert.equal(r.data.bid.estimate.feeVnd, 244000);
  assert.equal((await cust.get('/api/bids/wallet')).data.settings.tier.label, 'SILVER');
});

dbTest('admin gán hạng tay, danh sách người dùng hiện hạng', async () => {
  let list = await admin.get('/api/admin/users');
  let u = list.data.users.find((x) => x.id === custId);
  assert.equal(u.tier.key, 'silver');
  assert.equal(u.tierOverride, null);
  assert.equal((await admin.patch(`/api/admin/users/${custId}`, { tierOverride: 'diamond' })).status, 400);
  assert.equal((await admin.patch(`/api/admin/users/${custId}`, { tierOverride: 'titanium' })).status, 200);
  list = await admin.get('/api/admin/users');
  u = list.data.users.find((x) => x.id === custId);
  assert.equal(u.tier.key, 'titanium');
  assert.equal(u.tier.manual, true);
  assert.equal((await cust.get('/api/config')).data.bidFeePercent, 3);
  // Về tự động
  await admin.patch(`/api/admin/users/${custId}`, { tierOverride: null });
  assert.equal((await cust.get('/api/auth/me')).data.user.tier.key, 'silver');
});

dbTest('điều khoản: admin tăng phiên bản -> khách phải đồng ý lại mới đặt giá được', async () => {
  const noTerms = await client().post('/api/auth/register', { name: 'X', email: 'x@example.com', password: 'secret123', phone: '0912345678' });
  assert.equal(noTerms.status, 400);
  assert.equal(noTerms.data.code, 'terms_required');
  const t = (await admin.get('/api/admin/terms')).data;
  assert.equal(t.version, 1);
  assert.equal((await admin.put('/api/admin/terms', { html: '<p>ngắn</p>' })).status, 400);
  const r = await admin.put('/api/admin/terms', { html: `${t.html}<script>alert(1)</script><p>Mục mới về {{deposit}}</p>`, requireReaccept: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.version, 2);
  const pub = (await client().get('/api/terms')).data;
  assert.ok(!pub.html.includes('<script'), 'đã lọc script');
  assert.match(pub.html, /Mục mới về 200\.000 ₫/);
  // Khách đồng ý v1 -> bị chặn đặt giá
  const b = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 30000 });
  assert.equal(b.status, 428);
  assert.equal(b.data.code, 'terms');
  assert.equal((await cust.post('/api/terms/accept')).data.version, 2);
  assert.equal((await cust.get('/api/auth/me')).data.user.termsVersion, 2);
  assert.notEqual((await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy: 30000 })).status, 428);
});
