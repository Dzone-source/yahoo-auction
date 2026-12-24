// Đọc và phân tích dữ liệu từ Yahoo! Auctions (auctions.yahoo.co.jp).
// Trang Yahoo hiện dùng Next.js: toàn bộ dữ liệu nằm trong thẻ
// <script id="__NEXT_DATA__">, nên ta đọc JSON đó thay vì bóc tách HTML.
import sanitizeHtml from 'sanitize-html';
import { parseFleamaId, isFleamaId, getFleamaItem, searchFleama } from './fleama.js';

export const YAHOO_BASE = 'https://auctions.yahoo.co.jp';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const PAGE_SIZE = 50;

export class YahooError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

// Mã sắp xếp của Yahoo (tham số "select").
export const SORTS = {
  recommended: null, // おすすめ順 (mặc định)
  price_asc: 1,
  price_desc: 2,
  bids_desc: 3,
  ending: 5,
  buynow_asc: 7,
  newest: 22,
};

// Tình trạng sản phẩm: dịch sẵn để không phải gọi dịch vụ dịch.
const CONDITION_CODES = {
  NEW: 'Mới',
  UNUSED: 'Chưa sử dụng',
  USED10: 'Gần như mới',
  USED20: 'Không có vết xước/bẩn rõ',
  USED40: 'Có ít vết xước/bẩn',
  USED60: 'Có vết xước/bẩn',
  USED80: 'Tình trạng kém',
  USED: 'Đã qua sử dụng',
};
const CONDITION_NAMES = {
  新品: 'Mới',
  未使用: 'Chưa sử dụng',
  未使用に近い: 'Gần như mới',
  目立った傷や汚れなし: 'Không có vết xước/bẩn rõ',
  やや傷や汚れあり: 'Có ít vết xước/bẩn',
  傷や汚れあり: 'Có vết xước/bẩn',
  全体的に状態が悪い: 'Tình trạng kém',
  中古: 'Đã qua sử dụng',
};

export function conditionVi(codeOrName) {
  if (!codeOrName) return null;
  return CONDITION_CODES[String(codeOrName).toUpperCase()] ?? CONDITION_NAMES[codeOrName] ?? null;
}

// Chấp nhận mã đấu giá ("x1254170976", "1253859155") hoặc URL Yahoo bất kỳ chứa mã.
export function parseAuctionId(input) {
  if (!input) return null;
  const fm = parseFleamaId(input); // nhánh Yahoo!フリマ: mã nội bộ "fm-z…"
  if (fm) return fm;
  const s = String(input).trim();
  const m = s.match(/(?:auction\/|aID=)([a-z]?\d{8,12})\b/i) || s.match(/^([a-z]?\d{8,12})$/i);
  return m ? m[1].toLowerCase() : null;
}

export function buildSearchUrl({ q, page = 1, sort, condition, type, min, max, category } = {}) {
  const params = new URLSearchParams();
  const hasQuery = q && q.trim();
  let url;
  if (!hasQuery && category) {
    url = new URL(`/category/list/${encodeURIComponent(category)}/`, YAHOO_BASE);
  } else {
    url = new URL('/search/search', YAHOO_BASE);
    params.set('p', (q || '').trim());
    if (category) params.set('auccat', String(category));
  }
  const p = Math.max(1, Math.min(100, parseInt(page, 10) || 1));
  params.set('b', String((p - 1) * PAGE_SIZE + 1));
  params.set('n', String(PAGE_SIZE));
  const select = SORTS[sort];
  if (select) params.set('select', String(select));
  if (condition === 'new') params.set('istatus', '1');
  if (condition === 'used') params.set('istatus', '2');
  if (type === 'buynow') params.set('fixed', '1');
  if (type === 'auction') params.set('fixed', '2');
  const minN = parseInt(min, 10);
  const maxN = parseInt(max, 10);
  if (minN > 0) params.set('aucminprice', String(minN));
  if (maxN > 0) params.set('aucmaxprice', String(maxN));
  url.search = params.toString();
  return url.toString();
}

// Yahoo từ chối / quá tải (HTTP 5xx, 429, 403): tạm dừng gửi yêu cầu một lúc (60 giây, tăng dần tới 10 phút),
// để không dồn thêm tải khi Yahoo đang giới hạn IP của máy chủ. Thành công một lần là hết tạm dừng.
const backoff = { until: 0, ms: 0, status: null };
export const yahooBackoff = () => ({ until: backoff.until, status: backoff.status, active: backoff.until > Date.now() });
export const resetYahooBackoff = () => { backoff.until = 0; backoff.ms = 0; backoff.status = null; };
function noteBlocked(status) {
  backoff.ms = Math.min(10 * 60 * 1000, backoff.ms ? backoff.ms * 2 : 60 * 1000);
  backoff.until = Date.now() + backoff.ms;
  backoff.status = status;
  console.warn(`yahoo: HTTP ${status} – tạm dừng gửi yêu cầu ${Math.round(backoff.ms / 1000)} giây`);
}
const blockedError = () => new YahooError(
  `Yahoo đang tạm từ chối truy cập từ máy chủ (HTTP ${backoff.status}). Vui lòng thử lại sau ${Math.max(1, Math.ceil((backoff.until - Date.now()) / 60000))} phút.`,
  503,
);

export async function fetchHtml(url, { timeoutMs = 15000, allow404 = false } = {}) {
  if (backoff.until > Date.now()) throw blockedError();
  let res;
  try {
    res = await fetch(url, {
      headers: {
        'user-agent': USER_AGENT,
        'accept-language': 'ja,en;q=0.8',
        accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new YahooError(`Không kết nối được tới Yahoo: ${err.cause?.code || err.message}`, 504);
  }
  const html = await res.text();
  if (res.status === 404 && !allow404) throw new YahooError('Không tìm thấy trang trên Yahoo (404).', 404);
  if (res.status === 404) return html;
  if (res.status >= 500 || res.status === 429 || res.status === 403) {
    noteBlocked(res.status);
    throw blockedError();
  }
  if (!res.ok) throw new YahooError(`Yahoo trả về lỗi HTTP ${res.status}.`, 502);
  if (backoff.ms) resetYahooBackoff();
  return html;
}

export function extractNextData(html) {
  const m = html.match(/<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) {
    throw new YahooError(
      'Không đọc được dữ liệu từ trang Yahoo (cấu trúc trang có thể đã thay đổi hoặc bị chặn).',
      502,
    );
  }
  try {
    return JSON.parse(m[1]);
  } catch {
    throw new YahooError('Dữ liệu __NEXT_DATA__ của Yahoo không hợp lệ.', 502);
  }
}

// Tìm sâu trong JSON một object thỏa điều kiện (dự phòng khi Yahoo đổi đường dẫn).
function deepFind(root, predicate, maxDepth = 12) {
  const stack = [[root, 0]];
  const seen = new Set();
  while (stack.length) {
    const [node, depth] = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node) || depth > maxDepth) continue;
    seen.add(node);
    if (!Array.isArray(node) && predicate(node)) return node;
    for (const v of Object.values(node)) {
      if (v && typeof v === 'object') stack.push([v, depth + 1]);
    }
  }
  return null;
}

const isListing = (o) =>
  Array.isArray(o.items) &&
  'totalResultsAvailable' in o &&
  (o.items.length === 0 || (o.items[0]?.auctionId && 'title' in o.items[0]));

const isItemDetail = (o) => typeof o.auctionId === 'string' && 'title' in o && Array.isArray(o.img);

// Ảnh thu nhỏ qua auc-pctr.c.yimg.jp/i/<host>/<đường dẫn>?w=300 -> ảnh gốc https://<host>/<đường dẫn>.
export function fullImageUrl(u) {
  const m = /^https:\/\/auc-pctr\.c\.yimg\.jp\/i\/(auctions\.c\.yimg\.jp\/[^?#]+)/.exec(u || '');
  return m ? `https://${m[1]}` : u || null;
}

// Hàng Yahoo!フリマ lẫn trong kết quả "Mua ngay" của Yahoo! Auctions (isFleamarketItem): dùng làm nguồn dự phòng
// khi Yahoo!フリマ không trả kết quả tìm kiếm cho máy chủ. Mã hàng trùng mã trên Yahoo!フリマ -> "fm-" + auctionId.
export function parseFleaFromAuctionsHtml(html) {
  const data = extractNextData(html);
  const state = data?.props?.pageProps?.initialState ?? data?.props?.initialState;
  const listing = state?.search?.items?.listing ?? deepFind(data, isListing);
  if (!listing) throw new YahooError('Không tìm thấy danh sách sản phẩm trong trang Yahoo.', 502);
  const items = (listing.items || [])
    .filter((it) => it && it.isFleamarketItem && /^[a-z]\d+$/i.test(it.auctionId || '') && numOrNull(it.buyNowPrice ?? it.price) > 0)
    .map((it) => {
      const price = numOrNull(it.buyNowPrice) || numOrNull(it.price);
      return {
        id: 'fm-' + it.auctionId,
        market: 'fm',
        title: it.title ?? '',
        image: it.imageUrl || null,
        price,
        buyNowPrice: price,
        bids: 0,
        isFixedPrice: true,
        endTime: null,
        condition: it.itemCondition || null,
        conditionVi: conditionVi(it.itemCondition),
        freeShipping: false,
        shipFeeJpy: 0,
        shipFeeType: 'FREE',
        isStore: false,
        sellerRating: null,
        watchCount: it.watchCount ?? 0,
        likeCount: it.watchCount ?? 0,
        isNew: false,
        url: `https://paypayfleamarket.yahoo.co.jp/item/${it.auctionId}`,
        // Dữ liệu thêm để dựng trang chi tiết rút gọn khi không đọc được trang Yahoo!フリマ (không gửi cho khách).
        snap: {
          fullImage: fullImageUrl(it.imageUrl),
          sellerId: it.seller?.userId || null,
          sellerRating: it.seller?.goodRating ?? null,
          prefCode: it.prefectureCode || null,
          categoryPath: (it.categoryPath || []).filter((c) => c && c.id).map((c) => ({ id: String(c.id), name: c.name })),
          startTime: it.startTime || null,
        },
      };
    });
  return { total: numOrNull(listing.totalResultsAvailable) ?? items.length, pageSize: PAGE_SIZE, items, categories: [], currentCategory: null };
}

// Phiên đấu giá Yahoo kéo dài tối đa vài tuần; hàng "kết thúc" xa hơn 30 ngày là hàng ショッピング, không đấu giá được.
const MAX_AUCTION_DAYS = 30;
function isRealAuctionWindow(it) {
  const end = Date.parse(it.endTime || '');
  if (!Number.isFinite(end)) return false;
  const start = Date.parse(it.startTime || '');
  const from = Number.isFinite(start) ? start : Date.now();
  return end - from <= MAX_AUCTION_DAYS * 86400e3;
}

export function parseSearchHtml(html) {
  const data = extractNextData(html);
  const state = data?.props?.pageProps?.initialState ?? data?.props?.initialState;
  const listing = state?.search?.items?.listing ?? deepFind(data, isListing);
  if (!listing) throw new YahooError('Không tìm thấy danh sách sản phẩm trong trang Yahoo.', 502);

  const items = (listing.items || [])
    // Bỏ hàng Yahoo!フリマ (PayPayフリマ) lẫn trong kết quả. Hàng gắn cờ Yahoo!ショッピング thì chỉ bỏ loại
    // không phải phiên đấu giá (thời gian "kết thúc" rất xa, không có trang /jp/auction/); phiên đấu giá thật
    // của shop (cũng gắn cờ này, kết thúc sau vài ngày) vẫn giữ.
    .filter((it) => it && it.auctionId && !it.isFleamarketItem && !(it.isShoppingItem && !isRealAuctionWindow(it)))
    .map((it) => ({
      id: it.auctionId,
      title: it.title ?? '',
      image: it.imageUrl || null,
      price: numOrNull(it.price),
      buyNowPrice: numOrNull(it.buyNowPrice) || null,
      bids: it.bidCount ?? 0,
      isFixedPrice: !!it.isFixedPrice,
      endTime: it.endTime || null,
      condition: it.itemCondition || null,
      conditionVi: conditionVi(it.itemCondition),
      freeShipping: !!it.isFreeShipping,
      // Phí ship theo danh sách tìm kiếm (SINGLE: đồng giá; PREFECTURE: tính cho Tokyo, chỉ để ước tính).
      shipFeeJpy: it.isFreeShipping ? 0 : Number.isFinite(it.currentPriceShippingFee) ? it.currentPriceShippingFee : null,
      shipFeeType: it.isFreeShipping ? 'FREE' : it.currentPriceShippingFeeType || it.shippingFeeSetTiming || null,
      isStore: !!it.seller?.isStore,
      sellerRating: it.seller?.goodRating ?? null,
      watchCount: it.watchCount ?? 0,
      isNew: !!it.isNewArrival,
      url: `${YAHOO_BASE}/jp/auction/${it.auctionId}`,
    }));

  const catModule = listing.modules?.category;
  const categories = (catModule?.children || []).map((c) => ({
    id: c.id,
    name: c.name,
    count: c.count ?? null,
  }));
  const currentCategory = catModule?.current
    ? { id: catModule.current.id, name: catModule.current.name }
    : null;

  return {
    total: numOrNull(listing.totalResultsAvailable) ?? items.length,
    pageSize: PAGE_SIZE,
    items,
    categories,
    currentCategory,
  };
}

export function parseItemHtml(html) {
  const data = extractNextData(html);
  const state = data?.props?.pageProps?.initialState ?? data?.props?.initialState;
  const it = state?.item?.detail?.item ?? deepFind(data, isItemDetail);
  if (!it || !it.auctionId) throw new YahooError('Không tìm thấy sản phẩm (có thể đã bị xóa).', 404);

  const rawDesc = it.descriptionHtml || (Array.isArray(it.description) ? it.description.join('\n') : '');
  const descriptionHtml = sanitizeDescription(rawDesc);
  const descriptionImages = extractImages(descriptionHtml);

  const images = (it.img || [])
    .filter((x) => x && x.image)
    .map((x) => ({ url: x.image, thumb: x.thumbnail || x.image, width: x.width, height: x.height }));

  const seller = it.seller || {};
  return {
    id: it.auctionId,
    url: it.auctionItemUrl || `${YAHOO_BASE}/jp/auction/${it.auctionId}`,
    title: it.title ?? '',
    productName: it.productName || null,
    status: it.status || null, // open | closed | cancelled ...
    images,
    descriptionHtml,
    descriptionText: htmlToText(descriptionHtml),
    descriptionImages,
    price: numOrNull(it.price),
    priceTaxIn: numOrNull(it.taxinPrice),
    taxRate: numOrNull(it.taxRate),
    // Thuế thực áp dụng (%): chỉ hàng của shop (giá gồm thuế > giá đặt); người bán cá nhân = 0.
    taxPercent: numOrNull(it.taxinPrice) > numOrNull(it.price) && numOrNull(it.price) > 0
      ? (numOrNull(it.taxRate) || Math.round((numOrNull(it.taxinPrice) / numOrNull(it.price) - 1) * 100))
      : 0,
    initPrice: numOrNull(it.initPrice),
    buyNowPrice: numOrNull(it.bidorbuy) || null,
    buyNowPriceTaxIn: numOrNull(it.taxinBidorbuy) || null,
    bids: it.bids ?? 0,
    bidders: it.biddersNum ?? 0,
    quantity: it.quantity ?? 1,
    watchCount: it.watchListNum ?? 0,
    startTime: it.startTime || null,
    endTime: it.endTime || null,
    isAutomaticExtension: !!it.isAutomaticExtension,
    isEarlyClosing: !!it.isEarlyClosing,
    isFleaMarket: !!it.isFleaMarket,
    condition: it.conditionName || null,
    conditionVi: conditionVi(it.conditionName),
    chargeForShipping: it.chargeForShipping || null, // seller | winner
    shippingInput: it.shippingInput || null, // NOW | LATER | ARRIVAL
    shipSchedule: it.shipScheduleName || null,
    shippingMethods: (it.shipping?.methods || []).map((m) => m.name).filter(Boolean),
    isWorldwideDelivery: !!it.isWorldwideDelivery,
    categoryPath: (it.category?.path || [])
      .filter((c) => String(c.id) !== '0')
      .map((c) => ({ id: String(c.id), name: c.name })),
    brand: it.brand?.path?.map((b) => b.name).filter(Boolean).join(' / ') || null,
    isAdult: !!it.category?.isAdult,
    seller: {
      id: seller.aucUserId || null,
      name: seller.displayName || null,
      isStore: !!seller.isStore,
      goodRating: seller.rating?.goodRating ?? null,
      ratingCount: seller.rating?.summary ?? null,
      location: seller.location?.prefecture || null,
      url: seller.listUrl || null,
    },
  };
}

// Làm sạch HTML mô tả: bỏ script/style/thuộc tính nguy hiểm, giữ định dạng cơ bản và ảnh.
export function sanitizeDescription(html) {
  if (!html) return '';
  return sanitizeHtml(html, {
    allowedTags: [
      'p', 'br', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'font', 'center', 'small', 'big',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'pre',
      'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'img', 'a', 'sup', 'sub',
    ],
    allowedAttributes: {
      font: ['color', 'size'],
      img: ['src', 'alt', 'width', 'height'],
      a: ['href'],
      td: ['colspan', 'rowspan', 'align', 'valign'],
      th: ['colspan', 'rowspan', 'align', 'valign'],
      table: ['border', 'cellpadding', 'cellspacing', 'width', 'align'],
      '*': ['align'],
    },
    allowedSchemes: ['https', 'http'],
    allowedSchemesByTag: { img: ['https', 'http'] },
    transformTags: {
      // Không đưa khách sang Yahoo: link tới phiên đấu giá Yahoo -> trang sản phẩm trên website này;
      // link Yahoo khác -> chữ thường. Link ngoài Yahoo giữ nguyên (mở tab mới).
      a: (tagName, attribs) => {
        const href = attribs.href || '';
        let host = '';
        try {
          host = new URL(href).hostname;
        } catch {
          /* href không hợp lệ */
        }
        if (/(^|\.)yahoo\.co\.jp$|(^|\.)yahoo\.com$|(^|\.)paypay/i.test(host)) {
          const id = /\/auction\//i.test(href) || /aID=/i.test(href) ? parseAuctionId(href) : null;
          return id ? { tagName: 'a', attribs: { href: `/item/${id}` } } : { tagName: 'span', attribs: {} };
        }
        return { tagName, attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' } };
      },
      img: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, loading: 'lazy', referrerpolicy: 'no-referrer' },
      }),
    },
    allowedSchemesAppliedToAttributes: ['href', 'src'],
  });
}

function extractImages(html) {
  const out = [];
  const re = /<img[^>]+src="([^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    const src = decodeEntities(m[1]);
    if (/^https?:\/\//i.test(src) && !out.includes(src)) out.push(src);
  }
  return out;
}

// Chuyển HTML sang văn bản thuần, giữ xuống dòng theo cấu trúc khối.
export function htmlToText(html) {
  if (!html) return '';
  let s = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|blockquote|pre|dt|dd|center)>/gi, '\n')
    .replace(/<(p|div|li|tr|h[1-6]|table|hr|center)[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, '');
  s = decodeEntities(s)
    .replace(/ /g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t　]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s;
}

export function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => safeCodePoint(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => safeCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function safeCodePoint(n) {
  try {
    return String.fromCodePoint(n);
  } catch {
    return '';
  }
}

function numOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ---- Phí ship nội địa Nhật -------------------------------------------------------------

export const PREFECTURES = {
  '01': '北海道', '02': '青森県', '03': '岩手県', '04': '宮城県', '05': '秋田県', '06': '山形県', '07': '福島県', '08': '茨城県',
  '09': '栃木県', '10': '群馬県', '11': '埼玉県', '12': '千葉県', '13': '東京都', '14': '神奈川県', '15': '新潟県', '16': '富山県',
  '17': '石川県', '18': '福井県', '19': '山梨県', '20': '長野県', '21': '岐阜県', '22': '静岡県', '23': '愛知県', '24': '三重県',
  '25': '滋賀県', '26': '京都府', '27': '大阪府', '28': '兵庫県', '29': '奈良県', '30': '和歌山県', '31': '鳥取県', '32': '島根県',
  '33': '岡山県', '34': '広島県', '35': '山口県', '36': '徳島県', '37': '香川県', '38': '愛媛県', '39': '高知県', '40': '福岡県',
  '41': '佐賀県', '42': '長崎県', '43': '熊本県', '44': '大分県', '45': '宮崎県', '46': '鹿児島県', '47': '沖縄県',
};

/**
 * Phí ship từ người bán tới tỉnh prefCode (mặc định 27 = Osaka), dùng đúng API mà trang sản phẩm Yahoo gọi.
 * status: free (người bán trả) | fixed (có giá) | later (người bán báo sau) | arrival (trả khi nhận) | unknown
 * feeJpy: phí rẻ nhất trong các cách gửi (null nếu chưa biết).
 */
// Nhận trực tiếp (không phải gửi hàng): 手渡し, 直接取引/直接引き取り, 店頭受取, 来店, 現地引き取り, 引き取りのみ.
const PICKUP_RE = /手渡し|直接(取引|引き?取り|受け?渡し)|店頭|来店|現地引き?取り|引き?取りのみ/;

export async function getShipping(item, prefCode = '27') {
  const base = { prefCode, prefecture: PREFECTURES[prefCode] || null, methods: [], feeJpy: null, methodName: null, size: null };
  if (item.chargeForShipping === 'seller') return { ...base, status: 'free', feeJpy: 0 };
  if (item.shippingInput === 'ARRIVAL') return { ...base, status: 'arrival' };
  let data;
  try {
    const url = `${YAHOO_BASE}/web/api/itempage/v1/shipments/auction/items/${encodeURIComponent(item.id)}?aid=${encodeURIComponent(item.id)}&prefCode=${prefCode}`;
    const res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json', referer: `${YAHOO_BASE}/jp/auction/${item.id}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { ...base, status: item.shippingInput === 'LATER' ? 'later' : 'unknown' };
    data = await res.json();
  } catch {
    return { ...base, status: item.shippingInput === 'LATER' ? 'later' : 'unknown' };
  }
  const methods = (data.methods || []).map((m) => ({
    name: m.name,
    priceJpy: Number.isFinite(m.shippingPrice) ? m.shippingPrice : null,
    official: !!m.isOfficialDelivery,
  }));
  // Chỉ tính các cách GỬI HÀNG (bỏ nhận trực tiếp / tới lấy tại cửa hàng – kho Nhật không tới lấy được).
  // Người mua chịu ship (winner): giá 0 ¥ không có nghĩa là miễn phí (phí theo cỡ chưa nhập, hoặc nhận trực tiếp)
  // -> bỏ qua; chỉ coi là miễn phí khi Yahoo ghi người bán chịu ship (chargeForShipping = seller, đã xử lý ở trên).
  const shippable = methods.filter((m) => !PICKUP_RE.test(m.name || ''));
  const priced = shippable.filter((m) => m.priceJpy !== null && (m.priceJpy > 0 || item.chargeForShipping !== 'winner'));
  const cheapest = priced.sort((a, b) => a.priceJpy - b.priceJpy)[0];
  const result = {
    ...base,
    prefecture: data.prefecture || base.prefecture,
    methods,
    size: data.aucSize || null,
  };
  if (cheapest) return { ...result, status: cheapest.priceJpy === 0 ? 'free' : 'fixed', feeJpy: cheapest.priceJpy, methodName: cheapest.name };
  return { ...result, status: item.shippingInput === 'LATER' ? 'later' : 'unknown', methodName: methods[0]?.name || null };
}

export async function search(params) {
  if (params?.market === 'fm') return searchFleama(params);
  const url = buildSearchUrl(params);
  const html = await fetchHtml(url);
  return { ...parseSearchHtml(html), sourceUrl: url };
}

export async function getItem(id) {
  if (isFleamaId(id)) return getFleamaItem(id);
  const auctionId = parseAuctionId(id);
  if (!auctionId) throw new YahooError('Mã sản phẩm không hợp lệ.', 400);
  const html = await fetchHtml(`${YAHOO_BASE}/jp/auction/${auctionId}`);
  return parseItemHtml(html);
}
