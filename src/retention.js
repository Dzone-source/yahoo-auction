// Thời hạn lưu dữ liệu đấu giá của khách: đơn đã kết thúc được giữ N ngày (mặc định 30, chỉnh trong admin),
// sau đó bị xóa hẳn (đơn, lịch sử hành trình, thông báo, ảnh chụp màn hình tự đặt giá).
//
// "Đã kết thúc" =
//   - Không thắng / bị từ chối / đã hủy / mất cọc: tính từ lúc phiên kết thúc (hoặc lần cập nhật cuối, lấy mốc muộn hơn).
//   - Đã thắng: chỉ khi đơn đã hoàn thành (khách đã nhận hàng), tính từ lúc hoàn thành.
// Đơn đang xử lý, thắng chưa thanh toán, đang vận chuyển, hay còn giữ cọc thì KHÔNG bao giờ bị xóa.
//
// Lịch sử ví (wallet_transactions) vẫn giữ để đối soát tiền (chỉ mất liên kết tới đơn).
// Trước khi xóa, số tiền của đơn được lưu ẩn danh vào order_stats_archive để biểu đồ doanh thu không bị hụt.
import fs from 'node:fs';
import path from 'node:path';
import { query, getSettings, withTransaction } from './db.js';
import { estimate } from './bids.js';
import { SCREEN_DIR } from './yahoo-bot.js';

const ENDED = "('lost','rejected','cancelled','forfeited')";

/** Đơn đủ điều kiện xóa (id + dữ liệu để lưu số liệu ẩn danh). */
async function expiredOrders(days, limit = 500) {
  return query(
    `SELECT b.id, b.status, b.finished_at, b.created_at, b.final_price_jpy, b.rate_vnd, b.fee_percent, b.fee_fixed_vnd,
            b.extra_fee_vnd, b.tax_percent, b.final_total_jpy, b.intl_fee_vnd, b.intl_paid_at, b.deposit_vnd, b.deposit_status, b.auto_screenshot, b.updated_at,
            (SELECT MIN(e.created_at) FROM order_events e WHERE e.bid_id = b.id AND e.kind = 'paid') AS paid_event
     FROM bid_requests b
     WHERE b.deposit_status <> 'held'
       AND (
         (b.status IN ${ENDED} AND GREATEST(COALESCE(b.end_time, b.updated_at), b.updated_at) < UTC_TIMESTAMP() - INTERVAL ? DAY)
         OR (b.status = 'completed' AND b.finished_at IS NOT NULL AND b.finished_at < UTC_TIMESTAMP() - INTERVAL ? DAY)
       )
     ORDER BY b.id
     LIMIT ${Number(limit)}`,
    [days, days],
  );
}

function archiveRow(b) {
  const paid = b.status === 'completed' && b.final_price_jpy !== null;
  const e = paid ? estimate(b.final_price_jpy, b.rate_vnd, b.fee_percent, b.fee_fixed_vnd, 0, 0, b.tax_percent, b.final_total_jpy) : null;
  return [
    b.id, b.status, b.finished_at ? 1 : 0, b.created_at,
    paid ? (b.paid_event || b.updated_at) : null,
    e ? e.goodsVnd : 0, e ? e.feeVnd : 0, paid ? Number(b.extra_fee_vnd || 0) : 0,
    b.intl_paid_at ? Number(b.intl_fee_vnd || 0) : null, b.intl_paid_at || null,
    b.deposit_status === 'forfeited' ? Number(b.deposit_vnd || 0) : 0,
  ];
}

/** Xóa đơn quá hạn lưu trữ. Trả về số đơn đã xóa. */
export async function purgeExpiredOrders({ days } = {}) {
  const keep = days ?? (await getSettings()).orderRetentionDays;
  if (!keep || keep <= 0) return { deleted: 0, days: 0 };
  let deleted = 0;
  for (;;) {
    const rows = await expiredOrders(keep);
    if (!rows.length) break;
    const ids = rows.map((r) => r.id);
    const marks = ids.map(() => '?').join(',');
    await withTransaction(async (c) => {
      for (const r of rows) {
        await c.q(
          `INSERT IGNORE INTO order_stats_archive
             (bid_id, status, finished, created_at, paid_at, goods_vnd, fee_vnd, extra_vnd, intl_fee_vnd, intl_paid_at, forfeit_vnd, purged_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
          archiveRow(r),
        );
      }
      await c.q(`DELETE FROM order_events WHERE bid_id IN (${marks})`, ids);
      await c.q(`DELETE FROM notifications WHERE bid_id IN (${marks})`, ids);
      await c.q(`UPDATE wallet_transactions SET bid_id = NULL WHERE bid_id IN (${marks})`, ids);
      await c.q(`DELETE FROM bid_requests WHERE id IN (${marks})`, ids);
    });
    for (const r of rows) {
      if (!r.auto_screenshot) continue;
      const file = path.join(SCREEN_DIR, path.basename(r.auto_screenshot));
      fs.promises.unlink(file).catch(() => {});
    }
    deleted += rows.length;
    if (rows.length < 500) break;
  }
  if (deleted) console.log(`retention: đã xóa ${deleted} đơn kết thúc quá ${keep} ngày`);
  return { deleted, days: keep };
}

/** Số đơn sẽ bị xóa ở lần dọn tới (hiển thị trong admin). */
export async function countExpiredOrders(days) {
  if (!days || days <= 0) return 0;
  return (await expiredOrders(days, 100000)).length;
}

let timer = null;
export function startRetentionScheduler({ intervalMs = 6 * 3600 * 1000 } = {}) {
  if (timer) return;
  const run = () => purgeExpiredOrders().catch((err) => console.error('retention:', err.message));
  setTimeout(run, 60 * 1000); // chạy lần đầu sau khi khởi động 1 phút
  timer = setInterval(run, intervalMs);
  timer.unref?.();
}
