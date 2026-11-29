// Giao diện một trang: trang chủ, kết quả tìm kiếm, chi tiết sản phẩm.
const app = document.getElementById('app');
const form = document.getElementById('search-form');
const qInput = document.getElementById('q');
const qviInput = document.getElementById('qvi');

// ---- Cài đặt lưu trong trình duyệt ------------------------------------------
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`dgn:${key}`);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`dgn:${key}`, JSON.stringify(value));
    } catch {
      /* chế độ riêng tư: bỏ qua */
    }
  },
};

const settings = {
  showOriginal: store.get('showOriginal', true),
  autoTranslate: store.get('autoTranslate', true),
  qvi: store.get('qvi', false),
};
let serverConfig = { jpyToVnd: 170, translateProviders: [], allowRegistration: true, requireLogin: false };
let currentUser = null;
qviInput.checked = settings.qvi;
qviInput.addEventListener('change', () => store.set('qvi', (settings.qvi = qviInput.checked)));

// Tỷ giá do quản trị viên đặt trên máy chủ.
const rate = () => serverConfig.jpyToVnd;

// ---- Tiện ích DOM ------------------------------------------------------------
// Thay toàn bộ nội dung của el; bỏ qua null/undefined/false (replaceChildren gốc sẽ in chữ "null").
function setChildren(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v; // chỉ dùng cho HTML đã được làm sạch ở máy chủ
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const yen = (n) => (n === null || n === undefined ? '—' : `${Number(n).toLocaleString('ja-JP')} ¥`);
function vnd(n) {
  if (n === null || n === undefined) return '';
  const v = n * rate();
  if (v >= 1e9) return `≈ ${(v / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ ₫`;
  if (v >= 1e6) return `≈ ${(v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} triệu ₫`;
  return `≈ ${Math.round(v).toLocaleString('vi-VN')} ₫`;
}

function timeLeft(endTime) {
  if (!endTime) return null;
  const ms = new Date(endTime).getTime() - Date.now();
  if (ms <= 0) return { text: 'Đã kết thúc', ended: true, soon: false };
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const hh = Math.floor((s % 86400) / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  let text;
  if (d > 0) text = `${d} ngày ${hh} giờ`;
  else if (hh > 0) text = `${hh} giờ ${mm} phút`;
  else text = `${mm} phút ${String(ss).padStart(2, '0')} giây`;
  return { text, ended: false, soon: ms < 3600 * 1000 };
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const jp = d.toLocaleString('vi-VN', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' });
  const local = d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
  return jp === local ? `${jp}` : `${local} (giờ Nhật: ${jp})`;
}

// Ảnh: tải thẳng từ Yahoo (không gửi referrer); nếu lỗi thì qua proxy của máy chủ.
function proxied(url) {
  return `/img?url=${encodeURIComponent(url)}`;
}
function img(src, attrs = {}) {
  const el = h('img', { src, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', alt: '', ...attrs });
  attachImgFallback(el);
  return el;
}
function attachImgFallback(el) {
  el.addEventListener('error', function onErr() {
    const src = el.getAttribute('src') || '';
    if (src.startsWith('/img?')) {
      el.removeEventListener('error', onErr);
      el.classList.add('broken');
      return;
    }
    el.src = proxied(src);
  });
}

async function api(url, opts = {}) {
  if (opts.json !== undefined) {
    opts = { ...opts, body: JSON.stringify(opts.json), headers: { 'content-type': 'application/json', ...opts.headers } };
    delete opts.json;
  }
  const res = await fetch(url, { credentials: 'same-origin', ...opts });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* không phải JSON */
  }
  if (!res.ok) throw Object.assign(new Error(data?.error || `Lỗi ${res.status}`), { status: res.status });
  return data;
}

function googleTranslateLink(text) {
  const t = (text || '').slice(0, 1800);
  return `https://translate.google.com/?sl=ja&tl=vi&op=translate&text=${encodeURIComponent(t)}`;
}
function translatedPageLink(id) {
  return `https://auctions-yahoo-co-jp.translate.goog/jp/auction/${encodeURIComponent(id)}?_x_tr_sl=ja&_x_tr_tl=vi&_x_tr_hl=vi`;
}

// ---- Đã xem gần đây ------------------------------------------------------------
function rememberItem(item) {
  const list = store.get('recent', []).filter((x) => x.id !== item.id);
  list.unshift({
    id: item.id,
    title: item.vi?.title || item.title,
    image: item.images[0]?.thumb || null,
    price: item.price,
  });
  store.set('recent', list.slice(0, 12));
}

// ---- Điều hướng ---------------------------------------------------------------
function navigate(url, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  route();
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', route);

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = qInput.value.trim();
  if (!q) return qInput.focus();
  const params = new URLSearchParams({ q });
  if (qviInput.checked) params.set('qvi', '1');
  navigate(`/search?${params}`);
});

let ticker = null;
function route() {
  clearInterval(ticker);
  closeLightbox();
  const { pathname, search } = location;
  const m = pathname.match(/^\/item\/([^/]+)/);
  window.scrollTo(0, 0);
  renderUserMenu();
  if (pathname === '/login') return renderLogin(new URLSearchParams(search));
  if (pathname === '/register') return renderRegister(new URLSearchParams(search));
  if (pathname === '/account') return renderAccount();
  if (serverConfig.requireLogin && !currentUser) {
    return navigate(`/login?next=${encodeURIComponent(pathname + search)}`, { replace: true });
  }
  if (m) return renderItem(decodeURIComponent(m[1]));
  if (pathname === '/search') return renderSearch(new URLSearchParams(search));
  return renderHome();
}

// ---- Trang chủ ---------------------------------------------------------------
const CATEGORIES = [
  [25464, 'Đồ chơi, game'], [23632, 'Điện tử, AV, máy ảnh'], [23336, 'Máy tính'], [23000, 'Thời trang'],
  [23140, 'Phụ kiện, đồng hồ'], [20000, 'Đồ cổ, sưu tầm'], [24242, 'Sở thích, văn hóa'], [22152, 'Âm nhạc'],
  [21600, 'Sách, tạp chí'], [24698, 'Thể thao, dã ngoại'], [42177, 'Làm đẹp, sức khỏe'], [26318, 'Ô tô, xe máy'],
];
const KEYWORDS = [
  ['ニンテンドースイッチ', 'Nintendo Switch'], ['ポケモンカード', 'Thẻ Pokémon'], ['セイコー 腕時計', 'Đồng hồ Seiko'],
  ['ガンプラ', 'Mô hình Gundam'], ['フィルムカメラ', 'Máy ảnh phim'], ['ルイヴィトン', 'Louis Vuitton'],
  ['レコード', 'Đĩa than'], ['釣り リール', 'Máy câu cá'], ['日本刀 鍔', 'Phụ kiện kiếm Nhật'], ['ゴルフクラブ', 'Gậy golf'],
];

function renderHome() {
  document.title = 'Đấu Giá Nhật – Xem Yahoo! Auctions bằng tiếng Việt';
  qInput.value = '';
  const recent = store.get('recent', []);
  setChildren(app, 
    h('section', { class: 'hero' },
      h('h1', {}, 'Săn hàng Yahoo! Auctions Nhật Bản bằng tiếng Việt'),
      h('p', {}, 'Tìm kiếm, xem toàn bộ ảnh và đọc mô tả sản phẩm đã được dịch tự động sang tiếng Việt. Dán link sản phẩm Yahoo vào ô tìm kiếm để mở ngay.'),
    ),
    h('h2', { class: 'section-title' }, 'Danh mục'),
    h('div', { class: 'chips' }, CATEGORIES.map(([id, name]) => h('a', { class: 'chip', href: `/search?category=${id}`, 'data-link': true }, name))),
    h('h2', { class: 'section-title' }, 'Từ khóa phổ biến'),
    h('div', { class: 'chips' }, KEYWORDS.map(([ja, vi]) =>
      h('a', { class: 'chip', href: `/search?q=${encodeURIComponent(ja)}`, 'data-link': true }, vi, h('small', {}, ja)))),
    recent.length
      ? [
          h('h2', { class: 'section-title' }, 'Đã xem gần đây'),
          h('div', { class: 'grid' }, recent.map((it) =>
            h('a', { class: 'card', href: `/item/${it.id}`, 'data-link': true },
              h('div', { class: 'card-img' }, it.image ? img(it.image) : null),
              h('div', { class: 'card-body' },
                h('div', { class: 'card-title' }, it.title),
                h('div', { class: 'card-price' }, h('div', { class: 'price' }, yen(it.price)), h('div', { class: 'vnd' }, vnd(it.price))))))),
        ]
      : null,
  );
}

// ---- Tìm kiếm ----------------------------------------------------------------
const SORT_OPTIONS = [
  ['recommended', 'Đề xuất'], ['ending', 'Sắp kết thúc'], ['newest', 'Mới đăng'], ['price_asc', 'Giá thấp → cao'],
  ['price_desc', 'Giá cao → thấp'], ['bids_desc', 'Nhiều lượt đấu giá'], ['buynow_asc', 'Giá mua ngay thấp'],
];

let searchSeq = 0;
async function renderSearch(params) {
  const seq = ++searchSeq;
  const q = params.get('q') || '';
  qInput.value = q;
  if (params.get('qvi') === '1') qviInput.checked = true;
  document.title = `${q || 'Danh mục'} – Đấu Giá Nhật`;

  setChildren(app, 
    h('div', { class: 'results-head' }, h('div', { class: 'skeleton loading-line', style: 'width:240px;height:24px' })),
    h('div', { class: 'grid' }, Array.from({ length: 10 }, () => h('div', { class: 'skeleton sk-card' }))),
  );

  const apiParams = new URLSearchParams(params);
  if (!settings.autoTranslate) apiParams.set('translate', '0');
  let data;
  try {
    data = await api(`/api/search?${apiParams}`);
  } catch (err) {
    if (seq === searchSeq) renderError(err.message, null, err.status);
    return;
  }
  if (seq !== searchSeq) return;
  if (data.redirect) return navigate(data.redirect, { replace: true });

  const page = data.page || 1;
  const totalPages = Math.max(1, Math.min(100, Math.ceil(data.total / data.pageSize)));
  const setParam = (key, value) => {
    const p = new URLSearchParams(params);
    if (value === '' || value === null || value === undefined) p.delete(key);
    else p.set(key, value);
    if (key !== 'page') p.delete('page');
    return `/search?${p}`;
  };

  const sortSel = h('select', { 'aria-label': 'Sắp xếp', onchange: (e) => navigate(setParam('sort', e.target.value === 'recommended' ? '' : e.target.value)) },
    SORT_OPTIONS.map(([v, label]) => h('option', { value: v, selected: (params.get('sort') || 'recommended') === v }, label)));
  const condSel = h('select', { 'aria-label': 'Tình trạng', onchange: (e) => navigate(setParam('condition', e.target.value)) },
    [['', 'Mọi tình trạng'], ['new', 'Hàng mới'], ['used', 'Đã qua sử dụng']].map(([v, l]) => h('option', { value: v, selected: (params.get('condition') || '') === v }, l)));
  const typeSel = h('select', { 'aria-label': 'Hình thức', onchange: (e) => navigate(setParam('type', e.target.value)) },
    [['', 'Mọi hình thức'], ['auction', 'Đấu giá'], ['buynow', 'Mua ngay (giá cố định)']].map(([v, l]) => h('option', { value: v, selected: (params.get('type') || '') === v }, l)));
  const minIn = h('input', { type: 'number', min: 0, placeholder: 'Giá từ ¥', value: params.get('min') || '' });
  const maxIn = h('input', { type: 'number', min: 0, placeholder: 'đến ¥', value: params.get('max') || '' });
  const priceForm = h('form', { class: 'chips', onsubmit: (e) => {
    e.preventDefault();
    const p = new URLSearchParams(params);
    for (const [k, el] of [['min', minIn], ['max', maxIn]]) el.value ? p.set(k, el.value) : p.delete(k);
    p.delete('page');
    navigate(`/search?${p}`);
  } }, minIn, maxIn, h('button', { class: 'btn btn-sm', type: 'submit' }, 'Lọc giá'));

  const heading = q
    ? [`Kết quả cho “${q}”`, data.queryJa ? h('span', { class: 'muted small' }, ` (tìm bằng: ${data.queryJa})`) : null]
    : data.currentCategory?.nameVi || data.currentCategory?.name || 'Danh mục';

  const notice = data.translation?.error
    ? h('div', { class: 'notice' }, 'Không dịch được tiêu đề lúc này (', data.translation.error, '). Đang hiển thị bản gốc tiếng Nhật. ',
        h('a', { href: location.href, onclick: (e) => { e.preventDefault(); route(); } }, 'Thử dịch lại'))
    : null;

  const category = params.get('category');
  const catChips = data.categories.length
    ? h('div', { class: 'chips', style: 'margin-bottom:12px' },
        category ? h('a', { class: 'chip active', href: setParam('category', ''), 'data-link': true }, '✕ ', data.currentCategory?.nameVi || 'Bỏ lọc danh mục') : null,
        data.categories.slice(0, 16).map((c) =>
          h('a', { class: 'chip', href: setParam('category', c.id), 'data-link': true }, c.nameVi || c.name,
            c.count ? h('span', { class: 'count' }, c.count.toLocaleString('vi-VN')) : null)))
    : null;

  setChildren(app, 
    h('div', { class: 'results-head' },
      h('h1', {}, heading),
      h('span', { class: 'muted small' }, `${data.total.toLocaleString('vi-VN')} sản phẩm · trang ${page}/${totalPages}`,
        ' · ', h('a', { href: data.sourceUrl, target: '_blank', rel: 'noopener' }, 'Xem trên Yahoo ↗'))),
    h('div', { class: 'filters' }, sortSel, condSel, typeSel, h('span', { class: 'sep' }), priceForm),
    catChips,
    notice,
    data.items.length
      ? h('div', { class: 'grid' }, data.items.map(productCard))
      : h('div', { class: 'error-box' }, h('h2', {}, 'Không có sản phẩm nào'), h('p', { class: 'muted' }, 'Thử từ khóa khác, hoặc bật “Dịch từ khóa sang tiếng Nhật”.')),
    totalPages > 1
      ? h('nav', { class: 'pager', 'aria-label': 'Phân trang' },
          page > 1 ? h('a', { class: 'btn', href: setParam('page', page - 1), 'data-link': true }, '‹ Trước') : null,
          h('span', { class: 'muted' }, `Trang ${page} / ${totalPages}`),
          page < totalPages ? h('a', { class: 'btn', href: setParam('page', page + 1), 'data-link': true }, 'Sau ›') : null)
      : null,
  );
}

function productCard(it) {
  const left = timeLeft(it.endTime);
  const title = it.titleVi || it.title;
  const showOrig = settings.showOriginal && it.titleVi && it.titleVi !== it.title;
  return h('a', { class: 'card', href: `/item/${it.id}`, 'data-link': true, title: it.title },
    h('div', { class: 'card-img' },
      it.image ? img(it.image) : null,
      h('div', { class: 'card-badges' },
        it.isNew ? h('span', { class: 'badge badge-new' }, 'Mới đăng') : null,
        it.isFixedPrice ? h('span', { class: 'badge badge-buy' }, 'Mua ngay') : null,
        it.freeShipping ? h('span', { class: 'badge badge-ship' }, 'Free ship') : null,
        it.isStore ? h('span', { class: 'badge badge-store' }, 'Shop') : null)),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-title' }, title),
      showOrig ? h('div', { class: 'card-orig', lang: 'ja' }, it.title) : null,
      h('div', { class: 'card-price' },
        h('div', { class: 'price' }, yen(it.price)),
        h('div', { class: 'vnd' }, vnd(it.price)),
        !it.isFixedPrice && it.buyNowPrice ? h('div', { class: 'vnd' }, `Mua ngay: ${yen(it.buyNowPrice)}`) : null),
      h('div', { class: 'card-meta' },
        h('span', {}, it.isFixedPrice ? (it.conditionVi || '') : `${it.bids} lượt đấu giá`),
        left ? h('span', {}, left.ended ? 'Đã kết thúc' : `⏱ ${left.text}`) : null)));
}

// ---- Chi tiết sản phẩm -------------------------------------------------------
let itemSeq = 0;
async function renderItem(id) {
  const seq = ++itemSeq;
  setChildren(app, 
    h('div', { class: 'item' },
      h('div', { class: 'skeleton', style: 'aspect-ratio:1' }),
      h('div', { class: 'panel' }, Array.from({ length: 8 }, (_, i) => h('div', { class: 'skeleton loading-line', style: `width:${90 - i * 7}%` })))),
  );
  let item;
  try {
    item = await api(`/api/item/${encodeURIComponent(id)}${settings.autoTranslate ? '' : '?translate=0'}`);
  } catch (err) {
    if (seq === itemSeq) renderError(err.message, id, err.status);
    return;
  }
  if (seq !== itemSeq) return;

  rememberItem(item);
  const vi = item.vi || {};
  document.title = `${vi.title || item.title} – Đấu Giá Nhật`;
  const allImages = [...item.images.map((x) => x.url), ...item.descriptionImages.filter((u) => !item.images.some((x) => x.url === u))];

  const fact = (label, value, orig) =>
    value || value === 0
      ? h('tr', {}, h('th', {}, label), h('td', {}, value, orig && orig !== value ? h('span', { class: 'orig', lang: 'ja' }, orig) : null))
      : null;

  const left = timeLeft(item.endTime);
  const countdown = h('span', { class: `countdown${left?.soon ? ' soon' : ''}` }, left ? left.text : '—');
  ticker = setInterval(() => {
    const l = timeLeft(item.endTime);
    if (!l) return;
    countdown.textContent = l.text;
    countdown.classList.toggle('soon', l.soon);
  }, 1000);

  const closed = item.status && item.status !== 'open';
  const isBuyNowOnly = item.buyNowPrice && item.buyNowPrice === item.price && item.bids === 0 && item.initPrice === item.price;

  const priceBox = h('div', { class: 'price-box' },
    h('div', {},
      h('div', { class: 'label' }, isBuyNowOnly ? 'Giá mua ngay' : 'Giá hiện tại'),
      h('div', { class: 'price' }, yen(item.price)),
      h('div', { class: 'vnd' }, vnd(item.price)),
      item.priceTaxIn && item.priceTaxIn !== item.price ? h('div', { class: 'vnd' }, `Gồm thuế: ${yen(item.priceTaxIn)}`) : null),
    !isBuyNowOnly && item.buyNowPrice
      ? h('div', {}, h('div', { class: 'label' }, 'Giá mua ngay'), h('div', { class: 'price' }, yen(item.buyNowPrice)), h('div', { class: 'vnd' }, vnd(item.buyNowPrice)))
      : h('div', {}, h('div', { class: 'label' }, closed ? 'Trạng thái' : 'Thời gian còn lại'), closed ? h('span', { class: 'badge badge-closed' }, 'Đã kết thúc') : countdown),
  );

  const shippingPayer = { seller: 'Người bán chịu (miễn phí ship)', winner: 'Người mua chịu' }[item.chargeForShipping] || item.chargeForShipping;

  const facts = h('table', { class: 'facts' }, h('tbody', {},
    !isBuyNowOnly && item.buyNowPrice && !closed ? fact('Thời gian còn lại', countdown) : null,
    fact('Lượt đấu giá', isBuyNowOnly ? null : `${item.bids} (${item.bidders} người)`),
    fact('Giá khởi điểm', isBuyNowOnly ? null : yen(item.initPrice)),
    fact('Tình trạng', vi.condition || item.condition, item.condition),
    fact('Thương hiệu', vi.brand || item.brand, item.brand),
    fact('Số lượng', item.quantity),
    fact('Phí vận chuyển', shippingPayer),
    fact('Cách gửi hàng', item.shippingMethods.length ? item.shippingMethods.map((m, i) => vi.shippingMethods?.[i] || m).join(', ') : null, item.shippingMethods.join('、')),
    fact('Thời gian gửi', vi.shipSchedule || item.shipSchedule, item.shipSchedule),
    fact('Gửi quốc tế', item.isWorldwideDelivery ? 'Có' : 'Không (cần dịch vụ mua hộ)'),
    fact('Người bán', item.seller.url
      ? h('a', { href: item.seller.url, target: '_blank', rel: 'noopener' }, item.seller.name || item.seller.id)
      : item.seller.name,
      null),
    fact('Đánh giá người bán', item.seller.goodRating ? `${item.seller.goodRating} tích cực${item.seller.ratingCount ? ` · ${item.seller.ratingCount.toLocaleString('vi-VN')} lượt` : ''}${item.seller.isStore ? ' · Cửa hàng' : ''}` : null),
    fact('Gửi từ', vi.location || item.seller.location, item.seller.location),
    fact('Bắt đầu', formatDate(item.startTime)),
    fact('Kết thúc', formatDate(item.endTime)),
    fact('Lượt theo dõi', item.watchCount),
    fact('Mã sản phẩm', item.id),
  ));

  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Danh mục' },
    h('a', { href: '/', 'data-link': true }, 'Trang chủ'),
    item.categoryPath.map((c, i) => [' › ', h('a', { href: `/search?category=${c.id}`, 'data-link': true, title: c.name }, vi.categoryPath?.[i] || c.name)]));

  const descTranslated = vi.description;
  const tabs = [];
  if (descTranslated) tabs.push(['vi', 'Bản dịch tiếng Việt']);
  if (descTranslated) tabs.push(['both', 'Song ngữ']);
  tabs.push(['orig', 'Bản gốc (tiếng Nhật)']);
  const descBody = h('div');
  const renderDesc = (kind) => {
    if (kind === 'vi') setChildren(descBody, h('div', { class: 'desc-text' }, descTranslated));
    else if (kind === 'both') {
      setChildren(descBody, h('div', { class: 'bilingual' },
        h('div', { class: 'col' }, descTranslated), h('div', { class: 'col', lang: 'ja' }, item.descriptionText)));
    } else {
      const div = h('div', { class: 'desc-html', lang: 'ja', html: item.descriptionHtml || '<p>(Không có mô tả)</p>' });
      div.querySelectorAll('img').forEach((el) => {
        attachImgFallback(el);
        el.style.cursor = 'zoom-in';
        el.addEventListener('click', () => openLightbox(allImages, Math.max(0, allImages.indexOf(el.getAttribute('src')))));
      });
      setChildren(descBody, div);
    }
  };
  const tabEls = tabs.map(([kind, label], i) =>
    h('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': i === 0 ? 'true' : 'false', onclick: (e) => {
      tabEls.forEach((t) => t.setAttribute('aria-selected', 'false'));
      e.currentTarget.setAttribute('aria-selected', 'true');
      renderDesc(kind);
    } }, label));
  renderDesc(tabs[0][0]);

  const translateNotice = item.translation?.error || (!descTranslated && item.descriptionText && settings.autoTranslate)
    ? h('div', { class: 'notice' },
        descTranslated && vi.title ? 'Một vài mục chưa dịch được' : 'Không dịch tự động được',
        ' (', item.translation?.error || 'lỗi dịch vụ dịch', '). ',
        h('a', { href: location.pathname, onclick: (e) => { e.preventDefault(); route(); } }, 'Thử dịch lại'),
        ', ',
        h('a', { href: googleTranslateLink(item.descriptionText), target: '_blank', rel: 'noopener' }, 'dịch mô tả bằng Google Dịch'),
        ' hoặc ', h('a', { href: translatedPageLink(item.id), target: '_blank', rel: 'noopener' }, 'mở trang gốc đã dịch'), '.')
    : null;

  setChildren(app, 
    crumbs,
    h('div', { class: 'item' },
      gallery(item.images, allImages),
      h('div', {},
        h('section', { class: 'panel' },
          translateNotice,
          h('h1', { class: 'item-title' }, vi.title || item.title),
          vi.title && vi.title !== item.title ? h('p', { class: 'item-orig', lang: 'ja' }, item.title) : null,
          vi.productName || item.productName ? h('p', { class: 'muted small' }, 'Sản phẩm: ', vi.productName || item.productName) : null,
          h('div', { class: 'chips' },
            closed ? h('span', { class: 'badge badge-closed' }, 'Đã kết thúc') : null,
            item.seller.isStore ? h('span', { class: 'badge badge-store' }, 'Cửa hàng') : null,
            item.chargeForShipping === 'seller' ? h('span', { class: 'badge badge-ship' }, 'Free ship nội địa Nhật') : null,
            item.isAutomaticExtension ? h('span', { class: 'badge' }, 'Tự động gia hạn') : null,
            item.isAdult ? h('span', { class: 'badge' }, '18+') : null),
          priceBox,
          facts,
          h('div', { class: 'actions' },
            h('a', { class: 'btn btn-primary', href: item.url, target: '_blank', rel: 'noopener' }, 'Mở trên Yahoo ↗'),
            h('a', { class: 'btn', href: translatedPageLink(item.id), target: '_blank', rel: 'noopener' }, 'Trang gốc dịch bởi Google'),
            h('button', { class: 'btn', type: 'button', onclick: (e) => copyText(item.url, e.currentTarget) }, 'Sao chép link'))),
        h('section', { class: 'panel' },
          h('div', { class: 'tabs', role: 'tablist' }, tabEls),
          descBody,
          item.descriptionImages.length
            ? h('div', { class: 'desc-images' }, item.descriptionImages.map((u) =>
                img(u, { onclick: () => openLightbox(allImages, allImages.indexOf(u)) })))
            : null))),
  );
}

function gallery(images, allImages) {
  if (!images.length) return h('div', { class: 'gallery' }, h('div', { class: 'gallery-main' }, h('span', { class: 'muted' }, 'Không có ảnh')));
  let index = 0;
  const main = img(images[0].url, { loading: 'eager', alt: 'Ảnh sản phẩm' });
  const count = h('span', { class: 'gallery-count' });
  const thumbs = images.map((im, i) => h('button', { type: 'button', 'aria-label': `Ảnh ${i + 1}`, onclick: () => show(i) }, img(im.thumb)));
  function show(i) {
    index = (i + images.length) % images.length;
    main.src = images[index].url;
    thumbs.forEach((t, k) => t.classList.toggle('active', k === index));
    count.textContent = `${index + 1} / ${images.length}`;
  }
  const mainBox = h('div', { class: 'gallery-main', onclick: (e) => {
    if (e.target.closest('.nav')) return;
    openLightbox(allImages, index);
  } }, main, count,
    images.length > 1 ? h('button', { class: 'nav prev', type: 'button', 'aria-label': 'Ảnh trước', onclick: () => show(index - 1) }, '‹') : null,
    images.length > 1 ? h('button', { class: 'nav next', type: 'button', 'aria-label': 'Ảnh sau', onclick: () => show(index + 1) }, '›') : null);
  show(0);
  return h('div', { class: 'gallery' }, mainBox,
    images.length > 1 ? h('div', { class: 'thumbs' }, thumbs) : null,
    h('div', { class: 'gallery-actions' },
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openLightbox(allImages, index) }, `🔍 Xem ảnh lớn (${allImages.length})`),
      h('a', { class: 'btn btn-sm', href: images.length ? proxied(images[0].url) : '#', target: '_blank', rel: 'noopener', onclick: (e) => { e.currentTarget.href = proxied(images[index].url); } }, 'Mở ảnh gốc ↗')));
}

// ---- Xem ảnh toàn màn hình ---------------------------------------------------
const lb = document.getElementById('lightbox');
const lbImg = lb.querySelector('img');
const lbCount = lb.querySelector('.lb-count');
let lbList = [];
let lbIndex = 0;
lbImg.referrerPolicy = 'no-referrer';
attachImgFallback(lbImg);
function openLightbox(list, i = 0) {
  if (!list.length) return;
  lbList = list;
  lbShow(i);
  lb.hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeLightbox() {
  lb.hidden = true;
  document.body.style.overflow = '';
}
function lbShow(i) {
  lbIndex = (i + lbList.length) % lbList.length;
  lbImg.src = lbList[lbIndex];
  lbCount.textContent = `${lbIndex + 1} / ${lbList.length}`;
}
lb.querySelector('.lb-close').addEventListener('click', closeLightbox);
lb.querySelector('.lb-prev').addEventListener('click', () => lbShow(lbIndex - 1));
lb.querySelector('.lb-next').addEventListener('click', () => lbShow(lbIndex + 1));
lb.addEventListener('click', (e) => { if (e.target === lb) closeLightbox(); });
document.addEventListener('keydown', (e) => {
  if (lb.hidden) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowLeft') lbShow(lbIndex - 1);
  if (e.key === 'ArrowRight') lbShow(lbIndex + 1);
});
let touchX = null;
lb.addEventListener('touchstart', (e) => (touchX = e.touches[0].clientX), { passive: true });
lb.addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 50) lbShow(lbIndex + (dx < 0 ? 1 : -1));
  touchX = null;
});

// ---- Khác ----------------------------------------------------------------------
function renderError(message, id, status) {
  const next = encodeURIComponent(location.pathname + location.search);
  setChildren(app, h('div', { class: 'error-box' },
    h('h2', {}, status === 401 ? 'Cần đăng nhập' : 'Có lỗi xảy ra'),
    h('p', { class: 'muted' }, message),
    h('p', {},
      status === 401
        ? h('a', { class: 'btn btn-primary', href: `/login?next=${next}`, 'data-link': true }, 'Đăng nhập')
        : h('button', { class: 'btn', type: 'button', onclick: route }, 'Thử lại'), ' ',
      id ? h('a', { class: 'btn', href: `https://auctions.yahoo.co.jp/jp/auction/${encodeURIComponent(id)}`, target: '_blank', rel: 'noopener' }, 'Mở trên Yahoo ↗') : null)));
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    const old = btn.textContent;
    btn.textContent = 'Đã sao chép ✓';
    setTimeout(() => (btn.textContent = old), 1500);
  } catch {
    prompt('Sao chép link:', text);
  }
}

// Hộp thoại cài đặt
const dlg = document.getElementById('settings');
const showOrigIn = document.getElementById('show-original');
const autoTrIn = document.getElementById('auto-translate');
document.getElementById('settings-btn').addEventListener('click', () => {
  document.getElementById('rate-info').textContent = `${rate().toLocaleString('vi-VN')} ₫ / 1 ¥${serverConfig.jpyToVndUpdatedAt ? ` · cập nhật ${new Date(serverConfig.jpyToVndUpdatedAt).toLocaleString('vi-VN')}` : ''}`;
  showOrigIn.checked = settings.showOriginal;
  autoTrIn.checked = settings.autoTranslate;
  document.getElementById('provider-info').textContent = `Dịch vụ dịch trên máy chủ: ${serverConfig.translateProviders.join(' → ') || 'không có'}.`;
  dlg.showModal();
});
dlg.addEventListener('close', () => {
  if (dlg.returnValue !== 'save') return;
  store.set('showOriginal', (settings.showOriginal = showOrigIn.checked));
  store.set('autoTranslate', (settings.autoTranslate = autoTrIn.checked));
  route();
});

async function loadConfig() {
  try {
    serverConfig = await api('/api/config');
    currentUser = serverConfig.user;
  } catch {
    /* dùng cấu hình mặc định */
  }
}

// ---- Tài khoản: menu, đăng nhập, đăng ký, trang cá nhân ---------------------------
const userMenu = document.getElementById('user-menu');

function renderUserMenu() {
  const here = encodeURIComponent(location.pathname + location.search);
  const onAuthPage = ['/login', '/register'].includes(location.pathname);
  if (currentUser) {
    setChildren(userMenu, 
      currentUser.role === 'admin' ? h('a', { class: 'btn btn-ghost btn-sm', href: '/admin' }, 'Quản trị') : null,
      h('a', { class: 'btn btn-ghost btn-sm user-name', href: '/account', 'data-link': true, title: currentUser.email }, '👤 ', currentUser.name),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: logout }, 'Đăng xuất'),
    );
  } else {
    setChildren(userMenu, 
      h('a', { class: 'btn btn-ghost btn-sm', href: onAuthPage ? '/login' : `/login?next=${here}`, 'data-link': true }, 'Đăng nhập'),
      serverConfig.allowRegistration
        ? h('a', { class: 'btn btn-primary btn-sm', href: onAuthPage ? '/register' : `/register?next=${here}`, 'data-link': true }, 'Đăng ký')
        : null,
    );
  }
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST', json: {} });
  } catch {
    /* bỏ qua */
  }
  currentUser = null;
  navigate('/');
}

function safeNext(params) {
  const n = params.get('next') || '/';
  return n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/login') && !n.startsWith('/register') ? n : '/';
}

function goNext(params) {
  const next = safeNext(params);
  if (next.startsWith('/admin')) location.href = next; // trang quản trị là trang riêng
  else navigate(next, { replace: true });
}

function field(label, attrs) {
  return h('label', { class: 'field' }, h('span', {}, label), h('input', attrs));
}

function authCard(title, subtitle, formEl, footer) {
  return h('div', { class: 'auth' }, h('div', { class: 'panel auth-card' },
    h('h1', {}, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null, formEl, footer ? h('p', { class: 'auth-footer' }, footer) : null));
}

function formError() {
  return h('div', { class: 'form-error', role: 'alert', hidden: true });
}
function showFormError(el, msg) {
  el.textContent = msg;
  el.hidden = !msg;
}

function renderLogin(params) {
  document.title = 'Đăng nhập – Đấu Giá Nhật';
  if (currentUser) return goNext(params);
  const err = formError();
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Đăng nhập');
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    showFormError(err, '');
    submit.disabled = true;
    try {
      const data = await api('/api/auth/login', { method: 'POST', json: { email: f.email.value, password: f.password.value } });
      currentUser = data.user;
      await loadConfig();
      goNext(params);
    } catch (ex) {
      showFormError(err, ex.message);
      submit.disabled = false;
    }
  } },
  err,
  field('Email', { name: 'email', type: 'email', required: true, autocomplete: 'email', autofocus: true }),
  field('Mật khẩu', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
  submit);
  const nextQ = params.get('next') ? `?next=${encodeURIComponent(params.get('next'))}` : '';
  setChildren(app, authCard('Đăng nhập',
    serverConfig.requireLogin ? 'Vui lòng đăng nhập để xem sản phẩm.' : null, f,
    serverConfig.allowRegistration ? ['Chưa có tài khoản? ', h('a', { href: `/register${nextQ}`, 'data-link': true }, 'Đăng ký')] : null));
}

function renderRegister(params) {
  document.title = 'Đăng ký – Đấu Giá Nhật';
  if (currentUser) return goNext(params);
  const nextQ = params.get('next') ? `?next=${encodeURIComponent(params.get('next'))}` : '';
  if (!serverConfig.allowRegistration) {
    setChildren(app, authCard('Đăng ký', 'Hiện không mở đăng ký tài khoản mới. Vui lòng liên hệ quản trị viên.', null,
      ['Đã có tài khoản? ', h('a', { href: `/login${nextQ}`, 'data-link': true }, 'Đăng nhập')]));
    return;
  }
  const err = formError();
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Tạo tài khoản');
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    showFormError(err, '');
    if (f.password.value !== f.password2.value) return showFormError(err, 'Mật khẩu nhập lại không khớp.');
    submit.disabled = true;
    try {
      const data = await api('/api/auth/register', { method: 'POST', json: { name: f.name.value, email: f.email.value, password: f.password.value } });
      currentUser = data.user;
      await loadConfig();
      goNext(params);
    } catch (ex) {
      showFormError(err, ex.message);
      submit.disabled = false;
    }
  } },
  err,
  field('Tên hiển thị', { name: 'name', required: true, maxlength: 60, autocomplete: 'name', autofocus: true }),
  field('Email', { name: 'email', type: 'email', required: true, autocomplete: 'email' }),
  field('Mật khẩu (ít nhất 8 ký tự)', { name: 'password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }),
  field('Nhập lại mật khẩu', { name: 'password2', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }),
  submit);
  setChildren(app, authCard('Tạo tài khoản', null, f,
    ['Đã có tài khoản? ', h('a', { href: `/login${nextQ}`, 'data-link': true }, 'Đăng nhập')]));
}

function renderAccount() {
  document.title = 'Tài khoản – Đấu Giá Nhật';
  if (!currentUser) return navigate('/login?next=%2Faccount', { replace: true });

  const pErr = formError();
  const pOk = h('div', { class: 'form-ok', hidden: true });
  const profile = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    showFormError(pErr, '');
    pOk.hidden = true;
    try {
      const data = await api('/api/auth/profile', { method: 'POST', json: { name: profile.name.value } });
      currentUser = data.user;
      renderUserMenu();
      pOk.textContent = 'Đã lưu.';
      pOk.hidden = false;
    } catch (ex) {
      showFormError(pErr, ex.message);
    }
  } },
  pErr, pOk,
  field('Email', { value: currentUser.email, disabled: true }),
  field('Tên hiển thị', { name: 'name', value: currentUser.name, required: true, maxlength: 60 }),
  h('button', { class: 'btn btn-primary', type: 'submit' }, 'Lưu'));

  const wErr = formError();
  const wOk = h('div', { class: 'form-ok', hidden: true });
  const pw = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    showFormError(wErr, '');
    wOk.hidden = true;
    if (pw.newPassword.value !== pw.newPassword2.value) return showFormError(wErr, 'Mật khẩu nhập lại không khớp.');
    try {
      await api('/api/auth/password', { method: 'POST', json: { currentPassword: pw.currentPassword.value, newPassword: pw.newPassword.value } });
      pw.reset();
      wOk.textContent = 'Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.';
      wOk.hidden = false;
    } catch (ex) {
      showFormError(wErr, ex.message);
    }
  } },
  wErr, wOk,
  field('Mật khẩu hiện tại', { name: 'currentPassword', type: 'password', required: true, autocomplete: 'current-password' }),
  field('Mật khẩu mới (ít nhất 8 ký tự)', { name: 'newPassword', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }),
  field('Nhập lại mật khẩu mới', { name: 'newPassword2', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }),
  h('button', { class: 'btn btn-primary', type: 'submit' }, 'Đổi mật khẩu'));

  setChildren(app, h('div', { class: 'account' },
    h('h1', {}, 'Tài khoản của tôi'),
    h('p', { class: 'muted small' },
      `Vai trò: ${currentUser.role === 'admin' ? 'Quản trị viên' : 'Thành viên'} · Tham gia: ${new Date(currentUser.createdAt).toLocaleDateString('vi-VN')}`),
    h('section', { class: 'panel' }, h('h2', {}, 'Thông tin'), profile),
    h('section', { class: 'panel' }, h('h2', {}, 'Đổi mật khẩu'), pw)));
}

loadConfig().finally(route);
