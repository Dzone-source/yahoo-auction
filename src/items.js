// Bộ nhớ đệm thông tin sản phẩm Yahoo dùng chung (trang sản phẩm, đơn đặt giá, hàng đợi admin).
import { TTLCache } from './cache.js';
import * as yahoo from './yahoo.js';

// Chu kỳ đồng bộ giá với Yahoo (mặc định 1 phút; đổi bằng PRICE_SYNC_MS).
export const PRICE_SYNC_MS = Math.max(15000, Number(process.env.PRICE_SYNC_MS) || 60 * 1000);
const itemCache = new TTLCache({ ttlMs: PRICE_SYNC_MS, max: 1000 });
const shipCache = new TTLCache({ ttlMs: 30 * 60 * 1000, max: 2000 });
/** Xóa bộ nhớ đệm sản phẩm (dùng trong kiểm thử). */
export const clearItemCache = () => { itemCache.map.clear(); shipCache.map.clear(); };

/** Phí ship từ người bán tới tỉnh nhận (mặc định Osaka), lưu đệm 30 phút. */
export function getShippingCached(item, prefCode = '27') {
  return shipCache.wrap(`${item.id}|${prefCode}`, () => yahoo.getShipping(item, prefCode));
}

/** Lấy sản phẩm (có bộ nhớ đệm 5 phút). fresh = true: luôn tải lại từ Yahoo. */
export async function getItemCached(id, { fresh = false } = {}) {
  if (fresh) {
    const item = await yahoo.getItem(id);
    itemCache.set(id, item);
    return item;
  }
  return itemCache.wrap(id, () => yahoo.getItem(id));
}

/** Tóm tắt trạng thái hiện tại của nhiều sản phẩm (bỏ qua sản phẩm lỗi), tối đa 4 yêu cầu song song. */
export async function liveInfo(ids, { fresh = false } = {}) {
  const unique = [...new Set(ids)];
  const out = new Map();
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const id = unique[next++];
      try {
        const it = await getItemCached(id, { fresh });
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
