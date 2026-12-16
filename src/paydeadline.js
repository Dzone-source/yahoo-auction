// Hạn thanh toán sau khi thắng (mặc định 3 ngày, chỉnh trong admin):
//   - Còn <= 24 giờ: nhắc khách một lần (web + trình duyệt + email).
//   - Quá hạn: báo khách và admin (kèm Telegram) một lần. Nếu bật "Tự xử lý quá hạn" -> đơn chuyển "Mất cọc"
//     (giữ tiền cọc theo điều khoản); mặc định tắt để admin tự quyết.
import { query, one, getSettings, withTransaction } from './db.js';
import { createNotification, notifyAdmins } from './notify.js';
import { notifyOrderStatus, orderCode, payDueAt } from './bids.js';
import { addEvent } from './tracking.js';

const REMIND_BEFORE_MS = 24 * 3600 * 1000;
const fmt = (d) => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
const fmtVnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')} ₫`;
const name = (b) => String(b.title_vi || b.title || '').slice(0, 80);

/** Một lượt kiểm tra. Trả về số đơn đã nhắc / quá hạn / tự chuyển mất cọc. */
export async function checkPaymentDeadlines(now = Date.now()) {
  const s = await getSettings();
  const days = s.paymentDeadlineDays;
  // Chỉ đơn đã xác nhận phí ship (khách thanh toán được) mới tính hạn.
  const rows = await query("SELECT * FROM bid_requests WHERE status = 'won' AND ship_confirmed_at IS NOT NULL ORDER BY ship_confirmed_at LIMIT 1000");
  const out = { reminded: 0, overdue: 0, forfeited: 0 };
  for (const b of rows) {
    const due = payDueAt(b, days);
    const left = due.getTime() - now;
    if (left > 0) {
      if (left <= REMIND_BEFORE_MS && !b.pay_reminded_at) {
        const upd = await query('UPDATE bid_requests SET pay_reminded_at = UTC_TIMESTAMP() WHERE id = ? AND pay_reminded_at IS NULL', [b.id]);
        if (upd.affectedRows) {
          const hours = Math.max(1, Math.round(left / 3600e3));
          await createNotification(b.user_id, {
            type: 'order', bidId: b.id, link: '/orders',
            title: `⏰ ${orderCode(b.id)}: còn khoảng ${hours} giờ để thanh toán`,
            message: `Đơn "${name(b)}" cần thanh toán trước ${fmt(due)}. Quá hạn sẽ mất tiền cọc ${fmtVnd(b.deposit_vnd)}.`,
          }).catch(() => {});
          out.reminded++;
        }
      }
      continue;
    }
    // Quá hạn
    // Đơn mua ngay đã trả trước gần hết: không tự chuyển "mất cọc" (chỉ nhắc / báo quá hạn), admin tự quyết.
    if (s.paymentAutoForfeit && !Number(b.buy_now)) {
      const done = await withTransaction(async (c) => {
        const cur = await c.one("SELECT * FROM bid_requests WHERE id = ? AND status = 'won' FOR UPDATE", [b.id]);
        if (!cur) return null;
        await c.q(`UPDATE bid_requests SET status = 'forfeited', deposit_status = IF(deposit_status = 'held', 'forfeited', deposit_status),
            pay_overdue_at = COALESCE(pay_overdue_at, UTC_TIMESTAMP()), admin_note = COALESCE(admin_note, ?), updated_at = UTC_TIMESTAMP() WHERE id = ?`,
        [`Quá hạn thanh toán ${days} ngày`, b.id]);
        return c.one('SELECT * FROM bid_requests WHERE id = ?', [b.id]);
      });
      if (!done) continue;
      await addEvent(b.id, 'forfeited', 'Quá hạn thanh toán', `Hạn ${fmt(due)}`).catch(() => {});
      await notifyOrderStatus(done, 'forfeited', { note: `Quá hạn thanh toán (hạn ${fmt(due)}).` });
      await notifyAdmins({
        type: 'admin_overdue', bidId: b.id, link: '/admin#bids',
        title: `⌛ ${orderCode(b.id)} quá hạn – đã tự chuyển "Mất cọc"`,
        message: `"${name(b)}" không được thanh toán trước ${fmt(due)}. Đã giữ cọc ${fmtVnd(b.deposit_vnd)}; không cần mua hàng.`,
      }).catch(() => {});
      out.forfeited++;
      continue;
    }
    if (b.pay_overdue_at) continue;
    const upd = await query('UPDATE bid_requests SET pay_overdue_at = UTC_TIMESTAMP() WHERE id = ? AND pay_overdue_at IS NULL', [b.id]);
    if (!upd.affectedRows) continue;
    await createNotification(b.user_id, {
      type: 'order', bidId: b.id, link: '/orders',
      title: `⚠️ ${orderCode(b.id)}: đã quá hạn thanh toán`,
      message: `Đơn "${name(b)}" đã quá hạn thanh toán (${fmt(due)}). Vui lòng thanh toán ngay hoặc liên hệ chúng tôi; đơn có thể bị hủy và mất tiền cọc.`,
    }).catch(() => {});
    const u = await one('SELECT name, email FROM users WHERE id = ?', [b.user_id]);
    await notifyAdmins({
      type: 'admin_overdue', bidId: b.id, link: '/admin#bids',
      title: `⌛ ${orderCode(b.id)} quá hạn thanh toán`,
      message: `${u?.name || ''} (${u?.email || ''}) chưa thanh toán "${name(b)}" (hạn ${fmt(due)}). Xử lý: nhắc khách hoặc bấm "Không thanh toán – Mất cọc".`,
    }).catch(() => {});
    out.overdue++;
  }
  return out;
}

let timer = null;
let running = false;
export function startPaymentDeadlineChecker({ intervalMs = 10 * 60 * 1000 } = {}) {
  if (timer) return;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await checkPaymentDeadlines();
    } catch (err) {
      console.error('pay-deadline:', err.message);
    } finally {
      running = false;
    }
  };
  timer = setInterval(run, intervalMs);
  timer.unref?.();
  setTimeout(run, 30 * 1000).unref?.();
}
