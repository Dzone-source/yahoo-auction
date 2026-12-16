// SEO (thẻ meta theo từng trang, robots.txt, sitemap.xml) và header bảo mật HTTP.
import fs from 'node:fs';
import { getItemCached } from './items.js';
import * as yahoo from './yahoo.js';
import { translateMany } from './translate.js';
import { LANDING, landingJsonLd } from './landing.js';

export const SITE_NAME = 'Omise';
const BRAND = 'Omise';
// Tiêu đề ≤ 60 ký tự, mô tả ≤ 160 ký tự (độ dài Google hiển thị đủ).
const DEFAULT_TITLE = 'Đấu giá hộ Yahoo Nhật, mua đồ Nhật cũ, xách tay | Omise';
const DEFAULT_DESC =
  'Omise đấu giá hộ Yahoo Auction, mua đồ Nhật cũ, xách tay hàng Nhật về Việt Nam: '
  + 'tìm bằng tiếng Việt, thanh toán VND, theo dõi đơn từng bước.';

// Danh mục giống thanh danh mục ở giao diện (public/app.js).
export const CATEGORIES = [
  [25464, 'Đồ chơi, game'], [23632, 'Điện tử, AV, máy ảnh'], [23336, 'Máy tính'], [23000, 'Thời trang'],
  [23140, 'Phụ kiện, đồng hồ'], [20000, 'Đồ cổ, sưu tầm'], [24242, 'Sở thích, văn hóa'], [22152, 'Âm nhạc'],
  [21600, 'Sách, tạp chí'], [24698, 'Thể thao, dã ngoại'], [42177, 'Làm đẹp, sức khỏe'], [26318, 'Ô tô, xe máy'],
];

const CAT_ICONS = { 25464: '🎮', 23632: '📷', 23336: '💻', 23000: '👗', 23140: '⌚', 20000: '🏺', 24242: '🎨', 22152: '🎵', 21600: '📚', 24698: '⛳', 42177: '💄', 26318: '🚗' };

/** Tiêu đề trang danh mục – giao diện (public/app.js) dùng đúng công thức này để Google thấy cùng một tiêu đề. */
export const categoryTitle = (name) => `${name} Nhật cũ & mới – Đấu giá hộ Yahoo | ${BRAND}`;

// Ngày cập nhật nội dung tĩnh (sitemap lastmod): lúc sửa file trang đích / lúc khởi động.
const STATIC_LASTMOD = (() => {
  try {
    return fs.statSync(new URL('./landing.js', import.meta.url)).mtime.toISOString().slice(0, 10);
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
})();

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

// Trang riêng tư / chỉ dùng khi đã đăng nhập: không cho máy tìm kiếm lập chỉ mục.
const PRIVATE_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/account', '/orders', '/cart', '/admin', '/verify-email'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** Địa chỉ gốc công khai: PUBLIC_URL (khuyên dùng) hoặc suy ra từ yêu cầu. */
export function baseUrl(req) {
  const env = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  if (/^https?:\/\/[\w.-]+(:\d+)?$/.test(env)) return env;
  const host = String(req.headers.host || 'localhost').replace(/[^\w.:-]/g, '');
  return `${req.protocol}://${host}`;
}

/** Thông tin meta cho một đường dẫn giao diện. */
export async function pageMeta(req) {
  const p = req.path;
  const base = baseUrl(req);
  const m = { title: DEFAULT_TITLE, description: DEFAULT_DESC, canonical: `${base}${p === '/' ? '/' : p}`, image: `${base}/og-image.jpg`, type: 'website', robots: 'index, follow' };
  if (PRIVATE_PATHS.some((x) => p === x || p.startsWith(`${x}/`))) {
    m.robots = 'noindex, nofollow';
    return m;
  }
  const lp = LANDING[p.slice(1)];
  if (lp) {
    m.title = lp.title;
    m.description = lp.description;
    m.type = 'article';
    m.extraLd = landingJsonLd(p.slice(1), base);
    return m;
  }
  if (p === '/shipping') {
    m.title = `Bảng giá ship hàng Nhật về Việt Nam | ${BRAND}`;
    m.description = 'Bảng giá cước vận chuyển hàng Nhật về Việt Nam theo cân nặng, phụ thu theo loại hàng (điện thoại, laptop, đồng hồ…), nhận hàng tại kho hoặc giao tận nơi.';
  } else if (p === '/process') {
    m.title = `Quy trình đấu giá Yahoo Nhật Bản từ A–Z | ${BRAND}`;
    m.description = 'Các bước đấu giá Yahoo! Auctions Nhật Bản qua Omise: nạp tiền cọc, đặt giá hộ, thanh toán khi thắng, theo dõi vận chuyển Nhật – Việt và nhận hàng.';
  } else if (p === '/terms') {
    m.title = `Điều khoản sử dụng & chính sách hoàn tiền | ${BRAND}`;
    m.description = 'Điều khoản dịch vụ đấu giá hộ Yahoo! Auctions Nhật Bản của Omise: tiền cọc, phí đặt hộ, thanh toán, vận chuyển và chính sách hoàn tiền.';
  } else if (p === '/fm') {
    m.title = `Mua hộ Yahoo!フリマ (PayPayフリマ) – đồ Nhật cũ giá cố định | ${BRAND}`;
    m.description = 'Mua hộ hàng Yahoo!フリマ (PayPayフリマ) Nhật Bản: đồ cũ giá cố định đã gồm ship trong Nhật, thanh toán VND, ship về Việt Nam qua Omise.';
  } else if (p === '/search') {
    const q = clip(Array.isArray(req.query.q) ? req.query.q[0] : req.query.q, 80);
    const cat = CATEGORIES.find(([id]) => String(id) === String(req.query.category || ''));
    const label = q || (cat ? cat[1] : 'Sản phẩm');
    m.title = cat && !q ? categoryTitle(clip(label, 26)) : `${clip(label, 36)} – Đấu giá hộ Yahoo Nhật | ${BRAND}`;
    m.description = clip(`Mua ${label.toLowerCase()} Nhật cũ và mới trên Yahoo Auction qua dịch vụ đấu giá hộ Omise: dịch tiếng Việt, giá quy đổi VND, ship hàng Nhật về Việt Nam.`, 160);
    // Trang tìm kiếm theo từ khóa tự do: không lập chỉ mục (tránh trang mỏng/trùng); trang danh mục thì có.
    if (q) m.robots = 'noindex, follow';
    m.canonical = cat && !q ? `${base}/search?category=${cat[0]}` : `${base}/search`;
    if (cat && !q) {
      m.type = 'website';
      m.crumbs = [['Trang chủ', `${base}/`], [cat[1], m.canonical]];
      m.collection = { name: `${cat[1]} – Yahoo! Auctions Nhật Bản`, url: m.canonical };
    }
  } else if (p.startsWith('/item/')) {
    const id = yahoo.parseAuctionId(req.params.id || p.slice(6));
    if (!id) {
      m.robots = 'noindex';
      return m;
    }
    m.canonical = `${base}/item/${id}`;
    m.type = 'product';
    let item;
    try {
      item = await withTimeout(getItemCached(id), 3000);
    } catch (err) {
      m.title = `Sản phẩm ${id} – Đấu giá Yahoo Nhật | ${BRAND}`;
      // Yahoo báo không có sản phẩm (đã xóa…): không lập chỉ mục trang trống. Chậm/lỗi mạng thì để Google thử lại sau.
      if (err instanceof yahoo.YahooError && [400, 404].includes(err.status)) m.robots = 'noindex, follow';
      return m;
    }
    // Tiêu đề tiếng Việt (bản dịch có bộ nhớ đệm; chậm thì dùng tiêu đề gốc) – khớp tiêu đề giao diện đặt sau khi tải.
    let viTitle = item.title;
    try {
      viTitle = (await withTimeout(translateMany([item.title]), 1500)).texts?.[0] || item.title;
    } catch {
      /* dùng tiêu đề gốc */
    }
    const open = item.status ? item.status === 'open' : true;
    const priceIn = Number(item.priceTaxIn) > Number(item.price) ? Number(item.priceTaxIn) : Number(item.price) || null;
    const fm = item.market === 'fm';
    m.title = `${clip(viTitle, 44)} – ${fm ? 'Mua hộ Yahoo!フリマ' : 'Đấu giá Nhật'} | ${BRAND}`;
    const price = priceIn ? `Giá ${fm ? 'bán' : open ? 'hiện tại' : 'cuối'} ${priceIn.toLocaleString('ja-JP')} ¥. ` : '';
    m.description = fm
      ? clip(`${price}${open ? 'Mua hộ' : 'Đã bán:'} "${viTitle}" trên Yahoo!フリマ Nhật Bản qua Omise – giá cố định, thanh toán VND, ship về Việt Nam.`, 160)
      : clip(`${price}${open ? 'Đặt giá hộ' : 'Phiên đã kết thúc:'} "${viTitle}" trên Yahoo! Auctions Nhật Bản qua Omise – mô tả tiếng Việt, thanh toán VND, ship về Việt Nam.`, 160);
    const img0 = item.images?.[0]?.url || item.images?.[0];
    if (typeof img0 === 'string') m.image = `${base}/img?url=${encodeURIComponent(img0)}`;
    // Phiên đã kết thúc: trang không còn giá trị tìm kiếm -> không lập chỉ mục (vẫn theo liên kết).
    if (!open || item.isAdult) m.robots = 'noindex, follow';
    const cat = (item.categoryPath || []).map((c) => CATEGORIES.find(([cid]) => String(cid) === String(c.id))).find(Boolean);
    m.crumbs = [['Trang chủ', `${base}/`], ...(cat ? [[cat[1], `${base}/search?category=${cat[0]}`]] : []), [clip(viTitle, 80), m.canonical]];
    const cond = String(item.condition || '');
    m.product = {
      name: viTitle,
      alternateName: viTitle !== item.title ? item.title : undefined,
      images: (item.images || []).slice(0, 5).map((u) => `${base}/img?url=${encodeURIComponent(u)}`),
      price: priceIn,
      open,
      endTime: item.endTime || null,
      brand: item.brand ? String(item.brand).split(' / ').pop() : null,
      condition: !cond ? null : /新品|未使用/.test(cond) ? 'https://schema.org/NewCondition' : 'https://schema.org/UsedCondition',
      category: cat ? cat[1] : undefined,
      sku: id,
    };
  }
  return m;
}

/** Chèn thẻ meta vào HTML của ứng dụng (thay phần giữa <!--seo--> … <!--/seo-->). */
export function renderHead(html, m, base) {
  const ld = [{
    '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, alternateName: 'Omise – Đấu giá Yahoo Nhật Bản', url: `${base}/`,
    inLanguage: 'vi-VN',
    potentialAction: { '@type': 'SearchAction', target: `${base}/search?q={search_term_string}`, 'query-input': 'required name=search_term_string' },
  }, {
    '@context': 'https://schema.org', '@type': 'Organization', name: SITE_NAME, alternateName: 'Đấu giá co2.vn', url: `${base}/`,
    logo: `${base}/icon-512.png`, description: DEFAULT_DESC,
  }];
  if (m.extraLd) ld.push(...m.extraLd);
  if (m.product) {
    const pr = m.product;
    ld.push({
      '@context': 'https://schema.org', '@type': 'Product', name: pr.name, ...(pr.alternateName ? { alternateName: pr.alternateName } : {}),
      ...(pr.images?.length ? { image: pr.images } : {}), url: m.canonical, sku: pr.sku, description: m.description,
      ...(pr.brand ? { brand: { '@type': 'Brand', name: pr.brand } } : {}),
      ...(pr.category ? { category: pr.category } : {}),
      ...(pr.price ? { offers: {
        '@type': 'Offer', priceCurrency: 'JPY', price: pr.price, url: m.canonical,
        availability: pr.open ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
        ...(pr.condition ? { itemCondition: pr.condition } : {}),
        ...(pr.endTime ? { priceValidUntil: String(pr.endTime).slice(0, 10) } : {}),
      } } : {}),
    });
  }
  if (m.crumbs) {
    ld.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: m.crumbs.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) });
  }
  if (m.collection) {
    ld.push({ '@context': 'https://schema.org', '@type': 'CollectionPage', name: m.collection.name, url: m.collection.url, inLanguage: 'vi-VN', isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${base}/` } });
  }
  // Mã xác minh Google Search Console / Bing (thẻ meta), đặt trong .env.
  const verify = [['google-site-verification', process.env.GOOGLE_SITE_VERIFICATION], ['msvalidate.01', process.env.BING_SITE_VERIFICATION]]
    .filter(([, v]) => /^[\w-]{10,100}$/.test(String(v || '').trim()))
    .map(([n, v]) => `<meta name="${n}" content="${esc(String(v).trim())}">`);
  const json = JSON.stringify(ld).replace(/</g, '\\u003c');
  const tags = [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}">`,
    `<meta name="robots" content="${esc(m.robots)}${m.robots.startsWith('index') ? ', max-image-preview:large, max-snippet:-1' : ''}">`,
    ...verify,
    `<link rel="canonical" href="${esc(m.canonical)}">`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
    `<meta property="og:locale" content="vi_VN">`,
    `<meta property="og:type" content="${esc(m.type)}">`,
    `<meta property="og:title" content="${esc(m.title)}">`,
    `<meta property="og:description" content="${esc(m.description)}">`,
    `<meta property="og:url" content="${esc(m.canonical)}">`,
    `<meta property="og:image" content="${esc(m.image)}">`,
    ...(m.image.endsWith('/og-image.jpg') ? ['<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">'] : []),
    `<meta property="og:image:alt" content="${esc(m.title)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(m.title)}">`,
    `<meta name="twitter:description" content="${esc(m.description)}">`,
    `<meta name="twitter:image" content="${esc(m.image)}">`,
    `<script type="application/ld+json">${json}</script>`,
  ].join('\n  ');
  return html.replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, `<!--seo-->\n  ${tags}\n  <!--/seo-->`);
}

const SERVICES = [
  ['/dau-gia-ho-yahoo', '🔨', 'Đấu giá hộ Yahoo', 'Đặt giá tối đa, chúng tôi đấu giá thay bạn trên Yahoo! Auctions Nhật Bản.'],
  ['/xach-tay-hang-nhat', '✈️', 'Xách tay hàng Nhật', 'Mua hộ hàng Nhật (cả "Mua ngay"), gom kho Nhật và ship về Việt Nam.'],
  ['/mua-do-nhat-cu', '♻️', 'Mua đồ Nhật cũ', 'Săn đồ second-hand Nhật chất lượng tốt, giá rẻ từ người bán Nhật.'],
  ['/process', '📋', 'Quy trình đấu giá', 'Từng bước từ nạp tiền, đặt giá tới nhận hàng tại kho.'],
];

/** HTML trang chủ giống hệt public/app.js renderHome() (phần không phụ thuộc người dùng). */
export function homeHtml() {
  return `<div class="home"><section class="home-hero"><h1>Đấu giá hộ Yahoo Nhật Bản – mua đồ Nhật cũ, xách tay hàng Nhật</h1>`
    + '<p>Tìm hàng trên Yahoo! Auctions bằng tiếng Việt, đặt giá hộ, thanh toán VND và ship về Việt Nam.</p></section>'
    + `<section><div class="section-head"><h2>Danh mục</h2></div><div class="cat-grid">${CATEGORIES.map(([id, n]) => `<a href="/search?category=${id}" data-link><span class="cat-icon" aria-hidden="true">${CAT_ICONS[id] || ''}</span><span>${esc(n)}</span></a>`).join('')}</div></section>`
    + `<section class="section home-services"><div class="section-head"><h2>Dịch vụ của Omise</h2></div><div class="svc-grid">${SERVICES.map(([href, ico, t, d]) => `<a class="svc-card" href="${href}" data-link><span class="svc-ico" aria-hidden="true">${ico}</span><b>${esc(t)}</b><span>${esc(d)}</span></a>`).join('')}</div></section></div>`;
}

export function robotsTxt(req) {
  const base = baseUrl(req);
  return [
    'User-agent: *',
    'Allow: /',
    ...['/api/', '/admin', '/account', '/orders', '/cart', '/login', '/register', '/forgot-password', '/reset-password', '/verify-email'].map((p) => `Disallow: ${p}`),
    // Trang tìm kiếm theo từ khóa tự do (vô hạn biến thể) – chỉ trang danh mục được thu thập.
    'Disallow: /search?q=',
    'Disallow: /*&q=',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}

export function sitemapXml(req) {
  const base = baseUrl(req);
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    ['/', 'daily', '1.0'],
    ['/dau-gia-ho-yahoo', 'weekly', '0.9'],
    ['/xach-tay-hang-nhat', 'weekly', '0.9'],
    ['/mua-do-nhat-cu', 'weekly', '0.9'],
    ['/process', 'monthly', '0.8'],
    ['/shipping', 'monthly', '0.7'],
    ['/terms', 'yearly', '0.3'],
    ...CATEGORIES.map(([id]) => [`/search?category=${id}`, 'hourly', '0.8']),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map(([u, f, pr]) => `  <url><loc>${esc(base + u)}</loc><lastmod>${['hourly', 'daily'].includes(f) ? today : STATIC_LASTMOD}</lastmod><changefreq>${f}</changefreq><priority>${pr}</priority></url>`)
    .join('\n')}\n</urlset>\n`;
}

// ---- Header bảo mật -------------------------------------------------------------------------
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // style-src cần 'unsafe-inline' vì giao diện đặt style trực tiếp trên phần tử (không cho phép script).
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  // Ảnh trong mô tả sản phẩm Yahoo nằm trên nhiều máy chủ khác nhau.
  "img-src 'self' data: blob: https: http:",
  "connect-src 'self' https://translate.googleapis.com",
  "frame-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer'); // ảnh Yahoo chặn hotlink theo Referer
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}
