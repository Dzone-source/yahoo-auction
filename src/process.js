// Trang "Quy trình đấu giá" + popup nhắc khách đã đăng nhập (mỗi N giờ). Nội dung, bật/tắt và số giờ chỉnh trong admin.
import express from 'express';
import { query, getSettings, setSetting, cachedSettings } from './db.js';
import { HttpError, requireUser, requireAdmin } from './auth.js';
import { cleanRatesHtml } from './intlship.js';
import { fill } from './terms.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const DEFAULT_PROCESS_HTML = `<h2>Quy trình đấu giá Yahoo! Auctions Nhật Bản qua Omise</h2>
<p>Chỉ với vài bước, bạn có thể mua hàng đấu giá từ Nhật Bản mà không cần biết tiếng Nhật hay có tài khoản Yahoo.</p>
<h3>1. Đăng ký và nạp tiền vào ví</h3>
<ul>
<li>Đăng ký tài khoản bằng email và số điện thoại.</li>
<li>Nạp tiền bằng chuyển khoản / mã QR. Mỗi đơn đặt giá giữ <b>{{deposit}} tiền cọc</b> (hoàn lại nếu không thắng). Số dư tối thiểu để đặt giá: <b>{{minBalance}}</b>.</li>
</ul>
<h3>2. Tìm sản phẩm</h3>
<ul>
<li>Tìm bằng tiếng Việt (tự dịch sang tiếng Nhật), theo danh mục, hoặc dán link Yahoo! Auctions.</li>
<li>Tên và mô tả sản phẩm được dịch sang tiếng Việt, giá được quy đổi ra VND.</li>
</ul>
<h3>3. Đặt giá tối đa</h3>
<ul>
<li>Nhập <b>giá tối đa</b> bạn chấp nhận (theo bước giá của Yahoo). Khung "Giá dự kiến" cho biết tiền hàng, ship nội địa Nhật và phí đặt hộ.</li>
<li>Chúng tôi đặt giá thay bạn trên Yahoo. Khi bị người khác trả cao hơn, bạn được báo để nâng giá.</li>
<li>Đơn <b>chưa đặt giá</b> có thể hủy và được hoàn cọc. Đơn <b>đã đặt giá trên Yahoo</b> thì không rút lại được.</li>
</ul>
<h3>4. Kết quả phiên đấu giá</h3>
<ul>
<li><b>Thắng:</b> thanh toán hóa đơn bằng số dư ví <b>trong {{payDays}} ngày</b> kể từ khi thắng (tiền cọc được trừ vào hóa đơn). Quá hạn sẽ <b>mất tiền cọc</b>.</li>
<li><b>Không thắng:</b> tiền cọc được hoàn về ví ngay.</li>
</ul>
<h3>5. Vận chuyển về Việt Nam</h3>
<ul>
<li>Người bán gửi hàng tới kho Nhật → chúng tôi chuyển hàng về kho Việt Nam. Theo dõi ở tab <b>Hành trình đơn hàng</b>.</li>
<li>Hàng về kho Việt Nam được cân; bạn thanh toán <b>phí vận chuyển Nhật – Việt</b> theo bảng giá ship.</li>
</ul>
<h3>6. Nhận hàng</h3>
<ul>
<li><b>Nhận tại kho:</b> mang <b>Phiếu nhận hàng</b> (có mã QR và số điện thoại) tới kho để đối chiếu.</li>
<li><b>Giao tận nơi:</b> chúng tôi gửi hàng tới địa chỉ của bạn kèm mã vận đơn.</li>
</ul>
<p>Cần hỗ trợ? Liên hệ chúng tôi qua nút <b>Zalo</b> ở góc màn hình.</p>`;

// Số tiền cọc / số dư tối thiểu luôn lấy theo cài đặt hiện tại ({{deposit}}, {{minBalance}}…).
// Nội dung đã lưu từ bản mặc định cũ (ghi cứng 200.000 ₫) cũng được đổi sang tiền cọc hiện tại.
export function fillProcess(html, s, req) {
  const legacy = String(html || '').replace(/<b>\s*200\.000\s*₫\s*tiền cọc\s*<\/b>/g, '<b>{{deposit}} tiền cọc</b>');
  return fill(cleanRatesHtml(legacy), s, req);
}

export function processConfig(s = cachedSettings()) {
  const hours = Number(s?.processPopupHours);
  return {
    html: s?.processHtml || DEFAULT_PROCESS_HTML,
    isDefault: !s?.processHtml,
    popupEnabled: s?.processPopupEnabled !== false,
    hours: Number.isFinite(hours) && hours >= 1 ? hours : 12,
  };
}

/** Trang công khai + đánh dấu khách đã xem popup. */
export function processRouter() {
  const r = express.Router();
  r.get('/', wrap(async (req, res) => {
    const s = await getSettings();
    const c = processConfig(s);
    res.json({ html: fillProcess(c.html, s, req), popupEnabled: c.popupEnabled, hours: c.hours });
  }));
  r.post('/seen', requireUser, wrap(async (req, res) => {
    await query('UPDATE users SET process_seen_at = UTC_TIMESTAMP() WHERE id = ?', [req.user.id]);
    res.json({ ok: true, seenAt: new Date().toISOString() });
  }));
  return r;
}

export function processAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);
  r.get('/process', wrap(async (_req, res) => {
    res.json({ ...processConfig(await getSettings()), defaultHtml: DEFAULT_PROCESS_HTML });
  }));
  r.put('/process', wrap(async (req, res) => {
    const b = req.body || {};
    const by = req.user.id;
    if (b.html !== undefined) {
      const html = cleanRatesHtml(b.html);
      if (html.replace(/<[^>]+>/g, '').trim().length < 20) throw new HttpError(400, 'Nội dung quy trình quá ngắn.');
      await setSetting('process_html', html === cleanRatesHtml(DEFAULT_PROCESS_HTML) ? '' : html, by);
    }
    if (b.popupEnabled !== undefined) await setSetting('process_popup_enabled', b.popupEnabled ? '1' : '0', by);
    if (b.hours !== undefined) {
      const hrs = Number(b.hours);
      if (!Number.isInteger(hrs) || hrs < 1 || hrs > 720) throw new HttpError(400, 'Số giờ nhắc lại phải từ 1 đến 720.');
      await setSetting('process_popup_hours', String(hrs), by);
    }
    // Cho mọi khách thấy lại popup ở lần vào tiếp theo (vd khi vừa đổi nội dung).
    if (b.resetSeen) await query('UPDATE users SET process_seen_at = NULL');
    res.json({ ...processConfig(await getSettings()), defaultHtml: DEFAULT_PROCESS_HTML });
  }));
  return r;
}
