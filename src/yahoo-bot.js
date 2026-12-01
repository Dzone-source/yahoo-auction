// Điều khiển trình duyệt Chromium để thao tác trên Yahoo! Auctions bằng tài khoản của quản trị viên:
//   - checkLogin: kiểm tra cookie đăng nhập còn hiệu lực.
//   - placeBid:   mở trang sản phẩm, bấm 入札する, nhập giá tối đa, xác nhận.
//
// Nguyên tắc an toàn:
//   - Không lách bảo mật của Yahoo (CAPTCHA, xác minh SMS, giả trình duyệt). Gặp các bước đó -> báo lỗi để người làm.
//   - Bấm nút đặt giá cuối cùng tối đa MỘT lần. Đã bấm mà không thấy thông báo thành công -> "unknown",
//     không tự thử lại (tránh đặt giá hai lần).
//   - Chế độ thử (dryRun): dừng ngay trước nút đặt giá cuối cùng.
//   - Mỗi lần chạy đều chụp ảnh màn hình để quản trị viên kiểm tra.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

export const yahooBase = () => (process.env.YAHOO_BASE_URL || 'https://auctions.yahoo.co.jp').replace(/\/+$/, '');
export const SCREEN_DIR = process.env.SCREENSHOT_DIR || path.join(process.cwd(), 'data', 'screens');
const NAV_TIMEOUT = 45000;

const RE_SUCCESS = /入札を受け付けました|入札しました|入札が完了|入札を完了|あなたが(現在の)?最高額入札者|最高額入札者です|落札しました/;
const RE_ERROR = /入札できません|入札することができません|入札できませんでした|エラーが発生|ログインしてください|本人確認|認証が必要|入札額.{0,20}(不足|低|以上)|現在価格.{0,10}以上|入札単位|お取引できません|入札制限|評価.{0,10}制限|終了しました|オークションは終了/;
const RE_CHALLENGE = /captcha|画像認証|ロボットではありません|SMS|確認コード|ワンタイム/i;
const RE_NEXT = /確認する|確認|次へ|入札する|同意して入札|上記に同意/;
const RE_FINAL = /入札する|同意して入札/;
const RE_CANCEL = /キャンセル|閉じる|戻る|やめる|修正/;

// ---- Cookie -------------------------------------------------------------------------

function normSameSite(v) {
  const s = String(v || '').toLowerCase();
  if (s === 'no_restriction' || s === 'none') return 'None';
  if (s === 'strict') return 'Strict';
  return 'Lax';
}

function allowedCookieDomain(domain) {
  const d = String(domain || '').replace(/^\./, '').toLowerCase();
  if (d === 'yahoo.co.jp' || d.endsWith('.yahoo.co.jp')) return true;
  // Cho phép máy chủ giả lập khi chạy test (YAHOO_BASE_URL).
  if (process.env.YAHOO_BASE_URL) return d === new URL(process.env.YAHOO_BASE_URL).hostname;
  return false;
}

/**
 * Nhận cookie dạng JSON (xuất từ tiện ích "Cookie-Editor"/"EditThisCookie") hoặc chuỗi "a=1; b=2".
 * Chỉ giữ cookie của *.yahoo.co.jp.
 */
export function parseCookieInput(input) {
  const s = String(input || '').trim();
  if (!s) throw Object.assign(new Error('Chưa nhập cookie.'), { status: 400 });
  let cookies;
  if (s.startsWith('[') || s.startsWith('{')) {
    let arr;
    try {
      arr = JSON.parse(s);
    } catch {
      throw Object.assign(new Error('Cookie JSON không hợp lệ.'), { status: 400 });
    }
    if (!Array.isArray(arr)) arr = arr.cookies || [arr];
    cookies = arr
      .filter((c) => c && c.name && c.value !== undefined)
      .map((c) => {
        const sameSite = normSameSite(c.sameSite);
        const exp = Number(c.expirationDate ?? c.expires ?? -1);
        return {
          name: String(c.name),
          value: String(c.value),
          domain: c.domain || '.yahoo.co.jp',
          path: c.path || '/',
          expires: Number.isFinite(exp) && exp > 0 ? Math.floor(exp) : -1,
          httpOnly: !!c.httpOnly,
          secure: sameSite === 'None' ? true : !!c.secure,
          sameSite,
        };
      });
  } else {
    const fallbackDomain = process.env.YAHOO_BASE_URL ? new URL(process.env.YAHOO_BASE_URL).hostname : '.yahoo.co.jp';
    cookies = s
      .replace(/^cookie:\s*/i, '')
      .split(';')
      .map((p) => p.trim())
      .filter((p) => p.includes('='))
      .map((p) => {
        const i = p.indexOf('=');
        return {
          name: p.slice(0, i).trim(), value: p.slice(i + 1).trim(), domain: fallbackDomain, path: '/',
          expires: -1, httpOnly: false, secure: !process.env.YAHOO_BASE_URL, sameSite: 'Lax',
        };
      })
      .filter((c) => c.name);
  }
  cookies = cookies.filter((c) => allowedCookieDomain(c.domain));
  if (!cookies.length) {
    throw Object.assign(new Error('Không tìm thấy cookie nào của yahoo.co.jp. Hãy xuất cookie khi đang mở trang auctions.yahoo.co.jp.'), { status: 400 });
  }
  return cookies;
}

// ---- Trình duyệt ---------------------------------------------------------------------

let browserPromise = null;
let idleTimer = null;

export function launchOptions() {
  const opts = { headless: true, args: ['--disable-dev-shm-usage'] };
  if (process.env.CHROMIUM_PATH) opts.executablePath = process.env.CHROMIUM_PATH;
  if (process.getuid?.() === 0) opts.args.push('--no-sandbox');
  return opts;
}

export async function getBrowser() {
  clearTimeout(idleTimer);
  if (!browserPromise) {
    browserPromise = chromium.launch(launchOptions()).catch((err) => {
      browserPromise = null;
      throw Object.assign(new Error(`Không khởi động được trình duyệt Chromium: ${err.message.split('\n')[0]}`), { status: 500 });
    });
  }
  const b = await browserPromise;
  if (!b.isConnected()) {
    browserPromise = null;
    return getBrowser();
  }
  return b;
}

// Đóng trình duyệt khi rảnh 3 phút để tiết kiệm RAM.
export function scheduleIdleClose() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => closeBrowser().catch(() => {}), 3 * 60 * 1000);
  idleTimer.unref?.();
}

export async function closeBrowser() {
  clearTimeout(idleTimer);
  const p = browserPromise;
  browserPromise = null;
  if (p) await (await p).close().catch(() => {});
}

// Mỗi thời điểm chỉ một thao tác dùng trình duyệt (tránh đặt giá chồng chéo và tốn RAM).
let lock = Promise.resolve();
export function exclusive(fn) {
  const run = lock.then(fn, fn);
  lock = run.catch(() => {});
  return run;
}

async function withPage(cookies, fn) {
  const browser = await getBrowser();
  const ctx = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', viewport: { width: 1280, height: 900 } });
  try {
    await ctx.addCookies(cookies);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(NAV_TIMEOUT);
    return await fn(page, ctx);
  } finally {
    await ctx.close().catch(() => {});
    scheduleIdleClose();
  }
}

async function screenshot(page, tag) {
  try {
    fs.mkdirSync(SCREEN_DIR, { recursive: true });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${tag}-${crypto.randomBytes(3).toString('hex')}.png`;
    await page.screenshot({ path: path.join(SCREEN_DIR, name), fullPage: false });
    return name;
  } catch {
    return null;
  }
}

/** Xóa ảnh chụp cũ hơn `days` ngày. */
export function cleanupScreens(days = 30) {
  try {
    const cutoff = Date.now() - days * 86400e3;
    for (const f of fs.readdirSync(SCREEN_DIR)) {
      const full = path.join(SCREEN_DIR, f);
      if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
    }
  } catch {
    /* thư mục chưa có */
  }
}

export const isLoginUrl = (u) => {
  try {
    const url = new URL(u);
    return url.hostname.startsWith('login.') || url.pathname.startsWith('/login') || url.pathname.includes('/config/login');
  } catch {
    return false;
  }
};

const shortText = (t, n = 300) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);

// ---- Kiểm tra đăng nhập ---------------------------------------------------------------

export async function checkLogin(cookies) {
  return withPage(cookies, async (page) => {
    await page.goto(`${yahooBase()}/user/jp/show/mystatus`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const loggedIn = !isLoginUrl(page.url());
    const title = shortText(await page.title(), 120);
    const shot = await screenshot(page, loggedIn ? 'login-ok' : 'login-expired');
    return {
      loggedIn,
      message: loggedIn ? `Đăng nhập hợp lệ (${title || page.url()})` : 'Cookie hết hạn hoặc không hợp lệ: Yahoo chuyển sang trang đăng nhập.',
      screenshot: shot,
    };
  });
}

// ---- Đặt giá ----------------------------------------------------------------------------

/**
 * Đặt giá tối đa maxBid (¥) cho auctionId.
 * Trả về { result: 'success'|'failed'|'unknown'|'dry_run', message, screenshot, loginExpired? }.
 */
export async function placeBid({ cookies, auctionId, maxBid, dryRun = true }) {
  if (!/^[a-z]?\d{8,12}$/i.test(String(auctionId))) throw new Error('Mã sản phẩm không hợp lệ.');
  const amount = String(Math.floor(Number(maxBid)));
  return withPage(cookies, async (page) => {
    const steps = [];
    const done = async (result, message, extra = {}) => {
      const shot = await screenshot(page, `bid-${auctionId}-${result}`);
      return { result, message: `${message}${steps.length ? ` [${steps.join(' → ')}]` : ''}`.slice(0, 1000), screenshot: shot, ...extra };
    };

    await page.goto(`${yahooBase()}/jp/auction/${auctionId}`, { waitUntil: 'domcontentloaded' });
    if (isLoginUrl(page.url())) return done('failed', 'Phiên đăng nhập Yahoo đã hết hạn.', { loginExpired: true });
    steps.push('mở trang');

    // Nút 入札する chính trên trang.
    const mainBtn = page.getByRole('button', { name: /^\s*入札する\s*$/ }).first();
    try {
      await mainBtn.waitFor({ state: 'visible', timeout: 20000 });
    } catch {
      const body = shortText(await page.locator('body').innerText().catch(() => ''), 2000);
      if (RE_ERROR.test(body)) return done('failed', `Yahoo báo: ${shortText(body.match(RE_ERROR)?.[0])}`);
      return done('failed', 'Không tìm thấy nút 入札する trên trang (phiên đã kết thúc hoặc giao diện Yahoo đã thay đổi).');
    }
    for (let i = 0; i < 20 && !(await mainBtn.isEnabled()); i++) await page.waitForTimeout(500);
    if (!(await mainBtn.isEnabled())) {
      return done('failed', 'Nút 入札する đang bị vô hiệu: có thể chưa đăng nhập, tài khoản bị hạn chế, hoặc Yahoo chặn đặt giá từ IP nước ngoài.');
    }
    await mainBtn.click();
    steps.push('bấm 入札する');

    let filled = false;
    let finalClicked = false;
    for (let round = 0; round < 8; round++) {
      await page.waitForTimeout(1500);
      if (isLoginUrl(page.url())) return done('failed', 'Yahoo yêu cầu đăng nhập lại.', { loginExpired: true });

      const dialogs = page.locator('[role="dialog"]:visible, [aria-modal="true"]:visible');
      const inDialog = (await dialogs.count()) > 0;
      const scope = inDialog ? dialogs.last() : page.locator('body');
      const text = await scope.innerText().catch(() => '');

      if (RE_SUCCESS.test(text)) {
        if (!finalClicked) steps.push('thấy thông báo thành công');
        return done('success', `Đã đặt giá tối đa ${Number(amount).toLocaleString('ja-JP')} ¥: ${shortText(text.match(RE_SUCCESS)?.[0])}`);
      }
      if (RE_CHALLENGE.test(text)) {
        return done(finalClicked ? 'unknown' : 'failed', 'Yahoo yêu cầu xác minh (CAPTCHA/SMS). Hãy đặt giá thủ công và đăng nhập lại tài khoản Yahoo.');
      }
      if (RE_ERROR.test(text)) {
        return done('failed', `Yahoo báo: ${shortText(text.match(RE_ERROR)?.[0])} — ${shortText(text, 200)}`);
      }

      // Ô nhập giá.
      const input = scope
        .locator('input[type="number"]:visible, input[type="tel"]:visible, input[inputmode="numeric"]:visible, input[name*="price" i]:visible, input[name*="bid" i]:visible')
        .first();
      const hasInput = (await input.count()) > 0 && (await input.isEditable().catch(() => false));
      if (hasInput && (await input.inputValue()) !== amount) {
        await input.fill(amount);
        if ((await input.inputValue()).replace(/[^\d]/g, '') !== amount) {
          return done('failed', 'Không nhập được giá vào ô 入札金額.');
        }
        filled = true;
        steps.push(`nhập ${amount}`);
      } else if (hasInput) {
        filled = true;
      }

      // Hộp thoại chưa hiện và vẫn ở trang sản phẩm: chờ thêm, không bấm lại nút 入札する trên trang.
      const onItemPage = new URL(page.url()).pathname.startsWith(`/jp/auction/${auctionId}`);
      if (!inDialog && !hasInput && onItemPage && !finalClicked) continue;

      // Ô đồng ý điều khoản (nếu có).
      const boxes = scope.locator('input[type="checkbox"]:visible');
      for (let i = 0; i < (await boxes.count()); i++) {
        const box = boxes.nth(i);
        if (!(await box.isChecked())) {
          await box.check().catch(() => {});
          steps.push('đánh dấu đồng ý');
        }
      }

      // Chọn nút để bấm tiếp.
      const buttons = scope.locator('button:visible, input[type="submit"]:visible');
      let target = null;
      let targetText = '';
      for (let i = (await buttons.count()) - 1; i >= 0; i--) {
        const b = buttons.nth(i);
        const t = shortText((await b.innerText().catch(() => '')) || (await b.getAttribute('value')) || '', 40);
        if (!t || RE_CANCEL.test(t) || !RE_NEXT.test(t) || !(await b.isEnabled())) continue;
        target = b;
        targetText = t;
        break;
      }
      if (!target) break;

      // Nút "入札する"/"同意して入札" sau khi đã nhập giá (hoặc ở màn hình xác nhận không còn ô nhập) là bước cuối.
      const isFinal = RE_FINAL.test(targetText) && (filled || !hasInput);
      if (isFinal && finalClicked) {
        return done('unknown', 'Đã bấm nút đặt giá cuối nhưng Yahoo vẫn hiện nút 入札する; không bấm lại để tránh đặt hai lần. Hãy kiểm tra trên Yahoo.');
      }
      if (isFinal && dryRun) {
        steps.push(`dừng trước nút "${targetText}"`);
        return done('dry_run', `Chế độ thử: đã tới bước xác nhận cuối với giá ${Number(amount).toLocaleString('ja-JP')} ¥, KHÔNG bấm đặt giá.`);
      }
      if (isFinal && !filled && hasInput) return done('failed', 'Chưa nhập được giá trước khi xác nhận.');
      await target.click();
      steps.push(`bấm "${targetText}"`);
      if (isFinal) finalClicked = true;
    }

    if (finalClicked) {
      await page.waitForTimeout(2000);
      const text = await page.locator('body').innerText().catch(() => '');
      if (RE_SUCCESS.test(text)) return done('success', `Đã đặt giá tối đa ${Number(amount).toLocaleString('ja-JP')} ¥.`);
      return done('unknown', 'Đã bấm đặt giá nhưng không thấy thông báo thành công. Hãy kiểm tra trên Yahoo (My オク → 入札中).');
    }
    return done('failed', 'Không đi hết được các bước đặt giá (giao diện Yahoo có thể đã thay đổi).');
  });
}
