// Đăng ký, đăng nhập, phiên làm việc (cookie) và phân quyền.
import { acceptTerms } from './terms.js';
import { userTier } from './tiers.js';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import { query, one, getSettings } from './db.js';
import { sendVerificationEmail, consumeVerificationToken, smtpConfigured, sendPasswordResetEmail, findResetToken, useResetToken, sendNotificationEmail } from './mailer.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'dgn_session';
const DAY_MS = 24 * 60 * 60 * 1000;
// "Ghi nhớ đăng nhập": phiên giữ tối đa 60 ngày kể từ lúc đăng nhập (đóng trình duyệt vẫn còn).
// Không ghi nhớ: cookie mất khi đóng trình duyệt, phiên hết hạn sau 1 ngày không hoạt động.
export const REMEMBER_DAYS = 60;
const REMEMBER_MS = REMEMBER_DAYS * DAY_MS;
const SHORT_MS = DAY_MS;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MIN_PASSWORD = 8;

export class HttpError extends Error {
  constructor(status, message, publicCode) {
    super(message);
    this.status = status;
    if (publicCode) this.publicCode = publicCode; // mã lỗi cho giao diện (ví dụ 'unverified')
  }
}

// ---- Mật khẩu -------------------------------------------------------------------

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [alg, N, r, p, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p),
  });
  return crypto.timingSafeEqual(actual, expected);
}

// Dùng khi email không tồn tại, để thời gian phản hồi giống nhau (tránh dò email).
const DUMMY_HASH = await hashPassword(crypto.randomBytes(16).toString('hex'));

export function validateEmail(email) {
  const e = String(email ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(e) || e.length > 200) throw new HttpError(400, 'Email không hợp lệ.');
  return e;
}
export function validatePassword(pw) {
  const p = String(pw ?? '');
  if (p.length < MIN_PASSWORD) throw new HttpError(400, `Mật khẩu phải có ít nhất ${MIN_PASSWORD} ký tự.`);
  if (p.length > 200) throw new HttpError(400, 'Mật khẩu quá dài.');
  return p;
}
export function validateName(name) {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!n || n.length > 60) throw new HttpError(400, 'Tên hiển thị phải từ 1 đến 60 ký tự.');
  return n;
}

/** Số điện thoại Việt Nam: 0xxxxxxxxx (10 số) hoặc +84… → chuẩn hóa về dạng 0xxxxxxxxx. */
export function validatePhone(phone, { required = true } = {}) {
  let p = String(phone ?? '').replace(/[\s.()-]/g, '');
  if (!p) {
    if (required) throw new HttpError(400, 'Vui lòng nhập số điện thoại (dùng để đối soát khi nhận hàng).');
    return null;
  }
  if (p.startsWith('+84')) p = `0${p.slice(3)}`;
  else if (p.startsWith('84') && p.length === 11) p = `0${p.slice(2)}`;
  if (!/^0[35789]\d{8}$/.test(p) && !/^02\d{9}$/.test(p)) throw new HttpError(400, 'Số điện thoại không hợp lệ (vd: 0912345678).');
  return p;
}

// ---- Người dùng -----------------------------------------------------------------

const iso = (d) => (d ? new Date(d).toISOString() : null);

// Báo admin có khách mới đăng ký (trang quản trị + Telegram). Import động để tránh vòng lặp import với notify.js.
function notifyNewUser(u) {
  import('./notify.js').then(({ notifyAdmins }) => notifyAdmins({
    type: 'admin_user', link: '/admin#users',
    title: '👤 Khách mới đăng ký',
    message: `${u.name} (${u.email}${u.phone ? ` · ${u.phone}` : ''})${u.status === 'unverified' ? ' – chờ xác minh email' : ''}.`,
  })).catch(() => {});
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone ?? null,
    processSeenAt: u.process_seen_at ? new Date(u.process_seen_at).toISOString() : null,
    emailNotify: u.email_notify === undefined || u.email_notify === null ? true : !!Number(u.email_notify),
    role: u.role,
    status: u.status,
    balanceVnd: Number(u.balance_vnd ?? 0),
    tierOverride: u.tier_override ?? null,
    termsVersion: u.terms_version ?? null,
    createdAt: iso(u.created_at),
    lastLoginAt: iso(u.last_login_at),
  };
}

export async function createUser({ email, name, password, role = 'user', status = 'active', phone, phoneRequired = false }) {
  const e = validateEmail(email);
  const n = validateName(name);
  const ph = validatePhone(phone, { required: phoneRequired });
  const p = validatePassword(password);
  if (!['user', 'admin'].includes(role)) throw new HttpError(400, 'Vai trò không hợp lệ.');
  if (await one('SELECT id FROM users WHERE email = ?', [e])) {
    throw new HttpError(409, 'Email này đã được đăng ký.');
  }
  const hash = await hashPassword(p);
  let insertId;
  try {
    ({ insertId } = await query(
      'INSERT INTO users (email, name, phone, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
      [e, n, ph, hash, role, status],
    ));
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Email này đã được đăng ký.');
    throw err;
  }
  return one('SELECT * FROM users WHERE id = ?', [insertId]);
}

export async function setPassword(userId, password) {
  const hash = await hashPassword(validatePassword(password));
  await query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, userId]);
}

// Tạo/nâng quyền quản trị từ biến môi trường ADMIN_EMAIL + ADMIN_PASSWORD khi khởi động.
export async function ensureAdminFromEnv() {
  const email = process.env.ADMIN_EMAIL?.trim();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return null;
  const existing = await one('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);
  if (existing) {
    if (existing.role !== 'admin' || existing.status !== 'active') {
      await query("UPDATE users SET role = 'admin', status = 'active' WHERE id = ?", [existing.id]);
      console.log(`Đã cấp quyền quản trị cho ${existing.email}`);
    }
    return existing.id;
  }
  const u = await createUser({ email, password, name: process.env.ADMIN_NAME || 'Quản trị viên', role: 'admin' });
  console.log(`Đã tạo tài khoản quản trị ${u.email}`);
  return u.id;
}

// ---- Phiên đăng nhập ------------------------------------------------------------

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// maxAgeMs = null -> cookie phiên (mất khi đóng trình duyệt).
function setSessionCookie(req, res, token, maxAgeMs) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeMs !== null) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}`);
  if (req.secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export async function startSession(req, res, userId, { remember = true } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  await query('DELETE FROM sessions WHERE expires_at < ?', [now]);
  await query('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, remember) VALUES (?, ?, ?, ?, ?)', [
    sha256(token), userId, now + (remember ? REMEMBER_MS : SHORT_MS), now, remember ? 1 : 0,
  ]);
  await query('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [userId]);
  setSessionCookie(req, res, token, remember ? REMEMBER_MS : null);
}

export async function endSession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) await query('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
  setSessionCookie(req, res, '', 0);
}

export async function deleteUserSessions(userId, exceptTokenHash = null) {
  if (exceptTokenHash) {
    await query('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', [userId, exceptTokenHash]);
  } else {
    await query('DELETE FROM sessions WHERE user_id = ?', [userId]);
  }
}

// Middleware: gắn req.user nếu cookie hợp lệ.
export async function loadUser(req, res, next) {
  req.user = null;
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return next();
  try {
    const now = Date.now();
    const row = await one(
      `SELECT u.*, s.token_hash, s.expires_at, s.created_at AS session_created_at, s.remember FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
      [sha256(token), now],
    );
    if (!row || row.status !== 'active') {
      if (row) await query('DELETE FROM sessions WHERE token_hash = ?', [row.token_hash]);
      setSessionCookie(req, res, '', 0);
      return next();
    }
    // Phiên không ghi nhớ: gia hạn trượt 1 ngày (cookie phiên). Phiên ghi nhớ: hết hạn cố định 60 ngày sau đăng nhập.
    if (!Number(row.remember) && Number(row.expires_at) - now < SHORT_MS / 2) {
      const until = Math.min(now + SHORT_MS, Number(row.session_created_at) + REMEMBER_MS);
      await query('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [until, row.token_hash]);
    }
    req.sessionHash = row.token_hash;
    req.user = row;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireUser(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Vui lòng đăng nhập.'));
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Vui lòng đăng nhập.'));
  if (req.user.role !== 'admin') return next(new HttpError(403, 'Bạn không có quyền quản trị.'));
  next();
}

// Chống CSRF cho API thay đổi dữ liệu: bắt buộc JSON và (nếu có) Origin phải trùng máy chủ.
export function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // DELETE không có body được phép: trình duyệt luôn bắt preflight CORS cho DELETE từ trang khác.
  const bodyless = req.method === 'DELETE' && !req.headers['content-type'];
  if (!bodyless && !req.is('application/json')) return next(new HttpError(415, 'Yêu cầu phải gửi dạng JSON.'));
  const origin = req.headers.origin;
  if (origin) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      host = null;
    }
    if (host !== req.headers.host) return next(new HttpError(403, 'Nguồn yêu cầu không hợp lệ.'));
  }
  next();
}

// Giới hạn số lần thử (đăng nhập/đăng ký) theo IP, lưu trong RAM.
export function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  return (req, _res, next) => {
    const now = Date.now();
    const key = req.ip;
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      if (hits.size > 10000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
      return next();
    }
    entry.count += 1;
    if (entry.count > max) return next(new HttpError(429, message));
    next();
  };
}

// ---- Routes /api/auth -----------------------------------------------------------

export function authRouter() {
  const r = express.Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.AUTH_RATE_LIMIT) || 20,
    message: 'Bạn thử quá nhiều lần, vui lòng đợi 15 phút.',
  });

  r.get('/me', async (req, res, next) => {
    try {
      const st = await getSettings();
      // Chỉ trả cài đặt công khai (không lộ cấu hình SMTP…).
      res.json({
        user: req.user ? { ...publicUser(req.user), tier: await userTier(req.user, st) } : null,
        settings: {
          jpyToVnd: st.jpyToVnd, jpyToVndUpdatedAt: st.jpyToVndUpdatedAt, allowRegistration: st.allowRegistration,
          requireLogin: st.requireLogin, requireLoginItem: st.requireLoginItem, bidsEnabled: st.bidsEnabled, emailVerifyRequired: st.emailVerifyRequired,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/register', limiter, async (req, res, next) => {
    try {
      if (!(await getSettings()).allowRegistration) throw new HttpError(403, 'Hiện không mở đăng ký tài khoản mới.');
      const { name, email, password, phone, acceptTerms: agreed } = req.body || {};
      const st = await getSettings();
      if (agreed !== true) {
        throw new HttpError(400, 'Vui lòng đọc và đồng ý Điều khoản sử dụng & Chính sách hoàn tiền để đăng ký.', 'terms_required');
      }
      // Bắt buộc xác minh email: tạo tài khoản "chưa xác minh", gửi email kích hoạt, chưa đăng nhập.
      if (st.emailVerifyRequired && smtpConfigured(st)) {
        const user = await createUser({ name, email, password, phone, phoneRequired: true, status: 'unverified' });
        await acceptTerms(user.id);
        let emailSent = true;
        try {
          await sendVerificationEmail(user, req);
        } catch (err) {
          emailSent = false;
          console.error('verify-email:', err.message);
        }
        notifyNewUser(user);
        return res.status(201).json({ needsVerification: true, email: user.email, emailSent });
      }
      const created = await createUser({ name, email, password, phone, phoneRequired: true });
      await acceptTerms(created.id);
      const user = await one('SELECT * FROM users WHERE id = ?', [created.id]);
      await startSession(req, res, user.id);
      notifyNewUser(user);
      res.status(201).json({ user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  });

  r.post('/login', limiter, async (req, res, next) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      const user = await one('SELECT * FROM users WHERE email = ?', [email]);
      const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
      if (!user || !ok) throw new HttpError(401, 'Email hoặc mật khẩu không đúng.');
      if (user.status === 'unverified') {
        throw new HttpError(403, 'Email chưa được xác minh. Vui lòng mở email kích hoạt (kiểm tra cả thư rác) hoặc gửi lại email.', 'unverified');
      }
      if (user.status !== 'active') throw new HttpError(403, 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.');
      await startSession(req, res, user.id, { remember: req.body?.remember === true });
      res.json({ user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  });

  // Gửi lại email xác minh. Luôn trả lời giống nhau để không lộ email nào đã đăng ký.
  r.post('/resend-verification', limiter, async (req, res, next) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const user = email ? await one('SELECT * FROM users WHERE email = ?', [email]) : null;
      if (user && user.status === 'unverified') {
        const recent = await one("SELECT created_at FROM email_tokens WHERE user_id = ? AND purpose = 'verify' ORDER BY created_at DESC LIMIT 1", [user.id]);
        if (recent && Date.now() - Number(recent.created_at) < 60 * 1000) {
          throw new HttpError(429, 'Vừa gửi email xong, vui lòng đợi 1 phút rồi thử lại.');
        }
        await sendVerificationEmail(user, req);
      }
      res.json({ ok: true, message: 'Nếu email này đang chờ xác minh, chúng tôi đã gửi lại email kích hoạt.' });
    } catch (err) {
      next(err);
    }
  });

  r.post('/logout', async (req, res, next) => {
    try {
      await endSession(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  r.post('/profile', requireUser, async (req, res, next) => {
    try {
      const name = validateName(req.body?.name);
      const phone = validatePhone(req.body?.phone);
      const emailNotify = req.body?.emailNotify === undefined ? Number(req.user.email_notify ?? 1) : (req.body.emailNotify ? 1 : 0);
      await query('UPDATE users SET name = ?, phone = ?, email_notify = ? WHERE id = ?', [name, phone, emailNotify, req.user.id]);
      res.json({ user: publicUser({ ...req.user, name, phone, email_notify: emailNotify }) });
    } catch (err) {
      next(err);
    }
  });

  // Thông báo qua email (giống thông báo trình duyệt): bị vượt giá, thắng đấu giá, đơn cập nhật, hàng tới kho, nạp tiền…
  const emailNotifyState = async (u) => {
    const st = await getSettings();
    return {
      enabled: u.email_notify === undefined || u.email_notify === null ? true : !!Number(u.email_notify),
      available: !!st.orderEmailEnabled && smtpConfigured(st),
      email: u.email,
    };
  };
  r.get('/email-notify', requireUser, async (req, res, next) => {
    try {
      res.json(await emailNotifyState(req.user));
    } catch (err) {
      next(err);
    }
  });
  r.post('/email-notify', requireUser, async (req, res, next) => {
    try {
      const on = req.body?.enabled ? 1 : 0;
      await query('UPDATE users SET email_notify = ? WHERE id = ?', [on, req.user.id]);
      res.json(await emailNotifyState({ ...req.user, email_notify: on }));
    } catch (err) {
      next(err);
    }
  });
  const lastTestMail = new Map();
  r.post('/email-notify/test', requireUser, async (req, res, next) => {
    try {
      const state = await emailNotifyState(req.user);
      if (!state.available) throw new HttpError(400, 'Website chưa bật gửi email thông báo. Vui lòng liên hệ quản trị viên.');
      if (!state.enabled) throw new HttpError(400, 'Hãy bật thông báo qua email trước.');
      if (Date.now() - (lastTestMail.get(req.user.id) || 0) < 60_000) throw new HttpError(429, 'Vừa gửi email thử, vui lòng đợi 1 phút.');
      lastTestMail.set(req.user.id, Date.now());
      await sendNotificationEmail(req.user.id, { type: 'test', title: 'Email thông báo thử', message: 'Bạn sẽ nhận email như thế này khi bị vượt giá, thắng đấu giá, đơn được cập nhật, hàng tới kho hoặc nạp tiền thành công.', link: '/account#notify' });
      res.json({ ok: true, email: state.email });
    } catch (err) {
      next(err);
    }
  });

  // Quên mật khẩu: luôn trả lời giống nhau (không để lộ email nào đã đăng ký).
  r.post('/forgot', limiter, async (req, res, next) => {
    try {
      const st = await getSettings();
      if (!smtpConfigured(st)) throw new HttpError(400, 'Hiện chưa gửi được email đặt lại mật khẩu. Vui lòng liên hệ quản trị viên (Zalo) để được hỗ trợ.');
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Email không hợp lệ.');
      const user = await one('SELECT * FROM users WHERE email = ?', [email]);
      if (user && user.status !== 'locked') {
        await sendPasswordResetEmail(user, req).catch((err) => console.error('reset-email:', err.message));
      }
      res.json({ ok: true, message: 'Nếu email này đã đăng ký, link đặt lại mật khẩu đã được gửi. Vui lòng kiểm tra hộp thư (cả thư rác). Link có hiệu lực 1 giờ.' });
    } catch (err) {
      next(err);
    }
  });

  // Kiểm tra link đặt lại mật khẩu còn hiệu lực không (để trang hiện form hay báo hết hạn).
  r.post('/reset/check', limiter, async (req, res, next) => {
    try {
      const row = await findResetToken(req.body?.token);
      if (!row) return res.json({ valid: false });
      const u = await one('SELECT email FROM users WHERE id = ?', [row.user_id]);
      res.json({ valid: !!u, email: u?.email || null });
    } catch (err) {
      next(err);
    }
  });

  // Đặt mật khẩu mới bằng link trong email: đăng xuất mọi thiết bị, kích hoạt luôn nếu chưa xác minh email.
  r.post('/reset', limiter, async (req, res, next) => {
    try {
      const row = await findResetToken(req.body?.token);
      if (!row) throw new HttpError(400, 'Link đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu link mới.', 'reset_invalid');
      const user = await one('SELECT * FROM users WHERE id = ?', [row.user_id]);
      if (!user || user.status === 'locked') throw new HttpError(403, 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.');
      validatePassword(req.body?.password);
      if (!(await useResetToken(row))) throw new HttpError(400, 'Link đặt lại mật khẩu đã được dùng. Vui lòng yêu cầu link mới.', 'reset_invalid');
      await setPassword(user.id, req.body.password);
      await deleteUserSessions(user.id);
      await query("UPDATE users SET status = IF(status = 'unverified', 'active', status), email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = ?", [user.id]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  r.post('/password', requireUser, limiter, async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body || {};
      if (!(await verifyPassword(String(currentPassword ?? ''), req.user.password_hash))) {
        throw new HttpError(400, 'Mật khẩu hiện tại không đúng.');
      }
      await setPassword(req.user.id, newPassword);
      await deleteUserSessions(req.user.id, req.sessionHash); // đăng xuất các thiết bị khác
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return r;
}

// Link trong email: GET /verify-email?token=... -> kích hoạt tài khoản, đăng nhập và về trang chủ.
export async function verifyEmailHandler(req, res, next) {
  try {
    const user = await consumeVerificationToken(String(req.query.token || ''));
    if (!user) return res.redirect(302, '/login?verify=invalid');
    if (user.status === 'active') await startSession(req, res, user.id);
    res.redirect(302, '/?verified=1');
  } catch (err) {
    next(err);
  }
}
