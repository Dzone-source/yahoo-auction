// Đăng nhập Yahoo bằng "trình duyệt từ xa": máy chủ mở một Chromium riêng vào trang đăng nhập Yahoo! JAPAN,
// admin nhìn màn hình (ảnh chụp liên tục) và bấm/gõ như bình thường – kể cả mã SMS, CAPTCHA (do admin tự làm).
// Đăng nhập xong thì lưu cookie của phiên (mã hóa) vào tài khoản Yahoo. Website không lưu mật khẩu.
import crypto from 'node:crypto';
import express from 'express';
import { chromium } from 'playwright-core';
import { query, one } from './db.js';
import { HttpError, requireAdmin } from './auth.js';
import { encrypt, hasSecretKey } from './crypto.js';
import { launchOptions, yahooBase, isLoginUrl, exclusive, checkLogin } from './yahoo-bot.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const VIEW = { width: 1000, height: 720 };
const IDLE_MS = 10 * 60 * 1000;
const KEYS = new Set(['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

const loginUrl = () => process.env.YAHOO_LOGIN_URL
  || `https://login.yahoo.co.jp/config/login?.src=auc&.done=${encodeURIComponent(`${yahooBase()}/`)}`;

// Chỉ cho trình duyệt tải tài nguyên của Yahoo (và reCAPTCHA khi Yahoo yêu cầu) – không dùng làm trình duyệt tự do,
// không vào được mạng nội bộ của máy chủ.
export function allowedHost(host) {
  const h = String(host || '').toLowerCase();
  const allow = ['yahoo.co.jp', 'yimg.jp', 'yahoo.net', 'yahooapis.jp', 'yahoo.com', 'google.com', 'gstatic.com', 'recaptcha.net'];
  if (process.env.YAHOO_BASE_URL) allow.push(new URL(process.env.YAHOO_BASE_URL).hostname);
  if (process.env.YAHOO_LOGIN_URL) allow.push(new URL(process.env.YAHOO_LOGIN_URL).hostname);
  return allow.some((d) => h === d || h.endsWith(`.${d}`));
}
const isYahooCookie = (c) => {
  const d = String(c.domain || '').replace(/^\./, '');
  if (process.env.YAHOO_BASE_URL && d === new URL(process.env.YAHOO_BASE_URL).hostname) return true;
  return d === 'yahoo.co.jp' || d.endsWith('.yahoo.co.jp');
};

let session = null; // { id, userId, browser, ctx, page, lastAt, accountId, label }

async function closeSession() {
  const s = session;
  session = null;
  if (s) await s.browser.close().catch(() => {});
}

// Tự đóng khi bỏ dở quá 10 phút.
const idleTimer = setInterval(() => {
  if (session && Date.now() - session.lastAt > IDLE_MS) closeSession();
}, 30 * 1000);
idleTimer.unref?.();

function mine(req) {
  if (!session || session.id !== req.params.id) throw new HttpError(404, 'Phiên đăng nhập đã đóng (hết 10 phút không thao tác?). Hãy mở lại.');
  if (session.userId !== req.user.id) throw new HttpError(403, 'Phiên này do quản trị viên khác đang dùng.');
  session.lastAt = Date.now();
  return session;
}

async function state(s) {
  let title = '';
  try {
    title = await s.page.title();
  } catch {
    /* đang chuyển trang */
  }
  const url = s.page.url();
  return { id: s.id, url, title, onLoginPage: isLoginUrl(url), width: VIEW.width, height: VIEW.height };
}

export function remoteLoginRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  // Mở trình duyệt vào trang đăng nhập Yahoo. accountId: đăng nhập lại cho tài khoản có sẵn; label: tạo tài khoản mới.
  r.post('/yahoo-login/start', wrap(async (req, res) => {
    if (!hasSecretKey()) throw new HttpError(400, 'Máy chủ chưa có SECRET_KEY nên không lưu được đăng nhập. Chạy lại deploy/update.sh.');
    const accountId = req.body?.accountId ? Number(req.body.accountId) : null;
    if (accountId && !(await one('SELECT id FROM yahoo_accounts WHERE id = ?', [accountId]))) throw new HttpError(404, 'Không tìm thấy tài khoản.');
    if (session && session.userId !== req.user.id && Date.now() - session.lastAt < IDLE_MS) {
      throw new HttpError(409, 'Một quản trị viên khác đang đăng nhập Yahoo. Thử lại sau ít phút.');
    }
    await closeSession();
    const browser = await chromium.launch(launchOptions()).catch((err) => {
      throw new HttpError(500, `Không khởi động được trình duyệt: ${err.message.split('\n')[0]}`);
    });
    const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', viewport: VIEW });
    await ctx.route('**/*', (route) => {
      let host = '';
      try {
        host = new URL(route.request().url()).hostname;
      } catch {
        /* url lạ */
      }
      const u = route.request().url();
      if (u.startsWith('data:') || u.startsWith('blob:') || allowedHost(host)) return route.continue();
      return route.abort('blockedbyclient');
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    session = {
      id: crypto.randomBytes(12).toString('base64url'), userId: req.user.id, browser, ctx, page, lastAt: Date.now(),
      accountId, label: String(req.body?.label || '').trim().slice(0, 100) || 'Tài khoản Yahoo',
    };
    await page.goto(loginUrl(), { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    res.json(await state(session));
  }));

  // Ảnh màn hình hiện tại (JPEG).
  r.get('/yahoo-login/:id/screen', wrap(async (req, res) => {
    const s = mine(req);
    const img = await s.page.screenshot({ type: 'jpeg', quality: 70 }).catch(() => null);
    if (!img) throw new HttpError(503, 'Trang đang tải…');
    res.set('cache-control', 'no-store');
    res.set('x-page-url', encodeURI(s.page.url()));
    res.type('image/jpeg').send(img);
  }));

  r.get('/yahoo-login/:id', wrap(async (req, res) => res.json(await state(mine(req)))));

  // Thao tác: bấm, gõ chữ, phím đặc biệt, cuộn, quay lại, tải lại.
  r.post('/yahoo-login/:id/input', wrap(async (req, res) => {
    const s = mine(req);
    const b = req.body || {};
    const { page } = s;
    if (b.type === 'click') {
      const x = Number(b.x);
      const y = Number(b.y);
      if (!(x >= 0 && x <= VIEW.width && y >= 0 && y <= VIEW.height)) throw new HttpError(400, 'Vị trí bấm không hợp lệ.');
      await page.mouse.click(x, y);
    } else if (b.type === 'type') {
      const text = String(b.text ?? '');
      if (!text || text.length > 500) throw new HttpError(400, 'Nội dung gõ không hợp lệ.');
      await page.keyboard.type(text, { delay: 20 });
    } else if (b.type === 'key') {
      if (!KEYS.has(b.key)) throw new HttpError(400, 'Phím không hỗ trợ.');
      await page.keyboard.press(b.key);
    } else if (b.type === 'scroll') {
      await page.mouse.wheel(0, Math.max(-2000, Math.min(2000, Number(b.dy) || 0)));
    } else if (b.type === 'back') {
      await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
    } else if (b.type === 'reload') {
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    } else if (b.type === 'home') {
      await page.goto(loginUrl(), { waitUntil: 'domcontentloaded' }).catch(() => {});
    } else {
      throw new HttpError(400, 'Thao tác không hỗ trợ.');
    }
    await page.waitForTimeout(250);
    res.json(await state(s));
  }));

  // Lưu đăng nhập: lấy cookie Yahoo của phiên, kiểm tra lại bằng trình duyệt tự đặt giá, mã hóa và lưu.
  r.post('/yahoo-login/:id/save', wrap(async (req, res) => {
    const s = mine(req);
    const cookies = (await s.ctx.cookies()).filter(isYahooCookie);
    if (!cookies.length) throw new HttpError(400, 'Chưa có cookie Yahoo – bạn đã đăng nhập xong chưa?');
    let check;
    try {
      check = await exclusive(() => checkLogin(cookies));
    } catch (err) {
      check = { loggedIn: false, message: `Không kiểm tra được: ${err.message.split('\n')[0]}`, error: true };
    }
    if (!check.loggedIn && !check.error) {
      throw new HttpError(400, 'Yahoo chưa ghi nhận đăng nhập (vẫn chuyển về trang đăng nhập). Hãy đăng nhập xong rồi bấm Lưu lại.');
    }
    const enc = encrypt(JSON.stringify(cookies));
    let id = s.accountId;
    if (id) {
      await query("UPDATE yahoo_accounts SET cookies_enc = ?, cookie_count = ?, status = ?, last_check_at = UTC_TIMESTAMP(), last_check_message = ? WHERE id = ?",
        [enc, cookies.length, check.loggedIn ? 'ok' : 'unknown', String(check.message).slice(0, 500), id]);
    } else {
      const count = Number((await one('SELECT COUNT(*) AS n FROM yahoo_accounts')).n);
      ({ insertId: id } = await query(
        "INSERT INTO yahoo_accounts (label, cookies_enc, cookie_count, is_default, enabled, status, last_check_at, last_check_message, created_at) VALUES (?, ?, ?, ?, 1, ?, UTC_TIMESTAMP(), ?, UTC_TIMESTAMP())",
        [s.label, enc, cookies.length, count === 0 ? 1 : 0, check.loggedIn ? 'ok' : 'unknown', String(check.message).slice(0, 500)],
      ));
    }
    await closeSession();
    res.json({ ok: true, accountId: id, loggedIn: check.loggedIn, message: check.message, cookieCount: cookies.length });
  }));

  r.post('/yahoo-login/:id/close', wrap(async (req, res) => {
    if (session && session.id === req.params.id && session.userId === req.user.id) await closeSession();
    res.json({ ok: true });
  }));

  return r;
}

export const closeRemoteLogin = closeSession;
