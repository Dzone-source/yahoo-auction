// Trang đích SEO cho các chủ đề chính: đấu giá hộ Yahoo, xách tay hàng Nhật, mua đồ Nhật cũ.
// Máy chủ trả sẵn HTML (Google đọc được ngay không cần chạy JavaScript); giao diện dùng lại nội dung qua /api/pages.
import express from 'express';

const cats = [
  [25464, 'Đồ chơi, game'], [23632, 'Điện tử, máy ảnh'], [23336, 'Máy tính'], [23000, 'Thời trang'], [23140, 'Phụ kiện, đồng hồ'],
  [20000, 'Đồ cổ, sưu tầm'], [24698, 'Thể thao, dã ngoại'], [42177, 'Làm đẹp, sức khỏe'],
];
const catLinks = () => `<ul class="lp-cats">${cats.map(([id, n]) => `<li><a href="/search?category=${id}" data-link>${n}</a></li>`).join('')}</ul>`;
const cta = `<p class="lp-cta"><a class="btn btn-bid" href="/register" data-link>Đăng ký miễn phí</a>
<a class="btn" href="/process" data-link>Xem quy trình đấu giá</a> <a class="btn" href="/shipping" data-link>Bảng giá ship Nhật–Việt</a></p>`;

export const LANDING = {
  'dau-gia-ho-yahoo': {
    title: 'Đấu giá hộ Yahoo Auction Nhật Bản uy tín | Omise',
    description: 'Dịch vụ đấu giá hộ Yahoo! Auctions Nhật Bản bằng tiếng Việt: dịch mô tả, đặt giá thay bạn, thanh toán VND, ship hàng về Việt Nam. Đăng ký miễn phí.',
    h1: 'Đấu giá hộ Yahoo Auction Nhật Bản',
    lead: 'Omise giúp bạn tham gia đấu giá trên <b>Yahoo! Auctions Japan</b> – chợ đồ cũ và hàng hiếm lớn nhất Nhật Bản – hoàn toàn bằng tiếng Việt: tìm hàng, xem mô tả đã dịch, đặt giá tối đa và để chúng tôi đấu giá thay bạn.',
    sections: [
      ['Yahoo Auction là gì?', '<p>Yahoo! Auctions (ヤフオク) là sàn đấu giá trực tuyến lớn nhất Nhật Bản với hàng chục triệu sản phẩm: máy ảnh, ống kính, đồng hồ, đồ cổ, đồ chơi, thẻ bài, đồ câu cá, gậy golf, thời trang hàng hiệu… Phần lớn người bán chỉ giao hàng trong Nhật và không nhận thanh toán từ nước ngoài, vì vậy người Việt cần một bên <b>đấu giá hộ</b> và gom hàng về Việt Nam.</p>'],
      ['Vì sao chọn dịch vụ đấu giá hộ Yahoo của Omise?', `<ul>
<li><b>Tiếng Việt từ A–Z:</b> tìm bằng tiếng Việt (tự dịch sang tiếng Nhật), tên và mô tả sản phẩm được dịch, giá quy đổi sang VND.</li>
<li><b>Đặt giá tối đa, chúng tôi đấu thay:</b> bạn chỉ cần nhập mức giá cao nhất chấp nhận được; hệ thống báo ngay khi bị trả giá cao hơn để bạn nâng giá.</li>
<li><b>Chi phí minh bạch:</b> khung "Giá dự kiến" hiện rõ tiền hàng, ship nội địa Nhật và phí đặt hộ trước khi bạn bấm đặt giá.</li>
<li><b>Thanh toán bằng VND:</b> nạp tiền vào ví bằng chuyển khoản/QR; không thắng thì tiền cọc được hoàn ngay.</li>
<li><b>Theo dõi hành trình đơn:</b> từ lúc người bán gửi hàng, tới kho Nhật, bay về Việt Nam và nhận hàng – có thông báo qua web, trình duyệt và email.</li>
</ul>`],
      ['Quy trình đấu giá hộ Yahoo 5 bước', `<ol>
<li>Đăng ký tài khoản và nạp tiền cọc vào ví.</li>
<li>Tìm sản phẩm trên Omise (hoặc dán link Yahoo Auction).</li>
<li>Nhập giá tối đa – chúng tôi đặt giá thay bạn trên Yahoo.</li>
<li>Thắng đấu giá: thanh toán hóa đơn bằng số dư (tiền cọc được trừ vào hóa đơn).</li>
<li>Hàng về kho Việt Nam: thanh toán phí ship Nhật–Việt và nhận hàng tại kho hoặc giao tận nơi.</li>
</ol>`],
      ['Mặt hàng hay được đấu giá hộ', `<p>Máy ảnh film, ống kính Canon/Nikon/Sony, đồng hồ Seiko/Citizen/Casio, thẻ Pokemon, mô hình Gundam, máy chơi game Nintendo, đồ câu Shimano/Daiwa, gậy golf, đồ cổ – gốm sứ – tranh Nhật… Xem theo danh mục:</p>${catLinks()}`],
    ],
    faq: [
      ['Đấu giá hộ Yahoo mất phí gì?', 'Bạn trả tiền hàng, ship nội địa Nhật (nếu người bán tính), phí đặt hộ và phí vận chuyển Nhật – Việt theo cân nặng. Tất cả hiển thị trước khi đặt giá và trong hóa đơn.'],
      ['Không thắng đấu giá thì sao?', 'Tiền cọc của đơn được hoàn lại vào ví ngay, bạn dùng tiếp cho đơn khác.'],
      ['Tôi có cần tài khoản Yahoo Nhật không?', 'Không. Omise dùng tài khoản của mình để đặt giá thay bạn; bạn chỉ cần tài khoản Omise.'],
      ['Bao lâu thì nhận được hàng?', 'Tùy người bán gửi hàng tới kho Nhật nhanh hay chậm và lịch bay; bạn theo dõi từng bước ở tab Hành trình đơn hàng.'],
    ],
  },
  'xach-tay-hang-nhat': {
    title: 'Xách tay hàng Nhật, mua hộ hàng Nhật về Việt Nam | Omise',
    description: 'Mua hộ, xách tay hàng Nhật về Việt Nam: chọn hàng trên Yahoo Auction, thanh toán VND, ship Nhật – Việt theo cân, nhận tại kho hoặc giao tận nhà.',
    h1: 'Xách tay hàng Nhật – mua hộ hàng Nhật về Việt Nam',
    lead: 'Bạn thích đồ Nhật nhưng không có người quen bên Nhật? Omise mua hộ hàng Nhật trên <b>Yahoo! Auctions</b> (cả đấu giá lẫn "Mua ngay" giá cố định), gom về kho Nhật và vận chuyển về Việt Nam – giống như có người xách tay riêng cho bạn.',
    sections: [
      ['Mua hộ hàng Nhật như thế nào?', `<ol>
<li>Tìm hàng bằng tiếng Việt hoặc dán link sản phẩm Yahoo Nhật.</li>
<li>Chọn "Mua ngay" (giá cố định) hoặc đặt giá tối đa nếu là hàng đấu giá.</li>
<li>Chúng tôi mua thay bạn, người bán gửi hàng tới kho của Omise tại Nhật.</li>
<li>Hàng được gửi về kho Việt Nam, cân và tính phí ship theo bảng giá công khai.</li>
<li>Bạn nhận hàng tại kho (mang phiếu nhận hàng có mã QR) hoặc chọn giao tận nơi.</li>
</ol>`],
      ['Phí vận chuyển hàng Nhật về Việt Nam', '<p>Phí ship Nhật – Việt tính theo cân nặng thực tế khi hàng về kho, có phụ thu cho một số loại hàng (điện thoại, laptop, đồng hồ giá trị cao…). Xem chi tiết tại <a href="/shipping" data-link>bảng giá ship hàng Nhật về Việt Nam</a>.</p>'],
      ['Hàng Nhật nào nên mua?', `<p>Hàng Nhật được ưa chuộng vì bền, kỹ và giá tốt khi mua đồ cũ: máy ảnh, ống kính, đồng hồ, đồ gia dụng (nồi cơm điện, dao Nhật), mỹ phẩm, đồ câu cá, đồ golf, đồ chơi – mô hình, thời trang và túi xách hàng hiệu.</p>${catLinks()}`],
      ['Cam kết của Omise', `<ul>
<li>Giá quy đổi VND và mọi khoản phí hiển thị rõ trước khi đặt mua.</li>
<li>Theo dõi hành trình đơn hàng và nhận thông báo ở mỗi bước.</li>
<li>Hỗ trợ qua Zalo trong suốt quá trình mua hàng.</li>
</ul>`],
    ],
    faq: [
      ['Xách tay hàng Nhật qua Omise có cần đặt cọc không?', 'Có một khoản cọc nhỏ cho mỗi đơn; cọc được trừ vào hóa đơn khi bạn mua được hàng, hoặc hoàn lại nếu không mua được.'],
      ['Tôi có thể mua hàng "Mua ngay" thay vì đấu giá không?', 'Có. Dùng bộ lọc "Mua ngay" khi tìm kiếm để chỉ xem hàng giá cố định.'],
      ['Phí ship Nhật – Việt có nằm trong tiền hàng không?', 'Không. Phí ship được cân và báo khi hàng về kho Việt Nam; bạn thanh toán trước khi nhận hàng.'],
    ],
  },
  'mua-do-nhat-cu': {
    title: 'Mua đồ Nhật cũ giá rẻ từ Yahoo Auction | Omise',
    description: 'Mua đồ Nhật cũ (đồ second-hand Nhật Bản) giá rẻ từ Yahoo Auction: máy ảnh, đồng hồ, đồ gia dụng, đồ cổ… dịch tiếng Việt, đấu giá hộ, ship về Việt Nam.',
    h1: 'Mua đồ Nhật cũ giá rẻ – hàng second-hand Nhật Bản',
    lead: 'Đồ Nhật cũ nổi tiếng giữ gìn kỹ, chất lượng tốt mà giá chỉ bằng một phần hàng mới. Omise giúp bạn săn <b>đồ Nhật cũ</b> trực tiếp từ người bán Nhật trên Yahoo! Auctions và đưa về Việt Nam.',
    sections: [
      ['Vì sao đồ Nhật cũ được ưa chuộng?', '<ul><li>Người Nhật dùng đồ cẩn thận, nhiều món "như mới" hoặc còn hộp.</li><li>Giá đấu giá thường thấp hơn nhiều so với hàng mới hoặc hàng bán lại tại Việt Nam.</li><li>Nhiều món hiếm, đời cũ, phiên bản nội địa Nhật khó tìm ở nơi khác.</li></ul>'],
      ['Mẹo mua đồ Nhật cũ trên Yahoo Auction', `<ul>
<li>Lọc theo <b>Tình trạng</b>: "Đã qua sử dụng" hoặc "Hàng mới / chưa dùng".</li>
<li>Xem kỹ ảnh và mô tả (đã dịch sang tiếng Việt), đánh giá của người bán.</li>
<li>Đặt <b>giá tối đa</b> hợp lý và chọn phiên "Sắp kết thúc" để săn giá tốt.</li>
<li>Ước tính phí ship về Việt Nam theo cân nặng trước khi đặt giá.</li>
</ul>`],
      ['Đồ Nhật cũ nên săn', `<p>Máy ảnh film và ống kính cũ, đồng hồ Seiko/Citizen cũ, máy nghe nhạc – loa – âm ly đời cũ, đồ gốm sứ và đồ cổ Nhật, dụng cụ câu cá, gậy golf cũ, túi xách hàng hiệu second-hand, đồ chơi – mô hình sưu tầm.</p>${catLinks()}`],
    ],
    faq: [
      ['Đồ Nhật cũ có đảm bảo chất lượng không?', 'Bạn xem trước ảnh, mô tả đã dịch và đánh giá người bán trên Yahoo. Hàng được kiểm đếm khi về kho; bạn đối chiếu khi nhận hàng.'],
      ['Có mua được đồ Nhật cũ giá rẻ dưới 500 nghìn không?', 'Có. Dùng bộ lọc giá theo VND (ví dụ "Dưới 500k") khi tìm kiếm.'],
      ['Mua đồ Nhật cũ có phải trả thuế không?', 'Hàng cá nhân giá trị nhỏ thường không phát sinh thêm; với hàng giá trị cao hoặc đặc biệt, chúng tôi sẽ báo phụ thu (nếu có) trước khi bạn thanh toán phí ship.'],
    ],
  },
};
export const LANDING_SLUGS = Object.keys(LANDING);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** HTML bài viết (dùng cho cả máy chủ trả sẵn và giao diện). */
export function landingHtml(slug) {
  const p = LANDING[slug];
  if (!p) return null;
  const others = LANDING_SLUGS.filter((s) => s !== slug).map((s) => `<li><a href="/${s}" data-link>${esc(LANDING[s].h1)}</a></li>`).join('');
  return `<article class="panel landing" data-slug="${slug}">
<nav class="crumbs" aria-label="Đường dẫn"><a href="/" data-link>Trang chủ</a> › <span>${esc(p.h1)}</span></nav>
<h1>${esc(p.h1)}</h1>
<p class="lp-lead">${p.lead}</p>
${cta}
${p.sections.map(([h2, body]) => `<section><h2>${esc(h2)}</h2>${body}</section>`).join('\n')}
<section class="lp-faq"><h2>Câu hỏi thường gặp</h2>
${p.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n')}
</section>
${cta}
<section class="lp-more"><h2>Xem thêm</h2><ul>${others}<li><a href="/process" data-link>Quy trình đấu giá</a></li><li><a href="/shipping" data-link>Bảng giá ship hàng Nhật về Việt Nam</a></li></ul></section>
</article>`;
}

/** Dữ liệu có cấu trúc: dịch vụ + câu hỏi thường gặp + đường dẫn. */
export function landingJsonLd(slug, base) {
  const p = LANDING[slug];
  if (!p) return [];
  return [
    { '@context': 'https://schema.org', '@type': 'Service', name: p.h1, serviceType: p.h1, description: p.description, areaServed: 'VN', url: `${base}/${slug}`, provider: { '@type': 'Organization', name: 'Omise', url: `${base}/` } },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: p.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Trang chủ', item: `${base}/` },
      { '@type': 'ListItem', position: 2, name: p.h1, item: `${base}/${slug}` },
    ] },
  ];
}

export function pagesRouter() {
  const r = express.Router();
  r.get('/:slug', (req, res) => {
    const html = landingHtml(req.params.slug);
    if (!html) return res.status(404).json({ error: 'Không tìm thấy trang.' });
    res.json({ slug: req.params.slug, title: LANDING[req.params.slug].title, html });
  });
  return r;
}
