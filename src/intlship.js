// Phí vận chuyển quốc tế Nhật -> Việt Nam (cân khi hàng về kho Việt Nam).
// - Bảng giá (trang /shipping) do admin chỉnh; mức giá theo cân dùng để tính gợi ý phí.
// - Phí này KHÔNG nằm trong tiền thanh toán đơn: admin cân, nhập phí, khách thanh toán (bằng số dư) trước khi nhận.
// - Bật "thanh toán trước khi nhận" (mặc định): mã đơn hàng, phiếu nhận hàng và địa chỉ kho chỉ hiện sau khi khách trả phí.
import express from 'express';
import sanitizeHtml from 'sanitize-html';
import { query, one, withTransaction, getSettings, setSetting, cachedSettings } from './db.js';
import { HttpError, requireUser, requireAdmin } from './auth.js';
import { createNotification } from './notify.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const vnd = (n) => `${Number(n).toLocaleString('vi-VN')} ₫`;

export const DEFAULT_SHIPPING_HTML = `<h2>Bảng giá vận chuyển tuyến Nhật – Việt</h2>
<p><b>Hàng bay 100% xách tay. Bảo hiểm 100% mất mát hàng hóa.</b><br>Bảng giá chưa bao gồm phí ship nội địa hai đầu Nhật – Việt. Áp dụng từ 10/4/2026.</p>
<table>
<thead><tr><th>Cân nặng</th><th>Cước bay</th><th>Phụ thu</th></tr></thead>
<tbody>
<tr><td>1kg – 9kg</td><td>175.000 ₫/kg</td><td rowspan="3">0 ₫ (quần áo, TPCN, thuốc tây, mỹ phẩm, hàng thường, nồi cơm, nước hoa, sữa, giày dép, bánh kẹo…)<br><b>Hàng dưới 1kg tính 1kg</b></td></tr>
<tr><td>10kg – 15kg</td><td>170.000 ₫/kg</td></tr>
<tr><td>16kg trở lên</td><td>165.000 ₫/kg</td></tr>
</tbody>
</table>
<h3>Các mặt hàng cần phụ thu xử lý hải quan (giá kg thường + phụ thu)</h3>
<table>
<thead><tr><th>Mặt hàng</th><th>Phụ thu</th></tr></thead>
<tbody>
<tr><td>Điện thoại iPhone ≤ 14 Pro Max</td><td>500.000 ₫ / chiếc</td></tr>
<tr><td>Điện thoại iPhone 15, 16</td><td>1.100.000 ₫ / chiếc</td></tr>
<tr><td>Điện thoại iPhone 17</td><td>1.500.000 ₫ / chiếc</td></tr>
<tr><td>Laptop, MacBook</td><td>250.000 ₫ / chiếc + cân thường</td></tr>
<tr><td>Máy ảnh, Apple Watch</td><td>250.000 ₫ / chiếc + cân thường</td></tr>
<tr><td>Đồng hồ thường (&lt; 5 man)</td><td>150.000 ₫ / chiếc + cân thường</td></tr>
<tr><td>iPad</td><td>450.000 ₫ / chiếc + cân thường</td></tr>
<tr><td>Thuốc lá, rượu (&lt; 3 man)</td><td>180.000 ₫ / chai + cân thường</td></tr>
<tr><td><b>Đồ điện tử (chung)</b></td><td>210.000 ₫ / kg</td></tr>
<tr><td>Loa đài, âm ly, TV, đồ điện (&lt; 24kg)</td><td>220.000 ₫ / kg</td></tr>
<tr><td>Gậy golf</td><td>200.000 ₫ / kg</td></tr>
<tr><td>Bì thư, giấy tờ, thẻ</td><td>250.000 ₫ / bộ</td></tr>
<tr><td>Cần câu, hàng quá khổ, xe đạp, cây bonsai</td><td>240.000 ₫ / kg</td></tr>
</tbody>
</table>
<h3>Chú ý quan trọng</h3>
<ol>
<li>Không bảo hiểm móp méo, vỡ trong quá trình vận chuyển; kho sẽ hỗ trợ đóng hàng cẩn thận, tối ưu nhất cho khách hàng.</li>
<li>Bì thư, giấy tờ, thẻ: nếu không may có phát sinh sẽ bảo hiểm theo ×3 lần cước gửi.</li>
<li>Nếu kiện hàng có hàng hóa giá trị trên 15.000.000 ₫, khi gửi hàng cần khai báo mặt hàng để kho lưu ý, đóng cẩn thận và làm bảo hiểm.</li>
<li>Hàng có đồ điện tử, vàng bạc, trang sức cần khai báo khi gửi để xử lý hải quan.</li>
<li>Đối với một số hàng nhẹ, cồng kềnh sẽ bị tính quá khổ hoặc thể tích. Cách tính: (Dài × Rộng × Cao) / 6000 = X kg. Nếu thể tích X quá cân thực 10kg sẽ tính theo cân thể tích nhân với giá tiền.</li>
</ol>
<p><i>Quý khách vui lòng xem hết lưu ý, quay video, kê khai khi gửi hàng.</i></p>`;

const ALLOWED = {
  allowedTags: ['h2', 'h3', 'h4', 'p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span'],
  allowedAttributes: { a: ['href'], td: ['rowspan', 'colspan'], th: ['rowspan', 'colspan'] },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener', target: '_blank' }) },
};
export const cleanRatesHtml = (html) => sanitizeHtml(String(html || ''), ALLOWED);

// ---- Mức giá theo cân -------------------------------------------------------------------------
export function rateTiers(s) {
  try {
    const t = JSON.parse(s.intlRateTiersRaw);
    if (Array.isArray(t) && t.length) return t.map((x) => ({ minKg: Number(x.minKg), maxKg: x.maxKg === null || x.maxKg === '' ? null : Number(x.maxKg), priceVnd: Number(x.priceVnd) }));
  } catch {
    /* dùng mặc định */
  }
  return [{ minKg: 1, maxKg: 9, priceVnd: 175000 }, { minKg: 10, maxKg: 15, priceVnd: 170000 }, { minKg: 16, maxKg: null, priceVnd: 165000 }];
}

/** Gợi ý phí theo cân (hàng dưới 1kg tính 1kg; mức giá theo khoảng cân). */
export function suggestFee(weightKg, tiers) {
  const w = Math.max(1, Number(weightKg) || 0);
  const sorted = [...tiers].sort((a, b) => a.minKg - b.minKg);
  let tier = sorted[0];
  for (const t of sorted) if (w >= t.minKg) tier = t;
  return { chargedKg: Math.round(w * 100) / 100, priceVnd: tier.priceVnd, feeVnd: Math.round((w * tier.priceVnd) / 1000) * 1000 };
}

/** Giá theo kg riêng cho từng loại hàng (đồ điện tử, loa đài…): thay cho giá theo cân thường. */
export function specialRates(s) {
  try {
    const t = JSON.parse(s.intlSpecialRatesRaw || '[]');
    if (Array.isArray(t)) {
      return t.filter((x) => x && x.name && (Number(x.priceVnd) > 0 || Number(x.perItemVnd) > 0)).map((x) => ({
        name: String(x.name).slice(0, 80),
        priceVnd: Number(x.priceVnd) > 0 ? Number(x.priceVnd) : null,
        perItemVnd: Number(x.perItemVnd) > 0 ? Number(x.perItemVnd) : 0,
        keywords: (Array.isArray(x.keywords) ? x.keywords : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 30),
      }));
    }
  } catch {
    /* bỏ qua */
  }
  return [];
}
function validateSpecial(input) {
  if (!Array.isArray(input) || input.length > 20) throw new HttpError(400, 'Danh sách giá theo loại hàng không hợp lệ.');
  return input.filter((x) => String(x?.name || '').trim()).map((x) => {
    const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
    const priceVnd = num(x.priceVnd);
    const perItemVnd = num(x.perItemVnd);
    const ok = (n) => Number.isInteger(n) && n >= 0 && n <= 1e8;
    if (!ok(priceVnd) || !ok(perItemVnd) || (!priceVnd && !perItemVnd)) {
      throw new HttpError(400, `"${x.name}": nhập giá ₫/kg riêng và/hoặc phụ thu ₫/chiếc (số nguyên dương).`);
    }
    const kw = Array.isArray(x.keywords) ? x.keywords : String(x.keywords || '').split(/[,、，]/);
    return { name: String(x.name).trim().slice(0, 80), priceVnd: priceVnd || null, perItemVnd, keywords: kw.map((k) => String(k).trim().slice(0, 40)).filter(Boolean).slice(0, 30) };
  });
}

function validateTiers(input) {
  if (!Array.isArray(input) || !input.length || input.length > 10) throw new HttpError(400, 'Mức giá theo cân không hợp lệ.');
  const out = input.map((t) => ({ minKg: Number(t.minKg), maxKg: t.maxKg === null || t.maxKg === '' || t.maxKg === undefined ? null : Number(t.maxKg), priceVnd: Number(t.priceVnd) }));
  for (const t of out) {
    if (!(t.minKg >= 0) || (t.maxKg !== null && !(t.maxKg >= t.minKg)) || !Number.isInteger(t.priceVnd) || t.priceVnd <= 0 || t.priceVnd > 1e8) {
      throw new HttpError(400, 'Mỗi mức cần: cân từ (kg), đến (kg, để trống = trở lên), giá ₫/kg là số nguyên dương.');
    }
  }
  return out.sort((a, b) => a.minKg - b.minKg);
}

// ---- Trạng thái phí của một đơn ---------------------------------------------------------------
const prepayOn = () => cachedSettings()?.intlPrepayRequired ?? true;

/** Đơn đã được phép hiện mã đơn hàng / địa chỉ kho cho khách chưa. */
export function pickupRevealed(r) {
  return !prepayOn() || !!r.intl_paid_at;
}

/** Ẩn địa chỉ kho (nhận tại kho) với khách cho tới khi trả phí vận chuyển. */
export function maskDelivery(d, r) {
  if (!d || pickupRevealed(r) || d.method !== 'pickup') return d;
  const name = String(d.address || '').split(' – ')[0];
  return { ...d, address: `${name} (địa chỉ hiện sau khi thanh toán phí vận chuyển)`, locked: true };
}

export function intlOf(r) {
  if (!['won', 'completed'].includes(r.status)) return null;
  return {
    weightKg: r.intl_weight_kg !== null && r.intl_weight_kg !== undefined ? Number(r.intl_weight_kg) : null,
    feeVnd: r.intl_fee_vnd !== null && r.intl_fee_vnd !== undefined ? Number(r.intl_fee_vnd) : null,
    note: r.intl_note || null,
    paid: !!r.intl_paid_at,
    paidAt: iso(r.intl_paid_at),
    prepayRequired: prepayOn(),
    revealed: pickupRevealed(r),
  };
}

const shortName = (b) => (b.title_vi || b.title || '').slice(0, 60);
const code = (id) => `DG${String(id).padStart(6, '0')}`;

/** Sau khi khách trả phí: hàng đã về kho VN + nhận tại kho -> sẵn sàng lấy; báo mã đơn + địa chỉ kho. */
async function afterPaid(bid) {
  const fresh = await one('SELECT * FROM bid_requests WHERE id = ?', [bid.id]);
  if (fresh.vn_arrived_at && fresh.delivery_method === 'pickup' && fresh.delivery_status === 'requested') {
    await query("UPDATE bid_requests SET delivery_status = 'ready', delivery_updated_at = UTC_TIMESTAMP() WHERE id = ?", [bid.id]);
  }
  const where = fresh.delivery_method === 'pickup'
    ? ` Mời bạn tới lấy tại ${fresh.delivery_address} với mã đơn ${code(bid.id)} (xem Phiếu nhận hàng).`
    : fresh.delivery_method === 'ship' ? ` Chúng tôi sẽ sớm giao tới ${fresh.delivery_address}.` : ' Hãy chọn cách nhận hàng ở trang Đơn đấu giá.';
  await createNotification(bid.user_id, {
    type: 'intl', bidId: bid.id, title: `✅ Đã thanh toán phí vận chuyển đơn ${code(bid.id)}`,
    message: `"${shortName(fresh)}": đã thanh toán phí vận chuyển Nhật–Việt.${fresh.vn_arrived_at ? where : ' Chúng tôi sẽ báo khi hàng về kho Việt Nam.'}`,
    link: '/orders',
  }).catch(() => {});
}

/** Khách trả phí vận chuyển bằng số dư ví. */
export async function payIntlFee(bidId, userId, changeBalance) {
  const bid = await withTransaction(async (c) => {
    const b = await c.one('SELECT * FROM bid_requests WHERE id = ? AND user_id = ? FOR UPDATE', [bidId, userId]);
    if (!b) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (b.intl_fee_vnd === null) throw new HttpError(400, 'Đơn chưa có phí vận chuyển (chúng tôi sẽ cân khi hàng về kho).');
    if (b.intl_paid_at) throw new HttpError(409, 'Phí vận chuyển đơn này đã được thanh toán.');
    // Thứ tự thanh toán: tiền hàng (đơn chuyển 'completed') trước, phí vận chuyển Nhật–Việt sau.
    if (b.status !== 'completed') {
      throw new HttpError(400, 'Vui lòng thanh toán tiền hàng trước, sau đó mới thanh toán phí vận chuyển Nhật–Việt.', 'goods_unpaid');
    }
    const fee = Number(b.intl_fee_vnd);
    const u = await c.one('SELECT balance_vnd FROM users WHERE id = ? FOR UPDATE', [userId]);
    if (Number(u.balance_vnd) < fee) {
      throw Object.assign(new HttpError(402, `Số dư ${vnd(u.balance_vnd)} chưa đủ để trả phí vận chuyển ${vnd(fee)}. Vui lòng nạp thêm.`), { code: 'insufficient_balance' });
    }
    if (fee > 0) await changeBalance(c, userId, -fee, 'payment', { bidId: b.id, note: `Phí vận chuyển Nhật–Việt đơn ${code(b.id)}${b.intl_weight_kg ? ` (${Number(b.intl_weight_kg)} kg)` : ''}`, by: userId });
    await c.q('UPDATE bid_requests SET intl_paid_at = UTC_TIMESTAMP() WHERE id = ?', [b.id]);
    return b;
  });
  await afterPaid(bid);
  return one('SELECT * FROM bid_requests WHERE id = ?', [bid.id]);
}

// ---- API công khai: bảng giá ------------------------------------------------------------------
export function shippingRatesRouter() {
  const r = express.Router();
  r.get('/', wrap(async (_req, res) => {
    const s = await getSettings();
    res.json({ html: cleanRatesHtml(s.shippingRatesHtml || DEFAULT_SHIPPING_HTML), tiers: rateTiers(s), special: specialRates(s), prepayRequired: s.intlPrepayRequired });
  }));
  return r;
}

// ---- API admin --------------------------------------------------------------------------
export function intlAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  r.get('/shipping-rates', wrap(async (_req, res) => {
    const s = await getSettings();
    res.json({ html: s.shippingRatesHtml || DEFAULT_SHIPPING_HTML, isDefault: !s.shippingRatesHtml, defaultHtml: DEFAULT_SHIPPING_HTML, tiers: rateTiers(s), special: specialRates(s), prepayRequired: s.intlPrepayRequired });
  }));

  r.put('/shipping-rates', wrap(async (req, res) => {
    const b = req.body || {};
    if (b.html !== undefined) {
      const html = cleanRatesHtml(b.html);
      if (html.replace(/<[^>]+>/g, '').trim().length < 20) throw new HttpError(400, 'Nội dung bảng giá quá ngắn.');
      await setSetting('shipping_rates_html', html, req.user.id);
    }
    if (b.tiers !== undefined) await setSetting('intl_rate_tiers', JSON.stringify(validateTiers(b.tiers)), req.user.id);
    if (b.prepayRequired !== undefined) await setSetting('intl_prepay_required', b.prepayRequired ? '1' : '0', req.user.id);
    if (b.special !== undefined) await setSetting('intl_special_rates', JSON.stringify(validateSpecial(b.special)), req.user.id);
    const s = await getSettings();
    res.json({ ok: true, tiers: rateTiers(s), special: specialRates(s), prepayRequired: s.intlPrepayRequired });
  }));

  // Nhập cân nặng + phí vận chuyển Nhật–Việt cho đơn (khi hàng về kho VN), báo khách thanh toán.
  r.put('/bids/:id/intl-fee', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (!['won', 'completed'].includes(bid.status)) throw new HttpError(400, 'Chỉ nhập phí cho đơn đã thắng.');
    if (bid.intl_paid_at) throw new HttpError(409, 'Khách đã thanh toán phí vận chuyển, không sửa được.');
    const weight = req.body?.weightKg === '' || req.body?.weightKg === undefined || req.body?.weightKg === null ? null : Number(req.body.weightKg);
    if (weight !== null && !(weight > 0 && weight < 1000)) throw new HttpError(400, 'Cân nặng không hợp lệ.');
    const s = await getSettings();
    const fee = req.body?.feeVnd === '' || req.body?.feeVnd === undefined || req.body?.feeVnd === null
      ? (weight !== null ? suggestFee(weight, rateTiers(s)).feeVnd : null) : Number(req.body.feeVnd);
    if (!Number.isInteger(fee) || fee < 0 || fee > 1e10) throw new HttpError(400, 'Phí vận chuyển phải là số nguyên ₫ không âm (hoặc nhập cân nặng để tự tính).');
    const note = String(req.body?.note ?? '').trim().slice(0, 255) || null;
    await query('UPDATE bid_requests SET intl_weight_kg = ?, intl_fee_vnd = ?, intl_note = ? WHERE id = ?', [weight, fee, note, id]);
    await createNotification(bid.user_id, {
      type: 'intl', bidId: id, title: `💳 Phí vận chuyển Nhật–Việt đơn #${id}: ${vnd(fee)}`,
      message: `"${shortName(bid)}"${weight ? ` nặng ${weight} kg` : ''}. Phí vận chuyển về Việt Nam: ${vnd(fee)}${note ? ` (${note})` : ''}. Vui lòng thanh toán ở trang Đơn đấu giá${s.intlPrepayRequired ? ' để nhận mã đơn hàng và địa chỉ kho' : ''}.`,
      link: '/orders',
    }).catch(() => {});
    res.json({ ok: true, weightKg: weight, feeVnd: fee });
  }));

  // Admin ghi nhận đã thu phí (khách trả tiền mặt / chuyển khoản riêng).
  r.post('/bids/:id/intl-paid', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (bid.intl_fee_vnd === null) throw new HttpError(400, 'Hãy nhập phí vận chuyển trước.');
    const upd = await query('UPDATE bid_requests SET intl_paid_at = UTC_TIMESTAMP() WHERE id = ? AND intl_paid_at IS NULL', [id]);
    if (!upd.affectedRows) throw new HttpError(409, 'Đơn này đã thanh toán phí vận chuyển.');
    await afterPaid(bid);
    res.json({ ok: true });
  }));

  return r;
}

/** Router của khách: trả phí bằng số dư. changeBalance truyền vào để tránh vòng import. */
export function intlCustomerRouter(changeBalance) {
  const r = express.Router();
  r.use(requireUser);
  r.post('/:bidId/pay', wrap(async (req, res) => {
    const b = await payIntlFee(Number(req.params.bidId), req.user.id, changeBalance);
    const u = await one('SELECT balance_vnd FROM users WHERE id = ?', [req.user.id]);
    res.json({ ok: true, intl: intlOf(b), balanceVnd: Number(u.balance_vnd) });
  }));
  return r;
}
