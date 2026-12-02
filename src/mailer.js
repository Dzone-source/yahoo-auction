// Gửi email qua SMTP (cấu hình trong trang quản trị) và email xác minh tài khoản.
import crypto from 'node:crypto';
import express from 'express';
import nodemailer from 'nodemailer';
import { query, one, getSettings, getRawSetting, setSetting } from './db.js';
import { HttpError, requireAdmin } from './auth.js';
import { encrypt, decrypt, hasSecretKey } from './crypto.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function smtpConfigured(s) {
  return !!(s.smtp.host && s.smtp.fromEmail);
}

/** Thay {{name}}, {{link}}, {{site}}, {{email}} trong mẫu. html = true: giá trị được escape. */
export function renderTemplate(tpl, vars, { html = false } = {}) {
  return String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in vars ? (html ? escapeHtml(vars[k]) : String(vars[k])) : m));
}

function htmlToText(html) {
  return String(html)
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, (m, href, txt) => (txt.replace(/<[^>]+>/g, '').trim() === href ? href : `${txt.replace(/<[^>]+>/g, '')} (${href})`))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function layout(bodyHtml, siteName) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#333">
<div style="max-width:560px;margin:0 auto;padding:24px 12px">
<div style="background:#e5484d;color:#fff;font-weight:bold;font-size:18px;padding:14px 20px;border-radius:8px 8px 0 0">${escapeHtml(siteName)}</div>
<div style="background:#fff;padding:20px;border-radius:0 0 8px 8px;line-height:1.6;font-size:15px">${bodyHtml}</div>
</div></body></html>`;
}

async function transport(s) {
  if (!smtpConfigured(s)) throw new HttpError(400, 'Chưa cấu hình máy chủ SMTP (Admin → Email).');
  const encPass = await getRawSetting('smtp_pass_enc');
  let pass = '';
  if (encPass) {
    try {
      pass = decrypt(encPass);
    } catch {
      throw new HttpError(500, 'Không giải mã được mật khẩu SMTP (SECRET_KEY đã đổi?). Hãy nhập lại mật khẩu.');
    }
  }
  return nodemailer.createTransport({
    host: s.smtp.host,
    port: s.smtp.port,
    secure: s.smtp.secure, // true = SSL/TLS (465); false = STARTTLS nếu máy chủ hỗ trợ (587)
    auth: s.smtp.user ? { user: s.smtp.user, pass } : undefined,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    tls: process.env.SMTP_ALLOW_SELF_SIGNED === '1' ? { rejectUnauthorized: false } : undefined,
  });
}

export async function sendMail({ to, subject, html }) {
  const s = await getSettings();
  const t = await transport(s);
  const siteName = s.smtp.fromName || 'Đấu Giá Nhật';
  try {
    return await t.sendMail({
      from: { name: siteName, address: s.smtp.fromEmail },
      to,
      subject,
      html: layout(html, siteName),
      text: htmlToText(html),
    });
  } catch (err) {
    throw new HttpError(502, `Gửi email thất bại: ${err.message}`);
  }
}

// Loại thông báo được gửi kèm email cho khách (tình trạng đơn hàng, phí ship, giao hàng, nạp tiền, bị vượt giá).
export const EMAIL_NOTIFY_TYPES = new Set(['order', 'intl', 'delivery', 'journey', 'topup', 'outbid']);

/** Địa chỉ website cho link trong email chạy nền (không có req): cài đặt "Địa chỉ website" hoặc PUBLIC_URL. */
function baseSiteUrl(s) {
  const u = s.siteUrl || process.env.PUBLIC_URL || '';
  return /^https?:\/\//i.test(u) ? u.replace(/\/+$/, '') : '';
}

/**
 * Gửi email thông báo tình trạng đơn hàng cho khách (nếu admin bật, đã cấu hình SMTP và khách không tắt).
 * Trả về true nếu đã gửi. Lỗi gửi mail không làm hỏng thao tác chính.
 */
export async function sendNotificationEmail(userId, { type, title, message, link }) {
  if (!EMAIL_NOTIFY_TYPES.has(type) && type !== 'test') return false;
  const s = await getSettings();
  if (!s.orderEmailEnabled || !smtpConfigured(s)) return false;
  const u = await one('SELECT name, email, status, email_notify FROM users WHERE id = ?', [userId]);
  if (!u || u.status !== 'active' || !Number(u.email_notify)) return false;
  const site = s.smtp.fromName || 'Đấu Giá Nhật';
  const base = baseSiteUrl(s);
  const url = base ? `${base}${link && link.startsWith('/') ? link : '/orders'}` : '';
  const html = `<p>Xin chào <b>${escapeHtml(u.name)}</b>,</p>
<p style="font-size:17px"><b>${escapeHtml(title)}</b></p>
<p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>
${url ? `<p style="margin:22px 0"><a href="${escapeHtml(url)}" style="background:#e5484d;color:#fff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:bold;display:inline-block">Xem đơn hàng</a></p>` : ''}
<p style="color:#888;font-size:12px">Bạn nhận email này vì có đơn hàng tại ${escapeHtml(site)}. Có thể tắt email thông báo ở trang Tài khoản${base ? ` (${escapeHtml(base)}/account#notify)` : ''}.</p>`;
  await sendMail({ to: { name: u.name, address: u.email }, subject: `${title} – ${site}`, html });
  return true;
}

export function siteUrl(s, req) {
  if (s.siteUrl) return s.siteUrl.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

/** Tạo mã xác minh mới (vô hiệu mã cũ) và gửi email kích hoạt. */
export async function sendVerificationEmail(user, req) {
  const s = await getSettings();
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  await query("DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'verify'", [user.id]);
  await query("INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?, ?, 'verify', ?, ?)",
    [sha256(token), user.id, now + VERIFY_TTL_MS, now]);
  const link = `${siteUrl(s, req)}/verify-email?token=${token}`;
  const site = s.smtp.fromName || 'Đấu Giá Nhật';
  const vars = { name: user.name, email: user.email, link, site };
  await sendMail({
    to: { name: user.name, address: user.email },
    subject: renderTemplate(s.verifyTemplate.subject, vars),
    html: renderTemplate(s.verifyTemplate.body, vars, { html: true }),
  });
  return link;
}

// ---- Quên mật khẩu ------------------------------------------------------------------------
const RESET_TTL_MS = 60 * 60 * 1000; // link đặt lại mật khẩu có hiệu lực 1 giờ, dùng một lần

/** Tạo link đặt lại mật khẩu (vô hiệu link cũ) và gửi tới email của khách. */
export async function sendPasswordResetEmail(user, req) {
  const s = await getSettings();
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  await query("DELETE FROM email_tokens WHERE user_id = ? AND purpose = 'reset'", [user.id]);
  await query("INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?, ?, 'reset', ?, ?)",
    [sha256(token), user.id, now + RESET_TTL_MS, now]);
  const link = `${siteUrl(s, req)}/reset-password?token=${token}`;
  const site = s.smtp.fromName || 'Đấu Giá Nhật';
  await sendMail({
    to: { name: user.name, address: user.email },
    subject: `Đặt lại mật khẩu – ${site}`,
    html: `<p>Xin chào <b>${escapeHtml(user.name)}</b>,</p>
<p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản <b>${escapeHtml(user.email)}</b> tại ${escapeHtml(site)}.</p>
<p style="margin:22px 0"><a href="${escapeHtml(link)}" style="background:#e5484d;color:#fff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:bold;display:inline-block">Đặt lại mật khẩu</a></p>
<p>Link có hiệu lực trong <b>1 giờ</b> và chỉ dùng được một lần. Nếu nút không bấm được, mở link sau:<br><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>
<p style="color:#888;font-size:12px">Nếu bạn không yêu cầu, hãy bỏ qua email này – mật khẩu của bạn không thay đổi.</p>`,
  });
  return link;
}

/** Mã đặt lại mật khẩu còn hiệu lực -> trả về bản ghi (chưa dùng). */
export async function findResetToken(token) {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const row = await one("SELECT * FROM email_tokens WHERE token_hash = ? AND purpose = 'reset'", [sha256(token)]);
  if (!row || row.used_at || Number(row.expires_at) < Date.now()) return null;
  return row;
}

/** Đánh dấu đã dùng (chỉ một lần; trả về false nếu đã bị dùng song song). */
export async function useResetToken(row) {
  const r = await query("UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL", [Date.now(), row.token_hash]);
  return r.affectedRows === 1;
}

/** Kiểm tra mã trong link; hợp lệ -> kích hoạt tài khoản, trả về user. */
export async function consumeVerificationToken(token) {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const row = await one("SELECT * FROM email_tokens WHERE token_hash = ? AND purpose = 'verify'", [sha256(token)]);
  if (!row || row.used_at || Number(row.expires_at) < Date.now()) return null;
  await query('UPDATE email_tokens SET used_at = ? WHERE token_hash = ?', [Date.now(), row.token_hash]);
  await query("UPDATE users SET status = IF(status = 'unverified', 'active', status), email_verified_at = UTC_TIMESTAMP() WHERE id = ?", [row.user_id]);
  return one('SELECT * FROM users WHERE id = ?', [row.user_id]);
}

// ---- API quản trị: /api/admin/email ------------------------------------------------------

export function emailAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  r.get('/email', wrap(async (req, res) => {
    const s = await getSettings();
    res.json({
      smtp: s.smtp,
      siteUrl: s.siteUrl,
      siteUrlDetected: `${req.protocol}://${req.get('host')}`,
      emailVerifyRequired: s.emailVerifyRequired,
      orderEmailEnabled: s.orderEmailEnabled,
      verifyTemplate: s.verifyTemplate,
      configured: smtpConfigured(s),
      secretKeyConfigured: hasSecretKey(),
    });
  }));

  r.put('/email', wrap(async (req, res) => {
    const b = req.body || {};
    const by = req.user.id;
    const text = async (field, key, max, re, label) => {
      if (b[field] === undefined) return;
      const v = String(b[field]).trim().slice(0, max);
      if (v && re && !re.test(v)) throw new HttpError(400, `${label} không hợp lệ.`);
      await setSetting(key, v, by);
    };
    await text('host', 'smtp_host', 200, /^[a-z0-9.-]+$/i, 'Máy chủ SMTP');
    if (b.port !== undefined) {
      const port = Number(b.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, 'Cổng SMTP không hợp lệ.');
      await setSetting('smtp_port', port, by);
    }
    if (b.secure !== undefined) await setSetting('smtp_secure', b.secure ? '1' : '0', by);
    await text('user', 'smtp_user', 200, null, 'Tên đăng nhập');
    if (b.password !== undefined && b.password !== '') {
      if (!hasSecretKey()) throw new HttpError(400, 'Máy chủ chưa có SECRET_KEY nên không lưu được mật khẩu.');
      await setSetting('smtp_pass_enc', encrypt(String(b.password)), by);
    }
    if (b.clearPassword) await setSetting('smtp_pass_enc', '', by);
    await text('fromEmail', 'smtp_from_email', 200, /^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email người gửi');
    await text('fromName', 'smtp_from_name', 100, null, 'Tên người gửi');
    await text('siteUrl', 'site_url', 200, /^https?:\/\/[^\s/]+(\/.*)?$/i, 'Địa chỉ website');
    if (b.verifySubject !== undefined) await setSetting('verify_subject', String(b.verifySubject).slice(0, 200) || 'Kích hoạt tài khoản {{site}}', by);
    if (b.verifyBody !== undefined) {
      const body = String(b.verifyBody).slice(0, 20000);
      if (!body.includes('{{link}}')) throw new HttpError(400, 'Nội dung email phải chứa {{link}} (link kích hoạt).');
      await setSetting('verify_body', body, by);
    }
    if (b.orderEmailEnabled !== undefined) await setSetting('order_email_enabled', b.orderEmailEnabled ? '1' : '0', by);
    if (b.emailVerifyRequired !== undefined) {
      const s = await getSettings();
      if (b.emailVerifyRequired && !smtpConfigured(s)) throw new HttpError(400, 'Cần cấu hình và lưu SMTP trước khi bật xác minh email.');
      await setSetting('email_verify_required', b.emailVerifyRequired ? '1' : '0', by);
    }
    const s = await getSettings();
    res.json({ smtp: s.smtp, siteUrl: s.siteUrl, emailVerifyRequired: s.emailVerifyRequired, orderEmailEnabled: s.orderEmailEnabled, verifyTemplate: s.verifyTemplate, configured: smtpConfigured(s) });
  }));

  // Gửi email thử (mẫu xác minh với link ví dụ) tới địa chỉ admin nhập.
  r.post('/email/test', wrap(async (req, res) => {
    const to = String(req.body?.to || req.user.email).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new HttpError(400, 'Email nhận không hợp lệ.');
    const s = await getSettings();
    const site = s.smtp.fromName || 'Đấu Giá Nhật';
    const vars = { name: req.user.name, email: to, link: `${siteUrl(s, req)}/verify-email?token=EMAIL-THU`, site };
    const info = await sendMail({
      to,
      subject: `[Thử] ${renderTemplate(s.verifyTemplate.subject, vars)}`,
      html: renderTemplate(s.verifyTemplate.body, vars, { html: true }),
    });
    res.json({ ok: true, messageId: info.messageId, accepted: info.accepted });
  }));

  return r;
}
