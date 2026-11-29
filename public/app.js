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

// Dạng ngắn cho thẻ sản phẩm: không hiện giây.
function timeLeftShort(endTime) {
  const l = timeLeft(endTime);
  if (!l || l.ended) return l;
  const ms = new Date(endTime).getTime() - Date.now();
  const m = Math.max(1, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440);
  const hh = Math.floor((m % 1440) / 60);
  const text = d > 0 ? `${d} ngày ${hh} giờ` : hh > 0 ? `${hh} giờ ${m % 60} phút` : `${m} phút`;
  return { ...l, text };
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
  if (catSelect.value) params.set('category', catSelect.value);
  if (qviInput.checked) params.set('qvi', '1');
  navigate(`/search?${params}`);
});

let ticker = null;
function route() {
  clearInterval(ticker);
  closeLightbox();
  document.body.classList.remove('has-mobile-bar');
  const { pathname, search } = location;
  const m = pathname.match(/^\/item\/([^/]+)/);
  window.scrollTo(0, 0);
  renderUserMenu();
  renderCatnav(null);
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

// ---- Danh mục, header -----------------------------------------------------------
const CATEGORIES = [
  [25464, 'Đồ chơi, game', '🎮'], [23632, 'Điện tử, AV, máy ảnh', '📷'], [23336, 'Máy tính', '💻'],
  [23000, 'Thời trang', '👗'], [23140, 'Phụ kiện, đồng hồ', '⌚'], [20000, 'Đồ cổ, sưu tầm', '🏺'],
  [24242, 'Sở thích, văn hóa', '🎨'], [22152, 'Âm nhạc', '🎵'], [21600, 'Sách, tạp chí', '📚'],
  [24698, 'Thể thao, dã ngoại', '⛳'], [42177, 'Làm đẹp, sức khỏe', '💄'], [26318, 'Ô tô, xe máy', '🚗'],
];
const KEYWORDS = [
  ['ニンテンドースイッチ', 'Nintendo Switch'], ['ポケモンカード', 'Thẻ Pokémon'], ['セイコー 腕時計', 'Đồng hồ Seiko'],
  ['ガンプラ', 'Mô hình Gundam'], ['フィルムカメラ', 'Máy ảnh phim'], ['ルイヴィトン', 'Louis Vuitton'],
  ['レコード', 'Đĩa than'], ['釣り リール', 'Máy câu cá'], ['日本刀 鍔', 'Phụ kiện kiếm Nhật'], ['ゴルフクラブ', 'Gậy golf'],
];

const catSelect = document.getElementById('search-cat');
catSelect.append(...CATEGORIES.map(([id, name]) => h('option', { value: id }, name)));
const catnav = document.getElementById('catnav');

function renderCatnav(activeId) {
  setChildren(catnav,
    h('a', { href: '/', 'data-link': true, class: location.pathname === '/' ? 'active' : null }, 'Trang chủ'),
    CATEGORIES.map(([id, name]) =>
      h('a', { href: `/search?category=${id}`, 'data-link': true, class: String(activeId) === String(id) ? 'active' : null }, name)));
}

function renderRateBadge() {
  setChildren(document.getElementById('rate-badge'), 'Tỷ giá: 1 ¥ = ', h('b', {}, `${rate().toLocaleString('vi-VN')} ₫`));
}

const fmtCount = (n) => Number(n).toLocaleString('vi-VN');

// ---- Trang chủ ---------------------------------------------------------------
function catLink([id, name, icon]) {
  return h('a', { href: `/search?category=${id}`, 'data-link': true },
    h('span', { class: 'cat-icon', 'aria-hidden': 'true' }, icon), h('span', {}, name));
}

function miniCard(it) {
  return h('a', { class: 'card', href: `/item/${it.id}`, 'data-link': true },
    h('div', { class: 'card-img' }, it.image ? img(it.image) : null),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-title' }, it.title),
      h('div', { class: 'card-price' }, h('span', { class: 'price' }, yen(it.price)), h('div', { class: 'vnd' }, vnd(it.price)))));
}

function renderHome() {
  document.title = 'Đấu Giá Nhật – Xem Yahoo! Auctions bằng tiếng Việt';
  qInput.value = '';
  catSelect.value = '';
  renderCatnav(null);
  const recent = store.get('recent', []);
  const step = (n, text) => h('div', { class: 'step' }, h('b', {}, n), text);

  setChildren(app, h('div', { class: 'home' },
    h('aside', { class: 'side-cats', 'aria-label': 'Danh mục' }, h('h2', {}, 'Tìm theo danh mục'), CATEGORIES.map(catLink)),
    h('div', {},
      h('div', { class: 'cat-grid', style: 'margin-bottom:12px' }, CATEGORIES.map(catLink)),
      h('section', { class: 'welcome' },
        h('h1', {}, 'Săn hàng Yahoo! Auctions Nhật Bản bằng tiếng Việt'),
        h('p', {}, 'Tìm kiếm, xem toàn bộ ảnh và đọc mô tả sản phẩm đã được dịch tự động sang tiếng Việt, kèm giá quy đổi ra tiền Việt.'),
        h('div', { class: 'steps' },
          step('Bước 1', 'Gõ từ khóa tiếng Việt/Nhật, hoặc dán link sản phẩm Yahoo vào ô tìm kiếm.'),
          step('Bước 2', 'Xem ảnh, mô tả đã dịch, giá ¥ và ₫, thời gian còn lại.'),
          step('Bước 3', 'Bấm “Đấu giá trên Yahoo” hoặc gửi link cho dịch vụ mua hộ.'))),
      h('section', { class: 'section' },
        h('div', { class: 'section-head' }, h('h2', {}, 'Từ khóa phổ biến')),
        h('div', { class: 'chips' }, KEYWORDS.map(([ja, vi]) =>
          h('a', { class: 'chip', href: `/search?q=${encodeURIComponent(ja)}`, 'data-link': true }, vi, h('small', { lang: 'ja' }, ja))))),
      recent.length
        ? h('section', { class: 'section' },
            h('div', { class: 'section-head' },
              h('h2', {}, 'Đã xem gần đây'),
              h('button', { class: 'link-btn small', type: 'button', onclick: () => { store.set('recent', []); renderHome(); } }, 'Xóa lịch sử')),
            h('div', { class: 'hscroll' }, recent.map(miniCard)))
        : null)));
}

// ---- Tìm kiếm ----------------------------------------------------------------
const SORT_OPTIONS = [
  ['recommended', 'Đề xuất'], ['ending', 'Sắp kết thúc'], ['newest', 'Mới đăng'], ['price_asc', 'Giá thấp nhất'],
  ['price_desc', 'Giá cao nhất'], ['bids_desc', 'Nhiều lượt đấu giá'], ['buynow_asc', 'Giá mua ngay thấp'],
];
const isMobile = () => matchMedia('(max-width: 760px)').matches;
const viewMode = () => store.get('view', isMobile() ? 'list' : 'grid');

let searchSeq = 0;
async function renderSearch(params) {
  const seq = ++searchSeq;
  const q = params.get('q') || '';
  const category = params.get('category') || '';
  qInput.value = q;
  catSelect.value = CATEGORIES.some(([id]) => String(id) === category) ? category : '';
  if (params.get('qvi') === '1') qviInput.checked = true;
  renderCatnav(category);
  document.title = `${q || 'Danh mục'} – Đấu Giá Nhật`;

  setChildren(app, h('div', { class: 'results' },
    h('div', { class: 'skeleton hide-sm', style: 'height:420px' }),
    h('div', {},
      h('div', { class: 'skeleton loading-line', style: 'width:260px;height:22px' }),
      h('div', { class: 'skeleton', style: 'height:44px;margin:10px 0' }),
      h('div', { class: `grid${viewMode() === 'list' ? ' list' : ''}` },
        Array.from({ length: 8 }, () => h('div', { class: 'skeleton sk-card', style: viewMode() === 'list' ? 'height:120px;border-radius:0' : '' }))))));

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
  const without = (...keys) => {
    const p = new URLSearchParams(params);
    keys.forEach((k) => p.delete(k));
    p.delete('page');
    return `/search?${p}`;
  };

  // --- Cột bộ lọc ---
  const optionList = (key, options) => h('ul', { class: 'filter-list' }, options.map(([value, label]) =>
    h('li', {}, h('a', { href: setParam(key, value), 'data-link': true, class: (params.get(key) || '') === value ? 'active' : null }, label))));
  const curCatName = data.currentCategory?.nameVi || data.currentCategory?.name;
  const minIn = h('input', { type: 'number', min: 0, inputmode: 'numeric', placeholder: 'Từ ¥', value: params.get('min') || '', 'aria-label': 'Giá từ (¥)' });
  const maxIn = h('input', { type: 'number', min: 0, inputmode: 'numeric', placeholder: 'Đến ¥', value: params.get('max') || '', 'aria-label': 'Giá đến (¥)' });

  const backdrop = h('div', { class: 'drawer-backdrop', hidden: true });
  const sidebar = h('aside', { class: 'sidebar', id: 'filters', 'aria-label': 'Bộ lọc' },
    h('div', { class: 'sidebar-head' }, h('strong', {}, 'Bộ lọc'),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => closeDrawer() }, 'Đóng')),
    h('div', { class: 'filter' },
      h('h3', {}, 'Danh mục'),
      h('ul', { class: 'filter-list' },
        category ? h('li', {}, h('a', { class: 'back', href: setParam('category', ''), 'data-link': true }, '‹ Tất cả danh mục')) : null,
        category && curCatName ? h('li', {}, h('a', { class: 'active', href: `/search?${params}`, 'data-link': true }, curCatName)) : null,
        data.categories.map((c) => h('li', {},
          h('a', { href: setParam('category', c.id), 'data-link': true, title: c.name },
            h('span', {}, c.nameVi || c.name), c.count ? h('span', { class: 'count' }, fmtCount(c.count)) : null))))),
    h('div', { class: 'filter' }, h('h3', {}, 'Tình trạng'),
      optionList('condition', [['', 'Tất cả'], ['new', 'Hàng mới / chưa dùng'], ['used', 'Đã qua sử dụng']])),
    h('div', { class: 'filter' }, h('h3', {}, 'Hình thức bán'),
      optionList('type', [['', 'Tất cả'], ['auction', 'Đấu giá'], ['buynow', 'Mua ngay (giá cố định)']])),
    h('div', { class: 'filter' }, h('h3', {}, 'Khoảng giá (¥)'),
      h('form', { class: 'price-filter', onsubmit: (e) => {
        e.preventDefault();
        const p = new URLSearchParams(params);
        for (const [k, el] of [['min', minIn], ['max', maxIn]]) el.value ? p.set(k, el.value) : p.delete(k);
        p.delete('page');
        navigate(`/search?${p}`);
      } }, minIn, h('span', { class: 'muted' }, '–'), maxIn, h('button', { class: 'btn btn-sm btn-block', type: 'submit' }, 'Áp dụng'))));

  function openDrawer() {
    sidebar.classList.add('open');
    backdrop.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeDrawer() {
    sidebar.classList.remove('open');
    backdrop.hidden = true;
    document.body.style.overflow = '';
  }
  backdrop.addEventListener('click', closeDrawer);

  // --- Thanh công cụ ---
  const sort = params.get('sort') || 'recommended';
  const sortTabs = h('nav', { class: 'sort-tabs', 'aria-label': 'Sắp xếp' }, SORT_OPTIONS.map(([v, label]) =>
    h('a', { href: setParam('sort', v === 'recommended' ? '' : v), 'data-link': true, class: sort === v ? 'active' : null }, label)));
  const sortSelect = h('select', { class: 'sort-select', 'aria-label': 'Sắp xếp', onchange: (e) => navigate(setParam('sort', e.target.value === 'recommended' ? '' : e.target.value)) },
    SORT_OPTIONS.map(([v, label]) => h('option', { value: v, selected: sort === v }, `Sắp xếp: ${label}`)));
  const activeCount = ['condition', 'type', 'min', 'max', 'category'].filter((k) => params.get(k)).length;
  const filterBtn = h('button', { class: 'btn btn-sm filter-btn', type: 'button', onclick: openDrawer, 'aria-controls': 'filters' },
    '⚙ Bộ lọc', activeCount ? ` (${activeCount})` : '');

  const grid = h('div', { class: `grid${viewMode() === 'list' ? ' list' : ''}` }, data.items.map(productCard));
  const viewBtns = [['grid', '▦', 'Lưới'], ['list', '☰', 'Danh sách']].map(([mode, icon, label]) =>
    h('button', { type: 'button', title: label, 'aria-label': label, 'aria-pressed': String(viewMode() === mode), onclick: () => {
      store.set('view', mode);
      grid.classList.toggle('list', mode === 'list');
      viewBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === viewBtns[mode === 'grid' ? 0 : 1])));
    } }, icon, h('span', { class: 'hide-sm' }, ` ${label}`)));

  // --- Bộ lọc đang áp dụng ---
  const condLabel = { new: 'Hàng mới', used: 'Đã qua sử dụng' }[params.get('condition')];
  const typeLabel = { auction: 'Đấu giá', buynow: 'Mua ngay' }[params.get('type')];
  const priceLabel = params.get('min') || params.get('max')
    ? `Giá ${params.get('min') ? fmtCount(params.get('min')) : '0'} – ${params.get('max') ? fmtCount(params.get('max')) : '∞'} ¥` : null;
  const activeFilters = [
    category && curCatName ? h('a', { href: without('category'), 'data-link': true }, curCatName) : null,
    condLabel ? h('a', { href: without('condition'), 'data-link': true }, condLabel) : null,
    typeLabel ? h('a', { href: without('type'), 'data-link': true }, typeLabel) : null,
    priceLabel ? h('a', { href: without('min', 'max'), 'data-link': true }, priceLabel) : null,
  ].filter(Boolean);

  const heading = q
    ? [`“${q}”`, data.queryJa ? h('span', { class: 'muted small' }, ` (tìm bằng: ${data.queryJa})`) : null]
    : curCatName || 'Danh mục';

  const notice = data.translation?.error
    ? h('div', { class: 'notice' }, 'Không dịch được tiêu đề lúc này (', data.translation.error, '). Đang hiển thị bản gốc tiếng Nhật. ',
        h('a', { href: location.href, onclick: (e) => { e.preventDefault(); route(); } }, 'Thử dịch lại'))
    : null;

  setChildren(app, h('div', { class: 'results' },
    sidebar,
    h('div', {},
      h('div', { class: 'results-head' },
        h('h1', {}, heading),
        h('div', { class: 'sub' }, `${fmtCount(data.total)} sản phẩm · trang ${page}/${totalPages} · `,
          h('a', { href: data.sourceUrl, target: '_blank', rel: 'noopener' }, 'Xem trên Yahoo ↗'))),
      h('div', { class: 'toolbar' }, filterBtn, sortTabs, sortSelect, h('div', { class: 'view-toggle', role: 'group', 'aria-label': 'Kiểu hiển thị' }, viewBtns)),
      activeFilters.length ? h('div', { class: 'active-filters' }, activeFilters) : null,
      notice,
      data.items.length
        ? grid
        : h('div', { class: 'error-box' }, h('h2', {}, 'Không có sản phẩm nào'), h('p', { class: 'muted' }, 'Thử từ khóa khác, bỏ bớt bộ lọc, hoặc bật “Dịch từ khóa sang tiếng Nhật”.')),
      pager(page, totalPages, (p) => setParam('page', p)))),
  backdrop);
}

function pager(page, totalPages, hrefFor) {
  if (totalPages <= 1) return null;
  const nums = new Set([1, totalPages, page - 2, page - 1, page, page + 1, page + 2].filter((n) => n >= 1 && n <= totalPages));
  const sorted = [...nums].sort((a, b) => a - b);
  const items = [];
  if (page > 1) items.push(h('a', { href: hrefFor(page - 1), 'data-link': true, 'aria-label': 'Trang trước' }, '‹'));
  sorted.forEach((n, i) => {
    if (i && n - sorted[i - 1] > 1) items.push(h('span', { class: 'gap' }, '…'));
    items.push(n === page
      ? h('span', { class: 'current', 'aria-current': 'page' }, n)
      : h('a', { href: hrefFor(n), 'data-link': true }, n));
  });
  if (page < totalPages) items.push(h('a', { href: hrefFor(page + 1), 'data-link': true, 'aria-label': 'Trang sau' }, '›'));
  return h('nav', { class: 'pager', 'aria-label': 'Phân trang' }, items);
}

function cardBadges(it) {
  return [
    it.isNew ? h('span', { class: 'badge badge-new' }, 'Mới') : null,
    it.isFixedPrice ? h('span', { class: 'badge badge-buy' }, 'Mua ngay') : null,
    it.freeShipping ? h('span', { class: 'badge badge-ship' }, 'Free ship') : null,
    it.isStore ? h('span', { class: 'badge badge-store' }, 'Shop') : null,
  ];
}

function productCard(it) {
  const left = timeLeftShort(it.endTime);
  const title = it.titleVi || it.title;
  const showOrig = settings.showOriginal && it.titleVi && it.titleVi !== it.title;
  return h('a', { class: 'card', href: `/item/${it.id}`, 'data-link': true, title: it.title },
    h('div', { class: 'card-img' }, it.image ? img(it.image) : null, h('div', { class: 'badges' }, cardBadges(it))),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-title' }, title),
      showOrig ? h('div', { class: 'card-orig', lang: 'ja' }, it.title) : null,
      h('div', { class: 'card-price' },
        h('span', { class: 'lbl' }, it.isFixedPrice ? 'Giá' : 'Hiện tại'),
        h('span', { class: 'price' }, yen(it.price)),
        h('div', { class: 'vnd' }, vnd(it.price)),
        !it.isFixedPrice && it.buyNowPrice ? h('div', { class: 'card-sub' }, 'Mua ngay ', h('b', {}, yen(it.buyNowPrice))) : null),
      h('div', { class: 'card-badges-inline badges' }, cardBadges(it)),
      h('div', { class: 'card-meta' },
        h('span', {}, it.isFixedPrice ? (it.conditionVi || 'Giá cố định') : `${it.bids} lượt`),
        left ? h('span', { class: left.soon ? 'soon' : null }, left.ended ? 'Đã kết thúc' : `⏱ ${left.text}`) : null)));
}

// ---- Chi tiết sản phẩm -------------------------------------------------------
let itemSeq = 0;
async function renderItem(id) {
  const seq = ++itemSeq;
  renderCatnav(null);
  setChildren(app,
    h('div', { class: 'item-layout' },
      h('div', { class: 'skeleton', style: 'aspect-ratio:4/3' }),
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
  const topCat = item.categoryPath[0]?.id;
  renderCatnav(CATEGORIES.some(([cid]) => String(cid) === String(topCat)) ? topCat : null);
  const allImages = [...item.images.map((x) => x.url), ...item.descriptionImages.filter((u) => !item.images.some((x) => x.url === u))];

  const closed = item.status && item.status !== 'open';
  const isBuyNowOnly = item.buyNowPrice && item.buyNowPrice === item.price && item.bids === 0 && item.initPrice === item.price;
  const hasBuyNow = !!item.buyNowPrice && !isBuyNowOnly;

  // Đồng hồ đếm ngược (dùng ở khung giá và thanh dưới cùng trên điện thoại).
  const countdowns = [];
  const makeCountdown = () => {
    const l = timeLeft(item.endTime);
    const el = h('span', { class: `countdown${l?.soon ? ' soon' : ''}` }, closed ? 'Đã kết thúc' : l ? l.text : '—');
    countdowns.push(el);
    return el;
  };
  if (!closed) {
    ticker = setInterval(() => {
      const l = timeLeft(item.endTime);
      if (!l) return;
      countdowns.forEach((el) => {
        el.textContent = l.text;
        el.classList.toggle('soon', l.soon);
      });
    }, 1000);
  }

  const fact = (label, value, orig) =>
    value || value === 0
      ? h('tr', {}, h('th', {}, label), h('td', {}, value, orig && orig !== value ? h('span', { class: 'orig', lang: 'ja' }, orig) : null))
      : null;
  const shippingPayer = { seller: 'Người bán chịu (miễn phí ship nội địa)', winner: 'Người mua chịu' }[item.chargeForShipping] || item.chargeForShipping;

  const facts = h('table', { class: 'facts' }, h('tbody', {},
    fact('Tình trạng', vi.condition || item.condition, item.condition),
    fact('Thương hiệu', vi.brand || item.brand, item.brand),
    fact('Tên sản phẩm', vi.productName || item.productName, item.productName),
    fact('Số lượng', item.quantity),
    fact('Giá khởi điểm', isBuyNowOnly ? null : yen(item.initPrice)),
    fact('Lượt đấu giá', isBuyNowOnly ? null : `${item.bids} (${item.bidders} người)`),
    fact('Bắt đầu', formatDate(item.startTime)),
    fact('Kết thúc', formatDate(item.endTime)),
    fact('Tự động gia hạn', item.isAutomaticExtension ? 'Có' : 'Không'),
    fact('Kết thúc sớm', item.isEarlyClosing ? 'Có thể' : 'Không'),
    fact('Phí vận chuyển', shippingPayer),
    fact('Cách gửi hàng', item.shippingMethods.length ? item.shippingMethods.map((m, i) => vi.shippingMethods?.[i] || m).join(', ') : null, item.shippingMethods.join('、')),
    fact('Thời gian gửi', vi.shipSchedule || item.shipSchedule, item.shipSchedule),
    fact('Gửi từ', vi.location || item.seller.location, item.seller.location),
    fact('Gửi quốc tế', item.isWorldwideDelivery ? 'Có' : 'Không (cần dịch vụ mua hộ)'),
    fact('Lượt theo dõi', item.watchCount),
    fact('Mã sản phẩm', item.id),
  ));

  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Danh mục' },
    h('a', { href: '/', 'data-link': true }, 'Trang chủ'),
    item.categoryPath.map((c, i) => [' › ', h('a', { href: `/search?category=${c.id}`, 'data-link': true, title: c.name }, vi.categoryPath?.[i] || c.name)]));

  // --- Mô tả: bản dịch / song ngữ / bản gốc ---
  const descTranslated = vi.description;
  const modes = [];
  if (descTranslated) modes.push(['vi', 'Tiếng Việt'], ['both', 'Song ngữ']);
  modes.push(['orig', 'Bản gốc']);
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
  const modeBtns = modes.map(([kind, label], i) =>
    h('button', { type: 'button', 'aria-pressed': String(i === 0), onclick: (e) => {
      modeBtns.forEach((b) => b.setAttribute('aria-pressed', 'false'));
      e.currentTarget.setAttribute('aria-pressed', 'true');
      renderDesc(kind);
    } }, label));
  renderDesc(modes[0][0]);

  const descSection = h('div', {},
    h('div', { class: 'lang-switch', role: 'group', 'aria-label': 'Ngôn ngữ mô tả' }, modeBtns),
    descBody,
    item.descriptionImages.length
      ? h('div', { class: 'desc-images' }, item.descriptionImages.map((u) => img(u, { onclick: () => openLightbox(allImages, allImages.indexOf(u)) })))
      : null);
  const sections = [['desc', 'Mô tả sản phẩm', descSection], ['info', 'Thông tin chi tiết', facts]];
  const secBody = h('div', { class: 'sec-body' }, descSection);
  const secBtns = sections.map(([key, label, content], i) =>
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(i === 0), onclick: (e) => {
      secBtns.forEach((b) => b.setAttribute('aria-selected', 'false'));
      e.currentTarget.setAttribute('aria-selected', 'true');
      setChildren(secBody, content);
    } }, label));

  const translateNotice = item.translation?.error || (!descTranslated && item.descriptionText && settings.autoTranslate)
    ? h('div', { class: 'notice' },
        descTranslated && vi.title ? 'Một vài mục chưa dịch được' : 'Không dịch tự động được',
        ' (', item.translation?.error || 'lỗi dịch vụ dịch', '). ',
        h('a', { href: location.pathname, onclick: (e) => { e.preventDefault(); route(); } }, 'Thử dịch lại'),
        ', ',
        h('a', { href: googleTranslateLink(item.descriptionText), target: '_blank', rel: 'noopener' }, 'dịch mô tả bằng Google Dịch'),
        ' hoặc ', h('a', { href: translatedPageLink(item.id), target: '_blank', rel: 'noopener' }, 'mở trang gốc đã dịch'), '.')
    : null;

  const mainLabel = isBuyNowOnly ? 'Giá mua ngay' : closed ? 'Giá cuối' : 'Giá hiện tại';
  const bidLabel = closed ? 'Xem trên Yahoo ↗' : isBuyNowOnly ? 'Mua trên Yahoo ↗' : 'Đấu giá trên Yahoo ↗';

  const buybox = h('div', { class: 'buybox' },
    h('div', { class: 'item-head' },
      translateNotice,
      h('h1', { class: 'item-title' }, vi.title || item.title),
      vi.title && vi.title !== item.title ? h('p', { class: 'item-orig', lang: 'ja' }, item.title) : null),
    h('div', { class: 'panel' },
      h('div', { class: 'bb-badges badges' },
        closed ? h('span', { class: 'badge badge-closed' }, 'Đã kết thúc') : null,
        vi.condition || item.condition ? h('span', { class: 'badge' }, vi.condition || item.condition) : null,
        item.seller.isStore ? h('span', { class: 'badge badge-store' }, 'Cửa hàng') : null,
        item.chargeForShipping === 'seller' ? h('span', { class: 'badge badge-ship' }, 'Free ship nội địa') : null,
        item.isAutomaticExtension ? h('span', { class: 'badge' }, 'Tự động gia hạn') : null,
        item.isAdult ? h('span', { class: 'badge' }, '18+') : null),
      h('div', { class: 'bb-price' },
        h('div', { class: 'bb-row' },
          h('span', { class: 'bb-label' }, mainLabel),
          h('div', { class: 'bb-value' },
            h('div', { class: 'price' }, yen(item.price)),
            h('div', { class: 'vnd' }, vnd(item.price)),
            item.priceTaxIn && item.priceTaxIn !== item.price ? h('div', { class: 'tax' }, `Gồm thuế: ${yen(item.priceTaxIn)}`) : null)),
        hasBuyNow
          ? h('div', { class: 'bb-row' },
              h('span', { class: 'bb-label' }, 'Giá mua ngay'),
              h('div', { class: 'bb-value' }, h('div', { class: 'price sm' }, yen(item.buyNowPrice)), h('div', { class: 'vnd' }, vnd(item.buyNowPrice))))
          : null),
      h('div', { class: 'bb-stats' },
        isBuyNowOnly
          ? h('div', {}, h('div', { class: 'k' }, 'Số lượng'), h('div', { class: 'v' }, item.quantity))
          : h('div', {}, h('div', { class: 'k' }, 'Lượt đấu giá'), h('div', { class: 'v' }, item.bids, h('small', {}, ` (${item.bidders} người)`))),
        h('div', {}, h('div', { class: 'k' }, 'Thời gian còn lại'), h('div', { class: 'v' }, makeCountdown()))),
      h('div', { class: 'bb-actions' },
        h('a', { class: 'btn btn-bid btn-lg btn-block', href: item.url, target: '_blank', rel: 'noopener' }, bidLabel),
        hasBuyNow && !closed ? h('a', { class: 'btn btn-buy btn-lg btn-block', href: item.url, target: '_blank', rel: 'noopener' }, `Mua ngay ${yen(item.buyNowPrice)} ↗`) : null,
        h('div', { class: 'row' },
          h('a', { class: 'btn btn-sm', href: translatedPageLink(item.id), target: '_blank', rel: 'noopener' }, 'Trang gốc (Google dịch)'),
          h('button', { class: 'btn btn-sm', type: 'button', onclick: (e) => copyText(item.url, e.currentTarget) }, 'Sao chép link')),
        h('p', { class: 'bb-note' }, 'Đấu giá và thanh toán thực hiện trên Yahoo! Auctions hoặc qua dịch vụ mua hộ. Kết thúc: ', formatDate(item.endTime), '.'))),
    h('div', { class: 'panel seller-card' },
      h('h3', {}, 'Người bán'),
      h('div', { class: 'seller-name' },
        item.seller.url ? h('a', { href: item.seller.url, target: '_blank', rel: 'noopener' }, item.seller.name || item.seller.id) : item.seller.name,
        item.seller.isStore ? [' ', h('span', { class: 'badge badge-store' }, 'Cửa hàng')] : null),
      h('div', { class: 'seller-meta' },
        item.seller.goodRating ? `Đánh giá tốt ${item.seller.goodRating}` : null,
        item.seller.ratingCount ? ` · ${fmtCount(item.seller.ratingCount)} lượt` : null,
        vi.location || item.seller.location ? ` · Gửi từ ${vi.location || item.seller.location}` : null)));

  const mobileBar = h('div', { class: 'mobile-bar' },
    h('div', { class: 'mb-price' },
      h('div', { class: 'small muted' }, mainLabel, ' · ', makeCountdown()),
      h('span', { class: 'price' }, yen(item.price)), ' ', h('span', { class: 'vnd' }, vnd(item.price))),
    h('a', { class: 'btn btn-bid', href: item.url, target: '_blank', rel: 'noopener' }, closed ? 'Xem trên Yahoo' : isBuyNowOnly ? 'Mua trên Yahoo' : 'Đấu giá trên Yahoo'));
  document.body.classList.add('has-mobile-bar');

  setChildren(app,
    crumbs,
    h('div', { class: 'item-layout' }, gallery(item.images, allImages), buybox),
    h('div', { class: 'item-sections' }, h('div', { class: 'sec-tabs', role: 'tablist' }, secBtns), secBody),
    mobileBar,
  );
}

function gallery(images, allImages) {
  if (!images.length) {
    return h('div', { class: 'gallery' }, h('div', { class: 'gallery-main' }, h('span', { class: 'muted' }, 'Không có ảnh')));
  }
  let index = 0;

  // PC: ảnh lớn + ảnh nhỏ
  const main = img(images[0].url, { alt: 'Ảnh sản phẩm' });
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

  // Điện thoại: vuốt ngang
  const track = h('div', { class: 'swipe-track' },
    images.map((im, i) => img(im.url, { alt: `Ảnh ${i + 1}`, onclick: () => openLightbox(allImages, i) })));
  const swipeCount = h('span', { class: 'gallery-count' }, `1 / ${images.length}`);
  const dots = images.map((im, i) => h('button', { type: 'button', 'aria-label': `Ảnh ${i + 1}`, class: i === 0 ? 'active' : null,
    onclick: () => track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' }) }, img(im.thumb)));
  track.addEventListener('scroll', () => {
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    swipeCount.textContent = `${i + 1} / ${images.length}`;
    dots.forEach((d, k) => d.classList.toggle('active', k === i));
  }, { passive: true });

  return h('div', { class: 'gallery' },
    h('div', { class: 'gallery-desktop' },
      mainBox,
      images.length > 1 ? h('div', { class: 'thumbs' }, thumbs) : null,
      h('div', { class: 'gallery-actions' },
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openLightbox(allImages, index) }, `🔍 Xem ảnh lớn (${allImages.length})`),
        h('a', { class: 'btn btn-sm', href: proxied(images[0].url), target: '_blank', rel: 'noopener', onclick: (e) => { e.currentTarget.href = proxied(images[index].url); } }, 'Mở ảnh gốc ↗'))),
    h('div', { class: 'swipe' }, h('div', { style: 'position:relative' }, track, swipeCount), images.length > 1 ? h('div', { class: 'swipe-dots' }, dots) : null));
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
document.getElementById('settings-btn').addEventListener('click', openSettings);
function openSettings() {
  document.getElementById('rate-info').textContent = `${rate().toLocaleString('vi-VN')} ₫ / 1 ¥${serverConfig.jpyToVndUpdatedAt ? ` · cập nhật ${new Date(serverConfig.jpyToVndUpdatedAt).toLocaleString('vi-VN')}` : ''}`;
  showOrigIn.checked = settings.showOriginal;
  autoTrIn.checked = settings.autoTranslate;
  document.getElementById('provider-info').textContent = `Dịch vụ dịch trên máy chủ: ${serverConfig.translateProviders.join(' → ') || 'không có'}.`;
  dlg.showModal();
}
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
  renderRateBadge();
}

// ---- Tài khoản: menu, đăng nhập, đăng ký, trang cá nhân ---------------------------
const userMenu = document.getElementById('user-menu');

function renderUserMenu() {
  const here = encodeURIComponent(location.pathname + location.search);
  const onAuthPage = ['/login', '/register'].includes(location.pathname);
  const loginHref = onAuthPage ? '/login' : `/login?next=${here}`;
  const registerHref = onAuthPage ? '/register' : `/register?next=${here}`;
  const mobile = document.getElementById('m-actions');
  const gear = h('button', { class: 'link-btn', type: 'button', onclick: openSettings, 'aria-label': 'Cài đặt' }, '⚙︎');
  if (currentUser) {
    setChildren(userMenu,
      h('span', {}, 'Xin chào, ', h('a', { class: 'user-name', href: '/account', 'data-link': true, title: currentUser.email }, currentUser.name)),
      currentUser.role === 'admin' ? h('a', { href: '/admin' }, 'Quản trị') : null,
      h('button', { class: 'link-btn', type: 'button', onclick: logout }, 'Đăng xuất'));
    setChildren(mobile,
      currentUser.role === 'admin' ? h('a', { href: '/admin' }, 'Quản trị') : null,
      h('a', { href: '/account', 'data-link': true, class: 'user-name', title: currentUser.email }, '👤 ', currentUser.name),
      gear);
  } else {
    setChildren(userMenu,
      h('a', { href: loginHref, 'data-link': true }, 'Đăng nhập'),
      serverConfig.allowRegistration ? h('a', { href: registerHref, 'data-link': true }, 'Đăng ký') : null);
    setChildren(mobile, h('a', { href: loginHref, 'data-link': true }, 'Đăng nhập'), gear);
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
