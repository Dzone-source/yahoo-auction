// Test tự động đặt giá với một trang "Yahoo giả lập" chạy cục bộ và trình duyệt Chromium thật.
// Cần: TEST_DATABASE_URL (MariaDB) và Chromium (CHROMIUM_PATH hoặc trình duyệt của Playwright).
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_DB, resetDb, closeDb } from './db-helper.js';

const CHROMIUM = process.env.CHROMIUM_PATH
  || ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
const skip = !TEST_DB ? 'cần TEST_DATABASE_URL' : !CHROMIUM ? 'cần Chromium (đặt CHROMIUM_PATH)' : false;
const test = (name, fn) => nodeTest(name, { skip, timeout: 120000 }, fn);

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const itemHtml = () => fs.readFileSync(path.join(dir, 'item.html'), 'utf8')
  .replace(/"endTime":"[^"]+"/, `"endTime":"${new Date(Date.now() + 3 * 86400e3).toISOString()}"`)
  .replace(/"status":"[a-z]+"/, '"status":"open"');

// ---- Trang Yahoo giả lập ----
const finalClicks = [];
const mockYahoo = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));
  if (url.pathname === '/login') return res.end('<html><body>ログイン</body></html>');
  if (!cookies.Y) {
    res.writeHead(302, { location: '/login?done=1' });
    return res.end();
  }
  if (url.pathname === '/user/jp/show/mystatus') {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    return res.end('<html><head><title>My オク</title></head><body>入札中</body></html>');
  }
  if (url.pathname === '/record') {
    finalClicks.push({ mode: cookies.mode, amount: url.searchParams.get('amt') });
    return res.end('ok');
  }
  if (url.pathname.startsWith('/jp/auction/')) {
    const mode = cookies.mode || 'ok';
    res.setHeader('content-type', 'text/html; charset=utf-8');
    return res.end(`<!doctype html><html><body>
      <h1>テスト商品</h1>
      <button id="main" type="button">入札する</button>
      <div id="dlg" role="dialog" hidden>
        <div id="s1"><label>入札金額 <input id="amt" type="number"></label>
          <button type="button" id="c">キャンセル</button><button type="button" id="next">確認する</button></div>
        <div id="s2" hidden><p>入札金額: <span id="show"></span>円</p>
          <button type="button" id="back">戻る</button><button type="button" id="final">入札する</button></div>
        <div id="s3" hidden><p id="msg"></p></div>
      </div>
      <script>
        const $ = (id) => document.getElementById(id);
        $('main').onclick = () => { $('dlg').hidden = false; };
        $('next').onclick = () => {
          if (${JSON.stringify(mode)} === 'low') { $('s1').insertAdjacentHTML('beforeend', '<p>入札額が現在価格以上である必要があります</p>'); return; }
          $('show').textContent = $('amt').value; $('s1').hidden = true; $('s2').hidden = false;
        };
        $('final').onclick = async () => {
          await fetch('/record?amt=' + $('amt').value);
          $('s2').hidden = true; $('s3').hidden = false;
          $('msg').textContent = ${JSON.stringify(mode)} === 'ok' ? '入札を受け付けました。あなたが現在の最高額入札者です。'
            : ${JSON.stringify(mode)} === 'error' ? '入札できません。' : '処理中です…';
        };
      </script></body></html>`);
  }
  res.writeHead(404);
  res.end();
});

// ---- Giả lập dữ liệu Yahoo cho máy chủ (đọc thông tin sản phẩm) ----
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
process.env.SECRET_KEY = 'test-secret-key-0123456789';
process.env.SCREENSHOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'screens-'));
if (CHROMIUM) process.env.CHROMIUM_PATH = CHROMIUM;

let server;
let base;
let app;
let autobid;

before(async () => {
  if (skip) return;
  await new Promise((r) => mockYahoo.listen(0, '127.0.0.1', r));
  process.env.YAHOO_BASE_URL = `http://127.0.0.1:${mockYahoo.address().port}`;
  const { createApp } = await import('../src/server.js');
  const { ensureAdminFromEnv } = await import('../src/auth.js');
  autobid = await import('../src/autobid.js');
  await resetDb();
  await ensureAdminFromEnv();
  app = createApp();
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  mockYahoo.close();
  globalThis.fetch = realFetch;
  await autobid?.stopAutoBidWorker();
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
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p) };
}

let admin;
let cust;
let accountId;

async function newBid(maxBidJpy) {
  const r = await cust.post('/api/bids', { auctionId: 'u1253589055', maxBidJpy });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.bid.id;
}
// Chờ hàng đợi xử lý xong (route duyệt đơn tự kích hoạt bộ xử lý).
async function runQueue() {
  for (let i = 0; i < 240; i++) {
    await autobid.tick();
    const r = await admin.get('/api/admin/yahoo-accounts');
    if (!r.data.queue.queued && !r.data.queue.running) return;
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error('Hàng đợi không xử lý xong');
}
async function getBid(id) {
  const r = await admin.get('/api/admin/bids?status=');
  return r.data.bids.find((b) => b.id === id);
}

test('chuẩn bị: admin, khách có số dư', async () => {
  admin = client();
  assert.equal((await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' })).status, 200);
  cust = client();
  const reg = await cust.post('/api/auth/register', { name: 'Khách', email: 'k@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  await admin.post(`/api/admin/users/${reg.data.user.id}/wallet`, { amountVnd: 5000000 });
});

test('quản lý tài khoản Yahoo: cookie được mã hóa, không trả về cookie', async () => {
  assert.equal((await admin.post('/api/admin/yahoo-accounts', { label: 'X', cookies: 'abc' })).status, 400);
  const r = await admin.post('/api/admin/yahoo-accounts', { label: 'Tài khoản chính', cookies: 'Y=abc123; mode=ok' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  accountId = r.data.account.id;
  assert.equal(r.data.account.isDefault, true);
  assert.equal(r.data.account.cookieCount, 2);
  const list = await admin.get('/api/admin/yahoo-accounts');
  assert.ok(!JSON.stringify(list.data).includes('abc123'), 'không lộ cookie');
  assert.equal(list.data.secretKeyConfigured, true);
  // Khách thường không vào được
  assert.equal((await cust.get('/api/admin/yahoo-accounts')).status, 403);
});

test('kiểm tra đăng nhập: cookie hợp lệ và cookie hết hạn', async () => {
  let r = await admin.post(`/api/admin/yahoo-accounts/${accountId}/check`);
  assert.equal(r.data.loggedIn, true, r.data.message);
  assert.equal(r.data.account.status, 'ok');
  assert.ok(r.data.screenshotUrl);
  const img = await realFetch(base + r.data.screenshotUrl, { headers: { cookie: '' } });
  assert.equal(img.status, 401); // ảnh chỉ cho admin

  const bad = await admin.post('/api/admin/yahoo-accounts', { label: 'Hết hạn', cookies: 'mode=ok' });
  r = await admin.post(`/api/admin/yahoo-accounts/${bad.data.account.id}/check`);
  assert.equal(r.data.loggedIn, false);
  assert.equal(r.data.account.status, 'expired');
  await admin.del(`/api/admin/yahoo-accounts/${bad.data.account.id}`);
});

test('tự đặt giá tắt -> không cho duyệt tự động', async () => {
  const id = await newBid(20000);
  const r = await admin.post('/api/admin/bids/auto', { ids: [id] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /đang tắt/);
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'rejected' });
});

test('chế độ thử: dừng trước nút đặt giá cuối, không đặt thật', async () => {
  await admin.put('/api/admin/auto-bid/settings', { enabled: true, dryRun: true });
  const id = await newBid(21000);
  const q = await admin.post('/api/admin/bids/auto', { ids: [id] });
  assert.equal(q.data.queued, 1);
  await runQueue();
  const b = await getBid(id);
  assert.equal(b.auto.status, 'dry_run', b.auto.message);
  assert.equal(b.status, 'pending');
  assert.match(b.auto.message, /21,000 ¥/);
  assert.ok(b.auto.screenshotUrl);
  assert.equal(finalClicks.length, 0, 'không bấm nút đặt giá cuối');
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'rejected' });
});

test('đặt thật: nhập đúng giá, bấm xác nhận một lần, đơn chuyển "Đã đặt giá"', async () => {
  await admin.put('/api/admin/auto-bid/settings', { dryRun: false });
  const id = await newBid(22000);
  await admin.post('/api/admin/bids/auto', { ids: [id] });
  await runQueue();
  const b = await getBid(id);
  assert.equal(b.auto.status, 'success', b.auto.message);
  assert.equal(b.status, 'placed');
  assert.deepEqual(finalClicks, [{ mode: 'ok', amount: '22000' }]);
  // Khách không hủy được nữa; admin xử lý tiếp như thường
  assert.equal((await cust.post(`/api/bids/${id}/cancel`)).status, 400);
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'lost' });
});

test('Yahoo báo lỗi -> thất bại, đơn vẫn chờ; không rõ kết quả -> không thử lại', async () => {
  await admin.patch(`/api/admin/yahoo-accounts/${accountId}`, { cookies: 'Y=abc123; mode=error' });
  let id = await newBid(23000);
  await admin.post('/api/admin/bids/auto', { ids: [id] });
  await runQueue();
  let b = await getBid(id);
  assert.equal(b.auto.status, 'failed', b.auto.message);
  assert.match(b.auto.message, /入札できません/);
  assert.equal(b.status, 'pending');
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'rejected' });

  await admin.patch(`/api/admin/yahoo-accounts/${accountId}`, { cookies: 'Y=abc123; mode=unknown' });
  id = await newBid(24000);
  await admin.post('/api/admin/bids/auto', { ids: [id] });
  const before = finalClicks.length;
  await runQueue();
  b = await getBid(id);
  assert.equal(b.auto.status, 'unknown', b.auto.message);
  assert.equal(finalClicks.length - before, 1, 'chỉ bấm đặt giá đúng 1 lần');
  // Không tự xếp lại hàng đợi
  await runQueue();
  assert.equal(finalClicks.length - before, 1);
  assert.equal((await admin.post(`/api/admin/bids/${id}/auto-reset`)).status, 200);
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'rejected' });
});

test('giá trên Yahoo không hợp lệ trước khi xác nhận -> thất bại, không bấm đặt giá', async () => {
  await admin.patch(`/api/admin/yahoo-accounts/${accountId}`, { cookies: 'Y=abc123; mode=low' });
  const before = finalClicks.length;
  const id = await newBid(25000);
  await admin.post('/api/admin/bids/auto', { ids: [id] });
  await runQueue();
  const b = await getBid(id);
  assert.equal(b.auto.status, 'failed', b.auto.message);
  assert.equal(finalClicks.length, before);
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'rejected' });
});

test('cookie hết hạn khi đặt giá -> thất bại và đánh dấu tài khoản hết hạn', async () => {
  await admin.patch(`/api/admin/yahoo-accounts/${accountId}`, { cookies: 'mode=ok' });
  const id = await newBid(26000);
  await admin.post('/api/admin/bids/auto', { ids: [id] });
  await runQueue();
  const b = await getBid(id);
  assert.equal(b.auto.status, 'failed');
  assert.match(b.auto.message, /hết hạn/);
  const acc = (await admin.get('/api/admin/yahoo-accounts')).data.accounts.find((a) => a.id === accountId);
  assert.equal(acc.status, 'expired');
});
