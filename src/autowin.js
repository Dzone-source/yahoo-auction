// Tự tuyên bố thắng khi phiên Yahoo kết thúc mà giá tối đa của khách CAO HƠN giá cuối cùng.
//   - Chỉ xét đơn đã đặt giá trên Yahoo (status 'placed'), phiên đã qua giờ kết thúc.
//   - Đọc lại trang Yahoo: phiên đã đóng và giá cuối < giá tối đa của khách -> chuyển "Thắng":
//     giá thắng + thuế theo Yahoo, đọc lại phí ship; hóa đơn CHỜ ADMIN XÁC NHẬN số tiền rồi khách mới thanh toán.
//   - Giá cuối >= giá tối đa (có thể đã thua hoặc hòa giá): không tự xử lý, báo admin kiểm tra (một lần).
// Bật/tắt trong admin (Cài đặt → Đặt giá hộ): auto_win_enabled, mặc định bật.
import { query, getSettings, getRawSetting, withTransaction } from './db.js';
import { getItemCached, getShippingFresh } from './items.js';
import { notifyAdmins } from './notify.js';
import { notifyOrderStatus, orderCode, withTax } from './bids.js';
import { addEvent } from './tracking.js';

const fmtJpy = (n) => `${Number(n || 0).toLocaleString('ja-JP')} ¥`;
const name = (b) => String(b.title_vi || b.title || '').slice(0, 80);

export async function autoWinEnabled() {
  return (await getRawSetting('auto_win_enabled')) !== '0';
}

/** Một lượt kiểm tra. Trả về { won, review }. */
export async function checkEndedAuctions({ now = Date.now() } = {}) {
  const out = { won: 0, review: 0 };
  if (!(await autoWinEnabled())) return out;
  const s = await getSettings();
  // Phiên đã kết thúc (tối đa 7 ngày trước), chưa xét xong.
  const rows = await query(
    `SELECT * FROM bid_requests WHERE status = 'placed' AND end_time IS NOT NULL
       AND end_time <= UTC_TIMESTAMP() AND end_time > UTC_TIMESTAMP() - INTERVAL 7 DAY AND ended_checked_at IS NULL
     ORDER BY end_time LIMIT 100`,
  );
  for (const b of rows) {
    const item = await getItemCached(b.auction_id, { fresh: true }).catch(() => null);
    if (!item) continue;
    // Yahoo có thể gia hạn tự động: còn mở thì cập nhật giờ kết thúc, lần sau xét lại.
    if (!item.status || item.status === 'open') {
      if (item.endTime && new Date(item.endTime).getTime() > now) {
        await query('UPDATE bid_requests SET end_time = ? WHERE id = ?', [new Date(item.endTime).toISOString().slice(0, 19).replace('T', ' '), b.id]);
      }
      continue;
    }
    const finalPrice = Number(item.price) || 0;
    const max = Number(b.max_bid_jpy);
    if (finalPrice > 0 && max > finalPrice) {
      const taxPct = Number(item.taxPercent) || 0;
      const total = Number(item.priceTaxIn) > finalPrice ? Number(item.priceTaxIn) : withTax(finalPrice, taxPct);
      const ship = await getShippingFresh(item, s.shipDestPref).catch(() => null);
      const done = await withTransaction(async (c) => {
        const cur = await c.one("SELECT * FROM bid_requests WHERE id = ? AND status = 'placed' FOR UPDATE", [b.id]);
        if (!cur) return null;
        await c.q(
          `UPDATE bid_requests SET status = 'won', final_price_jpy = ?, final_total_jpy = ?, tax_percent = ?,
             ship_fee_jpy = ?, ship_status = ?, won_at = UTC_TIMESTAMP(), ship_confirmed_at = NULL,
             ended_checked_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?`,
          [finalPrice, total, taxPct,
            ship && ship.status !== 'unknown' ? ship.feeJpy ?? null : cur.ship_fee_jpy,
            ship && ship.status !== 'unknown' ? ship.status : cur.ship_status, b.id],
        );
        return c.one('SELECT * FROM bid_requests WHERE id = ?', [b.id]);
      });
      if (!done) continue;
      await addEvent(b.id, 'won', 'Thắng đấu giá', `Giá thắng ${fmtJpy(total)} (tự động theo kết quả Yahoo)`).catch(() => {});
      await notifyOrderStatus(done, 'won');
      await notifyAdmins({
        type: 'admin_autowin', bidId: b.id, link: '/admin#bids',
        title: `🏆 ${orderCode(b.id)} tự động THẮNG – cần xác nhận hóa đơn`,
        message: `"${name(b)}" kết thúc ở ${fmtJpy(finalPrice)}${taxPct ? ` (gồm thuế ${fmtJpy(total)})` : ''}, giá tối đa của khách ${fmtJpy(max)}. Kiểm tra trên Yahoo rồi bấm "🧾 Xác nhận hóa đơn" (giá thắng, phí ship) để khách thanh toán.`,
      }).catch(() => {});
      out.won++;
    } else {
      // Không chắc thắng (giá cuối >= giá tối đa): để admin kiểm tra và cập nhật thắng/thua.
      const upd = await query('UPDATE bid_requests SET ended_checked_at = UTC_TIMESTAMP() WHERE id = ? AND ended_checked_at IS NULL', [b.id]);
      if (!upd.affectedRows) continue;
      await notifyAdmins({
        type: 'admin_ended', bidId: b.id, link: '/admin#bids',
        title: `⌛ ${orderCode(b.id)}: phiên đã kết thúc – cần kiểm tra thắng/thua`,
        message: `"${name(b)}" kết thúc ở ${fmtJpy(finalPrice)}, giá tối đa của khách ${fmtJpy(max)} (không cao hơn giá cuối). Kiểm tra trên Yahoo rồi cập nhật "Thắng" hoặc "Không thắng".`,
      }).catch(() => {});
      out.review++;
    }
  }
  return out;
}

let timer = null;
let running = false;
export function startAutoWinChecker({ intervalMs = 2 * 60 * 1000 } = {}) {
  if (timer) return;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await checkEndedAuctions();
    } catch (err) {
      console.error('auto-win:', err.message);
    } finally {
      running = false;
    }
  };
  timer = setInterval(run, intervalMs);
  timer.unref?.();
  setTimeout(run, 45 * 1000).unref?.();
}
