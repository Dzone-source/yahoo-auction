// Hành trình đơn hàng: người bán gửi -> kho Nhật -> vận chuyển về Việt Nam -> kho Việt Nam -> giao/nhận.
// - Admin nhập đơn vị vận chuyển + mã vận đơn (chặng người bán -> kho Nhật).
// - Máy chủ tự tra cứu trang theo dõi công khai của hãng (Japan Post, Yamato, Sagawa): định kỳ và khi khách mở
//   tab Hành trình. Thấy "đã giao" -> chuyển sang "Đang vận chuyển về kho Việt Nam" và báo khách.
// - Admin đánh dấu "Đã về kho Việt Nam" (khách nhận tại kho -> "Sẵn sàng lấy tại kho").
import { intlOf, maskDelivery, pickupRevealed, setIntlFee } from './intlship.js';
import express from 'express';
import { query, one, getRawSetting, setSetting } from './db.js';
import { HttpError, requireUser, requireAdmin } from './auth.js';
import { createNotification } from './notify.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const CHECK_TTL_MS = 30 * 60 * 1000;

// ---- Hãng vận chuyển Nhật ------------------------------------------------------------------
export const CARRIERS = {
  japanpost: {
    name: 'Japan Post (日本郵便)',
    url: (no) => `https://trackings.post.japanpost.jp/services/srv/search/direct?reqCodeNo1=${encodeURIComponent(no)}&searchKind=S002&locale=ja`,
  },
  yamato: {
    name: 'Yamato (ヤマト運輸)',
    url: (no) => `https://jizen.kuronekoyamato.co.jp/jizen/servlet/crjz.b.NQ0010?id=${encodeURIComponent(no)}`,
  },
  sagawa: {
    name: 'Sagawa (佐川急便)',
    url: (no) => `https://k2k.sagawa-exp.co.jp/p/web/okurijosearch.do?okurijoNo=${encodeURIComponent(no)}`,
  },
  other: { name: 'Khác', url: () => null },
};

const DELIVERED_RE = /配達完了|お届け済|お届け完了|配達済み|配達しました|お届けしました|受取人に引渡/;
const NOT_FOUND_RE = /見つかりません|該当するデータ|お問い合わせ番号が未登録|入力された番号は|登録されておりません|照会できません/;
const STATUS_WORDS = ['配達完了', 'お届け完了', 'お届け済み', '配達中', '持出', '輸送中', '到着', '発送', '引受', '荷物受付', '集荷', '作業店通過', '保管中', '不在'];
const STATUS_VI = {
  配達完了: 'Đã giao', お届け完了: 'Đã giao', お届け済み: 'Đã giao', 配達中: 'Đang giao', 持出: 'Đang đi giao',
  輸送中: 'Đang vận chuyển', 到着: 'Đã tới bưu cục', 発送: 'Đã gửi đi', 引受: 'Đã nhận gửi', 荷物受付: 'Đã nhận gửi',
  集荷: 'Đã lấy hàng', 作業店通過: 'Qua trung tâm phân loại', 保管中: 'Đang lưu kho', 不在: 'Giao không gặp người nhận',
};

function htmlText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ');
}

/** Đọc kết quả tra cứu từ nội dung trang (dùng chung cho các hãng). */
export function parseTrackingText(t) {
  if (NOT_FOUND_RE.test(t)) return { found: false, delivered: false, status: null, statusVi: null, when: null };
  let last = null;
  for (const w of STATUS_WORDS) {
    const i = t.lastIndexOf(w);
    if (i >= 0 && (!last || i > last.i)) last = { w, i };
  }
  if (!last) return { found: false, delivered: false, status: null, statusVi: null, when: null };
  // Mốc thời gian gần nhất trước trạng thái (YYYY/MM/DD HH:MM hoặc MM/DD HH:MM hoặc MM月DD日 HH:MM).
  const before = t.slice(Math.max(0, last.i - 80), last.i + 40);
  const m = before.match(/(\d{4}\/)?\d{1,2}\/\d{1,2}\s*\d{1,2}:\d{2}|\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2}/g);
  const delivered = DELIVERED_RE.test(t);
  const status = delivered ? (t.match(DELIVERED_RE)?.[0] ?? last.w) : last.w;
  return { found: true, delivered, status, statusVi: STATUS_VI[status] || (delivered ? 'Đã giao' : status), when: m ? m[m.length - 1] : null };
}

export async function lookupTracking(carrier, no) {
  const c = CARRIERS[carrier];
  const url = c?.url(no);
  if (!url) return null;
  const res = await fetch(url, {
    headers: { 'accept-language': 'ja,en;q=0.8', accept: 'text/html' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseTrackingText(htmlText(await res.text()));
}

// ---- Sự kiện (lịch sử hành trình) -------------------------------------------------------------
export async function addEvent(bidId, kind, title, detail = null) {
  await query('INSERT INTO order_events (bid_id, kind, title, detail, created_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())',
    [bidId, kind, String(title).slice(0, 200), detail ? String(detail).slice(0, 500) : null]);
}

const notify = (bid, title, message) =>
  createNotification(bid.user_id, { type: 'journey', bidId: bid.id, title, message, link: '/orders?tab=journey' }).catch(() => {});
const shortName = (bid) => (bid.title_vi || bid.title || '').slice(0, 60);

/** Giai đoạn hiện tại của đơn (để vẽ dòng thời gian). */
export function journeyOf(r) {
  if (!['won', 'completed'].includes(r.status)) return null;
  const carrier = r.jp_carrier ? { code: r.jp_carrier, name: CARRIERS[r.jp_carrier]?.name || r.jp_carrier } : null;
  let stage = 'won';
  if (r.status === 'completed') stage = 'paid';
  if (r.jp_tracking) stage = 'to_jp';
  if (r.jp_arrived_at) stage = 'to_vn';
  if (r.vn_arrived_at) stage = 'at_vn';
  if (r.delivery_status === 'shipped') stage = 'shipping_vn';
  if (r.delivery_status === 'ready') stage = 'ready';
  if (r.delivery_status === 'delivered' || r.finished_at) stage = 'done';
  return {
    stage,
    carrier,
    tracking: r.jp_tracking || null,
    trackingUrl: r.jp_tracking ? (r.jp_tracking_url || CARRIERS[r.jp_carrier]?.url(r.jp_tracking) || null) : null,
    lastStatus: r.jp_last_status || null,
    checkedAt: iso(r.jp_checked_at),
    jpArrivedAt: iso(r.jp_arrived_at),
    vnArrivedAt: iso(r.vn_arrived_at),
  };
}

/** Tra cứu lại một đơn (nếu có mã, chưa tới kho Nhật và đã cũ). Trả về true nếu có thay đổi. */
export async function refreshTracking(bid, { force = false } = {}) {
  if (!bid.jp_tracking || bid.jp_arrived_at || !CARRIERS[bid.jp_carrier]?.url(bid.jp_tracking)) return false;
  if (!force && bid.jp_checked_at && Date.now() - new Date(bid.jp_checked_at).getTime() < CHECK_TTL_MS) return false;
  let r;
  try {
    r = await lookupTracking(bid.jp_carrier, bid.jp_tracking);
  } catch (err) {
    await query('UPDATE bid_requests SET jp_checked_at = UTC_TIMESTAMP() WHERE id = ?', [bid.id]);
    console.error(`tracking #${bid.id}: ${err.message}`);
    return false;
  }
  const label = r.found ? `${r.statusVi}${r.status && r.statusVi !== r.status ? ` (${r.status})` : ''}${r.when ? ` · ${r.when}` : ''}` : 'Chưa có thông tin trên hệ thống hãng vận chuyển';
  const changed = label !== bid.jp_last_status;
  await query('UPDATE bid_requests SET jp_last_status = ?, jp_checked_at = UTC_TIMESTAMP() WHERE id = ?', [label.slice(0, 300), bid.id]);
  if (changed && r.found) await addEvent(bid.id, 'jp_update', `Vận chuyển trong Nhật: ${r.statusVi}`, label);
  if (r.delivered) await markJpArrived(bid, { auto: true });
  return changed || r.delivered;
}

/** Hàng đã về kho Việt Nam: nhận tại kho -> sẵn sàng lấy; giao tận nơi -> admin gửi tiếp; chưa chọn -> nhắc khách chọn. */
export async function markVnArrived(b) {
  if (!b.jp_arrived_at) await markJpArrived(b);
  const upd = await query('UPDATE bid_requests SET vn_arrived_at = UTC_TIMESTAMP() WHERE id = ? AND vn_arrived_at IS NULL', [b.id]);
  if (!upd.affectedRows) return false;
  await addEvent(b.id, 'vn_arrived', 'Đã về kho Việt Nam');
  let msg;
  if (!pickupRevealed(b)) {
    msg = b.intl_fee_vnd !== null
      ? `"${shortName(b)}" đã về kho Việt Nam. Vui lòng thanh toán phí vận chuyển Nhật–Việt (${Number(b.intl_fee_vnd).toLocaleString('vi-VN')} ₫) ở trang Đơn đấu giá để nhận mã đơn hàng và địa chỉ kho.`
      : `"${shortName(b)}" đã về kho Việt Nam. Chúng tôi đang cân hàng và sẽ báo phí vận chuyển Nhật–Việt; thanh toán xong bạn sẽ nhận mã đơn hàng và địa chỉ kho.`;
  } else if (b.delivery_method === 'pickup') {
    await query("UPDATE bid_requests SET delivery_status = 'ready', delivery_updated_at = UTC_TIMESTAMP() WHERE id = ?", [b.id]);
    await addEvent(b.id, 'ready', 'Sẵn sàng lấy tại kho', b.delivery_address);
    msg = `"${shortName(b)}" đã về kho Việt Nam. Mời bạn tới lấy tại ${b.delivery_address}.`;
  } else if (b.delivery_method === 'ship') {
    msg = `"${shortName(b)}" đã về kho Việt Nam. Chúng tôi sẽ sớm giao tới ${b.delivery_address}.`;
  } else {
    msg = `"${shortName(b)}" đã về kho Việt Nam. Vui lòng chọn cách nhận hàng (giao tận nơi hoặc tới kho lấy) ở trang Đơn đấu giá.`;
  }
  await notify(b, `Đơn #${b.id} đã về kho Việt Nam`, msg);
  return true;
}

export async function markJpArrived(bid, { auto = false } = {}) {
  const upd = await query('UPDATE bid_requests SET jp_arrived_at = UTC_TIMESTAMP() WHERE id = ? AND jp_arrived_at IS NULL', [bid.id]);
  if (!upd.affectedRows) return;
  await addEvent(bid.id, 'jp_arrived', 'Đã tới kho Nhật Bản', auto ? 'Hãng vận chuyển báo đã giao tới kho' : null);
  await addEvent(bid.id, 'to_vn', 'Đang vận chuyển về kho Việt Nam');
  await notify(bid, `Đơn #${bid.id} đã tới kho Nhật`, `"${shortName(bid)}" đã tới kho của chúng tôi tại Nhật và đang được vận chuyển về kho Việt Nam.`);
}

// Kiểm tra hằng ngày lúc 12:00 giờ Việt Nam (đổi bằng TRACKING_DAILY_AT=HH:MM): tra cứu mọi mã vận đơn chưa tới
// kho Nhật (bỏ qua bộ đệm 30 phút); hãng báo đã giao -> tự đánh dấu "Đã tới kho Nhật".
const VN_OFFSET_MS = 7 * 3600 * 1000; // Việt Nam UTC+7, không đổi giờ mùa hè
let polling = false;
export async function pollTracking({ force = false } = {}) {
  if (polling) return { checked: 0, arrived: 0 };
  polling = true;
  try {
    const rows = await query(
      `SELECT * FROM bid_requests WHERE jp_tracking IS NOT NULL AND jp_arrived_at IS NULL AND jp_carrier IN ('japanpost','yamato','sagawa')
       AND status IN ('won','completed') ORDER BY jp_checked_at IS NOT NULL, jp_checked_at LIMIT 500`,
    );
    let arrived = 0;
    for (const b of rows) {
      await refreshTracking(b, { force });
      const after = await one('SELECT jp_arrived_at FROM bid_requests WHERE id = ?', [b.id]);
      if (after?.jp_arrived_at) arrived++;
      await new Promise((r) => setTimeout(r, 2000)); // nghỉ giữa các lần tra cứu
    }
    return { checked: rows.length, arrived };
  } finally {
    polling = false;
  }
}

export function dailyAt() {
  const m = String(process.env.TRACKING_DAILY_AT || '12:00').match(/^(\d{1,2}):(\d{2})$/);
  const hh = m ? Math.min(23, Number(m[1])) : 12;
  const mm = m ? Math.min(59, Number(m[2])) : 0;
  return { hh, mm, label: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
}
const vnDate = (ms) => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
/** Thời điểm (ms) của lần chạy hằng ngày kế tiếp sau `now`. */
export function nextDailyRun(now = Date.now()) {
  const { hh, mm } = dailyAt();
  const vn = new Date(now + VN_OFFSET_MS);
  let t = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), hh, mm) - VN_OFFSET_MS;
  if (t <= now) t += 24 * 3600 * 1000;
  return t;
}

export async function runDailyTrackingCheck() {
  const started = Date.now();
  const r = await pollTracking({ force: true });
  await setSetting('tracking_daily_last', JSON.stringify({ at: new Date(started).toISOString(), day: vnDate(started), ...r }));
  console.log(`tracking: kiểm tra hằng ngày ${r.checked} vận đơn, ${r.arrived} đơn đã tới kho Nhật`);
  return r;
}

export function startTrackingPoller() {
  const schedule = () => {
    const wait = nextDailyRun() - Date.now();
    setTimeout(async () => {
      await runDailyTrackingCheck().catch((err) => console.error('tracking:', err.message));
      schedule();
    }, wait).unref?.();
  };
  schedule();
  // Máy chủ khởi động lại sau giờ chạy mà hôm nay chưa chạy -> chạy bù.
  setTimeout(async () => {
    try {
      const last = JSON.parse((await getRawSetting('tracking_daily_last')) || '{}');
      const { hh, mm } = dailyAt();
      const vn = new Date(Date.now() + VN_OFFSET_MS);
      const pastToday = vn.getUTCHours() * 60 + vn.getUTCMinutes() >= hh * 60 + mm;
      if (pastToday && last.day !== vnDate(Date.now())) await runDailyTrackingCheck();
    } catch (err) {
      console.error('tracking:', err.message);
    }
  }, 60 * 1000).unref?.();
}

async function eventsOf(bidIds) {
  if (!bidIds.length) return new Map();
  const rows = await query(`SELECT * FROM order_events WHERE bid_id IN (${bidIds.map(() => '?').join(',')}) ORDER BY id`, bidIds);
  const map = new Map(bidIds.map((id) => [id, []]));
  for (const e of rows) map.get(e.bid_id)?.push({ kind: e.kind, title: e.title, detail: e.detail, at: iso(e.created_at) });
  return map;
}

// ---- API khách --------------------------------------------------------------------------
export function journeyRouter() {
  const r = express.Router();
  r.use(requireUser);
  // Hành trình các đơn đã thắng; tự tra cứu lại mã vận đơn đã cũ (tối đa 5 đơn mỗi lần).
  r.get('/', wrap(async (req, res) => {
    let rows = await query("SELECT * FROM bid_requests WHERE user_id = ? AND status IN ('won','completed') ORDER BY id DESC LIMIT 100", [req.user.id]);
    const stale = rows.filter((b) => b.jp_tracking && !b.jp_arrived_at && (!b.jp_checked_at || Date.now() - new Date(b.jp_checked_at).getTime() > CHECK_TTL_MS)).slice(0, 5);
    if (stale.length) {
      await Promise.all(stale.map((b) => refreshTracking(b).catch(() => false)));
      rows = await query("SELECT * FROM bid_requests WHERE user_id = ? AND status IN ('won','completed') ORDER BY id DESC LIMIT 100", [req.user.id]);
    }
    const events = await eventsOf(rows.map((b) => b.id));
    res.json({
      orders: rows.map((b) => ({
        id: b.id, auctionId: b.auction_id, title: b.title, titleVi: b.title_vi, image: b.image_url, status: b.status,
        journey: journeyOf(b), deliveryMethod: b.delivery_method, deliveryStatus: b.delivery_status,
        deliveryAddress: maskDelivery({ method: b.delivery_method, address: b.delivery_address }, b)?.address ?? null,
        code: pickupRevealed(b) ? `DG${String(b.id).padStart(6, '0')}` : null, intl: intlOf(b),
        deliveryTracking: b.delivery_tracking, events: events.get(b.id) || [],
      })),
    });
  }));
  return r;
}

// ---- API admin --------------------------------------------------------------------------
export function journeyAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);
  const load = async (id) => {
    const b = await one('SELECT * FROM bid_requests WHERE id = ?', [Number(id)]);
    if (!b) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (!['won', 'completed'].includes(b.status)) throw new HttpError(400, 'Chỉ cập nhật hành trình cho đơn đã thắng.');
    return b;
  };
  const reply = async (res, id) => res.json({ journey: journeyOf(await one('SELECT * FROM bid_requests WHERE id = ?', [Number(id)])) });

  r.get('/carriers', (_req, res) => res.json({ carriers: Object.entries(CARRIERS).map(([code, c]) => ({ code, name: c.name })) }));

  // Lịch kiểm tra hằng ngày + kết quả lần gần nhất; chạy ngay khi admin bấm.
  r.get('/tracking/daily', wrap(async (_req, res) => {
    const last = JSON.parse((await getRawSetting('tracking_daily_last')) || 'null');
    const pending = Number((await one("SELECT COUNT(*) AS n FROM bid_requests WHERE jp_tracking IS NOT NULL AND jp_arrived_at IS NULL AND status IN ('won','completed')")).n);
    res.json({ at: dailyAt().label, timezone: 'Asia/Ho_Chi_Minh', nextRun: new Date(nextDailyRun()).toISOString(), last, pending });
  }));
  r.post('/tracking/daily/run', wrap(async (_req, res) => {
    if (polling) throw new HttpError(409, 'Đang kiểm tra, vui lòng đợi.');
    res.json(await runDailyTrackingCheck());
  }));

  // Nhập/sửa đơn vị vận chuyển + mã vận đơn (người bán -> kho Nhật).
  r.put('/bids/:id/tracking', wrap(async (req, res) => {
    const b = await load(req.params.id);
    const carrier = String(req.body?.carrier || '');
    if (!CARRIERS[carrier]) throw new HttpError(400, 'Đơn vị vận chuyển không hợp lệ.');
    const no = carrier === 'other' ? text(req.body?.tracking, 60) : String(req.body?.tracking || '').replace(/[\s-]/g, '');
    if (!no || (carrier !== 'other' && !/^[A-Za-z0-9]{6,30}$/.test(no))) throw new HttpError(400, 'Mã vận đơn không hợp lệ.');
    const url = text(req.body?.url, 500) || null;
    if (url && !/^https?:\/\//i.test(url)) throw new HttpError(400, 'Link tra cứu phải bắt đầu bằng http(s)://');
    const isNew = b.jp_tracking !== no || b.jp_carrier !== carrier;
    await query('UPDATE bid_requests SET jp_carrier = ?, jp_tracking = ?, jp_tracking_url = ?, jp_checked_at = NULL, jp_last_status = IF(?, NULL, jp_last_status) WHERE id = ?',
      [carrier, no, carrier === 'other' ? url : null, isNew ? 1 : 0, b.id]);
    if (isNew) {
      await addEvent(b.id, 'shipped_jp', 'Người bán đã gửi hàng tới kho Nhật', `${CARRIERS[carrier].name}: ${no}`);
      await notify(b, `Đơn #${b.id} đã được người bán gửi đi`, `"${shortName(b)}" đang được giao tới kho Nhật (${CARRIERS[carrier].name}, mã ${no}).`);
    }
    const fresh = await one('SELECT * FROM bid_requests WHERE id = ?', [b.id]);
    await refreshTracking(fresh, { force: true }).catch(() => {});
    await reply(res, b.id);
  }));

  r.post('/bids/:id/tracking/check', wrap(async (req, res) => {
    const b = await load(req.params.id);
    if (!b.jp_tracking) throw new HttpError(400, 'Đơn chưa có mã vận đơn.');
    await refreshTracking(b, { force: true });
    await reply(res, b.id);
  }));

  r.post('/bids/:id/jp-arrived', wrap(async (req, res) => {
    const b = await load(req.params.id);
    await markJpArrived(b);
    await reply(res, b.id);
  }));

  // Hàng đã về kho Việt Nam: nhận tại kho -> sẵn sàng lấy; giao tận nơi -> admin gửi tiếp; chưa chọn -> nhắc khách chọn.
  r.post('/bids/:id/vn-arrived', wrap(async (req, res) => {
    const b = await load(req.params.id);
    await markVnArrived(b);
    await reply(res, b.id);
  }));

  // Bước gộp: hàng về kho Việt Nam + nhập cân & phí ship trong một lần -> khách nhận MỘT thông báo để thanh toán.
  // Đơn đã về kho từ trước (chưa có phí): chỉ nhập phí và báo khách.
  r.post('/bids/:id/arrive-vn', wrap(async (req, res) => {
    const b = await load(req.params.id);
    const already = !!b.vn_arrived_at;
    await setIntlFee(b, req.body || {}, { notify: already });
    if (!already) await markVnArrived(await one('SELECT * FROM bid_requests WHERE id = ?', [b.id]));
    await reply(res, b.id);
  }));

  // Đánh dấu hàng loạt (bảng "Việc cần làm"): kind = jp | vn, ids = [..] (tối đa 100 đơn đã thanh toán).
  r.post('/bids/bulk-arrived', wrap(async (req, res) => {
    const kind = req.body?.kind;
    if (!['jp', 'vn'].includes(kind)) throw new HttpError(400, 'Loại cập nhật không hợp lệ.');
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 100);
    if (!ids.length) throw new HttpError(400, 'Chưa chọn đơn nào.');
    let done = 0;
    for (const id of ids) {
      const b = await one("SELECT * FROM bid_requests WHERE id = ? AND status = 'completed' AND finished_at IS NULL", [id]);
      if (!b) continue;
      if (kind === 'jp') {
        if (b.jp_arrived_at) continue;
        await markJpArrived(b);
      } else {
        if (b.vn_arrived_at) continue;
        await markVnArrived(b);
      }
      done += 1;
    }
    res.json({ ok: true, updated: done });
  }));

  return r;
}
