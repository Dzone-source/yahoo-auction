// Hạng thành viên: BRONZE → SILVER → GOLD → PLATINUM → TITANIUM.
// Hạng tự lên theo tổng giá trị đơn đã hoàn tất (tiền hàng quy ra ₫), hoặc do admin gán tay.
// Mỗi hạng có phí đặt hộ riêng (% trên tiền hàng + phí cố định mỗi đơn), chỉnh trong admin.
import { query, one, setSetting } from './db.js';
import { HttpError } from './auth.js';

export const TIER_KEYS = ['bronze', 'silver', 'gold', 'platinum', 'titanium'];
const LABELS = { bronze: 'BRONZE', silver: 'SILVER', gold: 'GOLD', platinum: 'PLATINUM', titanium: 'TITANIUM' };
// Mốc chi tiêu mặc định (₫) và mức giảm phí mặc định so với phí chung.
const DEFAULT_MIN = { bronze: 0, silver: 20_000_000, gold: 50_000_000, platinum: 100_000_000, titanium: 200_000_000 };
const DEFAULT_PCT_FACTOR = { bronze: 1, silver: 0.9, gold: 0.8, platinum: 0.7, titanium: 0.6 };

/** Cấu hình 5 hạng, đã chuẩn hóa. Chưa cấu hình thì suy ra từ phí đặt hộ chung. */
export function tierConfig(s) {
  let saved = [];
  try {
    saved = JSON.parse(s.memberTiersRaw || '[]');
  } catch {
    saved = [];
  }
  const byKey = new Map((Array.isArray(saved) ? saved : []).map((t) => [t?.key, t]));
  return TIER_KEYS.map((key) => {
    const t = byKey.get(key);
    return {
      key,
      label: LABELS[key],
      minSpendVnd: key === 'bronze' ? 0 : Number(t?.minSpendVnd ?? DEFAULT_MIN[key]),
      feePercent: Number(t?.feePercent ?? Math.round(s.bidFeePercent * DEFAULT_PCT_FACTOR[key] * 100) / 100),
      feeFixedVnd: Number(t?.feeFixedVnd ?? s.bidFeeFixedVnd),
    };
  });
}

/** Kiểm tra và lưu cấu hình hạng từ admin. */
export async function saveTierConfig(input, byUserId) {
  if (!Array.isArray(input)) throw new HttpError(400, 'Cấu hình hạng không hợp lệ.');
  const byKey = new Map(input.map((t) => [t?.key, t]));
  const out = [];
  let prevMin = -1;
  for (const key of TIER_KEYS) {
    const t = byKey.get(key);
    if (!t) throw new HttpError(400, `Thiếu cấu hình hạng ${LABELS[key]}.`);
    const minSpendVnd = key === 'bronze' ? 0 : Number(t.minSpendVnd);
    const feePercent = Number(t.feePercent);
    const feeFixedVnd = Number(t.feeFixedVnd);
    if (!Number.isInteger(minSpendVnd) || minSpendVnd < 0 || minSpendVnd > 1e13) {
      throw new HttpError(400, `Mốc chi tiêu của ${LABELS[key]} phải là số nguyên ₫ không âm.`);
    }
    if (minSpendVnd <= prevMin) throw new HttpError(400, `Mốc chi tiêu của ${LABELS[key]} phải lớn hơn hạng trước.`);
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
      throw new HttpError(400, `Phí % của ${LABELS[key]} phải từ 0 đến 100.`);
    }
    if (!Number.isInteger(feeFixedVnd) || feeFixedVnd < 0 || feeFixedVnd > 1e10) {
      throw new HttpError(400, `Phí cố định của ${LABELS[key]} phải là số nguyên ₫ không âm.`);
    }
    prevMin = minSpendVnd;
    out.push({ key, minSpendVnd, feePercent: Math.round(feePercent * 1000) / 1000, feeFixedVnd });
  }
  await setSetting('member_tiers', JSON.stringify(out), byUserId);
}

export function isTierKey(k) {
  return TIER_KEYS.includes(k);
}

/** Tổng chi tiêu (₫) theo user: tiền hàng của các đơn đã hoàn tất. */
export async function spentByUser(userIds) {
  const ids = [...new Set(userIds.map(Number).filter(Boolean))];
  const map = new Map(ids.map((id) => [id, 0]));
  if (!ids.length) return map;
  const rows = await query(
    `SELECT user_id, SUM(ROUND(COALESCE(final_total_jpy, FLOOR(final_price_jpy * (100 + tax_percent) / 100)) * rate_vnd)) AS spent FROM bid_requests
     WHERE status = 'completed' AND final_price_jpy IS NOT NULL AND user_id IN (${ids.map(() => '?').join(',')})
     GROUP BY user_id`,
    ids,
  );
  for (const r of rows) map.set(Number(r.user_id), Number(r.spent) || 0);
  return map;
}

/** Hạng của một user (đã biết tổng chi tiêu). */
export function tierFor(user, spentVnd, cfg) {
  const manual = isTierKey(user?.tier_override) ? user.tier_override : null;
  let idx = 0;
  if (manual) idx = TIER_KEYS.indexOf(manual);
  else cfg.forEach((t, i) => spentVnd >= t.minSpendVnd && (idx = i));
  const cur = cfg[idx];
  // Hạng kế tiếp theo chi tiêu (khi hạng tự động).
  const next = !manual ? cfg[idx + 1] : null;
  return {
    key: cur.key,
    label: cur.label,
    feePercent: cur.feePercent,
    feeFixedVnd: cur.feeFixedVnd,
    spentVnd,
    manual: !!manual,
    next: next ? { key: next.key, label: next.label, minSpendVnd: next.minSpendVnd, remainingVnd: Math.max(0, next.minSpendVnd - spentVnd) } : null,
  };
}

export async function userTier(user, s) {
  if (!user) return null;
  const u = user.tier_override !== undefined ? user : await one('SELECT id, tier_override FROM users WHERE id = ?', [user.id]);
  const spent = (await spentByUser([user.id])).get(Number(user.id)) ?? 0;
  return tierFor(u, spent, tierConfig(s));
}
