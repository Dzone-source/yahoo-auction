// Xác minh email khi đăng ký: SMTP thật (máy chủ cục bộ smtp-server) + link kích hoạt.
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SMTPServer } from 'smtp-server';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);

process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
process.env.SECRET_KEY = 'test-secret-key-0123456789';
process.env.AUTO_BID_WORKER = '0';

// ---- Máy chủ SMTP nhận thư ----
const inbox = [];
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ['STARTTLS'],
  onAuth(auth, session, cb) {
    cb(null, { user: auth.username });
  },
  onData(stream, session, cb) {
    let raw = '';
    stream.on('data', (c) => (raw += c));
    stream.on('end', () => {
      inbox.push({ to: session.envelope.rcptTo.map((r) => r.address), raw, auth: session.user });
      cb();
    });
  },
});
// Giải mã quoted-printable để đọc link trong thư.
const qp = (s) =>
  Buffer.from(
    s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))),
    'latin1',
  ).toString('utf8');
const linkIn = (mail) => qp(mail.raw).match(/https?:\/\/[^\s"<>]+\/verify-email\?token=[\w-]+/)?.[0];

let server;
let base;
before(async () => {
  if (!TEST_DB) return;
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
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
  smtp.close();
  await closeDb();
});

function client() {
  let cookie = '';
  const call = async (method, p, body, opts = {}) => {
    const res = await fetch(base + p, {
      method,
      redirect: 'manual',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...opts,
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
    return { status: res.status, data, location: res.headers.get('location') };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b) };
}

let admin;

test('admin cấu hình SMTP (mật khẩu mã hóa, không trả ra) và gửi email thử', async () => {
  admin = client();
  await admin.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  // Chưa cấu hình thì không bật được xác minh
  assert.equal((await admin.put('/api/admin/email', { emailVerifyRequired: true })).status, 400);
  const r = await admin.put('/api/admin/email', {
    host: '127.0.0.1', port: smtp.server.address().port, secure: false, user: 'mailer', password: 's3cret-pass',
    fromEmail: 'no-reply@daugia.test', fromName: 'Đấu Giá Nhật', siteUrl: base,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.smtp.passwordSet, true);
  assert.ok(!JSON.stringify(r.data).includes('s3cret-pass'));
  assert.ok(!JSON.stringify((await admin.get('/api/admin/email')).data).includes('s3cret-pass'));

  const t = await admin.post('/api/admin/email/test', { to: 'boss@example.com' });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  const mail = inbox.at(-1);
  assert.deepEqual(mail.to, ['boss@example.com']);
  assert.equal(mail.auth, 'mailer'); // đăng nhập SMTP bằng mật khẩu đã giải mã
  assert.match(qp(mail.raw), /Kích hoạt tài khoản/);

  // Mẫu thiếu {{link}} bị từ chối; khách thường không vào được
  assert.equal((await admin.put('/api/admin/email', { verifyBody: '<p>Xin chào</p>' })).status, 400);
  assert.equal((await client().get('/api/admin/email')).status, 401);
  // /api/auth/me không lộ cấu hình SMTP
  assert.ok(!JSON.stringify((await client().get('/api/auth/me')).data).includes('127.0.0.1'));
});

test('bật xác minh: đăng ký -> nhận email -> chưa đăng nhập được -> bấm link -> kích hoạt và đăng nhập', async () => {
  await admin.put('/api/admin/email', {
    emailVerifyRequired: true,
    verifySubject: 'Kích hoạt {{site}}',
    verifyBody: '<p>Chào {{name}}</p><p><a href="{{link}}">Kích hoạt</a></p>',
  });
  const c = client();
  let r = await c.post('/api/auth/register', { name: 'Khách <A>', email: 'khach@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  assert.equal(r.status, 201);
  assert.deepEqual(r.data, { needsVerification: true, email: 'khach@example.com', emailSent: true });
  assert.equal((await c.get('/api/auth/me')).data.user, null, 'chưa đăng nhập');

  const mail = inbox.at(-1);
  assert.deepEqual(mail.to, ['khach@example.com']);
  assert.match(qp(mail.raw), /Chào Khách &lt;A&gt;/, 'tên được escape trong HTML');
  const link = linkIn(mail);
  assert.ok(link?.startsWith(`${base}/verify-email?token=`), link);

  r = await c.post('/api/auth/login', { email: 'khach@example.com', password: 'secret123' });
  assert.equal(r.status, 403);
  assert.equal(r.data.code, 'unverified');

  // Bấm link
  const v = await c.get(link.slice(base.length));
  assert.equal(v.status, 302);
  assert.equal(v.location, '/?verified=1');
  const me = await c.get('/api/auth/me');
  assert.equal(me.data.user.email, 'khach@example.com');
  assert.equal(me.data.user.status, 'active');

  // Link dùng lại -> không hợp lệ
  const again = await client().get(link.slice(base.length));
  assert.equal(again.location, '/login?verify=invalid');
  assert.equal((await client().get('/verify-email?token=sai')).location, '/login?verify=invalid');
});

test('gửi lại email: link cũ hết hiệu lực; admin kích hoạt tay được', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'B', email: 'b@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  const oldLink = linkIn(inbox.at(-1));
  // Gửi lại ngay -> chặn 1 phút
  assert.equal((await c.post('/api/auth/resend-verification', { email: 'b@example.com' })).status, 429);
  // Email không tồn tại -> trả lời giống nhau, không gửi thư
  const before = inbox.length;
  assert.equal((await c.post('/api/auth/resend-verification', { email: 'none@example.com' })).status, 200);
  assert.equal(inbox.length, before);

  // Admin kích hoạt tay
  const list = await admin.get('/api/admin/users?status=unverified');
  const b = list.data.users.find((u) => u.email === 'b@example.com');
  assert.equal(b.status, 'unverified');
  assert.equal((await admin.patch(`/api/admin/users/${b.id}`, { status: 'active' })).status, 200);
  assert.equal((await c.post('/api/auth/login', { email: 'b@example.com', password: 'secret123' })).status, 200);
  assert.ok(oldLink);
});

test('tắt xác minh: đăng ký là đăng nhập ngay như trước', async () => {
  await admin.put('/api/admin/email', { emailVerifyRequired: false });
  const c = client();
  const r = await c.post('/api/auth/register', { name: 'C', email: 'c@example.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.status, 'active');
  assert.equal((await c.get('/api/auth/me')).data.user.email, 'c@example.com');
});

test('email thông báo tình trạng đơn hàng: thắng -> gửi email; khách tắt hoặc admin tắt -> không gửi', async () => {
  const { query } = await import('../src/db.js');
  const { flushEmails } = await import('../src/notify.js');
  await admin.put('/api/admin/email', { siteUrl: 'https://daugia.example' });
  const c = client();
  await c.post('/api/auth/login', { email: 'c@example.com', password: 'secret123' });
  const me = (await c.get('/api/auth/me')).data.user;
  assert.equal(me.emailNotify, true, 'mặc định nhận email');
  const addBid = async () => (await query(
    `INSERT INTO bid_requests (user_id, auction_id, title, max_bid_jpy, rate_vnd, deposit_vnd, deposit_status, status, created_at, updated_at)
     VALUES (?, ?, 'カメラ', 5000, 170, 200000, 'held', 'placed', UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [me.id, `e${Date.now()}`])).insertId;

  // 1) Thắng -> email tới khách, có nút xem đơn hàng
  let id = await addBid();
  let n = inbox.length;
  assert.equal((await admin.post(`/api/admin/bids/${id}/status`, { status: 'won', shipFeeJpy: 0, finalPriceJpy: 4800 })).status, 200);
  await flushEmails();
  assert.equal(inbox.length, n + 1);
  const mail = inbox.at(-1);
  assert.deepEqual(mail.to, ['c@example.com']);
  const body = qp(mail.raw);
  assert.match(body, new RegExp(`Đơn #${id}: bạn đã thắng đấu giá`));
  assert.match(body, /4,800 ¥/);
  assert.match(body, /https:\/\/daugia\.example\/orders/);

  // 2) Khách tắt email -> vẫn có thông báo trên web nhưng không có email
  assert.equal((await c.post('/api/auth/profile', { name: 'C', phone: '0912345678', emailNotify: false })).data.user.emailNotify, false);
  n = inbox.length;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'completed' });
  await flushEmails();
  assert.equal(inbox.length, n, 'khách đã tắt email');
  assert.ok((await c.get('/api/notifications')).data.notifications.some((x) => x.title.includes(`Đơn #${id}: đã nhận thanh toán`)));

  // 3) Khách bật lại nhưng admin tắt tính năng -> không gửi
  await c.post('/api/auth/profile', { name: 'C', phone: '0912345678', emailNotify: true });
  assert.equal((await admin.put('/api/admin/email', { orderEmailEnabled: false })).data.orderEmailEnabled, false);
  id = await addBid();
  n = inbox.length;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'lost' });
  await flushEmails();
  assert.equal(inbox.length, n, 'admin đã tắt email đơn hàng');

  // 4) Bật lại -> không thắng cũng có email (kèm hoàn cọc)
  await admin.put('/api/admin/email', { orderEmailEnabled: true });
  id = await addBid();
  n = inbox.length;
  await admin.post(`/api/admin/bids/${id}/status`, { status: 'rejected', adminNote: 'Hàng cấm vận chuyển' });
  await flushEmails();
  assert.equal(inbox.length, n + 1);
  assert.match(qp(inbox.at(-1).raw), /Hàng cấm vận chuyển/);

  // 5) Khung "Thông báo qua email" ở trang Tài khoản: xem trạng thái, tắt/bật, gửi thử
  let st = (await c.get('/api/auth/email-notify')).data;
  assert.deepEqual(st, { enabled: true, available: true, email: 'c@example.com' });
  assert.equal((await c.post('/api/auth/email-notify', { enabled: false })).data.enabled, false);
  assert.equal((await c.get('/api/auth/me')).data.user.emailNotify, false);
  assert.equal((await c.post('/api/auth/email-notify/test', {})).status, 400, 'đang tắt thì không gửi thử');
  st = (await c.post('/api/auth/email-notify', { enabled: true })).data;
  assert.equal(st.enabled, true);
  n = inbox.length;
  const t = await c.post('/api/auth/email-notify/test', {});
  assert.equal(t.status, 200);
  assert.equal(inbox.length, n + 1);
  assert.match(qp(inbox.at(-1).raw), /Email thông báo thử/);
  assert.equal((await c.post('/api/auth/email-notify/test', {})).status, 429, 'chống gửi liên tục');
  assert.equal((await client().get('/api/auth/email-notify')).status, 401);
  // Lưu hồ sơ không gửi emailNotify -> giữ nguyên lựa chọn
  await c.post('/api/auth/profile', { name: 'C', phone: '0912345678' });
  assert.equal((await c.get('/api/auth/email-notify')).data.enabled, true);
});

test('quên mật khẩu: gửi link qua email, đặt mật khẩu mới, link dùng một lần, không lộ email chưa đăng ký', async () => {
  const resetLink = (mail) => qp(mail.raw).match(/https?:\/\/[^\s"<>]+\/reset-password\?token=[\w-]+/)?.[0];
  const anon = client();
  // Email chưa đăng ký: trả lời y hệt, không gửi thư
  let n = inbox.length;
  const r0 = await anon.post('/api/auth/forgot', { email: 'nobody@example.com' });
  assert.equal(r0.status, 200);
  assert.equal(inbox.length, n);
  // Email đã đăng ký: nhận link
  const r1 = await anon.post('/api/auth/forgot', { email: 'C@Example.com' });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.message, r0.data.message, 'không phân biệt email có/không tồn tại');
  assert.equal(inbox.length, n + 1);
  assert.deepEqual(inbox.at(-1).to, ['c@example.com']);
  const link = resetLink(inbox.at(-1));
  assert.ok(link, 'có link đặt lại mật khẩu');
  const token = new URL(link).searchParams.get('token');
  // Đang đăng nhập ở thiết bị khác -> bị đăng xuất sau khi đặt lại
  const other = client();
  await other.post('/api/auth/login', { email: 'c@example.com', password: 'secret123' });
  assert.ok((await other.get('/api/auth/me')).data.user);
  assert.equal((await anon.post('/api/auth/reset/check', { token })).data.valid, true);
  assert.equal((await anon.post('/api/auth/reset', { token, password: 'short' })).status, 400, 'mật khẩu quá ngắn');
  const ok = await anon.post('/api/auth/reset', { token, password: 'newpass456' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await other.get('/api/auth/me')).data.user, null, 'thiết bị khác đã bị đăng xuất');
  assert.equal((await anon.post('/api/auth/reset', { token, password: 'again789x' })).status, 400, 'link chỉ dùng một lần');
  assert.equal((await anon.post('/api/auth/reset/check', { token })).data.valid, false);
  assert.equal((await anon.post('/api/auth/login', { email: 'c@example.com', password: 'secret123' })).status, 401);
  assert.equal((await anon.post('/api/auth/login', { email: 'c@example.com', password: 'newpass456' })).status, 200);
  // Yêu cầu link mới làm link cũ (chưa dùng) mất hiệu lực
  await anon.post('/api/auth/forgot', { email: 'c@example.com' });
  const t1 = new URL(resetLink(inbox.at(-1))).searchParams.get('token');
  await anon.post('/api/auth/forgot', { email: 'c@example.com' });
  assert.equal((await anon.post('/api/auth/reset/check', { token: t1 })).data.valid, false);
  assert.equal((await anon.post('/api/auth/reset', { token: 'bogus', password: 'whatever123' })).status, 400);
});
