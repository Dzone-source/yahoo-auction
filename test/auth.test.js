import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TEST_DB, skipNoDb, resetDb, closeDb } from './db-helper.js';

const test = (name, fn) => nodeTest(name, { skip: skipNoDb }, fn);

process.env.ADMIN_EMAIL = 'Admin@Example.com';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.AUTH_RATE_LIMIT = '1000';
const { createApp } = await import('../src/server.js');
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
  await closeDb();
});

// Trình duyệt giả lập: giữ cookie giữa các request.
function client() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) {
      const [pair] = c.split(';');
      cookie = pair.endsWith('=') ? '' : pair;
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* không phải JSON */
    }
    return { status: res.status, data, setCookie: set };
  };
  return {
    get: (p) => call('GET', p),
    post: (p, b = {}, h) => call('POST', p, b, h),
    put: (p, b) => call('PUT', p, b),
    patch: (p, b) => call('PATCH', p, b),
    del: (p) => call('DELETE', p),
    get cookie() { return cookie; },
  };
}

async function loginAdmin() {
  const c = client();
  const r = await c.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-pass-123' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return c;
}

test('đăng ký, xem thông tin, đăng xuất, đăng nhập lại', async () => {
  const c = client();
  let r = await c.post('/api/auth/register', { name: ' Nguyễn  Văn A ', email: 'A@Mail.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.email, 'a@mail.com');
  assert.equal(r.data.user.name, 'Nguyễn Văn A');
  assert.equal(r.data.user.role, 'user');
  assert.equal(r.data.user.phone, '0912345678');
  assert.ok(!('password_hash' in r.data.user));
  assert.match(r.setCookie[0], /HttpOnly/);
  assert.match(r.setCookie[0], /SameSite=Lax/);

  r = await c.get('/api/auth/me');
  assert.equal(r.data.user.email, 'a@mail.com');
  assert.equal(typeof r.data.settings.jpyToVnd, 'number');

  r = await c.post('/api/auth/logout');
  assert.equal(r.status, 200);
  r = await c.get('/api/auth/me');
  assert.equal(r.data.user, null);

  r = await c.post('/api/auth/login', { email: 'a@mail.com', password: 'wrong-pass' });
  assert.equal(r.status, 401);
  r = await c.post('/api/auth/login', { email: 'A@MAIL.COM', password: 'secret123' });
  assert.equal(r.status, 200);
});

test('đăng ký: kiểm tra dữ liệu và email trùng', async () => {
  const c = client();
  assert.equal((await c.post('/api/auth/register', { name: 'B', email: 'not-an-email', password: 'secret123', phone: '0912345678', acceptTerms: true })).status, 400);
  assert.equal((await c.post('/api/auth/register', { name: 'B', email: 'b@mail.com', password: 'short', phone: '0912345678', acceptTerms: true })).status, 400);
  assert.equal((await c.post('/api/auth/register', { name: '', email: 'b@mail.com', password: 'secret123', phone: '0912345678', acceptTerms: true })).status, 400);
  assert.equal((await c.post('/api/auth/register', { name: 'B', email: 'a@mail.com', password: 'secret123', phone: '0912345678', acceptTerms: true })).status, 409);
});

test('chống CSRF: từ chối form thường và Origin lạ', async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'email=a@mail.com&password=secret123',
  });
  assert.equal(res.status, 415);
  const c = client();
  const r = await c.post('/api/auth/login', { email: 'a@mail.com', password: 'secret123' }, { origin: 'https://evil.example' });
  assert.equal(r.status, 403);
});

test('người dùng thường không vào được API quản trị', async () => {
  const anon = client();
  assert.equal((await anon.get('/api/admin/stats')).status, 401);
  const c = client();
  await c.post('/api/auth/login', { email: 'a@mail.com', password: 'secret123' });
  assert.equal((await c.get('/api/admin/stats')).status, 403);
  assert.equal((await c.put('/api/admin/settings', { jpyToVnd: 1 })).status, 403);
});

test('quản trị: cập nhật tỷ giá, có lịch sử, áp dụng cho /api/config', async () => {
  const a = await loginAdmin();
  assert.equal((await a.put('/api/admin/settings', { jpyToVnd: -5 })).status, 400);
  assert.equal((await a.put('/api/admin/settings', { jpyToVnd: 'abc' })).status, 400);
  const r = await a.put('/api/admin/settings', { jpyToVnd: 168.75 });
  assert.equal(r.status, 200);
  assert.equal(r.data.settings.jpyToVnd, 168.75);
  const s = await a.get('/api/admin/settings');
  assert.equal(s.data.rateHistory[0].rate, 168.75);
  assert.match(s.data.rateHistory[0].changedBy, /admin@example.com/);
  const cfg = await client().get('/api/config');
  assert.equal(cfg.data.jpyToVnd, 168.75);
});

test('quản trị: danh sách, tìm kiếm, tạo, sửa, khóa, đặt mật khẩu, xóa người dùng', async () => {
  const a = await loginAdmin();
  let r = await a.get('/api/admin/users?q=mail.com');
  assert.equal(r.data.total, 1);
  assert.equal(r.data.users[0].email, 'a@mail.com');

  r = await a.post('/api/admin/users', { name: 'Cường', email: 'c@mail.com', password: 'cuong1234', role: 'user' });
  assert.equal(r.status, 201);
  const cid = r.data.user.id;

  // Người dùng C đăng nhập, rồi bị khóa -> bị đăng xuất ngay, không đăng nhập lại được.
  const c = client();
  assert.equal((await c.post('/api/auth/login', { email: 'c@mail.com', password: 'cuong1234' })).status, 200);
  r = await a.patch(`/api/admin/users/${cid}`, { status: 'locked', name: 'Cường Lê' });
  assert.equal(r.data.user.status, 'locked');
  assert.equal(r.data.user.name, 'Cường Lê');
  assert.equal((await c.get('/api/auth/me')).data.user, null);
  r = await c.post('/api/auth/login', { email: 'c@mail.com', password: 'cuong1234' });
  assert.equal(r.status, 403);
  assert.match(r.data.error, /bị khóa/);

  // Mở khóa + đặt mật khẩu mới.
  await a.patch(`/api/admin/users/${cid}`, { status: 'active' });
  assert.equal((await a.post(`/api/admin/users/${cid}/password`, { password: 'newpass99' })).status, 200);
  assert.equal((await c.post('/api/auth/login', { email: 'c@mail.com', password: 'cuong1234' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { email: 'c@mail.com', password: 'newpass99' })).status, 200);

  // Đổi email trùng -> lỗi.
  assert.equal((await a.patch(`/api/admin/users/${cid}`, { email: 'a@mail.com' })).status, 409);

  // Xóa.
  assert.equal((await a.del(`/api/admin/users/${cid}`)).status, 200);
  assert.equal((await c.get('/api/auth/me')).data.user, null);
  assert.equal((await a.del(`/api/admin/users/${cid}`)).status, 404);
});

test('quản trị: không tự hạ quyền/khóa/xóa chính mình, luôn còn ít nhất 1 quản trị viên', async () => {
  const a = await loginAdmin();
  const me = (await a.get('/api/auth/me')).data.user;
  assert.equal((await a.patch(`/api/admin/users/${me.id}`, { role: 'user' })).status, 400);
  assert.equal((await a.patch(`/api/admin/users/${me.id}`, { status: 'locked' })).status, 400);
  assert.equal((await a.del(`/api/admin/users/${me.id}`)).status, 400);

  // Thêm admin thứ hai rồi hạ quyền admin thứ hai: được phép.
  const r = await a.post('/api/admin/users', { name: 'Admin 2', email: 'admin2@mail.com', password: 'admin2pass', role: 'admin' });
  assert.equal((await a.patch(`/api/admin/users/${r.data.user.id}`, { role: 'user' })).status, 200);
});

test('cài đặt: tắt đăng ký và bật yêu cầu đăng nhập', async () => {
  const a = await loginAdmin();
  await a.put('/api/admin/settings', { allowRegistration: false, requireLogin: true });
  // Bộ nhớ đệm cài đặt được xóa ngay khi lưu.
  const anon = client();
  assert.equal((await anon.post('/api/auth/register', { name: 'D', email: 'd@mail.com', password: 'secret123', phone: '0912345678', acceptTerms: true })).status, 403);
  const r = await anon.get('/api/search?q=abc');
  assert.equal(r.status, 401);
  assert.equal((await anon.get('/img?url=https%3A%2F%2Fauc-pctr.c.yimg.jp%2Fa.jpg')).status, 401);
  // Người đã đăng nhập vẫn qua được cổng (gặp lỗi khác vì không có mạng thật, nhưng không phải 401).
  const u = client();
  await u.post('/api/auth/login', { email: 'a@mail.com', password: 'secret123' });
  assert.notEqual((await u.get('/api/item/abc')).status, 401);
  await a.put('/api/admin/settings', { allowRegistration: true, requireLogin: false });
});

test('đổi mật khẩu: đăng xuất các thiết bị khác', async () => {
  const d1 = client();
  const d2 = client();
  await d1.post('/api/auth/login', { email: 'a@mail.com', password: 'secret123' });
  await d2.post('/api/auth/login', { email: 'a@mail.com', password: 'secret123' });
  assert.equal((await d1.post('/api/auth/password', { currentPassword: 'sai-mat-khau', newPassword: 'secret456' })).status, 400);
  assert.equal((await d1.post('/api/auth/password', { currentPassword: 'secret123', newPassword: 'secret456' })).status, 200);
  assert.ok((await d1.get('/api/auth/me')).data.user);
  assert.equal((await d2.get('/api/auth/me')).data.user, null);
});

test('trang /admin và /login được phục vụ', async () => {
  for (const [p, marker] of [['/admin', 'admin.js'], ['/login', 'id="app"'], ['/register', 'id="app"'], ['/account', 'id="app"']]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200);
    assert.ok((await r.text()).includes(marker), p);
  }
});

test('đăng ký bắt buộc đồng ý điều khoản; đọc điều khoản công khai', async () => {
  const c = client();
  const r = await c.post('/api/auth/register', { name: 'T', email: 'terms@mail.com', password: 'secret123', phone: '0912345678' });
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'terms_required');
  const t = await c.get('/api/terms');
  assert.equal(t.status, 200);
  assert.equal(t.data.version, 1);
  assert.match(t.data.html, /Chính sách hoàn tiền|hoàn tiền/i);
  assert.ok(!t.data.html.includes('{{deposit}}'), 'biến đã được thay');
  assert.match(t.data.html, /200\.000 ₫/);
});

test('số điện thoại: bắt buộc khi đăng ký, chuẩn hóa +84, sửa ở trang tài khoản', async () => {
  const c = client();
  const base = { name: 'P', email: 'phone@mail.com', password: 'secret123', acceptTerms: true };
  assert.equal((await c.post('/api/auth/register', base)).status, 400, 'thiếu số điện thoại');
  assert.equal((await c.post('/api/auth/register', { ...base, phone: '12345' })).status, 400, 'số sai');
  const r = await c.post('/api/auth/register', { ...base, phone: '+84 91 234 5678' });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.phone, '0912345678');
  assert.equal((await c.post('/api/auth/profile', { name: 'P', phone: '' })).status, 400);
  const p = await c.post('/api/auth/profile', { name: 'P', phone: '0987.654.321' });
  assert.equal(p.data.user.phone, '0987654321');
  assert.equal((await c.get('/api/auth/me')).data.user.phone, '0987654321');
});

test('ghi nhớ đăng nhập: có -> cookie 60 ngày; không -> cookie phiên (mất khi đóng trình duyệt)', async () => {
  const c = client();
  await c.post('/api/auth/register', { name: 'R', email: 'remember@mail.com', password: 'secret123', phone: '0912345678', acceptTerms: true });
  await c.post('/api/auth/logout');
  let r = await c.post('/api/auth/login', { email: 'remember@mail.com', password: 'secret123', remember: true });
  assert.equal(r.status, 200);
  assert.match(r.setCookie[0], new RegExp(`Max-Age=${60 * 24 * 60 * 60}`));
  const { query } = await import('../src/db.js');
  const [row] = await query('SELECT expires_at, created_at, remember FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1', [r.data.user.id]);
  assert.equal(Number(row.remember), 1);
  assert.equal(Number(row.expires_at) - Number(row.created_at), 60 * 24 * 60 * 60 * 1000);
  const c2 = client();
  r = await c2.post('/api/auth/login', { email: 'remember@mail.com', password: 'secret123', remember: false });
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.setCookie[0], /Max-Age/);
  assert.equal((await c2.get('/api/auth/me')).data.user.email, 'remember@mail.com');
});
