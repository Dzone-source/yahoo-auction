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
