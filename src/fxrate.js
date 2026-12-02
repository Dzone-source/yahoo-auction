// Tỷ giá Yên -> VND lấy từ DCOM Money Express (https://sendmoney.co.jp/vi/fx-rate) rồi cộng thêm một số ₫ cố định
// (mặc định +10). DCOM lỗi -> lấy dự phòng từ SmilesWallet (https://www.smileswallet.com/japan/vi/ty-gia/ty-gia-jpy-vnd/).
// Tự cập nhật theo chu kỳ (bật/tắt trong admin) hoặc bấm "Cập nhật ngay".
//
// Trang DCOM có bảng tỷ giá với dòng "Viet Nam Dong (VND)" -> "VND 162.0000" (1 JPY = 162 VND)
// và chú thích "Cập nhật lúc: 2026-12-02 12:50" (giờ Nhật).
import express from 'express';
import { query, getRawSetting, setSetting, getSettings } from './db.js';
import { HttpError, requireAdmin } from './auth.js';
import { notifyAdmins } from './notify.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const DCOM_URL = () => process.env.DCOM_RATE_URL || 'https://sendmoney.co.jp/vi/fx-rate';
export const SMILES_URL = () => process.env.SMILES_RATE_URL || 'https://www.smileswallet.com/japan/vi/ty-gia/ty-gia-jpy-vnd/';
export const SOURCES = { dcom: 'DCOM Money Express', smiles: 'SmilesWallet (dự phòng)' };
const MAX_JUMP = 0.1; // tự động: bỏ qua nếu tỷ giá mới lệch > 10% so với đang dùng (tránh lỗi dữ liệu)

/**
 * Đổi tỷ giá đang dùng: lưu cài đặt, ghi lịch sử và cho các đơn CHƯA THANH TOÁN (chờ đặt / đã đặt / thắng chờ
 * thanh toán) tính theo tỷ giá mới – tỷ giá chỉ chốt khi khách thanh toán. Trả về số đơn được cập nhật.
 */
export async function applyRate(rate, { by = null, source = null } = {}) {
  await setSetting('jpy_vnd_rate', rate, by);
  await query('INSERT INTO rate_history (rate, changed_at, changed_by, source) VALUES (?, UTC_TIMESTAMP(), ?, ?)', [rate, by, source]);
  const r = await query(
    "UPDATE bid_requests SET rate_vnd = ? WHERE status IN ('pending','placed','won') AND rate_vnd <> ?",
    [rate, rate],
  );
  return r.affectedRows || 0;
}

/** Đọc tỷ giá JPY -> VND từ HTML trang tỷ giá của DCOM. */
export function parseDcomRate(html) {
  const s = String(html || '');
  const row = s.search(/Viet\s*Nam\s*Dong\s*\(VND\)|\(VND\)/i);
  if (row < 0) throw new Error('Không thấy dòng VND trong bảng tỷ giá DCOM.');
  const m = s.slice(row, row + 2000).match(/VND\s*([\d.,]+)/g)?.map((x) => x.replace(/^VND\s*/, '')).find((x) => /\d/.test(x));
  const rate = m ? Number(m.replace(/,/g, '')) : NaN;
  if (!Number.isFinite(rate) || rate < 50 || rate > 1000) throw new Error(`Tỷ giá DCOM không hợp lệ: ${m || '?'}`);
  const t = s.match(/Cập nhật lúc:\s*(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})/) || s.match(/(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})/);
  // Giờ trên trang DCOM là giờ Nhật (UTC+9).
  const updatedAt = t ? new Date(`${t[1]}T${t[2].padStart(5, '0')}:00+09:00`).toISOString() : null;
  return { rate, updatedAt };
}

/**
 * Đọc tỷ giá JPY -> VND từ trang SmilesWallet: khối "forex__inner-rate--to" có <span class="currency">VND</span>
 * <span class="unit">161.70</span>, ngày giờ ở "date-footnote": "2 Tháng 12, 2026 (Thứ 4) 17:30" (giờ Nhật).
 */
export function parseSmilesRate(html) {
  const s = String(html || '');
  const box = s.indexOf('forex__inner-rate--to');
  let m = box >= 0 ? s.slice(box, box + 1500).match(/class="currency">\s*VND\s*<\/span>\s*<span[^>]*class="unit">\s*([\d.,]+)/) : null;
  if (!m) m = s.match(/VND\s*<\/span>\s*<span[^>]*class="unit">\s*([\d.,]+)/);
  const rate = m ? Number(m[1].replace(/,/g, '')) : NaN;
  if (!m) throw new Error('Không thấy tỷ giá VND trên trang SmilesWallet.');
  if (!Number.isFinite(rate) || rate < 50 || rate > 1000) throw new Error(`Tỷ giá SmilesWallet không hợp lệ: ${m[1]}`);
  const d = s.match(/date-footnote">\s*(\d{1,2})\s*Tháng\s*(\d{1,2}),\s*(\d{4})[^<]*?(\d{1,2}):(\d{2})/);
  const updatedAt = d
    ? new Date(`${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}T${d[4].padStart(2, '0')}:${d[5]}:00+09:00`).toISOString()
    : null;
  return { rate, updatedAt };
}

async function fetchHtml(url, label) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; OmiseRateBot/1.0)', 'accept-language': 'vi,en;q=0.8' },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`${label} trả lỗi HTTP ${res.status}.`);
    return await res.text();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Không kết nối được ${label} (quá thời gian chờ).`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDcomRate() {
  return parseDcomRate(await fetchHtml(DCOM_URL(), 'DCOM'));
}

export async function fetchSmilesRate() {
  return parseSmilesRate(await fetchHtml(SMILES_URL(), 'SmilesWallet'));
}

/** Lấy tỷ giá: DCOM trước, lỗi thì SmilesWallet. Cả hai lỗi -> báo lỗi gồm cả hai lý do. */
export async function fetchSourceRate() {
  try {
    return { ...(await fetchDcomRate()), source: 'dcom' };
  } catch (dcomErr) {
    try {
      return { ...(await fetchSmilesRate()), source: 'smiles', dcomError: dcomErr.message };
    } catch (smilesErr) {
      throw new Error(`DCOM: ${dcomErr.message} SmilesWallet: ${smilesErr.message}`);
    }
  }
}

export async function rateAutoConfig() {
  const raw = (k, d) => getRawSetting(k).then((v) => (v === '' || v === null || v === undefined ? d : v));
  let last = null;
  try {
    last = JSON.parse(await raw('rate_auto_last', 'null'));
  } catch { /* bỏ qua */ }
  const minutes = Number(await raw('rate_auto_minutes', '30'));
  const markup = Number(await raw('rate_markup_vnd', '10'));
  return {
    enabled: (await raw('rate_auto_enabled', '0')) === '1',
    minutes: Number.isFinite(minutes) && minutes >= 5 ? minutes : 30,
    markupVnd: Number.isFinite(markup) ? markup : 10,
    source: 'DCOM Money Express',
    sourceUrl: DCOM_URL(),
    fallbackUrl: SMILES_URL(),
    last,
  };
}

/**
 * Lấy tỷ giá DCOM và áp dụng (DCOM + markup).
 * auto = true: bỏ qua nếu lệch bất thường (> 10%) và báo admin; bấm tay (auto = false) thì luôn áp dụng.
 */
export async function updateRateFromDcom({ auto = false, by = null } = {}) {
  const cfg = await rateAutoConfig();
  const checkedAt = new Date().toISOString();
  let dcom;
  try {
    dcom = await fetchSourceRate();
  } catch (err) {
    const last = { ...(cfg.last || {}), checkedAt, ok: false, error: err.message };
    await setSetting('rate_auto_last', JSON.stringify(last), by);
    // Báo admin khi lỗi lần đầu (không báo lặp lại mỗi lượt).
    if (auto && cfg.last?.ok !== false) {
      await notifyAdmins({ type: 'admin_rate', title: '⚠️ Không lấy được tỷ giá (DCOM và SmilesWallet)', message: `${err.message} Tỷ giá trên web giữ nguyên.`, link: '/admin#rate' }).catch(() => {});
    }
    throw new HttpError(502, `Không lấy được tỷ giá: ${err.message}`);
  }
  // Chuyển sang nguồn dự phòng: báo admin một lần.
  if (dcom.source === 'smiles' && cfg.last?.source !== 'smiles') {
    await notifyAdmins({ type: 'admin_rate', title: 'ℹ️ DCOM lỗi – đang lấy tỷ giá từ SmilesWallet', message: `${dcom.dcomError} Tạm dùng tỷ giá SmilesWallet ${dcom.rate} ₫ (+${cfg.markupVnd}).`, link: '/admin#rate' }).catch(() => {});
  }
  const current = (await getSettings()).jpyToVnd;
  const next = Math.round((dcom.rate + cfg.markupVnd) * 10000) / 10000;
  const jump = current ? Math.abs(next - current) / current : 0;
  let applied = false;
  let skipped = null;
  if (auto && jump > MAX_JUMP) {
    skipped = `Tỷ giá mới ${next} lệch ${(jump * 100).toFixed(1)}% so với đang dùng ${current} – không tự áp dụng, hãy kiểm tra và bấm "Cập nhật ngay".`;
    if (cfg.last?.skipped !== skipped) {
      await notifyAdmins({ type: 'admin_rate', title: '⚠️ Tỷ giá DCOM thay đổi bất thường', message: skipped, link: '/admin#rate' }).catch(() => {});
    }
  } else if (next !== current) {
    await applyRate(next, { by, source: `${dcom.source}${auto ? '-auto' : ''}` });
    applied = true;
  }
  const last = {
    checkedAt, ok: true, source: dcom.source, sourceName: SOURCES[dcom.source], dcomError: dcom.dcomError || null,
    dcomRate: dcom.rate, dcomUpdatedAt: dcom.updatedAt, markupVnd: cfg.markupVnd, rate: next, previous: current, applied, skipped,
  };
  await setSetting('rate_auto_last', JSON.stringify(last), by);
  return last;
}

/** Đến hạn kiểm tra tự động chưa. */
export function rateAutoDue(cfg, now = Date.now()) {
  if (!cfg.enabled) return false;
  const last = cfg.last?.checkedAt ? new Date(cfg.last.checkedAt).getTime() : 0;
  return now - last >= cfg.minutes * 60 * 1000;
}

let timer = null;
let running = false;
export function startRateScheduler({ intervalMs = 60 * 1000 } = {}) {
  if (timer) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (rateAutoDue(await rateAutoConfig())) await updateRateFromDcom({ auto: true }).catch((err) => console.error('rate-auto:', err.message));
    } catch (err) {
      console.error('rate-auto:', err.message);
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  setTimeout(tick, 15 * 1000).unref?.();
}

export function rateAutoAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);
  r.get('/rate-auto', wrap(async (_req, res) => res.json(await rateAutoConfig())));
  r.put('/rate-auto', wrap(async (req, res) => {
    const b = req.body || {};
    const by = req.user.id;
    if (b.minutes !== undefined) {
      const n = Number(b.minutes);
      if (!Number.isInteger(n) || n < 5 || n > 1440) throw new HttpError(400, 'Chu kỳ cập nhật phải từ 5 đến 1440 phút.');
      await setSetting('rate_auto_minutes', n, by);
    }
    if (b.markupVnd !== undefined) {
      const n = Number(b.markupVnd);
      if (!Number.isFinite(n) || n < -1000 || n > 1000) throw new HttpError(400, 'Số ₫ cộng thêm phải từ -1000 đến 1000.');
      await setSetting('rate_markup_vnd', Math.round(n * 10000) / 10000, by);
    }
    if (b.enabled !== undefined) await setSetting('rate_auto_enabled', b.enabled ? '1' : '0', by);
    res.json(await rateAutoConfig());
  }));
  // Cập nhật ngay (thủ công): luôn áp dụng tỷ giá DCOM + số cộng thêm.
  r.post('/rate-auto/run', wrap(async (req, res) => {
    const result = await updateRateFromDcom({ auto: false, by: req.user.id });
    res.json({ result, config: await rateAutoConfig() });
  }));
  return r;
}
