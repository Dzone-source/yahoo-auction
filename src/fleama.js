// Nhánh 2: Yahoo!フリマ (PayPayフリマ, paypayfleamarket.yahoo.co.jp) – chợ đồ cũ giá cố định.
// Trang cũng dùng Next.js: dữ liệu nằm trong <script id="__NEXT_DATA__"> (initialState của Redux).
// Sản phẩm được trả về đúng dạng của yahoo.js (parseSearchHtml / parseItemHtml) để dùng chung trang sản phẩm,
// giỏ hàng và đơn hàng. Mã trong hệ thống có tiền tố "fm-" (vd fm-z749112072) để phân biệt với phiên đấu giá.
import { YahooError, extractNextData, fetchHtml, conditionVi, buildSearchUrl, parseFleaFromAuctionsHtml, PREFECTURES } from './yahoo.js';
import { query } from './db.js';

export const FLEAMA_BASE = 'https://paypayfleamarket.yahoo.co.jp';
export const FM_PREFIX = 'fm-';
const PAGE_SIZE = 100;

export const isFleamaId = (id) => typeof id === 'string' && id.startsWith(FM_PREFIX);
export const fleamaUrl = (id) => `${FLEAMA_BASE}/item/${String(id).replace(FM_PREFIX, '')}`;

// Sắp xếp: [sort, order] theo tham số của trang tìm kiếm Yahoo!フリマ.
export const FM_SORTS = {
  recommended: null,
  price_asc: ['price', 'asc'],
  price_desc: ['price', 'desc'],
  newest: ['openTime', 'desc'],
  likes: ['likeCounts', 'desc'],
};

// Danh mục cấp 1 của Yahoo!フリマ (khác mã danh mục của Yahoo! Auctions).
export const FM_CATEGORIES = [
  [13457, 'Thời trang'], [2511, 'Game, đồ chơi'], [2502, 'Điện thoại, máy tính'], [2504, 'TV, âm thanh, máy ảnh'],
  [2505, 'Điện gia dụng'], [2510, 'Nhạc cụ, sưu tầm'], [2501, 'Mỹ phẩm, làm đẹp'], [10002, 'Sách, truyện tranh'],
  [2516, 'CD, đĩa nhạc, vé'], [2517, 'DVD, phim'], [2512, 'Thể thao'], [2513, 'Dã ngoại, câu cá'],
  [2497, 'Mẹ và bé'], [2506, 'Nội thất'], [2508, 'Bếp, đồ dùng, văn phòng phẩm'], [2503, 'DIY, dụng cụ'],
  [2514, 'Ô tô, xe máy, xe đạp'], [2509, 'Thú cưng'], [2500, 'Sức khỏe'], [2507, 'Hoa, làm vườn'], [2498, 'Thực phẩm'],
];

const PREF_EN = {
  HOKKAIDO: '北海道', AOMORI: '青森県', IWATE: '岩手県', MIYAGI: '宮城県', AKITA: '秋田県', YAMAGATA: '山形県', FUKUSHIMA: '福島県',
  IBARAKI: '茨城県', TOCHIGI: '栃木県', GUNMA: '群馬県', SAITAMA: '埼玉県', CHIBA: '千葉県', TOKYO: '東京都', KANAGAWA: '神奈川県',
  NIIGATA: '新潟県', TOYAMA: '富山県', ISHIKAWA: '石川県', FUKUI: '福井県', YAMANASHI: '山梨県', NAGANO: '長野県', GIFU: '岐阜県',
  SHIZUOKA: '静岡県', AICHI: '愛知県', MIE: '三重県', SHIGA: '滋賀県', KYOTO: '京都府', OSAKA: '大阪府', HYOGO: '兵庫県', NARA: '奈良県',
  WAKAYAMA: '和歌山県', TOTTORI: '鳥取県', SHIMANE: '島根県', OKAYAMA: '岡山県', HIROSHIMA: '広島県', YAMAGUCHI: '山口県',
  TOKUSHIMA: '徳島県', KAGAWA: '香川県', EHIME: '愛媛県', KOCHI: '高知県', FUKUOKA: '福岡県', SAGA: '佐賀県', NAGASAKI: '長崎県',
  KUMAMOTO: '熊本県', OITA: '大分県', MIYAZAKI: '宮崎県', KAGOSHIMA: '鹿児島県', OKINAWA: '沖縄県',
};

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Chấp nhận link Yahoo!フリマ hoặc mã đã có tiền tố "fm-"; trả về mã nội bộ "fm-z…" hoặc null. */
export function parseFleamaId(input) {
  if (!input) return null;
  const s = String(input).trim();
  const m = s.match(/paypayfleamarket(?:-sec)?\.yahoo\.co\.jp\/item\/([a-z]\d{6,12})\b/i) || s.match(/^fm-([a-z]\d{6,12})$/i);
  return m ? FM_PREFIX + m[1].toLowerCase() : null;
}

export function buildFleamaSearchUrl({ q, page = 1, sort, condition, min, max, category } = {}) {
  // Bỏ dấu "/", "." đứng riêng: chúng làm đổi đường dẫn /search/… (vd "." -> /search/ = 404).
  const query = (q || '').replace(/[/\\]/g, ' ').replace(/^[.\s]+$/, '').trim();
  const url = new URL(query ? `/search/${encodeURIComponent(query)}` : `/category/${encodeURIComponent(category || '')}`, FLEAMA_BASE);
  const params = new URLSearchParams();
  const p = Math.max(1, Math.min(50, parseInt(page, 10) || 1));
  if (p > 1) params.set('page', String(p));
  const so = FM_SORTS[sort];
  if (so) { params.set('sort', so[0]); params.set('order', so[1]); }
  params.set('open', '1'); // chỉ hàng đang bán
  if (condition === 'new') params.set('conditions', 'NEW');
  if (condition === 'used') params.set('conditions', 'USED10,USED20,USED40,USED60,USED80');
  const minN = parseInt(min, 10);
  const maxN = parseInt(max, 10);
  if (minN > 0) params.set('minPrice', String(minN));
  if (maxN > 0) params.set('maxPrice', String(maxN));
  if (query && category) params.set('categoryIds', String(category));
  url.search = params.toString();
  return url.toString();
}

const stateOf = (html) => {
  const data = extractNextData(html);
  return data?.props?.initialState ?? data?.props?.pageProps?.initialState ?? null;
};

export function parseFleamaSearchHtml(html) {
  const search = stateOf(html)?.searchState?.search;
  // Không có kết quả thật: Yahoo!フリマ trả HTTP 404 nhưng trang có isZeroMatch = true -> danh sách trống.
  if (search?.isZeroMatch) return { total: 0, pageSize: PAGE_SIZE, items: [], categories: [], currentCategory: null };
  const result = search?.result;
  // Trang không có dữ liệu kết quả (Yahoo!フリマ không trả kết quả cho máy chủ) -> báo lỗi, không giả là "không có sản phẩm".
  if (search && !result) throw new YahooError('Yahoo!フリマ không trả kết quả tìm kiếm cho máy chủ lúc này (HTTP 404). Vui lòng thử lại sau ít phút.', 503);
  if (!result || !Array.isArray(result.items)) throw new YahooError('Không tìm thấy danh sách sản phẩm trong trang Yahoo!フリマ.', 502);
  const items = result.items
    .filter((it) => it && it.id && num(it.price) > 0 && (!it.itemStatus || it.itemStatus === 'OPEN'))
    .map((it) => ({
      id: FM_PREFIX + it.id,
      market: 'fm',
      title: it.title ?? '',
      image: it.thumbnailImageUrl || null,
      price: num(it.price),
      buyNowPrice: num(it.price),
      bids: 0,
      isFixedPrice: true,
      endTime: null,
      condition: it.condition || null,
      conditionVi: conditionVi(it.condition),
      freeShipping: false, // Yahoo!フリマ: giá luôn gồm ship trong Nhật -> không cần nhãn
      shipFeeJpy: 0,
      shipFeeType: 'FREE',
      isStore: false,
      sellerRating: null,
      watchCount: num(it.likeCount) ?? 0,
      likeCount: num(it.likeCount) ?? 0,
      isNew: false,
      url: `${FLEAMA_BASE}/item/${it.id}`,
    }));
  return {
    total: num(result.totalResultsAvailable) ?? items.length,
    pageSize: PAGE_SIZE,
    items,
    categories: [],
    currentCategory: null,
  };
}

export function parseFleamaItemHtml(html) {
  const it = stateOf(html)?.itemsState?.items?.item;
  if (!it || !it.id) throw new YahooError('Không tìm thấy sản phẩm trên Yahoo!フリマ (có thể đã bị xóa).', 404);
  const text = String(it.description || '');
  const descriptionHtml = text ? `<p>${esc(text).replace(/\n/g, '<br>')}</p>` : '';
  const imgs = (it.images?.length ? it.images : (it.media || []).filter((m) => m.type === 'IMAGE').map((m) => m.content))
    .filter((x) => x && x.url)
    .map((x) => ({ url: x.url, thumb: x.url, width: x.width > 0 ? x.width : null, height: x.height > 0 ? x.height : null }));
  const price = num(it.price);
  const seller = it.seller || {};
  const open = it.status === 'OPEN' && !it.noPriceItem && price > 0;
  return {
    id: FM_PREFIX + it.id,
    market: 'fm',
    url: `${FLEAMA_BASE}/item/${it.id}`,
    title: it.title ?? '',
    productName: null,
    status: open ? 'open' : 'closed',
    sold: it.status === 'SOLD' || it.status === 'SOLD_OUT' || !!it.isPurchased,
    images: imgs,
    descriptionHtml,
    descriptionText: text,
    descriptionImages: [],
    price,
    priceTaxIn: null,
    taxRate: null,
    taxPercent: 0,
    initPrice: price, // giá cố định: giá khởi điểm = giá bán = giá mua ngay
    buyNowPrice: price,
    buyNowPriceTaxIn: null,
    bids: 0,
    bidders: 0,
    quantity: 1,
    watchCount: num(it.likeCount) ?? 0,
    likeCount: num(it.likeCount) ?? 0,
    startTime: it.openDate || it.createDate || null,
    endTime: null,
    isAutomaticExtension: false,
    isEarlyClosing: false,
    isFleaMarket: true,
    isFixedPrice: true,
    condition: it.condition?.text || null,
    conditionVi: conditionVi(it.condition?.key) || conditionVi(it.condition?.text),
    // Yahoo!フリマ: giá đã gồm phí gửi hàng trong Nhật (người bán trả).
    chargeForShipping: 'seller',
    shippingInput: 'NOW',
    shipSchedule: it.deliverySchedule?.text || null,
    shippingMethods: it.deliveryMethod?.name ? [it.deliveryMethod.name] : [],
    isWorldwideDelivery: false,
    categoryPath: (it.categoryList || []).map((c) => ({ id: String(c.id), name: c.name })),
    brand: it.brand?.name || null,
    isAdult: false,
    seller: {
      id: seller.id || null,
      name: seller.nickname || null,
      isStore: false,
      goodRating: null,
      ratingCount: num(seller.rating?.total),
      location: PREF_EN[String(it.location || '').toUpperCase()] || it.location || null,
      url: seller.id ? `${FLEAMA_BASE}/user/${seller.id}` : null,
    },
  };
}

// Từ khóa tiếng Nhật thay cho danh mục Yahoo!フリマ khi phải tìm dự phòng qua Yahoo! Auctions.
const FM_CAT_KEYWORD = {
  13457: 'ファッション', 2511: 'ゲーム', 2502: 'スマホ', 2504: 'カメラ', 2505: '家電', 2510: '楽器', 2501: 'コスメ',
  10002: '本', 2516: 'CD', 2517: 'DVD', 2512: 'スポーツ', 2513: 'アウトドア', 2497: 'ベビー', 2506: '家具',
  2508: 'キッチン', 2503: '工具', 2514: '自転車', 2509: 'ペット', 2500: 'ヘルスケア', 2507: 'ガーデニング', 2498: '食品',
};
const AUC_SORT = { price_asc: 'buynow_asc', price_desc: 'price_desc', newest: 'newest' };

// Trang tìm kiếm Yahoo!フリマ có khối kết quả nhưng trống mà không phải "không có kết quả" (isZeroMatch):
// Yahoo!フリマ đang không trả kết quả cho máy chủ.
function fleamaWithheld(html) {
  try {
    const search = stateOf(html)?.searchState?.search;
    if (!search || search.isZeroMatch) return false;
    return !search.result || (!(search.result.items || []).length && !num(search.result.totalResultsAvailable));
  } catch {
    return false;
  }
}

// Nguồn dự phòng: hàng Yahoo!フリマ trong kết quả "Mua ngay" của Yahoo! Auctions (trang công khai, cùng mã hàng).
export async function searchFleamaViaAuctions(params) {
  const q = (params.q || '').trim() || FM_CAT_KEYWORD[params.category] || '';
  if (!q) throw new YahooError('Hãy nhập từ khóa tìm kiếm.', 400);
  const url = buildSearchUrl({ q, page: params.page, sort: AUC_SORT[params.sort], condition: params.condition, type: 'buynow', min: params.min, max: params.max });
  const data = parseFleaFromAuctionsHtml(await fetchHtml(url));
  rememberSnapshots(data.items);
  data.items = data.items.map(({ snap, ...card }) => card); // eslint-disable-line no-unused-vars
  if (params.sort === 'price_asc') data.items.sort((a, b) => a.price - b.price);
  if (params.sort === 'price_desc') data.items.sort((a, b) => b.price - a.price);
  return { ...data, sourceUrl: buildFleamaSearchUrl(params), market: 'fm', fallback: true };
}

export async function searchFleama(params) {
  if (!(params.q || '').replace(/[/\\.\s]/g, '') && !params.category) throw new YahooError('Hãy nhập từ khóa tìm kiếm.', 400);
  const url = buildFleamaSearchUrl(params);
  const html = await fetchHtml(url, { allow404: true });
  if (fleamaWithheld(html)) {
    console.warn(`fleama: Yahoo!フリマ không trả kết quả cho máy chủ – dùng kết quả "Mua ngay" của Yahoo! Auctions (${url})`);
    return searchFleamaViaAuctions(params);
  }
  try {
    return { ...parseFleamaSearchHtml(html), sourceUrl: url, market: 'fm' };
  } catch (err) {
    console.warn(`fleama: tìm kiếm lỗi (${err.message}) – ${url} – ${html.length} byte – thử kết quả "Mua ngay" của Yahoo! Auctions`);
    try {
      return await searchFleamaViaAuctions(params);
    } catch {
      throw err;
    }
  }
}
// --- Trang chi tiết rút gọn ---
// Khi Yahoo!フリマ không trả trang sản phẩm cho máy chủ, dựng trang từ dữ liệu của kết quả tìm kiếm
// (ảnh, tiêu đề, giá, tình trạng, người bán). Lưu trong bộ nhớ và bảng fm_snapshots (giữ 30 ngày).
const SNAP_MAX = 5000;
const SNAP_OPEN_MS = 24 * 60 * 60 * 1000; // sau 24 giờ không thấy lại trong kết quả tìm kiếm: coi như không còn bán
const snaps = new Map();
let snapPurgedAt = 0;
function rememberSnapshots(cards) {
  const now = Date.now();
  for (const c of cards) {
    const { snap = {}, ...card } = c;
    const v = { ...card, ...snap, seenAt: now };
    snaps.delete(c.id);
    snaps.set(c.id, v);
    query('INSERT INTO fm_snapshots (id, data, seen_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE data = VALUES(data), seen_at = NOW()', [c.id, JSON.stringify(v)])
      .catch(() => {});
  }
  while (snaps.size > SNAP_MAX) snaps.delete(snaps.keys().next().value);
  if (now - snapPurgedAt > 60 * 60 * 1000) {
    snapPurgedAt = now;
    query('DELETE FROM fm_snapshots WHERE seen_at < NOW() - INTERVAL 30 DAY').catch(() => {});
  }
}
async function loadSnapshot(id) {
  if (snaps.has(id)) return snaps.get(id);
  try {
    const rows = await query('SELECT data, seen_at FROM fm_snapshots WHERE id = ?', [id]);
    if (!rows[0]) return null;
    const v = { ...JSON.parse(rows[0].data), seenAt: new Date(rows[0].seen_at).getTime() };
    snaps.set(id, v);
    return v;
  } catch {
    return null;
  }
}
/** Dựng đối tượng sản phẩm (giống parseFleamaItemHtml) từ dữ liệu kết quả tìm kiếm. */
export function itemFromSnapshot(v, now = Date.now()) {
  const raw = v.id.slice(FM_PREFIX.length);
  const open = now - (v.seenAt || 0) <= SNAP_OPEN_MS;
  const img = v.fullImage || v.image;
  return {
    id: v.id,
    market: 'fm',
    url: `${FLEAMA_BASE}/item/${raw}`,
    title: v.title || '',
    productName: null,
    status: open ? 'open' : 'closed',
    sold: false,
    limited: true, // trang rút gọn: chưa đọc được trang Yahoo!フリマ
    snapshotAt: new Date(v.seenAt || now).toISOString(),
    images: img ? [{ url: img, thumb: v.image || img, width: null, height: null }] : [],
    descriptionHtml: '',
    descriptionText: '',
    descriptionImages: [],
    price: v.price,
    priceTaxIn: null,
    taxRate: null,
    taxPercent: 0,
    initPrice: v.price,
    buyNowPrice: v.price,
    buyNowPriceTaxIn: null,
    bids: 0,
    bidders: 0,
    quantity: 1,
    watchCount: v.watchCount ?? 0,
    likeCount: v.likeCount ?? 0,
    startTime: v.startTime || null,
    endTime: null,
    isAutomaticExtension: false,
    isEarlyClosing: false,
    isFleaMarket: true,
    isFixedPrice: true,
    condition: v.condition || null,
    conditionVi: v.conditionVi || conditionVi(v.condition),
    chargeForShipping: 'seller',
    shippingInput: 'NOW',
    shipSchedule: null,
    shippingMethods: [],
    isWorldwideDelivery: false,
    categoryPath: (v.categoryPath || []).filter((c) => c.id !== '0'),
    brand: null,
    isAdult: false,
    seller: {
      id: v.sellerId || null,
      name: null,
      isStore: false,
      goodRating: v.sellerRating ?? null,
      ratingCount: null,
      location: PREFECTURES[v.prefCode] || null,
      url: v.sellerId ? `${FLEAMA_BASE}/user/${v.sellerId}` : null,
    },
  };
}

export async function getFleamaItem(id) {
  const fid = parseFleamaId(id);
  if (!fid) throw new YahooError('Mã sản phẩm không hợp lệ.', 400);
  try {
    return parseFleamaItemHtml(await fetchHtml(fleamaUrl(fid)));
  } catch (err) {
    const v = await loadSnapshot(fid);
    if (v) return itemFromSnapshot(v);
    if (err instanceof YahooError && err.status === 404) {
      throw new YahooError('Omise chưa đọc được sản phẩm này từ Yahoo!フリマ (có thể đã bị xóa, hoặc Yahoo!フリマ đang không trả trang cho máy chủ). Hãy tìm sản phẩm qua ô tìm kiếm chợ trời của Omise rồi mở lại.', 404);
    }
    throw err;
  }
}

/**
 * Chẩn đoán (chỉ admin): máy chủ nhận gì khi tìm trên Yahoo!フリマ – mã HTTP, kích thước, có dữ liệu kết quả không.
 * Dùng để biết vì sao tìm kiếm trên máy chủ thật không ra sản phẩm (bị chặn, trang khác, không có kết quả thật…).
 */
export async function diagnoseFleama(q = 'iphone') {
  const url = buildFleamaSearchUrl({ q });
  const t0 = Date.now();
  const out = { url, ms: null, status: null, bytes: null, hasNextData: false, isZeroMatch: null, hasResult: false, total: null, items: null, title: null, error: null };
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', 'accept-language': 'ja,en;q=0.8', accept: 'text/html,application/xhtml+xml' },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });
    const html = await res.text();
    out.status = res.status;
    out.finalUrl = res.url;
    out.bytes = html.length;
    out.title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1]?.slice(0, 200) || null;
    let state = null;
    try {
      state = stateOf(html);
      out.hasNextData = true;
    } catch (err) {
      out.error = err.message;
    }
    const search = state?.searchState?.search;
    if (search) {
      out.isZeroMatch = !!search.isZeroMatch;
      out.hasResult = !!search.result;
      out.total = search.result?.totalResultsAvailable ?? null;
      out.items = search.result?.items?.length ?? null;
      out.searchParams = search.searchParams || null;
    }
  } catch (err) {
    out.error = `${err.cause?.code || ''} ${err.message}`.trim();
  }
  out.ms = Date.now() - t0;
  // Nguồn dự phòng (Yahoo! Auctions) và thử mở trang một sản phẩm Yahoo!フリマ từ máy chủ.
  out.fallback = { items: null, itemId: null, itemOk: null, itemTitle: null, error: null };
  try {
    const fb = await searchFleamaViaAuctions({ q });
    out.fallback.items = fb.items.length;
    const first = fb.items[0];
    if (first) {
      out.fallback.itemId = first.id;
      const item = await getFleamaItem(first.id);
      out.fallback.itemOk = true;
      out.fallback.itemTitle = item.title?.slice(0, 80) || null;
      out.fallback.itemLimited = !!item.limited; // true: trang Yahoo!フリマ không đọc được, dùng dữ liệu kết quả tìm kiếm
    }
  } catch (err) {
    out.fallback.itemOk = out.fallback.itemId ? false : null;
    out.fallback.error = err.message;
  }
  return out;
}
