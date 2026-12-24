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

// "Dịch từ khóa sang tiếng Nhật" luôn được tích sẵn mỗi lần mở website (không nhớ lựa chọn bỏ tích cũ).
const settings = { qvi: true };
try { localStorage.removeItem('dgn:qvi'); } catch { /* bỏ qua */ }
let serverConfig = { jpyToVnd: 170, translateProviders: [], allowRegistration: true, requireLogin: false };
let currentUser = null;
qviInput.checked = settings.qvi;
qviInput.addEventListener('change', () => { settings.qvi = qviInput.checked; });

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

// Hạn thanh toán đơn thắng: "⏰ Hạn thanh toán: 18:30 05/12 (còn 2 ngày 4 giờ)"; còn < 24 giờ tô đỏ; quá hạn báo rõ.
function payDueLine(b, { compact = false } = {}) {
  if (b.status !== 'won' || !b.payDueAt) return null;
  const due = new Date(b.payDueAt);
  const when = due.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
  const l = timeLeft(b.payDueAt);
  const overdue = !l || l.ended;
  const soon = !overdue && due.getTime() - Date.now() < 24 * 3600e3;
  return h('div', { class: `pay-due${overdue ? ' overdue' : soon ? ' soon' : ''}${compact ? ' compact' : ''}` },
    overdue ? `⚠️ Đã quá hạn thanh toán (${when}) – vui lòng thanh toán ngay, đơn có thể bị hủy và mất cọc.`
      : [`⏰ Hạn thanh toán: `, h('b', {}, when), ` (còn ${l.text})`]);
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
  return { text, ended: false, soon: ms < 3600 * 1000, urgent: ms < 10 * 60 * 1000, d, hh, mm, ss };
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
const seenImages = new Set();
function img(src, attrs = {}) {
  const el = h('img', { src, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', alt: '', ...attrs });
  attachImgFallback(el);
  // Hiện dần khi tải xong; ảnh đã hiện trước đó (bộ nhớ đệm) thì hiện ngay, không nháy khi trang tự cập nhật.
  el.classList.add('img-fade');
  if (seenImages.has(src)) el.classList.add('is-loaded', 'no-fade');
  const shown = () => { el.classList.add('is-loaded'); seenImages.add(src); };
  el.addEventListener('load', shown, { once: true });
  queueMicrotask(() => { if (el.complete && el.naturalWidth) shown(); });
  return el;
}
function attachImgFallback(el) {
  el.addEventListener('error', function onErr() {
    const src = el.getAttribute('src') || '';
    if (src.startsWith('/img?')) {
      el.removeEventListener('error', onErr);
      el.classList.add('broken', 'is-loaded');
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
  if (!res.ok) throw Object.assign(new Error(data?.error || `Lỗi ${res.status}`), { status: res.status, code: data?.code });
  // Có thay đổi (đặt giá, thanh toán, giỏ, đăng nhập…) -> bỏ dữ liệu riêng của tài khoản đã lưu đệm.
  if (opts.method && opts.method !== 'GET') {
    pageCache.dropUser();
    if (/^\/api\/(bids|intl|admin\/bids)/.test(url)) setTimeout(() => pollNotifications(), 200);
  }
  return data;
}

// ---- Bộ nhớ đệm dữ liệu trang -------------------------------------------------------
// Mở lại trang (bấm Back, quay lại từ Yahoo, tải lại) hiện ngay dữ liệu đã có, không chờ skeleton;
// đồng thời hỏi lại máy chủ ở nền và chỉ vẽ lại khi dữ liệu thật sự đổi. Lưu trong sessionStorage (theo tab).
const pageCache = (() => {
  const RULES = [
    [/^\/api\/(search\?|item\/[^/?]+$)/, 15 * 60e3, false],
    [/^\/api\/(pages\/|terms$|shipping-rates$|process$)/, 60 * 60e3, false],
    [/^\/api\/(bids(\?live=0)?|cart|journey)$/, 10 * 60e3, true],
  ];
  const PREFIX = 'pc:';
  const FRESH_MS = 15 * 1000; // mới hỏi máy chủ trong 15 giây -> không hỏi lại
  const MAX = 40;
  const mem = new Map();
  const ss = (() => { try { return window.sessionStorage; } catch { return null; } })();
  const rule = (url) => RULES.find(([re]) => re.test(url));
  const keyOf = (url, user) => `${user ? `u${currentUser?.id || 0}` : 'p'}|${url}`;
  function read(key) {
    if (mem.has(key)) return mem.get(key);
    try {
      const raw = ss?.getItem(PREFIX + key);
      if (raw) { const e = JSON.parse(raw); mem.set(key, e); return e; }
    } catch { /* bỏ qua */ }
    return null;
  }
  function write(key, e) {
    mem.delete(key);
    mem.set(key, e);
    while (mem.size > MAX) drop(mem.keys().next().value);
    for (let i = 0; i < 3; i++) {
      try { ss?.setItem(PREFIX + key, JSON.stringify(e)); return; } catch { trimStorage(); }
    }
  }
  function drop(key) {
    mem.delete(key);
    try { ss?.removeItem(PREFIX + key); } catch { /* bỏ qua */ }
  }
  function storedKeys() {
    const out = [];
    try { for (let i = 0; i < ss.length; i++) { const k = ss.key(i); if (k?.startsWith(PREFIX)) out.push(k.slice(PREFIX.length)); } } catch { /* bỏ qua */ }
    return out;
  }
  function trimStorage() {
    // Hết chỗ -> bỏ nửa số mục cũ nhất.
    const list = storedKeys().map((k) => [k, read(k)?.t || 0]).sort((a, b) => a[1] - b[1]);
    list.slice(0, Math.max(1, Math.ceil(list.length / 2))).forEach(([k]) => drop(k));
  }
  return {
    rule,
    // onChange(data): gọi khi dữ liệu mới từ máy chủ khác bản đã hiện.
    async get(url, onChange) {
      const r = rule(url);
      if (!r) return api(url);
      const key = keyOf(url, r[2]);
      const hit = read(key);
      const age = hit ? Date.now() - hit.t : Infinity;
      if (hit && age < r[1]) {
        if (age > FRESH_MS) {
          api(url).then((data) => {
            const s = JSON.stringify(data);
            write(key, { t: Date.now(), s });
            if (s !== hit.s) onChange?.(data);
          }).catch((err) => { if (err.status === 404 || err.status === 401) drop(key); });
        }
        return JSON.parse(hit.s);
      }
      const data = await api(url);
      write(key, { t: Date.now(), s: JSON.stringify(data) });
      return data;
    },
    has(url) {
      const r = rule(url);
      const hit = r && read(keyOf(url, r[2]));
      return !!hit && Date.now() - hit.t < r[1];
    },
    /** Hỏi lại máy chủ ngay (bỏ qua thời gian tươi); trả về true nếu dữ liệu khác bản đang lưu. */
    async refresh(url) {
      const r = rule(url);
      if (!r) return true;
      const key = keyOf(url, r[2]);
      const old = read(key);
      const data = await api(url);
      const s = JSON.stringify(data);
      write(key, { t: Date.now(), s });
      return !old || old.s !== s;
    },
    /** Dữ liệu riêng của tài khoản (đơn, giỏ…) hay dữ liệu chung (sản phẩm, tìm kiếm…). */
    isUserData(url) {
      return !!rule(url)?.[2];
    },
    dropUser() {
      for (const k of new Set([...mem.keys(), ...storedKeys()])) if (k.startsWith('u')) drop(k);
    },
  };
})();

// Dữ liệu đổi khi đang xem -> vẽ lại trang hiện tại, giữ nguyên vị trí cuộn,
// trừ khi khách đang gõ/chọn gì đó hoặc đang mở hộp thoại (để không làm mất thao tác).
const topProgress = (() => {
  const el = document.createElement('div');
  el.className = 'top-progress';
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  let n = 0;
  let t = null;
  return {
    start() { if (n++ === 0) { clearTimeout(t); t = setTimeout(() => el.classList.add('on'), 120); } },
    end() {
      if (n > 0 && --n === 0) {
        clearTimeout(t);
        if (el.classList.contains('on')) { el.classList.add('done'); t = setTimeout(() => el.classList.remove('on', 'done'), 300); }
      }
    },
  };
})();

function cachedApi(url) {
  const at = location.pathname + location.search;
  if (!pageCache.has(url)) {
    topProgress.start();
    const p = pageCache.get(url, null);
    p.finally(() => topProgress.end()).catch(() => {});
    return p;
  }
  return pageCache.get(url, () => {
    // Trang sản phẩm / tìm kiếm: KHÔNG vẽ lại cả trang khi dữ liệu Yahoo đổi chút ít (lượt theo dõi, giá trong danh sách…);
    // giá & thời gian trên trang sản phẩm đã tự cập nhật tại chỗ. Bản mới được lưu cho lần mở sau.
    if (!pageCache.isUserData(url)) return;
    if (location.pathname + location.search !== at) return;
    if (!canSoftRefresh()) return;
    route({ soft: true });
  });
}
// Được tự vẽ lại trang không: không khi khách đang gõ/chọn, đã sửa ô nhập, hoặc đang mở hộp thoại.
function canSoftRefresh() {
  const a = document.activeElement;
  // Popup thông báo (chỉ để đọc) không chặn: trang phía sau vẫn cập nhật. Hộp có nhập liệu (đổi giá, nạp tiền…) thì chờ.
  if (document.querySelector('dialog[open]:not(.notice-dialog)') || (a && a !== document.body && app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return false;
  return !appEdited;
}
// Khách đã gõ/chọn trên trang hiện tại -> không tự vẽ lại trang.
let appEdited = false;
app.addEventListener('input', () => { appEdited = true; });
app.addEventListener('change', () => { appEdited = true; });


// ---- Đã xem gần đây ------------------------------------------------------------
function rememberItem(item) {
  const list = store.get('recent', []).filter((x) => x.id !== item.id);
  list.unshift({
    id: item.id,
    title: item.vi?.title || item.title,
    image: item.images[0]?.thumb || null,
    price: taxedPrice(item),
  });
  store.set('recent', list.slice(0, 12));
}

// ---- Điều hướng ---------------------------------------------------------------
// Mỗi mục lịch sử có một mã (history.state.k) để nhớ vị trí cuộn: bấm Back trở lại đúng chỗ đang xem.
try { history.scrollRestoration = 'manual'; } catch { /* trình duyệt cũ */ }
const newNavKey = () => Math.random().toString(36).slice(2, 10);
let navKey = history.state?.k || newNavKey();
if (!history.state?.k) history.replaceState({ ...(history.state || {}), k: navKey }, '');
const scrollPos = (() => { try { return JSON.parse(sessionStorage.getItem('dgn:scroll') || '{}'); } catch { return {}; } })();
function saveScroll() {
  scrollPos[navKey] = Math.round(window.scrollY);
  const keys = Object.keys(scrollPos);
  if (keys.length > 60) keys.slice(0, keys.length - 60).forEach((k) => delete scrollPos[k]);
  try { sessionStorage.setItem('dgn:scroll', JSON.stringify(scrollPos)); } catch { /* bỏ qua */ }
}
window.addEventListener('pagehide', saveScroll);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveScroll(); });

function navigate(url, { replace = false } = {}) {
  saveScroll();
  if (replace) history.replaceState({ k: navKey }, '', url);
  else {
    navKey = newNavKey();
    history.pushState({ k: navKey }, '', url);
  }
  route();
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', () => {
  saveScroll(); // vị trí của trang vừa rời đi
  navKey = history.state?.k || newNavKey();
  if (!history.state?.k) history.replaceState({ ...(history.state || {}), k: navKey }, '');
  route({ restore: true });
});

// ---- Dịch từ khóa sang tiếng Nhật ngay trên trình duyệt của khách ------------------------
// Gọi Google Dịch trực tiếp từ trình duyệt (IP của khách), tránh việc Google chặn IP máy chủ.
// Không được thì để máy chủ tự dịch (qvi=1).
const HAS_JA = /[\u3040-\u30ff\u3400-\u9fff]/;
const jaCache = store.get('qjaCache', {});
async function googleToJa(text) {
  const key = text.toLowerCase();
  if (jaCache[key]) return jaCache[key];
  const url = 'https://translate.googleapis.com/translate_a/single?' +
    new URLSearchParams({ client: 'gtx', sl: 'auto', tl: 'ja', dt: 't', q: text });
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const ja = (Array.isArray(data?.[0]) ? data[0].map((seg) => seg?.[0] ?? '').join('') : '').trim();
  if (!ja) throw new Error('Google không trả bản dịch');
  const keys = Object.keys(jaCache);
  if (keys.length > 200) delete jaCache[keys[0]];
  jaCache[key] = ja;
  store.set('qjaCache', jaCache);
  return ja;
}

// ---- Từ điển từ khóa mua hàng Việt -> Nhật (chính xác hơn Google Dịch với từ ngắn) ----------------
// Khóa viết không dấu, chữ thường. Cụm dài được ưu tiên trước.
// Khóa viết có dấu (hiện trong gợi ý); khi so khớp sẽ bỏ dấu. Cụm dài được ưu tiên trước.
const VI_JA_RAW = {
  'máy ảnh film': 'フィルムカメラ', 'máy ảnh cơ': 'フィルムカメラ', 'máy ảnh': 'カメラ', 'ống kính': 'レンズ', 'máy quay': 'ビデオカメラ',
  'ống nhòm': '双眼鏡', 'đồng hồ cơ': '機械式 腕時計', 'đồng hồ nam': '腕時計 メンズ', 'đồng hồ nữ': '腕時計 レディース', 'đồng hồ': '腕時計',
  'túi xách': 'バッグ', 'balo': 'リュック', 'ba lô': 'リュック', 'vali': 'スーツケース', 'ví da': '財布 レザー', 'ví': '財布',
  'giày thể thao': 'スニーカー', 'giày': '靴', 'dép': 'サンダル', 'áo khoác': 'ジャケット', 'áo len': 'ニット', 'áo sơ mi': 'シャツ',
  'quần jean': 'ジーンズ', 'váy': 'ワンピース', 'kimono': '着物', 'mũ': '帽子', 'kính râm': 'サングラス', 'kính mắt': 'メガネ',
  'nhẫn': 'リング', 'dây chuyền': 'ネックレス', 'bông tai': 'ピアス', 'vòng tay': 'ブレスレット', 'nước hoa': '香水', 'mỹ phẩm': 'コスメ',
  'đồ chơi': 'おもちゃ', 'mô hình': 'フィギュア', 'figure': 'フィギュア', 'xe mô hình': 'ミニカー', 'gấu bông': 'ぬいぐるみ', 'búp bê': '人形',
  'thẻ pokemon': 'ポケモンカード', 'thẻ bài': 'トレーディングカード', 'máy chơi game': 'ゲーム機', 'tay cầm': 'コントローラー', 'băng đĩa game': 'ゲームソフト',
  'tai nghe chụp tai': 'ヘッドホン', 'tai nghe': 'イヤホン', 'loa': 'スピーカー', 'âm ly': 'アンプ', 'đĩa than': 'レコード', 'máy nghe nhạc': 'オーディオ',
  'đàn guitar': 'ギター', 'đàn piano': 'ピアノ', 'đàn organ': 'キーボード', 'điện thoại': 'スマートフォン', 'máy tính bảng': 'タブレット',
  'laptop': 'ノートパソコン', 'máy tính': 'パソコン', 'bàn phím': 'キーボード', 'chuột': 'マウス', 'màn hình': 'モニター',
  'bộ gậy golf': 'ゴルフクラブセット', 'gậy golf': 'ゴルフクラブ', 'cần câu': '釣り竿', 'máy câu': 'リール', 'xe đạp': '自転車',
  'xe máy': 'バイク', 'phụ tùng': 'パーツ', 'mũ bảo hiểm': 'ヘルメット', 'lều': 'テント', 'đồ cắm trại': 'キャンプ用品',
  'nồi cơm điện': '炊飯器', 'nồi': '鍋', 'dao': '包丁', 'chén trà': '茶碗', 'ấm trà': '急須', 'bộ ấm chén': '茶器',
  'gốm': '陶器', 'sứ': '磁器', 'kiếm nhật': '日本刀', 'bonsai': '盆栽', 'đồ cổ': '骨董品', 'tranh': '絵画', 'tượng phật': '仏像',
  'sách': '本', 'truyện tranh': '漫画', 'tem': '切手', 'tiền xu': '古銭', 'đồng xu': 'コイン', 'máy khâu': 'ミシン', 'quạt': '扇風機',
  'hàng mới': '新品', 'mới': '新品', 'chưa dùng': '未使用', 'cũ': '中古', 'chính hãng': '正規品', 'nam': 'メンズ', 'nữ': 'レディース', 'trẻ em': 'キッズ',
};
const unaccentEarly = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const VI_JA = Object.fromEntries(Object.entries(VI_JA_RAW).map(([k, v]) => [unaccentEarly(k), v]));
const VI_LABEL = Object.fromEntries(Object.keys(VI_JA_RAW).map((k) => [unaccentEarly(k), k]));
const VI_KEYS = Object.keys(VI_JA).sort((a, b) => b.split(' ').length - a.split(' ').length || b.length - a.length);
const unaccent = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const HAS_VI = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
/**
 * Dịch bằng từ điển: thay các cụm có trong từ điển; giữ nguyên chữ Latin (tên hãng, mã máy: Seiko, PS5, A7III…).
 * Trả về chuỗi tiếng Nhật nếu dịch được hết phần tiếng Việt, ngược lại null (để Google Dịch lo).
 */
function dictToJa(text) {
  const words = unaccent(text).split(/\s+/).filter(Boolean);
  const orig = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length !== orig.length) return null;
  const out = [];
  let hit = false;
  for (let i = 0; i < words.length;) {
    const key = VI_KEYS.find((k) => {
      const kw = k.split(' ');
      return kw.every((w, j) => words[i + j] === w);
    });
    if (key) {
      out.push(VI_JA[key]);
      i += key.split(' ').length;
      hit = true;
    } else {
      if (HAS_VI.test(orig[i])) return null; // còn chữ tiếng Việt không có trong từ điển
      out.push(orig[i]); // tên hãng, model… giữ nguyên
      i += 1;
    }
  }
  return hit ? out.join(' ') : null;
}

// ---- Lịch sử & gợi ý khi gõ ---------------------------------------------------------------------
const POPULAR = ['Thẻ Pokemon', 'Nintendo Switch', 'Đồng hồ Seiko', 'Máy ảnh film', 'Ống kính Canon', 'Gậy golf', 'Mô hình Gundam', 'Túi xách Coach', 'Đồng hồ Casio G-Shock', 'Cần câu'];
const recentSearches = () => store.get('recentSearches', []);
function rememberSearch(q) {
  const list = [q, ...recentSearches().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  store.set('recentSearches', list);
}
const suggestBox = h('div', { class: 'suggest', id: 'q-suggest', role: 'listbox', hidden: true });
qInput.setAttribute('role', 'combobox');
qInput.setAttribute('aria-autocomplete', 'list');
qInput.setAttribute('aria-controls', 'q-suggest');
qInput.setAttribute('aria-expanded', 'false');
form.querySelector('.searchbox-row').after(suggestBox);
let suggestIdx = -1;
function suggestItems() {
  const typed = qInput.value.trim();
  const nq = unaccent(typed);
  const items = [];
  const recent = recentSearches().filter((x) => !nq || unaccent(x).includes(nq)).slice(0, nq ? 4 : 6);
  recent.forEach((x) => items.push({ kind: 'recent', text: x }));
  if (nq.length >= 2) {
    const seen = new Set(items.map((x) => unaccent(x.text)));
    VI_KEYS.filter((k) => k.startsWith(nq) || k.includes(` ${nq}`)).slice(0, 6).forEach((k) => {
      if (!seen.has(k)) items.push({ kind: 'dict', text: VI_LABEL[k] || k, ja: VI_JA[k] });
    });
    const ja = dictToJa(typed);
    if (ja && !items.some((x) => x.kind === 'dict' && unaccent(x.text) === nq)) items.unshift({ kind: 'dict', text: typed, ja });
  } else if (!nq) {
    POPULAR.filter((x) => !recent.some((r) => r.toLowerCase() === x.toLowerCase())).slice(0, 8 - recent.length).forEach((x) => items.push({ kind: 'popular', text: x }));
  }
  return items.slice(0, 9);
}
function renderSuggest() {
  const items = suggestItems();
  suggestIdx = -1;
  if (!items.length || document.activeElement !== qInput) return hideSuggest();
  setChildren(suggestBox,
    items.map((it, i) => h('div', { class: `suggest-item s-${it.kind}`, role: 'option', id: `sg-${i}`, 'data-i': i,
      onmousedown: (e) => { e.preventDefault(); pickSuggest(it); } },
    h('span', { class: 'sg-ico', 'aria-hidden': 'true' }, { recent: '🕘', dict: '🇯🇵', popular: '🔥' }[it.kind]),
    h('span', { class: 'sg-text' }, it.text),
    it.ja ? h('span', { class: 'sg-ja', lang: 'ja' }, it.ja) : null,
    it.kind === 'recent' ? h('button', { class: 'sg-del', type: 'button', title: 'Xóa khỏi lịch sử', 'aria-label': 'Xóa khỏi lịch sử',
      onmousedown: (e) => {
        e.preventDefault();
        e.stopPropagation();
        store.set('recentSearches', recentSearches().filter((x) => x !== it.text));
        renderSuggest();
      } }, '×') : null)),
    !qInput.value.trim() && recentSearches().length ? h('button', { class: 'sg-clear', type: 'button', onmousedown: (e) => {
      e.preventDefault();
      store.set('recentSearches', []);
      renderSuggest();
    } }, 'Xóa lịch sử tìm kiếm') : null);
  const row = form.querySelector('.searchbox-row');
  suggestBox.style.top = `${row.offsetTop + row.offsetHeight}px`; // ngay dưới ô tìm kiếm
  suggestBox.hidden = false;
  qInput.setAttribute('aria-expanded', 'true');
}
function hideSuggest() {
  suggestBox.hidden = true;
  suggestIdx = -1;
  qInput.setAttribute('aria-expanded', 'false');
  qInput.removeAttribute('aria-activedescendant');
}
function pickSuggest(it) {
  qInput.value = it.text;
  hideSuggest();
  form.requestSubmit();
}
qInput.setAttribute('autocomplete', 'off');
qInput.addEventListener('focus', renderSuggest);
qInput.addEventListener('input', renderSuggest);
qInput.addEventListener('blur', () => setTimeout(hideSuggest, 120));
qInput.addEventListener('keydown', (e) => {
  if (suggestBox.hidden) return;
  const opts = [...suggestBox.querySelectorAll('.suggest-item')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    // Vòng: -1 (ô nhập) -> 0 … n-1 -> -1
    if (e.key === 'ArrowDown') suggestIdx = suggestIdx + 1 >= opts.length ? -1 : suggestIdx + 1;
    else suggestIdx = suggestIdx - 1 < -1 ? opts.length - 1 : suggestIdx - 1;
    opts.forEach((o, i) => o.classList.toggle('on', i === suggestIdx));
    if (suggestIdx >= 0) {
      qInput.setAttribute('aria-activedescendant', opts[suggestIdx].id);
      opts[suggestIdx].scrollIntoView({ block: 'nearest' });
    } else qInput.removeAttribute('aria-activedescendant');
  } else if (e.key === 'Enter' && suggestIdx >= 0) {
    e.preventDefault();
    pickSuggest(suggestItems()[suggestIdx]);
  } else if (e.key === 'Escape') {
    hideSuggest();
  }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideSuggest();
  const q = qInput.value.trim();
  if (!q) return qInput.focus();
  const params = new URLSearchParams({ q });
  if (marketMode === 'fm') params.set('market', 'fm');
  if (catSelect.value) params.set('category', catSelect.value);
  const directId = /auction\/|aID=|paypayfleamarket|^fm-/i.test(q) || /^[a-z]?\d{9,11}$/i.test(q);
  if (!directId) rememberSearch(q);
  if (qviInput?.checked && !directId && !HAS_JA.test(q)) {
    const btn = form.querySelector('.search-btn');
    btn.disabled = true;
    form.classList.add('translating');
    try {
      // Từ điển trước (từ thông dụng, tên hãng giữ nguyên), không có mới hỏi Google Dịch.
      const fromDict = dictToJa(q);
      params.set('qja', fromDict || await googleToJa(q));
      if (fromDict) params.set('qjaBy', 'dict');
    } catch {
      params.set('qvi', '1'); // để máy chủ thử dịch
    } finally {
      btn.disabled = false;
      form.classList.remove('translating');
    }
  }
  navigate(`/search?${params}`);
});

let ticker = null;
// Cuộn tới vị trí đã lưu; trang chưa đủ dài (ảnh đang tải) thì thử lại trong ~1,5 giây.
let scrollJob = 0;
function restoreScroll(y) {
  const job = ++scrollJob;
  const t0 = performance.now();
  const step = () => {
    if (job !== scrollJob) return;
    window.scrollTo(0, y);
    if (Math.abs(window.scrollY - y) > 2 && performance.now() - t0 < 1500) requestAnimationFrame(step);
  };
  step();
  // Khách tự cuộn trong lúc chờ -> thôi.
  const stop = () => { scrollJob++; };
  window.addEventListener('wheel', stop, { once: true, passive: true });
  window.addEventListener('touchstart', stop, { once: true, passive: true });
}

function route(opts = {}) {
  if (opts instanceof Event) opts = {};
  const y = opts.soft ? window.scrollY : opts.restore ? scrollPos[navKey] || 0 : 0;
  scrollJob++;
  if (!opts.soft) appEdited = false;
  const done = renderRoute(opts);
  if (opts.soft || opts.restore) Promise.resolve(done).finally(() => { if (y > 0) restoreScroll(y); });
  return done;
}

// Trang Đơn có đơn đang đấu: tự làm mới giá mỗi 3 phút (giữ vị trí cuộn, không làm phiền khi đang thao tác).
const ORDER_SYNC_MS = 3 * 60 * 1000;
let nearEndTimer = null;
function scheduleNearEndRefresh(endTimes, urls) {
  clearTimeout(nearEndTimer);
  if (!endTimes.length) return;
  const at = location.pathname; // đổi tab (?tab=…) vẫn tiếp tục tự làm mới
  const run = async () => {
    if (location.pathname !== at) return;
    if (document.hidden || !canSoftRefresh()) {
      nearEndTimer = setTimeout(run, 5000);
      return;
    }
    // Hỏi lại máy chủ; chỉ vẽ lại khi giá / trạng thái thật sự đổi (không đổi thì trang đứng yên, không nháy).
    let changed = false;
    for (const u of urls) changed = (await pageCache.refresh(u).catch(() => false)) || changed;
    if (location.pathname !== at) return;
    if (changed && canSoftRefresh()) route({ soft: true });
    else nearEndTimer = setTimeout(run, ORDER_SYNC_MS);
  };
  nearEndTimer = setTimeout(run, ORDER_SYNC_MS);
}

// Hiệu ứng vào trang: nội dung mới hiện dần (180ms). Không chạy khi tự cập nhật ngầm (soft) để trang không nháy.
function playPageEnter() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  app.classList.remove('page-enter');
  void app.offsetWidth; // chạy lại hiệu ứng
  app.classList.add('page-enter');
}

function renderRoute(opts) {
  if (!opts?.soft) playPageEnter();
  clearInterval(ticker);
  clearInterval(liveTimer);
  clearTimeout(nearEndTimer);
  closeLightbox();
  document.body.classList.remove('has-mobile-bar');
  const { pathname, search } = location;
  const m = pathname.match(/^\/item\/([^/]+)/);
  if (!opts.soft && !opts.restore) window.scrollTo(0, 0);
  renderUserMenu();
  applyMarket();
  renderCatnav(null);
  if (pathname === '/login') return renderLogin(new URLSearchParams(search));
  if (pathname === '/forgot-password') return renderForgot(new URLSearchParams(search));
  if (pathname === '/reset-password') return renderReset(new URLSearchParams(search));
  if (pathname === '/register') return renderRegister(new URLSearchParams(search));
  if (pathname === '/account') return renderAccount();
  if (pathname === '/terms') return renderTerms();
  if (pathname === '/cart') return renderCart();
  if (pathname === '/shipping') return renderShipping();
  if (pathname === '/process') return renderProcess();
  if (LANDING_SLUGS.includes(pathname.slice(1))) return renderLanding(pathname.slice(1));
  if (pathname === '/orders') return renderOrders();
  if (serverConfig.requireLogin && !currentUser) {
    return navigate(`/login?next=${encodeURIComponent(pathname + search)}`, { replace: true });
  }
  // Khách chưa đăng nhập bấm vào sản phẩm -> chuyển thẳng tới trang đăng ký (đăng ký xong quay lại đúng sản phẩm).
  if (m && !currentUser && serverConfig.requireLoginItem) {
    const nextUrl = encodeURIComponent(pathname + search);
    return navigate(serverConfig.allowRegistration !== false ? `/register?next=${nextUrl}` : `/login?next=${nextUrl}`, { replace: true });
  }
  if (m) return renderItem(decodeURIComponent(m[1]));
  if (pathname === '/search') {
    const sp = new URLSearchParams(search);
    if (sp.get('market') === 'fm' && !serverConfig.fleamaEnabled) { sp.delete('market'); sp.delete('category'); return navigate(`/search?${sp}`, { replace: true }); }
    return renderSearch(sp);
  }
  if (pathname === '/fm') return serverConfig.fleamaEnabled ? renderFmHome() : navigate('/', { replace: true });
  return renderHome();
}

// ---- Danh mục, header -----------------------------------------------------------
const CATEGORIES = [
  [25464, 'Đồ chơi, game', '🎮'], [23632, 'Điện tử, AV, máy ảnh', '📷'], [23336, 'Máy tính', '💻'],
  [23000, 'Thời trang', '👗'], [23140, 'Phụ kiện, đồng hồ', '⌚'], [20000, 'Đồ cổ, sưu tầm', '🏺'],
  [24242, 'Sở thích, văn hóa', '🎨'], [22152, 'Âm nhạc', '🎵'], [21600, 'Sách, tạp chí', '📚'],
  [24698, 'Thể thao, dã ngoại', '⛳'], [42177, 'Làm đẹp, sức khỏe', '💄'], [26318, 'Ô tô, xe máy', '🚗'],
];

// Nhánh 2: Yahoo!フリマ (chợ đồ cũ giá cố định) – mã danh mục riêng, khác Yahoo! Auctions.
const FM_CATEGORIES = [
  [13457, 'Thời trang', '👗'], [2511, 'Game, đồ chơi', '🎮'], [2502, 'Điện thoại, máy tính', '📱'], [2504, 'TV, âm thanh, máy ảnh', '📷'],
  [2505, 'Điện gia dụng', '🔌'], [2510, 'Nhạc cụ, sưu tầm', '🎸'], [2501, 'Mỹ phẩm, làm đẹp', '💄'], [10002, 'Sách, truyện tranh', '📚'],
  [2516, 'CD, đĩa nhạc, vé', '💿'], [2517, 'DVD, phim', '📀'], [2512, 'Thể thao', '⚽'], [2513, 'Dã ngoại, câu cá', '🎣'],
  [2497, 'Mẹ và bé', '🍼'], [2506, 'Nội thất', '🛋️'], [2508, 'Bếp, đồ dùng', '🍳'], [2503, 'DIY, dụng cụ', '🔧'],
  [2514, 'Ô tô, xe máy, xe đạp', '🚲'], [2509, 'Thú cưng', '🐾'],
];
const catSelect = document.getElementById('search-cat');
const catnav = document.getElementById('catnav');
const marketSwitch = document.getElementById('market-switch');
const isFmId = (id) => String(id || '').startsWith('fm-');
const routeIsFm = () => {
  const { pathname, search } = location;
  return pathname === '/fm' || /^\/item\/fm-/.test(pathname) || (pathname === '/search' && new URLSearchParams(search).get('market') === 'fm');
};
let marketMode = null;
const marketCats = () => (marketMode === 'fm' ? FM_CATEGORIES : CATEGORIES);
const searchHref = (params) => `/search?${new URLSearchParams(marketMode === 'fm' ? { market: 'fm', ...params } : params)}`;
// Đổi nhánh theo trang đang xem: danh mục, ô tìm kiếm, nút chuyển nhánh (đối diện logo).
function applyMarket() {
  // Trang không thuộc nhánh nào (Đơn, Ví, Giỏ…) giữ nguyên nhánh khách đang dùng.
  const neutral = !['/', '/fm', '/search'].includes(location.pathname) && !location.pathname.startsWith('/item/');
  const next = !serverConfig.fleamaEnabled ? 'auction' : neutral && marketMode ? marketMode : routeIsFm() ? 'fm' : 'auction';
  marketSwitch.hidden = !serverConfig.fleamaEnabled; // Yahoo!フリマ tạm ẩn: không hiện nút chuyển nhánh
  if (next === marketMode) return;
  marketMode = next;
  const fm = next === 'fm';
  document.body.classList.toggle('market-fm', fm);
  setChildren(catSelect, h('option', { value: '' }, 'Tất cả danh mục'), marketCats().map(([id, name]) => h('option', { value: id }, name)));
  qInput.placeholder = fm ? 'Tìm trên Yahoo!フリマ: từ khóa hoặc link…' : (matchMedia('(max-width: 760px)').matches ? 'Gõ tiếng Việt hoặc dán link' : 'Gõ tiếng Việt, ví dụ: máy ảnh cũ – hoặc dán link Yahoo');
  marketSwitch.href = fm ? '/' : '/fm';
  marketSwitch.setAttribute('aria-label', fm ? 'Chuyển sang Đấu giá Yahoo' : 'Chuyển sang Yahoo!フリマ');
  marketSwitch.title = fm ? 'Đang ở Yahoo!フリマ (giá cố định) – bấm để về Đấu giá Yahoo' : 'Đang ở Đấu giá Yahoo – bấm để sang Yahoo!フリマ (đồ cũ giá cố định)';
  setChildren(marketSwitch,
    h('span', { class: `ms-ico ${fm ? 'ms-auc' : 'ms-fm'}`, 'aria-hidden': 'true' }, fm ? '🔨' : 'フリマ'),
    h('span', { class: 'ms-text' }, h('small', {}, 'Chuyển sang'), h('b', {}, fm ? 'Đấu giá' : 'フリマ')));
}

function renderCatnav(activeId) {
  if (marketMode === 'fm') {
    return setChildren(catnav,
      h('a', { href: '/fm', 'data-link': true, class: location.pathname === '/fm' ? 'active' : null }, 'フリマ'),
      FM_CATEGORIES.slice(0, 12).map(([id, name]) =>
        h('a', { href: searchHref({ category: id }), 'data-link': true, class: String(activeId) === String(id) ? 'active' : null }, name)),
      h('a', { href: '/process', 'data-link': true, class: 'catnav-ship' }, '📋 Quy trình'),
      h('a', { href: '/shipping', 'data-link': true, class: 'catnav-ship' }, '🚚 Bảng giá ship Nhật–Việt'));
  }
  // Menu chính (theo thiết kế mới): Trang chủ · Đang đấu giá · Mua ngay · Cách mua hàng · Bảng giá ship.
  // "Đang đấu giá" / "Mua ngay": giữ từ khóa / danh mục đang xem; chưa có thì mở danh mục mặc định.
  const sp = new URLSearchParams(location.search);
  const onSearch = location.pathname === '/search';
  const typeHref = (type) => {
    const p = new URLSearchParams();
    if (onSearch && (sp.get('q') || sp.get('category'))) {
      for (const k of ['q', 'qja', 'category', 'condition', 'min', 'max']) if (sp.get(k)) p.set(k, sp.get(k));
    } else p.set('category', String(activeId || DEFAULT_CAT));
    p.set('type', type);
    if (type === 'auction' && !p.get('q')) p.set('sort', 'ending');
    return `/search?${p}`;
  };
  const curType = onSearch ? sp.get('type') : null;
  const item = (href, label, on) => h('a', { href, 'data-link': true, class: on ? 'active' : null, 'aria-current': on ? 'page' : null }, label);
  setChildren(catnav,
    item('/', 'Trang chủ', location.pathname === '/'),
    item(typeHref('auction'), 'Đang đấu giá', curType === 'auction' || (location.pathname.startsWith('/item/') && !lastItemFixed)),
    item(typeHref('buynow'), 'Mua ngay', curType === 'buynow' || (location.pathname.startsWith('/item/') && lastItemFixed)),
    item('/process', 'Cách mua hàng', location.pathname === '/process'),
    item('/shipping', 'Bảng giá ship', location.pathname === '/shipping'));
  renderTabbar();
}
const DEFAULT_CAT = 23632; // Điện tử, AV, máy ảnh
let lastItemFixed = false; // trang sản phẩm đang xem là hàng "Mua ngay" (để tô menu)

// Thanh tab dưới cùng trên điện thoại: Trang chủ · Tìm hàng · Đơn · Ví.
function renderTabbar() {
  const bar = document.getElementById('tabbar');
  if (!bar) return;
  const path = location.pathname;
  const ico = (d) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = d; // đường vẽ tĩnh
    return svg;
  };
  const tab = (href, label, icon, on, extra) => h('a', { href, 'data-link': true, class: on ? 'active' : null, 'aria-current': on ? 'page' : null, onclick: extra }, ico(icon), h('span', {}, label));
  const open = Number(currentUser?.openOrders) || 0;
  const orders = tab('/orders', 'Đơn', '<path d="M12 3 3 7.5v9L12 21l9-4.5v-9z M3 7.5 12 12l9-4.5 M12 12v9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>', path === '/orders');
  if (open > 0) orders.append(h('i', { class: 'tab-badge' }, open > 99 ? '99+' : open));
  setChildren(bar,
    tab('/', 'Trang chủ', '<path d="M4 10.5 12 4l8 6.5V20h-5.5v-6h-5v6H4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>', path === '/'),
    tab(path === '/search' ? location.pathname + location.search : '/search', 'Tìm hàng', '<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m15.5 15.5 5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>', path === '/search' || path.startsWith('/item/'), (e) => {
      if (path !== '/search') { e.preventDefault(); e.stopPropagation(); window.scrollTo({ top: 0, behavior: 'smooth' }); qInput.focus(); }
    }),
    orders,
    tab('/account#wallet', 'Ví', '<rect x="3" y="6" width="18" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 10h18M16 14.5h2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>', path === '/account'));
}

function renderRateBadge() {
  const el = document.getElementById('rate-badge');
  if (el) setChildren(el, 'Tỷ giá: 1 ¥ = ', h('b', {}, `${rate().toLocaleString('vi-VN')} ₫`));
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
  document.title = 'Đấu giá hộ Yahoo Nhật, mua đồ Nhật cũ, xách tay | Omise';
  if (new URLSearchParams(location.search).get('verified') === '1') {
    history.replaceState(null, '', '/');
    setTimeout(() => toast('Email đã được xác minh. Tài khoản của bạn đã được kích hoạt!'), 300);
  }
  qInput.value = '';
  catSelect.value = '';
  renderCatnav(null);
  const recent = store.get('recent', []);
  const deposit = fmtVnd(serverConfig.bidMinBalanceVnd || serverConfig.bidDepositVnd || 0);
  const payDays = serverConfig.paymentDeadlineDays || 3;
  const steps = [
    [`Nạp ví từ ${deposit}`, 'Đây là tiền cọc. Không thắng thì hoàn về ví ngay.'],
    ['Tìm món bạn thích', 'Gõ tiếng Việt hoặc dán link Yahoo vào ô tìm kiếm.'],
    ['Nhập giá cao nhất bạn chịu trả', 'Omise đấu giá thay bạn và báo khi có người trả hơn.'],
    ['Thắng thì trả tiền, chờ hàng về', `Thanh toán trong ${payDays} ngày, nhận tại kho hoặc giao tận nơi.`],
  ];

  // Hàng đang đấu giá (danh mục mặc định) theo 3 tab.
  const TABS = [['end', 'Sắp hết giờ', { sort: 'ending', type: 'auction' }], ['hot', 'Nhiều người đấu', { sort: 'bids_desc', type: 'auction' }], ['low', 'Giá thấp nhất', { sort: 'price_asc', type: 'auction' }]];
  let tab = store.get('homeTab', 'end');
  if (!TABS.some(([k]) => k === tab)) tab = 'end';
  const tabBar = h('div', { class: 'h-tabs', role: 'tablist' });
  const grid = h('div', { class: 'h-grid' });
  const more = h('a', { class: 'btn-outline h-more', 'data-link': true }, 'Xem thêm hàng');
  const loadTab = async () => {
    const [, , q] = TABS.find(([k]) => k === tab);
    const params = new URLSearchParams({ category: String(DEFAULT_CAT), ...q });
    more.href = `/search?${params}`;
    setChildren(tabBar, TABS.map(([k, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), class: k === tab ? 'on' : null, onclick: () => { if (k !== tab) { tab = k; store.set('homeTab', k); loadTab(); } } }, label)));
    setChildren(grid, Array.from({ length: 8 }, () => h('div', { class: 'h-card skel' }, h('div', { class: 'skeleton h-img' }), h('div', { class: 'skeleton', style: 'height:14px;margin-top:8px' }), h('div', { class: 'skeleton', style: 'height:18px;width:60%;margin-top:6px' }))));
    try {
      const data = await cachedApi(`/api/search?${params}`);
      if (!document.body.contains(grid)) return;
      setChildren(grid, data.items.slice(0, 8).map(homeCard));
      if (!data.items.length) setChildren(grid, h('p', { class: 'muted' }, 'Chưa có hàng để hiện.'));
    } catch (ex) {
      setChildren(grid, h('p', { class: 'muted' }, `Chưa tải được hàng từ Yahoo (${ex.message}). `, h('a', { href: more.href, 'data-link': true }, 'Thử mở trang tìm kiếm')));
    }
  };

  const shipBox = h('div', { class: 'h-side-block', id: 'phi-ship' }, h('h2', {}, 'Phí ship Nhật – Việt'), h('div', { class: 'skeleton', style: 'height:90px' }));
  cachedApi('/api/shipping-rates').then((d) => {
    const rows = [...new DOMParser().parseFromString(d.html || '', 'text/html').querySelectorAll('table tbody tr')]
      .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()))
      .filter((c) => c.length >= 2 && /^\d/.test(c[0]) && /kg/i.test(c[0]) && /₫|đ/.test(c[1]))
      .slice(0, 4);
    setChildren(shipBox, h('h2', {}, 'Phí ship Nhật – Việt'),
      rows.length ? h('table', { class: 'h-ship' }, h('tbody', {}, rows.map(([w, r]) => h('tr', {}, h('th', { scope: 'row' }, w.replace(/kg\s*[–-]\s*/i, ' – ').replace(/\s*trở lên/i, '+')), h('td', {}, r))))) : null,
      h('p', { class: 'h-note' }, 'Dưới 1 kg tính 1 kg. Điện thoại, máy ảnh, laptop… có phụ thu. ', h('a', { href: '/shipping', 'data-link': true }, 'Xem bảng đầy đủ')));
  }).catch(() => setChildren(shipBox, h('h2', {}, 'Phí ship Nhật – Việt'), h('a', { href: '/shipping', 'data-link': true }, 'Xem bảng giá ship')));

  setChildren(app, h('div', { class: 'home v2' },
    h('section', { class: 'h-how', id: 'cach-mua' },
      h('div', { class: 'h-how-head' }, h('h1', {}, 'Mua đồ Nhật trên Yahoo! Auctions, không cần biết tiếng Nhật'), h('a', { href: '/process', 'data-link': true }, 'Xem hướng dẫn đầy đủ')),
      h('ol', {}, steps.map(([t, d], i) => h('li', {}, h('span', { class: 'h-num' }, i + 1), h('div', {}, h('strong', {}, t), h('div', { class: 'h-sub' }, d)))))),
    h('div', { class: 'h-cols' },
      h('nav', { class: 'h-cats', 'aria-label': 'Danh mục' },
        h('h2', {}, 'Danh mục'),
        h('div', {}, CATEGORIES.map(([id, name]) => h('a', { href: `/search?category=${id}`, 'data-link': true }, name)))),
      h('section', { class: 'h-main', 'aria-label': 'Hàng đang đấu giá' },
        tabBar, grid, more,
        recent.length
          ? h('div', { class: 'h-recent' },
              h('div', { class: 'section-head' }, h('h2', {}, 'Đã xem gần đây'),
                h('button', { class: 'link-btn small', type: 'button', onclick: () => { store.set('recent', []); renderHome(); } }, 'Xóa lịch sử')),
              h('div', { class: 'hscroll' }, recent.map(miniCard)))
          : null),
      h('aside', { class: 'h-side' },
        serverConfig.zaloPhone
          ? h('div', { class: 'h-help' }, h('h2', {}, 'Lần đầu mua hàng Nhật?'), h('p', {}, 'Gửi link món hàng qua Zalo, Omise xem giúp và báo giá cho bạn.'),
            h('a', { class: 'btn-blue', href: zaloUrl(serverConfig.zaloPhone), target: '_blank', rel: 'noopener' }, 'Hỏi Omise qua Zalo'))
          : null,
        h('div', { class: 'h-side-block' }, h('h2', {}, 'Từ hay gặp'),
          h('dl', { class: 'h-terms' },
            h('dt', {}, 'Giá hiện tại'), h('dd', {}, 'Giá cao nhất lúc này. Có thể còn tăng.'),
            h('dt', {}, 'Mua ngay'), h('dd', {}, 'Trả đúng giá này là mua được, không phải đấu.'),
            h('dt', {}, 'Giá tối đa'), h('dd', {}, 'Mức cao nhất bạn chịu trả cho món hàng.'))),
        shipBox))));
  loadTab();
}

// Thẻ sản phẩm trang chủ: giá tiền Việt nổi bật, yên và ship ở dòng phụ.
function homeCard(it) {
  const left = timeLeftShort(it.endTime);
  const today = left && !left.ended && new Date(it.endTime).toDateString() === new Date().toDateString();
  const ship = it.freeShipping ? 'free ship Nhật' : it.shipFeeJpy ? `+ ship ${yen(it.shipFeeJpy)}` : 'ship trả sau';
  return h('a', { class: 'h-card', href: `/item/${it.id}`, 'data-link': true, title: it.title },
    h('span', { class: 'h-img' }, it.image ? img(it.image) : null, today ? h('span', { class: 'h-today' }, 'Hết hạn hôm nay') : null),
    h('span', { class: 'h-name' }, it.title),
    h('strong', { class: 'h-vnd' }, vnd(it.price)),
    h('span', { class: 'h-yen' }, `${yen(it.price)} · ${ship}`),
    h('span', { class: 'h-meta' }, it.isFixedPrice ? 'Mua ngay' : `${it.bids} lượt`, left ? (left.ended ? ' · đã kết thúc' : ` · còn ${left.text}`) : ''));
}

// ---- Nhánh 2: trang chủ Yahoo!フリマ ------------------------------------------------
function renderFmHome() {
  document.title = 'Mua hộ Yahoo!フリマ (PayPayフリマ) – đồ Nhật cũ giá cố định | Omise';
  qInput.value = '';
  catSelect.value = '';
  renderCatnav(null);
  const recent = store.get('recent', []).filter((it) => isFmId(it.id));
  const fmCat = ([id, name, icon]) => h('a', { href: searchHref({ category: id }), 'data-link': true },
    h('span', { class: 'cat-icon', 'aria-hidden': 'true' }, icon), h('span', {}, name));
  setChildren(app, h('div', { class: 'home home-fm' },
    h('section', { class: 'home-hero' },
      h('h1', {}, 'Mua hộ Yahoo!フリマ – đồ Nhật cũ giá cố định'),
      h('p', {}, 'Chợ đồ cũ của người bán cá nhân Nhật: giá cố định, đã gồm ship trong Nhật. Bạn thanh toán trọn gói bằng VND, Omise mua ngay và gửi về kho.'),
      h('ul', { class: 'fm-points' },
        h('li', {}, '✅ Không đấu giá – mua ngay theo giá niêm yết'),
        h('li', {}, '💳 Thanh toán toàn bộ khi đặt, mua không được hoàn 100%'),
        h('li', {}, '🔁 Dán link paypayfleamarket.yahoo.co.jp vào ô tìm kiếm để mở thẳng sản phẩm'))),
    h('section', {},
      h('div', { class: 'section-head' }, h('h2', {}, 'Danh mục Yahoo!フリマ')),
      h('div', { class: 'cat-grid' }, FM_CATEGORIES.map(fmCat))),
    recent.length
      ? h('section', { class: 'section' },
          h('div', { class: 'section-head' }, h('h2', {}, 'Đã xem gần đây')),
          h('div', { class: 'hscroll' }, recent.map(miniCard)))
      : null,
    h('section', { class: 'section' },
      h('a', { class: 'btn', href: '/', 'data-link': true }, '🔨 Sang Đấu giá Yahoo'))));
}

// ---- Trang giới thiệu dịch vụ (SEO) -------------------------------------------------------------
const LANDING_SLUGS = ['dau-gia-ho-yahoo', 'xach-tay-hang-nhat', 'mua-do-nhat-cu'];
async function renderLanding(slug) {
  renderCatnav(null);
  // Lần tải đầu: máy chủ đã trả sẵn nội dung -> giữ nguyên.
  if (app.querySelector(`article.landing[data-slug="${slug}"]`)) return;
  setChildren(app, h('div', { class: 'skeleton', style: 'height:420px' }));
  try {
    const d = await cachedApi(`/api/pages/${slug}`);
    document.title = d.title;
    app.innerHTML = d.html; // HTML do máy chủ soạn sẵn (nội dung cố định)
    window.scrollTo(0, 0);
  } catch (ex) {
    renderError(ex.message);
  }
}

// ---- Tìm kiếm ----------------------------------------------------------------
const SORT_OPTIONS = [
  ['recommended', 'Đề xuất'], ['ending', 'Sắp kết thúc'], ['newest', 'Mới đăng'], ['price_asc', 'Giá thấp nhất'],
  ['price_desc', 'Giá cao nhất'], ['bids_desc', 'Nhiều lượt đấu giá'], ['buynow_asc', 'Giá mua ngay thấp'],
];
const FM_SORT_OPTIONS = [['recommended', 'Đề xuất'], ['newest', 'Mới đăng'], ['price_asc', 'Giá thấp nhất'], ['price_desc', 'Giá cao nhất'], ['likes', 'Nhiều lượt thích']];
const isMobile = () => matchMedia('(max-width: 760px)').matches;
const viewMode = () => store.get('view2', 'list'); // giao diện mới: mặc định dạng danh sách

let searchSeq = 0;
async function renderSearch(params) {
  const seq = ++searchSeq;
  const q = params.get('q') || '';
  const category = params.get('category') || '';
  const fm = params.get('market') === 'fm'; // nhánh 2: Yahoo!フリマ
  const CATS = fm ? FM_CATEGORIES : CATEGORIES;
  qInput.value = q;
  catSelect.value = CATS.some(([id]) => String(id) === category) ? category : '';
  if (params.get('qvi') === '1' && qviInput) qviInput.checked = true;
  renderCatnav(category);
  // Cùng công thức tiêu đề với máy chủ (src/seo.js) để Google thấy đúng một tiêu đề cho mỗi trang.
  const catName = CATS.find(([id]) => String(id) === category)?.[1];
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  document.title = fm ? `${clip(q.trim() || catName || 'Sản phẩm', 36)} – Mua hộ Yahoo!フリマ | Omise` : q ? `${clip(q.trim(), 36)} – Đấu giá hộ Yahoo Nhật | Omise`
    : catName ? `${clip(catName, 26)} Nhật cũ & mới – Đấu giá hộ Yahoo | Omise` : 'Sản phẩm – Đấu giá hộ Yahoo Nhật | Omise';

  setChildren(app, h('div', { class: 'results' },
    h('div', { class: 'skeleton hide-sm', style: 'height:420px' }),
    h('div', {},
      h('div', { class: 'skeleton loading-line', style: 'width:260px;height:22px' }),
      h('div', { class: 'skeleton', style: 'height:44px;margin:10px 0' }),
      h('div', { class: `grid${viewMode() === 'list' ? ' list' : ''}` },
        Array.from({ length: 8 }, () => h('div', { class: 'skeleton sk-card', style: viewMode() === 'list' ? 'height:120px;border-radius:0' : '' }))))));

  const apiParams = new URLSearchParams(params);
  let data;
  try {
    data = await cachedApi(`/api/search?${apiParams}`);
  } catch (err) {
    if (seq === searchSeq) renderError(err.message, null, err.status);
    return;
  }
  if (seq !== searchSeq) return;
  if (data.redirect) return navigate(data.redirect, { replace: true });

  const page = data.page || 1;
  const totalPages = Math.max(1, Math.min(fm ? 50 : 100, Math.ceil(data.total / data.pageSize)));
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
  const curCatName = data.currentCategory?.name || (fm ? catName : null);
  // Khoảng giá: khách nhập bằng VND (mặc định) hoặc Yên; URL luôn lưu bằng Yên (Yahoo lọc theo Yên).
  let priceUnit = store.get('priceUnit', 'vnd');
  const toVndR = (y) => Math.round((Number(y) * rate()) / 1000) * 1000;
  const toJpy = (v) => Math.max(1, Math.round(Number(v) / rate()));
  const minMoney = moneyInput();
  const maxMoney = moneyInput();
  const minIn = minMoney.el;
  const maxIn = maxMoney.el;
  [minIn, maxIn].forEach((el) => { el.required = false; el.classList.remove('money-input'); });
  const fillPrice = () => {
    const conv = (y) => (y ? (priceUnit === 'vnd' ? toVndR(y) : Number(y)) : '');
    minMoney.set(conv(params.get('min')));
    maxMoney.set(conv(params.get('max')));
    minIn.placeholder = priceUnit === 'vnd' ? 'Từ ₫' : 'Từ ¥';
    maxIn.placeholder = priceUnit === 'vnd' ? 'Đến ₫' : 'Đến ¥';
    unitBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.u === priceUnit)));
  };
  const unitBtns = [['vnd', '₫ VND'], ['jpy', '¥ Yên']].map(([u, l]) => h('button', { type: 'button', 'data-u': u, onclick: () => {
    priceUnit = u;
    store.set('priceUnit', u);
    fillPrice();
  } }, l));
  const PRICE_PRESETS = [[0, 500000, 'Dưới 500k'], [500000, 1000000, '500k – 1 triệu'], [1000000, 3000000, '1 – 3 triệu'], [3000000, 5000000, '3 – 5 triệu'], [5000000, 0, 'Trên 5 triệu']];
  const presetHref = (lo, hi) => {
    const p = new URLSearchParams(params);
    lo ? p.set('min', String(toJpy(lo))) : p.delete('min');
    hi ? p.set('max', String(toJpy(hi))) : p.delete('max');
    p.delete('page');
    return `/search?${p}`;
  };

  const backdrop = h('div', { class: 'drawer-backdrop', hidden: true });
  const sidebar = h('aside', { class: 'sidebar', id: 'filters', 'aria-label': 'Bộ lọc' },
    h('div', { class: 'sidebar-head' }, h('strong', {}, 'Bộ lọc'),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => closeDrawer() }, 'Đóng')),
    h('div', { class: 'filter' },
      h('h3', {}, 'Danh mục'),
      h('ul', { class: 'filter-list' },
        category ? h('li', {}, h('a', { class: 'back', href: setParam('category', ''), 'data-link': true }, '‹ Tất cả danh mục')) : null,
        category && curCatName ? h('li', {}, h('a', { class: 'active', href: `/search?${params}`, 'data-link': true }, curCatName)) : null,
        fm && !category ? CATS.map(([id, name]) => h('li', {}, h('a', { href: setParam('category', id), 'data-link': true }, name))) : null,
        data.categories.map((c) => h('li', {},
          h('a', { href: setParam('category', c.id), 'data-link': true, title: c.name },
            h('span', {}, c.name), c.count ? h('span', { class: 'count' }, fmtCount(c.count)) : null))))),
    h('div', { class: 'filter' }, h('h3', {}, 'Tình trạng'),
      optionList('condition', [['', 'Tất cả'], ['new', 'Hàng mới / chưa dùng'], ['used', 'Đã qua sử dụng']])),
    fm ? null : h('div', { class: 'filter' }, h('h3', {}, 'Hình thức bán'),
      optionList('type', [['', 'Tất cả'], ['auction', 'Đấu giá'], ['buynow', 'Mua ngay (giá cố định)']])),
    h('div', { class: 'filter' }, h('h3', {}, 'Khoảng giá'),
      h('div', { class: 'unit-toggle', role: 'group', 'aria-label': 'Đơn vị giá' }, unitBtns),
      h('ul', { class: 'filter-list price-presets' }, PRICE_PRESETS.map(([lo, hi, l]) => h('li', {}, h('a', { href: presetHref(lo, hi), 'data-link': true }, l)))),
      h('form', { class: 'price-filter', onsubmit: (e) => {
        e.preventDefault();
        const p = new URLSearchParams(params);
        for (const [k, m] of [['min', minMoney], ['max', maxMoney]]) {
          const v = m.value();
          if (v > 0) p.set(k, String(priceUnit === 'vnd' ? toJpy(v) : v));
          else p.delete(k);
        }
        p.delete('page');
        navigate(`/search?${p}`);
      } }, minIn, h('span', { class: 'muted' }, '–'), maxIn, h('button', { class: 'btn btn-sm btn-block', type: 'submit' }, 'Áp dụng'))));
  fillPrice();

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
  // Tab hình thức bán kiểu Yahoo (Tất cả / Đấu giá / Mua ngay), sắp xếp bằng ô chọn.
  const curType = params.get('type') || '';
  const typeTabs = fm ? h('nav', { class: 'type-tabs', 'aria-label': 'Chợ' },
    h('a', { class: 'active', 'aria-current': 'page', href: `/search?${params}`, 'data-link': true }, h('span', {}, 'Yahoo!フリマ'), data.fallback ? null : h('small', {}, `${fmtCount(data.total)} sản phẩm`)),
    h('a', { href: (() => { const p = new URLSearchParams(params); ['market', 'page', 'sort', 'category'].forEach((k) => p.delete(k)); return `/search?${p}`; })(), 'data-link': true }, h('span', {}, 'Đấu giá Yahoo')))
    : h('nav', { class: 'type-tabs', 'aria-label': 'Hình thức bán' }, [['', 'Tất cả'], ['auction', 'Đấu giá'], ['buynow', 'Mua ngay']].map(([v, label]) =>
    h('a', { href: setParam('type', v), 'data-link': true, class: curType === v ? 'active' : null, 'aria-current': curType === v ? 'page' : null },
      h('span', {}, label), curType === v ? h('small', {}, `${fmtCount(data.total)} sản phẩm`) : null)));
  const sortSelect = h('select', { class: 'sort-select', 'aria-label': 'Sắp xếp', onchange: (e) => navigate(setParam('sort', e.target.value === 'recommended' ? '' : e.target.value)) },
    (fm ? FM_SORT_OPTIONS : SORT_OPTIONS).map(([v, label]) => h('option', { value: v, selected: sort === v }, label)));
  const activeCount = ['condition', 'type', 'min', 'max', 'category'].filter((k) => params.get(k)).length;
  const filterBtn = h('button', { class: 'btn btn-sm filter-btn', type: 'button', onclick: openDrawer, 'aria-controls': 'filters' },
    '⚙ Bộ lọc', activeCount ? ` (${activeCount})` : '');

  const fillGrid = (mode) => setChildren(grid, data.items.map(mode === 'list' ? resultRow : productCard));
  const grid = h('div', { class: `grid${viewMode() === 'list' ? ' rows' : ''}` });
  fillGrid(viewMode());
  const viewBtns = [['grid', '', 'Lưới'], ['list', '', 'Danh sách']].map(([mode, icon, label]) =>
    h('button', { type: 'button', title: label, 'aria-label': label, 'aria-pressed': String(viewMode() === mode), onclick: () => {
      store.set('view2', mode);
      grid.classList.toggle('rows', mode === 'list');
      fillGrid(mode);
      viewBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === viewBtns[mode === 'grid' ? 0 : 1])));
    } }, h('i', { class: `ic ic-${mode}`, 'aria-hidden': 'true' })));

  // --- Bộ lọc đang áp dụng ---
  const condLabel = { new: 'Hàng mới', used: 'Đã qua sử dụng' }[params.get('condition')];
  const typeLabel = { auction: 'Đấu giá', buynow: 'Mua ngay' }[params.get('type')];
  const vndShort = (y) => {
    const v = Math.round((Number(y) * rate()) / 1000) * 1000;
    return v >= 1e6 ? `${(v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr` : `${Math.round(v / 1000).toLocaleString('vi-VN')}k`;
  };
  const priceLabel = params.get('min') || params.get('max')
    ? `Giá ${params.get('min') ? vndShort(params.get('min')) : '0'} – ${params.get('max') ? vndShort(params.get('max')) : '∞'} ₫ (${params.get('min') ? fmtCount(params.get('min')) : '0'}–${params.get('max') ? fmtCount(params.get('max')) : '∞'} ¥)` : null;

  // Lọc nhanh (hiện ngay trên thanh công cụ, tiện trên điện thoại).
  const quick = [
    ['condition', 'new', 'Hàng mới'], ['condition', 'used', 'Đã qua sử dụng'], fm ? ['sort', 'newest', 'Mới đăng'] : ['sort', 'ending', 'Sắp kết thúc'], ['sort', 'price_asc', 'Giá thấp nhất'],
  ];
  const quickChips = h('div', { class: 'quick-chips', role: 'group', 'aria-label': 'Lọc nhanh' }, quick.map(([k, v, l]) => {
    const on = (params.get(k) || '') === v;
    return h('a', { class: `qchip${on ? ' on' : ''}`, href: setParam(k, on ? '' : v), 'data-link': true, 'aria-pressed': String(on) }, on ? `✓ ${l}` : `+ ${l}`);
  }));
  const activeFilters = [
    category && curCatName ? h('a', { href: without('category'), 'data-link': true }, curCatName) : null,
    condLabel ? h('a', { href: without('condition'), 'data-link': true }, condLabel) : null,
    typeLabel ? h('a', { href: without('type'), 'data-link': true }, typeLabel) : null,
    priceLabel ? h('a', { href: without('min', 'max'), 'data-link': true }, priceLabel) : null,
  ].filter(Boolean);

  const heading = q ? `“${q}”` : curCatName || 'Danh mục';
  // Từ khóa tiếng Nhật đã dùng để tìm: cho khách sửa lại nếu bản dịch chưa đúng.
  const jaBox = data.queryJa ? (() => {
    const jaIn = h('input', { class: 'input', value: data.queryJa, maxlength: 200, 'aria-label': 'Từ khóa tiếng Nhật' });
    return h('form', { class: 'qja-box', onsubmit: (e) => {
      e.preventDefault();
      const v = jaIn.value.trim();
      if (!v) return;
      const p = new URLSearchParams(params);
      p.delete('qvi');
      p.delete('page');
      p.set('qja', v);
      navigate(`/search?${p}`);
    } },
    h('span', { class: 'small' }, '🌐 Tìm bằng tiếng Nhật', params.get('qjaBy') === 'dict' ? ' (từ điển)' : data.queryJaBy === 'browser' ? ' (Google Dịch)' : '', ':'),
    jaIn,
    h('button', { class: 'btn btn-sm', type: 'submit' }, 'Tìm lại'),
    h('a', { class: 'small', href: without('qja', 'qvi'), 'data-link': true }, 'Tìm từ khóa gốc'));
  })() : null;
  const qviFailed = params.get('qvi') === '1' && q && !data.queryJa && !HAS_JA.test(q)
    ? h('div', { class: 'notice' }, 'Không dịch được từ khóa sang tiếng Nhật lúc này, đang tìm bằng từ khóa gốc.')
    : null;

  const notice = null;
  // Không có kết quả: gợi ý cụ thể để tìm lại.
  const emptyHelp = () => {
    const tips = [];
    if (activeFilters.length) tips.push(h('li', {}, h('a', { href: without('condition', 'type', 'min', 'max', 'category'), 'data-link': true }, 'Bỏ tất cả bộ lọc'), ' và tìm lại.'));
    if (q && !HAS_JA.test(q) && !params.get('qja') && !params.get('qvi')) {
      tips.push(h('li', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); if (qviInput) qviInput.checked = true; qInput.value = q; form.requestSubmit(); } }, 'Tìm bằng tiếng Nhật'), ' – dịch từ khóa sang tiếng Nhật (Yahoo là trang Nhật).'));
    }
    if (params.get('qja')) tips.push(h('li', {}, 'Sửa từ khóa tiếng Nhật ở ô phía trên, hoặc ', h('a', { href: without('qja', 'qvi', 'qjaBy'), 'data-link': true }, 'tìm bằng từ khóa gốc'), '.'));
    if (q && q.split(/\s+/).length > 2) tips.push(h('li', {}, 'Bớt từ: chỉ giữ tên hãng + loại hàng (vd “Seiko đồng hồ”).'));
    tips.push(h('li', {}, 'Tìm theo danh mục: ', CATS.slice(0, 6).map(([id, name], i) => [i ? ' · ' : '', h('a', { href: searchHref({ category: id }), 'data-link': true }, name)])));
    tips.push(h('li', {}, fm ? 'Dán link sản phẩm Yahoo!フリマ vào ô tìm kiếm để mở thẳng sản phẩm.' : 'Dán link sản phẩm Yahoo! Auctions vào ô tìm kiếm để mở thẳng sản phẩm.'));
    return h('div', { class: 'error-box empty-help' }, h('h2', {}, 'Không có sản phẩm nào'), h('ul', {}, tips));
  };

  setChildren(app, h('div', { class: 'results' },
    sidebar,
    h('div', {},
      jaBox, qviFailed,
      h('nav', { class: 'crumbs', 'aria-label': 'Đường dẫn' }, h('a', { href: '/', 'data-link': true }, 'Trang chủ'), ' › ', q ? `Tìm “${q}”` : curCatName || 'Sản phẩm'),
      h('div', { class: 'results-head' },
        h('h1', {}, heading),
        h('div', { class: 'sub' }, data.fallback ? `Trang ${page}` : `${fmtCount(data.total)} món đang bán trên Yahoo · trang ${page}/${totalPages}`)),
      quickChips,
      h('div', { class: 'result-panel' },
        typeTabs,
        h('div', { class: 'toolbar' }, filterBtn, sortSelect, h('div', { class: 'view-toggle', role: 'group', 'aria-label': 'Kiểu hiển thị' }, viewBtns)),
      activeFilters.length ? h('div', { class: 'active-filters' }, activeFilters) : null,
      fm ? null : h('div', { class: 'type-hint' }, { auction: 'Đấu giá: ai trả cao nhất khi hết giờ thì được mua.', buynow: 'Mua ngay: trả đúng giá này là mua được, không cần chờ hết giờ.' }[curType] || 'Đấu giá: ai trả cao nhất khi hết giờ thì được mua. Mua ngay: trả đúng giá là mua được.'),
      notice,
      data.fallback ? h('div', { class: 'notice fm-fallback' },
        'Yahoo!フリマ đang tạm không trả kết quả tìm kiếm cho Omise, nên đây là hàng Yahoo!フリマ tìm qua Yahoo! Auctions (có thể ít hơn trên Yahoo!フリマ). Bạn cũng có thể ',
        h('a', { href: data.sourceUrl || 'https://paypayfleamarket.yahoo.co.jp/', target: '_blank', rel: 'noopener' }, 'tìm trực tiếp trên Yahoo!フリマ ↗'),
        ' rồi dán link sản phẩm vào ô tìm kiếm.') : null,
      data.items.length
        ? grid
        : emptyHelp(),
      pager(page, totalPages, (p) => setParam('page', p))))),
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

// Nhãn góc ảnh kiểu Yahoo: chữ trắng nền đỏ (miễn ship / kết thúc hôm nay / sắp kết thúc), "NEW" nền xám.
const jpDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' });
function cardBadges(it) {
  const left = it.isFixedPrice ? null : timeLeftShort(it.endTime);
  const endsToday = it.endTime && !left?.ended && jpDay(it.endTime) === jpDay(Date.now());
  return [
    left && !left.ended && left.soon ? h('span', { class: 'ylabel' }, 'Sắp kết thúc') : endsToday ? h('span', { class: 'ylabel' }, 'Kết thúc hôm nay') : null,
    it.freeShipping ? h('span', { class: 'ylabel' }, 'Free ship') : null,
    it.isNew ? h('span', { class: 'ylabel ylabel-new' }, 'NEW') : null,
  ];
}

// Phí ship trên thẻ sản phẩm (từ trang tìm kiếm): đồng giá thì chính xác; theo tỉnh thì ước tính (~).
function cardShip(it) {
  if (it.shipFeeType === 'FREE' || it.shipFeeJpy === 0) return null;
  if (it.shipFeeJpy) return h('div', { class: 'card-ship' }, `+ ship ${it.shipFeeType === 'PREFECTURE' ? '≈ ' : ''}${yen(it.shipFeeJpy)}`);
  if (it.shipFeeType === 'LATER') return h('div', { class: 'card-ship' }, '+ ship báo sau');
  if (it.shipFeeType === 'ARRIVAL') return h('div', { class: 'card-ship' }, '+ ship trả khi nhận');
  return null;
}

function productCard(it) {
  const left = timeLeftShort(it.endTime);
  const title = it.title;
  return h('a', { class: 'card', href: `/item/${it.id}`, 'data-link': true, title: it.title },
    h('div', { class: 'card-img' }, it.image ? img(it.image) : null, h('div', { class: 'badges' }, cardBadges(it)),
      cartToggle({ id: it.id, title: it.title, images: it.image ? [{ thumb: it.image }] : [], price: it.price, endTime: it.endTime }, { icon: true })),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-title' }, title),
      // Mỗi dòng luôn có mặt (dòng trống khi không có) để cả hàng sản phẩm thẳng hàng với nhau.
      h('div', { class: 'card-price' },
        h('div', { class: 'card-pline' }, h('span', { class: 'lbl' }, isFmId(it.id) ? 'Giá' : it.isFixedPrice ? 'Mua ngay' : 'Hiện tại'), h('span', { class: 'price' }, yen(it.price))),
        cardShip(it) || h('div', { class: 'card-ship empty' }),
        h('div', { class: 'vnd' }, vnd(it.price + (it.shipFeeJpy || 0)), it.shipFeeJpy ? ' gồm ship' : ''),
        !it.isFixedPrice && it.buyNowPrice ? h('div', { class: 'card-sub' }, h('span', { class: 'lbl' }, 'Mua ngay'), h('b', {}, yen(it.buyNowPrice))) : h('div', { class: 'card-sub empty' })),
      h('div', { class: 'card-badges-inline badges' }, cardBadges(it)),
      isFmId(it.id)
        ? h('div', { class: 'card-meta' }, h('span', { class: 'fm-tag' }, 'フリマ'), h('span', {}, '♡ ', fmtCount(it.likeCount || 0)), h('span', {}, 'gồm ship Nhật'))
        : h('div', { class: 'card-meta' },
        h('span', {}, h('i', { class: 'ic ic-bid', 'aria-hidden': 'true' }), it.isFixedPrice ? '–' : it.bids),
        left ? h('span', { class: left.soon ? 'soon' : null }, h('i', { class: 'ic ic-time', 'aria-hidden': 'true' }), left.ended ? 'Đã kết thúc' : left.text) : null)));
}

// Nút giỏ hàng nhỏ ở góc mỗi hàng kết quả (điện thoại): bấm để lưu / bỏ lưu.
function rowCartBtn(it) {
  const btn = cartToggle({ id: it.id, title: it.title, images: it.image ? [{ thumb: it.image }] : [], price: it.price, endTime: it.endTime }, { compact: true });
  btn.className = `rrow-cart${btn.classList.contains('in-cart') ? ' in-cart' : ''}`;
  btn.querySelector('.cart-ico').innerHTML = HEART_SVG; // biểu tượng tĩnh
  btn.setAttribute('aria-label', 'Thêm vào yêu thích');
  return btn;
}

// Hàng kết quả tìm kiếm dạng danh sách (giao diện mới): ảnh trái, tên, tình trạng, thời gian; giá tiền Việt bên phải.
function resultRow(it) {
  const left = timeLeftShort(it.endTime);
  const fixed = it.isFixedPrice || isFmId(it.id);
  const ship = it.shipFeeType === 'FREE' || it.shipFeeJpy === 0 ? 'free ship Nhật' : it.shipFeeJpy ? `ship Nhật ${yen(it.shipFeeJpy)}` : 'ship Nhật trả sau';
  const href = `/item/${it.id}`;
  return h('article', { class: 'rrow' },
    h('a', { class: 'rrow-img', href, 'data-link': true, tabindex: '-1', 'aria-hidden': 'true' }, it.image ? img(it.image) : null),
    h('div', { class: 'rrow-main' },
      h('a', { class: 'rrow-name', href, 'data-link': true, title: it.title }, it.title),
      h('span', { class: 'rrow-mprice' }, vnd(it.price), h('small', {}, fixed ? `Mua ngay · ${yen(it.price)}` : `${yen(it.price)} · ${it.bids} lượt`)),
      h('span', { class: 'rrow-info' }, [it.conditionVi || null, ship].filter(Boolean).join(' · ')),
      left ? h('span', { class: `rrow-left${left.soon ? ' soon' : ''}` }, left.ended ? 'Đã kết thúc' : `Còn ${left.text}`) : null,
      h('div', { class: 'badges' }, cardBadges(it))),
    rowCartBtn(it),
    h('div', { class: 'rrow-price' },
      h('span', { class: 'rrow-kind' }, fixed ? 'Giá mua ngay' : 'Giá hiện tại'),
      h('strong', {}, vnd(it.price)),
      h('span', { class: 'rrow-sub' }, fixed ? yen(it.price) : `${yen(it.price)} · ${it.bids} lượt đấu`),
      !fixed && it.buyNowPrice ? h('span', { class: 'rrow-sub' }, `Mua ngay ${yen(it.buyNowPrice)}`) : null,
      h('a', { class: `rrow-cta${fixed ? ' buy' : ''}`, href, 'data-link': true }, fixed ? 'Mua ngay' : 'Đặt giá'),
      cartToggle({ id: it.id, title: it.title, images: it.image ? [{ thumb: it.image }] : [], price: it.price, endTime: it.endTime }, { compact: true })));
}

// ---- Đồng bộ giá trên trang sản phẩm (mỗi phút) ------------------------------------
let liveTimer = null;
function startLiveSync(item, bidBox) {
  clearInterval(liveTimer);
  const ship = shipKnown(item.shipping) ? item.shipping.feeJpy : 0;
  const set = (key, text) => document.querySelectorAll(`[data-live="${key}"]`).forEach((el) => {
    if (el.textContent === String(text)) return;
    el.textContent = text;
    el.classList.remove('live-flash');
    void el.offsetWidth; // chạy lại hiệu ứng
    el.classList.add('live-flash');
  });
  let serverSyncMs = null; // nhịp do máy chủ báo (mặc định 3 phút)
  const tick = async () => {
    if (document.hidden || !document.body.contains(bidBox)) return;
    let live;
    try {
      live = await api(`/api/item/${encodeURIComponent(item.id)}/live`);
    } catch {
      return;
    }
    if (Number(live.syncMs) >= 15000) serverSyncMs = Number(live.syncMs);
    // Mức thuế theo Yahoo (có thể đổi) -> cập nhật luôn giá gồm thuế.
    const taxChanged = live.taxPercent !== undefined && Number(live.taxPercent) !== itemTax(item);
    if (taxChanged) item.taxPercent = Number(live.taxPercent);
    const priceChanged = live.price !== item.price || live.bids !== item.bids || taxChanged;
    item.endTime = live.endTime || item.endTime; // Yahoo tự gia hạn -> đồng hồ cập nhật theo
    if (live.status && live.status !== 'open') item.status = live.status;
    if (!priceChanged) return;
    item.price = live.price;
    item.bids = live.bids;
    if (live.priceTaxIn) item.priceTaxIn = live.priceTaxIn;
    const tp = live.priceTaxIn || taxedPrice(item, live.price);
    set('price', yen(tp));
    set('price-vnd', vnd(tp));
    set('total', yen(tp + ship));
    set('total-vnd', vnd(tp + ship));
    set('bar', yen(tp + ship));
    set('bar-vnd', vnd(tp + ship));
    set('bids', live.bids);
    // Cập nhật khung đặt giá (giá tối thiểu mới) nếu khách không đang nhập giá.
    // Giá điền sẵn (data-auto) không tính là khách đang nhập; đang ở màn xác nhận thì giữ nguyên.
    const typing = bidBox.contains(document.activeElement) || !!bidBox.querySelector('.bid-confirm')
      || [...bidBox.querySelectorAll('input')].some((i) => i.value && i.dataset.auto !== i.value);
    if (!typing) renderBidBox(bidBox, item);
    else toast(`Giá trên Yahoo vừa đổi: ${yen(tp)}${itemTax(item) ? ' (gồm thuế)' : ''} (${live.bids} lượt). Giá tối thiểu mới: ${yen(taxedPrice(item, minCustomerBid(item)))}.`);
  };
  // Đồng bộ giá theo nhịp máy chủ báo (mặc định 3 phút).
  const nextDelay = () => serverSyncMs ?? 3 * 60 * 1000;
  const loop = async () => {
    await tick();
    if (document.body.contains(bidBox)) liveTimer = setTimeout(loop, nextDelay());
  };
  liveTimer = setTimeout(loop, nextDelay());
}
const NEAR_END_SYNC_MS = 30 * 1000;
const nearEnd = (endTime) => {
  const ms = new Date(endTime).getTime() - Date.now();
  return Number.isFinite(ms) && ms <= 60 * 60 * 1000 && ms > -5 * 60 * 1000;
};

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
    item = await cachedApi(`/api/item/${encodeURIComponent(id)}`);
  } catch (err) {
    if (seq === itemSeq) renderError(err.message, id, err.status);
    return;
  }
  if (seq !== itemSeq) return;

  rememberItem(item);
  const vi = item.vi || {};
  const fm = item.market === 'fm' || isFmId(item.id); // nhánh 2: Yahoo!フリマ (giá cố định, không có giờ kết thúc)
  document.title = `${vi.title || item.title} – ${fm ? 'Mua hộ Yahoo!フリマ' : 'Đấu giá Nhật'} | Omise`;
  const topCat = item.categoryPath[0]?.id;
  renderCatnav(marketCats().some(([cid]) => String(cid) === String(topCat)) ? topCat : null);
  const allImages = [...item.images.map((x) => x.url), ...item.descriptionImages.filter((u) => !item.images.some((x) => x.url === u))];

  const closed = item.status && item.status !== 'open';
  const isBuyNowOnly = item.buyNowPrice && item.buyNowPrice === item.price && item.bids === 0 && item.initPrice === item.price;
  const hasBuyNow = !!item.buyNowPrice && !isBuyNowOnly;

  // Đồng hồ đếm ngược (dùng ở khung giá và thanh dưới cùng trên điện thoại).
  const countdowns = [];
  const makeCountdown = () => {
    const l = timeLeft(item.endTime);
    const el = h('span', { class: `countdown${l?.soon ? ' soon' : ''}` }, fm ? (closed ? 'Đã bán' : 'Giá cố định') : closed ? 'Đã kết thúc' : l ? l.text : '—');
    countdowns.push(el);
    return el;
  };
  // Dòng thời gian kiểu Yahoo: "🔨 N lượt  🕐 1 ngày  18/12 (T6) 16:11 kết thúc" (giờ Việt Nam; giờ Nhật khi rê chuột).
  const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const endShort = (tz) => {
    const d = new Date(item.endTime);
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { ...(tz ? { timeZone: tz } : {}), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(d).map((x) => [x.type, x.value]));
    const wd = WD[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)] || '';
    return `${p.day}/${p.month} (${wd}) ${p.hour}:${p.minute}`;
  };
  const endLocal = item.endTime ? endShort() : '—';
  const endJp = item.endTime ? endShort('Asia/Tokyo') : '—';
  const timeBox = fm ? h('div', { class: `time-line fm-line${closed ? ' ended' : ''}` },
    h('div', { class: 'tl-main' },
      h('span', { class: 'tl-item' }, h('span', { class: 'fm-tag' }, 'フリマ'), '\u00a0Giá cố định'),
      h('span', { class: 'tl-item' }, '♡\u00a0', h('b', {}, fmtCount(item.likeCount ?? item.watchCount ?? 0)), '\u00a0thích'),
      item.shipSchedule ? h('span', { class: 'tl-item', title: item.shipSchedule }, '📦\u00a0', vi.shipSchedule || item.shipSchedule) : null,
      item.startTime ? h('span', { class: 'tl-item tl-endtime' }, `Đăng ${formatDate(item.startTime)}`) : null))
    : h('div', { class: 'time-line', role: 'timer', 'aria-live': 'off' },
    h('div', { class: 'tl-main' },
      isBuyNowOnly
        ? h('span', { class: 'tl-item' }, 'Số lượng\u00a0', h('b', {}, item.quantity))
        : h('span', { class: 'tl-item tl-bids', title: `${item.bidders} người đấu giá` }, h('i', { class: 'ic ic-bid', 'aria-hidden': 'true' }), h('span', { 'data-live': 'bids' }, item.bids), '\u00a0lượt'),
      h('span', { class: 'tl-item tl-left' }, h('i', { class: 'ic ic-time', 'aria-hidden': 'true' }), h('b', {}, makeCountdown()),
        h('span', { class: 'tl-endtime', title: `Giờ Nhật: ${endJp}` }, `${endLocal} kết thúc`)),
      h('span', { class: 'tl-item tl-watch' }, h('i', { class: 'ic ic-eye', 'aria-hidden': 'true' }), fmtCount(item.watchCount || 0), '\u00a0theo dõi')));
  const paintClock = () => {
    const l = timeLeft(item.endTime);
    const ended = closed || !l || l.ended;
    timeBox.classList.toggle('ended', ended);
    timeBox.classList.toggle('soon', !ended && l.soon);
    return !ended;
  };
  if (!fm) paintClock();
  if (!closed && !fm) {
    ticker = setInterval(() => {
      const l = timeLeft(item.endTime);
      if (!l) return;
      if (!paintClock()) clearInterval(ticker);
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
    fm ? fact('Chợ', 'Yahoo!フリマ (giá cố định, đã gồm ship trong Nhật)') : null,
    fm ? null : fact('Kết thúc', formatDate(item.endTime)),
    fm ? null : fact('Tự động gia hạn', item.isAutomaticExtension ? 'Có' : 'Không'),
    fm ? null : fact('Kết thúc sớm', item.isEarlyClosing ? 'Có thể' : 'Không'),
    fact('Phí vận chuyển', shippingPayer),
    fact('Cách gửi hàng', item.shippingMethods.length ? item.shippingMethods.map((m, i) => vi.shippingMethods?.[i] || m).join(', ') : null, item.shippingMethods.join('、')),
    fact('Thời gian gửi', vi.shipSchedule || item.shipSchedule, item.shipSchedule),
    fact('Gửi từ', vi.location || item.seller.location, item.seller.location),
    fact('Gửi quốc tế', item.isWorldwideDelivery ? 'Có' : 'Không (cần dịch vụ mua hộ)'),
    fact(fm ? 'Lượt thích' : 'Lượt theo dõi', item.watchCount),
    fact('Mã sản phẩm', item.id),
  ));

  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Danh mục' },
    h('a', { href: fm ? '/fm' : '/', 'data-link': true }, fm ? 'Yahoo!フリマ' : 'Trang chủ'),
    item.categoryPath.map((c, i) => [' › ', h('a', { href: fm ? searchHref({ category: c.id }) : `/search?category=${c.id}`, 'data-link': true, title: c.name }, vi.categoryPath?.[i] || c.name)]));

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
      const div = h('div', { class: 'desc-html', lang: 'ja', html: item.descriptionHtml || (item.limited ? '<p>(Mô tả xem trên Yahoo!フリマ – link ở trên)</p>' : '<p>(Không có mô tả)</p>') });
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
    modeBtns.length > 1 ? h('div', { class: 'lang-switch', role: 'group', 'aria-label': 'Ngôn ngữ mô tả' }, modeBtns) : null,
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

  const translateNotice = item.translation?.error
    ? h('div', { class: 'notice' },
        descTranslated && vi.title ? 'Một vài mục chưa dịch được' : 'Không dịch tự động được',
        ' (', item.translation?.error || 'lỗi dịch vụ dịch', '). ',
        h('a', { href: location.pathname, onclick: (e) => { e.preventDefault(); route(); } }, 'Thử dịch lại'), '.')
    : null;

  const mainLabel = `${isBuyNowOnly ? 'Giá mua ngay' : closed ? 'Giá cuối' : 'Giá hiện tại'}${itemTax(item) ? ' (gồm thuế)' : ''}`;
  const bidBox = h('div', { class: 'bid-box', id: 'bid-box' });
  renderBidBox(bidBox, item);

  // Ba ô số liệu theo giao diện mới: giá (tiền Việt nổi bật), thời gian còn lại, số người đấu.
  const stats = h('div', { class: 'item-stats' },
    h('div', {}, h('span', { class: 'st-lbl' }, mainLabel),
      h('strong', { class: 'st-vnd', 'data-live': 'price-vnd' }, vnd(taxedPrice(item))),
      h('span', { class: 'st-sub' }, h('span', { 'data-live': 'price' }, yen(taxedPrice(item))), itemTax(item) ? ` · gồm thuế ${itemTax(item)}%` : '')),
    fm ? h('div', {}, h('span', { class: 'st-lbl' }, 'Lượt thích'), h('strong', {}, fmtCount(item.likeCount ?? item.watchCount ?? 0)), h('span', { class: 'st-sub' }, item.shipSchedule ? (vi.shipSchedule || item.shipSchedule) : 'Giá cố định'))
      : h('div', {}, h('span', { class: 'st-lbl' }, 'Còn lại'), h('strong', { class: 'st-left' }, makeCountdown()), h('span', { class: 'st-sub', title: `Giờ Nhật: ${endJp}` }, `Hết lúc ${endLocal}, giờ Việt Nam`)),
    fm ? null : isBuyNowOnly
      ? h('div', {}, h('span', { class: 'st-lbl' }, 'Số lượng'), h('strong', {}, item.quantity || 1), h('span', { class: 'st-sub' }, `${fmtCount(item.watchCount || 0)} người theo dõi`))
      : h('div', {}, h('span', { class: 'st-lbl' }, 'Đang đấu'), h('strong', {}, `${item.bidders || 0} người`), h('span', { class: 'st-sub' }, h('span', { 'data-live': 'bids' }, item.bids), ` lượt, ${fmtCount(item.watchCount || 0)} người theo dõi`)));
  const payDays = serverConfig.paymentDeadlineDays || 3;
  const deposit = fmtVnd(serverConfig.bidDepositVnd || 0);
  const notes = closed ? null : h('div', { class: 'item-notes' },
    h('h2', {}, isBuyNowOnly || fm ? 'Cần biết trước khi mua' : 'Cần biết trước khi đặt giá'),
    h('ul', {},
      isBuyNowOnly || fm ? null : h('li', {}, 'Có người trả giá vào phút cuối thì phiên có thể tự kéo dài thêm.'),
      h('li', {}, isBuyNowOnly || fm ? 'Khi Omise đã mua trên Yahoo, đơn không hủy được.' : 'Khi Omise đã đặt giá trên Yahoo, bạn không rút lại được.'),
      isBuyNowOnly || fm ? null : h('li', {}, `Thắng thì trả tiền trong ${payDays} ngày. Quá hạn sẽ mất tiền cọc.`),
      isBuyNowOnly || fm ? null : h('li', {}, `Không thắng, ${deposit} tiền cọc về ví ngay.`)),
    h('p', {}, 'Chưa muốn đặt? ', h('a', { href: '/cart', 'data-link': true }, 'Xem giỏ hàng')),
    serverConfig.zaloPhone ? h('p', {}, 'Chưa chắc món này ổn? ', h('a', { href: zaloUrl(serverConfig.zaloPhone), target: '_blank', rel: 'noopener' }, 'Nhờ Omise xem giúp qua Zalo')) : null);

  const buybox = h('div', { class: 'buybox v2' },
    h('div', { class: 'item-head' },
      translateNotice,
      h('h1', { class: 'item-title' }, vi.title || item.title),
      item.stale ? h('div', { class: 'outbid-warn' }, '⚠️ Yahoo đang tạm không phản hồi, đây là thông tin lần cập nhật gần nhất (giá có thể đã thay đổi). Trang sẽ tự cập nhật khi Yahoo hoạt động lại.') : null,
      vi.title && vi.title !== item.title ? h('p', { class: 'item-orig', lang: 'ja' }, item.title) : null,
      item.limited ? h('div', { class: 'notice fm-fallback' },
        `Yahoo!フリマ đang tạm không cho Omise đọc trang chi tiết, nên đây là thông tin rút gọn từ kết quả tìm kiếm (${new Date(item.snapshotAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}). Vui lòng `,
        h('a', { href: item.url, target: '_blank', rel: 'noopener' }, 'xem mô tả và ảnh đầy đủ trên Yahoo!フリマ ↗'),
        ' trước khi mua. Omise sẽ kiểm tra lại sản phẩm khi xử lý đơn.') : null),
    h('div', { class: 'panel' },
      h('div', { class: 'bb-badges badges' },
        fm ? h('span', { class: 'badge badge-fm' }, 'Yahoo!フリマ') : null,
        closed ? h('span', { class: 'badge badge-closed' }, fm ? 'Đã bán / ngừng bán' : 'Đã kết thúc') : null,
        vi.condition || item.condition ? h('span', { class: 'badge' }, vi.condition || item.condition) : null,
        item.seller.isStore ? h('span', { class: 'badge badge-store' }, 'Cửa hàng') : null,
        item.chargeForShipping === 'seller' ? h('span', { class: 'badge badge-ship' }, fm ? 'Đã gồm ship nội địa' : 'Free ship nội địa') : null,
        item.isAutomaticExtension ? h('span', { class: 'badge' }, 'Tự động gia hạn') : null,
        item.isAdult ? h('span', { class: 'badge' }, '18+') : null),
      stats,
      h('div', { class: 'bb-price' },
        hasBuyNow
          ? h('div', { class: 'bb-row' },
              h('span', { class: 'bb-label' }, 'Giá mua ngay'),
              h('div', { class: 'bb-value' }, h('div', { class: 'price sm' }, yen(taxedPrice(item, item.buyNowPrice))), h('div', { class: 'vnd' }, vnd(taxedPrice(item, item.buyNowPrice)))))
          : null,
        h('div', { class: 'bb-row ship-row' },
          h('span', { class: 'bb-label' }, 'Phí ship nội địa'),
          h('div', { class: 'bb-value' },
            h('div', { class: shipKnown(item.shipping) ? 'ship-fee' : 'ship-fee muted' }, shipText(item.shipping)),
            item.shipping?.status === 'fixed' ? h('div', { class: 'vnd' }, vnd(item.shipping.feeJpy)) : null,
            item.shipping?.methodName ? h('div', { class: 'tax' }, item.shipping.methodName, item.shipping.size ? ` · ${item.shipping.size}` : '') : null)),
        shipKnown(item.shipping)
          ? h('div', { class: 'bb-row total-row' },
              h('span', { class: 'bb-label' }, 'Giá + ship'),
              h('div', { class: 'bb-value' },
                h('div', { class: 'price sm', 'data-live': 'total' }, yen(taxedPrice(item) + item.shipping.feeJpy)),
                h('div', { class: 'vnd', 'data-live': 'total-vnd' }, vnd(taxedPrice(item) + item.shipping.feeJpy))))
          : null),
      timeBox,
      h('div', { class: 'bb-actions' },
        cartToggle(item),
        bidBox)),
    notes,
    h('div', { class: 'panel seller-card' },
      h('h3', {}, 'Người bán'),
      h('div', { class: 'seller-name' },
        h('span', {}, item.seller.name || item.seller.id),
        item.seller.isStore ? [' ', h('span', { class: 'badge badge-store' }, 'Cửa hàng')] : null),
      h('div', { class: 'seller-meta' },
        item.seller.goodRating ? `Đánh giá tốt ${item.seller.goodRating}` : null,
        item.seller.ratingCount ? ` · ${fmtCount(item.seller.ratingCount)} lượt` : null,
        vi.location || item.seller.location ? ` · Gửi từ ${vi.location || item.seller.location}` : null)));

  const mobileBar = h('div', { class: 'mobile-bar' },
    h('div', { class: 'mb-price' },
      h('div', { class: 'small muted' }, shipKnown(item.shipping) ? 'Giá + ship' : mainLabel, ' · ', makeCountdown()),
      h('span', { class: 'price', 'data-live': 'bar' }, yen(taxedPrice(item) + (shipKnown(item.shipping) ? item.shipping.feeJpy : 0))), ' ',
      h('span', { class: 'vnd', 'data-live': 'bar-vnd' }, vnd(taxedPrice(item) + (shipKnown(item.shipping) ? item.shipping.feeJpy : 0)))),
    cartToggle(item, { compact: true }),
    !currentUser
      ? h('a', { class: 'btn btn-bid', href: `/register?next=${encodeURIComponent(location.pathname)}`, 'data-link': true }, 'Đăng ký')
      : serverConfig.bidsEnabled !== false && !closed
        ? h('button', { class: 'btn btn-bid', type: 'button', onclick: () => bidBox.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, isBuyNowOnly ? 'Mua ngay' : 'Đặt giá')
        : h('button', { class: 'btn', type: 'button', disabled: true }, closed ? (fm ? 'Đã bán' : 'Đã kết thúc') : 'Tạm ngừng đặt giá'));
  document.body.classList.add('has-mobile-bar');
  requestAnimationFrame(() => { if (mobileBar.offsetHeight) document.body.style.setProperty('--mb-h', `${mobileBar.offsetHeight}px`); });

  if (!closed) startLiveSync(item, bidBox);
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

  // PC kiểu Yahoo: ảnh lớn ở giữa, hai bên hé ảnh trước/sau (bấm để chuyển), nút tròn ‹ ›, nút phóng to góc dưới.
  const main = img(images[0].url, { alt: 'Ảnh sản phẩm' });
  const many = images.length > 1;
  const peekPrev = many ? h('button', { type: 'button', class: 'peek prev', 'aria-label': 'Ảnh trước', onclick: () => show(index - 1) }, img(images[images.length - 1].thumb)) : null;
  const peekNext = many ? h('button', { type: 'button', class: 'peek next', 'aria-label': 'Ảnh sau', onclick: () => show(index + 1) }, img(images[1 % images.length].thumb)) : null;
  const count = h('span', { class: 'gallery-count' });
  const thumbs = images.map((im, i) => h('button', { type: 'button', 'aria-label': `Ảnh ${i + 1}`, onclick: () => show(i) }, img(im.thumb)));
  function show(i) {
    index = (i + images.length) % images.length;
    main.src = images[index].url;
    if (many) {
      peekPrev.querySelector('img').src = images[(index - 1 + images.length) % images.length].thumb;
      peekNext.querySelector('img').src = images[(index + 1) % images.length].thumb;
    }
    thumbs.forEach((t, k) => t.classList.toggle('active', k === index));
    count.textContent = `${index + 1} / ${images.length}`;
  }
  const mainBox = h('div', { class: `gallery-stage${many ? '' : ' single'}` },
    peekPrev,
    h('div', { class: 'gallery-main', onclick: (e) => {
      if (e.target.closest('.nav, .zoom')) return;
      openLightbox(allImages, index);
    } }, main, count,
      many ? h('button', { class: 'nav prev', type: 'button', 'aria-label': 'Ảnh trước', onclick: () => show(index - 1) }, h('i', { class: 'chev', 'aria-hidden': 'true' })) : null,
      many ? h('button', { class: 'nav next', type: 'button', 'aria-label': 'Ảnh sau', onclick: () => show(index + 1) }, h('i', { class: 'chev', 'aria-hidden': 'true' })) : null,
      h('button', { class: 'zoom', type: 'button', title: `Xem ảnh lớn (${allImages.length})`, 'aria-label': 'Xem ảnh lớn', onclick: () => openLightbox(allImages, index) }, h('i', { class: 'ic ic-zoom', 'aria-hidden': 'true' }))),
    peekNext);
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
      many ? h('div', { class: 'thumbs' }, thumbs) : null,
      h('div', { class: 'gallery-actions' },
        h('a', { href: proxied(images[0].url), target: '_blank', rel: 'noopener', onclick: (e) => { e.currentTarget.href = proxied(images[index].url); } }, 'Mở ảnh gốc ↗'))),
    h('div', { class: 'swipe' }, h('div', { style: 'position:relative' }, track, swipeCount), images.length > 1 ? h('div', { class: 'swipe-dots' }, dots) : null));
}

// ---- Đặt giá hộ, đơn, ví -----------------------------------------------------------
const fmtVnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')} ₫`;
// Số dư hiển thị dạng "VND ~ JPY" theo tỷ giá hiện tại (ví vẫn lưu bằng VND).
const balJpy = (v) => (rate() ? Math.floor((Number(v) || 0) / rate()) : null);
const shortYen = (v) => (v >= 1e5 ? `${Math.round(v / 1e3).toLocaleString('ja-JP')}k` : Number(v || 0).toLocaleString('ja-JP'));
const fmtBal = (v) => (rate() ? `${fmtVnd(v)} ~ ${yen(balJpy(v))}` : fmtVnd(v));
const BID_STATUS = {
  pending: ['Chờ đặt giá', 'badge-store'],
  placed: ['Đã đặt giá trên Yahoo', 'badge-buy'],
  won: ['Thắng – chờ thanh toán', 'badge-ship'],
  lost: ['Không thắng', 'badge-closed'],
  rejected: ['Bị từ chối', 'badge-closed'],
  cancelled: ['Đã hủy', 'badge-closed'],
  completed: ['Đã thanh toán', 'badge-ship'],
  finished: ['Đã hoàn thành', 'badge-won'],
  forfeited: ['Mất cọc (không thanh toán)', 'badge-lost'],
};
const DEPOSIT_STATUS = {
  held: 'Đang giữ cọc',
  refunded: 'Đã hoàn cọc',
  captured: 'Cọc đã trừ vào thanh toán',
  forfeited: 'Mất cọc',
};
const TX_TYPE = { topup: 'Nạp tiền', adjust: 'Điều chỉnh', deposit_hold: 'Giữ cọc', deposit_refund: 'Hoàn cọc', payment: 'Thanh toán', refund: 'Hoàn tiền' };
const statusBadge = (st) => h('span', { class: `badge ${BID_STATUS[st]?.[1] || ''}` }, BID_STATUS[st]?.[0] || st);
const OPEN_BID = ['pending', 'placed'];
// Giá gồm thuế tiêu dùng Nhật: hàng của shop trên Yahoo đặt giá theo giá chưa thuế, khi thanh toán cộng thuế (thường 10%).
const withTax = (jpy, pct) => (Number(pct) > 0 ? Math.floor((Number(jpy) * (100 + Number(pct))) / 100) : Number(jpy));
const itemTax = (item) => Number(item?.taxPercent) || 0;
// Ngược lại: giá đặt trên Yahoo lớn nhất mà cộng thuế vẫn không vượt số khách nhập (25.000 ¥ gồm 10% -> 22.728 ¥).
function untax(total, pct) {
  const t = Number(total) || 0;
  if (!(Number(pct) > 0)) return t;
  let v = Math.floor(((t + 1) * 100) / (100 + Number(pct)));
  while (v > 0 && withTax(v, pct) > t) v--;
  return v;
}
const taxedPrice = (item, jpy = item.price) => withTax(jpy, itemTax(item));

function estimateLocal(jpy, st, shipJpy = 0, taxPct = 0) {
  const goodsJpy = withTax(jpy, taxPct);
  const goodsVnd = Math.round(goodsJpy * st.rateVnd);
  const shipVnd = Math.round((shipJpy || 0) * st.rateVnd);
  const feeVnd = Math.round((goodsVnd * st.feePercent) / 100) + st.feeFixedVnd;
  // Phí thanh toán: số Yên cố định mỗi đơn (giống cách máy chủ tính hóa đơn).
  const payFeeJpy = Number(st.paymentFeeJpy || 0);
  const payFeeVnd = Math.round(payFeeJpy * st.rateVnd);
  return { goodsJpy, goodsVnd, shipVnd, feeVnd, payFeeJpy, payFeeVnd, totalVnd: goodsVnd + shipVnd + feeVnd + payFeeVnd };
}

// Mô tả phí ship nội địa Nhật tới tỉnh nhận (mặc định Osaka).
function shipText(ship) {
  if (!ship) return 'Chưa lấy được phí ship';
  switch (ship.status) {
    case 'free': return 'Miễn phí (người bán trả)';
    case 'fixed': return yen(ship.feeJpy);
    case 'later': return 'Người bán báo sau khi kết thúc';
    case 'arrival': return 'Trả khi nhận hàng (着払い)';
    default: return 'Chưa lấy được phí ship';
  }
}
const shipKnown = (ship) => ship && (ship.status === 'fixed' || ship.status === 'free');

let toastEl = null;
let toastTimer = null;
function toast(msg, isError = false) {
  if (!toastEl) {
    toastEl = h('div', { class: 'site-toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.className = `site-toast show${isError ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), isError ? 5000 : 2800);
}

function setBalance(v) {
  if (currentUser && v !== undefined) {
    currentUser.balanceVnd = v;
    renderUserMenu();
  }
}

const feeText = (st) => [st.feePercent ? `${st.feePercent}%` : null, st.feeFixedVnd ? fmtVnd(st.feeFixedVnd) : null].filter(Boolean).join(' + ') || 'miễn phí';
const estRow = (label, value, strong) => h('div', { class: `est-row${strong ? ' strong' : ''}` }, h('span', {}, label), h('span', {}, value));

// ---- Bước giá Yahoo (入札単位) --------------------------------------------------------------
// 1–999 ¥: 10 · 1.000–4.999: 100 · 5.000–9.999: 250 · 10.000–49.999: 500 · từ 50.000: 1.000
function bidIncrement(price) {
  const p = Number(price) || 0;
  return p < 1000 ? 10 : p < 5000 ? 100 : p < 10000 ? 250 : p < 50000 ? 500 : 1000;
}
const minNextBid = (item) => (item.bids > 0 ? item.price + bidIncrement(item.price) : item.price);
// Giá tối đa thấp nhất khách được đặt (giá đặt Yahoo): hợp lệ theo bước giá Yahoo VÀ giá đã gồm thuế
// phải LỚN HƠN giá hiện tại đã gồm thuế (giống kiểm tra trên máy chủ).
function minCustomerBid(item) {
  const cur = Number(item.priceTaxIn) > item.price ? Number(item.priceTaxIn) : taxedPrice(item);
  let p = minNextBid(item);
  while (withTax(p, itemTax(item)) <= cur) p++;
  return p;
}

// Ô nhập giá có nút −/+ theo bước giá, nút nhanh +1/+2/+5 bước và dòng gợi ý bước giá.
// Ô nhập giá tối đa. Khách luôn nhập và thấy giá ĐÃ GỒM THUẾ (tax %); value() trả về giá đặt trên Yahoo
// (chưa thuế, đúng bước giá Yahoo) để gửi máy chủ. Người bán cá nhân: tax = 0, hai giá như nhau.
function bidStepper(min, { placeholder, label = 'Giá tối đa (¥)', onChange, tax = 0, initial = null } = {}) {
  const show = (v) => withTax(v, tax);
  const back = (t) => untax(t, tax);
  // Ô chữ (không phải type=number) để hiện dấu chấm phân cách hàng nghìn: 22.000
  const input = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', required: true, placeholder, 'aria-label': label, class: 'bs-input' });
  const fmt = (n) => (n ? Number(n).toLocaleString('vi-VN') : '');
  const typed = () => Number(input.value.replace(/\D/g, '') || 0);
  const hint = h('div', { class: 'bs-hint' });
  const quickPrices = []; // [số bước, ô hiện giá] – giá tương ứng hiện ngay trên nút
  const cur = () => (typed() && back(typed()) >= min ? back(typed()) : null);
  const after = (n) => {
    let v = cur() ?? min;
    for (let i = 0; i < n; i++) v += bidIncrement(v);
    return v;
  };
  const set = (v) => {
    input.value = fmt(show(Math.max(min, Math.round(v))));
    paint();
    onChange?.();
  };
  const paint = () => {
    const v = cur() ?? min;
    setChildren(hint, 'Bước giá: ', h('b', {}, yen(show(v + bidIncrement(v)) - show(v))), ' · tối thiểu ', h('b', {}, yen(show(min))));
    for (const [n, el] of quickPrices) el.textContent = yen(show(n ? after(n) : min));
  };
  const step = (dir) => {
    const v = cur();
    if (v === null) return set(min);
    if (dir < 0) return set(v - bidIncrement(v - 1));
    return set(v + bidIncrement(v));
  };
  const plus = (n) => set(after(n));
  input.addEventListener('input', () => {
    // Giữ dấu chấm phân cách khi gõ, đặt lại con trỏ sau đúng số chữ số đã gõ.
    const pos = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, pos).replace(/\D/g, '').length;
    const d = input.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 10);
    input.value = d ? Number(d).toLocaleString('vi-VN') : '';
    let i = 0;
    for (let seen = 0; i < input.value.length && seen < before; i++) if (/\d/.test(input.value[i])) seen++;
    try { input.setSelectionRange(i, i); } catch { /* bỏ qua */ }
    paint();
    onChange?.();
  });
  input.addEventListener('blur', () => {
    if (input.value !== '' && back(typed()) < min) set(min);
  });
  // Điền sẵn: đặt giá mới = giá tối thiểu; đổi giá = giá cũ + một bước giá (khách sửa tiếp nếu muốn).
  if (initial) {
    input.value = fmt(show(Math.max(min, Math.round(initial))));
    input.dataset.auto = input.value;
  }
  const el = h('div', { class: 'bid-stepper' },
    h('div', { class: 'bs-row' },
      h('button', { type: 'button', class: 'bs-btn', 'aria-label': 'Giảm một bước giá', onclick: () => step(-1) }, '−'),
      input,
      h('button', { type: 'button', class: 'bs-btn', 'aria-label': 'Tăng một bước giá', onclick: () => step(1) }, '+')),
    h('div', { class: 'bs-quick' },
      [0, 1, 2, 5, 10].map((n) => {
        const price = h('b', { class: 'bs-qp' });
        quickPrices.push([n, price]);
        return h('button', { type: 'button', onclick: () => (n ? plus(n) : set(min)) }, h('span', {}, n ? `+${n} bước` : 'Tối thiểu'), price);
      })),
    hint);
  paint();
  return { el, input, value: cur };
}


// Khung ước tính tiền (dùng chung cho đặt giá và nâng giá):
// tiền hàng + ship nội địa Nhật + phí đặt hộ = giá dự kiến.
// Tiền cọc không trừ ở đây: chỉ trừ vào hóa đơn khi khách thanh toán cuối cùng.
function bidEstimate(st, ship, taxPct = 0) {
  const el = h('div', { class: 'bid-est' });
  const update = (v) => {
    const e = estimateLocal(v, st, shipKnown(ship) ? ship.feeJpy : 0, taxPct);
    setChildren(el,
      taxPct
        ? estRow(`Tiền hàng (${yen(e.goodsJpy)} gồm thuế × ${Number(st.rateVnd).toLocaleString('vi-VN')})`, fmtVnd(e.goodsVnd))
        : estRow(`Tiền hàng (${yen(v)} × ${Number(st.rateVnd).toLocaleString('vi-VN')})`, fmtVnd(e.goodsVnd)),
      estRow(`Phí ship nội địa (${shipText(ship)})`, shipKnown(ship) ? fmtVnd(e.shipVnd) : 'chưa tính'),
      estRow(`Phí đặt hộ${st.tier ? ` – hạng ${st.tier.label}` : ''} (${feeText(st)})`, fmtVnd(e.feeVnd)),
      e.payFeeJpy ? estRow(`Phí thanh toán (${yen(e.payFeeJpy)})`, fmtVnd(e.payFeeVnd)) : null,
      estRow(shipKnown(ship) ? 'Giá dự kiến' : 'Giá dự kiến (chưa gồm ship nội địa)', fmtVnd(e.totalVnd), true));
  };
  return { el, update };
}

// opts.onDone(kind, bid): gọi sau khi đặt giá / nâng giá / hủy đơn thành công (popup đặt giá nhanh dùng để tự đóng).
async function renderBidBox(box, item, opts = {}) {
  const again = () => renderBidBox(box, item, opts);
  const closed = item.status && item.status !== 'open';
  const registerBtn = () => h('a', { class: 'btn btn-bid btn-lg btn-block', href: `/register?next=${encodeURIComponent(location.pathname)}`, 'data-link': true }, 'Đăng ký');
  const loginLine = () => h('p', { class: 'bid-hint center' }, 'Đã có tài khoản? ',
    h('a', { href: `/login?next=${encodeURIComponent(location.pathname)}`, 'data-link': true }, 'Đăng nhập'));
  // Chỉ coi là tắt khi máy chủ báo rõ bidsEnabled = false (không tải được cấu hình thì vẫn hiện form; máy chủ tự kiểm tra).
  const bidsOff = serverConfig.bidsEnabled === false;
  if (!currentUser && (bidsOff || closed)) {
    setChildren(box, registerBtn(), loginLine());
    return;
  }
  if (bidsOff) {
    setChildren(box,
      h('div', { class: 'bid-head' }, h('strong', {}, 'Đặt giá qua Omise')),
      h('div', { class: 'notice' }, 'Website đang tạm ngừng nhận đặt giá hộ. Vui lòng quay lại sau.',
        currentUser.role === 'admin'
          ? [h('br'), h('b', {}, 'Quản trị viên: '), 'bật lại ở ', h('a', { href: '/admin#settings' }, 'Quản trị → Cài đặt → “Nhận đặt giá hộ”'), '.']
          : null));
    return;
  }
  const fmItem = isFmId(item.id); // Yahoo!フリマ: giá cố định, không có giờ kết thúc
  const tooLate = closed || (!fmItem && new Date(item.endTime).getTime() - Date.now() < 5 * 60 * 1000);
  const head = h('div', { class: 'bid-head' }, h('strong', {}, fmItem ? 'Mua hộ qua Omise' : 'Đặt giá qua Omise'));
  const need = Math.max(serverConfig.bidMinBalanceVnd, serverConfig.bidDepositVnd);
  const lateNotice = h('div', { class: 'notice' }, fmItem ? 'Sản phẩm đã được bán hoặc ngừng bán trên Yahoo!フリマ.' : closed ? 'Phiên đấu giá đã kết thúc.' : 'Phiên còn dưới 5 phút, không kịp đặt giá hộ.');

  if (!currentUser) {
    setChildren(box, head,
      h('p', { class: 'bid-hint' }, fmItem ? 'Thanh toán toàn bộ (giá + phí dịch vụ) khi đặt mua; không mua được hoàn lại 100%.' : `Cần số dư tối thiểu ${fmtVnd(need)}. Mỗi đơn giữ cọc ${fmtVnd(serverConfig.bidDepositVnd)}, hoàn lại nếu không thắng.`),
      tooLate ? lateNotice : null,
      registerBtn(), loginLine());
    return;
  }

  setChildren(box, head, h('div', { class: 'skeleton loading-line' }), h('div', { class: 'skeleton', style: 'height:44px' }));
  let data;
  try {
    data = await api(`/api/bids?auctionId=${encodeURIComponent(item.id)}&live=0`);
  } catch (err) {
    setChildren(box, head, h('div', { class: 'form-error' }, err.message));
    return;
  }
  const st = data.settings;
  setBalance(data.balanceVnd);
  const minBid = minCustomerBid(item);
  // opts.bidId: mở đúng đơn được chọn (vd: nút "Đổi giá" ở trang Đơn).
  const open = (opts.bidId && data.bids.find((b) => b.id === opts.bidId && OPEN_BID.includes(b.status))) || data.bids.find((b) => OPEN_BID.includes(b.status));
  const won = data.bids.find((b) => ['won', 'completed'].includes(b.status));
  if (won && !(opts.bidId && open)) {
    // Đã thắng phiên này: không cho đặt giá tiếp, chỉ dẫn tới đơn hàng (đồng bộ với giỏ hàng và Đơn đấu giá).
    setChildren(box, head, h('div', { class: 'won-box' },
      h('div', { class: 'won-title' }, fmItem ? '🎉 Omise đã mua được sản phẩm này cho bạn' : '🎉 Bạn đã thắng phiên đấu giá này'),
      h('div', {}, `Đơn ${won.code || `#${won.id}`} · giá thắng `, h('b', {}, yen(won.finalTotalJpy ?? won.finalPriceJpy))),
      h('a', { class: `btn btn-block ${won.status === 'won' ? 'btn-bid' : 'btn-primary'}`, href: '/orders', 'data-link': true },
        won.status === 'won' ? '💳 Thanh toán đơn hàng' : '📦 Xem đơn hàng')));
    const mb = document.querySelector('.mobile-bar button.btn-bid');
    if (mb) {
      mb.textContent = fmItem ? '🎉 Đã mua' : '🎉 Đã thắng';
      mb.onclick = () => navigate('/orders');
    }
    return;
  }

  const mbBid = document.querySelector('.mobile-bar button.btn-bid');
  if (mbBid) {
    mbBid.classList.remove('mb-placed');
    mbBid.textContent = open ? (open.buyNow || open.offer ? 'Xem đơn' : 'Đổi giá') : fmItem ? 'Mua ngay' : 'Đặt giá';
  }

  if (open) {
    // Sửa giá lên/xuống (kể cả đơn đã đặt trên Yahoo), tối thiểu = giá hiện tại trên Yahoo + một bước giá.
    const raiseMin = minBid;
    // Ước tính theo tỷ giá và phí đã chốt khi tạo đơn.
    const raiseEst = bidEstimate({ rateVnd: open.rateVnd, feePercent: open.feePercent, feeFixedVnd: open.feeFixedVnd, paymentFeeJpy: open.paymentFeeJpy, tier: st.tier }, item.shipping, item.taxPercent !== undefined ? itemTax(item) : Number(open.taxPercent) || 0);
    const raiseTax = item.taxPercent !== undefined ? itemTax(item) : Number(open.taxPercent) || 0;
    const raise = bidStepper(raiseMin, { placeholder: `Từ ${yen(withTax(raiseMin, raiseTax))}`, label: 'Giá tối đa mới (¥, gồm thuế)', tax: raiseTax,
      initial: Math.max(raiseMin, open.maxBidJpy + bidIncrement(open.maxBidJpy)),
      onChange: () => raiseEst.update(raise.value() ?? raiseMin) });
    raiseEst.update(raise.value() ?? raiseMin);
    const err = h('div', { class: 'form-error', hidden: true });
    const raiseForm = h('form', { class: 'bid-raise', onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      try {
        await api(`/api/bids/${open.id}`, { method: 'PATCH', json: { maxBidJpy: raise.value() } });
        toast(open.placedOnYahoo ? 'Đã đổi giá tối đa. Chúng tôi sẽ cập nhật trên Yahoo.' : 'Đã đổi giá tối đa.');
        if (opts.onDone) opts.onDone('raised', open);
        else again();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      }
    } }, raise.el, raiseEst.el, h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Đổi giá tối đa'));
    const isOver = item.price > open.maxBidJpy || (open.outbidPriceJpy !== null && open.outbidPriceJpy !== undefined);
    // Dòng trạng thái lớn (giống Yahoo): dẫn đầu / bị vượt giá / chờ Omise đặt giá.
    const strip = isOver
      ? h('div', { class: 'bid-strip over' }, '⚠️ Bạn đã bị vượt giá')
      : open.status === 'placed'
        ? h('div', { class: 'bid-strip lead' }, '👑 Bạn đang dẫn đầu')
        : h('div', { class: 'bid-strip wait' }, open.placedOnYahoo ? '⏳ Chờ cập nhật giá mới trên Yahoo' : '⏳ Đơn đang chờ Omise đặt giá');
    setChildren(box, head, strip,
      h('div', { class: `bid-current placed${open.status === 'pending' ? ' is-pending' : ''}` },
        h('div', { class: 'placed-title' }, h('span', { class: 'placed-ico', 'aria-hidden': 'true' }, '✓'),
          h('span', {}, 'Bạn đã đặt giá sản phẩm này')),
        h('div', { class: 'placed-row' },
          h('span', { class: 'placed-code' }, `Đơn ${open.code || `#${open.id}`}`),
          h('span', { class: 'placed-status' }, open.status === 'pending' ? h('span', { class: 'placed-dot' }) : null,
            open.status === 'pending' && open.placedOnYahoo ? 'Chờ cập nhật giá mới' : BID_STATUS[open.status]?.[0] || open.status)),
        open.offer
          ? h('div', { class: 'placed-note' }, open.status === 'pending'
            ? '💬 Omise đã nhận giá mặc cả của bạn và sẽ gửi cho người bán trên Yahoo!フリマ. Có trả lời sẽ báo qua thông báo và email.'
            : '💬 Đã gửi giá mặc cả cho người bán – đang chờ người bán đồng ý. Người bán đồng ý: bạn thanh toán theo giá đã mặc cả; không đồng ý: hoàn cọc.')
        : open.status === 'pending' && !open.placedOnYahoo
          ? h('div', { class: 'placed-note' }, 'Omise đã nhận đơn và sẽ đặt giá trên Yahoo cho bạn. Có kết quả sẽ báo qua thông báo và email.')
          : h('div', { class: 'placed-note' }, open.status === 'pending'
            ? 'Bạn vừa đổi giá: Omise sẽ cập nhật giá mới trên Yahoo. Đơn đã đặt trên Yahoo nên không hủy được.'
            : '🔒 Đã đặt giá trên Yahoo: không hủy được. Bạn vẫn đổi được giá tối đa (từ giá hiện tại trên Yahoo + một bước giá).'),
        h('div', { class: 'placed-max' }, open.offer ? 'Giá bạn mặc cả: ' : 'Giá tối đa của bạn: ', h('b', {}, yen(withTax(open.maxBidJpy, itemTax(item) || open.taxPercent))), h('span', { class: 'vnd' }, ` · tổng ước tính ${fmtVnd(open.estimate.totalVnd)}`)),
        open.buyNow
          ? h('div', { class: 'small muted' }, `🛒 Mua ngay – đã thanh toán trước ${fmtVnd(open.depositVnd)}. Không mua được sẽ hoàn lại toàn bộ.`)
          : h('div', { class: 'small muted' }, `Cọc ${fmtVnd(open.depositVnd)}: ${DEPOSIT_STATUS[open.depositStatus]}`),
        !open.offer && !open.buyNow && (item.price > open.maxBidJpy || (open.outbidPriceJpy !== null && open.outbidPriceJpy !== undefined)
          ? h('div', { class: 'warn-text outbid-warn' }, '⚠️ Bạn đã bị trả giá cao hơn trên Yahoo. Đổi giá bên dưới nếu muốn tiếp tục đấu.') : null)),
      tooLate ? lateNotice : open.buyNow || open.offer ? null : [h('div', { class: 'raise-label' }, 'Muốn đổi giá tối đa? (từ giá hiện tại trên Yahoo + một bước giá)'), err, raiseForm],
      h('div', { class: 'bid-links' },
        open.status === 'pending' && !open.placedOnYahoo
          ? h('button', { class: 'link-btn', type: 'button', onclick: async () => {
              if (!confirm(`Hủy đơn #${open.id}? ${open.buyNow ? 'Số tiền đã trả trước' : 'Tiền cọc'} ${fmtVnd(open.depositVnd)} sẽ được hoàn về tài khoản.`)) return;
              try {
                const r = await api(`/api/bids/${open.id}/cancel`, { method: 'POST', json: {} });
                setBalance(r.balanceVnd);
                toast('Đã hủy đơn và hoàn cọc.');
                if (opts.onDone) opts.onDone('cancelled', open);
                else again();
              } catch (ex) {
                toast(ex.message, true);
              }
            } }, 'Hủy đơn')
          : null,
        h('a', { href: '/orders', 'data-link': true }, 'Xem tất cả đơn ›')));
    return;
  }

  const wonNotice = won
    ? h('div', { class: 'notice' }, `Bạn đã thắng sản phẩm này (đơn ${won.code || `#${won.id}`}, giá ${yen(won.finalTotalJpy ?? won.finalPriceJpy)}). `, h('a', { href: '/orders', 'data-link': true }, 'Xem đơn'))
    : null;
  if (tooLate) {
    setChildren(box, head, wonNotice, lateNotice);
    return;
  }

  const enough = data.balanceVnd >= need;
  const stepper = bidStepper(minBid, { placeholder: `Từ ${yen(taxedPrice(item, minBid))}`, label: 'Giá tối đa (¥, gồm thuế)', tax: itemTax(item), initial: minBid, onChange: () => update() });
  const input = stepper.input;
  const noteIn = h('input', { type: 'text', maxlength: 500, placeholder: 'Ghi chú cho chúng tôi (không bắt buộc)', 'aria-label': 'Ghi chú' });
  const estBox = bidEstimate(st, item.shipping, itemTax(item));
  const est = estBox.el;
  const isBuyNowOnly = item.buyNowPrice && item.buyNowPrice === item.price && item.bids === 0 && item.initPrice === item.price;
  // Giá cố định (Yahoo!フリマ / chỉ mua ngay): không có ô nhập giá, ước tính theo đúng giá bán.
  const update = () => estBox.update(isBuyNowOnly ? item.buyNowPrice : stepper.value() ?? minBid);
  update();
  const err = h('div', { class: 'form-error', hidden: true });
  const canBuyNow = !!item.buyNowPrice && !isBuyNowOnly && item.buyNowPrice >= minBid;
  const submit = h('button', { class: 'btn btn-bid btn-lg btn-block', type: 'submit', disabled: !enough && !isBuyNowOnly }, isBuyNowOnly ? 'Mua ngay' : 'Đặt giá');
  // Mua ngay = trả trước toàn bộ: tiền hàng + phí đặt hộ (+ phí thanh toán) + ship nội địa nếu đã biết.
  const prepayVnd = item.buyNowPrice ? estimateLocal(item.buyNowPrice, st, shipKnown(item.shipping) ? item.shipping.feeJpy : 0, itemTax(item)).totalVnd : 0;
  const buyNowBtn = canBuyNow
    ? [h('button', { class: 'btn btn-buy btn-lg btn-block', type: 'button', onclick: () => {
        err.hidden = true;
        stepper.input.value = taxedPrice(item, item.buyNowPrice).toLocaleString('vi-VN');
        update();
        confirmStep(item.buyNowPrice, true);
      } }, `Mua ngay ${yen(taxedPrice(item, item.buyNowPrice))}`),
      h('div', { class: 'small muted center buy-note' }, `Mua ngay: thanh toán toàn bộ ${fmtVnd(prepayVnd)} ngay khi đặt`)]
    : null;
  // Yahoo!フリマ: mặc cả (từ 80% giá bán, dưới giá bán) – giữ cọc; mua ngay thì trả toàn bộ, không giữ cọc.
  const offerMin = Math.ceil(item.price * 0.8);
  const canOffer = fmItem && item.price > 1 && offerMin < item.price;
  const offerBtn = canOffer
    ? h('button', { class: 'btn btn-lg btn-block btn-offer', type: 'button', onclick: () => offerStep() }, '💬 Mặc cả')
    : null;
  const offerStep = () => {
    const oErr = h('div', { class: 'form-error', hidden: true });
    const est3 = bidEstimate(st, item.shipping, 0);
    const amount = h('input', { class: 'input offer-input', type: 'number', inputmode: 'numeric', min: offerMin, max: item.price - 1, step: 1, required: true,
      value: Math.ceil(item.price * 0.9), 'aria-label': 'Giá mặc cả (¥)', oninput: () => upd() });
    const upd = () => {
      const v = Number(amount.value);
      est3.update(v > 0 ? v : offerMin);
      chips.forEach((c) => c.classList.toggle('on', Number(c.dataset.v) === v));
    };
    const chips = [80, 85, 90, 95].map((pct) => {
      const v = Math.max(offerMin, Math.ceil((item.price * pct) / 100));
      return h('button', { class: 'qchip', type: 'button', 'data-v': v, onclick: () => { amount.value = v; upd(); } }, `${pct}% · ${yen(v)}`);
    });
    const send = h('button', { class: 'btn btn-bid btn-lg btn-block', type: 'submit', disabled: !enough }, 'Gửi giá cho người bán');
    const f = h('form', { class: 'bid-confirm offer-form', onsubmit: async (e) => {
      e.preventDefault();
      oErr.hidden = true;
      const v = Number(amount.value);
      if (!Number.isInteger(v) || v < offerMin || v >= item.price) {
        oErr.textContent = `Giá mặc cả phải từ ${yen(offerMin)} (80% giá bán) đến dưới ${yen(item.price)}.`;
        oErr.hidden = false;
        return;
      }
      if (!confirm(`Mặc cả ${yen(v)} cho sản phẩm này? Giữ cọc ${fmtVnd(st.depositVnd)} từ số dư.`)) return;
      send.disabled = true;
      try {
        const r = await api('/api/bids', { method: 'POST', json: { auctionId: item.id, maxBidJpy: v, offer: true, note: ['[Mặc cả]', noteIn.value].filter(Boolean).join(' ') } });
        setBalance(r.balanceVnd);
        cart.ids.add(item.id);
        paintCart();
        toast(`Đã gửi mặc cả (đơn #${r.bid.id}). Omise sẽ gửi giá cho người bán.`);
        askNotificationPermission();
        if (opts.onDone) opts.onDone('placed', r.bid);
        else again();
      } catch (ex) {
        oErr.textContent = ex.message;
        oErr.hidden = false;
        send.disabled = false;
      }
    } },
    h('div', { class: 'bc-title' }, '💬 Mặc cả'),
    h('div', { class: 'bc-row' }, h('span', {}, 'Giá bán hiện tại'), h('b', {}, yen(item.price))),
    h('label', { class: 'field' }, h('span', { class: 'bid-amount-label' }, `Giá mặc cả (¥) – từ ${yen(offerMin)} (80%) đến dưới ${yen(item.price)}`), amount),
    h('div', { class: 'quick-chips offer-chips' }, chips),
    est3.el,
    h('div', { class: 'bc-deposit' }, `Giữ cọc ${fmtVnd(st.depositVnd)} từ số dư (${fmtBal(data.balanceVnd)}).`, h('br'),
      '• Người bán không đồng ý / đã bán cho người khác: hoàn lại cọc.', h('br'),
      '• Người bán đồng ý: bạn thanh toán theo giá đã mặc cả (trừ cọc), quá hạn không thanh toán sẽ mất cọc.'),
    enough ? null : h('div', { class: 'warn-text' }, `Số dư cần tối thiểu ${fmtVnd(need)}. `,
      h('button', { class: 'link-btn', type: 'button', onclick: () => openTopupDialog(() => again(), { amount: need - data.balanceVnd, reason: `Nạp thêm để đủ cọc mặc cả (cần ${fmtVnd(need)}).` }) }, 'Nạp tiền')),
    oErr, send,
    h('button', { class: 'btn btn-block', type: 'button', onclick: () => setChildren(box, head, wonNotice, form) }, '‹ Quay lại'));
    setChildren(box, head, f);
    upd();
    amount.focus();
  };
  // Màn xác nhận trước khi gửi (giống bước 確認 của Yahoo): giá tối đa, tổng ước tính bằng VND, tiền cọc.
  const confirmStep = (v, buyNow = false) => {
    const est2 = bidEstimate(st, item.shipping, itemTax(item));
    est2.update(v);
    const back = h('button', { class: 'btn btn-block', type: 'button', onclick: () => setChildren(box, head, wonNotice, form) }, isBuyNowOnly ? '‹ Quay lại' : '‹ Quay lại sửa giá');
    const go = h('button', { class: `btn ${buyNow ? 'btn-buy' : 'btn-bid'} btn-lg btn-block`, type: 'button', onclick: async () => {
      go.disabled = true;
      back.disabled = true;
      const ok = await place(v, buyNow, cErr, buyNow ? prepayVnd : null);
      if (!ok) {
        go.disabled = false;
        back.disabled = false;
      }
    } }, buyNow ? 'Xác nhận mua ngay' : 'Xác nhận đặt giá');
    const cErr = h('div', { class: 'form-error', hidden: true });
    setChildren(box, head,
      h('div', { class: 'bid-confirm' },
        h('div', { class: 'bc-title' }, buyNow ? 'Xác nhận mua ngay' : 'Xác nhận đặt giá'),
        h('div', { class: 'bc-row' }, h('span', {}, buyNow ? 'Giá mua ngay' : 'Giá tối đa của bạn'), h('b', { class: 'price' }, yen(taxedPrice(item, v)))),
        itemTax(item) ? h('div', { class: 'small muted' }, `Đã gồm thuế ${itemTax(item)}% · giá đặt trên Yahoo (chưa thuế) ${yen(v)}`) : null,
        isBuyNowOnly ? null : h('div', { class: 'bc-row' }, h('span', {}, 'Giá hiện tại'), h('span', {}, yen(taxedPrice(item)), ` · ${item.bids} lượt`)),
        est2.el,
        buyNow
          ? h('div', { class: 'bc-deposit bc-prepay' },
              h('div', { class: 'bc-row' }, h('span', {}, 'Thanh toán ngay (trừ từ số dư)'), h('b', { class: 'price' }, fmtVnd(prepayVnd))),
              `Số dư hiện tại: ${fmtBal(data.balanceVnd)}.`, h('br'),
              '• Omise không mua được (đã có người mua trước): hoàn lại toàn bộ.', h('br'),
              shipKnown(item.shipping) ? '• Giá cuối thấp hơn: phần dư hoàn về ví.' : '• Phí ship nội địa Nhật chưa rõ: Omise báo sau, bạn trả thêm phần này.')
          : h('div', { class: 'bc-deposit' }, `Giữ cọc ${fmtVnd(st.depositVnd)} từ số dư (${fmtBal(data.balanceVnd)}).`, h('br'),
              '• Không thắng: hoàn lại cọc. • Thắng nhưng không thanh toán: mất cọc.'),
        buyNow && data.balanceVnd < prepayVnd
          ? h('div', { class: 'warn-text' }, `Số dư còn thiếu ${fmtVnd(prepayVnd - data.balanceVnd)}. `,
              h('button', { class: 'link-btn', type: 'button', onclick: () => openTopupDialog(() => again(), {
                amount: prepayVnd - data.balanceVnd,
                reason: `Nạp thêm để mua ngay (cần ${fmtVnd(prepayVnd)}, số dư ${fmtVnd(data.balanceVnd)}).`,
              }) }, 'Nạp tiền'))
          : null,
        buyNow ? h('div', { class: 'small muted' }, `Omise sẽ mua ngay trên ${fmItem ? 'Yahoo!フリマ' : 'Yahoo'} cho bạn với giá trên (nếu sản phẩm còn).`) : h('div', { class: 'small muted' }, 'Omise đặt giá trên Yahoo theo giá tối đa: chỉ trả giá vừa đủ để dẫn đầu, không phải trả hết giá tối đa.'),
        cErr, go, back));
  };
  const place = async (v, buyNow, errEl, expectedHoldVnd = null) => {
    errEl.hidden = true;
    try {
      const note = [buyNow ? '[Mua ngay]' : '', noteIn.value].filter(Boolean).join(' ');
      const send = () => api('/api/bids', { method: 'POST', json: { auctionId: item.id, maxBidJpy: v, note, ...(buyNow ? { buyNow: true, expectedHoldVnd } : {}) } });
      let r;
      try {
        r = await send();
      } catch (ex) {
        if (ex.code !== 'terms') throw ex;
        const ok = await termsDialog({ title: 'Điều khoản đã được cập nhật', note: 'Vui lòng đọc và đồng ý phiên bản mới để tiếp tục đặt giá.' });
        if (!ok) throw new Error('Bạn cần đồng ý điều khoản để đặt giá.');
        await acceptTermsNow();
        r = await send();
      }
      setBalance(r.balanceVnd);
      // Sản phẩm đã đặt giá tự vào giỏ hàng (máy chủ đã thêm) -> cập nhật biểu tượng giỏ và nút giỏ trên trang.
      cart.ids.add(item.id);
      paintCart();
      toast(`Đã gửi đơn #${r.bid.id}. Sản phẩm đã được thêm vào giỏ hàng.`);
      askNotificationPermission();
      if (opts.onDone) opts.onDone('placed', r.bid);
      else again();
      return true;
    } catch (ex) {
      errEl.textContent = ex.message;
      errEl.hidden = false;
      return false;
    }
  };
  const form = h('form', { onsubmit: (e) => {
    e.preventDefault();
    err.hidden = true;
    if (isBuyNowOnly) return confirmStep(item.buyNowPrice, true);
    const v = stepper.value();
    if (!v) {
      err.textContent = `Giá tối đa tối thiểu ${yen(taxedPrice(item, minBid))}.`;
      err.hidden = false;
      return;
    }
    confirmStep(isBuyNowOnly ? item.buyNowPrice : v, isBuyNowOnly);
  } },
  isBuyNowOnly
    ? h('div', { class: 'bc-row fixed-price' }, h('span', {}, fmItem ? 'Giá bán (cố định)' : 'Giá mua ngay'), h('b', { class: 'price' }, yen(taxedPrice(item, item.buyNowPrice))))
    : h('div', { class: 'field' }, h('span', { class: 'bid-amount-label' }, 'Giá đặt (giá tối đa bạn chấp nhận)', itemTax(item) ? h('small', {}, ` · đã gồm thuế ${itemTax(item)}%`) : null), stepper.el),
  h('label', { class: 'field' }, noteIn),
  est,
  h('div', { class: 'bid-balance' },
    'Số dư: ', h('b', {}, fmtBal(data.balanceVnd)),
    enough || isBuyNowOnly ? null : [' · ', h('span', { class: 'warn-text' }, `cần tối thiểu ${fmtVnd(need)}`), ' · ',
      h('button', { class: 'link-btn', type: 'button', onclick: () => openTopupDialog(() => again(), {
        amount: need - data.balanceVnd,
        reason: `Nạp thêm để đủ số dư tối thiểu ${fmtVnd(need)} khi đặt giá (số dư ${fmtVnd(data.balanceVnd)}).`,
      }) }, 'Nạp tiền')]),
  err,
  submit,
  isBuyNowOnly ? h('div', { class: 'small muted center buy-note' }, `Mua ngay: thanh toán toàn bộ ${fmtVnd(prepayVnd)} ngay khi đặt`) : null,
  buyNowBtn,
  offerBtn,
  offerBtn ? h('div', { class: 'small muted center buy-note' }, `Mặc cả từ ${yen(offerMin)} (80% giá bán) – giữ cọc ${fmtVnd(st.depositVnd)}; Mua ngay: trả toàn bộ, không cọc`) : null);
  setChildren(box, head, wonNotice, form);
}

// ---- Mã đơn hàng / mã vận đơn và phiếu nhận hàng ---------------------------------------------
async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const old = btn.textContent;
      btn.textContent = '✓';
      setTimeout(() => (btn.textContent = old), 1200);
    }
  } catch {
    prompt('Sao chép:', text);
  }
}
function codeItem(label, value, { mono = true, muted = false } = {}) {
  return h('div', { class: 'code-item' },
    h('span', { class: 'ci-label' }, label),
    h('span', { class: 'ci-row' },
      h('b', { class: `ci-value${mono ? ' mono' : ''}${muted ? ' muted' : ''}` }, value),
      muted ? null : h('button', { class: 'ci-copy', type: 'button', title: 'Sao chép', onclick: (e) => copyText(value, e.currentTarget) }, '⧉')));
}
// Phí vận chuyển Nhật–Việt của đơn (cân khi hàng về kho Việt Nam).
async function payIntl(bidId, fee) {
  if (!confirm(`Thanh toán phí vận chuyển Nhật–Việt ${fmtVnd(fee)} bằng số dư ví?`)) return false;
  try {
    const r = await api(`/api/intl/${bidId}/pay`, { method: 'POST', json: {} });
    setBalance(r.balanceVnd);
    toast('Đã thanh toán phí vận chuyển. Mã đơn hàng và địa chỉ kho đã được mở.');
    return true;
  } catch (ex) {
    toast(ex.message, true);
    if (ex.code === 'insufficient_balance') navigate('/account#wallet');
    return false;
  }
}
// Nút hủy đơn: đơn chờ đặt giá -> hoàn cọc; đơn đã thắng chưa thanh toán -> bỏ đơn, mất cọc (hỏi xác nhận kỹ).
// Đơn đã đặt giá trên Yahoo không rút lại được nên không có nút.
function cancelOrderButton(b) {
  if (!['pending', 'won'].includes(b.status)) return null;
  if (b.status === 'pending' && b.placedOnYahoo) return null; // đã đặt trên Yahoo: không rút lại được
  const won = b.status === 'won';
  return h('button', { class: 'btn btn-sm btn-cancel', type: 'button', onclick: async () => {
    const ref = b.code || `#${b.id}`;
    const msg = won
      ? `Hủy đơn ${ref} đã thắng?\n\nBạn sẽ KHÔNG nhận hàng và MẤT tiền cọc ${fmtVnd(b.depositVnd)} (không hoàn lại).\nThao tác này không thể hoàn tác.`
      : `Hủy đơn ${ref}? Chúng tôi sẽ không đặt giá cho sản phẩm này và tiền cọc ${fmtVnd(b.depositVnd)} được hoàn về ví.`;
    if (!confirm(msg)) return;
    const typed = won ? (prompt('Gõ HUY để xác nhận bỏ đơn và mất tiền cọc:') || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase() : '';
    if (won && typed !== 'HUY') return toast('Đã giữ lại đơn.');
    try {
      const r = await api(`/api/bids/${b.id}/cancel`, { method: 'POST', json: won ? { confirmForfeit: true } : {} });
      setBalance(r.balanceVnd);
      toast(won ? 'Đã hủy đơn. Tiền cọc không được hoàn lại.' : 'Đã hủy đơn và hoàn cọc về ví.');
      renderOrders();
    } catch (ex) {
      toast(ex.message, true);
    }
  } }, won ? '✕ Hủy đơn (mất cọc)' : '✕ Hủy đơn');
}

function intlBox(b, onPaid = () => renderOrders()) {
  const t = b.intl;
  if (t.paid) {
    return h('div', { class: 'intl-box paid' }, '✅ Đã thanh toán phí vận chuyển Nhật–Việt',
      t.feeVnd !== null ? [': ', h('b', {}, fmtVnd(t.feeVnd)), t.weightKg ? ` (${t.weightKg} kg)` : '',
        t.surchargeVnd ? h('div', { class: 'small muted' }, `Gồm phụ phí ${fmtVnd(t.surchargeVnd)}${t.surchargeNote ? ` – ${t.surchargeNote}` : ''}`) : null] : '');
  }
  if (t.feeVnd === null) {
    return h('div', { class: 'intl-box' }, '✈️ Phí vận chuyển Nhật–Việt: ', h('b', {}, 'chưa tính'),
      h('div', { class: 'small muted' }, 'Hàng được cân khi về kho Việt Nam, tính theo ', h('a', { href: '/shipping', 'data-link': true }, 'bảng giá'),
        t.prepayRequired ? '. Thanh toán phí này để nhận mã đơn hàng và địa chỉ kho.' : '.'));
  }
  return h('div', { class: 'intl-box due' },
    h('div', {}, '✈️ Phí vận chuyển Nhật–Việt', t.weightKg ? ` (${t.weightKg} kg)` : '', ': ', h('b', { class: 'price' }, fmtVnd(t.feeVnd))),
    t.surchargeVnd ? h('div', { class: 'intl-break small' },
      h('div', {}, 'Cước vận chuyển: ', h('b', {}, fmtVnd(t.shipVnd))),
      h('div', {}, 'Phụ phí: ', h('b', {}, fmtVnd(t.surchargeVnd)), t.surchargeNote ? ` – ${t.surchargeNote}` : '')) : null,
    t.note ? h('div', { class: 'small muted' }, t.note) : null,
    t.prepayRequired ? h('div', { class: 'small' }, '🔒 Thanh toán để nhận mã đơn hàng, phiếu nhận hàng và địa chỉ kho.') : null,
    b.status !== 'completed'
      ? h('div', { class: 'small intl-wait' }, '① Thanh toán tiền hàng trước → ② sau đó thanh toán phí vận chuyển này.')
      : h('button', { class: 'btn btn-sm btn-bid', type: 'button', onclick: async () => { if (await payIntl(b.id, t.feeVnd)) onPaid(); } }, `Thanh toán ${fmtVnd(t.feeVnd)} bằng số dư`));
}

// Trang "Bảng giá vận chuyển Nhật–Việt" + máy tính ước tính theo cân.
async function renderShipping() {
  document.title = 'Bảng giá ship hàng Nhật về Việt Nam | Omise';
  renderCatnav(null);
  setChildren(app, h('div', { class: 'terms-page' }, h('div', { class: 'skeleton', style: 'height:300px' })));
  let d;
  try {
    d = await cachedApi('/api/shipping-rates');
  } catch (ex) {
    return renderError(ex.message);
  }
  setChildren(app, h('article', { class: 'terms-page panel shipping-page' },
    h('div', { class: 'notice ship-explain' },
      h('b', {}, 'Lưu ý: '), 'Phí vận chuyển Nhật–Việt ', h('b', {}, 'không nằm trong tiền thanh toán đơn hàng'),
      '. Hàng được cân khi về kho Việt Nam, tính theo bảng giá dưới đây; bạn thanh toán phí này ',
      d.prepayRequired ? h('b', {}, 'trước khi nhận hàng — thanh toán xong mới hiện mã đơn hàng và địa chỉ kho.') : 'khi nhận hàng.'),
    h('div', { class: 'terms-body rates-body', html: d.html })));
}

function codeStrip(b) {
  const j = b.journey || {};
  return h('div', { class: 'code-strip' },
    b.code ? codeItem('Mã đơn hàng', b.code) : codeItem('Mã đơn hàng', '🔒 Hiện sau khi thanh toán phí vận chuyển Nhật–Việt', { mono: false, muted: true }),
    b.delivery?.tracking ? codeItem('Mã giao hàng tại VN', b.delivery.tracking) : null);
}

async function slipDialog(bidId) {
  let s;
  try {
    s = await api(`/api/bids/${bidId}/slip`);
  } catch (ex) {
    return toast(ex.message, true);
  }
  const j = s.journey || {};
  const d = s.delivery;
  const qr = h('div', { class: 'slip-qr', html: s.qrSvg }); // SVG do máy chủ tạo từ mã đơn
  const row = (k, v) => (v ? h('div', { class: 'slip-row' }, h('span', {}, k), h('b', {}, v)) : null);
  const slip = h('div', { class: 'slip slip-print' },
    h('div', { class: 'slip-head' }, h('img', { src: '/logo.png', alt: 'Omise', class: 'slip-logo' }), h('div', {}, h('b', {}, 'PHIẾU NHẬN HÀNG'), h('div', { class: 'small muted' }, 'Xuất trình tại kho để đối chiếu'))),
    h('div', { class: 'slip-main' },
      qr,
      h('div', { class: 'slip-codes' },
        h('div', { class: 'small muted' }, 'Mã đơn hàng'),
        h('div', { class: 'slip-code' }, s.code),
        d?.tracking ? [h('div', { class: 'small muted', style: 'margin-top:8px' }, 'Mã giao hàng tại Việt Nam'), h('div', { class: 'slip-track' }, d.tracking)] : null)),
    h('div', { class: 'slip-info' },
      row('Sản phẩm', s.titleVi || s.title),
      row('Khách hàng', s.customer.name || s.customer.email),
      row('Số điện thoại', s.customer.phone || d?.phone || '—'),
      row('Email', s.customer.email),
      d ? row(d.method === 'pickup' ? 'Nhận tại' : 'Giao tới', d.address) : row('Nhận hàng', 'Chưa chọn cách nhận hàng'),
      row('Tình trạng', { won: 'Chờ thanh toán', paid: 'Chờ người bán gửi', to_jp: 'Đang tới kho Nhật', to_vn: 'Đang về Việt Nam', at_vn: 'Đã về kho Việt Nam', shipping_vn: 'Đang giao', ready: 'Sẵn sàng lấy tại kho', done: 'Đã nhận' }[j.stage] || '')));
  const dlg = h('dialog', { class: 'dialog slip-dialog' },
    slip,
    h('div', { class: 'dialog-actions no-print' },
      h('button', { class: 'btn', type: 'button', onclick: () => copyText(s.code) }, 'Sao chép mã'),
      h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Đóng'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => window.print() }, '🖨 In phiếu')));
  dlg.addEventListener('close', () => {
    document.body.classList.remove('printing-slip');
    dlg.remove();
  });
  document.body.classList.add('printing-slip');
  document.body.append(dlg);
  dlg.showModal();
}

// ---- Giao hàng sau khi thanh toán ------------------------------------------------------------
function deliveryBox(d) {
  return h('div', { class: `delivery-box st-${d.status}` },
    h('div', { class: 'db-head' },
      h('b', {}, d.method === 'ship' ? '🚚 Giao tận nơi' : '🏬 Nhận tại kho'),
      h('span', { class: 'badge' }, d.statusLabel)),
    h('div', {}, d.method === 'ship' ? `${d.name} · ${d.phone}` : [d.name, d.phone ? ` · ${d.phone}` : '']),
    h('div', { class: 'small' }, d.address),
    d.locked ? h('div', { class: 'small db-locked' }, 'Vui lòng chờ xác nhận phí vận chuyển Nhật -> Việt') : null,
    d.tracking ? h('div', { class: 'small' }, 'Mã vận đơn: ', h('b', {}, d.tracking)) : null,
    d.note ? h('div', { class: 'small muted' }, 'Ghi chú: ', d.note) : null);
}

async function deliveryDialog(b) {
  let opts;
  try {
    opts = await api('/api/delivery/options');
  } catch (ex) {
    return toast(ex.message, true);
  }
  const d = b.delivery;
  const fill = d?.method === 'ship' ? d : opts.lastAddress;
  let method = d?.method || 'ship';
  const err = h('div', { class: 'form-error', hidden: true });
  const name = h('input', { class: 'dl-input', name: 'name', maxlength: 100, autocomplete: 'name', value: fill?.name || '', placeholder: 'Họ tên người nhận' });
  const phone = h('input', { class: 'dl-input', name: 'phone', type: 'tel', inputmode: 'tel', maxlength: 20, autocomplete: 'tel', value: fill?.phone || currentUser?.phone || '', placeholder: 'Số điện thoại' });
  const address = h('textarea', { class: 'dl-input', name: 'address', rows: 3, maxlength: 500, autocomplete: 'street-address', placeholder: 'Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành phố' });
  address.value = fill?.address || '';
  const note = h('input', { class: 'dl-input', maxlength: 500, value: d?.note || '', placeholder: 'Ghi chú (không bắt buộc), ví dụ: giờ nhận hàng' });
  let whId = d?.warehouseId || opts.warehouses[0]?.id || null;
  const whList = h('div', { class: 'wh-list' }, opts.warehouses.length
    ? opts.warehouses.map((w) => h('label', { class: 'wh-item' },
        h('input', { type: 'radio', name: 'wh', value: w.id, checked: w.id === whId, onchange: () => (whId = w.id) }),
        h('div', {},
          h('b', {}, w.name),
          h('div', { class: 'small' }, w.address),
          w.hours ? h('div', { class: 'small muted' }, `Giờ mở cửa: ${w.hours}`) : null,
          w.phone ? h('div', { class: 'small muted' }, `ĐT: ${w.phone}`) : null,
          w.note ? h('div', { class: 'small muted' }, w.note) : null,
          w.mapUrl ? h('a', { class: 'small', href: w.mapUrl, target: '_blank', rel: 'noopener' }, 'Xem bản đồ ↗') : null)))
    : h('p', { class: 'muted small' }, 'Hiện chưa có kho nhận hàng. Vui lòng chọn giao tận nơi.'));
  const shipPane = h('div', { class: 'dl-pane' },
    h('label', { class: 'field' }, h('span', {}, 'Người nhận'), name),
    h('label', { class: 'field' }, h('span', {}, 'Số điện thoại'), phone),
    h('label', { class: 'field' }, h('span', {}, 'Địa chỉ nhận hàng'), address));
  const pickPane = h('div', { class: 'dl-pane' }, whList);
  const tabs = [['ship', '🚚 Giao tận nơi'], ['pickup', '🏬 Nhận tại kho']].map(([k, label]) =>
    h('button', { type: 'button', class: 'dl-tab', 'aria-pressed': String(method === k), onclick: () => setMethod(k) }, label));
  const setMethod = (k) => {
    method = k;
    tabs.forEach((t, i) => t.setAttribute('aria-pressed', String(['ship', 'pickup'][i] === k)));
    shipPane.hidden = k !== 'ship';
    pickPane.hidden = k !== 'pickup';
  };
  setMethod(method);
  const save = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Xác nhận');
  const dlg = h('dialog', { class: 'dialog delivery-dialog' },
    h('form', { method: 'dialog', onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      save.disabled = true;
      try {
        await api(`/api/delivery/${b.id}`, { method: 'PUT', json: method === 'ship'
          ? { method, name: name.value, phone: phone.value, address: address.value, note: note.value }
          : { method, warehouseId: whId, name: currentUser?.name, note: note.value } });
        dlg.close();
        toast('Đã lưu cách nhận hàng. Chúng tôi sẽ báo khi hàng được gửi/sẵn sàng.');
        renderOrders();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        save.disabled = false;
      }
    } },
    h('h2', {}, `Nhận hàng – đơn #${b.id}`),
    h('p', { class: 'muted small' }, b.titleVi || b.title),
    h('div', { class: 'dl-tabs', role: 'group' }, tabs),
    shipPane, pickPane,
    h('label', { class: 'field' }, h('span', {}, 'Ghi chú'), note),
    err,
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Hủy'),
      save)));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

// ---- Hành trình đơn hàng ------------------------------------------------------------------------
const JOURNEY_ORDER = ['won', 'paid', 'to_jp', 'to_vn', 'at_vn', 'shipping_vn', 'ready', 'done'];
const timeAgo = (isoStr) => {
  if (!isoStr) return '';
  const m = Math.round((Date.now() - new Date(isoStr).getTime()) / 60000);
  return m < 1 ? 'vừa xong' : m < 60 ? `${m} phút trước` : m < 1440 ? `${Math.round(m / 60)} giờ trước` : new Date(isoStr).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
};
const fmtWhen = (isoStr) => (isoStr ? new Date(isoStr).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '');

function journeyCard(o) {
  const j = o.journey || { stage: o.status === 'completed' ? 'paid' : 'won' };
  const at = JOURNEY_ORDER.indexOf(j.stage);
  const pickup = o.deliveryMethod === 'pickup';
  const evAt = (kind) => o.events.find((e) => e.kind === kind)?.at;
  // Đã có phí ship Nhật–Việt mà chưa trả -> luôn hiện ô thanh toán ở đầu thẻ, ở bất kỳ bước nào.
  const intlDue = !!(o.intl && !o.intl.paid && o.intl.feeVnd !== null && o.intl.feeVnd !== undefined);
  const steps = [
    { key: 'won', idx: 0, title: 'Thắng đấu giá', when: evAt('won') },
    { key: 'paid', idx: 1, title: 'Đã thanh toán', when: evAt('paid'),
      cur: h('div', { class: 'small' }, 'Vui lòng thanh toán hóa đơn ở tab "Đã thắng" để chúng tôi thanh toán cho người bán.') },
    { key: 'to_jp', idx: 2, title: 'Người bán gửi hàng tới kho Nhật', when: evAt('shipped_jp'),
      cur: h('div', { class: 'small muted' }, 'Người bán đang gửi hàng tới kho Nhật. Chúng tôi sẽ báo khi hàng tới kho.') },
    { key: 'to_vn', idx: 3, title: at >= 4 ? 'Đã tới kho Nhật · vận chuyển về Việt Nam' : 'Đã tới kho Nhật · đang vận chuyển về kho Việt Nam', when: j.jpArrivedAt,
      cur: h('div', { class: 'small' }, '✈️ Hàng đang trên đường về kho Việt Nam. Chúng tôi sẽ báo ngay khi hàng tới.') },
    { key: 'at_vn', idx: 4, title: 'Đã về kho Việt Nam', when: j.vnArrivedAt,
      cur: o.intl && !o.intl.paid && o.intl.prepayRequired && !intlDue ? intlBox({ id: o.id, status: o.status, intl: o.intl })
        : !o.deliveryMethod
        ? h('div', {}, h('div', { class: 'small' }, 'Hãy chọn cách nhận hàng.'),
            h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => deliveryDialog({ id: o.id, title: o.title, titleVi: o.titleVi, delivery: null }) }, '🚚 Tùy chọn giao hàng'))
        : h('div', { class: 'small' }, pickup ? `Chuẩn bị để bạn tới lấy tại ${o.deliveryAddress}.` : `Chuẩn bị giao tới ${o.deliveryAddress}.`) },
    { key: 'final', idx: 5, title: pickup ? 'Nhận hàng tại kho' : o.deliveryMethod === 'ship' ? 'Giao hàng tới bạn' : 'Giao / nhận hàng', when: evAt('dl_delivered'),
      cur: j.stage === 'ready' ? h('div', {}, h('div', { class: 'small' }, '🏬 Hàng đã sẵn sàng. Mời bạn tới lấy tại ', h('b', {}, o.deliveryAddress), '.'),
          o.code ? h('button', { class: 'slip-cta', type: 'button', onclick: () => slipDialog(o.id) },
            h('span', { class: 'slip-cta-icon', 'aria-hidden': 'true' }, '🧾'),
            h('span', {}, h('b', {}, 'Phiếu nhận hàng'), h('small', {}, 'Mở phiếu (mã QR) để đưa nhân viên kho'))) : null)
        : j.stage === 'shipping_vn' ? h('div', { class: 'small' }, '🚚 Đang giao tới ', h('b', {}, o.deliveryAddress), o.deliveryTracking ? [' · mã vận đơn ', h('b', {}, o.deliveryTracking)] : null)
        : null },
  ];
  // Vị trí hiện tại trên dòng thời gian (0..5); "done" = mọi bước hoàn tất.
  const curIdx = { won: 1, paid: 2, to_jp: 2, to_vn: 3, at_vn: 4, shipping_vn: 5, ready: 5, done: 6 }[j.stage] ?? 1;
  const stepState = (i) => (i < curIdx ? 'done' : i === curIdx ? 'current' : 'todo');
  const headline = { won: 'Chờ thanh toán', paid: 'Chờ người bán gửi hàng', to_jp: 'Đang giao tới kho Nhật', to_vn: 'Đang vận chuyển về kho Việt Nam', at_vn: 'Đã về kho Việt Nam', shipping_vn: 'Đang giao tới bạn', ready: 'Sẵn sàng lấy tại kho', done: 'Đã hoàn thành' }[j.stage];
  return h('article', { class: 'order-card journey-card' },
    h('a', { class: 'order-img', href: `/item/${o.auctionId}`, 'data-link': true }, o.image ? img(o.image) : null),
    h('div', { class: 'order-body' },
      h('div', { class: 'order-top' }, h('b', { class: 'order-code' }, o.code || `#${o.id}`), h('span', { class: `badge jn-badge st-${j.stage}` }, headline)),
      h('a', { class: 'order-title', href: `/item/${o.auctionId}`, 'data-link': true, title: o.title }, o.titleVi || o.title),
      intlDue ? intlBox({ id: o.id, status: o.status, intl: o.intl }, () => renderOrders()) : null,
      h('ol', { class: 'jn-steps' }, steps.map((st) => {
        const state = stepState(st.idx);
        return h('li', { class: `jn-step ${state}` },
          h('span', { class: 'jn-dot', 'aria-hidden': 'true' }, state === 'done' ? '✓' : ''),
          h('div', { class: 'jn-body' },
            h('div', { class: 'jn-title' }, st.title, st.when && state !== 'todo' ? h('span', { class: 'jn-when' }, fmtWhen(st.when)) : null),
            state === 'current' && st.cur ? st.cur : null,
            null));
      })),
      o.events.length
        ? h('details', { class: 'jn-log' }, h('summary', {}, `Lịch sử (${o.events.length})`),
            h('ul', {}, o.events.slice().reverse().map((e) => h('li', {}, h('span', { class: 'jn-when' }, fmtWhen(e.at)), ' ', h('b', {}, e.title), e.detail ? [' – ', e.detail] : null))))
        : null));
}

async function drawJourney(list) {
  setChildren(list, h('div', { class: 'skeleton', style: 'height:160px' }));
  let data;
  try {
    data = await cachedApi('/api/journey');
  } catch (err) {
    return setChildren(list, h('div', { class: 'form-error' }, err.message));
  }
  setChildren(list,
    h('p', { class: 'muted small' }, 'Vị trí hàng được tự kiểm tra với hãng vận chuyển tại Nhật mỗi ngày lúc 12:00 (và mỗi khi bạn mở trang này). Khi hàng tới kho Nhật và về kho Việt Nam, chúng tôi sẽ báo cho bạn.'),
    data.orders.length ? data.orders.map(journeyCard) : h('div', { class: 'error-box' }, h('h2', {}, 'Chưa có đơn nào đang giao'), h('p', { class: 'muted' }, 'Đơn đã thắng đấu giá sẽ hiện ở đây.')));
}

// Trang "Đơn đấu giá của tôi".
let ordersFilter = 'all';
let ordersSub = 'all';
const openRows = new Set();
const CUSTOMER_TODO = { raise: '⚠️ Bị vượt giá – đổi giá', pay_goods: '💳 Thanh toán tiền hàng', pay_intl: '✈️ Trả phí ship Nhật–Việt', choose_delivery: '🚚 Chọn cách nhận hàng', pickup: '🏬 Tới kho lấy hàng', received: '📦 Đã nhận được hàng?' };
async function renderOrders() {
  document.title = 'Đơn đấu giá – Omise';
  if (!currentUser) return navigate('/login?next=%2Forders', { replace: true });
  setChildren(app, h('div', { class: 'orders' }, h('div', { class: 'skeleton loading-line', style: 'width:220px;height:24px' }),
    Array.from({ length: 4 }, () => h('div', { class: 'skeleton', style: 'height:110px;margin-top:10px' }))));
  let data;
  try {
    data = await cachedApi('/api/bids');
  } catch (err) {
    renderError(err.message, null, err.status);
    return;
  }
  setBalance(data.balanceVnd);
  const isOutbid = (b) => OPEN_BID.includes(b.status) && ((b.live && b.live.price > b.maxBidJpy) || (b.outbidPriceJpy !== null && b.outbidPriceJpy !== undefined));
  const groups = {
    all: ['Tất cả', () => true],
    open: ['Đang đấu', (b) => OPEN_BID.includes(b.status)],
    won: ['Đã thắng', (b) => ['won', 'completed'].includes(b.status)],
    closed: ['Không thắng / Đã hủy', (b) => ['lost', 'rejected', 'cancelled', 'forfeited'].includes(b.status)],
    journey: ['🧭 Hành trình', (b) => ['won', 'completed'].includes(b.status) && !b.finishedAt],
  };
  const subs = {
    all: ['Tất cả', () => true],
    leading: ['Đang dẫn đầu', (b) => !isOutbid(b)],
    outbid: ['Bị vượt giá', isOutbid],
  };
  const tabParam = new URLSearchParams(location.search).get('tab');
  // Mở trang Đơn: mặc định "Tất cả"; tab đang chọn được ghi vào địa chỉ (?tab=…) để quay lại / tải lại vẫn giữ đúng tab.
  ordersFilter = Object.keys(groups).includes(tabParam) ? tabParam : 'all';
  const list = h('div', { class: 'order-list orow-list' });
  const tabs = Object.entries(groups).map(([key, [label, fn]]) =>
    h('button', { type: 'button', 'aria-pressed': String(ordersFilter === key), onclick: () => {
      ordersFilter = key;
      const u = new URL(location.href);
      if (key === 'all') u.searchParams.delete('tab'); else u.searchParams.set('tab', key);
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
      tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.k === key)));
      draw();
    }, 'data-k': key, class: data.bids.filter(fn).length ? null : 'zero' }, h('span', {}, label), h('span', { class: 'seg-n' }, data.bids.filter(fn).length)));
  tabs.forEach((t, i) => (t.dataset.k = Object.keys(groups)[i]));

  function draw() {
    if (ordersFilter === 'journey') return drawJourney(list);
    let items = data.bids.filter(groups[ordersFilter][1]);
    // Tab "Đang đấu": lọc thêm Đang dẫn đầu / Bị vượt giá (giống Yahoo).
    const subBar = ordersFilter === 'open' && items.length
      ? h('div', { class: 'chips orow-sub' }, Object.entries(subs).map(([k, [label, fn]]) => h('button', {
          type: 'button', class: `chip${ordersSub === k ? ' active' : ''}`, onclick: () => { ordersSub = k; draw(); },
        }, `${label} (${items.filter(fn).length})`)))
      : null;
    if (ordersFilter === 'open') items = items.filter(subs[ordersSub]?.[1] || (() => true));
    setChildren(list, subBar, items.length ? items.map(orderRow) : h('div', { class: 'error-box' },
      h('h2', {}, 'Chưa có đơn nào'), h('p', { class: 'muted' }, 'Mở một sản phẩm và bấm “Đặt giá” để tạo đơn.')));
  }

  // Việc khách cần làm tiếp theo cho mỗi đơn -> một nút chính.
  function customerCta(b, row) {
    const fl = b.flow || {};
    const expand = () => {
      if (row) {
        row.open();
        row.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      // Từ khối "Bạn cần làm": mở đúng đơn trong danh sách bên dưới.
      ordersFilter = 'all';
      tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.k === 'all')));
      openRows.add(b.id);
      draw();
      document.getElementById(`order-${b.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    switch (fl.customerAction) {
      case 'raise': return h('button', { class: 'btn btn-sm btn-bid', type: 'button', onclick: () => quickBidDialog(b.auctionId, { bidId: b.id, onDone: () => renderOrders() }) }, '✏️ Đổi giá');
      case 'pay_goods': return h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: expand }, `💳 Thanh toán ${b.invoice ? fmtVnd(b.invoice.dueVnd) : ''}`);
      case 'pay_intl': return h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: expand }, `💳 Trả phí ship ${b.intl?.feeVnd ? fmtVnd(b.intl.feeVnd) : ''}`);
      case 'choose_delivery': return h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => deliveryDialog(b) }, '🚚 Chọn cách nhận hàng');
      case 'pickup': return b.code ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => slipDialog(b.id) }, '🧾 Phiếu nhận hàng') : null;
      case 'received': return h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async () => {
        if (!confirm('Xác nhận bạn đã nhận được hàng? Đơn sẽ được đánh dấu hoàn thành.')) return;
        try {
          await api(`/api/delivery/${b.id}/received`, { method: 'POST', json: {} });
          toast('Cảm ơn bạn! Đơn đã hoàn thành.');
          await pageCache.refresh('/api/bids').catch(() => {});
          renderOrders();
        } catch (ex) {
          toast(ex.message, true);
        }
      } }, '✅ Đã nhận hàng');
      default: return null;
    }
  }

  // Dòng gọn kiểu "My Auction": ảnh, tên, giá, thời gian, một nút; bấm để xem chi tiết (hóa đơn, vận chuyển…).
  function orderRow(b) {
    const fl = b.flow || {};
    const live = b.live;
    const open = OPEN_BID.includes(b.status);
    const outbid = isOutbid(b);
    const left = open ? timeLeftShort(live?.endTime || b.endTime) : null;
    const detail = h('div', { class: 'orow-detail' });
    const el = h('article', { class: `orow${outbid ? ' is-outbid' : ''}${fl.customerAction ? ' needs-action' : ''}`, id: `order-${b.id}` });
    const ctl = {
      el,
      open: () => {
        if (!detail.firstChild) detail.append(orderCard(b, true));
        el.classList.add('open');
        openRows.add(b.id);
        moreBtn.textContent = 'Thu gọn ▴';
      },
      close: () => {
        el.classList.remove('open');
        openRows.delete(b.id);
        moreBtn.textContent = 'Chi tiết ▾';
      },
    };
    const moreBtn = h('button', { class: 'btn btn-sm btn-ghost orow-more', type: 'button', 'aria-expanded': 'false', onclick: () => {
      if (el.classList.contains('open')) ctl.close(); else ctl.open();
      moreBtn.setAttribute('aria-expanded', String(el.classList.contains('open')));
    } }, 'Chi tiết ▾');
    // Cột giá / thời gian kiểu "My Auction" của Yahoo.
    const col = (label, value, cls = '') => h('div', { class: `orow-col ${cls}` }, h('span', { class: 'orow-lbl' }, label), value);
    const endAt = live?.endTime || b.endTime;
    const shortDt = (d) => new Date(d).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const cur = open
      ? col('Giá hiện tại', h('span', {}, h('b', { class: 'price' }, live ? yen(live.priceTaxIn || live.price) : '—'), live ? h('small', {}, ` ${live.bids} lượt`) : null), 'c-cur')
      : col(b.finalPriceJpy ? 'Giá thắng' : 'Giá cuối', h('b', { class: b.finalPriceJpy ? 'price' : '' }, b.finalPriceJpy ? yen(b.finalTotalJpy ?? b.finalPriceJpy) : '—'), 'c-cur');
    const mine = b.invoice && !b.invoice.paid && b.status === 'won'
      ? col('Cần trả', h('b', {}, fmtVnd(b.invoice.dueVnd)), 'c-mine')
      : col('Giá của bạn', h('b', {}, yen(withTax(b.maxBidJpy, b.taxPercent))), 'c-mine');
    const time = open
      ? col('Còn lại', h('span', { class: `orow-left${left?.soon ? ' soon' : ''}` }, h('i', { class: 'ic ic-time', 'aria-hidden': 'true' }), left ? (left.ended ? 'Đã kết thúc' : left.text) : '—',
          endAt ? h('small', {}, `${shortDt(endAt)} kết thúc`) : null), 'c-time')
      : b.status === 'won' && b.payDueAt
        ? col('Hạn thanh toán', h('span', { class: `orow-left${b.payOverdue ? ' soon' : ''}` }, h('i', { class: 'ic ic-time', 'aria-hidden': 'true' }), shortDt(b.payDueAt)), 'c-time')
        : col('Kết thúc', h('span', { class: 'orow-left' }, endAt ? shortDt(endAt) : '—'), 'c-time');
    el.append(
      h('a', { class: 'orow-img', href: `/item/${b.auctionId}`, 'data-link': true }, b.image ? img(b.image) : null),
      h('div', { class: 'orow-main' },
        h('a', { class: 'orow-title', href: `/item/${b.auctionId}`, 'data-link': true, title: b.title }, b.titleVi || b.title),
        h('div', { class: 'orow-meta' },
          h('span', { class: `badge flow-badge flow-${fl.stage || ''}${outbid ? ' flow-outbid' : ''}` }, open && !outbid && b.status === 'placed' ? '👑 Đang dẫn đầu' : fl.label || BID_STATUS[b.status]?.[0]),
          h('span', { class: 'small muted' }, ` ${b.code || `#${b.id}`}`))),
      cur, mine, time,
      h('div', { class: 'orow-act' }, customerCta(b, ctl), moreBtn),
      detail);
    if (openRows.has(b.id)) ctl.open();
    return el;
  }

  // Khối "Bạn cần làm": các đơn đang chờ khách (đổi giá, thanh toán, trả phí ship, chọn cách nhận, tới lấy hàng).
  const todo = data.bids.filter((b) => b.flow?.customerAction && !(b.flow.customerAction === 'pickup' && !b.code));
  const todoBox = todo.length
    ? h('section', { class: 'todo-box' }, h('h2', {}, `👉 Bạn cần làm (${todo.length})`),
        todo.map((b) => h('div', { class: 'todo-line' },
          h('span', { class: 'todo-what' }, h('b', {}, CUSTOMER_TODO[b.flow.customerAction] || b.flow.label), ' · ',
            h('a', { href: `#order-${b.id}`, onclick: (e) => {
              e.preventDefault();
              ordersFilter = 'all';
              tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.k === 'all')));
              openRows.add(b.id);
              draw();
              document.getElementById(`order-${b.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } }, (b.titleVi || b.title || '').slice(0, 70))),
          customerCta(b, null) || null)))
    : null;

  function orderCard(b, compact = false) {
    const live = b.live;
    const left = live ? timeLeftShort(live.endTime) : null;
    // Bị vượt giá: giá Yahoo cao hơn giá tối đa, hoặc admin/hệ thống đã ghi nhận bị vượt (tới khi khách đổi giá).
    const outbid = OPEN_BID.includes(b.status) && ((live && live.price > b.maxBidJpy) || (b.outbidPriceJpy !== null && b.outbidPriceJpy !== undefined));
    return h('article', { class: `order-card${compact ? ' compact' : ''}` },
      compact ? null : h('a', { class: 'order-img', href: `/item/${b.auctionId}`, 'data-link': true }, b.image ? img(b.image) : null),
      h('div', { class: 'order-body' },
        h('div', { class: 'order-top' },
          h('span', { class: 'small muted' }, h('b', { class: 'order-code' }, b.code || `#${b.id}`), ` · ${new Date(b.createdAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}`),
          statusBadge(b.finishedAt ? 'finished' : b.status)),
        compact ? null : h('a', { class: 'order-title', href: `/item/${b.auctionId}`, 'data-link': true, title: b.title }, b.titleVi || b.title),
        h('div', { class: 'order-facts' },
          h('div', {}, h('span', {}, b.taxPercent ? 'Giá tối đa (gồm thuế)' : 'Giá tối đa'), h('b', {}, yen(withTax(b.maxBidJpy, b.taxPercent)))),
          b.finalPriceJpy ? h('div', {}, h('span', {}, 'Giá thắng'), h('b', { class: 'price' }, yen(b.finalTotalJpy ?? b.finalPriceJpy))) : null,
          b.status === 'won' && b.payDueAt ? h('div', {}, h('span', {}, 'Hạn thanh toán'), h('b', { class: b.payOverdue ? 'price' : '' }, new Date(b.payDueAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }))) : null,
          live ? h('div', {}, h('span', {}, live.taxPercent ? 'Giá hiện tại (gồm thuế)' : 'Giá hiện tại'), h('b', { class: outbid ? 'price' : '' }, yen(live.priceTaxIn || live.price)), h('small', {}, ` · ${live.bids} lượt`)) : null,
          left ? h('div', {}, h('span', {}, 'Còn lại'), h('b', { class: left.soon ? 'price' : '' }, left.text)) : null,
          h('div', {}, h('span', {}, `${b.finalPriceJpy ? 'Tổng' : 'Tổng tối đa'} ${b.shipFeeJpy !== null ? '(gồm ship)' : '(chưa ship)'}`), h('b', {}, fmtVnd(b.estimate.totalVnd))),
          h('div', {}, h('span', {}, b.buyNow ? 'Đã trả trước (mua ngay)' : 'Tiền cọc'), h('b', {}, fmtVnd(b.depositVnd)), h('small', {}, ` · ${DEPOSIT_STATUS[b.depositStatus]}`)),
          null),
        outbid ? h('div', { class: 'warn-text' }, 'Đang bị vượt giá. Đổi giá nếu muốn tiếp tục đấu.') : null,
        ['won', 'completed'].includes(b.status) ? codeStrip(b) : null,
        b.invoice ? invoiceBox(b) : null,
        b.intl ? intlBox(b) : null,
        b.finishedAt ? h('div', { class: 'order-note finished-note' }, '✅ Đơn hàng đã hoàn thành. Cảm ơn bạn đã sử dụng dịch vụ!')
          : b.delivery ? deliveryBox(b.delivery) : b.status === 'completed' ? h('div', { class: 'order-note delivery-todo' }, '🚚 Đơn đã thanh toán. Hãy chọn cách nhận hàng.') : null,
        // Chỉ khi hàng đã sẵn sàng lấy tại kho mới hiện phiếu nhận hàng (nổi bật để khách mang tới kho).
        !b.finishedAt && b.delivery?.status === 'ready' && b.code
          ? h('button', { class: 'slip-cta', type: 'button', onclick: () => slipDialog(b.id) },
              h('span', { class: 'slip-cta-icon', 'aria-hidden': 'true' }, '🧾'),
              h('span', {}, h('b', {}, 'Phiếu nhận hàng'), h('small', {}, 'Hàng đã sẵn sàng – mở phiếu (mã QR) để đưa nhân viên kho'))
            )
          : null,
        b.adminNote ? h('div', { class: 'order-note' }, 'Ghi chú từ chúng tôi: ', b.adminNote) : null,
        h('div', { class: 'order-actions' },
          // Đổi giá: cùng hộp đặt giá như giỏ hàng (ô nhập có dấu chấm, nút bước giá, ước tính tiền).
          OPEN_BID.includes(b.status) ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => quickBidDialog(b.auctionId, { bidId: b.id, onDone: () => renderOrders() }) }, '✏️ Đổi giá') : null,
          OPEN_BID.includes(b.status) ? refreshPriceButton(b) : null,
          cancelOrderButton(b),

          b.status === 'completed' && !b.finishedAt
            ? (!b.delivery || b.delivery.editable
                ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => deliveryDialog(b) }, b.delivery ? '🚚 Đổi cách nhận hàng' : '🚚 Tùy chọn giao hàng')
                : null)
            : null)));
  }

  // Khách tự lấy giá mới nhất từ Yahoo (hữu ích lúc cuối giờ); máy chủ giới hạn 1 lần / 15 giây.
  function refreshPriceButton(b) {
    const btn = h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
      btn.disabled = true;
      btn.textContent = '⏳ Đang cập nhật…';
      try {
        const r = await api(`/api/bids/${b.id}/refresh`, { method: 'POST', json: {} });
        const l = r.bid.live;
        await pageCache.refresh('/api/bids').catch(() => {});
        if (l) toast(`Giá hiện tại trên Yahoo: ${yen(l.priceTaxIn || l.price)}${l.taxPercent ? ' (gồm thuế)' : ''} · ${l.bids} lượt`);
        renderOrders();
      } catch (ex) {
        toast(ex.message, true);
        btn.disabled = false;
        btn.textContent = '🔄 Cập nhật giá';
      }
    } }, '🔄 Cập nhật giá');
    return btn;
  }

  function invoiceBox(b) {
    const inv = b.invoice;
    const row = (label, value, cls = '') => h('div', { class: `est-row ${cls}` }, h('span', {}, label), h('span', {}, value));
    const canPay = data.balanceVnd >= inv.dueVnd;
    return h('div', { class: `invoice${inv.paid ? ' paid' : ''}` },
      h('div', { class: 'invoice-title' }, inv.paid ? '✓ Hóa đơn đã thanh toán' : b.status === 'won' ? 'Hóa đơn – chờ thanh toán' : 'Hóa đơn'),
      row(`Tiền hàng (${yen(inv.goodsJpy)} × ${b.rateVnd.toLocaleString('vi-VN')})`, fmtVnd(inv.goodsVnd)),
      row(`Ship nội địa Nhật${inv.shipFeeJpy !== null && inv.shipFeeJpy !== undefined ? ` (${yen(inv.shipFeeJpy)})` : ''}`,
        b.status === 'won' && !b.shipConfirmed ? 'chờ xác nhận' : inv.shipPending ? 'chưa có' : inv.shipFeeJpy === 0 ? '0 ₫ (người bán trả)' : fmtVnd(inv.shipVnd)),
      row('Phí đặt hộ', fmtVnd(inv.feeVnd)),
      inv.payFeeJpy ? row(`Phí thanh toán (${yen(inv.payFeeJpy)})`, fmtVnd(inv.payFeeVnd)) : null,
      inv.extraFeeVnd ? row('Phụ phí (ship nội địa…)', fmtVnd(inv.extraFeeVnd)) : null,
      row('Tổng', fmtVnd(inv.totalVnd), 'strong'),
      inv.depositAppliedVnd ? row('Trừ tiền cọc', `−${fmtVnd(inv.depositAppliedVnd)}`) : null,
      inv.depositRefundVnd ? row('Cọc dư hoàn về ví khi thanh toán', `+${fmtVnd(inv.depositRefundVnd)}`) : null,
      row(inv.paid ? 'Đã thanh toán' : 'Còn phải trả', fmtVnd(inv.dueVnd), 'strong due'),
      inv.paid ? null : payDueLine(b),
      h('div', { class: 'small muted', style: 'margin-top:4px' }, 'Chưa gồm phí vận chuyển Nhật–Việt (cân và thanh toán khi hàng về kho Việt Nam). ',
        h('a', { href: '/shipping', 'data-link': true }, 'Bảng giá ship')),
      // Chưa xác nhận phí ship nội địa: chưa cho thanh toán / nạp tiền.
      b.status === 'won' && !b.shipConfirmed
        ? h('div', { class: 'ship-wait' }, '⏳ Omise đang kiểm tra và xác nhận số tiền (giá thắng, phí ship nội địa Nhật). Khi hóa đơn sẵn sàng bạn sẽ được báo để thanh toán (hạn thanh toán tính từ lúc đó).')
        : null,
      b.status === 'won' && b.shipConfirmed
        ? h('div', { class: 'order-actions', style: 'margin-top:8px' },
            canPay
              ? h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
                  if (!confirm(`Thanh toán ${fmtVnd(inv.dueVnd)} cho đơn #${b.id} bằng số dư ví?`)) return;
                  try {
                    const r = await api(`/api/bids/${b.id}/pay`, { method: 'POST', json: { expectedDueVnd: inv.dueVnd } });
                    setBalance(r.balanceVnd);
                    toast('Đã thanh toán. Cảm ơn bạn!');
                    await pageCache.refresh('/api/bids').catch(() => {});
                    renderOrders();
                    // Chọn luôn cách nhận hàng: lúc hàng về kho Việt Nam chỉ còn bước trả phí ship.
                    if (!b.delivery) deliveryDialog({ ...b, status: 'completed' });
                  } catch (ex) {
                    toast(ex.message, true);
                    if (ex.code === 'amount_changed' || ex.code === 'ship_unconfirmed') renderOrders(); // hiện số tiền / trạng thái mới
                  }
                } }, `Thanh toán ${fmtVnd(inv.dueVnd)} bằng số dư`)
              : h('div', { class: 'inv-short' },
                  h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openTopupDialog(() => renderOrders(), {
                    amount: inv.dueVnd - data.balanceVnd,
                    reason: `Nạp thêm để thanh toán đơn ${b.code || `#${b.id}`} (còn phải trả ${fmtVnd(inv.dueVnd)}, số dư ${fmtVnd(data.balanceVnd)}).`,
                  }) }, `Nạp ${fmtVnd(Math.ceil((inv.dueVnd - data.balanceVnd) / 1000) * 1000)}`)))
        : null);
  }

  draw();
  setChildren(app, h('div', { class: 'orders' },
    h('div', { class: 'orders-head' },
      h('h1', {}, 'Đơn đấu giá của tôi'),
      h('div', { class: 'balance-chip' }, 'Số dư: ', h('b', {}, fmtBal(data.balanceVnd)), ' · ', h('a', { href: '/account#wallet', 'data-link': true }, 'Nạp tiền / lịch sử'))),
    todoBox,
    h('div', { class: 'otabs', role: 'group', 'aria-label': 'Lọc đơn' }, tabs),
    h('div', { class: 'orow-panel' },
      h('div', { class: 'orow-head', 'aria-hidden': 'true' }, h('span', {}, 'Sản phẩm'), h('span', {}, 'Giá hiện tại'), h('span', {}, 'Giá của bạn'), h('span', {}, 'Thời gian'), h('span', {})),
      list),
    serverConfig.orderRetentionDays > 0
      ? h('p', { class: 'muted small retention-note' }, `🗑️ Đơn đã kết thúc (không thắng, đã hủy, hoặc đã nhận hàng) được lưu ${serverConfig.orderRetentionDays} ngày, sau đó tự xóa. Lịch sử ví vẫn được giữ.`)
      : null));
  scheduleNearEndRefresh(data.bids.filter((b) => OPEN_BID.includes(b.status)).map((b) => b.endTime), ['/api/bids']);
}

// ---- Nạp tiền bằng VietQR ---------------------------------------------------------------
const TOPUP_STATUS = {
  pending: ['Chờ duyệt', 'badge-store'],
  approved: ['Đã cộng tiền', 'badge-ship'],
  rejected: ['Bị từ chối', 'badge-lost'],
  cancelled: ['Đã hủy', 'badge-closed'],
};
const TOPUP_PRESETS = [200000, 500000, 1000000, 2000000, 5000000];

function copyBtn(text) {
  return h('button', { class: 'btn btn-sm copy-btn', type: 'button', onclick: (e) => copyText(String(text), e.currentTarget) }, 'Sao chép');
}

// Hộp thoại nạp tiền: chọn số tiền -> mã VietQR -> khách báo đã chuyển khoản.
// Ô nhập số tiền có dấu chấm phân cách hàng nghìn (vd 1.250.000), giữ đúng vị trí con trỏ khi gõ.
function moneyInput(initial) {
  const fmt = (n) => (n ? Number(n).toLocaleString('vi-VN') : '');
  const el = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', required: true, placeholder: 'Số tiền (₫)', class: 'money-input', value: fmt(initial) });
  const digits = () => el.value.replace(/\D/g, '');
  el.addEventListener('input', () => {
    el.setCustomValidity('');
    const pos = el.selectionStart ?? el.value.length;
    const digitsBefore = el.value.slice(0, pos).replace(/\D/g, '').length;
    const d = digits().replace(/^0+(?=\d)/, '').slice(0, 13);
    el.value = d ? Number(d).toLocaleString('vi-VN') : '';
    // Đặt lại con trỏ sau đúng số chữ số đã gõ trước đó.
    let i = 0;
    let seen = 0;
    while (i < el.value.length && seen < digitsBefore) {
      if (/\d/.test(el.value[i])) seen++;
      i++;
    }
    try { el.setSelectionRange(i, i); } catch { /* bỏ qua */ }
  });
  return { el, value: () => Number(digits() || 0), set: (n) => { el.value = fmt(n); el.setCustomValidity(''); } };
}

// opts.amount: số tiền điền sẵn (vd: số còn thiếu để thanh toán đơn), opts.reason: dòng giải thích.
async function openTopupDialog(onDone, opts = {}) {
  let info;
  try {
    info = await api('/api/topups');
  } catch (err) {
    toast(err.message, true);
    return;
  }
  const dlg = h('dialog', { class: 'dialog topup-dialog' });
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  const close = () => dlg.close();

  // Làm tròn lên bội số 1.000 ₫ và không dưới mức nạp tối thiểu.
  const suggested = opts.amount > 0 ? Math.max(info.minVnd || 0, Math.ceil(opts.amount / 1000) * 1000) : 0;
  function stepAmount(preset = suggested || undefined) {
    const money = moneyInput(preset);
    const input = money.el;
    const chips = TOPUP_PRESETS.map((v) => h('button', { type: 'button', class: 'chip', onclick: () => money.set(v) }, fmtVnd(v)));
    const form = h('form', { onsubmit: (e) => {
      e.preventDefault();
      const v = money.value();
      if (!(v >= (info.minVnd || 1))) {
        input.setCustomValidity(`Số tiền tối thiểu ${fmtVnd(info.minVnd || 1)}.`);
        input.reportValidity();
        return;
      }
      stepQr(v);
    } },
    h('h2', {}, 'Nạp tiền vào ví'),
    suggested && opts.reason ? h('div', { class: 'notice topup-reason' }, opts.reason, ' Số tiền cần nạp: ', h('b', {}, fmtVnd(suggested)),
      suggested > opts.amount ? h('span', { class: 'small muted' }, ` (còn thiếu ${fmtVnd(opts.amount)}, làm tròn${suggested > Math.ceil(opts.amount / 1000) * 1000 ? ' lên mức nạp tối thiểu' : ''})`) : null) : null,
    h('p', { class: 'small muted' }, `Mã khách hàng của bạn: `, h('b', {}, info.customerId), `. Tối thiểu ${fmtVnd(info.minVnd)}.`),
    h('div', { class: 'chips', style: 'margin-bottom:10px' }, chips),
    h('label', { class: 'field' }, h('span', {}, 'Số tiền muốn nạp (₫)'), input),
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn', type: 'button', onclick: close }, 'Đóng'),
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'Tạo mã QR')));
    setChildren(dlg, form);
    input.focus();
  }

  async function stepQr(amount) {
    setChildren(dlg, h('div', { class: 'skeleton', style: 'height:320px' }));
    let qr;
    try {
      qr = await api(`/api/topups/qr?amount=${amount}`);
    } catch (err) {
      toast(err.message, true);
      return stepAmount(amount);
    }
    // Ảnh mã VietQR từ img.vietqr.io; nếu không tải được thì hiện mã tự tạo (cùng nội dung).
    const qrBox = h('div', { class: 'qr-box vietqr' },
      h('img', { src: qr.imageUrl, alt: `Mã VietQR chuyển ${fmtVnd(qr.amountVnd)} tới ${qr.bank.accountName}`, onerror: (e) => {
        const box = e.currentTarget.parentElement;
        box.classList.remove('vietqr');
        box.innerHTML = qr.svg;
      } }));
    const row = (label, value, copy, strong) => h('div', { class: 'bank-row' },
      h('span', { class: 'muted' }, label), h('b', { class: strong ? 'hl' : '' }, value), copy ? copyBtn(copy) : h('span'));
    const err = h('div', { class: 'form-error', hidden: true });
    const confirmBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      confirmBtn.disabled = true;
      try {
        const r = await api('/api/topups', { method: 'POST', json: { amountVnd: amount } });
        setChildren(dlg,
          h('h2', {}, 'Đã gửi yêu cầu nạp tiền'),
          h('p', {}, `Yêu cầu #${r.request.id}: ${fmtVnd(amount)}. Tiền sẽ được cộng vào ví ngay khi chúng tôi xác nhận đã nhận chuyển khoản.`),
          h('div', { class: 'dialog-actions' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: close }, 'Đóng')));
        onDone?.();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        confirmBtn.disabled = false;
      }
    } }, 'Tôi đã chuyển khoản');
    setChildren(dlg,
      h('h2', {}, 'Quét mã để chuyển khoản'),
      h('p', { class: 'small muted' }, 'Mở ứng dụng ngân hàng → Quét QR. Số tiền và nội dung được điền sẵn.'),
      qrBox,
      h('div', { class: 'bank-info' },
        row('Ngân hàng', qr.bank.name),
        row('Số tài khoản', qr.bank.account, qr.bank.account),
        row('Chủ tài khoản', qr.bank.accountName),
        row('Số tiền', fmtVnd(qr.amountVnd), qr.amountVnd),
        row('Nội dung', qr.transferContent, qr.transferContent, true)),
      h('p', { class: 'notice small' }, 'Ghi ĐÚNG nội dung chuyển khoản là mã khách hàng ', h('b', {}, qr.transferContent), ' để chúng tôi cộng tiền đúng tài khoản. Sau khi chuyển xong, bấm "Tôi đã chuyển khoản".'),
      err,
      h('div', { class: 'dialog-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => stepAmount(amount) }, '‹ Đổi số tiền'),
        confirmBtn));
  }

  stepAmount();
  dlg.showModal();
}

// Mục "Ví" trong trang tài khoản.
function walletPanel() {
  const body = h('div', {}, h('div', { class: 'skeleton loading-line' }));
  const panel = h('section', { class: 'panel', id: 'wallet' }, h('h2', {}, 'Ví tiền'), body);
  const load = () => Promise.all([api('/api/bids/wallet'), api('/api/topups')]).then(([w, t]) => {
    setBalance(w.balanceVnd);
    const st = w.settings;
    const requests = t.requests.slice(0, 10);
    setChildren(body,
      h('div', { class: 'wallet-balance' },
        h('div', {}, h('div', { class: 'muted small' }, 'Số dư khả dụng'), h('strong', {}, fmtVnd(w.balanceVnd)),
          rate() ? h('div', { class: 'wallet-jpy' }, `~ ${yen(balJpy(w.balanceVnd))}`, h('span', { class: 'muted small' }, ` (1 ¥ = ${rate().toLocaleString('vi-VN')} ₫)`)) : null),
        h('button', { class: 'btn btn-primary btn-lg', type: 'button', onclick: () => openTopupDialog(load) }, '+ Nạp tiền')),
      h('div', { class: 'wallet-sub' },
        h('div', {}, h('span', { class: 'muted' }, 'Đang giữ cọc'), h('b', {}, fmtBal(w.heldVnd)),
          h('span', { class: 'small muted' }, w.heldCount ? ` (${w.heldCount} đơn đang xử lý – hoàn lại nếu không thắng)` : '')),
        h('div', {}, h('span', { class: 'muted' }, 'Tổng (số dư + cọc)'), h('b', {}, fmtBal(w.balanceVnd + w.heldVnd)))),
      h('p', { class: 'small muted' },
        'Mã khách hàng: ', h('b', {}, t.customerId), ' (dùng làm nội dung chuyển khoản). ',
        `Mỗi đơn đặt giá giữ ${fmtVnd(st.depositVnd)} tiền cọc: không thắng thì hoàn cọc, thắng mà không thanh toán thì mất cọc.`),
      st.topupInstructions ? h('div', { class: 'topup' }, st.topupInstructions) : null,
      requests.length
        ? [h('h3', { class: 'wallet-h3' }, 'Yêu cầu nạp tiền'),
            h('div', { class: 'tx-wrap' }, h('table', { class: 'facts tx-table' },
              h('thead', {}, h('tr', {}, ['#', 'Thời gian', 'Số tiền', 'Trạng thái', ''].map((x) => h('th', {}, x)))),
              h('tbody', {}, requests.map((r) => h('tr', {},
                h('td', {}, r.id),
                h('td', { class: 'nowrap' }, new Date(r.createdAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })),
                h('td', { class: 'nowrap' }, fmtVnd(r.amountVnd), r.creditedVnd !== null && r.creditedVnd !== r.amountVnd ? h('div', { class: 'small muted' }, `thực nhận ${fmtVnd(r.creditedVnd)}`) : null),
                h('td', {}, h('span', { class: `badge ${TOPUP_STATUS[r.status][1]}` }, TOPUP_STATUS[r.status][0]), r.adminNote ? h('div', { class: 'small muted' }, r.adminNote) : null),
                h('td', {}, r.status === 'pending'
                  ? h('button', { class: 'link-btn small', type: 'button', onclick: async () => {
                      if (!confirm(`Hủy yêu cầu nạp #${r.id}?`)) return;
                      try {
                        await api(`/api/topups/${r.id}/cancel`, { method: 'POST', json: {} });
                        load();
                      } catch (ex) {
                        toast(ex.message, true);
                      }
                    } }, 'Hủy')
                  : null))))))]
        : null,
      h('h3', { class: 'wallet-h3' }, 'Lịch sử giao dịch'),
      w.transactions.length
        ? h('div', { class: 'tx-wrap' }, h('table', { class: 'facts tx-table' },
            h('thead', {}, h('tr', {}, ['Thời gian', 'Loại', 'Số tiền', 'Số dư sau', 'Ghi chú'].map((x) => h('th', {}, x)))),
            h('tbody', {}, w.transactions.map((x) => h('tr', {},
              h('td', { class: 'nowrap' }, new Date(x.createdAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })),
              h('td', {}, TX_TYPE[x.type] || x.type),
              h('td', { class: `nowrap ${x.amountVnd < 0 ? 'neg' : 'pos'}` }, `${x.amountVnd > 0 ? '+' : ''}${fmtVnd(x.amountVnd)}`),
              h('td', { class: 'nowrap' }, fmtVnd(x.balanceAfter)),
              h('td', {}, x.note || ''))))))
        : h('p', { class: 'muted' }, 'Chưa có giao dịch.'));
    if (location.hash === '#wallet') panel.scrollIntoView({ block: 'start' });
  }).catch((err) => setChildren(body, h('div', { class: 'form-error' }, err.message)));
  load();
  return panel;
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
        : h('button', { class: 'btn', type: 'button', onclick: route }, 'Thử lại'), ' ')));
}

// ---- Giỏ hàng (lưu sản phẩm để xem lại / đặt giá sau) -------------------------------------------
// Đã đăng nhập: lưu trên máy chủ. Chưa đăng nhập: lưu trên trình duyệt, đăng nhập xong tự gộp vào tài khoản.
const cart = { ids: new Set(), ready: false, loading: null };
// Giỏ hàng chỉ giữ sản phẩm còn đang bán: phiên đã kết thúc thì tự bỏ khỏi giỏ.
const guestCart = () => {
  const all = store.get('guestCart', []);
  const live = all.filter((x) => !x.endTime || new Date(x.endTime).getTime() > Date.now());
  if (live.length !== all.length) store.set('guestCart', live);
  return live;
};
const cartCountNow = () => cart.ids.size;

function loadCart() {
  cart.loading = loadCartNow();
  return cart.loading;
}
async function loadCartNow() {
  if (currentUser) {
    const local = guestCart();
    if (local.length) {
      try {
        await api('/api/cart/merge', { method: 'POST', json: { ids: local.map((x) => x.id) } });
        store.set('guestCart', []);
      } catch {
        /* thử lại lần sau */
      }
    }
    try {
      cart.ids = new Set((await api('/api/cart/ids')).ids);
    } catch {
      cart.ids = new Set();
    }
  } else {
    cart.ids = new Set(guestCart().map((x) => x.id));
  }
  cart.ready = true;
  paintCart();
}

function paintCart() {
  renderUserMenu();
  document.querySelectorAll('[data-cart-id]').forEach((el) => {
    const on = cart.ids.has(el.dataset.cartId);
    el.classList.toggle('in-cart', on);
    el.setAttribute('aria-pressed', String(on));
    const label = el.querySelector('.cart-label');
    if (label) label.textContent = on ? 'Đã thích' : 'Thêm vào yêu thích';
    el.title = on ? 'Đã thêm vào yêu thích – bấm để bỏ' : 'Thêm vào yêu thích để xem lại sau';
  });
}

async function toggleCart(item) {
  const id = item.id;
  const on = cart.ids.has(id);
  try {
    if (currentUser) {
      if (on) await api(`/api/cart/${encodeURIComponent(id)}`, { method: 'DELETE' });
      else await api('/api/cart', { method: 'POST', json: { auctionId: id } });
    } else {
      const list = guestCart().filter((x) => x.id !== id);
      if (!on) list.unshift({ id, title: item.title, image: item.images?.[0]?.thumb || item.images?.[0]?.url || null, price: taxedPrice(item), endTime: item.endTime, addedAt: new Date().toISOString() });
      store.set('guestCart', list.slice(0, 100));
    }
    if (on) cart.ids.delete(id);
    else cart.ids.add(id);
    paintCart();
    toast(on ? 'Đã bỏ khỏi yêu thích.' : 'Đã thêm vào yêu thích ♥');
  } catch (ex) {
    toast(ex.message, true);
  }
}

// Nút thêm/bỏ giỏ hàng. icon: nút tròn nhỏ trên ảnh thẻ sản phẩm; compact: nút vuông trên thanh dưới (điện thoại).
function cartToggle(item, { icon = false, compact = false } = {}) {
  const cls = icon ? 'cart-pin' : compact ? 'btn cart-btn compact' : 'btn cart-btn';
  const el = h('button', { type: 'button', class: cls, 'data-cart-id': item.id, onclick: (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleCart(item);
  } }, h('span', { class: 'cart-ico heart-ico', 'aria-hidden': 'true', html: HEART_SVG }), icon || compact ? null : h('span', { class: 'cart-label' }, 'Thêm vào yêu thích'));
  el.setAttribute('aria-label', 'Thêm vào yêu thích');
  const on = cart.ids.has(item.id);
  el.classList.toggle('in-cart', on);
  if (!icon && !compact) el.querySelector('.cart-label').textContent = on ? 'Đã thích' : 'Thêm vào yêu thích';
  return el;
}

function cartButton() {
  return withBadge(hbtn({ icon: '🛒', label: 'Giỏ hàng', href: '/cart', title: 'Giỏ hàng – sản phẩm đã lưu', cls: 'hb-cart' }), cartCountNow());
}

// Popup đặt giá nhanh (dùng lại đúng khung đặt giá của trang sản phẩm: bước giá, ước tính, cọc, số dư).
async function quickBidDialog(auctionId, { onDone, bidId } = {}) {
  if (!currentUser) return navigate(`/login?next=${encodeURIComponent('/cart')}`);
  const body = h('div', { class: 'qb-body' }, h('div', { class: 'skeleton', style: 'height:220px' }));
  const dlg = h('dialog', { class: 'dialog quickbid-dialog' },
    h('button', { class: 'qb-close', type: 'button', 'aria-label': 'Đóng', onclick: () => dlg.close() }, '×'),
    body);
  let timer = null;
  dlg.addEventListener('close', () => {
    clearInterval(timer);
    dlg.remove();
  });
  document.body.append(dlg);
  dlg.showModal();
  let item;
  try {
    item = await api(`/api/item/${encodeURIComponent(auctionId)}`);
  } catch (ex) {
    setChildren(body, h('div', { class: 'form-error' }, ex.message));
    return;
  }
  const ship = shipKnown(item.shipping) ? item.shipping.feeJpy : 0;
  const left = h('span', {});
  const paintLeft = () => {
    const l = timeLeft(item.endTime);
    left.textContent = !l ? '' : l.ended ? 'Đã kết thúc' : `⏱ ${l.text}`;
    left.className = l?.soon ? 'price' : 'muted';
  };
  paintLeft();
  timer = setInterval(paintLeft, 1000);
  const box = h('div', { class: 'bid-box' });
  setChildren(body,
    h('div', { class: 'qb-head' },
      item.images?.[0] ? img(item.images[0].thumb || item.images[0].url, { class: 'qb-img' }) : null,
      h('div', { class: 'qb-info' },
        h('div', { class: 'qb-title' }, item.title),
        h('div', {}, h('span', { class: 'price' }, yen(taxedPrice(item))), ' ', h('span', { class: 'vnd small' }, vnd(taxedPrice(item))),
          h('span', { class: 'small muted' }, `${itemTax(item) ? ' · gồm thuế' : ''} · ${item.bids} lượt`)),
        h('div', { class: 'small' }, shipKnown(item.shipping) ? `Ship nội địa: ${yen(ship)} · ` : '', left))),
    box,
    h('a', { class: 'small qb-more', href: `/item/${item.id}`, 'data-link': true, onclick: () => dlg.close() }, 'Xem chi tiết sản phẩm ›'));
  await renderBidBox(box, item, {
    bidId,
    onDone: (kind, bid) => {
      dlg.close();
      onDone?.(kind, bid);
    },
  });
}

async function renderCart() {
  document.title = 'Giỏ hàng – Omise';
  renderCatnav(null);
  setChildren(app, h('div', { class: 'orders' }, h('div', { class: 'skeleton', style: 'height:200px' })));
  await cart.loading?.catch(() => {}); // chờ gộp giỏ của khách (sau khi đăng nhập) xong
  let items;
  if (currentUser) {
    try {
      items = (await cachedApi('/api/cart')).items;
    } catch (ex) {
      return renderError(ex.message);
    }
    cart.ids = new Set(items.map((x) => x.auctionId));
    renderUserMenu();
    try {
      const bids = (await cachedApi('/api/bids?live=0')).bids;
      const byItem = new Map();
      // Sản phẩm khách đang đấu: hiện giá tối đa và nút "Đổi giá" thay cho "Đặt giá".
      for (const b of bids) if (OPEN_BID.includes(b.status) && !byItem.has(b.auctionId)) byItem.set(b.auctionId, b);
      items.forEach((it) => (it.order = byItem.get(it.auctionId) || null));
    } catch {
      /* bỏ qua */
    }
  } else {
    items = guestCart().map((x) => ({ auctionId: x.id, title: x.title, image: x.image, price: x.price, endTime: x.endTime, ended: false }));
  }
  const remove = async (it, card) => {
    await toggleCart({ id: it.auctionId });
    card.remove();
    if (!document.querySelector('.cart-item')) renderCart();
  };
  const cards = items.map((it) => {
    const won = false;
    const left = it.endTime ? timeLeftShort(it.endTime) : null;
    const card = h('article', { class: `order-card cart-item${it.ended ? ' ended' : ''}` },
      h('a', { class: 'order-img', href: `/item/${it.auctionId}`, 'data-link': true }, it.image ? img(it.image) : null),
      h('div', { class: 'order-body' },
        h('div', { class: 'order-top' },
          h('span', { class: 'small muted' }, it.auctionId),
          won ? h('span', { class: 'badge badge-won' }, '🎉 Đã thắng') : it.ended ? h('span', { class: 'badge badge-closed' }, 'Đã kết thúc') : left ? h('span', { class: `badge${left.soon ? ' badge-lost' : ''}` }, `⏱ ${left.text}`) : null),
        h('a', { class: 'order-title', href: `/item/${it.auctionId}`, 'data-link': true, title: it.title }, it.title),
        h('div', { class: 'cart-price' },
          h('span', { class: 'price' }, yen(it.priceTaxIn || it.price)), ' ', h('span', { class: 'vnd' }, vnd(it.priceTaxIn || it.price)),
          it.bids !== null && it.bids !== undefined ? h('span', { class: 'small muted' }, ` · ${it.bids} lượt`) : null),
        won ? h('div', { class: 'cart-order cart-won' },
          h('b', {}, `Đơn ${it.order.code || `#${it.order.id}`}`), ' ', statusBadge(it.order.status),
          it.order.finalPriceJpy ? [' · giá thắng ', h('b', {}, yen(it.order.finalTotalJpy ?? it.order.finalPriceJpy))] : null,
          h('div', { class: 'small' }, it.order.status === 'won' ? 'Bạn đã thắng phiên này. Vui lòng thanh toán ở mục Đơn đấu giá.' : 'Đơn đã thanh toán – theo dõi vận chuyển ở mục Đơn đấu giá.'))
        : it.order ? h('div', { class: `cart-order${it.price > it.order.maxBidJpy || it.order.outbidPriceJpy != null ? ' outbid' : ''}` },
          h('b', {}, `Đơn ${it.order.code || `#${it.order.id}`}`), ' ', statusBadge(it.order.status), ' · giá tối đa của bạn ', h('b', {}, yen(withTax(it.order.maxBidJpy, it.order.taxPercent))),
          it.price > it.order.maxBidJpy || it.order.outbidPriceJpy != null ? h('div', { class: 'warn-text small' }, '⚠️ Đã bị trả giá cao hơn trên Yahoo – bấm “Đổi giá” để tiếp tục đấu.') : null) : null,
        h('div', { class: 'order-actions' },
          won ? h('a', { class: `btn btn-sm ${it.order.status === 'won' ? 'btn-bid' : 'btn-primary'}`, href: '/orders', 'data-link': true }, it.order.status === 'won' ? '💳 Thanh toán' : '📦 Xem đơn hàng') : null,
          it.ended ? null : h('button', { class: `btn btn-sm ${it.order ? 'btn-primary' : 'btn-bid'}`, type: 'button', onclick: () => quickBidDialog(it.auctionId, {
            bidId: it.order?.id,
            onDone: (kind) => {
              if (kind === 'placed') toast('Đặt giá thành công. Đơn đã nằm trong mục Đơn đấu giá.');
              renderCart();
            },
          }) }, it.order ? '✏️ Đổi giá' : '⚡ Đặt giá nhanh'),
          h('a', { class: 'btn btn-sm', href: `/item/${it.auctionId}`, 'data-link': true }, 'Xem'),
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => remove(it, card) }, 'Xóa'))));
    return card;
  });
  setChildren(app, h('div', { class: 'orders' },
    h('div', { class: 'orders-head' }, h('h1', {}, `Giỏ hàng (${items.length})`)),
    currentUser ? h('p', { class: 'muted small' }, 'Sản phẩm bạn lưu để xem lại. Phiên kết thúc thì sản phẩm tự bỏ khỏi giỏ. Sắp kết thúc xếp trước.')
      : h('p', { class: 'notice small' }, 'Giỏ hàng đang lưu trên trình duyệt này. ', h('a', { href: '/login?next=%2Fcart', 'data-link': true }, 'Đăng nhập'), ' để lưu vào tài khoản và đặt giá.'),
    cards.length ? h('div', { class: 'order-list' }, cards)
      : h('div', { class: 'error-box' }, h('h2', {}, 'Giỏ hàng trống'), h('p', { class: 'muted' }, 'Bấm "🛒 Thêm vào giỏ hàng" ở trang sản phẩm để lưu lại xem sau. Phiên kết thúc thì sản phẩm tự bỏ khỏi giỏ.'),
          h('a', { class: 'btn btn-primary', href: '/', 'data-link': true }, 'Xem sản phẩm'))));
  // Giỏ hàng không tự làm mới (chỉ trang Đơn tự làm mới mỗi 3 phút).
  clearTimeout(nearEndTimer);
}

// ---- Nút liên hệ Zalo (nổi, mọi trang) ---------------------------------------------------------
const zaloUrl = (phone) => `https://zalo.me/${String(phone).replace(/^\+?84/, '0')}`;
const ZALO_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3C6.5 3 2 6.6 2 11.1c0 2.5 1.4 4.8 3.7 6.3-.2 1-.8 2.4-1.9 3.4 1.9 0 3.7-.8 5-1.8.98.25 2.07.36 3.2.36 5.5 0 10-3.6 10-8.1S17.5 3 12 3z"/></svg>';
function renderZalo() {
  document.querySelector('.fab-zalo')?.remove();
  const phone = serverConfig.zaloPhone;
  const fc = document.querySelector('#footer-contact ul');
  if (fc) setChildren(fc, phone ? h('li', {}, h('a', { href: zaloUrl(phone), target: '_blank', rel: 'noopener' }, `Zalo ${phone}`)) : h('li', { class: 'muted' }, '—'));
  document.getElementById('footer-contact')?.toggleAttribute('hidden', !phone);
  if (!phone) return;
  const a = h('a', { class: 'fab-zalo', href: zaloUrl(phone), target: '_blank', rel: 'noopener', title: `Chat Zalo với chúng tôi: ${phone}`, 'aria-label': `Liên hệ Zalo ${phone}` });
  const ico = h('span', { class: 'fz-ico' });
  ico.innerHTML = ZALO_SVG; // biểu tượng tĩnh
  a.append(ico, h('span', { class: 'fz-label' }, 'Zalo'));
  document.body.append(a);
}

async function loadConfig() {
  try {
    serverConfig = await api('/api/config');
    currentUser = serverConfig.user;
  } catch {
    /* dùng cấu hình mặc định */
  }
  renderRateBadge();
  renderZalo();
  loadCart();
  startNotificationPolling();
  syncPush();
  maybeShowProcessPopup();
}

// ---- Quy trình đấu giá: trang riêng + popup nhắc khách đã đăng nhập (mỗi N giờ, admin chỉnh) ----
let processCache = null;
const loadProcess = async () => (processCache ||= await api('/api/process'));

async function renderProcess() {
  document.title = 'Quy trình đấu giá Yahoo Nhật Bản từ A–Z | Omise';
  renderCatnav(null);
  setChildren(app, h('div', { class: 'terms-page' }, h('div', { class: 'skeleton', style: 'height:300px' })));
  try {
    const d = await loadProcess();
    setChildren(app, h('article', { class: 'terms-page panel process-page' }, h('div', { class: 'terms-body process-body', html: d.html }),
      h('div', { class: 'process-cta' },
        currentUser ? h('a', { class: 'btn btn-bid', href: '/', 'data-link': true }, '🔍 Bắt đầu tìm sản phẩm')
          : [h('a', { class: 'btn btn-bid', href: '/register', 'data-link': true }, 'Đăng ký ngay'), ' ', h('a', { class: 'btn', href: '/login', 'data-link': true }, 'Đăng nhập')],
        ' ', h('a', { class: 'btn', href: '/shipping', 'data-link': true }, '🚚 Bảng giá ship'))));
  } catch (ex) {
    renderError(ex.message);
  }
}

let processPopupBusy = false;
async function maybeShowProcessPopup() {
  const cfg = serverConfig.process;
  if (!currentUser || !cfg?.popupEnabled || processPopupBusy) return;
  const last = currentUser.processSeenAt ? new Date(currentUser.processSeenAt).getTime() : 0;
  if (Date.now() - last < cfg.hours * 3600 * 1000) return;
  processPopupBusy = true;
  // Chờ trang hiện xong và không chồng lên hộp thoại khác (điều khoản, thông báo…).
  // (Kiểm tra trang sau khi chờ: vừa đăng nhập xong thì trang đã chuyển khỏi /login.)
  await new Promise((r) => setTimeout(r, 900));
  const skip = ['/process', '/login', '/register', '/forgot-password', '/reset-password'].includes(location.pathname);
  if (skip || !currentUser || document.querySelector('dialog[open]')) { processPopupBusy = false; return; }
  let d;
  try {
    d = await loadProcess();
  } catch {
    processPopupBusy = false;
    return;
  }
  const markSeen = () => api('/api/process/seen', { method: 'POST', json: {} })
    .then((r) => { if (currentUser) currentUser.processSeenAt = r.seenAt; })
    .catch(() => {});
  const dlg = h('dialog', { class: 'dialog process-dialog', 'aria-label': 'Quy trình đấu giá' },
    h('button', { class: 'qb-close', type: 'button', 'aria-label': 'Đóng', onclick: () => dlg.close() }, '×'),
    h('div', { class: 'terms-body process-body', html: d.html }),
    h('div', { class: 'dialog-actions' },
      h('a', { class: 'btn', href: '/process', 'data-link': true, onclick: () => dlg.close() }, 'Mở trang quy trình'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => dlg.close() }, 'Đã hiểu')));
  dlg.addEventListener('close', () => {
    markSeen();
    dlg.remove();
    processPopupBusy = false;
  });
  document.body.append(dlg);
  dlg.showModal();
}

// ---- Tài khoản: menu, đăng nhập, đăng ký, trang cá nhân ---------------------------

// Số tiền rút gọn cho nút header: 1,2tr / 350k.
function fmtShort(n) {
  const v = Number(n) || 0;
  if (v >= 1e9) return `${(v / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tỷ`;
  if (v >= 1e6) return `${(v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}tr`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}k`;
  return `${v}`;
}

// Nút trên header: biểu tượng + nhãn.
function hbtn({ icon, label, href, onclick, title, cls = '', link = true }) {
  const inner = [h('span', { class: 'hb-icon', 'aria-hidden': 'true' }, icon), h('span', { class: 'hb-label' }, label)];
  if (href) return h('a', { class: `hbtn ${cls}`, href, title: title || (typeof label === 'string' ? label : null), 'data-link': link ? true : null, 'aria-current': location.pathname === href.split('#')[0] ? 'page' : null }, inner);
  return h('button', { class: `hbtn ${cls}`, type: 'button', onclick, title: title || (typeof label === 'string' ? label : null) }, inner);
}

// ---- Hạng thành viên -----------------------------------------------------------------
const TIER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3h11l4.5 6-10 12L2 9z" fill="var(--t2)"/><path d="M2 9h20L12 21z" fill="var(--t1)"/><path d="M6.5 3 9 9h6l2.5-6M2 9h20M9 9l3 12 3-12" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width=".9" stroke-linejoin="round"/></svg>';
function tierIcon(key) {
  const el = h('span', { class: `tier-ico tier-${key}` });
  el.innerHTML = TIER_SVG; // SVG tĩnh, không chứa dữ liệu người dùng
  return el;
}
function tierBadge(tier, { big = false } = {}) {
  if (!tier) return null;
  return h('span', { class: `tier-badge tier-${tier.key}${big ? ' big' : ''}`, title: `Hạng thành viên ${tier.label}` }, tierIcon(tier.key), h('span', {}, tier.label));
}

function tierPanel() {
  const t = currentUser?.tier;
  const tiers = serverConfig.tiers || [];
  if (!t || !tiers.length) return null;
  const pct = t.next ? Math.min(100, Math.round((t.spentVnd / t.next.minSpendVnd) * 100)) : 100;
  return h('section', { class: 'panel tier-panel', id: 'tier' },
    h('h2', {}, 'Hạng thành viên'),
    h('div', { class: 'tier-head' },
      tierBadge(t, { big: true }),
      h('div', { class: 'tier-head-info' },
        h('div', {}, 'Phí đặt hộ của bạn: ', h('strong', {}, feeText(t))),
        h('div', { class: 'muted small' }, `Tổng giá trị đơn đã hoàn tất: ${fmtVnd(t.spentVnd)}`),
        t.manual ? h('div', { class: 'muted small' }, 'Hạng do quản trị viên chỉ định.') : null)),
    t.next
      ? h('div', { class: 'tier-progress' },
        h('div', { class: 'tier-bar' }, h('span', { style: `width:${pct}%` })),
        h('div', { class: 'small' }, 'Còn ', h('strong', {}, fmtVnd(t.next.remainingVnd)), ' để lên hạng ', tierBadge(t.next)))
      : (!t.manual ? h('div', { class: 'small muted' }, 'Bạn đang ở hạng cao nhất. Cảm ơn bạn!') : null),
    h('div', { class: 'tier-table' },
      tiers.map((x) => h('div', { class: `tier-row${x.key === t.key ? ' current' : ''}` },
        tierBadge(x),
        h('span', { class: 'small' }, x.minSpendVnd ? `từ ${fmtVnd(x.minSpendVnd)}` : 'mặc định'),
        h('span', { class: 'small' }, 'phí ', h('strong', {}, feeText(x)))))));
}

function withBadge(el, n) {
  if (n > 0) el.append(h('span', { class: 'hb-badge', 'aria-label': `${n} thông báo mới` }, n > 9 ? '9+' : n));
  return el;
}

// Nút "Đơn": số = đơn đang xử lý (chờ đặt giá / đã đặt trên Yahoo); chấm đỏ = có thông báo chưa đọc.
function ordersButton() {
  const open = Number(currentUser?.openOrders) || 0;
  const title = [`Đơn đấu giá của tôi`, open ? `${open} đơn đang xử lý` : null, unreadCount ? `${unreadCount} thông báo mới` : null].filter(Boolean).join(' · ');
  const el = hbtn({ icon: '📦', label: 'Đơn', href: '/orders', title, cls: 'hb-orders' });
  if (open > 0) el.append(h('span', { class: 'hb-badge hb-badge-open', 'aria-label': `${open} đơn đang xử lý` }, open > 99 ? '99+' : open));
  if (unreadCount > 0) el.append(h('span', { class: 'hb-dot', 'aria-label': `${unreadCount} thông báo mới` }));
  return el;
}

// ---- Thông báo (bị vượt giá…) -----------------------------------------------------------
let unreadCount = 0;
const shownNotices = new Set();
let noticeQueue = [];
let noticeOpen = false;
let pollTimer = null;

// Đồng bộ ngay với thay đổi từ admin (thắng/thua, giá, phí ship, giao hàng, nạp tiền…): máy chủ trả "dấu phiên bản"
// dữ liệu của khách; dấu đổi -> bỏ dữ liệu đã lưu đệm và vẽ lại trang đang xem (giữ vị trí cuộn).
// Mốc phiên bản lưu cùng dữ liệu đệm của tab (sessionStorage): tải lại trang mà dữ liệu đệm đã cũ -> vẫn phát hiện.
const SYNC_KEY = 'dgn:syncVersion';
let lastSync = (() => { try { return sessionStorage.getItem(SYNC_KEY); } catch { return null; } })();
const saveSync = (v) => { lastSync = v; try { sessionStorage.setItem(SYNC_KEY, v); } catch { /* bỏ qua */ } };
const SYNC_PAGES = /^\/(orders|cart|account|item\/)/;
// Tỷ giá đổi (admin sửa / tự cập nhật DCOM) -> áp dụng ngay cho trang đang mở: giá VND, ước tính, số dư ~¥.
let rateRefreshPending = false;
function applyServerRate(next) {
  const v = Number(next);
  if (!(v > 0)) return;
  if (v !== Number(serverConfig.jpyToVnd)) {
    serverConfig.jpyToVnd = v;
    renderRateBadge();
    if (currentUser) renderUserMenu();
    pageCache.dropUser(); // ước tính của đơn chưa thanh toán đổi theo tỷ giá mới
    rateRefreshPending = true;
  }
  if (rateRefreshPending && canSoftRefresh()) {
    rateRefreshPending = false;
    route({ soft: true });
  }
}

// Khách chưa đăng nhập không có vòng kiểm tra thông báo -> hỏi lại cấu hình (tỷ giá) mỗi 2 phút khi đang xem trang.
async function refreshGuestConfig() {
  if (currentUser || document.hidden) return;
  try {
    const cfg = await api('/api/config');
    applyServerRate(cfg.jpyToVnd);
  } catch { /* bỏ qua */ }
}
setInterval(refreshGuestConfig, 2 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshGuestConfig(); });

function syncFromServer(data) {
  if (data?.jpyToVnd) applyServerRate(data.jpyToVnd);
  if (!data?.syncVersion) return;
  if (lastSync === null) { saveSync(data.syncVersion); return; }
  if (data.syncVersion === lastSync) return;
  pageCache.dropUser();
  if (currentUser && data.balanceVnd !== undefined && data.balanceVnd !== currentUser.balanceVnd) {
    currentUser.balanceVnd = data.balanceVnd;
    renderUserMenu();
  }
  if (!SYNC_PAGES.test(location.pathname)) { saveSync(data.syncVersion); return; }
  // Khách đang thao tác: giữ nguyên, lần kiểm tra sau (hoặc khi đóng hộp thoại) sẽ cập nhật.
  if (!canSoftRefresh()) return;
  saveSync(data.syncVersion);
  route({ soft: true });
}

async function pollNotifications() {
  if (!currentUser) return;
  let data;
  try {
    data = await api('/api/notifications?unread=1');
  } catch {
    return;
  }
  syncFromServer(data);
  const open = Number(data.openOrders) || 0;
  if (data.unread !== unreadCount || (data.openOrders !== undefined && open !== (Number(currentUser.openOrders) || 0))) {
    unreadCount = data.unread;
    if (data.openOrders !== undefined) currentUser.openOrders = open;
    renderUserMenu();
  }
  const fresh = data.notifications.filter((n) => !shownNotices.has(n.id)).reverse();
  // Nạp tiền được duyệt -> cập nhật số dư trên header ngay.
  if (fresh.some((n) => n.type === 'topup')) {
    api('/api/auth/me').then((me) => {
      if (me.user && currentUser) {
        currentUser = { ...currentUser, balanceVnd: me.user.balanceVnd };
        renderUserMenu();
      }
    }).catch(() => {});
  }
  for (const n of fresh) {
    shownNotices.add(n.id);
    noticeQueue.push(n);
    // Thông báo của trình duyệt khi người dùng đang ở tab khác (nếu đã cho phép).
    if (!pushActive && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const native = new Notification(n.title, { body: n.message, tag: `dgn-${n.id}` });
        native.onclick = () => { window.focus(); native.close(); };
      } catch {
        /* một số trình duyệt di động không hỗ trợ */
      }
    }
  }
  showNextNotice();
}

function showNextNotice() {
  if (noticeOpen || !noticeQueue.length) return;
  const n = noticeQueue.shift();
  noticeOpen = true;
  const dlg = h('dialog', { class: 'dialog notice-dialog' });
  const markRead = () => api(`/api/notifications/${n.id}/read`, { method: 'POST', json: {} }).catch(() => {});
  const done = async (go) => {
    dlg.close();
    await markRead();
    unreadCount = Math.max(0, unreadCount - 1);
    renderUserMenu();
    if (go && n.link) {
      if (n.link.startsWith('/admin')) location.href = n.link; // trang quản trị không thuộc ứng dụng này
      else navigate(n.link);
    }
  };
  dlg.addEventListener('close', () => {
    dlg.remove();
    noticeOpen = false;
    setTimeout(showNextNotice, 300);
  });
  setChildren(dlg,
    h('div', { class: 'notice-icon', 'aria-hidden': 'true' }, n.type === 'outbid' ? '⚠️' : n.type === 'topup' ? '💰' : '🔔'),
    h('h2', {}, n.title),
    h('p', {}, n.message),
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => done(false) }, 'Để sau'),
      n.link ? h('button', { class: 'btn btn-bid', type: 'button', onclick: () => done(true) }, n.type === 'outbid' ? 'Đổi giá ngay' : 'Xem') : null));
  document.body.append(dlg);
  dlg.showModal();
}

function startNotificationPolling() {
  clearInterval(pollTimer);
  if (!currentUser) return;
  pollNotifications();
  // Vừa đóng hộp thoại (có thể đang hoãn cập nhật) -> kiểm tra lại ngay.
  document.addEventListener('close', () => setTimeout(() => { if (currentUser) pollNotifications(); }, 300), true);
  // 15 giây khi đang mở trang; tab ẩn thì không hỏi (mở lại tab -> hỏi ngay).
  pollTimer = setInterval(() => { if (!document.hidden) pollNotifications(); }, 15 * 1000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollNotifications(); });

// ---- Thông báo đẩy trên trình duyệt (Web Push) -------------------------------------------------
// Hiện thông báo của trình duyệt mỗi khi có thông báo mới, kể cả khi không mở website.
let pushActive = false;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let swReg = null;

async function registerSw() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    swReg = await navigator.serviceWorker.register('/sw.js');
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'push') pollNotifications(); // tab đang mở: cập nhật ngay
    });
    return swReg;
  } catch {
    return null;
  }
}

function b64ToBytes(b64) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

const insecureMsg = () => `Thông báo chỉ hoạt động khi mở website bằng https:// (tên miền). Bạn đang mở bằng ${location.protocol}//${location.host} nên trình duyệt tắt tính năng này.`;

async function pushState() {
  if (!window.isSecureContext) return { supported: false, insecure: true, permission: 'unsupported', subscribed: false };
  if (!pushSupported()) return { supported: false, permission: 'unsupported', subscribed: false };
  const reg = swReg || (await navigator.serviceWorker.getRegistration());
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  return { supported: true, permission: Notification.permission, subscribed: !!sub && Notification.permission === 'granted', sub };
}

/** Bật thông báo: xin quyền (cần người dùng bấm), đăng ký với trình duyệt, gửi lên máy chủ. */
async function enablePush({ test = true } = {}) {
  if (!window.isSecureContext) throw new Error(insecureMsg());
  if (!pushSupported()) {
    throw new Error(isIos() && !isStandalone()
      ? 'Trên iPhone/iPad: bấm nút Chia sẻ → "Thêm vào MH chính", mở website từ biểu tượng đó rồi bật thông báo.'
      : 'Trình duyệt này không hỗ trợ thông báo đẩy.');
  }
  const perm = await Notification.requestPermission();
  if (perm === 'default') throw new Error('Bạn chưa bấm "Cho phép". Trên Chrome điện thoại, hộp hỏi có thể chỉ hiện dạng biểu tượng chuông nhỏ trên thanh địa chỉ: bấm vào đó → Cho phép.');
  if (perm !== 'granted') throw new Error('Trình duyệt đang chặn thông báo của website. Vào Tài khoản → Thông báo trên trình duyệt để xem cách bật lại.');
  const reg = swReg || (await registerSw()) || (await navigator.serviceWorker.ready);
  const { publicKey } = await api('/api/push/key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  await api('/api/push/subscribe', { method: 'POST', json: { subscription: sub.toJSON() } });
  pushActive = true;
  if (test) await api('/api/push/test', { method: 'POST', json: {} }).catch(() => {});
  return true;
}

async function disablePush() {
  const st = await pushState();
  if (st.sub) {
    await api('/api/push/unsubscribe', { method: 'POST', json: { endpoint: st.sub.endpoint } }).catch(() => {});
    await st.sub.unsubscribe().catch(() => {});
  }
  pushActive = false;
}

// Đã cho phép từ trước -> tự đăng ký lại (đổi máy chủ, đăng nhập tài khoản khác…).
async function syncPush() {
  if (!currentUser || !pushSupported()) return;
  await registerSw();
  if (Notification.permission === 'granted') {
    try {
      await enablePush({ test: false });
    } catch {
      /* bỏ qua */
    }
  } else {
    maybeShowPushPrompt();
  }
}

// Thẻ nhắc bật thông báo (không tự bật hộp xin quyền: trình duyệt chỉ cho xin khi người dùng bấm).
function maybeShowPushPrompt(force = false) {
  if (!currentUser || document.querySelector('.push-prompt')) return;
  const iosNeedsInstall = isIos() && !isStandalone();
  if (!iosNeedsInstall && (!pushSupported() || Notification.permission !== 'default')) return;
  if (!force && Date.now() < Number(store.get('pushPromptUntil', 0))) return;
  const card = h('div', { class: 'push-prompt', role: 'dialog', 'aria-label': 'Bật thông báo' },
    h('div', { class: 'pp-icon', 'aria-hidden': 'true' }, '🔔'),
    h('div', { class: 'pp-text' },
      h('b', {}, 'Bật thông báo trên trình duyệt'),
      h('span', {}, iosNeedsInstall
        ? 'Trên iPhone: bấm Chia sẻ → "Thêm vào MH chính", mở web từ biểu tượng đó rồi bật thông báo.'
        : 'Biết ngay khi bị vượt giá, thắng đấu giá, hàng tới kho… kể cả khi không mở website.')),
    h('div', { class: 'pp-actions' },
      iosNeedsInstall ? null : h('button', { class: 'btn btn-bid btn-sm', type: 'button', onclick: async () => {
        try {
          await enablePush();
          card.remove();
          toast('Đã bật thông báo. Bạn vừa nhận một thông báo thử.');
        } catch (ex) {
          card.remove();
          toast(ex.message, true);
        }
      } }, 'Bật'),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => {
        store.set('pushPromptUntil', Date.now() + 7 * 86400e3);
        card.remove();
      } }, 'Để sau')));
  document.body.append(card);
}

// Sau khi khách đặt giá thành công: nhắc bật thông báo (để biết khi bị vượt giá).
function askNotificationPermission() {
  maybeShowPushPrompt(true);
}

// Ô cài đặt thông báo trong trang Tài khoản.
function pushPanel() {
  const status = h('p', { class: 'small' }, 'Đang kiểm tra…');
  const actions = h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' });
  const paint = async () => {
    const st = await pushState();
    if (st.insecure) {
      setChildren(status, '⚠️ ', insecureMsg());
      setChildren(actions);
      return;
    }
    if (!st.supported) {
      setChildren(status, isIos() && !isStandalone()
        ? 'Trên iPhone/iPad: bấm nút Chia sẻ → "Thêm vào MH chính", mở website từ biểu tượng trên màn hình chính, rồi bật thông báo tại đây.'
        : 'Trình duyệt này không hỗ trợ thông báo đẩy. Hãy dùng Chrome, Edge, Firefox hoặc Safari mới.');
      setChildren(actions);
      return;
    }
    if (st.permission === 'denied') {
      setChildren(status, '⛔ Trình duyệt đang chặn thông báo của website. ',
        /Android/.test(navigator.userAgent)
          ? 'Trên Chrome Android: bấm biểu tượng ⓘ / ổ khóa cạnh địa chỉ web → Quyền → Thông báo → Cho phép (nếu điện thoại tắt thông báo của Chrome: Cài đặt điện thoại → Ứng dụng → Chrome → Thông báo → Bật). Sau đó tải lại trang.'
          : 'Bấm biểu tượng ổ khóa cạnh địa chỉ web → Thông báo → Cho phép, rồi tải lại trang.');
      setChildren(actions, h('button', { class: 'btn btn-sm', type: 'button', onclick: () => location.reload() }, 'Tôi đã cho phép – tải lại'));
      return;
    }
    setChildren(status, st.subscribed
      ? '✅ Đang bật trên trình duyệt này: bạn sẽ nhận thông báo khi bị vượt giá, thắng đấu giá, hàng tới kho, đơn được cập nhật… kể cả khi không mở website.'
      : '🔕 Đang tắt trên trình duyệt này.');
    setChildren(actions, st.subscribed
      ? [h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
          try {
            await api('/api/push/test', { method: 'POST', json: {} });
            toast('Đã gửi thông báo thử.');
          } catch (ex) {
            toast(ex.message, true);
          }
        } }, 'Gửi thử'),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { await disablePush(); paint(); toast('Đã tắt thông báo trên trình duyệt này.'); } }, 'Tắt')]
      : h('button', { class: 'btn btn-bid btn-sm', type: 'button', onclick: async () => {
          try {
            await enablePush();
            toast('Đã bật thông báo. Bạn vừa nhận một thông báo thử.');
          } catch (ex) {
            toast(ex.message, true);
          }
          paint();
        } }, '🔔 Bật thông báo'));
  };
  paint();
  return h('section', { class: 'panel', id: 'push' }, h('h2', {}, 'Thông báo trên trình duyệt'), status, actions);
}

// Thông báo qua email: cùng các sự kiện như thông báo trình duyệt, bật/tắt cho cả tài khoản.
function emailNotifyPanel() {
  const status = h('p', { class: 'small' }, 'Đang kiểm tra…');
  const actions = h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' });
  const paint = (st) => {
    if (!st.available) {
      setChildren(status, '📭 Website hiện chưa bật gửi email thông báo. Bạn vẫn nhận thông báo trên website và trình duyệt.');
      setChildren(actions);
      return;
    }
    setChildren(status, st.enabled
      ? ['✅ Đang bật: email gửi tới ', h('b', {}, st.email), ' khi bị vượt giá, thắng đấu giá, đơn được cập nhật, hàng tới kho, giao hàng, nạp tiền thành công…']
      : ['🔕 Đang tắt. Bật để nhận các thông báo quan trọng qua email ', h('b', {}, st.email), ' (kể cả khi không mở website).']);
    const toggle = (on) => async () => {
      try {
        const r = await api('/api/auth/email-notify', { method: 'POST', json: { enabled: on } });
        currentUser.emailNotify = r.enabled;
        toast(on ? 'Đã bật thông báo qua email.' : 'Đã tắt thông báo qua email.');
        paint(r);
      } catch (ex) {
        toast(ex.message, true);
      }
    };
    setChildren(actions, st.enabled
      ? [h('button', { class: 'btn btn-sm', type: 'button', onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const r = await api('/api/auth/email-notify/test', { method: 'POST', json: {} });
            toast(`Đã gửi email thử tới ${r.email}. Kiểm tra cả hộp thư Spam/Quảng cáo.`);
          } catch (ex) {
            toast(ex.message, true);
          }
          btn.disabled = false;
        } }, 'Gửi email thử'),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: toggle(false) }, 'Tắt')]
      : h('button', { class: 'btn btn-bid btn-sm', type: 'button', onclick: toggle(true) }, '📧 Bật thông báo qua email'));
  };
  api('/api/auth/email-notify').then(paint).catch((ex) => setChildren(status, ex.message));
  return h('section', { class: 'panel', id: 'notify' }, h('h2', {}, 'Thông báo qua email'), status, actions);
}

function tierButton(t) {
  const b = hbtn({ icon: '', label: t.label, href: '/account#tier', title: `Hạng thành viên ${t.label} – phí đặt hộ ${feeText(t)}`, cls: `hb-tier tier-${t.key}` });
  b.querySelector('.hb-icon').replaceWith(tierIcon(t.key));
  return b;
}

function renderUserMenu() {
  const here = encodeURIComponent(location.pathname + location.search);
  const onAuthPage = ['/login', '/register'].includes(location.pathname);
  const loginHref = onAuthPage ? '/login' : `/login?next=${here}`;
  const registerHref = onAuthPage ? '/register' : `/register?next=${here}`;
  const bar = document.getElementById('hdr-actions');
  bar.classList.toggle('logged', !!currentUser);
  if (currentUser) {
    setChildren(bar,
      h('a', { class: 'hlink hl-wallet', href: '/account#wallet', 'data-link': true, title: `Số dư ví: ${fmtBal(currentUser.balanceVnd)} – bấm để nạp tiền` }, 'Ví: ', h('b', {}, fmtVnd(currentUser.balanceVnd))),
      withOpen(h('a', { class: 'hlink hl-orders', href: '/orders', 'data-link': true, 'aria-current': location.pathname === '/orders' ? 'page' : null }, 'Đơn của tôi')),
      cartLink(),
      currentUser.role === 'admin' ? h('a', { class: 'hlink hl-admin', href: '/admin' }, 'Quản trị') : null,
      h('a', { class: 'hlink hl-account', href: '/account', 'data-link': true, title: `${currentUser.name} (${currentUser.email})`, 'aria-current': location.pathname === '/account' ? 'page' : null }, 'Tài khoản'),
      h('button', { class: 'hlink hl-logout', type: 'button', onclick: logout, title: 'Đăng xuất' }, 'Thoát'));
  } else {
    setChildren(bar,
      h('a', { class: 'hlink hl-login', href: loginHref, 'data-link': true }, 'Đăng nhập'),
      cartLink(),
      serverConfig.allowRegistration ? h('a', { class: 'hl-register', href: registerHref, 'data-link': true }, 'Đăng ký', h('span', { class: 'hl-long' }, ' miễn phí')) : null);
  }
  renderTabbar();
}
// Trái tim "Yêu thích" (giống nút theo dõi của Yahoo): viền khi chưa thích, tô đỏ khi đã thích.
const HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="heart" d="M12 20.6s-7.6-4.6-9.3-9.4C1.6 8.1 3.5 4.6 7 4.6c2 0 3.3 1.1 5 3 1.7-1.9 3-3 5-3 3.5 0 5.4 3.5 4.3 6.6-1.7 4.8-9.3 9.4-9.3 9.4z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>';
// Liên kết giỏ hàng có biểu tượng xe đẩy nhỏ; số món nằm trên biểu tượng.
const CART_SVG = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 6h3.2l3 13.2a2 2 0 0 0 2 1.6h11.6a2 2 0 0 0 2-1.5L27.5 11H8" fill="#fff4f5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="26" r="2.3" fill="currentColor"/><circle cx="22" cy="26" r="2.3" fill="currentColor"/><path d="M14.2 14.6c.4.9 1.2 1.4 2.1 1.4s1.7-.5 2.1-1.4" fill="none" stroke="#c8102e" stroke-width="1.8" stroke-linecap="round"/><circle cx="13" cy="13" r=".9" fill="#c8102e"/><circle cx="19.6" cy="13" r=".9" fill="#c8102e"/></svg>';
function cartLink() {
  const n = cartCountNow();
  const ico = h('span', { class: 'hl-cart-ico' });
  ico.innerHTML = HEART_SVG; // biểu tượng tĩnh
  if (n > 0) ico.append(h('span', { class: 'hl-cart-n', 'aria-label': `${n} sản phẩm` }, n > 99 ? '99+' : n));
  return h('a', { class: 'hlink hl-cart', href: '/cart', 'data-link': true, 'aria-current': location.pathname === '/cart' ? 'page' : null, title: 'Yêu thích – sản phẩm đã lưu' }, ico, h('span', {}, 'Yêu thích'));
}
// Số nhỏ cạnh liên kết header (giỏ hàng) / số đơn đang xử lý + chấm thông báo chưa đọc.
function withCount(el, n) {
  if (n > 0) el.append(h('span', { class: 'hl-count' }, n > 99 ? '99+' : n));
  return el;
}
function withOpen(el) {
  const open = Number(currentUser?.openOrders) || 0;
  if (open > 0) el.append(h('span', { class: 'hl-count', title: `${open} đơn đang xử lý` }, open > 99 ? '99+' : open));
  if (unreadCount > 0) el.append(h('span', { class: 'hb-dot', 'aria-label': `${unreadCount} thông báo mới` }));
  return el;
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST', json: {} });
  } catch {
    /* bỏ qua */
  }
  currentUser = null;
  unreadCount = 0;
  clearInterval(pollTimer);
  cart.ids = new Set(guestCart().map((x) => x.id));
  navigate('/');
}

function safeNext(params) {
  const n = params.get('next') || '/';
  // Chỉ cho chuyển tới đường dẫn nội bộ: chặn //host, /\host và ký tự điều khiển (chống chuyển hướng mở).
  if (!/^\/(?![\/\\])[^\s\\]*$/.test(n)) return '/';
  try {
    if (new URL(n, location.origin).origin !== location.origin) return '/';
  } catch {
    return '/';
  }
  return n.startsWith('/login') || n.startsWith('/register') ? '/' : n;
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
  document.title = 'Đăng nhập – Omise';
  if (currentUser) return goNext(params);
  const err = formError();
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Đăng nhập');
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    showFormError(err, '');
    submit.disabled = true;
    try {
      const data = await api('/api/auth/login', { method: 'POST', json: { email: f.email.value, password: f.password.value, remember: f.remember.checked } });
      currentUser = data.user;
      await loadConfig();
      goNext(params);
    } catch (ex) {
      showFormError(err, ex.message);
      if (ex.code === 'unverified') err.append(' ', resendButton(f.email.value));
      submit.disabled = false;
    }
  } },
  err,
  field('Email', { name: 'email', type: 'email', required: true, autocomplete: 'email', autofocus: true, value: (() => {
    try { return sessionStorage.getItem('dgn:forgotEmail') || ''; } catch { return ''; }
  })() }),
  field('Mật khẩu', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
  h('div', { class: 'forgot-link' }, h('a', { href: '/forgot-password', 'data-link': true, onclick: () => {
    try { sessionStorage.setItem('dgn:forgotEmail', f.email.value); } catch { /* bỏ qua */ }
  } }, 'Quên mật khẩu?')),
  h('label', { class: 'check remember-check' },
    h('input', { type: 'checkbox', name: 'remember', checked: true }),
    h('span', {}, 'Ghi nhớ đăng nhập (tối đa 60 ngày)', h('small', { class: 'muted' }, ' – bỏ chọn nếu dùng máy tính chung'))),
  submit);
  const nextQ = params.get('next') ? `?next=${encodeURIComponent(params.get('next'))}` : '';
  if (params.get('verify') === 'invalid') showFormError(err, 'Link kích hoạt không hợp lệ hoặc đã hết hạn (24 giờ). Đăng nhập để gửi lại email kích hoạt.');
  setChildren(app, authCard('Đăng nhập',
    serverConfig.requireLogin ? 'Vui lòng đăng nhập để xem sản phẩm.' : null, f,
    serverConfig.allowRegistration ? ['Chưa có tài khoản? ', h('a', { href: `/register${nextQ}`, 'data-link': true }, 'Đăng ký')] : null));
}

// ---- Quên mật khẩu / đặt lại mật khẩu ----------------------------------------------------
function renderForgot() {
  document.title = 'Quên mật khẩu – Omise';
  renderCatnav(null);
  const err = formError();
  const ok = h('div', { class: 'form-ok', hidden: true });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Gửi link đặt lại mật khẩu');
  let saved = '';
  try { saved = sessionStorage.getItem('dgn:forgotEmail') || ''; } catch { /* bỏ qua */ }
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    showFormError(err, '');
    ok.hidden = true;
    submit.disabled = true;
    try {
      const r = await api('/api/auth/forgot', { method: 'POST', json: { email: f.email.value } });
      ok.textContent = `📧 ${r.message}`;
      ok.hidden = false;
      submit.textContent = 'Gửi lại';
    } catch (ex) {
      showFormError(err, ex.message);
    }
    setTimeout(() => { submit.disabled = false; }, 15000); // tránh bấm gửi liên tục
  } },
  err, ok,
  field('Email đã đăng ký', { name: 'email', type: 'email', required: true, autocomplete: 'email', autofocus: true, value: saved }),
  submit);
  setChildren(app, authCard('Quên mật khẩu', 'Nhập email tài khoản, chúng tôi sẽ gửi link để bạn đặt mật khẩu mới.', f,
    ['Nhớ ra rồi? ', h('a', { href: '/login', 'data-link': true }, 'Đăng nhập')]));
}

async function renderReset(params) {
  document.title = 'Đặt lại mật khẩu – Omise';
  renderCatnav(null);
  const token = params.get('token') || '';
  // Ẩn mã khỏi thanh địa chỉ / lịch sử trình duyệt sau khi đã đọc.
  if (token) history.replaceState(null, '', '/reset-password');
  let check = { valid: false };
  try {
    if (token) check = await api('/api/auth/reset/check', { method: 'POST', json: { token } });
  } catch { /* coi như không hợp lệ */ }
  if (!check.valid) {
    setChildren(app, authCard('Link không còn hiệu lực', 'Link đặt lại mật khẩu đã hết hạn (1 giờ) hoặc đã được dùng.',
      h('a', { class: 'btn btn-primary btn-block', href: '/forgot-password', 'data-link': true }, 'Gửi link mới'),
      ['', h('a', { href: '/login', 'data-link': true }, 'Về trang đăng nhập')]));
    return;
  }
  const err = formError();
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Lưu mật khẩu mới');
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    showFormError(err, '');
    if (f.password.value !== f.password2.value) return showFormError(err, 'Mật khẩu nhập lại không khớp.');
    submit.disabled = true;
    try {
      await api('/api/auth/reset', { method: 'POST', json: { token, password: f.password.value } });
      toast('Đã đặt mật khẩu mới. Vui lòng đăng nhập.');
      try { sessionStorage.setItem('dgn:forgotEmail', check.email || ''); } catch { /* bỏ qua */ }
      navigate('/login', { replace: true });
    } catch (ex) {
      showFormError(err, ex.message);
      submit.disabled = false;
    }
  } },
  err,
  field('Email', { value: check.email || '', disabled: true, autocomplete: 'username' }),
  field('Mật khẩu mới (ít nhất 8 ký tự)', { name: 'password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', autofocus: true }),
  field('Nhập lại mật khẩu mới', { name: 'password2', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }),
  h('p', { class: 'small muted' }, 'Sau khi đổi, mọi thiết bị đang đăng nhập tài khoản này sẽ bị đăng xuất.'),
  submit);
  setChildren(app, authCard('Đặt lại mật khẩu', null, f, null));
}

// ---- Điều khoản sử dụng & Chính sách hoàn tiền ------------------------------------------
let termsCache = null;
async function loadTerms() {
  if (!termsCache || termsCache.version !== serverConfig.termsVersion) termsCache = await api('/api/terms');
  return termsCache;
}
const termsBody = (t) => h('div', { class: 'terms-body', html: t.html });

async function renderTerms() {
  document.title = 'Điều khoản sử dụng & chính sách hoàn tiền | Omise';
  renderCatnav(null);
  setChildren(app, h('div', { class: 'terms-page' }, h('div', { class: 'skeleton', style: 'height:320px' })));
  let t;
  try {
    t = await loadTerms();
  } catch (err) {
    return renderError(err.message);
  }
  const accepted = currentUser && Number(currentUser.termsVersion || 0) >= t.version;
  setChildren(app, h('article', { class: 'terms-page panel' },
    h('h1', {}, 'Điều khoản sử dụng & Chính sách hoàn tiền'),
    h('p', { class: 'muted small' }, `Phiên bản ${t.version}`, t.updatedAt ? ` · cập nhật ${new Date(t.updatedAt).toLocaleDateString('vi-VN')}` : ''),
    termsBody(t),
    currentUser
      ? accepted
        ? h('div', { class: 'form-ok' }, '✓ Bạn đã đồng ý phiên bản này.')
        : h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
            await acceptTermsNow();
            renderTerms();
          } }, 'Tôi đã đọc và đồng ý')
      : null));
}

async function acceptTermsNow() {
  const r = await api('/api/terms/accept', { method: 'POST', json: {} });
  if (currentUser) currentUser = { ...currentUser, termsVersion: r.version };
  return r.version;
}

// Hộp thoại đọc điều khoản; resolve(true) khi khách bấm đồng ý.
async function termsDialog({ title = 'Điều khoản sử dụng & Chính sách hoàn tiền', note = null, agreeLabel = 'Tôi đã đọc và đồng ý' } = {}) {
  let t;
  try {
    t = await loadTerms();
  } catch (err) {
    toast(err.message, true);
    return false;
  }
  return new Promise((resolve) => {
    const scroller = h('div', { class: 'terms-scroll' }, termsBody(t));
    const agree = h('button', { class: 'btn btn-primary', type: 'button', disabled: true, onclick: () => {
      dlg.close();
      resolve(true);
    } }, agreeLabel);
    const hint = h('span', { class: 'muted small' }, 'Kéo xuống cuối để đồng ý');
    // Bật nút đồng ý khi đã đọc tới cuối (hoặc nội dung ngắn không cần cuộn).
    const check = () => {
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 24) {
        agree.disabled = false;
        hint.hidden = true;
      }
    };
    scroller.addEventListener('scroll', check);
    const dlg = h('dialog', { class: 'dialog terms-dialog' },
      h('h2', {}, title),
      note ? h('p', { class: 'notice' }, note) : null,
      scroller,
      h('div', { class: 'dialog-actions' },
        hint,
        h('button', { class: 'btn', type: 'button', onclick: () => {
          dlg.close();
          resolve(false);
        } }, 'Đóng'),
        agree));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(false);
    });
    document.body.append(dlg);
    dlg.showModal();
    requestAnimationFrame(check);
  });
}

function renderRegister(params) {
  document.title = 'Đăng ký – Omise';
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
      if (!f.acceptTerms.checked) {
        submit.disabled = false;
        return showFormError(err, 'Vui lòng đọc và đồng ý Điều khoản sử dụng & Chính sách hoàn tiền.');
      }
      const data = await api('/api/auth/register', { method: 'POST', json: { name: f.name.value, email: f.email.value, phone: f.phone.value, password: f.password.value, acceptTerms: true } });
      if (data.needsVerification) return renderCheckEmail(data.email, data.emailSent);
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
  field('Số điện thoại (đối soát khi nhận hàng)', { name: 'phone', type: 'tel', inputmode: 'tel', required: true, maxlength: 20, autocomplete: 'tel', placeholder: '0912345678' }),
  field('Mật khẩu (ít nhất 8 ký tự)', { name: 'password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }),
  field('Nhập lại mật khẩu', { name: 'password2', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }),
  h('label', { class: 'check terms-check' },
    h('input', { type: 'checkbox', name: 'acceptTerms', required: true }),
    h('span', {}, 'Tôi đã đọc và đồng ý ',
      h('a', { href: '/terms', onclick: async (e) => {
        e.preventDefault();
        if (await termsDialog()) f.acceptTerms.checked = true;
      } }, 'Điều khoản sử dụng & Chính sách hoàn tiền'),
      ' (gồm quy định tiền cọc và hoàn tiền).')),
  submit);
  setChildren(app, authCard('Tạo tài khoản', null, f,
    ['Đã có tài khoản? ', h('a', { href: `/login${nextQ}`, 'data-link': true }, 'Đăng nhập')]));
}

function resendButton(email) {
  return h('button', { class: 'link-btn', type: 'button', onclick: async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const r = await api('/api/auth/resend-verification', { method: 'POST', json: { email } });
      toast(r.message);
    } catch (ex) {
      toast(ex.message, true);
    } finally {
      setTimeout(() => (b.disabled = false), 3000);
    }
  } }, 'Gửi lại email kích hoạt');
}

function renderCheckEmail(email, sent = true) {
  document.title = 'Kiểm tra email – Omise';
  setChildren(app, h('div', { class: 'auth' }, h('div', { class: 'panel auth-card check-email' },
    h('div', { class: 'notice-icon', 'aria-hidden': 'true' }, '📧'),
    h('h1', {}, 'Kiểm tra email của bạn'),
    sent
      ? h('p', {}, 'Chúng tôi đã gửi email kích hoạt tới ', h('b', {}, email), '. Bấm vào link trong email để kích hoạt và đăng nhập tài khoản.')
      : h('p', { class: 'form-error' }, 'Tài khoản đã được tạo nhưng chưa gửi được email kích hoạt. Bấm "Gửi lại email kích hoạt" sau ít phút.'),
    h('p', { class: 'small muted' }, 'Không thấy email? Kiểm tra thư mục Spam/Quảng cáo. Link có hiệu lực 24 giờ.'),
    h('p', {}, resendButton(email)),
    h('p', { class: 'auth-footer' }, h('a', { href: '/login', 'data-link': true }, 'Về trang đăng nhập')))));
}

function renderAccount() {
  document.title = 'Tài khoản – Omise';
  if (!currentUser) return navigate('/login?next=%2Faccount', { replace: true });

  const pErr = formError();
  const pOk = h('div', { class: 'form-ok', hidden: true });
  const profile = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    showFormError(pErr, '');
    pOk.hidden = true;
    try {
      const data = await api('/api/auth/profile', { method: 'POST', json: { name: profile.name.value, phone: profile.phone.value } });
      currentUser = { ...currentUser, ...data.user };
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
  field('Số điện thoại (đối soát khi nhận hàng)', { name: 'phone', type: 'tel', inputmode: 'tel', value: currentUser.phone || '', required: true, maxlength: 20, autocomplete: 'tel', placeholder: '0912345678' }),
  !currentUser.phone ? h('div', { class: 'notice' }, '☎ Vui lòng bổ sung số điện thoại để kho đối soát khi bạn nhận hàng.') : null,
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
    h('h1', { class: 'account-title' }, 'Tài khoản của tôi', tierBadge(currentUser.tier)),
    h('p', { class: 'muted small' },
      `Vai trò: ${currentUser.role === 'admin' ? 'Quản trị viên' : 'Thành viên'} · Tham gia: ${new Date(currentUser.createdAt).toLocaleDateString('vi-VN')}`),
    walletPanel(),
    tierPanel(),
    pushPanel(),
    emailNotifyPanel(),
    h('section', { class: 'panel' }, h('h2', {}, 'Thông tin'), profile),
    h('section', { class: 'panel' }, h('h2', {}, 'Đổi mật khẩu'), pw),
    serverConfig.zaloPhone
      ? h('section', { class: 'panel contact-panel' }, h('h2', {}, 'Hỗ trợ'),
          h('p', { class: 'small' }, 'Cần hỗ trợ đơn hàng, nạp tiền hay nhận hàng? Nhắn Zalo cho chúng tôi.'),
          h('a', { class: 'btn btn-zalo', href: zaloUrl(serverConfig.zaloPhone), target: '_blank', rel: 'noopener' }, `💬 Zalo ${serverConfig.zaloPhone}`))
      : null,
    h('p', { class: 'small center' }, h('a', { href: '/terms', 'data-link': true }, '📄 Điều khoản sử dụng & Chính sách hoàn tiền')),
    h('div', { style: 'margin-top:12px;display:flex;gap:8px;justify-content:center' },
      h('button', { class: 'btn', type: 'button', onclick: logout }, 'Đăng xuất'))));
  if (location.hash === '#tier') document.getElementById('tier')?.scrollIntoView({ block: 'start' });
}

// ---- Dịch trang bằng Google Dịch ngay trên trình duyệt của khách -------------------------
// Nút nổi "Dịch": bật thì mọi chữ tiếng Nhật trên trang (tiêu đề, danh mục, thông tin, mô tả…) được dịch sang
// tiếng Việt; tắt thì trả lại bản gốc. Gọi Google bằng IP của khách nên không bị chặn như máy chủ.
// Bỏ qua phần tử có class "notranslate" hoặc translate="no".
const pageTr = (() => {
  const JA_RE = /[぀-ヿ㐀-鿿ｦ-ﾟ]/;
  const MAX_BATCH = 1800; // ký tự mỗi yêu cầu
  const CACHE_KEY = 'trCache';
  const cache = new Map(Object.entries(store.get(CACHE_KEY, {})));
  const done = new Map(); // text node -> { orig, vi }
  // Mặc định luôn dịch Nhật -> Việt mỗi lần vào trang; khách bấm "Bản gốc" chỉ có hiệu lực trong tab đang mở.
  const SESSION_KEY = 'dgn:pageTranslateOff';
  try { localStorage.removeItem('dgn:pageTranslate'); } catch { /* bỏ qua */ }
  let on = true;
  try { on = sessionStorage.getItem(SESSION_KEY) !== '1'; } catch { /* bỏ qua */ }
  let busy = 0;
  let failed = false;
  let timer = null;
  let saveTimer = null;
  const root = document.getElementById('app');
  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'fab-tr notranslate';
  fab.setAttribute('translate', 'no');

  function paint() {
    fab.classList.toggle('on', on);
    fab.classList.toggle('busy', on && busy > 0);
    fab.classList.toggle('err', on && failed);
    const label = !on ? 'Dịch trang' : failed ? 'Dịch lỗi – thử lại' : busy ? 'Đang dịch…' : 'Bản gốc';
    fab.innerHTML = '';
    fab.append(h('span', { class: 'fab-ico', 'aria-hidden': 'true' }, on && !failed ? 'あ' : '文A'), h('span', {}, label));
    fab.title = on
      ? 'Đang hiển thị bản dịch tiếng Việt (Google Dịch). Bấm để xem bản gốc tiếng Nhật.'
      : 'Đang hiển thị bản gốc tiếng Nhật. Bấm để dịch trang sang tiếng Việt bằng Google Dịch.';
    fab.setAttribute('aria-pressed', String(on));
  }

  function saveCache() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      // Chỉ lưu chuỗi ngắn, tối đa 3000 mục gần nhất.
      const entries = [...cache].filter(([k]) => k.length <= 300).slice(-3000);
      store.set(CACHE_KEY, Object.fromEntries(entries));
    }, 1000);
  }

  function skip(el) {
    for (let e = el; e && e !== root; e = e.parentElement) {
      if (e.classList?.contains('notranslate') || e.getAttribute?.('translate') === 'no') return true;
      if (['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'NOSCRIPT'].includes(e.tagName)) return true;
    }
    return false;
  }

  // Các text node cần dịch (chưa dịch hoặc bị thay nội dung).
  function pendingNodes() {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const v = n.nodeValue;
      const rec = done.get(n);
      if (rec && v === rec.vi) continue;
      if (!JA_RE.test(v) || skip(n.parentElement)) continue;
      out.push(n);
    }
    return out;
  }

  // Văn bản -> các dòng (mỗi dòng là một đơn vị dịch).
  const linesOf = (text) => text.split('\n').map((l) => l.trim()).filter((l) => JA_RE.test(l));

  function translatedText(orig) {
    return orig.split('\n').map((line) => {
      const t = line.trim();
      if (!t || !JA_RE.test(t)) return line;
      const vi = cache.get(t);
      if (vi === undefined) return null;
      return line.replace(t, vi);
    });
  }

  function apply(nodes) {
    for (const n of nodes) {
      if (!n.isConnected) continue;
      const rec = done.get(n);
      const orig = rec && n.nodeValue === rec.vi ? rec.orig : n.nodeValue;
      const parts = translatedText(orig);
      if (parts.includes(null)) continue;
      const vi = parts.join('\n');
      done.set(n, { orig, vi });
      n.nodeValue = vi;
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  class TrError extends Error {
    constructor(msg, retryable) {
      super(msg);
      this.retryable = retryable;
    }
  }

  async function googleOnce(lines) {
    const url = 'https://translate.googleapis.com/translate_a/single?' +
      new URLSearchParams({ client: 'gtx', sl: 'ja', tl: 'vi', dt: 't', ie: 'UTF-8', oe: 'UTF-8' });
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        body: new URLSearchParams({ q: lines.join('\n') }),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      throw new TrError(`Mạng/timeout: ${err.message}`, true); // mất mạng chốc lát, hết thời gian chờ
    }
    if (!res.ok) throw new TrError(`Google HTTP ${res.status}`, res.status === 429 || res.status >= 500);
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data?.[0])) throw new TrError('Phản hồi Google không hợp lệ', true);
    return data[0].map((seg) => (Array.isArray(seg) ? seg[0] ?? '' : '')).join('').split('\n').map((x) => x.trim());
  }

  // Thử lại khi lỗi tạm thời (mạng, 429, 5xx): chờ 1s rồi 3s (có ngẫu nhiên để không dồn yêu cầu).
  // Google vừa từ chối liên tục -> tạm nghỉ Google 30 giây, dùng thẳng máy chủ dự phòng.
  let googleRestUntil = 0;
  async function google(lines) {
    if (Date.now() < googleRestUntil) throw new TrError('Google đang tạm nghỉ', false);
    for (let attempt = 0; ; attempt++) {
      try {
        return await googleOnce(lines);
      } catch (err) {
        if (!err.retryable || attempt >= 2) {
          if (err.retryable) googleRestUntil = Date.now() + 30000;
          throw err;
        }
        await sleep((attempt ? 3000 : 1000) + Math.random() * 500);
      }
    }
  }

  // Dự phòng: nhờ máy chủ dịch (dùng dịch vụ dịch quản trị viên cấu hình, ví dụ Google Cloud có key).
  async function serverTranslate(lines) {
    const r = await api('/api/translate', { method: 'POST', json: { texts: lines, from: 'ja', to: 'vi' } });
    return r.texts;
  }

  // Dịch một nhóm dòng; Google gộp/tách dòng khác đi thì chia đôi nhóm (ít yêu cầu hơn dịch từng dòng).
  async function translateGroup(batch) {
    const out = await google(batch);
    if (out.length === batch.length) {
      batch.forEach((l, i) => cache.set(l, out[i] || l));
      return;
    }
    if (batch.length === 1) {
      cache.set(batch[0], out.join(' ') || batch[0]);
      return;
    }
    const mid = Math.ceil(batch.length / 2);
    await translateGroup(batch.slice(0, mid));
    await translateGroup(batch.slice(mid));
  }

  // Trả về các dòng không dịch được (để thử lại sau), không ném lỗi cho cả trang.
  async function translateLines(lines) {
    const batches = [];
    let cur = [];
    let len = 0;
    for (const l of lines) {
      if (cur.length && len + l.length > MAX_BATCH) {
        batches.push(cur);
        cur = [];
        len = 0;
      }
      cur.push(l.slice(0, 4500));
      len += l.length + 1;
    }
    if (cur.length) batches.push(cur);
    const failedLines = [];
    const run = async (batch) => {
      try {
        await translateGroup(batch);
        return;
      } catch (err) {
        console.warn('Dịch trang (Google):', err.message);
      }
      try {
        const texts = await serverTranslate(batch);
        batch.forEach((l, i) => {
          if (texts?.[i] && texts[i] !== l) cache.set(l, texts[i]);
          else failedLines.push(l);
        });
      } catch {
        failedLines.push(...batch);
      }
    };
    // Tối đa 2 yêu cầu song song để không dồn dập.
    let idx = 0;
    await Promise.all(Array.from({ length: Math.min(2, batches.length) }, async () => {
      while (idx < batches.length) await run(batches[idx++]);
    }));
    return failedLines;
  }

  const inflight = new Set();
  const retryAt = new Map(); // dòng lỗi -> thời điểm được thử lại
  const RETRY_DELAYS = [5000, 15000, 45000, 120000];
  let retryRound = 0;
  let retryTimer = null;

  async function pass() {
    if (!on) return;
    let nodes = pendingNodes();
    if (!nodes.length) return;
    apply(nodes); // phần đã có trong bộ nhớ đệm hiện ngay
    nodes = nodes.filter((n) => done.get(n)?.vi !== n.nodeValue);
    const now = Date.now();
    const need = [...new Set(nodes.flatMap((n) => linesOf(n.nodeValue)))]
      .filter((l) => !cache.has(l) && !inflight.has(l) && !((retryAt.get(l) || 0) > now));
    if (!need.length) return;
    need.forEach((l) => inflight.add(l));
    busy++;
    paint();
    let bad = [];
    try {
      bad = await translateLines(need);
      saveCache();
    } finally {
      need.forEach((l) => inflight.delete(l));
      busy--;
    }
    if (bad.length) {
      // Tự thử lại sau 5s, 15s, 45s, 2 phút; hết lượt mới báo lỗi trên nút.
      const delay = RETRY_DELAYS[retryRound];
      if (delay !== undefined) {
        retryRound++;
        bad.forEach((l) => retryAt.set(l, Date.now() + delay));
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => on && pass(), delay + 50);
      } else {
        failed = true;
        bad.forEach((l) => retryAt.set(l, Infinity));
      }
    } else {
      retryRound = 0;
      failed = false;
    }
    paint();
    if (on) schedule(); // áp bản dịch vào mọi chữ đang chờ
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(pass, 120);
  }

  function restore() {
    for (const [n, rec] of done) {
      if (n.isConnected && n.nodeValue === rec.vi) n.nodeValue = rec.orig;
    }
    done.clear();
  }

  fab.addEventListener('click', () => {
    if (on && failed) {
      failed = false; // thử lại
      retryRound = 0;
      googleRestUntil = 0;
      retryAt.clear();
      paint();
      pass();
      return;
    }
    on = !on;
    try { if (on) sessionStorage.removeItem(SESSION_KEY); else sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* bỏ qua */ }
    failed = false;
    if (on) pass();
    else restore();
    paint();
  });

  new MutationObserver(() => {
    // Dọn text node đã bị gỡ khỏi trang.
    if (done.size > 2000) for (const n of done.keys()) if (!n.isConnected) done.delete(n);
    if (on) schedule();
  }).observe(root, { childList: true, subtree: true });

  document.body.append(fab);
  paint();
  return { get on() { return on; } };
})();

loadConfig().finally(() => route({ restore: true }));
