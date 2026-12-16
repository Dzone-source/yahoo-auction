// Tự động đặt giá trên Yahoo khi quản trị viên duyệt đơn.
//
// Luồng: admin bấm "Duyệt & tự đặt giá" -> đơn vào hàng đợi (auto_status = queued) -> bộ xử lý chạy lần lượt từng đơn
// (sắp kết thúc trước) bằng tài khoản Yahoo đã lưu -> thành công: đơn chuyển "Đã đặt giá"; lỗi: đơn giữ "Chờ đặt giá"
// kèm lý do và ảnh chụp để admin xử lý tay.
import { minNextBid } from './increment.js';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { query, one, getSettings, setSetting } from './db.js';
import { HttpError, requireAdmin } from './auth.js';
import { encrypt, decrypt, hasSecretKey } from './crypto.js';
import { parseCookieInput, checkLogin, placeBid, exclusive, SCREEN_DIR, cleanupScreens, closeBrowser } from './yahoo-bot.js';
import { getItemCached } from './items.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const iso = (d) => (d ? new Date(d).toISOString() : null);
export const screenUrl = (name) => (name ? `/api/admin/screens/${encodeURIComponent(name)}` : null);

function publicAccount(a) {
  return {
    id: a.id,
    label: a.label,
    cookieCount: a.cookie_count,
    isDefault: !!a.is_default,
    enabled: !!a.enabled,
    status: a.status,
    lastCheckAt: iso(a.last_check_at),
    lastCheckMessage: a.last_check_message,
    lastUsedAt: iso(a.last_used_at),
    createdAt: iso(a.created_at),
  };
}

async function loadAccount(id) {
  const a = id
    ? await one('SELECT * FROM yahoo_accounts WHERE id = ?', [id])
    : await one('SELECT * FROM yahoo_accounts WHERE enabled = 1 ORDER BY is_default DESC, id ASC LIMIT 1');
  return a;
}

async function setAccountCheck(id, ok, message, expired = false) {
  await query(
    'UPDATE yahoo_accounts SET status = ?, last_check_at = UTC_TIMESTAMP(), last_check_message = ? WHERE id = ?',
    [ok ? 'ok' : expired ? 'expired' : 'error', String(message || '').slice(0, 500), id],
  );
}

// ---- Bộ xử lý hàng đợi -----------------------------------------------------------------

let workerTimer = null;
let busy = false;

export async function startAutoBidWorker({ intervalMs = 5000 } = {}) {
  // Đơn đang chạy dở khi máy chủ tắt: không biết đã đặt hay chưa -> để admin kiểm tra.
  await query(
    `UPDATE bid_requests SET auto_status = 'unknown', auto_finished_at = UTC_TIMESTAMP(),
       auto_message = 'Máy chủ khởi động lại trong lúc đang đặt giá. Hãy kiểm tra trên Yahoo.'
     WHERE auto_status = 'running'`,
  );
  cleanupScreens(30);
  workerTimer = setInterval(() => tick().catch((err) => console.error('auto-bid:', err)), intervalMs);
  workerTimer.unref?.();
}

export async function stopAutoBidWorker() {
  clearInterval(workerTimer);
  workerTimer = null;
  await closeBrowser();
}

export async function tick() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const job = await one("SELECT * FROM bid_requests WHERE auto_status = 'queued' ORDER BY end_time ASC, id ASC LIMIT 1");
      if (!job) return;
      await processJob(job);
    }
  } finally {
    busy = false;
  }
}

async function finishJob(job, autoStatus, message, screenshot = null, { placed = false } = {}) {
  await query(
    `UPDATE bid_requests SET auto_status = ?, auto_message = ?, auto_screenshot = COALESCE(?, auto_screenshot),
       auto_finished_at = UTC_TIMESTAMP()${placed ? ", status = 'placed', yahoo_placed_at = COALESCE(yahoo_placed_at, UTC_TIMESTAMP()), updated_at = UTC_TIMESTAMP(), updated_by = auto_requested_by" : ''}
     WHERE id = ?`,
    [autoStatus, String(message || '').slice(0, 1000), screenshot, job.id],
  );
  if (placed) {
    const { notifyOrderStatus } = await import('./bids.js');
    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [job.id]);
    if (bid) await notifyOrderStatus(bid, 'placed');
  }
}

async function processJob(job) {
  const claimed = await query(
    "UPDATE bid_requests SET auto_status = 'running', auto_started_at = UTC_TIMESTAMP(), auto_message = 'Đang đặt giá…' WHERE id = ? AND auto_status = 'queued'",
    [job.id],
  );
  if (!claimed.affectedRows) return;

  const settings = await getSettings();
  if (!settings.autoBidEnabled) return finishJob(job, 'failed', 'Tự động đặt giá đang tắt.');
  const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [job.id]);
  if (bid.status !== 'pending') return finishJob(job, 'failed', `Đơn không còn ở trạng thái chờ (hiện: ${bid.status}).`);

  const account = await loadAccount(bid.auto_account_id);
  if (!account || !account.enabled) return finishJob(job, 'failed', 'Không có tài khoản Yahoo nào đang bật.');

  // Kiểm tra phiên đấu giá trước khi mở trình duyệt.
  let item;
  try {
    item = await getItemCached(bid.auction_id, { fresh: true });
  } catch (err) {
    return finishJob(job, 'failed', `Không đọc được sản phẩm trên Yahoo: ${err.message}`);
  }
  if (item.status && item.status !== 'open') return finishJob(job, 'failed', 'Phiên đấu giá đã kết thúc.');
  if (new Date(item.endTime).getTime() - Date.now() < 60 * 1000) return finishJob(job, 'failed', 'Phiên còn dưới 1 phút, không kịp đặt giá.');
  const minBid = minNextBid(item);
  if (bid.max_bid_jpy < minBid) {
    return finishJob(job, 'failed', `Giá hiện tại ${item.price.toLocaleString('ja-JP')} ¥ đã vượt giá tối đa của khách (${bid.max_bid_jpy.toLocaleString('ja-JP')} ¥).`);
  }

  let cookies;
  try {
    cookies = JSON.parse(decrypt(account.cookies_enc));
  } catch (err) {
    return finishJob(job, 'failed', `Không giải mã được cookie tài khoản "${account.label}" (SECRET_KEY thay đổi?): ${err.message}`);
  }

  let result;
  try {
    result = await exclusive(() => placeBid({ cookies, auctionId: bid.auction_id, maxBid: bid.max_bid_jpy, dryRun: settings.autoBidDryRun }));
  } catch (err) {
    // Lỗi xảy ra giữa chừng: không biết đã bấm đặt giá chưa -> để admin kiểm tra, không thử lại.
    return finishJob(job, 'unknown', `Lỗi trình duyệt: ${err.message.split('\n')[0]}. Hãy kiểm tra trên Yahoo trước khi đặt lại.`);
  }
  await query('UPDATE yahoo_accounts SET last_used_at = UTC_TIMESTAMP() WHERE id = ?', [account.id]);
  if (result.loginExpired) await setAccountCheck(account.id, false, result.message, true);

  const label = `[${account.label}] ${result.message}`;
  if (result.result === 'success') return finishJob(job, 'success', label, result.screenshot, { placed: true });
  return finishJob(job, result.result === 'dry_run' ? 'dry_run' : result.result === 'unknown' ? 'unknown' : 'failed', label, result.screenshot);
}

// ---- API quản trị ---------------------------------------------------------------------

export function autoBidAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  r.get('/yahoo-accounts', wrap(async (_req, res) => {
    const rows = await query('SELECT * FROM yahoo_accounts ORDER BY is_default DESC, id ASC');
    const s = await getSettings();
    const queue = await one("SELECT COALESCE(SUM(auto_status = 'queued'), 0) AS queued, COALESCE(SUM(auto_status = 'running'), 0) AS running FROM bid_requests");
    res.json({
      accounts: rows.map(publicAccount),
      secretKeyConfigured: hasSecretKey(),
      autoBidEnabled: s.autoBidEnabled,
      autoBidDryRun: s.autoBidDryRun,
      queue: { queued: Number(queue.queued), running: Number(queue.running) },
    });
  }));

  r.post('/yahoo-accounts', wrap(async (req, res) => {
    if (!hasSecretKey()) throw new HttpError(400, 'Máy chủ chưa có SECRET_KEY nên không lưu được cookie. Chạy lại deploy/install.sh để tự tạo.');
    const label = String(req.body?.label || '').trim().slice(0, 100) || 'Tài khoản Yahoo';
    const cookies = parseCookieInput(req.body?.cookies);
    const count = Number((await one('SELECT COUNT(*) AS n FROM yahoo_accounts')).n);
    const ins = await query(
      'INSERT INTO yahoo_accounts (label, cookies_enc, cookie_count, is_default, enabled, created_at) VALUES (?, ?, ?, ?, 1, UTC_TIMESTAMP())',
      [label, encrypt(JSON.stringify(cookies)), cookies.length, count === 0 ? 1 : 0],
    );
    res.status(201).json({ account: publicAccount(await one('SELECT * FROM yahoo_accounts WHERE id = ?', [ins.insertId])) });
  }));

  r.patch('/yahoo-accounts/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const a = await one('SELECT * FROM yahoo_accounts WHERE id = ?', [id]);
    if (!a) throw new HttpError(404, 'Không tìm thấy tài khoản.');
    const body = req.body || {};
    if (body.label !== undefined) await query('UPDATE yahoo_accounts SET label = ? WHERE id = ?', [String(body.label).trim().slice(0, 100) || a.label, id]);
    if (body.enabled !== undefined) await query('UPDATE yahoo_accounts SET enabled = ? WHERE id = ?', [body.enabled ? 1 : 0, id]);
    if (body.cookies) {
      if (!hasSecretKey()) throw new HttpError(400, 'Máy chủ chưa có SECRET_KEY.');
      const cookies = parseCookieInput(body.cookies);
      await query("UPDATE yahoo_accounts SET cookies_enc = ?, cookie_count = ?, status = 'unknown', last_check_message = NULL WHERE id = ?",
        [encrypt(JSON.stringify(cookies)), cookies.length, id]);
    }
    if (body.isDefault) {
      await query('UPDATE yahoo_accounts SET is_default = (id = ?)', [id]);
    }
    res.json({ account: publicAccount(await one('SELECT * FROM yahoo_accounts WHERE id = ?', [id])) });
  }));

  r.delete('/yahoo-accounts/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const busyRow = await one("SELECT id FROM bid_requests WHERE auto_account_id = ? AND auto_status IN ('queued','running') LIMIT 1", [id]);
    if (busyRow) throw new HttpError(400, `Tài khoản đang được dùng cho đơn #${busyRow.id} trong hàng đợi.`);
    await query('DELETE FROM yahoo_accounts WHERE id = ?', [id]);
    const def = await one('SELECT id FROM yahoo_accounts WHERE is_default = 1 LIMIT 1');
    if (!def) await query('UPDATE yahoo_accounts SET is_default = 1 ORDER BY id LIMIT 1');
    res.json({ ok: true });
  }));

  // Kiểm tra cookie còn đăng nhập được không (mở trình duyệt thật, mất ~10–30 giây).
  r.post('/yahoo-accounts/:id/check', wrap(async (req, res) => {
    const a = await one('SELECT * FROM yahoo_accounts WHERE id = ?', [Number(req.params.id)]);
    if (!a) throw new HttpError(404, 'Không tìm thấy tài khoản.');
    let result;
    try {
      const cookies = JSON.parse(decrypt(a.cookies_enc));
      result = await exclusive(() => checkLogin(cookies));
    } catch (err) {
      result = { loggedIn: false, message: `Lỗi: ${err.message.split('\n')[0]}`, screenshot: null, error: true };
    }
    await setAccountCheck(a.id, result.loggedIn, result.message, !result.loggedIn && !result.error);
    res.json({
      account: publicAccount(await one('SELECT * FROM yahoo_accounts WHERE id = ?', [a.id])),
      loggedIn: result.loggedIn,
      message: result.message,
      screenshotUrl: screenUrl(result.screenshot),
    });
  }));

  r.put('/auto-bid/settings', wrap(async (req, res) => {
    if (req.body?.enabled !== undefined) await setSetting('auto_bid_enabled', req.body.enabled ? '1' : '0', req.user.id);
    if (req.body?.dryRun !== undefined) await setSetting('auto_bid_dry_run', req.body.dryRun ? '1' : '0', req.user.id);
    const s = await getSettings();
    res.json({ autoBidEnabled: s.autoBidEnabled, autoBidDryRun: s.autoBidDryRun });
  }));

  // Duyệt và đưa vào hàng đợi tự đặt giá: một đơn ({ ids: [id] }) hoặc nhiều đơn.
  r.post('/bids/auto', wrap(async (req, res) => {
    const s = await getSettings();
    if (!s.autoBidEnabled) throw new HttpError(400, 'Tự động đặt giá đang tắt (bật trong mục Tài khoản Yahoo).');
    const accountId = req.body?.accountId ? Number(req.body.accountId) : null;
    const account = await loadAccount(accountId);
    if (!account || !account.enabled) throw new HttpError(400, 'Chưa có tài khoản Yahoo nào đang bật. Thêm ở mục Tài khoản Yahoo.');
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
    if (!ids.length) throw new HttpError(400, 'Chưa chọn đơn nào.');
    const result = await query(
      `UPDATE bid_requests SET auto_status = 'queued', auto_account_id = ?, auto_requested_by = ?, auto_message = 'Đang chờ đến lượt…',
         auto_started_at = NULL, auto_finished_at = NULL
       WHERE status = 'pending' AND auction_id NOT LIKE 'fm-%' AND auto_status NOT IN ('queued','running') AND id IN (${ids.map(() => '?').join(',')})`,
      [account.id, req.user.id, ...ids],
    );
    setImmediate(() => tick().catch((err) => console.error('auto-bid:', err)));
    res.json({ queued: result.affectedRows, skipped: ids.length - result.affectedRows, account: publicAccount(account) });
  }));

  // Bỏ trạng thái tự động (sau khi admin đã kiểm tra/xử lý tay đơn lỗi).
  r.post('/bids/:id/auto-reset', wrap(async (req, res) => {
    const r2 = await query(
      "UPDATE bid_requests SET auto_status = 'none', auto_message = NULL WHERE id = ? AND auto_status IN ('failed','unknown','dry_run','success')",
      [Number(req.params.id)],
    );
    if (!r2.affectedRows) throw new HttpError(400, 'Đơn đang trong hàng đợi hoặc chưa tự động lần nào.');
    res.json({ ok: true });
  }));

  // Ảnh chụp màn hình của trình duyệt tự động.
  r.get('/screens/:name', (req, res) => {
    const name = String(req.params.name);
    if (!/^[\w.-]+\.png$/.test(name)) return res.status(400).end();
    const file = path.join(SCREEN_DIR, name);
    if (!fs.existsSync(file)) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(file);
  });

  return r;
}
