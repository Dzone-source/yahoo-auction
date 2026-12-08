// Thông báo cho khách (hiện popup trên website) và bộ theo dõi "bị vượt giá":
// định kỳ so giá hiện tại trên Yahoo với giá tối đa của các đơn đang xử lý; giá vượt -> báo khách một lần
// (báo lại nếu khách nâng giá rồi lại bị vượt).
import { sendNotificationEmail } from './mailer.js';
import { sendPush } from './push.js';
import express from 'express';
import { query, one, getSettings } from './db.js';
import { HttpError, requireUser } from './auth.js';
import { liveInfo, PRICE_SYNC_MS } from './items.js';
import { sendAdminTelegram } from './telegram.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const yen = (n) => `${Number(n).toLocaleString('ja-JP')} ¥`;
const withTax = (jpy, pct) => (Number(pct) > 0 ? Math.floor((Number(jpy) * (100 + Number(pct))) / 100) : Number(jpy));

// Gửi email lần lượt (tránh mở quá nhiều kết nối SMTP cùng lúc).
let emailQueue = Promise.resolve();
/** Chờ các email đang gửi xong (dùng trong kiểm thử). */
export const flushEmails = () => emailQueue;

export async function createNotification(userId, { type, bidId = null, title, message, link = null }) {
  const r = await query(
    'INSERT INTO notifications (user_id, type, bid_id, title, message, link, created_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
    [userId, type, bidId, String(title).slice(0, 200), String(message).slice(0, 1000), link],
  );
  // Đẩy thông báo tới trình duyệt của khách (kể cả khi không mở website).
  await sendPush(userId, { title, body: message, url: link || '/orders', tag: `n-${r.insertId}` });
  // Email cho khách về tình trạng đơn hàng: chạy nền, lỗi SMTP không ảnh hưởng thao tác.
  emailQueue = emailQueue.then(() => sendNotificationEmail(userId, { type, title, message, link }))
    .catch((err) => console.error('notify-email:', err.message));
  return r.insertId;
}

/** Gửi thông báo tới mọi quản trị viên đang hoạt động (hiện trong trang quản trị + đẩy tới trình duyệt). */
export async function notifyAdmins({ type, title, message, link = '/admin', bidId = null }) {
  const admins = await query("SELECT id FROM users WHERE role = 'admin' AND status = 'active'");
  for (const a of admins) {
    await createNotification(a.id, { type, bidId, title, message, link }).catch((err) => console.error('notify-admin:', err.message));
  }
  // Bot Telegram của admin (nếu đã bật): gửi một tin cho mỗi sự kiện, chạy nền.
  sendAdminTelegram({ title, message, link });
  return admins.length;
}

function publicNotification(n) {
  return { id: n.id, type: n.type, bidId: n.bid_id, title: n.title, message: n.message, link: n.link, createdAt: iso(n.created_at), read: !!n.read_at };
}

// ---- Theo dõi bị vượt giá ----------------------------------------------------------------

/** Kiểm tra một lượt; trả về số thông báo đã tạo. */
export async function checkOutbids({ fresh = false } = {}) {
  const rows = await query(
    `SELECT id, user_id, auction_id, title, title_vi, max_bid_jpy, outbid_price_jpy, tax_percent FROM bid_requests
     WHERE status IN ('pending','placed') AND (end_time IS NULL OR end_time > UTC_TIMESTAMP())
     ORDER BY end_time ASC LIMIT 500`,
  );
  if (!rows.length) return 0;
  const live = await liveInfo(rows.map((r) => r.auction_id), { fresh });
  let created = 0;
  for (const r of rows) {
    const l = live.get(r.auction_id);
    // Đồng bộ mức thuế của đơn theo Yahoo (người bán có thể đổi; ước tính của khách luôn khớp giá thực).
    if (l && Number.isFinite(l.taxPercent) && Number(r.tax_percent) !== l.taxPercent) {
      await query('UPDATE bid_requests SET tax_percent = ? WHERE id = ?', [l.taxPercent, r.id]);
    }
    if (!l || (l.status && l.status !== 'open')) continue;
    if (!(l.price > r.max_bid_jpy)) continue;
    const first = r.outbid_price_jpy === null;
    if (!first && l.price <= r.outbid_price_jpy) continue;
    // Ghi nhận giá vượt (chỉ báo lần đầu cho mỗi mức giá tối đa, tránh gửi liên tục khi giá tăng dần).
    const upd = await query(
      'UPDATE bid_requests SET outbid_price_jpy = ?, outbid_at = COALESCE(outbid_at, UTC_TIMESTAMP()) WHERE id = ? AND max_bid_jpy = ? AND (outbid_price_jpy IS NULL OR outbid_price_jpy < ?)',
      [l.price, r.id, r.max_bid_jpy, l.price],
    );
    if (!upd.affectedRows || !first) continue;
    const name = r.title_vi || r.title;
    await createNotification(r.user_id, {
      type: 'outbid',
      bidId: r.id,
      title: `Đơn #${r.id} đã bị vượt giá`,
      message: `Giá hiện tại trên Yahoo là ${yen(l.priceTaxIn || l.price)}, cao hơn giá tối đa ${yen(withTax(r.max_bid_jpy, l.taxPercent ?? r.tax_percent))}${l.taxPercent ? ' (đã gồm thuế)' : ''} bạn đặt cho "${name.slice(0, 120)}". Đổi giá nếu bạn muốn tiếp tục đấu.`,
      link: `/item/${r.auction_id}`,
    });
    created++;
  }
  return created;
}

let monitorTimer = null;
let running = false;
export function startOutbidMonitor({ intervalMs = Number(process.env.OUTBID_CHECK_MS) || PRICE_SYNC_MS } = {}) {
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await checkOutbids();
    } catch (err) {
      console.error('outbid-monitor:', err.message);
    } finally {
      running = false;
    }
  };
  monitorTimer = setInterval(run, intervalMs);
  monitorTimer.unref?.();
  setTimeout(run, 15000).unref?.();
}
export function stopOutbidMonitor() {
  clearInterval(monitorTimer);
}

/** Số đơn đang xử lý của khách (chờ đặt giá / đã đặt trên Yahoo) – hiện trên biểu tượng "Đơn". */
export async function openOrderCount(userId) {
  return Number((await one("SELECT COUNT(*) AS n FROM bid_requests WHERE user_id = ? AND status IN ('pending','placed')", [userId])).n);
}

/**
 * Dấu phiên bản dữ liệu của khách: đổi khi BẤT KỲ thông tin nào của đơn (trạng thái, giá thắng, phí ship, giao hàng,
 * hành trình…), số dư, yêu cầu nạp tiền hoặc giỏ hàng thay đổi. Trang khách so dấu này mỗi lần kiểm tra để tải lại ngay.
 */
export async function userSyncVersion(userId) {
  const r = await one(
    `SELECT
       (SELECT MD5(COALESCE(GROUP_CONCAT(CONCAT_WS('|', id, status, updated_at, max_bid_jpy, final_price_jpy, final_total_jpy, tax_percent, rate_vnd, extra_fee_vnd,
          ship_fee_jpy, deposit_status, admin_note, intl_fee_vnd, intl_paid_at, intl_surcharge_vnd, jp_tracking, jp_last_status,
          jp_arrived_at, vn_arrived_at, delivery_method, delivery_status, delivery_tracking, delivery_updated_at, finished_at,
          yahoo_placed_at, outbid_price_jpy, ship_confirmed_at) ORDER BY id SEPARATOR ';'), '')) FROM bid_requests WHERE user_id = ?) AS bids,
       (SELECT MD5(COALESCE(GROUP_CONCAT(CONCAT_WS('|', id, status, processed_at) ORDER BY id SEPARATOR ';'), '')) FROM topup_requests WHERE user_id = ?) AS topups,
       (SELECT COUNT(*) FROM cart_items WHERE user_id = ?) AS cart,
       (SELECT balance_vnd FROM users WHERE id = ?) AS balance`,
    [userId, userId, userId, userId],
  );
  return { version: [r.bids, r.topups, r.cart, r.balance].join('.').slice(0, 200), balanceVnd: Number(r.balance || 0) };
}

// ---- API: /api/notifications -------------------------------------------------------------

export function notificationsRouter() {
  const r = express.Router();
  r.use(requireUser);

  r.get('/', wrap(async (req, res) => {
    const unreadOnly = req.query.unread === '1';
    const rows = await query(
      `SELECT * FROM notifications WHERE user_id = ?${unreadOnly ? ' AND read_at IS NULL' : ''} ORDER BY id DESC LIMIT 50`,
      [req.user.id],
    );
    const unread = Number((await one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [req.user.id])).n);
    const sync = await userSyncVersion(req.user.id);
    res.json({
      notifications: rows.map(publicNotification), unread, openOrders: await openOrderCount(req.user.id),
      syncVersion: sync.version, balanceVnd: sync.balanceVnd, jpyToVnd: (await getSettings()).jpyToVnd,
    });
  }));

  r.post('/:id/read', wrap(async (req, res) => {
    const r2 = await query('UPDATE notifications SET read_at = COALESCE(read_at, UTC_TIMESTAMP()) WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
    if (!r2.affectedRows) throw new HttpError(404, 'Không tìm thấy thông báo.');
    res.json({ ok: true });
  }));

  r.post('/read-all', wrap(async (req, res) => {
    await query('UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL', [req.user.id]);
    res.json({ ok: true });
  }));

  return r;
}
