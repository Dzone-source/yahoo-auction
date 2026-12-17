// Đơn đặt giá hộ (khách gửi giá tối đa, quản trị viên đặt giá trên Yahoo) và ví tiền cọc của khách.
//
// Quy tắc tiền cọc:
//   - Khách chỉ tạo đơn được khi số dư >= mức tối thiểu và >= tiền cọc (đặt trong /admin).
//   - Tạo đơn: giữ tiền cọc (trừ khỏi số dư, deposit_hold).
//   - Đơn bị từ chối / không thắng / khách hủy: hoàn cọc về số dư (deposit_refund).
//   - Thắng và khách đã thanh toán (completed): quản trị viên chọn trừ cọc vào tiền thanh toán (captured)
//     hoặc hoàn cọc về số dư.
//   - Thắng nhưng khách không thanh toán (forfeited): khách mất cọc, không hoàn.
import { intlOf, maskDelivery, pickupRevealed } from './intlship.js';
import QRCode from 'qrcode';
import { journeyOf, addEvent } from './tracking.js';
import { flowOf, ADMIN_QUEUES, queueWhere } from './flow.js';
import { deliveryOf, DELIVERY_STATUSES } from './delivery.js';
import { requireTermsAccepted } from './terms.js';
import { bidIncrement, minCustomerBid, currentPriceTaxIn } from './increment.js';
import { userTier } from './tiers.js';
import express from 'express';
import { query, one, withTransaction, getSettings, cachedSettings } from './db.js';
import { HttpError, requireUser, requireAdmin, publicUser } from './auth.js';
import { addItem as addCartItem, cartCount } from './cart.js';
import { createNotification, notifyAdmins, checkOutbids } from './notify.js';

const fmtJpy = (n) => `${Number(n || 0).toLocaleString('ja-JP')} ¥`;
const fmtVnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')} ₫`;

/**
 * Hạn thanh toán của đơn thắng: lúc admin xác nhận phí ship (khách bắt đầu thanh toán được) + N ngày
 * (cài đặt "Hạn thanh toán", mặc định 3). Chưa xác nhận phí ship -> chưa có hạn.
 */
export function payDueAt(r, days = cachedSettings()?.paymentDeadlineDays ?? 3) {
  if (!r.ship_confirmed_at) return null;
  return new Date(new Date(r.ship_confirmed_at).getTime() + days * 86400e3);
}
const fmtDue = (d) => (d ? d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');

/** Giá mặc cả thấp nhất cho hàng Yahoo!フリマ: 80% giá bán (làm tròn lên). */
export const minOfferJpy = (price) => Math.ceil(Number(price) * 0.8);

/** Báo khách (trên web + trình duyệt + email) khi trạng thái đơn đổi. */
export async function notifyOrderStatus(bid, status, { note = null } = {}) {
  const name = (bid.title_vi || bid.title || '').slice(0, 80);
  const ref = `Đơn #${bid.id}`;
  const why = note ? `\nGhi chú: ${note}` : '';
  const prepaid = Number(bid.buy_now) === 1;
  const offer = Number(bid.is_offer) === 1;
  const held = prepaid ? `Số tiền trả trước ${fmtVnd(bid.deposit_vnd)}` : `Tiền cọc ${fmtVnd(bid.deposit_vnd)}`;
  const m = offer && ['placed', 'lost', 'won'].includes(status) ? {
    placed: [`${ref}: đã gửi giá mặc cả cho người bán`, `Omise đã gửi giá mặc cả ${fmtJpy(bid.max_bid_jpy)} cho "${name}" trên Yahoo!フリマ. Bạn sẽ được báo khi người bán trả lời.`],
    won: [`🎉 ${ref}: người bán đồng ý giá của bạn`, `Người bán đã đồng ý giá ${fmtJpy(goodsOf(bid))} cho "${name}", Omise đã mua được sản phẩm. ${payDueAt(bid)
      ? `Vui lòng thanh toán ở mục Đơn đấu giá trước ${fmtDue(payDueAt(bid))}; quá hạn sẽ mất tiền cọc.`
      : 'Omise sẽ báo ngay khi hóa đơn sẵn sàng thanh toán.'}`],
    lost: [`${ref}: người bán không đồng ý giá`, `Người bán không đồng ý giá ${fmtJpy(bid.max_bid_jpy)} cho "${name}" (hoặc sản phẩm đã bán cho người khác). ${held} đã được hoàn về ví của bạn. Bạn có thể mặc cả giá khác hoặc mua ngay theo giá bán.`],
  }[status] : {
    placed: [`${ref}: đã đặt giá trên Yahoo`, `Chúng tôi đã đặt giá cho "${name}" với giá tối đa ${fmtJpy(withTax(bid.max_bid_jpy, bid.tax_percent))}${Number(bid.tax_percent) ? ' (gồm thuế)' : ''}. Bạn sẽ được báo khi phiên kết thúc.`],
    won: prepaid
      ? [`🎉 ${ref}: Omise đã mua được sản phẩm`, `Omise đã mua ngay "${name}" với giá ${fmtJpy(goodsOf(bid))}. Bạn đã thanh toán trước khi đặt đơn; nếu có phát sinh (phí ship nội địa Nhật báo sau…) Omise sẽ báo số tiền cần trả thêm, phần trả dư được hoàn về ví.`]
      : [`🎉 ${ref}: bạn đã thắng đấu giá`, `Chúc mừng! Bạn đã thắng "${name}" với giá ${fmtJpy(goodsOf(bid))}. ${payDueAt(bid)
      ? `Vui lòng thanh toán ở mục Đơn đấu giá trước ${fmtDue(payDueAt(bid))} (hạn ${cachedSettings()?.paymentDeadlineDays ?? 3} ngày); quá hạn sẽ mất tiền cọc.`
      : 'Số tiền cần thanh toán (giá thắng, phí ship nội địa Nhật) sẽ được Omise kiểm tra và xác nhận; bạn sẽ được báo ngay khi hóa đơn sẵn sàng thanh toán.'}`],
    lost: [`${ref}: ${prepaid ? 'không mua được' : 'không thắng đấu giá'}`, `Rất tiếc, "${name}" ${prepaid ? 'không mua được (đã có người mua trước)' : 'đã có người trả giá cao hơn'}. ${held} đã được hoàn về ví của bạn.`],
    rejected: [`${ref}: đơn không được thực hiện`, `Đơn "${name}" không được thực hiện. ${held} đã được hoàn về ví của bạn.`],
    completed: [`${ref}: đã nhận thanh toán`, `Chúng tôi đã nhận thanh toán cho "${name}". Hàng sẽ được chuyển về kho Nhật rồi về Việt Nam; bạn có thể theo dõi ở tab Hành trình đơn hàng.`],
    forfeited: [`${ref}: quá hạn thanh toán`, `Đơn "${name}" không được thanh toán đúng hạn nên tiền cọc ${fmtVnd(bid.deposit_vnd)} không được hoàn lại theo điều khoản.`],
  }[status];
  if (!m) return;
  await createNotification(bid.user_id, { type: 'order', bidId: bid.id, title: m[0], message: m[1] + why, link: '/orders' })
    .catch((err) => console.error('notify-order:', err.message));
}
import { parseAuctionId } from './yahoo.js';
import { getItemCached, getShippingCached, getShippingFresh, liveInfo } from './items.js';
import { translateMany } from './translate.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const toMysqlDate = (d) => (d ? new Date(d).toISOString().slice(0, 19).replace('T', ' ') : null);

export const STATUSES = ['pending', 'placed', 'won', 'lost', 'rejected', 'cancelled', 'completed', 'forfeited'];
const OPEN_STATUSES = ['pending', 'placed'];
const REFRESH_GAP_MS = 15 * 1000;
const refreshAt = new Map(); // khách -> lúc bấm "Cập nhật giá" gần nhất
const MIN_MINUTES_BEFORE_END = 5;
const MAX_JPY = 100_000_000;
const MAX_VND = 100_000_000_000;

// Các bước chuyển trạng thái quản trị viên được phép làm.
const ADMIN_TRANSITIONS = {
  pending: ['placed', 'rejected'],
  placed: ['won', 'lost', 'rejected'],
  won: ['completed', 'forfeited', 'lost'],
};

/** Giá gồm thuế tiêu dùng Nhật (Yahoo làm tròn xuống). */
export const withTax = (jpy, taxPct) => (Number(taxPct) > 0 ? Math.floor((Number(jpy) * (100 + Number(taxPct))) / 100) : Number(jpy));

/** Tiền hàng khách trả cho đơn thắng: số đã chốt (admin nhập / Yahoo báo) hoặc, với đơn cũ, giá thắng + thuế. */
export const goodsOf = (r) => (r.final_total_jpy !== null && r.final_total_jpy !== undefined ? Number(r.final_total_jpy) : withTax(r.final_price_jpy, r.tax_percent));

/**
 * Ước tính: tiền hàng (gồm thuế) + ship nội địa Nhật (quy ra ₫) + phí đặt hộ (tính trên tiền hàng).
 * goodsJpy: tiền hàng đã chốt (bỏ qua jpy + thuế).
 */
export function estimate(jpy, rate, feePercent, feeFixedVnd, shipJpy = 0, payFeeJpy = 0, taxPct = 0, goodsJpyFixed = null) {
  const goodsJpy = goodsJpyFixed !== null && goodsJpyFixed !== undefined ? Number(goodsJpyFixed) : withTax(jpy, taxPct);
  const goodsVnd = Math.round(goodsJpy * Number(rate));
  const shipVnd = Math.round(Number(shipJpy || 0) * Number(rate));
  const feeVnd = Math.round((goodsVnd * Number(feePercent)) / 100) + Number(feeFixedVnd);
  // Phí thanh toán: số Yên cố định mỗi đơn, quy đổi theo tỷ giá của đơn.
  const payFeeVnd = Math.round(Number(payFeeJpy || 0) * Number(rate));
  return { goodsJpy, taxPercent: Number(taxPct) || 0, goodsVnd, shipVnd, feeVnd, payFeeJpy: Number(payFeeJpy || 0), payFeeVnd, totalVnd: goodsVnd + shipVnd + feeVnd + payFeeVnd };
}

/** Hóa đơn của đơn thắng: tiền hàng + phí đặt hộ + phụ phí − cọc (nếu còn giữ). */
export function invoiceOf(r) {
  if (!r.final_price_jpy) return null;
  const est = estimate(r.final_price_jpy, r.rate_vnd, r.fee_percent, r.fee_fixed_vnd, r.ship_fee_jpy, r.payment_fee_jpy, r.tax_percent, r.final_total_jpy);
  const extraFeeVnd = Number(r.extra_fee_vnd || 0);
  const totalVnd = est.totalVnd + extraFeeVnd;
  // Cọc chỉ được trừ tối đa bằng tổng hóa đơn; phần dư hoàn về ví khi thanh toán.
  const deposit = ['held', 'captured'].includes(r.deposit_status) ? Number(r.deposit_vnd) : 0;
  const depositAppliedVnd = Math.min(deposit, totalVnd);
  return {
    ...est, extraFeeVnd, totalVnd, depositAppliedVnd,
    depositRefundVnd: r.deposit_status === 'held' ? deposit - depositAppliedVnd : 0,
    shipFeeJpy: r.ship_fee_jpy,
    shipPending: r.ship_fee_jpy === null || r.ship_fee_jpy === undefined,
    dueVnd: totalVnd - depositAppliedVnd,
    paid: r.status === 'completed',
  };
}

/** Thanh toán đơn thắng bằng số dư ví (khách tự trả hoặc admin thu). */
export async function payFromWallet(bidId, opts) {
  const bid = await payFromWalletTx(bidId, opts);
  await addEvent(bid.id, 'paid', 'Đã thanh toán', 'Trừ từ số dư ví');
  await notifyOrderStatus(bid, 'completed');
  const u = await one('SELECT name, email FROM users WHERE id = ?', [bid.user_id]);
  const inv = invoiceOf(bid);
  await notifyAdmins({
    type: 'admin_paid', bidId: bid.id, link: '/admin#bids',
    title: `💳 Khách đã thanh toán đơn ${orderCode(bid.id)}`,
    message: `${u?.name || ''} (${u?.email || ''}) thanh toán ${fmtVnd(inv?.dueVnd ?? 0)} cho "${String(bid.title_vi || bid.title || '').slice(0, 80)}" – giá thắng ${Number(bid.final_price_jpy || 0).toLocaleString('ja-JP')} ¥. Có thể mua hàng / theo dõi vận chuyển.`,
  }).catch(() => {});
  return bid;
}

/**
 * Đơn "Mua ngay" (trả trước): khi đơn đã thắng và hóa đơn đã xác nhận mà số tiền trả trước đủ (còn phải trả 0 ₫)
 * -> tự ghi nhận đã thanh toán (hoàn phần dư về ví). Còn thiếu (vd phí ship báo sau) thì khách trả phần còn lại như thường.
 */
export async function settlePrepaid(bidId) {
  const b = await one('SELECT * FROM bid_requests WHERE id = ?', [bidId]);
  if (!b || Number(b.buy_now) !== 1 || b.status !== 'won' || !b.ship_confirmed_at || b.deposit_status !== 'held') return null;
  const inv = invoiceOf(b);
  if (!inv || inv.dueVnd > 0) return null;
  return payFromWallet(bidId, { by: null }).catch((err) => {
    console.error('settle-prepaid:', err.message);
    return null;
  });
}

async function payFromWalletTx(bidId, { userId = null, by, expectedDueVnd = null }) {
  return withTransaction(async (c) => {
    const bid = await c.one(`SELECT * FROM bid_requests WHERE id = ?${userId ? ' AND user_id = ?' : ''} FOR UPDATE`, userId ? [bidId, userId] : [bidId]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (bid.status !== 'won') throw new HttpError(400, 'Chỉ thanh toán được đơn đã thắng và chưa thanh toán.');
    if (!bid.ship_confirmed_at) {
      throw Object.assign(new HttpError(409, 'Đơn đang chờ Omise xác nhận số tiền (giá thắng, phí ship nội địa Nhật). Bạn sẽ được báo khi hóa đơn sẵn sàng thanh toán.'), { code: 'ship_unconfirmed' });
    }
    const inv = invoiceOf(bid);
    // Khách xác nhận số tiền đang thấy: nếu hóa đơn vừa đổi (tỷ giá / admin sửa giá) thì không trừ, báo số mới.
    if (expectedDueVnd !== null && expectedDueVnd !== undefined && Number(expectedDueVnd) !== inv.dueVnd) {
      throw Object.assign(new HttpError(409, `Số tiền cần thanh toán vừa thay đổi thành ${inv.dueVnd.toLocaleString('vi-VN')} ₫ (tỷ giá hoặc hóa đơn được cập nhật). Vui lòng xem lại và xác nhận lại.`), { code: 'amount_changed' });
    }
    const u = await c.one('SELECT balance_vnd FROM users WHERE id = ? FOR UPDATE', [bid.user_id]);
    if (Number(u.balance_vnd) < inv.dueVnd) {
      throw new HttpError(402, `Số dư ${Number(u.balance_vnd).toLocaleString('vi-VN')} ₫ chưa đủ để thanh toán ${inv.dueVnd.toLocaleString('vi-VN')} ₫. Vui lòng nạp thêm.`);
    }
    await changeBalance(c, bid.user_id, -inv.dueVnd, 'payment', { bidId: bid.id, note: `Thanh toán đơn #${bid.id}`, by });
    if (inv.depositRefundVnd > 0) {
      await changeBalance(c, bid.user_id, inv.depositRefundVnd, 'deposit_refund', { bidId: bid.id, note: `Hoàn phần cọc dư đơn #${bid.id}`, by });
    }
    await c.q(
      `UPDATE bid_requests SET status = 'completed', deposit_status = IF(deposit_status = 'held', 'captured', deposit_status),
         updated_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?`,
      [by, bid.id],
    );
    return c.one('SELECT * FROM bid_requests WHERE id = ?', [bid.id]);
  });
}

// Phí ship chưa chắc chắn: ghi "miễn phí" / "chưa rõ" / "báo sau" hoặc chưa có số -> nên đọc lại từ Yahoo.
const SHIP_UNSURE = ['free', 'unknown', 'later'];
const shipUnsure = (b) => SHIP_UNSURE.includes(b.ship_status) || b.ship_fee_jpy === null || b.ship_fee_jpy === undefined;

/** Đọc lại phí ship từ Yahoo cho các đơn chưa thanh toán có phí ship chưa chắc chắn; trả về số đơn được sửa. */
export async function refreshOrderShipping(rows, prefCode) {
  let changed = 0;
  for (const b of rows) {
    if (!['pending', 'placed', 'won'].includes(b.status) || !shipUnsure(b)) continue;
    const item = await getItemCached(b.auction_id).catch(() => null);
    if (!item) continue;
    const ship = await getShippingFresh(item, prefCode).catch(() => null);
    if (!ship || ship.status === 'unknown') continue;
    const fee = ship.feeJpy ?? null;
    if (ship.status === b.ship_status && fee === (b.ship_fee_jpy ?? null)) continue;
    const r = await query(
      "UPDATE bid_requests SET ship_fee_jpy = ?, ship_status = ?, updated_at = UTC_TIMESTAMP() WHERE id = ? AND status IN ('pending','placed','won')",
      [fee, ship.status, b.id],
    );
    changed += r.affectedRows || 0;
  }
  return changed;
}

/** Mã đơn hàng hiển thị cho khách/kho: DG + số đơn 6 chữ số (vd DG000123). */
export const orderCode = (id) => `DG${String(id).padStart(6, '0')}`;
const parseOrderCode = (q) => {
  const m = String(q).trim().match(/^(?:DG|#)?0*(\d{1,9})$/i);
  return m ? Number(m[1]) : null;
};

export function publicBid(r, live = null) {
  const jpy = r.final_price_jpy ?? r.max_bid_jpy;
  return {
    id: r.id,
    // Khách: mã đơn hàng (dùng để nhận hàng) chỉ hiện sau khi trả phí vận chuyển Nhật–Việt (nếu bật).
    code: r.user_email || pickupRevealed(r) ? orderCode(r.id) : null,
    auctionId: r.auction_id,
    title: r.title,
    titleVi: r.title_vi,
    image: r.image_url,
    endTime: iso(r.end_time),
    priceAtRequestJpy: r.price_at_request_jpy,
    maxBidJpy: r.max_bid_jpy,
    finalPriceJpy: r.final_price_jpy,
    extraFeeVnd: Number(r.extra_fee_vnd || 0),
    invoice: invoiceOf(r),
    rateVnd: Number(r.rate_vnd),
    feePercent: Number(r.fee_percent),
    feeFixedVnd: Number(r.fee_fixed_vnd),
    paymentFeeJpy: Number(r.payment_fee_jpy || 0),
    taxPercent: Number(r.tax_percent || 0),
    finalTotalJpy: r.final_price_jpy != null ? goodsOf(r) : null,
    placedOnYahoo: !!r.yahoo_placed_at,
    wonAt: iso(r.won_at),
    shipConfirmed: !!r.ship_confirmed_at,
    payDueAt: r.status === 'won' && payDueAt(r) ? payDueAt(r).toISOString() : null,
    payOverdue: r.status === 'won' && payDueAt(r) ? payDueAt(r).getTime() < Date.now() : false,
    depositVnd: Number(r.deposit_vnd),
    buyNow: Number(r.buy_now) === 1,
    offer: Number(r.is_offer) === 1,
    depositStatus: r.deposit_status,
    status: r.status,
    finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    refundedVnd: Number(r.refunded_vnd || 0),
    refundedAt: iso(r.refunded_at),
    customerNote: r.customer_note,
    adminNote: r.admin_note,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    shipFeeJpy: r.ship_fee_jpy,
    shipStatus: r.ship_status,
    outbidPriceJpy: r.outbid_price_jpy ?? null,
    delivery: r.user_email ? deliveryOf(r) : maskDelivery(deliveryOf(r), r),
    intl: intlOf(r),
    journey: journeyOf(r),
    flow: flowOf(r, live),
    estimate: estimate(jpy, r.rate_vnd, r.fee_percent, r.fee_fixed_vnd, r.ship_fee_jpy, r.payment_fee_jpy, r.tax_percent, r.final_price_jpy != null ? r.final_total_jpy : null),
    live,
    user: r.user_email ? { id: r.user_id, email: r.user_email, name: r.user_name, phone: r.user_phone || null } : undefined,
    // Thông tin tự đặt giá: chỉ trả cho quản trị viên (truy vấn admin có kèm user_email).
    auto: r.user_email
      ? {
          status: r.auto_status,
          message: r.auto_message,
          screenshotUrl: r.auto_screenshot ? `/api/admin/screens/${encodeURIComponent(r.auto_screenshot)}` : null,
          finishedAt: iso(r.auto_finished_at),
        }
      : undefined,
  };
}

function parseJpy(v, label = 'Giá tối đa') {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0 || n > MAX_JPY) throw new HttpError(400, `${label} phải là số nguyên yên (¥) hợp lệ.`);
  return n;
}

/** Cộng/trừ số dư trong một giao dịch, ghi lịch sử. amount âm = trừ. Không cho số dư âm. */
export async function changeBalance(c, userId, amount, type, { bidId = null, note = null, by = null } = {}) {
  const u = await c.one('SELECT balance_vnd FROM users WHERE id = ? FOR UPDATE', [userId]);
  if (!u) throw new HttpError(404, 'Không tìm thấy người dùng.');
  const after = Number(u.balance_vnd) + amount;
  if (after < 0) throw new HttpError(400, 'Số dư không đủ.');
  if (amount === 0) return after;
  await c.q('UPDATE users SET balance_vnd = ? WHERE id = ?', [after, userId]);
  await c.q(
    `INSERT INTO wallet_transactions (user_id, amount_vnd, balance_after, type, bid_id, note, created_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), ?)`,
    [userId, amount, after, type, bidId, note, by],
  );
  return after;
}

async function refundDeposit(c, bid, by, reason) {
  if (bid.deposit_status !== 'held') return;
  await changeBalance(c, bid.user_id, Number(bid.deposit_vnd), 'deposit_refund', {
    bidId: bid.id, note: `Hoàn cọc đơn #${bid.id}${reason ? ` (${reason})` : ''}`, by,
  });
  await c.q("UPDATE bid_requests SET deposit_status = 'refunded' WHERE id = ?", [bid.id]);
}

function publicTx(t) {
  return {
    id: t.id,
    amountVnd: Number(t.amount_vnd),
    balanceAfter: Number(t.balance_after),
    type: t.type,
    bidId: t.bid_id,
    note: t.note,
    createdAt: iso(t.created_at),
    createdBy: t.created_by_name || null,
  };
}

async function walletOf(userId) {
  const u = await one('SELECT balance_vnd FROM users WHERE id = ?', [userId]);
  const txs = await query(
    `SELECT t.*, u.name AS created_by_name FROM wallet_transactions t
     LEFT JOIN users u ON u.id = t.created_by WHERE t.user_id = ? ORDER BY t.id DESC LIMIT 100`,
    [userId],
  );
  const held = await one(
    "SELECT COUNT(*) AS n, COALESCE(SUM(deposit_vnd), 0) AS total FROM bid_requests WHERE user_id = ? AND deposit_status = 'held'",
    [userId],
  );
  return {
    balanceVnd: Number(u?.balance_vnd ?? 0),
    heldVnd: Number(held.total),
    heldCount: Number(held.n),
    transactions: txs.map(publicTx),
  };
}

function bidSettings(s, tier) {
  return {
    bidsEnabled: s.bidsEnabled,
    depositVnd: s.bidDepositVnd,
    minBalanceVnd: s.bidMinBalanceVnd,
    feePercent: tier.feePercent,
    feeFixedVnd: tier.feeFixedVnd,
    paymentFeeJpy: s.paymentFeeJpy,
    tier,
    rateVnd: s.jpyToVnd,
    topupInstructions: s.topupInstructions,
  };
}

/** Kiểm tra phiên đấu giá còn nhận giá và giá tối đa hợp lệ; trả về sản phẩm (đã tải mới). */
async function checkAuction(auctionId, maxBid, { buyNow = false } = {}) {
  const item = await getItemCached(auctionId, { fresh: true });
  // Yahoo!フリマ (nhánh 2): giá cố định, không có giờ kết thúc – chỉ cần còn đang bán.
  if (item.market === 'fm') {
    if (item.status !== 'open') throw new HttpError(400, 'Sản phẩm này đã được bán hoặc ngừng bán trên Yahoo!フリマ.');
    return item;
  }
  if (item.status && item.status !== 'open') throw new HttpError(400, 'Phiên đấu giá này đã kết thúc.');
  const endMs = new Date(item.endTime).getTime();
  if (!Number.isFinite(endMs) || endMs - Date.now() < MIN_MINUTES_BEFORE_END * 60 * 1000) {
    throw new HttpError(400, `Phiên đấu giá còn dưới ${MIN_MINUTES_BEFORE_END} phút, không kịp đặt giá hộ.`);
  }
  if (buyNow) return item; // mua ngay: giá = giá mua ngay, kiểm tra ở nơi gọi
  // Giá khách đặt (đã gồm thuế) phải LỚN HƠN giá hiện tại đã gồm thuế trên Yahoo, và hợp lệ theo bước giá Yahoo.
  const minBid = minCustomerBid(item);
  if (maxBid < minBid) {
    const tx = Number(item.taxPercent) || 0;
    throw new HttpError(400, `Giá tối đa phải lớn hơn giá hiện tại trên Yahoo (${currentPriceTaxIn(item).toLocaleString('ja-JP')} ¥${tx ? ' đã gồm thuế' : ''}): tối thiểu ${withTax(minBid, tx).toLocaleString('ja-JP')} ¥.`);
  }
  return item;
}

// ---- API cho khách: /api/bids ---------------------------------------------------

export function bidsRouter() {
  const r = express.Router();
  r.use(requireUser);

  // Ví: số dư, lịch sử, hướng dẫn nạp tiền.
  r.get('/wallet', wrap(async (req, res) => {
    const s = await getSettings();
    res.json({ ...(await walletOf(req.user.id)), settings: bidSettings(s, await userTier(req.user, s)) });
  }));

  // Danh sách đơn của tôi (đơn đang xử lý kèm giá hiện tại trên Yahoo).
  r.get('/', wrap(async (req, res) => {
    const auctionId = req.query.auctionId ? parseAuctionId(req.query.auctionId) : null;
    const rows = auctionId
      ? await query('SELECT * FROM bid_requests WHERE user_id = ? AND auction_id = ? ORDER BY id DESC LIMIT 20', [req.user.id, auctionId])
      : await query('SELECT * FROM bid_requests WHERE user_id = ? ORDER BY id DESC LIMIT 200', [req.user.id]);
    const live = req.query.live === '0' ? new Map() : await liveInfo(rows.filter((b) => OPEN_STATUSES.includes(b.status)).map((b) => b.auction_id), { fast: true });
    const user = await one('SELECT balance_vnd FROM users WHERE id = ?', [req.user.id]);
    res.json({
      bids: rows.map((b) => publicBid(b, live.get(b.auction_id) ?? null)),
      balanceVnd: Number(user.balance_vnd),
      settings: bidSettings(await getSettings(), await userTier(req.user, await getSettings())),
    });
  }));

  // Tạo đơn đặt giá.
  r.post('/', wrap(async (req, res) => {
    const s = await getSettings();
    if (!s.bidsEnabled) throw new HttpError(403, 'Hiện tạm ngừng nhận đặt giá hộ.');
    await requireTermsAccepted(req.user);
    const auctionId = parseAuctionId(req.body?.auctionId);
    if (!auctionId) throw new HttpError(400, 'Mã sản phẩm không hợp lệ.');
    const maxBid = parseJpy(req.body?.maxBidJpy);
    const note = String(req.body?.note ?? '').trim().slice(0, 500) || null;
    // "Mua ngay": khách trả trước toàn bộ (tiền hàng + phí + ship nội địa nếu đã biết) thay vì chỉ giữ cọc.
    // Mặc cả (chỉ hàng Yahoo!フリマ): giữ tiền cọc như đặt giá; người bán đồng ý thì khách thanh toán theo giá đã trả.
    const offer = req.body?.offer === true;
    const buyNow = req.body?.buyNow === true && !offer;
    if (auctionId.startsWith('fm-') && !s.fleamaEnabled) throw new HttpError(403, 'Hiện tạm ngừng nhận đơn Yahoo!フリマ.');
    if (offer && !auctionId.startsWith('fm-')) throw new HttpError(400, 'Chỉ hàng Yahoo!フリマ mới mặc cả được.');
    if (auctionId.startsWith('fm-') && !buyNow && !offer) throw new HttpError(400, 'Hàng Yahoo!フリマ chỉ mua theo giá cố định (Mua ngay) hoặc mặc cả.');

    // Kiểm tra nhanh số dư trước khi gọi Yahoo (kiểm tra lại trong giao dịch bên dưới).
    let need = Math.max(s.bidMinBalanceVnd, s.bidDepositVnd);
    if (!buyNow && Number(req.user.balance_vnd) < need) {
      throw Object.assign(new HttpError(402, `Số dư cần tối thiểu ${need.toLocaleString('vi-VN')} ₫ để đặt giá. Vui lòng nạp thêm tiền.`), { code: 'insufficient_balance' });
    }

    const tier = await userTier(req.user, s);
    const item = await checkAuction(auctionId, maxBid, { buyNow: buyNow || offer });
    if (offer) {
      // Từ 80% giá bán trở lên và thấp hơn giá bán (bằng giá bán thì dùng "Mua ngay").
      const listPrice = Number(item.price) || 0;
      const min = minOfferJpy(listPrice);
      if (!listPrice || maxBid < min || maxBid >= listPrice) {
        throw Object.assign(new HttpError(400, `Giá mặc cả phải từ ${min.toLocaleString('ja-JP')} ¥ (80% giá bán) đến dưới ${listPrice.toLocaleString('ja-JP')} ¥.`), { code: 'offer_range' });
      }
    }
    const ship = await getShippingCached(item, s.shipDestPref).catch(() => null);
    let hold = s.bidDepositVnd;
    if (buyNow) {
      const bn = Number(item.buyNowPrice) || 0;
      if (!bn) throw new HttpError(400, 'Sản phẩm này không có giá mua ngay.');
      if (maxBid !== bn) throw Object.assign(new HttpError(409, `Giá mua ngay trên Yahoo vừa đổi thành ${bn.toLocaleString('ja-JP')} ¥. Vui lòng tải lại trang.`), { code: 'amount_changed' });
      const shipJpy = ship && ['fixed', 'free'].includes(ship.status) ? Number(ship.feeJpy) || 0 : 0;
      hold = estimate(bn, s.jpyToVnd, tier.feePercent, tier.feeFixedVnd, shipJpy, s.paymentFeeJpy, Number(item.taxPercent) || 0).totalVnd;
      const expected = req.body?.expectedHoldVnd;
      if (expected !== undefined && expected !== null && Number(expected) !== hold) {
        throw Object.assign(new HttpError(409, `Số tiền cần thanh toán vừa thay đổi thành ${hold.toLocaleString('vi-VN')} ₫ (giá, phí ship hoặc tỷ giá được cập nhật). Vui lòng xem lại và xác nhận lại.`), { code: 'amount_changed' });
      }
      need = hold;
      if (Number(req.user.balance_vnd) < need) {
        throw Object.assign(new HttpError(402, `Mua ngay cần thanh toán đủ ${need.toLocaleString('vi-VN')} ₫. Số dư hiện tại chưa đủ, vui lòng nạp thêm.`), { code: 'insufficient_balance' });
      }
    }
    let titleVi = null;
    try {
      titleVi = (await translateMany([item.title])).texts[0];
    } catch {
      /* không dịch được thì thôi */
    }

    const bidId = await withTransaction(async (c) => {
      const u = await c.one('SELECT balance_vnd FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      if (Number(u.balance_vnd) < need) {
        throw new HttpError(402, buyNow
          ? `Mua ngay cần thanh toán đủ ${need.toLocaleString('vi-VN')} ₫. Số dư hiện tại chưa đủ, vui lòng nạp thêm.`
          : `Số dư cần tối thiểu ${need.toLocaleString('vi-VN')} ₫ để đặt giá. Vui lòng nạp thêm tiền.`);
      }
      const dup = await c.one(
        "SELECT id FROM bid_requests WHERE user_id = ? AND auction_id = ? AND status IN ('pending','placed') LIMIT 1",
        [req.user.id, auctionId],
      );
      if (dup) throw new HttpError(409, `Bạn đã có đơn #${dup.id} đang xử lý cho sản phẩm này. Hãy đổi giá trong đơn đó.`);
      const wonDup = await c.one(
        "SELECT id FROM bid_requests WHERE user_id = ? AND auction_id = ? AND status IN ('won','completed') LIMIT 1",
        [req.user.id, auctionId],
      );
      if (wonDup) throw new HttpError(409, `Bạn đã thắng sản phẩm này (đơn #${wonDup.id}). Vui lòng xem ở mục Đơn đấu giá.`);
      const ins = await c.q(
        `INSERT INTO bid_requests (user_id, auction_id, title, title_vi, image_url, end_time, price_at_request_jpy, max_bid_jpy,
           rate_vnd, fee_percent, fee_fixed_vnd, deposit_vnd, ship_fee_jpy, ship_status, status, customer_note, created_at, updated_at, updated_by, payment_fee_jpy, tax_percent, buy_now)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, UTC_TIMESTAMP(), UTC_TIMESTAMP(), ?, ?, ?, ?)`,
        [
          req.user.id, auctionId, item.title.slice(0, 500), titleVi ? titleVi.slice(0, 500) : null,
          item.images[0]?.thumb?.slice(0, 1000) || null, toMysqlDate(item.endTime), item.price, maxBid,
          s.jpyToVnd, tier.feePercent, tier.feeFixedVnd, hold, ship?.feeJpy ?? null, ship?.status ?? 'unknown', note, req.user.id,
          s.paymentFeeJpy, Number(item.taxPercent) || 0, buyNow ? 1 : 0,
        ],
      );
      if (offer) await c.q('UPDATE bid_requests SET is_offer = 1 WHERE id = ?', [ins.insertId]);
      await changeBalance(c, req.user.id, -hold, 'deposit_hold', {
        bidId: ins.insertId, note: offer ? `Cọc mặc cả フリマ đơn #${ins.insertId}` : buyNow ? `Thanh toán trước (mua ngay) đơn #${ins.insertId}` : `Cọc đơn #${ins.insertId}`, by: req.user.id,
      });
      return ins.insertId;
    });

    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [bidId]);
    const u = await one('SELECT balance_vnd FROM users WHERE id = ?', [req.user.id]);
    // Sản phẩm khách đã đặt giá tự vào giỏ hàng để theo dõi (giỏ đầy thì bỏ qua, không ảnh hưởng đơn).
    await addCartItem(req.user.id, auctionId).catch(() => false);
    await notifyAdmins({
      type: 'admin_order', bidId, link: '/admin#bids',
      title: offer ? `💬 Đơn MẶC CẢ フリマ mới ${orderCode(bidId)}: ${maxBid.toLocaleString('ja-JP')} ¥ (giá bán ${Number(item.price).toLocaleString('ja-JP')} ¥, giữ cọc)` : buyNow ? `🛒 Đơn MUA NGAY mới ${orderCode(bidId)} (đã trả trước)` : `🆕 Đơn đặt giá mới ${orderCode(bidId)}`,
      message: `${req.user.name} (${req.user.email}${req.user.phone ? ` · ${req.user.phone}` : ''}) ${buyNow ? `mua ngay ${Number(bid.max_bid_jpy).toLocaleString('ja-JP')} ¥, đã trả trước ${hold.toLocaleString('vi-VN')} ₫,` : `đặt giá tối đa ${Number(bid.max_bid_jpy).toLocaleString('ja-JP')} ¥`} cho "${String(bid.title_vi || bid.title || '').slice(0, 80)}" (${bid.auction_id}).${bid.end_time ? ` Kết thúc: ${new Date(bid.end_time).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}.` : ''}${bid.customer_note ? ` Ghi chú: ${bid.customer_note}` : ''}`,
    }).catch(() => {});
    res.status(201).json({ bid: publicBid(bid), balanceVnd: Number(u.balance_vnd), cartCount: await cartCount(req.user.id) });
  }));

  // Phiếu nhận hàng: mã đơn + mã vận đơn + QR (QR chứa mã đơn để kho quét/tìm nhanh).
  r.get('/:id/slip', wrap(async (req, res) => {
    const b = await one('SELECT * FROM bid_requests WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
    if (!b) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (!['won', 'completed'].includes(b.status)) throw new HttpError(400, 'Phiếu nhận hàng chỉ có cho đơn đã thắng.');
    if (!pickupRevealed(b)) throw new HttpError(403, 'Vui lòng thanh toán phí vận chuyển Nhật–Việt để nhận mã đơn hàng và phiếu nhận hàng.', 'intl_unpaid');
    const code = orderCode(b.id);
    const qrSvg = await QRCode.toString(code, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
    res.json({
      code, qrSvg, title: b.title, titleVi: b.title_vi, status: b.status, customer: { name: req.user.name, email: req.user.email, phone: req.user.phone || null },
      journey: journeyOf(b), delivery: maskDelivery(deliveryOf(b), b),
    });
  }));

  // Nâng giá tối đa (đơn chờ duyệt hoặc đã đặt) -> đơn quay về "chờ duyệt" để quản trị viên cập nhật trên Yahoo.
  r.patch('/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const maxBid = parseJpy(req.body?.maxBidJpy);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ? AND user_id = ?', [id, req.user.id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (!OPEN_STATUSES.includes(bid.status)) throw new HttpError(400, 'Đơn này không còn sửa được.');
    if (Number(bid.buy_now) === 1) throw new HttpError(400, 'Đơn mua ngay không đổi giá được.');
    if (Number(bid.is_offer) === 1) throw new HttpError(400, 'Đơn mặc cả không đổi giá được: hủy đơn (khi Omise chưa gửi) rồi mặc cả lại.');
    if (maxBid === Number(bid.max_bid_jpy)) throw new HttpError(400, 'Giá mới giống giá tối đa hiện tại.');
    // Sửa giá (lên hoặc xuống, kể cả đơn đã đặt trên Yahoo) miễn giá mới >= giá hiện tại trên Yahoo + một bước giá
    // (kiểm tra ở checkAuction, theo giá mới nhất từ Yahoo).
    await checkAuction(bid.auction_id, maxBid);
    const result = await withTransaction(async (c) => {
      const cur = await c.one('SELECT status FROM bid_requests WHERE id = ? FOR UPDATE', [id]);
      if (!OPEN_STATUSES.includes(cur.status)) throw new HttpError(409, 'Đơn vừa được cập nhật, vui lòng tải lại.');
      await c.q(
        `UPDATE bid_requests SET max_bid_jpy = ?, status = 'pending', updated_at = UTC_TIMESTAMP(), updated_by = ?,
           outbid_price_jpy = NULL, outbid_at = NULL,
           auto_status = IF(auto_status IN ('queued','running'), auto_status, 'none'), auto_message = IF(auto_status IN ('queued','running'), auto_message, NULL)
         WHERE id = ?`,
        [maxBid, req.user.id, id],
      );
      return c.one('SELECT * FROM bid_requests WHERE id = ?', [id]);
    });
    if (bid.yahoo_placed_at) {
      await notifyAdmins({
        type: 'admin_raise', bidId: id, link: '/admin#bids',
        title: `${maxBid > Number(bid.max_bid_jpy) ? '⬆️' : '⬇️'} Khách đổi giá đơn ${orderCode(id)}`,
        message: `${req.user.name} (${req.user.email}) đổi giá tối đa từ ${Number(bid.max_bid_jpy).toLocaleString('ja-JP')} ¥ lên ${maxBid.toLocaleString('ja-JP')} ¥ (giá đặt trên Yahoo, chưa thuế) cho "${String(bid.title_vi || bid.title || '').slice(0, 80)}". Cập nhật giá mới trên Yahoo.`,
      }).catch(() => {});
    }
    res.json({ bid: publicBid(result) });
  }));

  // Khách thanh toán đơn thắng bằng số dư.
  r.post('/:id/pay', wrap(async (req, res) => {
    const bid = await payFromWallet(Number(req.params.id), { userId: req.user.id, by: req.user.id, expectedDueVnd: req.body?.expectedDueVnd ?? null });
    const u = await one('SELECT balance_vnd FROM users WHERE id = ?', [req.user.id]);
    res.json({ bid: publicBid(bid), balanceVnd: Number(u.balance_vnd) });
  }));

  // Khách hủy đơn (chỉ khi còn chờ duyệt) -> hoàn cọc.
  // Khách tự cập nhật giá hiện tại của đơn đang đấu (vd lúc cuối giờ).
  // Mỗi khách tối đa 1 lần / 15 giây; mọi người dùng chung bản tải mới nhất (Yahoo chỉ được hỏi tối đa 1 lần / 15 giây / phiên).
  r.post('/:id/refresh', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const last = refreshAt.get(req.user.id) || 0;
    const wait = Math.ceil((last + REFRESH_GAP_MS - Date.now()) / 1000);
    if (wait > 0) throw new HttpError(429, `Vừa cập nhật xong, thử lại sau ${wait} giây.`);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ? AND user_id = ?', [id, req.user.id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (!OPEN_STATUSES.includes(bid.status)) throw new HttpError(400, 'Chỉ cập nhật giá cho đơn đang đấu giá.');
    refreshAt.set(req.user.id, Date.now());
    if (refreshAt.size > 5000) refreshAt.delete(refreshAt.keys().next().value);
    // Mỗi đơn: Yahoo chỉ được hỏi tối đa 1 lần / 3 phút (bấm sớm hơn thì nhận bản mới nhất đang có).
    await getItemCached(bid.auction_id).then((it) => {
      if (it.stale) throw new HttpError(503, it.staleReason || 'Yahoo đang tạm không phản hồi, vui lòng thử lại sau.');
    });
    const live = (await liveInfo([bid.auction_id])).get(bid.auction_id) ?? null;
    res.json({ bid: publicBid(bid, live) });
  }));

  r.post('/:id/cancel', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const result = await withTransaction(async (c) => {
      const bid = await c.one('SELECT * FROM bid_requests WHERE id = ? AND user_id = ? FOR UPDATE', [id, req.user.id]);
      if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
      // Đơn đã thắng mà chưa thanh toán: khách tự hủy = bỏ đơn, mất tiền cọc (theo điều khoản).
      if (bid.status === 'won') {
        if (req.body?.confirmForfeit !== true) throw new HttpError(400, 'Hủy đơn đã thắng sẽ mất tiền cọc. Vui lòng xác nhận.', 'confirm_forfeit');
        await c.q(`UPDATE bid_requests SET status = 'forfeited', deposit_status = IF(deposit_status = 'held', 'forfeited', deposit_status),
          admin_note = COALESCE(admin_note, 'Khách tự hủy đơn đã thắng'), updated_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?`, [req.user.id, id]);
        return { bid: await c.one('SELECT * FROM bid_requests WHERE id = ?', [id]), kind: 'forfeited', prev: bid };
      }
      if (bid.status !== 'pending' || bid.yahoo_placed_at) {
        throw new HttpError(400, bid.status === 'placed' || bid.yahoo_placed_at
          ? 'Đơn đã được đặt giá trên Yahoo nên không rút lại được. Nếu thắng mà không thanh toán thì sẽ mất tiền cọc.'
          : 'Đơn này không hủy được.');
      }
      if (['queued', 'running'].includes(bid.auto_status)) {
        throw new HttpError(400, 'Đơn đang được hệ thống đặt giá trên Yahoo, không hủy được lúc này.');
      }
      await c.q("UPDATE bid_requests SET status = 'cancelled', updated_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?", [req.user.id, id]);
      await refundDeposit(c, bid, req.user.id, 'khách hủy');
      return { bid: await c.one('SELECT * FROM bid_requests WHERE id = ?', [id]), kind: 'cancelled', prev: bid };
    });
    const name = (result.prev.title_vi || result.prev.title || '').slice(0, 80);
    await notifyAdmins({
      type: 'admin_cancel', bidId: id, link: '/admin#bids',
      title: result.kind === 'forfeited' ? `⚠️ Khách hủy đơn đã thắng #${id}` : `Khách hủy đơn #${id}`,
      message: `${req.user.name} (${req.user.email}) đã hủy "${name}".${result.kind === 'forfeited' ? ' Đơn đã thắng chưa thanh toán: giữ tiền cọc, không cần mua hàng.' : ' Đơn chưa đặt giá, cọc đã hoàn.'}`,
    }).catch(() => {});
    const u = await one('SELECT balance_vnd FROM users WHERE id = ?', [req.user.id]);
    res.json({ bid: publicBid(result.bid), kind: result.kind, balanceVnd: Number(u.balance_vnd) });
  }));

  return r;
}

// ---- API quản trị: /api/admin/bids, /api/admin/users/:id/wallet -----------------

export function adminBidsRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  r.get('/bids', wrap(async (req, res) => {
    const pageSize = 30;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const where = [];
    const params = [];
    const status = String(req.query.status || '');
    const queue = String(req.query.queue || '');
    if (queueWhere(queue)) where.push(`(${queueWhere(queue)})`);
    else if (status === 'open') where.push("b.status IN ('pending','placed')");
    else if (status === 'to_deliver') where.push("b.status = 'completed' AND b.finished_at IS NULL");
    else if (STATUSES.includes(status)) {
      where.push('b.status = ?');
      params.push(status);
    }
    const q = String(req.query.q || '').trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      // Tìm theo mã đơn (DG000123 / #123), mã vận đơn (Nhật hoặc Việt Nam), mã sản phẩm, tên hàng, khách.
      const codeId = parseOrderCode(q);
      const trackNo = q.replace(/[\s-]/g, '');
      where.push(`(b.auction_id LIKE ? OR b.title LIKE ? OR b.title_vi LIKE ? OR u.email LIKE ? OR u.name LIKE ?
        OR b.jp_tracking = ? OR b.delivery_tracking = ? OR u.phone = ?${codeId ? ' OR b.id = ?' : ''})`);
      params.push(like, like, like, like, like, trackNo, q, trackNo.replace(/^\+84/, '0'), ...(codeId ? [codeId] : []));
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((await one(`SELECT COUNT(*) AS n FROM bid_requests b JOIN users u ON u.id = b.user_id ${whereSql}`, params)).n);
    const openFirst = ['open', 'pending', 'placed'].includes(status) || ['approve', 'result', 'bidding'].includes(queue);
    const listSql = `SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id
       ${whereSql} ORDER BY ${openFirst ? 'b.end_time ASC, b.id ASC' : 'b.updated_at DESC, b.id DESC'}
       LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    // fresh=1 (nút "Cập nhật giá" của admin): đọc lại giá trên Yahoo ngay, đồng bộ thuế, báo khách bị vượt giá,
    // và đọc lại phí ship của các đơn có phí ship chưa chắc chắn (miễn phí / chưa rõ / báo sau) – trước khi tải danh sách.
    const fresh = req.query.fresh === '1';
    if (fresh) await refreshOrderShipping(await query(listSql, params), (await getSettings()).shipDestPref).catch(() => 0);
    const rows = await query(listSql, params);
    const live = await liveInfo(rows.filter((b) => OPEN_STATUSES.includes(b.status)).map((b) => b.auction_id), { fresh, fast: true });
    if (fresh) await checkOutbids().catch(() => 0);
    const countRows = await query('SELECT status, COUNT(*) AS n FROM bid_requests GROUP BY status');
    const counts = Object.fromEntries(STATUSES.map((st) => [st, 0]));
    for (const c of countRows) counts[c.status] = Number(c.n);
    const toDeliver = Number((await one("SELECT COUNT(*) AS n FROM bid_requests WHERE status = 'completed' AND finished_at IS NULL")).n);
    // Số đơn trong từng hàng đợi "Việc cần làm" (+ số đơn quá lâu chưa xử lý).
    const queues = {};
    const qRow = await one(`SELECT ${ADMIN_QUEUES.map(([k, , w]) => `SUM(CASE WHEN ${w} THEN 1 ELSE 0 END) AS \`${k}\``).join(', ')} FROM bid_requests b`);
    for (const [k, label, , waiting] of ADMIN_QUEUES) queues[k] = { label, n: Number(qRow?.[k] || 0), waiting: !!waiting };
    res.json({ bids: rows.map((b) => publicBid(b, live.get(b.auction_id) ?? null)), total, page, pageSize, counts, toDeliver, queues });
  }));

  // ---- Sửa đơn toàn quyền (admin) ----------------------------------------------------------------
  // Sửa trực tiếp mọi trường của đơn, không theo luồng: trạng thái, giá, phí, cọc, hành trình, phí ship, giao hàng, hoàn thành.
  // KHÔNG tự cộng/trừ ví (tiền dùng "Hủy / hoàn tiền" hoặc điều chỉnh ví). Bắt buộc lý do; mọi thay đổi ghi vào lịch sử đơn.
  r.put('/bids/:id/edit', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    const b = req.body || {};
    const reason = String(b.reason ?? '').trim().slice(0, 300);
    if (!reason) throw new HttpError(400, 'Hãy ghi lý do sửa đơn.');
    const set = [];
    const params = [];
    const changes = [];
    const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
    const intOrNull = (v, label, { nullable = true, max = 1e10 } = {}) => {
      if (v === '' || v === null || v === undefined) {
        if (!nullable) throw new HttpError(400, `${label}: không được để trống.`);
        return null;
      }
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > max) throw new HttpError(400, `${label}: phải là số nguyên không âm.`);
      return n;
    };
    const put = (col, val, label, show = (x) => (x === null ? '—' : String(x))) => {
      const cur = bid[col];
      const norm = (x) => (x === null || x === undefined ? null : /^-?\d+(\.\d+)?$/.test(String(x)) ? String(Number(x)) : String(x));
      const same = norm(cur) === norm(val);
      if (same) return;
      set.push(`${col} = ?`);
      params.push(val);
      changes.push(`${label}: ${show(cur ?? null)} → ${show(val)}`);
    };
    // Cột thời điểm bật/tắt (đã tới kho Nhật, đã thanh toán phí ship…): true = đặt thời điểm hiện tại nếu chưa có.
    const flag = (key, col, label) => {
      if (!has(key)) return;
      const on = !!b[key];
      if (on && !bid[col]) { set.push(`${col} = UTC_TIMESTAMP()`); changes.push(`${label}: bật`); }
      if (!on && bid[col]) { set.push(`${col} = NULL`); changes.push(`${label}: tắt`); }
    };
    if (has('status')) {
      if (!STATUSES.includes(b.status)) throw new HttpError(400, 'Trạng thái không hợp lệ.');
      put('status', b.status, 'Trạng thái');
      if (['won', 'completed', 'forfeited'].includes(b.status) && !bid.won_at) set.push('won_at = UTC_TIMESTAMP()');
      if (b.status !== 'placed' && b.status !== 'pending') set.push('outbid_price_jpy = NULL');
    }
    if (has('maxBidJpy')) put('max_bid_jpy', intOrNull(b.maxBidJpy, 'Giá tối đa', { nullable: false, max: MAX_JPY }), 'Giá tối đa (¥)');
    if (has('finalPriceJpy')) put('final_price_jpy', intOrNull(b.finalPriceJpy, 'Giá thắng', { max: MAX_JPY }), 'Giá thắng Yahoo (¥, chưa thuế)');
    if (has('finalTotalJpy')) put('final_total_jpy', intOrNull(b.finalTotalJpy, 'Tiền hàng', { max: MAX_JPY }), 'Tiền hàng khách trả (¥)');
    if (has('shipFeeJpy')) put('ship_fee_jpy', intOrNull(b.shipFeeJpy, 'Phí ship nội địa', { max: 1e7 }), 'Ship nội địa (¥)');
    flag('shipConfirmed', 'ship_confirmed_at', 'Đã xác nhận hóa đơn');
    if (has('extraFeeVnd')) put('extra_fee_vnd', intOrNull(b.extraFeeVnd, 'Phụ phí', { nullable: false }), 'Phụ phí (₫)');
    if (has('depositStatus')) {
      if (!['held', 'refunded', 'captured', 'forfeited'].includes(b.depositStatus)) throw new HttpError(400, 'Trạng thái cọc không hợp lệ.');
      put('deposit_status', b.depositStatus, 'Trạng thái cọc');
    }
    flag('jpArrived', 'jp_arrived_at', 'Tới kho Nhật');
    flag('vnArrived', 'vn_arrived_at', 'Về kho Việt Nam');
    if (has('intlWeightKg')) {
      const w = b.intlWeightKg === '' || b.intlWeightKg === null ? null : Number(b.intlWeightKg);
      if (w !== null && !(w > 0 && w < 1000)) throw new HttpError(400, 'Cân nặng không hợp lệ.');
      put('intl_weight_kg', w, 'Cân nặng (kg)', (x) => (x === null ? '—' : String(Number(x))));
    }
    if (has('intlFeeVnd')) put('intl_fee_vnd', intOrNull(b.intlFeeVnd, 'Phí ship Nhật–Việt'), 'Phí ship Nhật–Việt (₫)');
    flag('intlPaid', 'intl_paid_at', 'Đã thu phí ship Nhật–Việt');
    if (has('deliveryMethod')) {
      const m = b.deliveryMethod || null;
      if (m !== null && !['pickup', 'ship'].includes(m)) throw new HttpError(400, 'Cách nhận hàng không hợp lệ.');
      put('delivery_method', m, 'Cách nhận hàng');
      if (m && !bid.delivery_status && !has('deliveryStatus')) set.push("delivery_status = 'requested'");
    }
    if (has('deliveryStatus')) {
      const st = b.deliveryStatus || null;
      if (st !== null && !DELIVERY_STATUSES.includes(st)) throw new HttpError(400, 'Trạng thái giao hàng không hợp lệ.');
      put('delivery_status', st, 'Trạng thái giao hàng');
    }
    if (has('deliveryTracking')) put('delivery_tracking', String(b.deliveryTracking ?? '').trim().slice(0, 120) || null, 'Mã vận đơn giao hàng');
    flag('finished', 'finished_at', 'Đơn hoàn thành');
    if (has('adminNote')) put('admin_note', String(b.adminNote ?? '').trim().slice(0, 500) || null, 'Ghi chú gửi khách');
    if (!changes.length) throw new HttpError(400, 'Không có gì thay đổi.');
    if (set.some((x) => x.startsWith('delivery_'))) set.push('delivery_updated_at = UTC_TIMESTAMP()');
    set.push('ended_checked_at = NULL');
    await query(`UPDATE bid_requests SET ${set.join(', ')} WHERE id = ?`, [...params, id]);
    await addEvent(id, 'admin_edit', 'Quản trị viên sửa đơn', `${changes.join('; ')} · Lý do: ${reason}`).catch(() => {});
    if (b.notify) {
      await createNotification(bid.user_id, {
        type: 'bid', bidId: id, title: `Đơn ${orderCode(id)} đã được cập nhật`,
        message: `${changes.join('; ')}. Lý do: ${reason}`, link: '/orders',
      }).catch(() => {});
    }
    const row = await one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id]);
    res.json({ bid: publicBid(row), changes });
  }));

  // ---- Hủy / hoàn tiền đơn khách đã thanh toán --------------------------------------------------
  // Số tiền khách đã trả qua ví cho đơn (thanh toán hóa đơn, phí ship Nhật–Việt, cọc đã trừ) trừ đi phần đã hoàn.
  const paidNetVnd = async (c, id) => {
    const row = await c.one('SELECT COALESCE(-SUM(amount_vnd), 0) AS n FROM wallet_transactions WHERE bid_id = ?', [id]);
    return Math.max(0, Number(row.n));
  };
  r.get('/bids/:id/refund', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    const refundableVnd = await paidNetVnd({ one }, id);
    const txs = await query("SELECT type, amount_vnd, note, created_at FROM wallet_transactions WHERE bid_id = ? ORDER BY id", [id]);
    res.json({
      refundableVnd,
      refundedVnd: Number(bid.refunded_vnd || 0),
      transactions: txs.map((t) => ({ type: t.type, amountVnd: Number(t.amount_vnd), note: t.note, createdAt: iso(t.created_at) })),
    });
  }));
  r.post('/bids/:id/refund', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const reason = String(req.body?.reason ?? '').trim().slice(0, 300);
    if (reason.length < 3) throw new HttpError(400, 'Nhập lý do hủy / hoàn tiền (khách sẽ thấy lý do này).');
    const cancel = req.body?.cancel !== false;
    const amount = Number(req.body?.amountVnd);
    if (!Number.isInteger(amount) || amount < 0 || amount > MAX_VND || (!cancel && amount === 0)) {
      throw new HttpError(400, 'Số tiền hoàn phải là số nguyên ₫ không âm.');
    }
    const result = await withTransaction(async (c) => {
      const bid = await c.one('SELECT * FROM bid_requests WHERE id = ? FOR UPDATE', [id]);
      if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
      if (bid.status !== 'completed') throw new HttpError(400, 'Chỉ hủy / hoàn tiền cho đơn khách đã thanh toán.');
      const max = await paidNetVnd(c, id);
      if (amount > max) throw new HttpError(400, `Chỉ hoàn được tối đa ${fmtVnd(max)} (số tiền khách đã trả qua ví cho đơn này).`);
      if (amount > 0) {
        await changeBalance(c, bid.user_id, amount, 'refund', { bidId: id, note: `${cancel ? 'Hủy đơn, hoàn tiền' : 'Hoàn tiền'} ${orderCode(id)}: ${reason}`.slice(0, 255), by: req.user.id });
      }
      await c.q(
        `UPDATE bid_requests SET refunded_vnd = refunded_vnd + ?, refunded_at = UTC_TIMESTAMP(),
           status = IF(?, 'cancelled', status), deposit_status = IF(? AND deposit_status = 'captured', 'refunded', deposit_status),
           admin_note = ?, updated_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?`,
        [amount, cancel ? 1 : 0, cancel ? 1 : 0, `${cancel ? 'Hủy & hoàn tiền' : 'Hoàn tiền'}: ${reason}`.slice(0, 500), req.user.id, id],
      );
      return { bid, after: await c.one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id]) };
    });
    const name = String(result.bid.title_vi || result.bid.title || '').slice(0, 80);
    await addEvent(id, cancel ? 'cancelled' : 'refund', cancel ? 'Đơn đã hủy' : 'Hoàn tiền', `${amount ? `Hoàn ${fmtVnd(amount)} về ví. ` : ''}${reason}`).catch(() => {});
    await createNotification(result.bid.user_id, {
      type: 'order', bidId: id, link: '/orders',
      title: cancel ? `${orderCode(id)}: đơn đã được hủy${amount ? ' và hoàn tiền' : ''}` : `${orderCode(id)}: đã hoàn tiền`,
      message: `${cancel ? `Đơn "${name}" đã được Omise hủy.` : `Omise đã hoàn một phần tiền cho đơn "${name}".`}${amount ? ` Số tiền ${fmtVnd(amount)} đã được hoàn về ví của bạn.` : ''}\nLý do: ${reason}`,
    }).catch(() => {});
    res.json({ bid: publicBid(result.after), refundedVnd: amount });
  }));

  // Admin thấy trên Yahoo đơn đã bị người khác trả cao hơn -> báo khách đổi (tăng) giá.
  r.post('/bids/:id/outbid', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (bid.status !== 'placed') throw new HttpError(400, 'Chỉ báo bị vượt giá cho đơn đã đặt giá trên Yahoo.');
    const item = await getItemCached(bid.auction_id, { fresh: true }).catch(() => null);
    if (item?.status && item.status !== 'open') throw new HttpError(400, 'Phiên trên Yahoo đã kết thúc – hãy cập nhật kết quả thắng/thua.');
    const price = item?.price ?? Number(bid.max_bid_jpy);
    await query('UPDATE bid_requests SET outbid_price_jpy = ?, outbid_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?', [price, req.user.id, id]);
    const tax = Number(item?.taxPercent ?? bid.tax_percent) || 0;
    const curTaxIn = item ? currentPriceTaxIn(item) : withTax(price, tax);
    // Đã bị vượt: đối thủ ít nhất bằng giá tối đa của khách -> gợi ý từ giá tối đa hiện tại + 1 bước (và > giá Yahoo).
    const max = Number(bid.max_bid_jpy);
    const minNew = withTax(Math.max(item ? minCustomerBid(item) : 0, max + bidIncrement(max)), tax);
    const note = String(req.body?.note ?? '').trim().slice(0, 300);
    await createNotification(bid.user_id, {
      type: 'outbid', bidId: id, link: `/item/${bid.auction_id}`,
      title: `⚠️ ${orderCode(id)}: đã bị trả giá cao hơn trên Yahoo`,
      message: `"${String(bid.title_vi || bid.title || '').slice(0, 100)}": giá trên Yahoo hiện là ${fmtJpy(curTaxIn)}${tax ? ' (gồm thuế)' : ''}, giá tối đa của bạn ${fmtJpy(withTax(bid.max_bid_jpy, tax))} không còn dẫn đầu.${minNew ? ` Đổi giá từ ${fmtJpy(minNew)} trở lên nếu muốn tiếp tục đấu.` : ' Đổi giá nếu muốn tiếp tục đấu.'}${note ? `\nGhi chú: ${note}` : ''}`,
    });
    const after = await one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id]);
    res.json({ bid: publicBid(after) });
  }));

  // Xác nhận phí ship nội địa Nhật của đơn thắng (admin đã xem trên Yahoo / người bán đã báo) -> khách thanh toán được.
  r.post('/bids/:id/ship-confirm', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const fee = Number(req.body?.shipFeeJpy);
    if (req.body?.shipFeeJpy === undefined || req.body.shipFeeJpy === '' || req.body.shipFeeJpy === null
      || !Number.isInteger(fee) || fee < 0 || fee > 1_000_000) {
      throw new HttpError(400, 'Nhập phí ship nội địa (số nguyên ¥, 0 nếu người bán trả).');
    }
    // Tiền hàng khách trả (¥, đã gồm thuế nếu có) – không gửi thì giữ số đang có.
    const goodsIn = req.body?.finalTotalJpy;
    const goods = goodsIn === undefined || goodsIn === null || goodsIn === '' ? null : parseJpy(goodsIn, 'Tiền hàng');
    const after = await withTransaction(async (c) => {
      const bid = await c.one('SELECT * FROM bid_requests WHERE id = ? FOR UPDATE', [id]);
      if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
      if (bid.status !== 'won') throw new HttpError(400, 'Chỉ xác nhận hóa đơn cho đơn đã thắng, chưa thanh toán.');
      await c.q(`UPDATE bid_requests SET ship_fee_jpy = ?, ship_status = ?, final_total_jpy = COALESCE(?, final_total_jpy),
          ship_confirmed_at = UTC_TIMESTAMP(), pay_reminded_at = NULL, pay_overdue_at = NULL, updated_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?`,
      [fee, fee === 0 ? 'free' : 'fixed', goods, req.user.id, id]);
      return c.one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id]);
    });
    const inv = invoiceOf(after);
    const due = payDueAt(after);
    await addEvent(id, 'ship', 'Xác nhận phí ship nội địa', fee ? fmtJpy(fee) : 'Người bán trả').catch(() => {});
    // Đơn mua ngay đã trả đủ -> tự ghi nhận thanh toán, không cần báo "hóa đơn sẵn sàng".
    const settled = await settlePrepaid(id);
    if (settled) return res.json({ bid: publicBid(await one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id])) });
    await createNotification(after.user_id, {
      type: 'order', bidId: id, link: '/orders',
      title: `💳 ${orderCode(id)}: hóa đơn sẵn sàng thanh toán`,
      message: `Giá thắng: ${fmtJpy(inv.goodsJpy)}. Phí ship nội địa Nhật: ${fee ? fmtJpy(fee) : 'người bán trả (0 ¥)'}. Tổng cần thanh toán: ${fmtVnd(inv.dueVnd)}. Vui lòng thanh toán trước ${fmtDue(due)} (hạn ${cachedSettings()?.paymentDeadlineDays ?? 3} ngày); quá hạn sẽ mất tiền cọc.`,
    }).catch(() => {});
    res.json({ bid: publicBid(after) });
  }));

  // Sửa giá đơn đã thắng (chưa thanh toán): giá thắng ĐÃ GỒM THUẾ, phí ship nội địa, phụ phí – kèm lý do gửi khách.
  r.post('/bids/:id/price', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const reason = String(b.reason ?? '').trim().slice(0, 300);
    if (!reason) throw new HttpError(400, 'Hãy nhập lý do sửa giá (gửi cho khách).');
    const result = await withTransaction(async (c) => {
      const bid = await c.one('SELECT * FROM bid_requests WHERE id = ? FOR UPDATE', [id]);
      if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
      if (bid.status !== 'won') throw new HttpError(400, bid.status === 'completed' ? 'Đơn đã thanh toán, không sửa giá được nữa.' : 'Chỉ sửa giá được đơn đã thắng, chưa thanh toán.');
      let finalPrice = Number(bid.final_price_jpy);
      let finalTotal = goodsOf(bid);
      if (b.finalPriceTaxInJpy !== undefined && b.finalPriceTaxInJpy !== '' && b.finalPriceTaxInJpy !== null) {
        // Số admin nhập = tiền hàng khách phải trả (đã gồm thuế nếu có) -> chốt nguyên số.
        finalTotal = parseJpy(b.finalPriceTaxInJpy, 'Giá thắng');
        if (finalTotal !== goodsOf(bid)) finalPrice = finalTotal;
      }
      let shipFee = bid.ship_fee_jpy;
      let shipStatus = bid.ship_status;
      if (b.shipFeeJpy !== undefined) {
        if (b.shipFeeJpy === null || b.shipFeeJpy === '') {
          shipFee = null;
        } else {
          shipFee = Number(b.shipFeeJpy);
          if (!Number.isInteger(shipFee) || shipFee < 0 || shipFee > 1_000_000) throw new HttpError(400, 'Phí ship phải là số nguyên ¥ không âm.');
          shipStatus = shipFee === 0 ? 'free' : 'fixed';
        }
      }
      let extraFee = Number(bid.extra_fee_vnd || 0);
      if (b.extraFeeVnd !== undefined && b.extraFeeVnd !== '') {
        extraFee = Number(b.extraFeeVnd);
        if (!Number.isInteger(extraFee) || extraFee < 0 || extraFee > MAX_VND) throw new HttpError(400, 'Phụ phí phải là số nguyên ₫ không âm.');
      }
      const before = invoiceOf(bid);
      await c.q(
        `UPDATE bid_requests SET final_price_jpy = ?, final_total_jpy = ?, ship_fee_jpy = ?, ship_status = ?, extra_fee_vnd = ?,
           ship_confirmed_at = IF(?, COALESCE(ship_confirmed_at, UTC_TIMESTAMP()), ship_confirmed_at), updated_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?`,
        [finalPrice, finalTotal, shipFee, shipStatus, extraFee, b.shipFeeJpy !== undefined && b.shipFeeJpy !== null && b.shipFeeJpy !== '' ? 1 : 0, req.user.id, id],
      );
      const after = await c.one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id]);
      return { before, after };
    });
    const { before, after } = result;
    const inv = invoiceOf(after);
    const lines = [];
    if (before.goodsJpy !== inv.goodsJpy) lines.push(`giá thắng ${fmtJpy(before.goodsJpy)} → ${fmtJpy(inv.goodsJpy)}`);
    if ((before.shipFeeJpy ?? null) !== (inv.shipFeeJpy ?? null)) lines.push(`phí ship nội địa ${before.shipFeeJpy === null || before.shipFeeJpy === undefined ? 'chưa có' : fmtJpy(before.shipFeeJpy)} → ${inv.shipFeeJpy === null || inv.shipFeeJpy === undefined ? 'chưa có' : fmtJpy(inv.shipFeeJpy)}`);
    if (before.extraFeeVnd !== inv.extraFeeVnd) lines.push(`phụ phí ${fmtVnd(before.extraFeeVnd)} → ${fmtVnd(inv.extraFeeVnd)}`);
    if (!lines.length) throw new HttpError(400, 'Không có gì thay đổi.');
    await addEvent(id, 'price', 'Cập nhật giá', `${lines.join('; ')}. Lý do: ${reason}`.slice(0, 500));
    await createNotification(after.user_id, {
      type: 'order', bidId: id, link: '/orders',
      title: `${orderCode(id)}: cập nhật hóa đơn`,
      message: `Hóa đơn đơn ${orderCode(id)} được điều chỉnh: ${lines.join('; ')}. Tổng cần thanh toán: ${fmtVnd(before.dueVnd)} → ${fmtVnd(inv.dueVnd)}. Lý do: ${reason}`,
    }).catch(() => {});
    const settled = await settlePrepaid(id);
    res.json({ bid: publicBid(settled ? await one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id]) : after), changes: lines });
  }));

  r.post('/bids/:id/status', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const next = String(req.body?.status || '');
    const adminNote = req.body?.adminNote !== undefined ? String(req.body.adminNote).trim().slice(0, 500) || null : undefined;
    // Thắng: đọc lại trang Yahoo để lấy mức thuế (và giá thắng nếu admin không nhập) đúng như Yahoo.
    let yahooItem = null;
    let yahooShip = null;
    if (next === 'won') {
      const row = await one('SELECT auction_id FROM bid_requests WHERE id = ?', [id]);
      if (row) yahooItem = await getItemCached(row.auction_id, { fresh: true }).catch(() => null);
      if (yahooItem) yahooShip = await getShippingFresh(yahooItem, (await getSettings()).shipDestPref).catch(() => null);
    }
    const result = await withTransaction(async (c) => {
      const bid = await c.one('SELECT * FROM bid_requests WHERE id = ? FOR UPDATE', [id]);
      if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
      if (bid.auto_status === 'running') throw new HttpError(409, 'Đơn đang được tự động đặt giá, đợi xong rồi thao tác.');
      if (!(ADMIN_TRANSITIONS[bid.status] || []).includes(next)) {
        throw new HttpError(400, `Không thể chuyển đơn từ "${bid.status}" sang "${next}".`);
      }
      let finalPrice = bid.final_price_jpy;
      let extraFee = Number(bid.extra_fee_vnd || 0);
      let shipFee = bid.ship_fee_jpy;
      let shipStatus = bid.ship_status;
      let taxPct = Number(bid.tax_percent || 0);
      let finalTotal = bid.final_total_jpy;
      let shipConfirm = false;
      if (next === 'won') {
        if (yahooItem && Number.isFinite(Number(yahooItem.taxPercent))) taxPct = Number(yahooItem.taxPercent);
        // Admin nhập phí ship lúc báo thắng = đã xác nhận (0 = người bán trả). Để trống: đọc lại từ Yahoo, chờ admin xác nhận.
        if (req.body?.shipFeeJpy !== undefined && req.body.shipFeeJpy !== '' && req.body.shipFeeJpy !== null) shipConfirm = true;
        else if (yahooShip && yahooShip.status !== 'unknown' && shipUnsure(bid)) {
          shipFee = yahooShip.feeJpy ?? null;
          shipStatus = yahooShip.status;
        }
        if (req.body?.shipFeeJpy !== undefined && req.body.shipFeeJpy !== '' && req.body.shipFeeJpy !== null) {
          shipFee = Number(req.body.shipFeeJpy);
          if (!Number.isInteger(shipFee) || shipFee < 0 || shipFee > 1_000_000) throw new HttpError(400, 'Phí ship phải là số nguyên ¥ không âm.');
          shipStatus = shipFee === 0 ? 'free' : 'fixed';
        }
        // Admin nhập giá thắng ĐÃ GỒM THUẾ (finalPriceTaxInJpy, như Yahoo hiện) -> quy về giá chưa thuế theo mức thuế Yahoo.
        // finalPriceJpy (chưa thuế) vẫn nhận để tương thích. Để trống + phiên đã kết thúc -> lấy giá cuối trên Yahoo.
        // finalPriceTaxInJpy = TIỀN HÀNG KHÁCH PHẢI TRẢ (đúng số Yahoo báo, đã gồm thuế nếu đơn có thuế) -> chốt nguyên số đó.
        const taxIn = req.body?.finalPriceTaxInJpy;
        const typed = req.body?.finalPriceJpy;
        const blank = (v) => v === undefined || v === null || v === '';
        if (!blank(taxIn)) {
          finalPrice = parseJpy(taxIn, 'Giá thắng');
          finalTotal = finalPrice;
        } else if (blank(typed) && (Number(bid.buy_now) === 1 || Number(bid.is_offer) === 1)) {
          // Mua ngay / mặc cả: giá đã chốt lúc khách đặt đơn (không lấy giá niêm yết trên Yahoo).
          finalPrice = Number(bid.max_bid_jpy);
          finalTotal = withTax(finalPrice, taxPct);
        } else if (blank(typed) && yahooItem?.price && yahooItem.status && yahooItem.status !== 'open') {
          finalPrice = Number(yahooItem.price);
          finalTotal = yahooItem.priceTaxIn && yahooItem.priceTaxIn > yahooItem.price ? Number(yahooItem.priceTaxIn) : withTax(finalPrice, taxPct);
        } else {
          finalPrice = parseJpy(typed, 'Giá thắng');
          finalTotal = withTax(finalPrice, taxPct);
        }
        if (!(finalPrice > 0)) throw new HttpError(400, 'Giá thắng không hợp lệ.');
        if (req.body?.extraFeeVnd !== undefined && req.body.extraFeeVnd !== '') {
          extraFee = Number(req.body.extraFeeVnd);
          if (!Number.isInteger(extraFee) || extraFee < 0 || extraFee > MAX_VND) throw new HttpError(400, 'Phụ phí phải là số nguyên ₫ không âm.');
        }
      }
      await c.q(
        `UPDATE bid_requests SET status = ?, final_price_jpy = ?, final_total_jpy = ?, extra_fee_vnd = ?, ship_fee_jpy = ?, ship_status = ?, tax_percent = ?,
           yahoo_placed_at = IF(? IN ('placed','won'), COALESCE(yahoo_placed_at, UTC_TIMESTAMP()), yahoo_placed_at),
           won_at = IF(? = 'won', COALESCE(won_at, UTC_TIMESTAMP()), won_at),
           ship_confirmed_at = IF(?, UTC_TIMESTAMP(), ship_confirmed_at),
           ended_checked_at = IF(? = 'placed', NULL, ended_checked_at),
           admin_note = COALESCE(?, admin_note), updated_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?`,
        [next, finalPrice, finalTotal, extraFee, shipFee, shipStatus, taxPct, next, next, shipConfirm ? 1 : 0, next, adminNote ?? null, req.user.id, id],
      );
      if (['rejected', 'lost'].includes(next)) {
        await refundDeposit(c, bid, req.user.id, next === 'lost' ? 'không thắng' : 'đơn bị từ chối');
      }
      if (next === 'completed' && !bid.ship_confirmed_at) throw new HttpError(400, 'Hãy xác nhận hóa đơn (tiền hàng, phí ship) trước khi ghi nhận thanh toán.');
      if (next === 'completed' && bid.deposit_status === 'held') {
        if (req.body?.depositAction === 'refund') {
          await refundDeposit(c, bid, req.user.id, 'khách đã thanh toán đủ');
        } else {
          const inv = invoiceOf({ ...bid, status: 'won' });
          if (inv?.depositRefundVnd > 0) {
            await changeBalance(c, bid.user_id, inv.depositRefundVnd, 'deposit_refund', { bidId: bid.id, note: `Hoàn phần cọc dư đơn #${bid.id}`, by: req.user.id });
          }
          await c.q("UPDATE bid_requests SET deposit_status = 'captured' WHERE id = ?", [id]);
        }
      }
      if (next === 'forfeited' && bid.deposit_status === 'held') {
        await c.q("UPDATE bid_requests SET deposit_status = 'forfeited' WHERE id = ?", [id]);
      }
      return c.one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id]);
    });
    if (next === 'won') await addEvent(id, 'won', 'Thắng đấu giá', `Giá thắng ${goodsOf(result).toLocaleString('ja-JP')} ¥`);
    if (next === 'completed') await addEvent(id, 'paid', 'Đã thanh toán');
    await notifyOrderStatus(result, next, { note: ['rejected', 'forfeited'].includes(next) ? adminNote || null : null });
    const settled = next === 'won' ? await settlePrepaid(id) : null;
    res.json({ bid: publicBid(settled ? await one('SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [id]) : result) });
  }));

  // Ví của một người dùng.
  r.get('/users/:id/wallet', wrap(async (req, res) => {
    const u = await one('SELECT * FROM users WHERE id = ?', [Number(req.params.id)]);
    if (!u) throw new HttpError(404, 'Không tìm thấy người dùng.');
    res.json({ user: publicUser(u), ...(await walletOf(u.id)) });
  }));

  // Nạp (số dương) hoặc trừ (số âm) tiền.
  r.post('/users/:id/wallet', wrap(async (req, res) => {
    const userId = Number(req.params.id);
    const amount = Number(req.body?.amountVnd);
    if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > MAX_VND) {
      throw new HttpError(400, 'Số tiền phải là số nguyên ₫ khác 0 (số âm để trừ tiền).');
    }
    const note = String(req.body?.note ?? '').trim().slice(0, 255) || (amount > 0 ? 'Nạp tiền' : 'Trừ tiền');
    await withTransaction((c) => changeBalance(c, userId, amount, amount > 0 ? 'topup' : 'adjust', { note, by: req.user.id }));
    const u = await one('SELECT * FROM users WHERE id = ?', [userId]);
    res.json({ user: publicUser(u), ...(await walletOf(userId)) });
  }));

  return r;
}
