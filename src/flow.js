// Luồng đơn hàng 4 chặng, suy ra từ các cột sẵn có (không đổi trạng thái trong DB):
//   1. Đấu giá        : chờ duyệt -> đã đặt giá -> thắng / thua / hủy
//   2. Thanh toán 1   : chờ xác nhận hóa đơn -> chờ thanh toán tiền hàng -> đã thanh toán
//   3. Vận chuyển     : chờ người bán gửi -> kho Nhật đã nhận -> đang về VN -> về kho VN
//   4. Thanh toán 2 + giao nhận: cân & báo phí -> chờ trả phí ship -> chọn cách nhận -> sẵn sàng / đang giao -> hoàn thành
// Mỗi đơn có đúng một "bước" hiện tại, kèm việc khách cần làm (customerAction) và việc admin cần làm (adminAction).

export const STAGES = ['auction', 'pay', 'ship', 'deliver', 'done'];

const DAY = 86400000;
const ms = (v) => (v ? new Date(v).getTime() : 0);
const olderThan = (v, days) => !!v && Date.now() - ms(v) > days * DAY;

/**
 * Hàng đợi của admin (rút gọn): 4 việc cần làm + 3 ô "chờ" để theo dõi.
 * Mỗi mục: [khóa, nhãn, điều kiện SQL trên bảng b, chờ khách/Yahoo?]. Thứ tự = thứ tự hiển thị.
 */
export const ADMIN_QUEUES = [
  ['approve', 'Duyệt & đặt giá', "b.status = 'pending'"],
  ['bidding', 'Đang đấu trên Yahoo', "b.status = 'placed' AND b.end_time > UTC_TIMESTAMP()", true],
  ['result', 'Kết quả & hóa đơn', "(b.status = 'placed' AND (b.end_time IS NULL OR b.end_time <= UTC_TIMESTAMP())) OR (b.status = 'won' AND b.ship_confirmed_at IS NULL)"],
  ['await_payment', 'Chờ khách trả tiền hàng', "b.status = 'won' AND b.ship_confirmed_at IS NOT NULL", true],
  ['shipping', 'Vận chuyển → về kho VN & báo phí', "b.status = 'completed' AND b.finished_at IS NULL AND (b.vn_arrived_at IS NULL OR b.intl_fee_vnd IS NULL)"],
  ['await_intl', 'Chờ khách trả phí ship', "b.status = 'completed' AND b.finished_at IS NULL AND b.vn_arrived_at IS NOT NULL AND b.intl_fee_vnd IS NOT NULL AND b.intl_paid_at IS NULL", true],
  ['handover', 'Giao hàng / khách lấy', "b.status = 'completed' AND b.finished_at IS NULL AND b.vn_arrived_at IS NOT NULL AND b.intl_paid_at IS NOT NULL"],
];
export const queueWhere = (key) => ADMIN_QUEUES.find(([k]) => k === key)?.[2] || null;

/** Khách đang bị vượt giá? (admin đã báo, hoặc giá Yahoo hiện tại cao hơn giá tối đa). */
export function isOutbid(r, live) {
  if (!['pending', 'placed'].includes(r.status)) return false;
  if (Number(r.buy_now) === 1 || Number(r.is_offer) === 1) return false; // đơn mua ngay không đấu giá, không có "bị vượt
  if (r.outbid_price_jpy !== null && r.outbid_price_jpy !== undefined) return true;
  return !!live && Number(live.price) > Number(r.max_bid_jpy);
}

const CLOSED = {
  lost: 'Không thắng',
  rejected: 'Bị từ chối',
  cancelled: 'Đã hủy',
  forfeited: 'Không thanh toán – mất cọc',
};

/**
 * Bước hiện tại của đơn.
 * @returns {{stage, step, label, customerAction, adminAction, queue, stuck, progress}}
 *   progress: 0..4 = chặng đang ở (4 = hoàn thành), -1 = đơn đã đóng (thua / hủy…).
 */
export function flowOf(r, live = null) {
  const f = (stage, step, label, o = {}) => ({
    stage, step, label,
    customerAction: o.customer || null,
    adminAction: o.admin || null,
    queue: o.queue || null,
    stuck: !!o.stuck,
    progress: stage === 'closed' ? -1 : STAGES.indexOf(stage),
  });

  if (CLOSED[r.status]) return f('closed', r.status, CLOSED[r.status]);
  if (r.finished_at || r.delivery_status === 'delivered') return f('done', 'done', 'Hoàn thành');

  const endMs = ms(r.end_time);
  const ended = endMs && endMs <= Date.now();
  const outbid = isOutbid(r, live);

  if (r.status === 'pending') {
    return f('auction', 'pending', outbid ? 'Chờ duyệt – đang bị vượt giá' : Number(r.is_offer) ? 'Mặc cả – chờ Omise gửi người bán' : Number(r.buy_now) ? 'Mua ngay – chờ Omise mua' : 'Chờ duyệt đặt giá', {
      customer: outbid && !ended ? 'raise' : null,
      admin: 'approve', queue: 'approve',
      stuck: !!endMs && endMs - Date.now() < 3600000,
    });
  }
  if (r.status === 'placed') {
    if (ended) return f('auction', 'ended', 'Phiên đã kết thúc – đang kiểm tra kết quả', { admin: 'result', queue: 'result', stuck: Date.now() - endMs > 3600000 });
    if (Number(r.is_offer) === 1) return f('auction', 'buying', 'Đã mặc cả – chờ người bán trả lời', { queue: 'bidding' });
    if (Number(r.buy_now) === 1) return f('auction', 'buying', 'Mua ngay – Omise đang mua', { queue: 'bidding' });
    return f('auction', outbid ? 'outbid' : 'leading', outbid ? 'Đã bị vượt giá' : 'Đã đặt giá – đang dẫn đầu', {
      customer: outbid ? 'raise' : null, queue: 'bidding',
    });
  }
  if (r.status === 'won') {
    if (!r.ship_confirmed_at) {
      return f('pay', 'invoice', 'Đã thắng – đang tính hóa đơn', { admin: 'confirm_invoice', queue: 'result', stuck: olderThan(r.won_at || r.updated_at, 2) });
    }
    return f('pay', 'pay_goods', 'Chờ thanh toán tiền hàng', { customer: 'pay_goods', queue: 'await_payment' });
  }

  // completed = đã trả tiền hàng, chưa hoàn thành.
  const feeSet = r.intl_fee_vnd !== null && r.intl_fee_vnd !== undefined;
  const intlDue = feeSet && !r.intl_paid_at;
  // Khách chọn cách nhận hàng sớm (ngay sau khi trả tiền hàng) để lúc hàng về chỉ còn trả phí ship.
  const choose = !r.delivery_method ? 'choose_delivery' : null;
  if (!r.vn_arrived_at) {
    const customer = intlDue ? 'pay_intl' : choose;
    return f('ship', r.jp_arrived_at ? 'to_vn' : 'to_jp', r.jp_arrived_at ? 'Kho Nhật đã nhận – đang về Việt Nam' : r.jp_tracking ? 'Người bán đã gửi – đang tới kho Nhật' : 'Đã thanh toán – chờ người bán gửi hàng', {
      customer, admin: 'arrive_vn', queue: 'shipping',
      stuck: r.jp_arrived_at ? olderThan(r.jp_arrived_at, 21) : olderThan(r.won_at || r.updated_at, 10),
    });
  }
  if (!feeSet) {
    return f('deliver', 'weigh', 'Đã về kho Việt Nam – đang cân, báo phí ship', { customer: choose, admin: 'arrive_vn', queue: 'shipping', stuck: olderThan(r.vn_arrived_at, 2) });
  }
  if (intlDue) {
    return f('deliver', 'pay_intl', 'Chờ thanh toán phí ship Nhật–Việt', { customer: 'pay_intl', queue: 'await_intl', stuck: olderThan(r.vn_arrived_at, 7) });
  }
  if (!r.delivery_method) {
    return f('deliver', 'choose', 'Chờ bạn chọn cách nhận hàng', { customer: 'choose_delivery', queue: 'handover', stuck: olderThan(r.intl_paid_at || r.vn_arrived_at, 5) });
  }
  if (r.delivery_status === 'ready') {
    return f('deliver', 'ready', 'Sẵn sàng – mời tới kho lấy hàng', { customer: 'pickup', admin: 'finish', queue: 'handover', stuck: olderThan(r.delivery_updated_at, 14) });
  }
  if (r.delivery_status === 'shipped') {
    return f('deliver', 'shipping', 'Đang giao tới bạn', { customer: 'received', admin: 'finish', queue: 'handover', stuck: olderThan(r.delivery_updated_at, 7) });
  }
  return f('deliver', 'prepare', r.delivery_method === 'ship' ? 'Đang chuẩn bị giao hàng' : 'Đang chuẩn bị hàng tại kho', {
    admin: r.delivery_method === 'ship' ? 'ship' : 'ready', queue: 'handover', stuck: olderThan(r.delivery_updated_at || r.intl_paid_at, 3),
  });
}
