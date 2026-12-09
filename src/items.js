// Bộ nhớ đệm thông tin sản phẩm Yahoo dùng chung (trang sản phẩm, đơn đặt giá, hàng đợi admin).
import { TTLCache } from './cache.js';
import * as yahoo from './yahoo.js';
import { query } from './db.js';

// Chu kỳ đồng bộ giá với Yahoo (mặc định 3 phút; đổi bằng PRICE_SYNC_MS). Sản phẩm chỉ được tải khi có người xem
// hoặc có đơn đang chờ; trong khoảng này mọi người xem dùng chung một bản lưu đệm (giảm số lần hỏi Yahoo).
export const PRICE_SYNC_MS = Math.max(15000, Number(process.env.PRICE_SYNC_MS) || 3 * 60 * 1000);
const itemCache = new TTLCache({ ttlMs: PRICE_SYNC_MS, max: 1000 });
const shipCache = new TTLCache({ ttlMs: 30 * 60 * 1000, max: 2000 });
const fetchedAt = new Map(); // lúc tải sản phẩm từ Yahoo gần nhất
const freshPending = new Map();
// Bản tải thành công gần nhất (tối đa 24 giờ): Yahoo tạm lỗi thì trang sản phẩm / giỏ hàng vẫn hiện được (đánh dấu stale).
const lastGood = new TTLCache({ ttlMs: 24 * 60 * 60 * 1000, max: 2000 });
/** Xóa bộ nhớ đệm sản phẩm (dùng trong kiểm thử). */
export const clearItemCache = () => { itemCache.map.clear(); shipCache.map.clear(); fetchedAt.clear(); lastGood.map.clear(); yahoo.resetYahooBackoff(); orderedAt = 0; };
const remember = (id, item) => { lastGood.set(id, item); fetchedAt.set(id, Date.now()); return item; };
// Lỗi tạm thời (Yahoo từ chối / mạng): dùng bản cũ. Không tìm thấy (404) / mã sai (400): báo lỗi như cũ.
const transient = (err) => !(err instanceof yahoo.YahooError) || ![400, 404].includes(err.status);

// Phiên sắp kết thúc (còn <= 1 giờ): giá được đồng bộ 30 giây một lần (bộ nhớ đệm tối đa 25 giây).
export const NEAR_END_MS = 60 * 60 * 1000;
export const NEAR_END_SYNC_MS = 30 * 1000;
export function isNearEnd(endTime, now = Date.now()) {
  const t = new Date(endTime).getTime();
  return Number.isFinite(t) && t - now <= NEAR_END_MS && t > now - 5 * 60 * 1000;
}

// Các phiên đang có đơn của khách (chờ duyệt / đã đặt giá): chỉ những phiên này được đồng bộ 30 giây khi sắp kết thúc.
let ordered = new Set();
let orderedAt = 0;
let orderedLoading = null;
export async function refreshOrderedAuctions(force = false) {
  if (!force && Date.now() - orderedAt < 60 * 1000) return ordered;
  orderedLoading ??= query("SELECT DISTINCT auction_id FROM bid_requests WHERE status IN ('pending','placed')")
    .then((rows) => { ordered = new Set(rows.map((r) => r.auction_id)); orderedAt = Date.now(); return ordered; })
    .catch(() => ordered)
    .finally(() => { orderedLoading = null; });
  return orderedLoading;
}
export const hasOpenOrder = (id) => ordered.has(id);
/** Phiên được đồng bộ nhanh trên trang Đơn: sắp kết thúc VÀ có đơn của khách. */
export const fastSync = (id, endTime) => isNearEnd(endTime) && ordered.has(id);
/** Nhịp làm mới trang Đơn (khách / admin) cho một phiên: 30 giây khi sắp kết thúc và có đơn, còn lại PRICE_SYNC_MS.
 *  Trang sản phẩm, giỏ hàng, tìm kiếm luôn dùng PRICE_SYNC_MS. */
export const syncMsFor = (endTime, id = null) => (isNearEnd(endTime) && (id === null || ordered.has(id)) ? NEAR_END_SYNC_MS : PRICE_SYNC_MS);

/** Phí ship từ người bán tới tỉnh nhận (mặc định Osaka), lưu đệm 30 phút. */
export function getShippingCached(item, prefCode = '27') {
  return shipCache.wrap(`${item.id}|${prefCode}`, () => yahoo.getShipping(item, prefCode));
}
/** Đọc lại phí ship từ Yahoo ngay (bỏ bản lưu đệm). */
export async function getShippingFresh(item, prefCode = '27') {
  const ship = await yahoo.getShipping(item, prefCode);
  shipCache.set(`${item.id}|${prefCode}`, ship);
  return ship;
}

/**
 * Lấy sản phẩm (bộ nhớ đệm PRICE_SYNC_MS). fresh = true: luôn tải lại từ Yahoo.
 * maxAgeMs: tải lại nếu bản lưu đệm cũ hơn số mili giây này.
 */
export async function getItemCached(id, { fresh = false, maxAgeMs = null } = {}) {
  if (!fresh && maxAgeMs !== null && Date.now() - (fetchedAt.get(id) || 0) > maxAgeMs) fresh = true;
  if (fresh) {
    // Nhiều người cùng xem một phiên sắp kết thúc: chỉ gửi một yêu cầu tới Yahoo tại một thời điểm.
    if (freshPending.has(id)) return freshPending.get(id);
    // fresh: dùng cho quyết định (đặt giá, thắng/thua) -> không bao giờ trả bản cũ.
    const p = yahoo.getItem(id).then((item) => {
      itemCache.set(id, item);
      return remember(id, item);
    }).finally(() => freshPending.delete(id));
    freshPending.set(id, p);
    return p;
  }
  try {
    return await itemCache.wrap(id, async () => remember(id, await yahoo.getItem(id)));
  } catch (err) {
    const old = transient(err) ? lastGood.get(id) : undefined;
    if (!old) throw err;
    return { ...old, stale: true, staleReason: err.message };
  }
}

/** Tóm tắt trạng thái hiện tại của nhiều sản phẩm (bỏ qua sản phẩm lỗi), tối đa 4 yêu cầu song song. */
/** fast: chỉ trang Đơn (khách / admin) – phiên sắp kết thúc có đơn được đọc lại Yahoo mỗi 30 giây. */
export async function liveInfo(ids, { fresh = false, fast = false } = {}) {
  const unique = [...new Set(ids)];
  const out = new Map();
  if (fast) await refreshOrderedAuctions();
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const id = unique[next++];
      try {
        // Sắp kết thúc và có đơn của khách: dùng bản lưu đệm tối đa 25 giây để giá cập nhật mỗi 30 giây.
        const cached = itemCache.get(id);
        const maxAgeMs = fast && cached && fastSync(id, cached.endTime) ? NEAR_END_SYNC_MS - 5000 : null;
        const it = await getItemCached(id, { fresh, maxAgeMs });
        out.set(id, {
          price: it.price,
          // Giá gồm thuế và mức thuế lấy đúng theo Yahoo (hàng shop 10% / 8%; người bán cá nhân 0).
          priceTaxIn: it.priceTaxIn && it.priceTaxIn > it.price ? it.priceTaxIn : it.price,
          taxPercent: Number(it.taxPercent) || 0,
          bids: it.bids,
          endTime: it.endTime,
          status: it.status,
          buyNowPrice: it.buyNowPrice,
        });
      } catch {
        /* sản phẩm bị xóa hoặc lỗi mạng: bỏ qua */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, worker));
  return out;
}
