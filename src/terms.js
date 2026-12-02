// Điều khoản sử dụng & Chính sách hoàn tiền.
// - Khách phải đồng ý khi đăng ký; lưu phiên bản đã đồng ý (users.terms_version).
// - Admin sửa nội dung (HTML, đã lọc an toàn); có thể tăng phiên bản để bắt khách đồng ý lại trước khi đặt giá.
// - Nội dung dùng biến {{deposit}}, {{minBalance}}, {{topupMin}}, {{bank}}, {{site}} lấy từ cài đặt hiện tại.
import express from 'express';
import sanitizeHtml from 'sanitize-html';
import { query, one, getSettings, getRawSetting, setSetting } from './db.js';
import { HttpError, requireUser, requireAdmin } from './auth.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const DEFAULT_TERMS_HTML = `<h2>1. Giới thiệu dịch vụ</h2>
<p>{{site}} là dịch vụ trung gian giúp khách hàng tại Việt Nam xem, dịch và <b>đặt giá hộ</b> sản phẩm trên Yahoo! Auctions Nhật Bản. Chúng tôi không phải Yahoo và không trực tiếp bán các sản phẩm hiển thị trên website. Thông tin, hình ảnh sản phẩm do người bán cung cấp trên Yahoo; bản dịch tiếng Việt là dịch tự động, chỉ mang tính tham khảo.</p>

<h2>2. Tài khoản</h2>
<ul>
<li>Khách hàng cung cấp thông tin chính xác khi đăng ký và tự bảo mật mật khẩu. Mọi thao tác thực hiện từ tài khoản được coi là của chủ tài khoản.</li>
<li>Mỗi khách hàng dùng một tài khoản. Chúng tôi có quyền khóa tài khoản vi phạm điều khoản, gian lận hoặc nhiều lần thắng đấu giá mà không thanh toán.</li>
</ul>

<h2>3. Ví và nạp tiền</h2>
<ul>
<li>Khách nạp tiền vào ví bằng chuyển khoản ngân hàng (mã VietQR) tới tài khoản {{bank}}, <b>nội dung chuyển khoản là mã khách hàng</b>. Số tiền nạp tối thiểu {{topupMin}}.</li>
<li>Tiền được cộng vào ví sau khi chúng tôi đối chiếu sao kê. Chuyển sai nội dung có thể làm chậm việc cộng tiền; vui lòng liên hệ để được hỗ trợ.</li>
<li>Số dư ví dùng để giữ tiền cọc và thanh toán đơn hàng, không phát sinh lãi.</li>
</ul>

<h2>4. Đặt giá hộ</h2>
<ul>
<li>Khách nhập <b>giá tối đa</b> (yên Nhật) sẵn sàng trả. Chúng tôi đặt giá trên Yahoo theo bước giá của Yahoo và không bao giờ vượt quá giá tối đa khách đã chọn.</li>
<li>Chúng tôi <b>không cam kết thắng</b> đấu giá: người khác có thể trả cao hơn, người bán có thể hủy phiên hoặc kết thúc sớm.</li>
<li>Khách có thể nâng giá tối đa khi phiên còn diễn ra. Chỉ hủy được đơn khi đơn còn ở trạng thái "Chờ đặt giá"; giá đã đặt trên Yahoo thì không rút lại được.</li>
<li>Khách tự chịu trách nhiệm kiểm tra sản phẩm được phép nhập khẩu về Việt Nam.</li>
</ul>

<h2>5. Tiền cọc</h2>
<ul>
<li>Để đặt giá, số dư ví cần tối thiểu {{minBalance}}. Mỗi đơn đặt giá được giữ <b>{{deposit}}</b> tiền cọc từ ví.</li>
<li><b>Hoàn cọc 100% về ví</b> khi: không thắng đấu giá; đơn bị từ chối; khách hủy đơn lúc còn "Chờ đặt giá"; phiên bị người bán hủy.</li>
<li>Khi thắng và thanh toán, tiền cọc được trừ vào hóa đơn; phần cọc dư (nếu hóa đơn nhỏ hơn tiền cọc) được hoàn về ví.</li>
<li><b>Mất cọc</b> khi khách thắng đấu giá nhưng không thanh toán trong <b>{{payDays}} ngày</b> kể từ khi thắng đấu giá. Tiền cọc dùng để bù chi phí và tiền phạt mà Yahoo/người bán áp dụng khi hủy giao dịch.</li>
</ul>

<h2>6. Giá và phí</h2>
<ul>
<li><b>Tiền hàng</b> = giá thắng (¥) × tỷ giá tại thời điểm tạo đơn.</li>
<li><b>Phí ship nội địa Nhật</b> từ người bán tới kho của chúng tôi theo mức người bán công bố; nếu người bán báo sau thì tính theo thực tế.</li>
<li><b>Phí đặt hộ</b> theo hạng thành viên của khách (hiển thị trong khung đặt giá và trang Tài khoản).</li>
<li><b>Phí vận chuyển quốc tế Nhật – Việt</b> <u>không</u> nằm trong tiền thanh toán đơn hàng: hàng được cân khi về kho Việt Nam và tính theo <a href="/shipping">Bảng giá vận chuyển</a>. Khách thanh toán phí này trước khi nhận hàng; mã đơn hàng và địa chỉ kho nhận hàng được cung cấp sau khi thanh toán.</li>
<li>Thuế và chi phí phát sinh khác (nếu có) được ghi rõ trên hóa đơn.</li>
</ul>

<h2>7. Chính sách hoàn tiền</h2>
<ul>
<li><b>Tiền cọc</b>: hoàn về ví theo mục 5, ngay khi đơn được cập nhật trạng thái.</li>
<li><b>Rút số dư ví</b>: khách gửi yêu cầu rút tiền kèm số tài khoản ngân hàng đứng tên chủ tài khoản; chúng tôi chuyển trong 3 ngày làm việc. Không hoàn phần tiền đang giữ cọc cho đơn chưa kết thúc.</li>
<li><b>Không hoàn tiền</b> khi khách đổi ý sau khi đã thắng đấu giá, hoặc sau khi đơn hàng đã được thanh toán cho người bán.</li>
<li><b>Hàng lỗi, sai mô tả, thất lạc</b>: chúng tôi hỗ trợ khiếu nại với người bán/đơn vị vận chuyển theo quy định của Yahoo và hoàn cho khách số tiền thu hồi được (nếu có). Khách vui lòng quay video khi mở hàng và báo trong 48 giờ kể từ khi nhận.</li>
<li>Hoàn tiền về ví hoặc về tài khoản ngân hàng của chủ tài khoản; không hoàn cho người khác.</li>
</ul>

<h2>8. Giới hạn trách nhiệm</h2>
<ul>
<li>Chúng tôi không chịu trách nhiệm về chất lượng, nguồn gốc sản phẩm do người bán trên Yahoo cung cấp, ngoài phạm vi hỗ trợ khiếu nại ở mục 7.</li>
<li>Chúng tôi không chịu trách nhiệm khi không đặt giá kịp do sự cố của Yahoo, ngân hàng, mạng Internet hoặc sự kiện bất khả kháng; trường hợp này tiền cọc được hoàn đầy đủ.</li>
</ul>

<h2>9. Thay đổi điều khoản</h2>
<p>Chúng tôi có thể cập nhật điều khoản. Khi có thay đổi quan trọng, khách cần đồng ý phiên bản mới trước khi tiếp tục đặt giá. Mọi thắc mắc vui lòng liên hệ {{site}}.</p>`;

const ALLOWED = {
  allowedTags: ['h2', 'h3', 'h4', 'p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
  allowedAttributes: { a: ['href', 'target', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener', target: '_blank' }) },
};

export function cleanTermsHtml(html) {
  return sanitizeHtml(String(html || ''), ALLOWED);
}

const vnd = (n) => `${Number(n).toLocaleString('vi-VN')} ₫`;
export function fill(html, s, req) {
  const site = (s.siteUrl || (req ? `${req.protocol}://${req.get('host')}` : '')).replace(/^https?:\/\//, '').replace(/\/$/, '') || 'Đấu giá co2.vn';
  const vars = {
    deposit: vnd(s.bidDepositVnd),
    payDays: String(s.paymentDeadlineDays ?? 3),
    minBalance: vnd(Math.max(s.bidMinBalanceVnd, s.bidDepositVnd)),
    topupMin: vnd(s.topupMinVnd),
    bank: `${s.bank.name} ${s.bank.account} – ${s.bank.accountName}`,
    site,
  };
  return html.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? sanitizeHtml(vars[k], { allowedTags: [] }) : m));
}

export async function termsInfo() {
  const s = await getSettings();
  return { version: Number((await getRawSetting('terms_version')) || 1), updatedAt: (await getRawSetting('terms_updated_at')) || null, settings: s };
}

export async function currentTermsVersion() {
  return Number((await getRawSetting('terms_version')) || 1);
}

/** Ghi nhận khách đồng ý phiên bản điều khoản hiện tại. */
export async function acceptTerms(userId) {
  const v = await currentTermsVersion();
  await query('UPDATE users SET terms_version = ?, terms_accepted_at = UTC_TIMESTAMP() WHERE id = ?', [v, userId]);
  return v;
}

/** Ném lỗi 428 nếu khách chưa đồng ý phiên bản hiện tại (dùng trước khi đặt giá). */
export async function requireTermsAccepted(user) {
  const v = await currentTermsVersion();
  if (Number(user.terms_version || 0) >= v) return;
  throw new HttpError(428, 'Vui lòng đọc và đồng ý Điều khoản sử dụng & Chính sách hoàn tiền trước khi đặt giá.', 'terms');
}

export function termsRouter() {
  const r = express.Router();
  r.get('/', wrap(async (req, res) => {
    const { version, updatedAt, settings } = await termsInfo();
    const raw = (await getRawSetting('terms_html')) || DEFAULT_TERMS_HTML;
    res.json({ version, updatedAt, html: fill(cleanTermsHtml(raw), settings, req) });
  }));
  r.post('/accept', requireUser, wrap(async (req, res) => {
    res.json({ ok: true, version: await acceptTerms(req.user.id) });
  }));
  return r;
}

export function termsAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);
  r.get('/terms', wrap(async (_req, res) => {
    const { version, updatedAt } = await termsInfo();
    const raw = await getRawSetting('terms_html');
    const accepted = await one('SELECT COUNT(*) AS n FROM users WHERE terms_version >= ?', [version]);
    res.json({ version, updatedAt, html: raw || DEFAULT_TERMS_HTML, isDefault: !raw, defaultHtml: DEFAULT_TERMS_HTML, acceptedCount: Number(accepted.n) });
  }));
  r.put('/terms', wrap(async (req, res) => {
    const html = cleanTermsHtml(req.body?.html);
    if (html.replace(/<[^>]+>/g, '').trim().length < 50) throw new HttpError(400, 'Nội dung điều khoản quá ngắn.');
    await setSetting('terms_html', html, req.user.id);
    let version = await currentTermsVersion();
    if (req.body?.requireReaccept) {
      version += 1;
      await setSetting('terms_version', version, req.user.id);
    }
    await setSetting('terms_updated_at', new Date().toISOString(), req.user.id);
    res.json({ ok: true, version });
  }));
  return r;
}
