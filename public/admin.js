// Trang quản trị: tổng quan, tỷ giá yên, người dùng, cài đặt.
const main = document.getElementById('admin');
const dlg = document.getElementById('dlg');
const toastEl = document.getElementById('toast');
let me = null;

// ---- Tiện ích ------------------------------------------------------------------
// Thay toàn bộ nội dung của el; bỏ qua null/undefined/false (replaceChildren gốc sẽ in chữ "null").
function setChildren(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

async function api(url, { method = 'GET', json } = {}) {
  const opts = { method, credentials: 'same-origin' };
  if (json !== undefined) {
    opts.headers = { 'content-type': 'application/json' };
    opts.body = JSON.stringify(json);
  }
  const res = await fetch(url, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* không phải JSON */
  }
  if (res.status === 401) {
    location.href = `/login?next=${encodeURIComponent(location.pathname + location.hash)}`;
    throw new Error('Phiên đăng nhập đã hết hạn.');
  }
  if (!res.ok) throw new Error(data?.error || `Lỗi ${res.status}`);
  return data;
}

let toastTimer = null;
function toast(msg, isError = false) {
  toastEl.textContent = msg;
  toastEl.className = `toast${isError ? ' error' : ''}`;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), isError ? 5000 : 2500);
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtNum = (n, d = 0) => Number(n).toLocaleString('vi-VN', { maximumFractionDigits: d });
const fmtVnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')} ₫`;
const yen = (n) => (n === null || n === undefined ? '—' : `${Number(n).toLocaleString('ja-JP')} ¥`);
// Số dư khách hiển thị dạng "VND ~ JPY" theo tỷ giá hiện tại.
let adminRate = 0;
const rateReady = fetch('/api/config', { credentials: 'same-origin' }).then((r) => r.json()).then((c) => { adminRate = Number(c.jpyToVnd) || 0; }).catch(() => {});
const fmtBal = (v) => (adminRate ? `${fmtVnd(v)} ~ ${yen(Math.floor((Number(v) || 0) / adminRate))}` : fmtVnd(v));

function field(label, input) {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

// Hộp thoại có biểu mẫu; onSubmit trả về Promise, lỗi sẽ hiện trong hộp thoại.
function openForm(title, fields, submitLabel, onSubmit) {
  const err = h('div', { class: 'form-error', hidden: true });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, submitLabel);
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    err.hidden = true;
    submit.disabled = true;
    try {
      await onSubmit(form);
      dlg.close();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      submit.disabled = false;
    }
  } },
  h('h2', {}, title), err, fields,
  h('div', { class: 'dialog-actions' },
    h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Hủy'), submit));
  setChildren(dlg, form);
  dlg.showModal();
  form.querySelector('input:not([disabled])')?.focus();
}

// ---- Điều hướng tab --------------------------------------------------------------
// Chỉ hiển thị khi tab vẫn đang được chọn (tránh tab tải chậm đè lên tab mới).
function show(tab, ...children) {
  if (currentTab() === tab) setChildren(main, ...children);
}
const TABS = { overview: renderOverview, bids: renderBids, finance: renderFinance, yahoo: renderYahoo, email: renderEmail, warehouses: renderWarehouses, rate: renderRate, users: renderUsers, settings: renderSettings, backup: renderBackup };
function currentTab() {
  const t = location.hash.replace('#', '').split('?')[0];
  return TABS[t] ? t : 'overview';
}
async function route() {
  const tab = currentTab();
  document.querySelectorAll('.admin-nav a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  // Điện thoại: đưa mục đang mở vào giữa thanh menu (chờ bố cục/phông chữ ổn định).
  const centerTab = () => {
    const nav = document.querySelector('.admin-nav');
    const a = nav?.querySelector('a.active');
    if (nav && a && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = a.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2;
  };
  requestAnimationFrame(centerTab);
  document.fonts?.ready.then(centerTab);
  setChildren(main, h('div', { class: 'skeleton loading-line', style: 'width:200px;height:24px' }));
  try {
    await TABS[tab]();
  } catch (ex) {
    setChildren(main, h('div', { class: 'error-box' }, h('h2', {}, 'Có lỗi xảy ra'), h('p', { class: 'muted' }, ex.message)));
  }
}
window.addEventListener('hashchange', route);

// ---- Tổng quan ------------------------------------------------------------------
function quickAction({ href, icon, title, sub, count = 0, tone = 'info', external = false }) {
  return h('a', { class: `qa qa-${tone}${count > 0 ? ' has-count' : ''}`, href, ...(external ? { target: '_blank', rel: 'noopener' } : {}) },
    h('span', { class: 'qa-icon', 'aria-hidden': 'true' }, icon),
    h('span', { class: 'qa-text' }, h('span', { class: 'qa-title' }, title), h('span', { class: 'qa-sub' }, sub)),
    count > 0 ? h('span', { class: 'qa-count' }, count > 99 ? '99+' : String(count)) : h('span', { class: 'qa-arrow', 'aria-hidden': 'true' }, external ? '↗' : '›'));
}

// ---- Biểu đồ SVG (không dùng thư viện ngoài) ----------------------------------------------------
const SVGNS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const fmtShortVnd = (n) => (n >= 1e9 ? `${fmtNum(n / 1e9, 1)} tỷ` : n >= 1e6 ? `${fmtNum(n / 1e6, 1)} tr` : n >= 1e3 ? `${fmtNum(n / 1e3, 0)}k` : fmtNum(n));
const niceMax = (v) => {
  if (v <= 0) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = [1, 2, 2.5, 5, 10].find((x) => x * p >= v);
  return m * p;
};
// Nhãn trục X: ngày "dd/MM", tháng "MM/yy".
const axisLabel = (k, monthly) => (monthly ? `${k.slice(5, 7)}/${k.slice(2, 4)}` : `${k.slice(8, 10)}/${k.slice(5, 7)}`);
const longLabel = (k, monthly) => (monthly ? `Tháng ${k.slice(5, 7)}/${k.slice(0, 4)}` : `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}`);

/** Biểu đồ cột một dãy số: cột mảnh bo góc trên, lưới mờ, di chuột xem giá trị, kèm bảng số liệu. */
function barChart({ labels, values, monthly, fmt = fmtNum, short = fmtNum, unit = '', integer = false, color = 1 }) {
  const W = 640;
  const H = 220;
  const pad = { l: 44, r: 8, t: 10, b: 24 };
  // Số đếm (đơn, khách): vạch chia là số nguyên.
  const max = integer ? Math.max(4, Math.ceil(Math.max(...values, 0) / 4) * 4) : niceMax(Math.max(...values, 0));
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const step = iw / labels.length;
  const bw = Math.max(2, Math.min(28, step - 2));
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: `viz-svg viz-c${color}`, role: 'img' });
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + ih - (ih * i) / 4;
    svg.append(svgEl('line', { x1: pad.l, x2: W - pad.r, y1: y, y2: y, class: i === 0 ? 'viz-base' : 'viz-gridline' }));
    const t = svgEl('text', { x: pad.l - 6, y: y + 4, class: 'viz-tick', 'text-anchor': 'end' });
    t.textContent = short((max * i) / 4);
    svg.append(t);
  }
  const every = Math.ceil(labels.length / (monthly ? 12 : 8));
  const tip = h('div', { class: 'viz-tip', hidden: true });
  const wrapEl = h('div', { class: 'viz-wrap' }, svg, tip);
  labels.forEach((k, i) => {
    const x = pad.l + i * step + (step - bw) / 2;
    const bh = max ? (ih * values[i]) / max : 0;
    const y = pad.t + ih - bh;
    if (bh > 0) {
      const r = Math.min(4, bw / 2, bh);
      // Cột bo 2 góc trên, đáy vuông nằm trên trục.
      svg.append(svgEl('path', { class: 'viz-bar', d: `M${x},${pad.t + ih} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${pad.t + ih} Z` }));
    }
    // Nhãn trục X thưa đều; nhãn cuối chỉ hiện nếu không đè nhãn trước.
    const last = labels.length - 1;
    if (i === last || (i % every === 0 && last - i >= Math.ceil(every / 2))) {
      const t = svgEl('text', { x: x + bw / 2, y: H - 6, class: 'viz-tick', 'text-anchor': 'middle' });
      t.textContent = axisLabel(k, monthly);
      svg.append(t);
    }
    // Vùng di chuột rộng hơn cột để dễ trỏ.
    const hit = svgEl('rect', { x: pad.l + i * step, y: pad.t, width: step, height: ih, class: 'viz-hit' });
    const showTip = () => {
      tip.hidden = false;
      setChildren(tip, h('div', { class: 'viz-tip-k' }, longLabel(k, monthly)), h('b', {}, `${fmt(values[i])}${unit}`));
      const box = wrapEl.getBoundingClientRect();
      const cx = ((pad.l + i * step + step / 2) / W) * box.width;
      tip.style.left = `${Math.min(Math.max(cx, 60), box.width - 60)}px`;
      tip.style.top = `${Math.max(0, ((y - 8) / H) * box.height - 46)}px`;
      hit.classList.add('on');
    };
    hit.addEventListener('mouseenter', showTip);
    hit.addEventListener('touchstart', showTip, { passive: true });
    hit.addEventListener('mouseleave', () => { tip.hidden = true; hit.classList.remove('on'); });
    svg.append(hit);
  });
  svg.setAttribute('aria-label', `Biểu đồ cột, cao nhất ${fmt(Math.max(...values, 0))}${unit}`);
  const table = h('details', { class: 'viz-table' }, h('summary', {}, 'Xem bảng số liệu'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('tbody', {}, labels.map((k, i) => (values[i] ? h('tr', {}, h('td', {}, longLabel(k, monthly)), h('td', { class: 'num' }, `${fmt(values[i])}${unit}`)) : null)).filter(Boolean)))));
  return h('div', {}, wrapEl, table);
}

/** Thanh ngang: so sánh số đơn theo trạng thái (nhãn + số ghi trực tiếp). */
function hbarChart(rows) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return h('div', { class: 'hbar' }, rows.map((r) => h('div', { class: `hbar-row viz-c${r.color || 1}` },
    h('span', { class: 'hbar-label' }, h('i', { class: 'hbar-dot', 'aria-hidden': 'true' }), r.label),
    h('span', { class: 'hbar-track' }, h('span', { class: 'hbar-fill', style: `width:${Math.max(r.value ? 2 : 0, (r.value / max) * 100)}%` })),
    h('b', { class: 'hbar-val' }, fmtNum(r.value)))));
}

let overviewRange = 30;
async function renderOverview() {
  const [stats, { settings }, ch] = await Promise.all([api('/api/admin/stats'), api('/api/admin/settings'), api(`/api/admin/stats/charts?range=${overviewRange}`)]);
  const stat = (label, value, sub, cls = '') => h('div', { class: `stat ${cls}` }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  const t = ch.totals;
  const rangeLabel = { 7: '7 ngày', 30: '30 ngày', 90: '90 ngày', 365: '12 tháng' };
  const seg = h('div', { class: 'seg viz-range', role: 'group', 'aria-label': 'Khoảng thời gian' },
    Object.entries(rangeLabel).map(([v, l]) => h('button', { type: 'button', class: Number(v) === overviewRange ? 'active' : '', 'aria-pressed': String(Number(v) === overviewRange), onclick: () => { overviewRange = Number(v); renderOverview(); } }, l)));
  const card = (title, sub, body, color) => h('section', { class: `panel viz-card${color ? ` viz-c${color}` : ''}` }, h('div', { class: 'viz-head' }, h('h2', {}, color ? h('i', { class: 'hbar-dot', 'aria-hidden': 'true' }) : null, title), sub ? h('div', { class: 'viz-sub' }, sub) : null), body);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  // Mỗi trạng thái một màu cố định (nhãn chữ luôn đi kèm, không phụ thuộc màu).
  const STATUS_ROWS = [
    ['pending', 'Chờ đặt giá', 4], ['placed', 'Đã đặt trên Yahoo', 1], ['won', 'Thắng – chờ thanh toán', 2], ['completed', 'Đã thanh toán', 3],
    ['finished', 'Đã hoàn thành', 6], ['lost', 'Không thắng', 9], ['cancelled', 'Đã hủy', 9], ['rejected', 'Từ chối', 5], ['forfeited', 'Mất cọc', 8],
  ];
  show('overview',
    h('h1', {}, `Xin chào, ${me.name}`),
    // Số tiền phí đặt hộ đã thu – con số chính
    h('section', { class: 'panel viz-hero' },
      h('div', {}, h('div', { class: 'label' }, '💰 Tổng phí đặt hộ đã thu'), h('div', { class: 'hero-value' }, fmtVnd(t.feeAll)),
        h('div', { class: 'sub' }, `từ ${fmtNum(t.paidOrders)} đơn đã thanh toán · tiền hàng ${fmtVnd(t.goodsAll)}`)),
      h('div', { class: 'hero-side' },
        h('div', {}, h('span', {}, 'Hôm nay'), h('b', {}, fmtVnd(t.feeToday))),
        h('div', {}, h('span', {}, 'Tháng này'), h('b', {}, fmtVnd(t.feeMonth))),
        h('div', {}, h('span', {}, `${rangeLabel[ch.range]} qua`), h('b', {}, fmtVnd(t.feeRange))))),
    h('div', { class: 'stats' },
      stat('Phí ship Nhật–Việt đã thu', fmtVnd(t.intlAll)),
      stat('Phụ phí đã thu', fmtVnd(t.extraAll)),
      stat('Tiền cọc bị mất (giữ lại)', fmtVnd(t.forfeitAll)),
      stat('Tổng nạp tiền đã duyệt', fmtVnd(t.topupAll)),
      stat('Tiền cọc đang giữ', fmtVnd(stats.depositsHeld)),
      stat('Tổng số dư khách', fmtVnd(stats.balanceTotal))),
    h('div', { class: 'viz-toolbar' }, h('h2', {}, 'Biểu đồ'), seg),
    h('div', { class: 'viz-grid' },
      card('Phí đặt hộ đã thu', `${fmtVnd(sum(ch.series.fee))} trong ${rangeLabel[ch.range]}`, barChart({ labels: ch.labels, values: ch.series.fee, monthly: ch.monthly, fmt: fmtVnd, short: fmtShortVnd, color: 1 }), 1),
      card('Đơn đặt giá mới', `${fmtNum(sum(ch.series.orders))} đơn`, barChart({ labels: ch.labels, values: ch.series.orders, monthly: ch.monthly, unit: ' đơn', integer: true, color: 2 }), 2),
      card('Phí ship Nhật–Việt đã thu', fmtVnd(sum(ch.series.intl)), barChart({ labels: ch.labels, values: ch.series.intl, monthly: ch.monthly, fmt: fmtVnd, short: fmtShortVnd, color: 3 }), 3),
      card('Khách đăng ký mới', `${fmtNum(sum(ch.series.users))} khách`, barChart({ labels: ch.labels, values: ch.series.users, monthly: ch.monthly, unit: ' khách', integer: true, color: 7 }), 7)),
    card('Đơn theo trạng thái', `${fmtNum(Object.values(ch.status).reduce((a, b) => a + b, 0))} đơn (toàn thời gian)`,
      hbarChart(STATUS_ROWS.map(([k, l, c]) => ({ label: l, value: ch.status[k] || 0, color: c })))),
    h('div', { class: 'stats' },
      stat('Tỷ giá hiện tại', `${fmtNum(settings.jpyToVnd, 4)} ₫`, `1 ¥ · cập nhật ${fmtDate(settings.jpyToVndUpdatedAt)}`),
      stat('Tổng người dùng', fmtNum(stats.total), `${fmtNum(stats.admins)} quản trị viên · ${fmtNum(stats.new7d)} mới trong 7 ngày`),
      stat('Đăng nhập 24 giờ qua', fmtNum(stats.active24h), stats.locked ? `${fmtNum(stats.locked)} tài khoản bị khóa` : null),
      stat('Đơn chờ đặt giá', fmtNum(stats.bidsPending), stats.bidsPending ? 'Cần xử lý ngay' : 'Không có đơn mới', stats.bidsPending ? 'stat-alert' : ''),
      stat('Yêu cầu nạp tiền chờ duyệt', fmtNum(stats.topupsPending), stats.topupsPending ? `tổng ${fmtVnd(stats.topupsPendingVnd)}` : null, stats.topupsPending ? 'stat-alert' : '')),
    h('section', { class: 'panel' },
      h('h2', {}, 'Trạng thái website'),
      h('p', {}, 'Đăng ký tài khoản mới: ', h('strong', {}, settings.allowRegistration ? 'Đang mở' : 'Đang đóng')),
      h('p', {}, 'Khách chưa đăng nhập: ', h('strong', {}, settings.requireLogin ? 'Phải đăng nhập mới xem được' : 'Được xem tự do')),
      h('div', { class: 'quick-actions' },
        quickAction({ href: '#bids', icon: '🔨', title: 'Xử lý đơn đặt giá', sub: stats.bidsPending ? `${fmtNum(stats.bidsPending)} đơn chờ đặt giá` : 'Không có đơn mới', count: stats.bidsPending, tone: 'bid' }),
        quickAction({ href: '#finance', icon: '💳', title: 'Duyệt nạp tiền & hóa đơn', sub: stats.topupsPending ? `${fmtNum(stats.topupsPending)} yêu cầu · ${fmtVnd(stats.topupsPendingVnd)}` : `${fmtNum(stats.bidsWon)} đơn thắng chờ thanh toán`, count: stats.topupsPending, tone: 'money' }),
        quickAction({ href: '#rate', icon: '💱', title: 'Cập nhật tỷ giá', sub: `1 ¥ = ${fmtNum(settings.jpyToVnd, 4)} ₫`, tone: 'info' }),
        quickAction({ href: '#users', icon: '👥', title: 'Quản lý người dùng', sub: `${fmtNum(stats.total)} tài khoản`, tone: 'user' }),
        quickAction({ href: '/', icon: '🌐', title: 'Mở website', sub: 'Xem như khách hàng ↗', tone: 'site', external: true }))),
  );
}

// ---- Tỷ giá -------------------------------------------------------------------------
async function renderRate() {
  const { settings, rateHistory } = await api('/api/admin/settings');
  const input = h('input', { class: 'input rate-input', type: 'number', min: '0.0001', step: 'any', inputmode: 'decimal', required: true, value: settings.jpyToVnd });
  const preview = h('div', { class: 'preview' });
  const updatePreview = () => {
    const r = Number(input.value) || 0;
    setChildren(preview, ...[1000, 5000, 10000, 50000, 100000].map((y) =>
      h('div', {}, `${fmtNum(y)} ¥`, h('b', {}, `${fmtNum(y * r)} ₫`))));
  };
  input.addEventListener('input', updatePreview);
  updatePreview();

  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', { method: 'PUT', json: { jpyToVnd: Number(input.value) } });
      toast('Đã cập nhật tỷ giá.');
      route();
    } catch (ex) {
      toast(ex.message, true);
    }
  } },
  h('div', { class: 'row' },
    field('1 ¥ (Yên Nhật) = ? ₫ (VNĐ)', input),
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'Lưu tỷ giá')),
  preview);

  show('rate', 
    h('h1', {}, 'Tỷ giá Yên → VNĐ'),
    rateAutoPanel(settings),
    h('section', { class: 'panel' },
      h('h2', {}, 'Nhập tay'),
      h('p', { class: 'muted small' }, `Tỷ giá đang áp dụng: ${fmtNum(settings.jpyToVnd, 4)} ₫ / 1 ¥ · cập nhật ${fmtDate(settings.jpyToVndUpdatedAt)}. Thay đổi có hiệu lực với mọi người dùng trong khoảng 15 giây.`),
      form),
    h('section', { class: 'panel' },
      h('h2', {}, 'Lịch sử thay đổi'),
      rateHistory.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Thời gian'), h('th', {}, 'Tỷ giá'), h('th', {}, 'Người cập nhật'))),
            h('tbody', {}, rateHistory.map((r) => h('tr', {},
              h('td', {}, fmtDate(r.changedAt)), h('td', {}, `${fmtNum(r.rate, 4)} ₫`),
              h('td', {}, { 'dcom-auto': '🤖 Tự động (DCOM)', 'smiles-auto': '🤖 Tự động (SmilesWallet – dự phòng)', dcom: `🔄 DCOM – ${r.changedBy || 'admin'}`, smiles: `🔄 SmilesWallet – ${r.changedBy || 'admin'}` }[r.source] || r.changedBy || '—'))))))
        : h('p', { class: 'muted' }, 'Chưa có thay đổi nào.')),
  );
  input.focus();
}

// Tự cập nhật tỷ giá từ DCOM Money Express (+ số ₫ cộng thêm).
function rateAutoPanel(settings) {
  const body = h('div', {}, h('div', { class: 'skeleton loading-line' }));
  const panel = h('section', { class: 'panel rate-auto' }, h('h2', {}, '🔄 Tỷ giá theo DCOM Money Express'), body);
  const run = (fn) => async (e) => {
    const btn = e?.currentTarget;
    if (btn) btn.disabled = true;
    try {
      await fn();
    } catch (ex) {
      toast(ex.message, true);
    }
    if (btn) btn.disabled = false;
  };
  const load = async () => {
    const c = await api('/api/admin/rate-auto');
    const minutesIn = h('input', { class: 'input', type: 'number', min: 5, max: 1440, step: 1, value: c.minutes, style: 'max-width:110px' });
    const markupIn = h('input', { class: 'input', type: 'number', min: -1000, max: 1000, step: 'any', value: c.markupVnd, style: 'max-width:110px' });
    const l = c.last;
    setChildren(body,
      h('div', { class: 'rate-auto-grid' },
        h('div', {}, h('span', { class: 'muted small' }, l?.source === 'smiles' ? 'Tỷ giá SmilesWallet (dự phòng)' : 'Tỷ giá DCOM'), h('b', {}, l?.dcomRate ? `${fmtNum(l.dcomRate, 4)} ₫` : '—'),
          h('span', { class: 'small muted' }, l?.dcomUpdatedAt ? `nguồn cập nhật ${new Date(l.dcomUpdatedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' })} (giờ Nhật)` : '')),
        h('div', {}, h('span', { class: 'muted small' }, 'Cộng thêm'), h('b', {}, `${c.markupVnd >= 0 ? '+' : ''}${fmtNum(c.markupVnd, 4)} ₫`)),
        h('div', {}, h('span', { class: 'muted small' }, 'Đang áp dụng trên web'), h('b', { class: 'price' }, `${fmtNum(settings.jpyToVnd, 4)} ₫`),
          h('span', { class: 'small muted' }, `cập nhật ${fmtDate(settings.jpyToVndUpdatedAt)}`))),
      l ? h('p', { class: `small ${l.ok ? 'muted' : 'warn-text'}` },
        `Lần kiểm tra gần nhất: ${fmtDate(l.checkedAt)} – `,
        l.ok ? (l.skipped ? `⚠️ ${l.skipped}` : l.applied ? `đã đổi ${fmtNum(l.previous, 4)} → ${fmtNum(l.rate, 4)} ₫.` : 'tỷ giá không đổi.') : `❌ ${l.error}`,
        l.ok && l.source === 'smiles' ? h('span', { class: 'warn-text' }, ` DCOM lỗi (${l.dcomError}) – đang dùng SmilesWallet.`) : null)
        : h('p', { class: 'small muted' }, 'Chưa lấy tỷ giá DCOM lần nào.'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:flex-end' },
        h('label', { class: 'field' }, h('span', {}, 'Cộng thêm (₫ / 1 ¥)'), markupIn),
        h('label', { class: 'field' }, h('span', {}, 'Tự cập nhật mỗi (phút)'), minutesIn),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: run(async () => {
          await api('/api/admin/rate-auto', { method: 'PUT', json: { markupVnd: Number(markupIn.value), minutes: Number(minutesIn.value) } });
          toast('Đã lưu cài đặt.');
          load();
        }) }, 'Lưu')),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:8px' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: run(async () => {
          await api('/api/admin/rate-auto', { method: 'PUT', json: { markupVnd: Number(markupIn.value), minutes: Number(minutesIn.value) } });
          const r = (await api('/api/admin/rate-auto/run', { method: 'POST', json: {} })).result;
          const src = r.source === 'smiles' ? 'SmilesWallet (DCOM lỗi)' : 'DCOM';
          toast(r.applied ? `Đã cập nhật: ${src} ${fmtNum(r.dcomRate, 4)} + ${fmtNum(r.markupVnd, 4)} = ${fmtNum(r.rate, 4)} ₫` : `Tỷ giá không đổi (${fmtNum(r.rate, 4)} ₫, nguồn ${src}).`);
          route();
        }) }, '🔄 Cập nhật ngay từ DCOM'),
        c.enabled
          ? h('button', { class: 'btn', type: 'button', onclick: run(async () => { await api('/api/admin/rate-auto', { method: 'PUT', json: { enabled: false } }); toast('Đã tắt tự cập nhật.'); load(); }) }, '⏸ Tắt tự cập nhật')
          : h('button', { class: 'btn btn-bid', type: 'button', onclick: run(async () => {
              await api('/api/admin/rate-auto', { method: 'PUT', json: { enabled: true, markupVnd: Number(markupIn.value), minutes: Number(minutesIn.value) } });
              toast('Đã bật tự cập nhật.');
              load();
            }) }, '▶ Bật tự cập nhật')),
      h('p', { class: 'small muted', style: 'margin-top:8px' },
        c.enabled ? h('b', { class: 'ok-text' }, `✅ Đang tự cập nhật mỗi ${c.minutes} phút. `) : h('span', {}, '⏸ Tự cập nhật đang tắt. '),
        'Tỷ giá web = tỷ giá DCOM + số cộng thêm. Tự động sẽ không áp dụng nếu tỷ giá mới lệch quá 10% (báo admin để kiểm tra); bấm “Cập nhật ngay” thì luôn áp dụng. Nguồn: ',
        h('a', { href: c.sourceUrl, target: '_blank', rel: 'noopener' }, 'DCOM (sendmoney.co.jp) ↗'), '; DCOM lỗi thì tự lấy dự phòng từ ',
        h('a', { href: c.fallbackUrl, target: '_blank', rel: 'noopener' }, 'SmilesWallet ↗'), '.'));
  };
  load().catch((ex) => setChildren(body, h('div', { class: 'form-error' }, ex.message)));
  return panel;
}

// ---- Người dùng -----------------------------------------------------------------------
const userFilter = { q: '', role: '', status: '', page: 1 };

async function renderUsers() {
  await rateReady;
  const params = new URLSearchParams({ page: userFilter.page });
  for (const k of ['q', 'role', 'status']) if (userFilter[k]) params.set(k, userFilter[k]);
  const data = await api(`/api/admin/users?${params}`);
  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));

  const search = h('input', { class: 'input grow', type: 'search', placeholder: 'Tìm theo tên hoặc email…', value: userFilter.q });
  let debounce;
  search.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      userFilter.q = search.value.trim();
      userFilter.page = 1;
      renderUsers().then(() => {
        const s = main.querySelector('input[type=search]');
        s?.focus();
        s?.setSelectionRange(s.value.length, s.value.length);
      });
    }, 300);
  });
  const select = (key, options) => h('select', { class: 'input', onchange: (e) => {
    userFilter[key] = e.target.value;
    userFilter.page = 1;
    renderUsers();
  } }, options.map(([v, l]) => h('option', { value: v, selected: userFilter[key] === v }, l)));

  const roleLabel = (r) => (r === 'admin' ? h('span', { class: 'badge badge-store' }, 'Quản trị') : h('span', { class: 'badge' }, 'Thành viên'));
  const statusLabel = (s) => (s === 'locked' ? h('span', { class: 'badge badge-closed' }, 'Đã khóa')
    : s === 'unverified' ? h('span', { class: 'badge badge-store' }, 'Chưa xác minh email')
    : h('span', { class: 'badge badge-ship' }, 'Hoạt động'));

  const rows = data.users.map((u) => {
    const self = u.id === me.id;
    return h('tr', {},
      h('td', { class: 'wrap' }, h('div', {}, u.name, self ? h('span', { class: 'muted small' }, ' (bạn)') : null), h('div', { class: 'email' }, u.email), u.phone ? h('div', { class: 'small muted' }, '☎ ', u.phone) : null),
      h('td', { 'data-label': 'Hạng' }, tierBadge(u.tier),
        h('div', { class: 'email' }, u.tier ? `${u.tier.manual ? 'Chỉ định · ' : ''}chi ${fmtVnd(u.tier.spentVnd)} · phí ${feeOf(u.tier)}` : '')),
      h('td', { 'data-label': 'Vai trò' }, roleLabel(u.role)),
      h('td', { 'data-label': 'Trạng thái' }, statusLabel(u.status)),
      h('td', { 'data-label': 'Số dư' }, h('b', {}, fmtBal(u.balanceVnd))),
      h('td', { 'data-label': 'Ngày tạo' }, fmtDate(u.createdAt)),
      h('td', { 'data-label': 'Đăng nhập gần nhất' }, fmtDate(u.lastLoginAt)),
      h('td', { class: 'cell-actions' }, h('div', { class: 'actions' },
        h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => walletDialog(u) }, 'Ví'),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => editUser(u, data.tiers) }, 'Sửa'),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => resetPassword(u) }, 'Đặt mật khẩu'),
        u.status === 'unverified' ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => activateUser(u) }, 'Kích hoạt') : null,
        self || u.status === 'unverified' ? null : h('button', { class: 'btn btn-sm', type: 'button', onclick: () => toggleLock(u) }, u.status === 'locked' ? 'Mở khóa' : 'Khóa'),
        self ? null : h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: () => deleteUser(u) }, 'Xóa'))));
  });

  show('users', 
    h('h1', {}, 'Người dùng'),
    h('div', { class: 'toolbar' },
      search,
      select('role', [['', 'Mọi vai trò'], ['user', 'Thành viên'], ['admin', 'Quản trị viên']]),
      select('status', [['', 'Mọi trạng thái'], ['active', 'Hoạt động'], ['unverified', 'Chưa xác minh email'], ['locked', 'Đã khóa']]),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: createUserDialog }, '+ Thêm người dùng')),
    h('p', { class: 'muted small' }, `${fmtNum(data.total)} người dùng`),
    h('div', { class: 'table-wrap' }, rows.length
      ? h('table', { class: 'data users' },
          h('thead', {}, h('tr', {}, ['Người dùng', 'Hạng', 'Vai trò', 'Trạng thái', 'Số dư', 'Ngày tạo', 'Đăng nhập gần nhất', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, rows))
      : h('div', { class: 'empty' }, 'Không có người dùng phù hợp.')),
    totalPages > 1
      ? h('nav', { class: 'pager' },
          userFilter.page > 1 ? h('button', { class: 'btn', type: 'button', onclick: () => { userFilter.page--; renderUsers(); } }, '‹ Trước') : null,
          h('span', { class: 'muted' }, `Trang ${userFilter.page} / ${totalPages}`),
          userFilter.page < totalPages ? h('button', { class: 'btn', type: 'button', onclick: () => { userFilter.page++; renderUsers(); } }, 'Sau ›') : null)
      : null,
  );
}

function roleSelect(value, disabled) {
  return h('select', { name: 'role', disabled },
    h('option', { value: 'user', selected: value === 'user' }, 'Thành viên'),
    h('option', { value: 'admin', selected: value === 'admin' }, 'Quản trị viên'));
}

function createUserDialog() {
  openForm('Thêm người dùng', [
    field('Tên hiển thị', h('input', { name: 'name', required: true, maxlength: 60 })),
    field('Email', h('input', { name: 'email', type: 'email', required: true })),
    field('Số điện thoại', h('input', { name: 'phone', type: 'tel', maxlength: 20, placeholder: '0912345678' })),
    field('Mật khẩu (ít nhất 8 ký tự)', h('input', { name: 'password', type: 'text', required: true, minlength: 8, autocomplete: 'new-password' })),
    field('Vai trò', roleSelect('user')),
  ], 'Tạo', async (f) => {
    await api('/api/admin/users', { method: 'POST', json: { name: f.name.value, email: f.email.value, phone: f.phone.value, password: f.password.value, role: f.role.value } });
    toast('Đã tạo người dùng.');
    renderUsers();
  });
}

function editUser(u, tiers = []) {
  const self = u.id === me.id;
  const tierSel = h('select', { name: 'tier' },
    h('option', { value: '', selected: !u.tierOverride }, 'Tự động theo chi tiêu'),
    tiers.map((t) => h('option', { value: t.key, selected: u.tierOverride === t.key }, `${t.label} – phí ${feeOf(t)}`)));
  openForm(`Sửa: ${u.name}`, [
    field('Tên hiển thị', h('input', { name: 'name', required: true, maxlength: 60, value: u.name })),
    field('Email', h('input', { name: 'email', type: 'email', required: true, value: u.email })),
    field('Số điện thoại', h('input', { name: 'phone', type: 'tel', maxlength: 20, value: u.phone || '', placeholder: '0912345678' })),
    field(self ? 'Vai trò (không thể tự đổi)' : 'Vai trò', roleSelect(u.role, self)),
    field(`Hạng thành viên (đã chi ${fmtVnd(u.tier?.spentVnd ?? 0)})`, tierSel),
  ], 'Lưu', async (f) => {
    const body = { name: f.name.value, email: f.email.value, phone: f.phone.value, tierOverride: f.tier.value || null };
    if (!self) body.role = f.role.value;
    await api(`/api/admin/users/${u.id}`, { method: 'PATCH', json: body });
    if (self) me = { ...me, name: body.name, email: body.email };
    toast('Đã lưu.');
    renderHeader();
    renderUsers();
  });
}

function resetPassword(u) {
  openForm(`Đặt mật khẩu mới cho ${u.name}`, [
    h('p', { class: 'muted small' }, `${u.email} sẽ bị đăng xuất khỏi mọi thiết bị.`),
    field('Mật khẩu mới (ít nhất 8 ký tự)', h('input', { name: 'password', type: 'text', required: true, minlength: 8, autocomplete: 'new-password' })),
  ], 'Đặt mật khẩu', async (f) => {
    await api(`/api/admin/users/${u.id}/password`, { method: 'POST', json: { password: f.password.value } });
    toast('Đã đặt mật khẩu mới.');
  });
}

async function activateUser(u) {
  if (!confirm(`Kích hoạt tài khoản ${u.email} mà không cần xác minh email?`)) return;
  try {
    await api(`/api/admin/users/${u.id}`, { method: 'PATCH', json: { status: 'active' } });
    toast('Đã kích hoạt tài khoản.');
    renderUsers();
  } catch (ex) {
    toast(ex.message, true);
  }
}

async function toggleLock(u) {
  const locking = u.status !== 'locked';
  if (locking && !confirm(`Khóa tài khoản ${u.email}? Người này sẽ bị đăng xuất ngay và không đăng nhập được nữa.`)) return;
  try {
    await api(`/api/admin/users/${u.id}`, { method: 'PATCH', json: { status: locking ? 'locked' : 'active' } });
    toast(locking ? 'Đã khóa tài khoản.' : 'Đã mở khóa tài khoản.');
    renderUsers();
  } catch (ex) {
    toast(ex.message, true);
  }
}

async function deleteUser(u) {
  if (!confirm(`Xóa vĩnh viễn tài khoản ${u.email}? Thao tác này không thể hoàn tác.`)) return;
  try {
    await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
    toast('Đã xóa người dùng.');
    renderUsers();
  } catch (ex) {
    toast(ex.message, true);
  }
}

// ---- Hạng thành viên -------------------------------------------------------------------
const TIER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3h11l4.5 6-10 12L2 9z" fill="var(--t2)"/><path d="M2 9h20L12 21z" fill="var(--t1)"/><path d="M6.5 3 9 9h6l2.5-6M2 9h20M9 9l3 12 3-12" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width=".9" stroke-linejoin="round"/></svg>';
function tierBadge(t) {
  if (!t) return null;
  const ico = h('span', { class: `tier-ico tier-${t.key}` });
  ico.innerHTML = TIER_SVG; // SVG tĩnh
  return h('span', { class: `tier-badge tier-${t.key}` }, ico, h('span', {}, t.label));
}
const feeOf = (t) => [t.feePercent ? `${t.feePercent}%` : null, t.feeFixedVnd ? fmtVnd(t.feeFixedVnd) : null].filter(Boolean).join(' + ') || 'miễn phí';

function tierSettingsPanel(settings) {
  const tiers = settings.memberTiers || [];
  const inp = (name, value, attrs = {}) => h('input', { class: 'input', name, type: 'number', min: 0, step: 'any', required: true, value, ...attrs });
  const rows = tiers.map((t) => h('tr', { 'data-key': t.key },
    h('td', {}, tierBadge(t)),
    h('td', { 'data-label': 'Mốc chi tiêu từ (₫)' }, t.key === 'bronze'
      ? h('span', { class: 'muted small' }, '0 (mặc định)')
      : inp('minSpendVnd', t.minSpendVnd, { step: 1000000 })),
    h('td', { 'data-label': 'Phí %' }, inp('feePercent', t.feePercent, { max: 100, step: 0.1 })),
    h('td', { 'data-label': 'Phí cố định/đơn (₫)' }, inp('feeFixedVnd', t.feeFixedVnd, { step: 1000 }))));
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const memberTiers = [...form.querySelectorAll('tr[data-key]')].map((tr) => {
      const v = (n) => Number(tr.querySelector(`[name=${n}]`)?.value ?? 0);
      return { key: tr.dataset.key, minSpendVnd: v('minSpendVnd'), feePercent: v('feePercent'), feeFixedVnd: v('feeFixedVnd') };
    });
    try {
      await api('/api/admin/settings', { method: 'PUT', json: { memberTiers } });
      toast('Đã lưu hạng thành viên và phí đặt hộ.');
    } catch (ex) {
      toast(ex.message, true);
    }
  } },
  h('div', { class: 'table-wrap' }, h('table', { class: 'data tiers' },
    h('thead', {}, h('tr', {}, ['Hạng', 'Mốc chi tiêu từ (₫)', 'Phí đặt hộ (%)', 'Phí cố định/đơn (₫)'].map((x) => h('th', {}, x)))),
    h('tbody', {}, rows))),
  h('button', { class: 'btn btn-primary', type: 'submit', style: 'margin-top:10px' }, 'Lưu hạng & phí đặt hộ'));
  return h('section', { class: 'panel', id: 'tiers' }, h('h2', {}, 'Hạng thành viên & phí đặt hộ'),
    h('p', { class: 'muted small' }, 'Khách tự lên hạng khi tổng tiền hàng của các đơn đã hoàn tất đạt mốc. Phí % tính trên tiền hàng (giá thắng × tỷ giá), cộng phí cố định mỗi đơn. Có thể gán hạng tay cho từng khách ở mục Người dùng → Sửa. Phí mới chỉ áp dụng cho đơn tạo sau khi lưu.'),
    form);
}

// ---- Điều khoản sử dụng & hoàn tiền ------------------------------------------------------
async function termsSettingsPanel() {
  const t = await api('/api/admin/terms');
  const ta = h('textarea', { class: 'input', rows: 16, style: 'height:auto;padding:8px 10px;width:100%;resize:vertical;font-family:ui-monospace,monospace;font-size:12px' });
  ta.value = t.html;
  const preview = h('iframe', { class: 'mail-preview', sandbox: '', title: 'Xem trước điều khoản' });
  const paint = () => {
    preview.srcdoc = `<meta charset="utf-8"><style>body{font:14px/1.7 system-ui,sans-serif;padding:12px;color:#222}h2{font-size:16px}</style>${ta.value}`;
  };
  ta.addEventListener('input', paint);
  paint();
  const reaccept = h('input', { type: 'checkbox' });
  const save = async () => {
    try {
      const r = await api('/api/admin/terms', { method: 'PUT', json: { html: ta.value, requireReaccept: reaccept.checked } });
      toast(reaccept.checked ? `Đã lưu phiên bản ${r.version}. Khách phải đồng ý lại trước khi đặt giá.` : 'Đã lưu điều khoản.');
      renderSettings();
    } catch (ex) {
      toast(ex.message, true);
    }
  };
  return h('section', { class: 'panel', id: 'terms' }, h('h2', {}, 'Điều khoản sử dụng & Chính sách hoàn tiền'),
    h('p', { class: 'muted small' },
      `Phiên bản hiện tại: ${t.version}${t.updatedAt ? ` · cập nhật ${fmtDate(t.updatedAt)}` : ' · đang dùng mẫu mặc định'} · ${fmtNum(t.acceptedCount)} tài khoản đã đồng ý phiên bản này. `,
      'Khách phải tick đồng ý khi đăng ký. Nội dung HTML (h2, p, ul/li, b, a…); biến: {{deposit}}, {{minBalance}}, {{topupMin}}, {{bank}}, {{site}} tự lấy theo cài đặt. ',
      h('a', { href: '/terms', target: '_blank' }, 'Xem trang khách thấy ↗')),
    h('p', { class: 'notice small' }, 'Đây là bản mẫu soạn theo quy trình của website. Hãy đọc kỹ và chỉnh cho đúng chính sách thực tế của bạn (thời hạn thanh toán, thời gian rút tiền, khiếu nại…); nên nhờ người có chuyên môn pháp lý xem lại.'),
    h('div', { class: 'grid-2' }, h('div', {}, ta), preview),
    h('label', { class: 'check', style: 'margin:10px 0' }, reaccept, ' Thay đổi quan trọng: tăng phiên bản, bắt mọi khách đồng ý lại trước khi đặt giá'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: save }, 'Lưu điều khoản'),
      h('button', { class: 'btn', type: 'button', onclick: () => {
        if (!confirm('Thay nội dung đang soạn bằng bản mẫu mặc định? (Chưa lưu cho tới khi bấm Lưu.)')) return;
        ta.value = t.defaultHtml;
        paint();
      } }, 'Khôi phục bản mẫu')));
}

// ---- Hành trình: mã vận đơn Nhật, tới kho Nhật, về kho Việt Nam ---------------------------
const JOURNEY_LABEL = { won: 'Chờ khách thanh toán', paid: 'Chờ người bán gửi', to_jp: 'Đang tới kho Nhật', to_vn: 'Đang về Việt Nam', at_vn: 'Đã về kho VN', shipping_vn: 'Đang giao cho khách', ready: 'Sẵn sàng lấy tại kho', done: 'Đã hoàn thành' };
function adminJourneyBox(b) {
  const j = b.journey || {};
  const act = (label, path, opts = {}) => h('button', { class: `btn btn-sm${opts.primary ? ' btn-primary' : ''}`, type: 'button', disabled: !!opts.disabled, onclick: async () => {
    if (opts.confirm && !confirm(opts.confirm)) return;
    try {
      await api(`/api/admin/bids/${b.id}/${path}`, { method: opts.method || 'POST', json: opts.body ? opts.body() : {} });
      toast(opts.done || 'Đã cập nhật hành trình, khách sẽ nhận thông báo.');
      renderBids();
    } catch (ex) {
      toast(ex.message, true);
    }
  } }, label);
  return h('div', { class: 'order-note journey-admin' },
    h('div', {}, h('b', {}, '🧭 Hành trình: '), JOURNEY_LABEL[j.stage] || '—'),
    h('div', { class: 'row', style: 'gap:6px;margin-top:6px;flex-wrap:wrap' },
      j.jpArrivedAt
        ? h('span', { class: 'small' }, `✓ Tới kho Nhật ${fmtDate(j.jpArrivedAt)}`)
        : act('Đã tới kho Nhật', 'jp-arrived', { confirm: 'Đánh dấu hàng đã tới kho Nhật? Khách sẽ thấy "đang vận chuyển về kho Việt Nam".' }),
      j.vnArrivedAt
        ? h('span', { class: 'small' }, `✓ Về kho Việt Nam ${fmtDate(j.vnArrivedAt)}`)
        : act('🇻🇳 Đã về kho Việt Nam', 'vn-arrived', { primary: !!j.jpArrivedAt, confirm: 'Đánh dấu hàng đã về kho Việt Nam? Khách nhận tại kho sẽ được báo tới lấy.' })));
}

// ---- Phí vận chuyển Nhật–Việt (cân khi hàng về kho VN) ------------------------------------
function adminIntlBox(b) {
  const t = b.intl || {};
  if (t.paid) {
    return h('div', { class: 'order-note', style: 'border-left:3px solid var(--ok)' },
      '✅ Đã thu phí vận chuyển Nhật–Việt: ', h('b', {}, fmtVnd(t.feeVnd || 0)), t.weightKg ? ` (${t.weightKg} kg)` : '',
      t.surchargeVnd ? ` · gồm phụ phí ${fmtVnd(t.surchargeVnd)} (${t.surchargeNote || ''})` : '', ` · ${fmtDate(t.paidAt)}`);
  }
  const w = h('input', { class: 'input', type: 'number', min: 0, step: 0.01, placeholder: 'Cân (kg)', value: t.weightKg ?? '', style: 'width:100px' });
  const fee = h('input', { class: 'input', type: 'number', min: 0, step: 1000, placeholder: 'Cước (₫)', title: 'Cước vận chuyển', value: t.shipVnd ?? t.feeVnd ?? '', style: 'width:130px' });
  const note = h('input', { class: 'input', placeholder: 'Ghi chú (không bắt buộc)', value: t.note || '', maxlength: 255, style: 'width:100%' });
  const sc = h('input', { class: 'input', type: 'number', min: 0, step: 1000, placeholder: 'Phụ phí (₫)', title: 'Phụ phí thu thêm', value: t.surchargeVnd || '', style: 'width:130px' });
  const scNote = h('input', { class: 'input', placeholder: 'Lý do thu phụ phí (vd: hàng cồng kềnh, đóng gói lại)', value: t.surchargeNote || '', maxlength: 255, style: 'width:100%' });
  const total = h('span', { class: 'small' });
  const paintTotal = () => {
    const f = Number(fee.value) || 0;
    const s = Number(sc.value) || 0;
    total.textContent = fee.value === '' ? '' : `Tổng khách trả: ${fmtVnd(f + s)}${s ? ` (cước ${fmtVnd(f)} + phụ phí ${fmtVnd(s)})` : ''}`;
    scNote.required = s > 0;
  };
  [fee, sc].forEach((x) => x.addEventListener('input', paintTotal));
  const lb = (text, input, grow) => h('label', { class: 'mini-field', style: grow ? 'flex:1;min-width:200px' : '' }, h('span', {}, text), input);
  paintTotal();
  return h('div', { class: 'order-note intl-admin' },
    h('div', {}, h('b', {}, '✈️ Phí vận chuyển Nhật–Việt: '),
      t.feeVnd !== null && t.feeVnd !== undefined ? [h('b', { style: 'color:var(--price)' }, fmtVnd(t.feeVnd)), ' – đã báo khách, chờ thanh toán'] : 'chưa nhập',
      t.prepayRequired ? h('span', { class: 'small muted' }, ' · khách trả xong mới thấy mã đơn & địa chỉ kho') : null),
    h('div', { class: 'row', style: 'gap:6px;margin-top:6px;flex-wrap:wrap;align-items:flex-end' }, lb('Cân (kg)', w), lb('Cước vận chuyển (₫)', fee), lb('Ghi chú', note, true)),
    h('div', { class: 'row', style: 'gap:6px;margin-top:6px;flex-wrap:wrap;align-items:flex-end' }, lb('Phụ phí thu thêm (₫)', sc), lb('Lý do thu phụ phí', scNote, true)),
    h('div', { class: 'row', style: 'gap:6px;margin-top:6px;flex-wrap:wrap;align-items:center' }, total,
      h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async () => {
        try {
          const r = await api(`/api/admin/bids/${b.id}/intl-fee`, { method: 'PUT', json: { weightKg: w.value, feeVnd: fee.value === '' ? '' : Number(fee.value), note: note.value, surchargeVnd: sc.value === '' ? 0 : Number(sc.value), surchargeNote: scNote.value } });
          toast(`Đã báo khách phí vận chuyển ${fmtVnd(r.feeVnd)}.`);
          renderBids();
        } catch (ex) {
          toast(ex.message, true);
        }
      } }, t.feeVnd !== null && t.feeVnd !== undefined ? 'Cập nhật phí' : 'Gửi phí cho khách'),
      t.feeVnd !== null && t.feeVnd !== undefined ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
        if (!confirm('Khách đã trả phí vận chuyển trực tiếp (tiền mặt / chuyển khoản)? Mã đơn và địa chỉ kho sẽ được mở cho khách.')) return;
        try {
          await api(`/api/admin/bids/${b.id}/intl-paid`, { method: 'POST', json: {} });
          toast('Đã ghi nhận thu phí.');
          renderBids();
        } catch (ex) {
          toast(ex.message, true);
        }
      } }, 'Đã thu phí trực tiếp') : null));
}

// Quy trình đấu giá: nội dung trang /process + popup nhắc khách đã đăng nhập mỗi N giờ.
async function processSettingsPanel() {
  const d = await api('/api/admin/process');
  const enabled = h('input', { type: 'checkbox', checked: d.popupEnabled });
  const hours = h('input', { class: 'input', type: 'number', min: 1, max: 720, step: 1, value: d.hours, style: 'width:90px' });
  const reset = h('input', { type: 'checkbox' });
  const ta = h('textarea', { class: 'input', rows: 16, style: 'height:auto;padding:8px 10px;width:100%;resize:vertical;font-family:ui-monospace,monospace;font-size:12px' });
  ta.value = d.html;
  const preview = h('iframe', { class: 'mail-preview', sandbox: '', title: 'Xem trước quy trình' });
  const paint = () => {
    preview.srcdoc = `<meta charset="utf-8"><style>body{font:14px/1.6 system-ui,sans-serif;padding:12px;color:#222}h3{color:#b7282e;margin:14px 0 4px}ul{padding-left:20px}</style>${ta.value}`;
  };
  ta.addEventListener('input', paint);
  paint();
  const save = async () => {
    try {
      await api('/api/admin/process', { method: 'PUT', json: { html: ta.value, popupEnabled: enabled.checked, hours: Number(hours.value), resetSeen: reset.checked } });
      reset.checked = false;
      toast('Đã lưu quy trình đấu giá.');
    } catch (ex) {
      toast(ex.message, true);
    }
  };
  return h('section', { class: 'panel', id: 'process-settings' }, h('h2', {}, 'Quy trình đấu giá (trang & popup)'),
    h('label', { class: 'switch' }, enabled, h('div', {}, h('div', {}, h('strong', {}, 'Hiện popup quy trình cho khách đã đăng nhập')),
      h('div', { class: 'desc' }, 'Khách thấy popup khi đăng nhập / vào website, rồi nhắc lại sau số giờ bên dưới (tính riêng từng khách, trên mọi thiết bị).'))),
    h('div', { class: 'row', style: 'gap:8px;align-items:center;margin:8px 0' }, h('span', {}, 'Nhắc lại sau'), hours, h('span', {}, 'giờ'),
      h('span', { class: 'small muted' }, '(mặc định 12 giờ)')),
    h('p', { class: 'muted small' }, 'Nội dung HTML (tiêu đề, danh sách…) dùng chung cho popup và trang ', h('a', { href: '/process', target: '_blank' }, 'Quy trình đấu giá ↗'), '. Mã tự điền theo cài đặt: ', h('code', {}, '{{deposit}}'), ' (tiền cọc), ', h('code', {}, '{{minBalance}}'), ' (số dư tối thiểu), ', h('code', {}, '{{topupMin}}'), ' (nạp tối thiểu).'),
    h('div', { class: 'grid2' }, ta, preview),
    h('label', { class: 'check', style: 'margin-top:8px' }, reset, h('span', {}, 'Hiện lại popup cho tất cả khách ở lần vào tới (dùng khi vừa đổi nội dung quan trọng)')),
    h('div', { class: 'row', style: 'gap:8px;margin-top:8px' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: save }, 'Lưu'),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (confirm('Khôi phục nội dung quy trình mẫu?')) { ta.value = d.defaultHtml; paint(); } } }, 'Khôi phục nội dung mẫu')));
}

async function shippingRatesPanel() {
  const d = await api('/api/admin/shipping-rates');
  const prepay = h('input', { type: 'checkbox', checked: d.prepayRequired });
  const ta = h('textarea', { class: 'input', rows: 14, style: 'height:auto;padding:8px 10px;width:100%;resize:vertical;font-family:ui-monospace,monospace;font-size:12px' });
  ta.value = d.html;
  const preview = h('iframe', { class: 'mail-preview', sandbox: '', title: 'Xem trước bảng giá' });
  const paint = () => {
    preview.srcdoc = `<meta charset="utf-8"><style>body{font:14px/1.6 system-ui,sans-serif;padding:12px;color:#222}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:6px 8px;text-align:left}th{background:#fff3b0}</style>${ta.value}`;
  };
  ta.addEventListener('input', paint);
  paint();
  const save = async () => {
    try {
      await api('/api/admin/shipping-rates', { method: 'PUT', json: { html: ta.value, prepayRequired: prepay.checked } });
      toast('Đã lưu bảng giá vận chuyển.');
    } catch (ex) {
      toast(ex.message, true);
    }
  };
  return h('section', { class: 'panel', id: 'shipping-rates' }, h('h2', {}, 'Vận chuyển Nhật–Việt'),
    h('label', { class: 'switch' }, prepay, h('div', {}, h('div', {}, h('strong', {}, 'Khách phải thanh toán phí vận chuyển trước khi nhận hàng')),
      h('div', { class: 'desc' }, 'Bật: mã đơn hàng, phiếu nhận hàng và địa chỉ kho chỉ hiện cho khách sau khi trả phí vận chuyển Nhật–Việt.'))),
    h('h3', {}, 'Bảng giá hiển thị cho khách (trang "Bảng giá ship Nhật–Việt")'),
    h('p', { class: 'muted small' }, 'Nội dung HTML (bảng, tiêu đề, danh sách…). ', h('a', { href: '/shipping', target: '_blank' }, 'Xem trang khách thấy ↗')),
    h('div', { class: 'grid-2' }, h('div', {}, ta), preview),
    h('div', { class: 'actions', style: 'margin-top:10px' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: save }, 'Lưu'),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (confirm('Thay nội dung bằng bảng giá mẫu?')) { ta.value = d.defaultHtml; paint(); } } }, 'Khôi phục bảng giá mẫu')));
}

// ---- Giao hàng ----------------------------------------------------------------------------
const DELIVERY_STEPS = {
  ship: [['requested', 'Khách đã chọn'], ['processing', 'Đang chuẩn bị'], ['shipped', 'Đã gửi hàng'], ['delivered', 'Đã giao']],
  pickup: [['requested', 'Khách đã chọn'], ['processing', 'Đang chuẩn bị'], ['ready', 'Sẵn sàng lấy tại kho'], ['delivered', 'Khách đã nhận']],
};
function adminDeliveryBox(b) {
  const d = b.delivery;
  if (!d) return h('div', { class: 'order-note', style: 'border-left:3px solid var(--warn, #e0a100)' }, '🚚 Khách chưa chọn cách nhận hàng.');
  const sel = h('select', { class: 'input' }, DELIVERY_STEPS[d.method].map(([v, l]) => h('option', { value: v, selected: d.status === v }, l)));
  const tracking = d.method === 'ship' ? h('input', { class: 'input', placeholder: 'Mã vận đơn (khi đã gửi)', value: d.tracking || '', maxlength: 120 }) : null;
  return h('div', { class: 'order-note delivery-admin' },
    h('div', {}, h('b', {}, d.method === 'ship' ? '🚚 Giao tận nơi: ' : '🏬 Nhận tại kho: '), d.address),
    h('div', { class: 'small' }, [d.name, d.phone].filter(Boolean).join(' · '), d.note ? ` · Ghi chú: ${d.note}` : ''),
    h('div', { class: 'row', style: 'gap:6px;margin-top:6px;flex-wrap:wrap' }, sel, tracking,
      h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async () => {
        try {
          await api(`/api/admin/bids/${b.id}/delivery`, { method: 'PATCH', json: { status: sel.value, ...(tracking ? { tracking: tracking.value } : {}) } });
          toast('Đã cập nhật giao hàng, khách sẽ nhận thông báo.');
          renderBids();
        } catch (ex) {
          toast(ex.message, true);
        }
      } }, 'Cập nhật')));
}

async function renderWarehouses() {
  const { warehouses } = await api('/api/admin/warehouses');
  const form = (w = {}) => openForm(w.id ? `Sửa kho: ${w.name}` : 'Thêm kho hàng', [
    field('Tên kho', h('input', { name: 'name', required: true, maxlength: 100, value: w.name || '', placeholder: 'Ví dụ: Kho Hà Nội' })),
    field('Địa chỉ', h('textarea', { name: 'address', required: true, rows: 2, maxlength: 500 }, w.address || '')),
    field('Số điện thoại', h('input', { name: 'phone', maxlength: 30, value: w.phone || '' })),
    field('Giờ mở cửa', h('input', { name: 'hours', maxlength: 200, value: w.hours || '', placeholder: 'Ví dụ: 9:00–18:00, Thứ 2 – Thứ 7' })),
    field('Link Google Maps (không bắt buộc)', h('input', { name: 'mapUrl', type: 'url', maxlength: 500, value: w.mapUrl || '' })),
    field('Ghi chú cho khách', h('input', { name: 'note', maxlength: 500, value: w.note || '', placeholder: 'Ví dụ: mang theo CCCD khi nhận hàng' })),
    field('Thứ tự hiển thị', h('input', { name: 'sort', type: 'number', step: 1, value: w.sort ?? 0 })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'active', checked: w.active !== false }), ' Đang hoạt động (khách chọn được)'),
  ], w.id ? 'Lưu' : 'Thêm', async (f) => {
    const body = { name: f.name.value, address: f.address.value, phone: f.phone.value, hours: f.hours.value, mapUrl: f.mapUrl.value, note: f.note.value, sort: Number(f.sort.value) || 0, active: f.active.checked };
    await api(w.id ? `/api/admin/warehouses/${w.id}` : '/api/admin/warehouses', { method: w.id ? 'PUT' : 'POST', json: body });
    toast('Đã lưu kho hàng.');
    renderWarehouses();
  });
  show('warehouses',
    h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' },
      h('h1', { style: 'margin:0' }, 'Kho hàng'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => form() }, '+ Thêm kho')),
    h('p', { class: 'muted small' }, 'Khách đã thanh toán chọn "Nhận tại kho" sẽ thấy các kho đang hoạt động ở đây (tên, địa chỉ, giờ mở cửa, điện thoại, bản đồ). Đơn cần giao: mục Đơn đặt giá → ô "Giao hàng / khách lấy".'),
    warehouses.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
          h('thead', {}, h('tr', {}, ['Kho', 'Địa chỉ', 'Liên hệ', 'Trạng thái', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, warehouses.map((w) => h('tr', {},
            h('td', { class: 'wrap', 'data-label': 'Kho' }, h('b', {}, w.name), w.note ? h('div', { class: 'email' }, w.note) : null),
            h('td', { class: 'wrap', 'data-label': 'Địa chỉ' }, w.address, w.mapUrl ? [' ', h('a', { href: w.mapUrl, target: '_blank' }, 'Bản đồ ↗')] : null),
            h('td', { class: 'wrap', 'data-label': 'Liên hệ' }, w.phone || '—', w.hours ? h('div', { class: 'email' }, w.hours) : null),
            h('td', { 'data-label': 'Trạng thái' }, w.active ? h('span', { class: 'badge badge-ship' }, 'Hoạt động') : h('span', { class: 'badge badge-closed' }, 'Tạm tắt')),
            h('td', { class: 'cell-actions' }, h('div', { class: 'actions' },
              h('button', { class: 'btn btn-sm', type: 'button', onclick: () => form(w) }, 'Sửa'),
              h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: async () => {
                if (!confirm(`Xóa kho "${w.name}"?`)) return;
                try {
                  await api(`/api/admin/warehouses/${w.id}`, { method: 'DELETE' });
                  toast('Đã xóa kho.');
                  renderWarehouses();
                } catch (ex) {
                  toast(ex.message, true);
                }
              } }, 'Xóa'))))))))
      : h('div', { class: 'empty' }, 'Chưa có kho nào. Bấm "+ Thêm kho" để thêm địa chỉ kho cho khách tới lấy hàng.'));
}

// ---- Liên hệ (nút Zalo) ------------------------------------------------------------------------
function contactSettingsPanel(settings) {
  const input = h('input', { class: 'input', name: 'zalo', inputmode: 'tel', maxlength: 20, value: settings.zaloPhone || '', placeholder: 'Ví dụ 0796969444' });
  return h('section', { class: 'panel', id: 'contact' }, h('h2', {}, 'Liên hệ Zalo'),
    h('p', { class: 'muted small' }, 'Số Zalo hiện ở nút "Zalo" nổi góc phải mọi trang và trong trang Tài khoản của khách. Để trống để ẩn nút.'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, input,
      h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        try {
          await api('/api/admin/settings', { method: 'PUT', json: { zaloPhone: input.value } });
          toast('Đã lưu số Zalo.');
        } catch (ex) {
          toast(ex.message, true);
        }
      } }, 'Lưu'),
      input.value ? h('a', { class: 'btn', href: `https://zalo.me/${input.value}`, target: '_blank' }, 'Thử mở Zalo ↗') : null));
}

// ---- Cài đặt -----------------------------------------------------------------------
async function renderSettings() {
  const { settings } = await api('/api/admin/settings');
  const sw = (key, title, desc) => {
    const input = h('input', { type: 'checkbox', checked: settings[key], onchange: async (e) => {
      const value = e.target.checked;
      try {
        await api('/api/admin/settings', { method: 'PUT', json: { [key]: value } });
        toast('Đã lưu cài đặt.');
      } catch (ex) {
        e.target.checked = !value;
        toast(ex.message, true);
      }
    } });
    return h('label', { class: 'switch' }, input, h('div', {}, h('div', {}, h('strong', {}, title)), h('div', { class: 'desc' }, desc)));
  };
  show('settings', 
    h('h1', {}, 'Cài đặt'),
    h('section', { class: 'panel' },
      sw('allowRegistration', 'Cho phép đăng ký tài khoản mới', 'Tắt để chỉ quản trị viên mới tạo được tài khoản (ở mục Người dùng).'),
      sw('requireLoginItem', 'Phải đăng ký mới xem chi tiết sản phẩm', 'Khách chưa đăng nhập vẫn xem được trang chủ, danh mục, tìm kiếm; bấm vào sản phẩm sẽ chuyển tới trang đăng ký (đăng ký xong quay lại đúng sản phẩm).'),
      sw('requireLogin', 'Yêu cầu đăng nhập để xem', 'Bật để khách phải đăng nhập mới tìm kiếm và xem sản phẩm được.'),
      sw('bidsEnabled', 'Nhận đặt giá hộ', 'Tắt để tạm ngừng nhận đơn đặt giá mới (đơn cũ vẫn xử lý bình thường).'),
      sw('fleamaEnabled', 'Hiện Yahoo!フリマ (nhánh 2)', 'Bật để hiện nút chuyển sang Yahoo!フリマ, tìm kiếm và nhận đơn フリマ. Tắt: ẩn hoàn toàn (đơn フリマ cũ vẫn xử lý bình thường).')),
    contactSettingsPanel(settings),
    await processSettingsPanel(),
    await shippingRatesPanel(),
    tierSettingsPanel(settings),
    await termsSettingsPanel(),
    bankSettingsPanel(settings),
    bidSettingsPanel(settings),
    await retentionPanel(),
    telegramPanel(),
  );
}

// Bot Telegram gửi tin mới nhất cho admin (đơn mới, thanh toán, nạp tiền, hủy đơn, khách mới, sao lưu lỗi…).
function telegramPanel() {
  const body = h('div', {}, h('div', { class: 'skeleton loading-line' }));
  const panel = h('section', { class: 'panel', id: 'telegram' }, h('h2', {}, '✈️ Bot Telegram cho quản trị viên'), body);
  const run = (fn) => async (e) => {
    const btn = e?.currentTarget;
    if (btn) btn.disabled = true;
    try {
      await fn();
    } catch (ex) {
      toast(ex.message, true);
    }
    if (btn) btn.disabled = false;
  };
  const load = async () => {
    const st = await api('/api/admin/telegram');
    const tokenIn = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: st.tokenSet ? '•••••••• (đã lưu – nhập token mới để thay)' : '123456789:AAH…' });
    const chatsIn = h('input', { class: 'input', type: 'text', value: st.chatIds.join(', '), placeholder: 'Ví dụ 123456789, -1001234567890' });
    const found = h('div', { class: 'tg-found' });
    const save = (extra = {}) => api('/api/admin/telegram', { method: 'PUT', json: extra });
    setChildren(body,
      h('ol', { class: 'small tg-steps' },
        h('li', {}, 'Mở Telegram, nhắn ', h('a', { href: 'https://t.me/BotFather', target: '_blank', rel: 'noopener' }, '@BotFather'), ' → gửi ', h('code', {}, '/newbot'), ' → đặt tên → nhận ', h('b', {}, 'token'), ' và dán vào ô dưới.'),
        h('li', {}, 'Mở bot vừa tạo và bấm ', h('b', {}, 'Start'), ' (hoặc thêm bot vào nhóm quản trị rồi nhắn một tin trong nhóm).'),
        h('li', {}, 'Bấm ', h('b', {}, '“Tìm Chat ID”'), ' → chọn chat → ', h('b', {}, 'Bật'), ' → ', h('b', {}, '“Gửi tin thử”'), '.')),
      h('div', { class: 'tg-status small' },
        st.tokenSet ? ['🤖 Bot: ', h('b', {}, st.bot?.username ? `@${st.bot.username}` : 'đã lưu token')] : '🤖 Chưa có token bot.',
        ' · ', st.enabled ? h('b', { class: 'ok-text' }, '✅ Đang bật') : h('span', { class: 'muted' }, '🔕 Đang tắt'),
        st.secretKey ? null : h('div', { class: 'form-error' }, 'Máy chủ chưa có SECRET_KEY nên không lưu token được.')),
      h('label', { class: 'field' }, h('span', {}, 'Token bot'), tokenIn),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: run(async () => {
          if (!tokenIn.value.trim()) throw new Error('Nhập token bot.');
          await save({ token: tokenIn.value.trim() });
          toast('Đã lưu token bot.');
          load();
        }) }, 'Lưu token'),
        st.tokenSet ? h('button', { class: 'btn btn-sm', type: 'button', onclick: run(async () => {
          if (!confirm('Xóa token bot và tắt gửi Telegram?')) return;
          await save({ clearToken: true });
          load();
        }) }, 'Xóa token') : null),
      h('label', { class: 'field', style: 'margin-top:12px' }, h('span', {}, 'Chat ID nhận tin (nhiều chat cách nhau bằng dấu phẩy)'), chatsIn),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn btn-sm', type: 'button', disabled: !st.tokenSet, onclick: run(async () => {
          const r = await api('/api/admin/telegram/detect', { method: 'POST', json: {} });
          if (!r.chats.length) {
            setChildren(found, h('p', { class: 'small warn-text' }, 'Chưa thấy tin nhắn nào. Hãy mở bot trên Telegram, bấm Start (hoặc nhắn một tin trong nhóm có bot) rồi bấm lại.'));
            return;
          }
          setChildren(found, h('p', { class: 'small' }, 'Bấm để thêm:'), h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
            r.chats.map((c) => h('button', { class: 'btn btn-sm', type: 'button', onclick: () => {
              const list = chatsIn.value.split(/[\s,;]+/).filter(Boolean);
              if (!list.includes(c.id)) list.push(c.id);
              chatsIn.value = list.join(', ');
            } }, `${c.type === 'private' ? '👤' : '👥'} ${c.name} (${c.id})`))));
        }) }, '🔍 Tìm Chat ID'),
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: run(async () => {
          await save({ chatIds: chatsIn.value });
          toast('Đã lưu Chat ID.');
          load();
        }) }, 'Lưu Chat ID')),
      found,
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:12px' },
        st.enabled
          ? h('button', { class: 'btn btn-sm', type: 'button', onclick: run(async () => { await save({ enabled: false }); toast('Đã tắt gửi Telegram.'); load(); }) }, 'Tắt')
          : h('button', { class: 'btn btn-bid btn-sm', type: 'button', disabled: !st.tokenSet || !st.chatIds.length, onclick: run(async () => { await save({ enabled: true }); toast('Đã bật gửi tin Telegram.'); load(); }) }, '✈️ Bật gửi Telegram'),
        h('button', { class: 'btn btn-sm', type: 'button', disabled: !st.tokenSet || !st.chatIds.length, onclick: run(async () => {
          const r = await api('/api/admin/telegram/test', { method: 'POST', json: {} });
          toast(`Đã gửi tin thử tới ${r.sent} chat.`);
        }) }, 'Gửi tin thử')),
      h('p', { class: 'muted small', style: 'margin-top:10px' },
        'Bot gửi: 🆕 đơn đặt giá mới · 💳 khách thanh toán đơn · ✈️ thu phí vận chuyển · 💰 yêu cầu nạp tiền · ❌ khách hủy đơn · 👤 khách mới đăng ký · ⚠️ sao lưu lỗi. ',
        'Token được mã hóa trên máy chủ, không hiện lại. Link trong tin dùng “Địa chỉ website” ở mục Email.'));
  };
  load().catch((ex) => setChildren(body, h('div', { class: 'form-error' }, ex.message)));
  return panel;
}

// Thời hạn lưu dữ liệu đơn đã kết thúc (sau đó tự xóa).
async function retentionPanel() {
  const body = h('div', {}, h('div', { class: 'skeleton loading-line' }));
  const panel = h('section', { class: 'panel', id: 'retention' }, h('h2', {}, '🗑️ Thời hạn lưu dữ liệu đơn'), body);
  const load = async () => {
    const r = await api('/api/admin/retention');
    const input = h('input', { class: 'input', type: 'number', name: 'days', min: 0, max: 3650, step: 1, value: r.days, style: 'max-width:140px' });
    const err = h('div', { class: 'form-error', hidden: true });
    setChildren(body,
      h('p', { class: 'muted small' },
        'Đơn đã kết thúc được giữ số ngày dưới đây rồi tự xóa hẳn (đơn, hành trình, thông báo, ảnh chụp tự đặt giá). ',
        'Gồm: đơn không thắng / bị từ chối / khách hủy / mất cọc (tính từ lúc phiên kết thúc) và đơn đã hoàn thành – khách đã nhận hàng (tính từ lúc hoàn thành). ',
        h('b', {}, 'Đơn đang xử lý, chưa thanh toán, đang vận chuyển hoặc còn giữ cọc không bao giờ bị xóa. '),
        'Lịch sử ví (nạp, cọc, thanh toán) vẫn được giữ để đối soát; số tiền của đơn đã xóa được lưu ẩn danh nên biểu đồ doanh thu không bị hụt. Nhập 0 để giữ mãi.'),
      h('form', { class: 'row-form', onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        try {
          await api('/api/admin/settings', { method: 'PUT', json: { orderRetentionDays: Number(input.value) } });
          toast('Đã lưu thời hạn lưu dữ liệu đơn.');
          load();
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
        }
      } },
      h('label', { class: 'field' }, h('span', {}, 'Giữ đơn đã kết thúc (ngày)'), input),
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'Lưu')),
      err,
      h('p', { class: 'small' },
        r.days ? ['Đến hạn xóa: ', h('b', {}, `${r.due} đơn`), ' · tự dọn mỗi 6 giờ. '] : h('span', { class: 'muted' }, 'Đang giữ mãi, không tự xóa. '),
        `Đã xóa từ trước tới nay: ${r.purgedTotal} đơn${r.lastPurgedAt ? ` (lần gần nhất ${fmtDate(r.lastPurgedAt)})` : ''}.`),
      r.days && r.due
        ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
            if (!confirm(`Xóa ngay ${r.due} đơn đã kết thúc quá ${r.days} ngày? Không thể khôi phục.`)) return;
            try {
              const x = await api('/api/admin/retention/run', { method: 'POST', json: {} });
              toast(`Đã xóa ${x.deleted} đơn.`);
              load();
            } catch (ex) {
              toast(ex.message, true);
            }
          } }, `Xóa ngay ${r.due} đơn đến hạn`)
        : null);
  };
  load().catch((ex) => setChildren(body, h('div', { class: 'form-error' }, ex.message)));
  return panel;
}

// ---- Ví người dùng ---------------------------------------------------------------------
const TX_TYPE = { topup: 'Nạp tiền', adjust: 'Điều chỉnh', deposit_hold: 'Giữ cọc', deposit_refund: 'Hoàn cọc', payment: 'Thanh toán', refund: 'Hoàn tiền' };

/** Hủy đơn / hoàn tiền cho đơn khách đã thanh toán (tiền hoàn về ví khách). */
async function openRefund(b) {
  let info;
  try {
    info = await api(`/api/admin/bids/${b.id}/refund`);
  } catch (ex) {
    toast(ex.message, true);
    return;
  }
  const amount = h('input', { name: 'amount', type: 'text', inputmode: 'numeric', required: true, value: info.refundableVnd.toLocaleString('vi-VN') });
  amount.addEventListener('input', () => {
    const d = amount.value.replace(/\D/g, '');
    amount.value = d ? Number(d).toLocaleString('vi-VN') : '';
  });
  const full = info.refundableVnd.toLocaleString('vi-VN');
  const modeOpt = (value, title, desc, checked) => h('label', { class: 'refund-mode' },
    h('input', { type: 'radio', name: 'mode', value, checked, onchange: () => {
      // Hủy đơn: mặc định hoàn toàn bộ; hoàn một phần: để trống cho admin nhập số tiền.
      amount.value = value === 'cancel' ? full : '';
      if (value === 'partial') amount.focus();
    } }),
    h('span', {}, h('b', {}, title), h('small', { class: 'muted' }, desc)));
  openForm(`Hủy / hoàn tiền – đơn ${b.code || `#${b.id}`}`, [
    h('p', { class: 'muted small' }, `Khách ${b.user?.name || b.user?.email || ''} đã trả qua ví cho đơn này: `, h('b', {}, fmtVnd(info.refundableVnd)),
      info.refundedVnd ? ` (đã hoàn trước đó ${fmtVnd(info.refundedVnd)})` : '', '. Tiền hoàn được cộng vào ví (số dư) của khách; khách nhận thông báo kèm lý do.'),
    info.transactions.length ? h('ul', { class: 'small muted refund-tx' }, info.transactions.map((t) => h('li', {}, `${TX_TYPE[t.type] || t.type}: ${t.amountVnd > 0 ? '+' : ''}${fmtVnd(t.amountVnd)}`))) : null,
    h('div', { class: 'refund-modes' },
      modeOpt('cancel', 'Hủy đơn và hoàn tiền', 'Đơn chuyển sang "Đã hủy" (vd: người bán hủy giao dịch, hàng không gửi được). Mặc định hoàn toàn bộ.', true),
      modeOpt('partial', 'Chỉ hoàn một phần – đơn vẫn tiếp tục', 'Đơn giữ nguyên, vẫn giao hàng bình thường (vd: giảm giá vì hàng móp, trả lại tiền thu thừa).', false)),
    field(`Số tiền hoàn về ví (₫) – tối đa ${fmtVnd(info.refundableVnd)}`, amount),
    field('Lý do (khách sẽ thấy)', h('textarea', { name: 'reason', rows: 2, required: true, maxlength: 300, placeholder: 'vd: người bán hủy giao dịch, hàng hỏng…' })),
  ], 'Xác nhận hoàn tiền', async (f) => {
    const amountVnd = Number(f.amount.value.replace(/\D/g, '') || 0);
    if (!confirm(`${(f.mode.value === 'cancel') ? 'HỦY đơn và hoàn' : 'Hoàn'} ${fmtVnd(amountVnd)} về ví khách?\nThao tác này không hoàn tác được.`)) throw new Error('Đã bỏ qua.');
    await api(`/api/admin/bids/${b.id}/refund`, { method: 'POST', json: { amountVnd, cancel: (f.mode.value === 'cancel'), reason: f.reason.value } });
    toast((f.mode.value === 'cancel') ? 'Đã hủy đơn và hoàn tiền về ví khách.' : 'Đã hoàn tiền về ví khách.');
    renderBids();
  });
}

async function walletDialog(u) {
  let w;
  try {
    w = await api(`/api/admin/users/${u.id}/wallet`);
  } catch (ex) {
    toast(ex.message, true);
    return;
  }
  const history = w.transactions.length
    ? h('div', { class: 'tx-wrap', style: 'max-height:220px;overflow:auto;margin-bottom:12px' }, h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, ['Thời gian', 'Loại', 'Số tiền', 'Số dư', 'Ghi chú'].map((t) => h('th', {}, t)))),
        h('tbody', {}, w.transactions.map((t) => h('tr', {},
          h('td', {}, fmtDate(t.createdAt)), h('td', {}, TX_TYPE[t.type] || t.type),
          h('td', { style: `color:${t.amountVnd < 0 ? 'var(--price)' : 'var(--ok)'};font-weight:600` }, `${t.amountVnd > 0 ? '+' : ''}${fmtVnd(t.amountVnd)}`),
          h('td', {}, fmtVnd(t.balanceAfter)), h('td', { class: 'wrap' }, t.note || '', t.createdBy ? h('div', { class: 'email' }, t.createdBy) : null))))))
    : h('p', { class: 'muted small' }, 'Chưa có giao dịch.');
  openForm(`Ví: ${u.name}`, [
    h('p', {}, u.email, h('br'), 'Số dư hiện tại: ', h('strong', { style: 'font-size:18px' }, fmtBal(w.balanceVnd))),
    history,
    field('Loại', h('select', { name: 'kind' }, h('option', { value: '1' }, 'Nạp tiền (+)'), h('option', { value: '-1' }, 'Trừ tiền (−)'))),
    field('Số tiền (₫)', h('input', { name: 'amount', type: 'number', min: 1, step: 1, required: true, inputmode: 'numeric', placeholder: 'Ví dụ 200000' })),
    field('Ghi chú', h('input', { name: 'note', maxlength: 255, placeholder: 'Ví dụ: CK Vietcombank ngày 01/12' })),
  ], 'Xác nhận', async (f) => {
    const amount = Number(f.amount.value) * Number(f.kind.value);
    if (!confirm(`${amount > 0 ? 'Nạp' : 'Trừ'} ${fmtVnd(Math.abs(amount))} cho ${u.email}?`)) throw new Error('Đã hủy.');
    const r = await api(`/api/admin/users/${u.id}/wallet`, { method: 'POST', json: { amountVnd: amount, note: f.note.value } });
    toast(`Số dư mới của ${u.email}: ${fmtBal(r.balanceVnd)}`);
    if (currentTab() === 'users') renderUsers();
  });
}

// ---- Cài đặt đặt giá hộ ----------------------------------------------------------------
function bidSettingsPanel(settings) {
  const num = (name, value, label, attrs = {}) => field(label, h('input', { name, type: 'number', min: 0, step: 'any', required: true, value, ...attrs }));
  const instr = h('textarea', { name: 'topup', rows: 5, maxlength: 2000, class: 'input', style: 'height:auto;padding:8px 10px;width:100%;resize:vertical',
    placeholder: 'Ví dụ:\nNgân hàng: Vietcombank\nSố tài khoản: 0123456789\nChủ tài khoản: NGUYEN VAN A\nNội dung: email đăng ký' });
  instr.value = settings.topupInstructions || '';
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', { method: 'PUT', json: {
        bidDepositVnd: Number(form.deposit.value),
        paymentFeeJpy: Number(form.payFee.value),
        bidMinBalanceVnd: Number(form.minBalance.value),
        paymentDeadlineDays: Number(form.payDays.value),
        paymentAutoForfeit: form.autoForfeit.checked,
        autoWinEnabled: form.autoWin.checked,
        topupInstructions: instr.value,
      } });
      toast('Đã lưu cài đặt đặt giá hộ.');
    } catch (ex) {
      toast(ex.message, true);
    }
  } },
  h('div', { class: 'grid-2' },
    num('deposit', settings.bidDepositVnd, 'Tiền cọc giữ mỗi đơn (₫)', { step: 1000 }),
    num('minBalance', settings.bidMinBalanceVnd, 'Số dư tối thiểu để được đặt giá (₫)', { step: 1000 }),
    num('payFee', settings.paymentFeeJpy ?? 330, 'Phí thanh toán mỗi đơn (¥) – cộng vào hóa đơn, áp dụng cho đơn mới', { step: 1 }),
    num('payDays', settings.paymentDeadlineDays ?? 3, 'Hạn thanh toán sau khi thắng (ngày)', { step: 1, min: 1, max: 30 })),
  h('label', { class: 'check', style: 'margin:4px 0 12px' }, h('input', { type: 'checkbox', name: 'autoForfeit', checked: !!settings.paymentAutoForfeit }),
    h('span', {}, 'Quá hạn thanh toán thì tự chuyển đơn sang “Mất cọc” (tắt: chỉ báo admin để tự xử lý). Khách luôn được nhắc trước khi hết hạn 24 giờ.')),
  h('label', { class: 'check', style: 'margin:0 0 12px' }, h('input', { type: 'checkbox', name: 'autoWin', checked: settings.autoWinEnabled !== false }),
    h('span', {}, 'Phiên kết thúc mà giá tối đa của khách cao hơn giá cuối trên Yahoo thì tự chuyển “Thắng” (hóa đơn chờ admin xác nhận số tiền rồi khách mới thanh toán). Giá cuối không thấp hơn giá tối đa: báo admin kiểm tra.')),
  h('label', { class: 'field' }, h('span', {}, 'Hướng dẫn nạp tiền (hiện cho khách trong trang Tài khoản)'), instr),
  h('button', { class: 'btn btn-primary', type: 'submit' }, 'Lưu cài đặt đặt giá hộ'));
  return h('section', { class: 'panel' }, h('h2', {}, 'Đặt giá hộ & tiền cọc'),
    h('p', { class: 'muted small' }, 'Khách cần số dư ≥ mức tối thiểu và ≥ tiền cọc mới tạo được đơn. Mỗi đơn giữ tiền cọc; không thắng / bị từ chối / khách hủy thì hoàn cọc; thắng mà không thanh toán thì đánh dấu “Mất cọc”. Phí đặt hộ chỉnh theo hạng ở mục “Hạng thành viên & phí đặt hộ”.'),
    form);
}

// ---- Đơn đặt giá ---------------------------------------------------------------------------
const BID_STATUS = {
  pending: ['Chờ đặt giá', 'badge-store'], placed: ['Đã đặt trên Yahoo', 'badge-buy'], won: ['Thắng – chờ thanh toán', 'badge-ship'],
  lost: ['Không thắng', 'badge-closed'], rejected: ['Từ chối', 'badge-closed'], cancelled: ['Đã hủy', 'badge-closed'],
  completed: ['Đã thanh toán', 'badge-ship'], forfeited: ['Mất cọc', 'badge-lost'],
};
const DEPOSIT_STATUS = { held: 'Đang giữ', refunded: 'Đã hoàn', captured: 'Đã trừ vào thanh toán', forfeited: 'Mất cọc' };
const statusBadge = (st) => h('span', { class: `badge ${BID_STATUS[st]?.[1] || ''}` }, BID_STATUS[st]?.[0] || st);
const bidFilter = { status: '', queue: '', q: '', page: 1 };

function timeLeftText(endIso) {
  if (!endIso) return '—';
  const ms = new Date(endIso).getTime() - Date.now();
  if (ms <= 0) return 'Đã kết thúc';
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  return d > 0 ? `${d} ngày ${Math.floor((m % 1440) / 60)} giờ` : m >= 60 ? `${Math.floor(m / 60)} giờ ${m % 60} phút` : `${m} phút`;
}

async function setBidStatus(b, status, extra = {}) {
  await api(`/api/admin/bids/${b.id}/status`, { method: 'POST', json: { status, ...extra } });
  toast(`Đơn #${b.id}: ${BID_STATUS[status][0]}`);
  renderBids();
}

// Trạng thái tự đặt giá (chỉ admin thấy).
let autoInfo = { autoBidEnabled: false, autoBidDryRun: true, accounts: [] };
const AUTO_STATUS = {
  queued: ['⏳ Đang chờ tự đặt giá', 'badge-buy'],
  running: ['⚙ Đang đặt giá trên Yahoo…', 'badge-buy'],
  success: ['✓ Tự đặt giá thành công', 'badge-ship'],
  failed: ['✗ Tự đặt giá thất bại', 'badge-lost'],
  unknown: ['⚠ Không rõ kết quả, kiểm tra trên Yahoo', 'badge-store'],
  dry_run: ['Chế độ thử: đã tới bước xác nhận', 'badge-store'],
};

function autoLine(b) {
  const a = b.auto;
  if (!a || a.status === 'none') return null;
  const [label, cls] = AUTO_STATUS[a.status] || [a.status, ''];
  return h('div', { class: 'auto-line' },
    h('span', { class: `badge ${cls}` }, label),
    a.message ? h('span', { class: 'small' }, ' ', a.message) : null,
    a.screenshotUrl ? [' ', h('a', { href: a.screenshotUrl, target: '_blank', class: 'small' }, 'Xem ảnh chụp')] : null,
    ['failed', 'unknown', 'dry_run'].includes(a.status)
      ? [' ', h('button', { class: 'link-btn small', type: 'button', onclick: async () => {
          try {
            await api(`/api/admin/bids/${b.id}/auto-reset`, { method: 'POST', json: {} });
            renderBids();
          } catch (ex) {
            toast(ex.message, true);
          }
        } }, 'Bỏ đánh dấu')]
      : null);
}

async function queueAuto(ids) {
  const r = await api('/api/admin/bids/auto', { method: 'POST', json: { ids } });
  toast(`Đã đưa ${r.queued} đơn vào hàng đợi tự đặt giá (tài khoản: ${r.account.label})${r.skipped ? `, bỏ qua ${r.skipped}` : ''}.`);
  renderBids();
}

// Link mở sản phẩm trên Yahoo, ưu tiên mở ứng dụng Yahoo!オークション nếu máy có cài.
// Định dạng lấy từ thẻ meta (al:iphone:url, al:android:url) trên chính trang sản phẩm của Yahoo.
// Android: intent (scheme yjauctions) tới package jp.co.yahoo.android.yauction, chưa cài thì Chrome tự mở web.
// iOS: scheme yjauctions://auctionitem?auctionid=… (kèm link "web" nhỏ cho máy chưa cài ứng dụng).
const YAUCTION_ANDROID = 'jp.co.yahoo.android.yauction';
const isAndroid = /Android/i.test(navigator.userAgent);
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const yahooWebUrl = (id) => (String(id).startsWith('fm-')
  ? `https://paypayfleamarket.yahoo.co.jp/item/${encodeURIComponent(String(id).slice(3))}`
  : `https://auctions.yahoo.co.jp/jp/auction/${encodeURIComponent(id)}`);
function openYahooApp(auctionId) {
  const web = yahooWebUrl(auctionId);
  if (isAndroid) {
    location.href = `intent://auctions.yahoo.co.jp/item/${encodeURIComponent(auctionId)}#Intent;scheme=yjauctions;package=${YAUCTION_ANDROID};S.browser_fallback_url=${encodeURIComponent(web)};end`;
    return;
  }
  // iOS: Safari hỏi "Mở trong ứng dụng Yahoo!オークション?"; chưa cài app thì dùng link "web" bên cạnh nút.
  location.href = `yjauctions://auctionitem?auctionid=${encodeURIComponent(auctionId)}`;
}
function yahooItemLink(auctionId) {
  const web = yahooWebUrl(auctionId);
  // Hàng Yahoo!フリマ: mở trang web (Safari/Chrome tự hỏi mở app フリマ nếu đã cài).
  if ((isAndroid || isIOS) && !String(auctionId).startsWith('fm-')) {
    return { href: web, onclick: (e) => { e.preventDefault(); openYahooApp(auctionId); } };
  }
  return { href: web, target: '_blank', rel: 'noopener' };
}

// "Gồm thuế 10%: 165,000 ¥" (hàng không thuế: cùng số, ghi "không thuế").
function taxInLine(jpy, pct) {
  const t = Number(pct) > 0 ? Math.floor((Number(jpy) * (100 + Number(pct))) / 100) : Number(jpy);
  return [Number(pct) > 0 ? `Gồm thuế ${pct}%: ` : 'Gồm thuế: ', h('b', {}, yen(t)), Number(pct) > 0 ? null : ' (không thuế)'];
}

function bidActions(b) {
  const fm = String(b.auctionId).startsWith('fm-');
  const yahoo = h('a', { class: `btn btn-sm${b.status === 'pending' ? ' btn-bid' : ''}`, ...yahooItemLink(b.auctionId) },
    fm ? (b.status === 'pending' ? 'Mở フリマ để mua ↗' : 'フリマ ↗')
      : b.status === 'pending' ? (isAndroid || isIOS ? 'Mở app Yahoo để đặt giá ↗' : 'Mở Yahoo để đặt giá ↗') : 'Yahoo ↗');
  const btn = (label, onclick, cls = '', key = null) => h('button', { class: `btn btn-sm ${cls}`, type: 'button', 'data-act': key, onclick: async () => {
    try {
      await onclick();
    } catch (ex) {
      if (ex.message !== 'Đã hủy.') toast(ex.message, true);
    }
  } }, label);
  const post = (path, done) => async () => {
    await api(`/api/admin/bids/${b.id}/${path}`, { method: 'POST', json: {} });
    toast(done);
    renderBids();
  };
  const withNote = (title, status, label, extraFields = [], build = () => ({})) => () => openForm(title, [
    ...extraFields,
    field('Ghi chú gửi khách (không bắt buộc)', h('input', { name: 'note', maxlength: 500, value: b.adminNote || '' })),
  ], label, async (f) => setBidStatus(b, status, { adminNote: f.note.value, ...build(f) }));

  const list = [yahoo];
  if (isIOS && !fm) list.push(h('a', { class: 'btn btn-sm btn-ghost', href: yahooWebUrl(b.auctionId), target: '_blank', rel: 'noopener', title: 'Mở bằng Safari (máy chưa cài ứng dụng Yahoo)' }, 'web ↗'));
  const autoBusy = ['queued', 'running'].includes(b.auto?.status);
  if (autoBusy) return list;
  if (b.status === 'pending') {
    if (autoInfo.autoBidEnabled && !fm) {
      list.push(btn(autoInfo.autoBidDryRun ? '⚡ Tự đặt giá (chế độ thử)' : '⚡ Duyệt & tự đặt giá', () => {
        if (!autoInfo.autoBidDryRun && !confirm(`Tự đặt giá tối đa ${yen(b.maxBidJpy)} cho đơn #${b.id} trên Yahoo?`)) return;
        return queueAuto([b.id]);
      }, 'btn-bid', 'approve'));
    }
    list.push(
      btn(fm ? (b.offer ? `✓ Đã gửi mặc cả ${yen(b.maxBidJpy)} trên フリマ` : '✓ Đã bấm mua trên フリマ') : '✓ Đã đặt giá tay trên Yahoo', () => setBidStatus(b, 'placed'), autoInfo.autoBidEnabled && !fm ? '' : 'btn-primary', autoInfo.autoBidEnabled && !fm ? null : 'approve'),
      btn('Từ chối', withNote(`Từ chối đơn #${b.id} (hoàn cọc)`, 'rejected', 'Từ chối đơn'), 'btn-danger'));
  } else if (b.status === 'placed' && fm) {
    // Yahoo!フリマ: giá đã chốt (giá bán / giá khách mặc cả) – chỉ cần báo kết quả.
    list.push(
      btn(b.offer ? '✓ Người bán đồng ý – đã mua' : '✓ Đã mua được', withNote(`Đơn #${b.id}: đã mua được trên フリマ`, 'won', 'Xác nhận đã mua',
        [field(`Tiền hàng (¥) – để trống = giá đã chốt ${yen(b.maxBidJpy)}`, h('input', { name: 'final', type: 'number', min: 1, step: 1, value: '', placeholder: String(b.maxBidJpy) })),
          field('Phí ship nội địa (¥) – フリマ đã gồm ship: 0', h('input', { name: 'ship', type: 'number', min: 0, step: 1, value: 0 }))],
        (f) => ({ finalPriceTaxInJpy: f.final.value === '' ? undefined : Number(f.final.value), shipFeeJpy: f.ship.value === '' ? null : Number(f.ship.value) })), 'btn-primary', 'result'),
      btn(b.offer ? '✗ Người bán không đồng ý (hoàn cọc)' : '✗ Không mua được (hoàn tiền)', withNote(`Đơn #${b.id}: không mua được`, 'lost', 'Xác nhận, hoàn tiền')),
      btn('Từ chối', withNote(`Từ chối đơn #${b.id} (hoàn tiền)`, 'rejected', 'Từ chối đơn'), 'btn-danger'));
  } else if (b.status === 'placed') {
    list.push(
      btn('🏆 Thắng', withNote(`Đơn #${b.id} thắng`, 'won', 'Xác nhận thắng',
        [field('Tiền hàng khách phải thanh toán (¥) – đúng số Yahoo báo (đơn có thuế thì là giá đã gồm thuế). Để trống = tự lấy giá cuối trên Yahoo khi phiên đã kết thúc',
          h('input', { name: 'final', type: 'number', min: 1, step: 1, value: b.live ? (b.live.priceTaxIn || b.live.price) : '', placeholder: 'Tự lấy từ Yahoo' })),
          field('Phí ship nội địa tới kho (¥) – nhập (kể cả 0) = xác nhận ngay, khách thanh toán được. Để trống = đọc lại từ Yahoo, xác nhận sau', h('input', { name: 'ship', type: 'number', min: 0, step: 1, value: '', placeholder: b.shipFeeJpy !== null && b.shipFeeJpy !== undefined ? `Yahoo: ${b.shipFeeJpy} ¥ (${b.shipStatus})` : 'Chưa rõ – để trống nếu chưa biết' })),
          field('Phụ phí khác (₫, không bắt buộc)', h('input', { name: 'extra', type: 'number', min: 0, step: 1000, value: 0 }))],
        (f) => ({ finalPriceTaxInJpy: f.final.value === '' ? undefined : Number(f.final.value), shipFeeJpy: f.ship.value === '' ? null : Number(f.ship.value), extraFeeVnd: Number(f.extra.value || 0) })), 'btn-primary', 'result'),
      btn('⚠️ Bị vượt giá', () => openForm(`Báo khách: đơn ${b.code || `#${b.id}`} đã bị trả giá cao hơn trên Yahoo`, [
        h('p', { class: 'muted small' }, 'Khách nhận thông báo (web, trình duyệt, email) kèm nút “Đổi giá ngay” và giá tối thiểu mới. Đơn hiện “Đang bị vượt giá” cho tới khi khách đổi giá.'),
        field('Ghi chú cho khách (không bắt buộc)', h('input', { name: 'note', maxlength: 300 })),
      ], 'Báo khách', async (f) => {
        await api(`/api/admin/bids/${b.id}/outbid`, { method: 'POST', json: { note: f.note.value } });
        toast('Đã báo khách đổi giá.');
        renderBids();
      }), 'btn-bid'),
      btn('Không thắng (hoàn cọc)', withNote(`Đơn #${b.id} không thắng`, 'lost', 'Xác nhận, hoàn cọc')),
      btn('Từ chối', withNote(`Từ chối đơn #${b.id} (hoàn cọc)`, 'rejected', 'Từ chối đơn'), 'btn-danger'));
  } else if (b.status === 'won') {
    if (!b.shipConfirmed) {
      list.push(btn('🧾 Xác nhận hóa đơn', () => openForm(`Xác nhận hóa đơn – đơn ${b.code || `#${b.id}`}`, [
        h('p', { class: 'muted small' }, `Kiểm tra trên Yahoo / tin nhắn người bán rồi nhập đúng số tiền. Phí ship theo Yahoo: ${{ free: 'người bán trả', fixed: 'có giá', later: 'người bán báo sau', arrival: 'trả khi nhận', unknown: 'chưa đọc được' }[b.shipStatus] || 'chưa rõ'}${b.shipFeeJpy !== null && b.shipFeeJpy !== undefined ? ` · ${yen(b.shipFeeJpy)}` : ''}. Xác nhận xong khách mới thanh toán được (hạn thanh toán tính từ lúc này).`),
        field('Tiền hàng khách trả (¥) – đúng số Yahoo báo, đã gồm thuế nếu có', h('input', { name: 'goods', type: 'number', min: 1, step: 1, required: true, value: b.finalTotalJpy ?? b.finalPriceJpy ?? '' })),
        field('Phí ship nội địa tới kho (¥) – 0 nếu người bán trả', h('input', { name: 'ship', type: 'number', min: 0, step: 1, required: true, value: b.shipFeeJpy ?? '' })),
      ], 'Xác nhận và báo khách thanh toán', async (f) => {
        await api(`/api/admin/bids/${b.id}/ship-confirm`, { method: 'POST', json: { finalTotalJpy: Number(f.goods.value), shipFeeJpy: Number(f.ship.value) } });
        toast('Đã xác nhận hóa đơn. Khách đã được báo thanh toán.');
        renderBids();
      }), 'btn-bid', 'confirm_invoice'));
    }
    list.push(
      btn('✏️ Sửa giá', () => openForm(`Sửa giá đơn ${b.code || `#${b.id}`} (đã thắng, chưa thanh toán)`, [
        field('Tiền hàng khách phải thanh toán (¥) – đã gồm thuế nếu đơn có thuế', h('input', { name: 'final', type: 'number', min: 1, step: 1, required: true, value: b.invoice?.goodsJpy ?? '' })),
        field('Phí ship nội địa tới kho (¥) – để trống nếu chưa có', h('input', { name: 'ship', type: 'number', min: 0, step: 1, value: b.shipFeeJpy ?? '' })),
        field('Phụ phí khác (₫)', h('input', { name: 'extra', type: 'number', min: 0, step: 1000, value: b.invoice?.extraFeeVnd ?? 0 })),
        field('Lý do sửa (gửi cho khách) *', h('input', { name: 'reason', maxlength: 300, required: true, placeholder: 'VD: Nhập nhầm giá / người bán báo lại phí ship' })),
      ], 'Lưu và báo khách', async (f) => {
        const r = await api(`/api/admin/bids/${b.id}/price`, { method: 'POST', json: {
          finalPriceTaxInJpy: Number(f.final.value), shipFeeJpy: f.ship.value === '' ? null : Number(f.ship.value),
          extraFeeVnd: Number(f.extra.value || 0), reason: f.reason.value,
        } });
        toast(`Đã sửa: ${r.changes.join('; ')}. Khách đã được báo.`);
        renderBids();
      })),
      btn('Đã thanh toán', withNote(`Xác nhận khách đã thanh toán đơn #${b.id}`, 'completed', 'Xác nhận đã thanh toán',
        [field('Tiền cọc', h('select', { name: 'dep' },
          h('option', { value: 'apply' }, `Trừ cọc ${fmtVnd(b.depositVnd)} vào tiền thanh toán`),
          h('option', { value: 'refund' }, `Hoàn cọc ${fmtVnd(b.depositVnd)} về ví khách`)))],
        (f) => ({ depositAction: f.dep.value })), 'btn-primary'),
      btn('Không thanh toán – Mất cọc', withNote(`Khách không thanh toán đơn #${b.id}: giữ cọc ${fmtVnd(b.depositVnd)}`, 'forfeited', 'Xác nhận mất cọc'), 'btn-danger'),
      btn('Sửa thành không thắng', withNote(`Đơn #${b.id} không thắng (hoàn cọc)`, 'lost', 'Xác nhận, hoàn cọc')));
  } else if (b.status === 'completed' && !b.finishedAt) {
    const j = b.journey || {};
    const t = b.intl || {};
    const d = b.delivery;
    // Bước gộp: về kho VN + cân + phí ship trong một lần (khách nhận một thông báo để thanh toán).
    if (!t.paid && (!j.vnArrivedAt || t.feeVnd === null || t.feeVnd === undefined)) {
      list.push(btn(j.vnArrivedAt ? '⚖️ Báo phí ship Nhật–Việt' : '🇻🇳 Về kho VN & báo phí', () => openForm(
        `${j.vnArrivedAt ? 'Báo phí ship' : 'Hàng về kho Việt Nam'} – đơn ${b.code}`, [
          h('p', { class: 'muted small' }, j.vnArrivedAt
            ? 'Nhập cân nặng và phí, khách nhận thông báo thanh toán.'
            : 'Đánh dấu hàng đã về kho Việt Nam (tự đánh dấu cả "kho Nhật đã nhận" nếu chưa), nhập cân & phí ship. Khách nhận MỘT thông báo để thanh toán phí.'),
          field('Cân nặng (kg)', h('input', { name: 'w', type: 'number', min: 0, step: 0.01, value: t.weightKg ?? '' })),
          field('Cước vận chuyển Nhật–Việt (₫)', h('input', { name: 'fee', type: 'number', min: 0, step: 1000, required: true, value: t.shipVnd ?? '' })),
          field('Phụ phí (₫, không bắt buộc)', h('input', { name: 'sc', type: 'number', min: 0, step: 1000, value: t.surchargeVnd || '' })),
          field('Lý do phụ phí', h('input', { name: 'scNote', maxlength: 255, value: t.surchargeNote || '' })),
          field('Ghi chú cho khách (không bắt buộc)', h('input', { name: 'note', maxlength: 255, value: t.note || '' })),
        ], j.vnArrivedAt ? 'Gửi phí cho khách' : 'Xác nhận về kho & báo phí', async (f) => {
          await api(`/api/admin/bids/${b.id}/arrive-vn`, { method: 'POST', json: {
            weightKg: f.w.value, feeVnd: Number(f.fee.value), surchargeVnd: f.sc.value === '' ? 0 : Number(f.sc.value), surchargeNote: f.scNote.value, note: f.note.value,
          } });
          toast('Đã cập nhật, khách đã được báo thanh toán phí ship.');
          renderBids();
        }), 'btn-primary', 'arrive_vn'));
      if (!j.jpArrivedAt && !j.vnArrivedAt) list.push(btn('📦 Kho Nhật đã nhận', post('jp-arrived', 'Đã ghi nhận hàng tới kho Nhật, khách sẽ nhận thông báo.')));
    }
    if (d && d.method === 'pickup' && ['requested', 'processing'].includes(d.status) && j.vnArrivedAt) {
      list.push(btn('🏬 Sẵn sàng cho khách lấy', async () => {
        await api(`/api/admin/bids/${b.id}/delivery`, { method: 'PATCH', json: { status: 'ready' } });
        toast('Đã báo khách tới kho lấy hàng.');
        renderBids();
      }, 'btn-primary', 'ready'));
    }
    if (d && d.method === 'ship' && ['requested', 'processing'].includes(d.status) && j.vnArrivedAt) {
      list.push(btn('🚚 Đã gửi hàng cho khách', () => openForm(`Gửi hàng – đơn ${b.code}`, [
        h('p', { class: 'muted small' }, `Giao tới: ${d.name || ''} · ${d.phone || ''} · ${d.address || ''}. Khách nhận được hàng có thể tự bấm "Đã nhận hàng" để hoàn thành đơn.`),
        field('Mã vận đơn (không bắt buộc)', h('input', { name: 'tracking', maxlength: 120, value: d.tracking || '' })),
      ], 'Xác nhận đã gửi', async (f) => {
        await api(`/api/admin/bids/${b.id}/delivery`, { method: 'PATCH', json: { status: 'shipped', tracking: f.tracking.value } });
        toast('Đã báo khách hàng đang được giao.');
        renderBids();
      }), 'btn-primary', 'ship'));
    }
    list.push(btn('✅ Hoàn thành (khách đã nhận)', () => {
      if (!confirm(`Đánh dấu đơn ${b.code || `#${b.id}`} đã hoàn thành (khách đã nhận hàng)?\nSản phẩm sẽ được bỏ khỏi giỏ hàng của khách và khách nhận thông báo.`)) return;
      return post('finish', 'Đã đánh dấu đơn hoàn thành.')();
    }, 'btn-finish', 'finish'));
  }
  return list;
}

// Thanh 4 chặng của đơn: Đấu giá → Thanh toán → Vận chuyển → Nhận hàng.
const CUSTOMER_ACTION = { raise: 'đổi giá (bị vượt)', pay_goods: 'thanh toán tiền hàng', pay_intl: 'trả phí ship Nhật–Việt', choose_delivery: 'chọn cách nhận hàng', pickup: 'tới kho lấy hàng', received: 'xác nhận đã nhận hàng' };

// Sửa đơn toàn quyền: đổi trực tiếp mọi trường (không theo luồng). Chỉ gửi các trường đã đổi, bắt buộc lý do.
function openEditOrder(b) {
  const j = b.journey || {};
  const t = b.intl || {};
  const d = b.delivery || {};
  const num = (name, v, step = 1) => h('input', { name, type: 'number', min: 0, step, value: v ?? '' });
  const chk = (name, v) => h('input', { name, type: 'checkbox', checked: !!v });
  const sel = (name, opts, v) => h('select', { name }, opts.map(([val, label]) => h('option', { value: val, selected: String(v ?? '') === val }, label)));
  const init = {
    status: b.status, maxBidJpy: b.maxBidJpy, finalPriceJpy: b.finalPriceJpy, finalTotalJpy: b.finalTotalJpy, shipFeeJpy: b.shipFeeJpy,
    shipConfirmed: !!b.shipConfirmed, extraFeeVnd: b.extraFeeVnd, depositStatus: b.depositStatus, jpArrived: !!j.jpArrivedAt, vnArrived: !!j.vnArrivedAt,
    intlWeightKg: t.weightKg, intlFeeVnd: t.feeVnd, intlPaid: !!t.paid, deliveryMethod: d.method || '', deliveryStatus: d.status || '',
    deliveryTracking: d.tracking || '', finished: !!b.finishedAt, adminNote: b.adminNote || '',
  };
  const row = (...xs) => h('div', { class: 'edit-grid' }, xs);
  const box = (label, input) => h('label', { class: 'check' }, input, ' ', label);
  openForm(`✏️ Sửa đơn ${b.code} (toàn quyền)`, [
    h('div', { class: 'notice small' }, '⚠️ Sửa trực tiếp, không chạy theo luồng và KHÔNG tự cộng/trừ ví khách. Tiền: dùng "Hủy / hoàn tiền" hoặc điều chỉnh ví ở mục Người dùng. Mọi thay đổi được ghi vào lịch sử đơn.'),
    h('h3', {}, 'Đơn & giá'),
    row(field('Trạng thái', sel('status', Object.keys(BID_STATUS).map((k) => [k, BID_STATUS[k][0]]), init.status)),
      field('Giá tối đa (¥, chưa thuế)', num('maxBidJpy', init.maxBidJpy)),
      field('Giá thắng Yahoo (¥, chưa thuế)', num('finalPriceJpy', init.finalPriceJpy)),
      field('Tiền hàng khách trả (¥, gồm thuế)', num('finalTotalJpy', init.finalTotalJpy)),
      field('Ship nội địa Nhật (¥)', num('shipFeeJpy', init.shipFeeJpy)),
      field('Phụ phí (₫)', num('extraFeeVnd', init.extraFeeVnd, 1000)),
      field('Tiền cọc', sel('depositStatus', Object.entries(DEPOSIT_STATUS), init.depositStatus))),
    box('Đã xác nhận hóa đơn (khách thanh toán được)', chk('shipConfirmed', init.shipConfirmed)),
    h('h3', {}, 'Vận chuyển & phí ship Nhật–Việt'),
    h('div', { class: 'row', style: 'gap:14px' }, box('Kho Nhật đã nhận', chk('jpArrived', init.jpArrived)), box('Đã về kho Việt Nam', chk('vnArrived', init.vnArrived)), box('Đã thu phí ship Nhật–Việt', chk('intlPaid', init.intlPaid))),
    row(field('Cân nặng (kg)', num('intlWeightKg', init.intlWeightKg, 0.01)), field('Phí ship Nhật–Việt (₫, tổng)', num('intlFeeVnd', init.intlFeeVnd, 1000))),
    h('h3', {}, 'Giao nhận'),
    row(field('Cách nhận', sel('deliveryMethod', [['', '— chưa chọn —'], ['pickup', 'Nhận tại kho'], ['ship', 'Giao tận nơi']], init.deliveryMethod)),
      field('Trạng thái giao', sel('deliveryStatus', [['', '—'], ['requested', 'Khách đã chọn'], ['processing', 'Đang chuẩn bị'], ['ready', 'Sẵn sàng lấy'], ['shipped', 'Đã gửi'], ['delivered', 'Đã giao']], init.deliveryStatus)),
      field('Mã vận đơn giao hàng', h('input', { name: 'deliveryTracking', maxlength: 120, value: init.deliveryTracking }))),
    box('Đơn đã hoàn thành', chk('finished', init.finished)),
    field('Ghi chú gửi khách', h('input', { name: 'adminNote', maxlength: 500, value: init.adminNote })),
    field('Lý do sửa (bắt buộc, ghi vào lịch sử) *', h('input', { name: 'reason', maxlength: 300, required: true })),
    box('Gửi thông báo thay đổi cho khách', chk('notify', false)),
  ], 'Lưu thay đổi', async (f) => {
    const body = { reason: f.reason.value, notify: f.notify.checked };
    const val = (k) => (f[k].type === 'checkbox' ? f[k].checked : f[k].type === 'number' ? (f[k].value === '' ? null : Number(f[k].value)) : f[k].value);
    for (const k of Object.keys(init)) {
      const v = val(k);
      const a = init[k] === undefined ? null : init[k];
      if (String(v ?? '') !== String(a ?? '')) body[k] = v;
    }
    if (Object.keys(body).length <= 2) throw new Error('Chưa thay đổi gì.');
    const r = await api(`/api/admin/bids/${b.id}/edit`, { method: 'PUT', json: body });
    toast(`Đã sửa đơn: ${r.changes.join('; ')}`);
    renderBids();
  });
}
const bulkSel = new Set();
const bidOpen = new Set(); // các đơn đang mở chi tiết

let bidsRefreshTimer = null;
async function renderBids(opts = {}) {
  if (opts instanceof Event) opts = {};
  try {
    autoInfo = await api('/api/admin/yahoo-accounts');
  } catch {
    /* giữ thông tin cũ */
  }
  const params = new URLSearchParams({ page: bidFilter.page });
  if (bidFilter.queue) params.set('queue', bidFilter.queue);
  else if (bidFilter.status) params.set('status', bidFilter.status);
  if (bidFilter.q) params.set('q', bidFilter.q);
  if (opts.fresh) params.set('fresh', '1');
  const data = await api(`/api/admin/bids?${params}`);
  const c = data.counts;
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  const queues = data.queues || {};
  // Hàng chip "Việc cần làm": gọn một hàng (cuộn ngang trên điện thoại), bấm để lọc.
  // Chip đỏ = việc admin cần làm; chip xám = đang chờ khách / chờ Yahoo, chỉ để theo dõi.
  const BOARD = [
    ['approve', 'Cần duyệt'], ['bidding', 'Đang đấu', true], ['result', 'Kết quả'],
    ['await_payment', 'Chờ trả tiền', true], ['shipping', 'Vận chuyển'],
    ['await_intl', 'Chờ phí ship', true], ['handover', 'Giao hàng'],
  ];
  const pick = (queue, status) => {
    bidFilter.queue = queue;
    bidFilter.status = status;
    bidFilter.page = 1;
    bulkSel.clear();
    renderBids();
  };
  const board = h('div', { class: 'qchips' },
    h('button', { type: 'button', class: `qchip all${!bidFilter.queue && !bidFilter.status ? ' active' : ''}`, onclick: () => pick('', '') }, 'Tất cả ', h('b', {}, fmtNum(total))),
    BOARD.map(([k, label, waiting]) => {
      const n = queues[k]?.n || 0;
      return h('button', { type: 'button', title: queues[k]?.label || '', class: `qchip${n ? '' : ' zero'}${waiting ? ' waiting' : ''}${bidFilter.queue === k ? ' active' : ''}`, onclick: () => pick(bidFilter.queue === k ? '' : k, '') },
        label, ' ', h('b', {}, fmtNum(n)));
    }));
  const statusSel = h('select', { class: 'input status-sel', title: 'Xem theo trạng thái', onchange: () => pick('', statusSel.value) },
    [['', 'Mọi trạng thái'], ['open', `Đang đấu giá (${fmtNum(c.pending + c.placed)})`],
      ...Object.keys(BID_STATUS).map((st) => [st, `${BID_STATUS[st][0]} (${fmtNum(c[st] || 0)})`]), ['to_deliver', `Đã thanh toán, chưa hoàn thành (${fmtNum(data.toDeliver ?? 0)})`]]
      .map(([v, l]) => h('option', { value: v, selected: !bidFilter.queue && bidFilter.status === v }, l)));
  const search = h('input', { class: 'input grow', type: 'search', placeholder: 'Mã đơn (DG…), mã vận đơn, mã sản phẩm, tên hàng, email khách…', value: bidFilter.q });
  let debounce;
  search.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      bidFilter.q = search.value.trim();
      bidFilter.page = 1;
      renderBids();
    }, 400);
  });

  // Đánh dấu hàng loạt khi đang xem hàng đợi "Chờ hàng tới kho Nhật" / "Đang về Việt Nam".
  const bulkKind = { shipping: 'jp' }[bidFilter.queue] || null;
  const bulkBtn = h('button', { class: 'btn btn-sm btn-primary', type: 'button', disabled: true, onclick: async () => {
    const ids = [...bulkSel];
    const what = bulkKind === 'jp' ? 'kho Nhật đã nhận' : 'đã về kho Việt Nam';
    if (!ids.length || !confirm(`Đánh dấu ${ids.length} đơn: ${what}? Khách sẽ nhận thông báo.`)) return;
    try {
      const r = await api('/api/admin/bids/bulk-arrived', { method: 'POST', json: { kind: bulkKind, ids } });
      toast(`Đã cập nhật ${r.updated} đơn.`);
      bulkSel.clear();
      renderBids();
    } catch (ex) {
      toast(ex.message, true);
    }
  } });
  const paintBulk = () => {
    bulkBtn.disabled = !bulkSel.size;
    bulkBtn.textContent = `${bulkKind === 'jp' ? '📦 Kho Nhật đã nhận' : '🇻🇳 Đã về kho VN'} (${bulkSel.size} đơn đã chọn)`;
  };
  const bulkBar = bulkKind && data.bids.length
    ? h('div', { class: 'bulk-bar' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => {
          data.bids.forEach((b) => (e.target.checked ? bulkSel.add(b.id) : bulkSel.delete(b.id)));
          document.querySelectorAll('.bulk-check').forEach((x) => (x.checked = e.target.checked));
          paintBulk();
        } }), ' Chọn tất cả trên trang'), bulkBtn)
    : null;
  if (bulkBar) paintBulk();

  // Mỗi đơn là một dòng gọn: ảnh nhỏ · mã/khách/tên · 1–2 con số quan trọng theo bước · nút chính · ⋯.
  // Bấm vào dòng để mở chi tiết đầy đủ (giữ trạng thái mở khi trang tự làm mới).
  const cards = data.bids.map((b) => {
    const live = b.live;
    const over = live && live.price > b.maxBidJpy;
    const fl = b.flow || {};
    const acts = bidActions(b);
    const primary = acts.find((x) => x.dataset?.act && x.dataset.act === fl.adminAction) || null;
    if (primary) primary.classList.add('btn-next');
    const rest = acts.filter((x) => x !== primary);
    const more = h('details', { class: 'more-menu' }, h('summary', { class: 'btn btn-sm', title: 'Thao tác khác' }, '⋯'), h('div', { class: 'more-list' }, rest,
      b.status === 'completed' ? h('button', { class: 'btn btn-sm btn-refund', type: 'button', onclick: () => openRefund(b) }, '↩️ Hủy / hoàn tiền') : null,
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openEditOrder(b) }, '✏️ Sửa đơn (toàn quyền)')));

    // Con số chính theo bước hiện tại.
    const kv = (label, value, cls = '') => h('div', { class: 'okv' }, h('span', {}, label), h('b', { class: cls }, value));
    let keys;
    if (['pending', 'placed'].includes(b.status)) {
      keys = [kv('Giá tối đa', yen(b.maxBidJpy)),
        live ? kv('Yahoo', yen(live.price), over ? 'price' : '') : null,
        kv('Còn', timeLeftText(live?.endTime || b.endTime))];
    } else if (b.status === 'won') {
      keys = [kv('Giá thắng', yen(b.finalTotalJpy ?? b.finalPriceJpy)),
        b.invoice ? kv(b.invoice.paid ? 'Đã thu' : 'Phải thu', fmtVnd(b.invoice.dueVnd), b.invoice.paid ? '' : 'price') : kv('Ship nội địa', b.shipFeeJpy !== null ? yen(b.shipFeeJpy) : 'chưa rõ')];
    } else if (b.status === 'completed') {
      const fee = b.intl?.feeVnd;
      keys = [kv('Giá thắng', yen(b.finalTotalJpy ?? b.finalPriceJpy)),
        fee !== null && fee !== undefined ? kv(b.intl.paid ? 'Ship N–V (đã thu)' : 'Ship N–V (chờ trả)', fmtVnd(fee)) : kv('Ship N–V', 'chưa báo')];
    } else {
      keys = [kv('Giá tối đa', yen(b.maxBidJpy))];
    }

    const facts = h('div', { class: 'order-facts' },
      h('div', {}, h('span', {}, 'Khách'), h('b', {}, b.user?.name || ''), h('div', { class: 'small muted' }, b.user?.email || '')),
      h('div', {}, h('span', {}, 'Giá tối đa của khách'), h('b', {}, yen(b.maxBidJpy)),
        h('div', { class: 'small tax-in' }, taxInLine(b.maxBidJpy, live?.taxPercent ?? b.taxPercent))),
      live ? h('div', {}, h('span', {}, 'Giá hiện tại trên Yahoo'), h('b', { class: over ? 'price' : '' }, yen(live.price)), h('small', {}, ` · ${live.bids} lượt`),
        h('div', { class: 'small tax-in' }, live.taxPercent ? `Gồm thuế ${live.taxPercent}%: ` : 'Gồm thuế: ', h('b', {}, yen(live.priceTaxIn || live.price)), live.taxPercent ? null : ' (không thuế)')) : null,
      ['pending', 'placed'].includes(b.status) ? h('div', {}, h('span', {}, 'Kết thúc'), h('b', {}, fmtDate(live?.endTime || b.endTime))) : null,
      b.finalPriceJpy ? h('div', {}, h('span', {}, 'Giá thắng (khách trả)'), h('b', { class: 'price' }, yen(b.finalTotalJpy ?? b.finalPriceJpy)), b.finalTotalJpy && b.finalTotalJpy !== b.finalPriceJpy ? h('div', { class: 'small muted' }, `giá đặt Yahoo (chưa thuế): ${yen(b.finalPriceJpy)}`) : null) : null,
      b.status === 'won' && b.payDueAt ? h('div', {}, h('span', {}, 'Hạn thanh toán'), h('b', { class: b.payOverdue ? 'price' : '' }, fmtDate(b.payDueAt))) : null,
      h('div', {}, h('span', {}, `Ship nội địa (${{ free: 'miễn phí', fixed: 'có giá', later: 'báo sau', arrival: 'trả khi nhận', unknown: 'chưa rõ' }[b.shipStatus] || 'chưa rõ'})`),
        h('b', {}, b.shipFeeJpy !== null ? yen(b.shipFeeJpy) : '—')),
      h('div', {}, h('span', {}, `${b.finalPriceJpy ? 'Khách cần trả' : 'Tổng tối đa'} ${b.shipFeeJpy !== null ? '(gồm ship)' : '(chưa ship)'}`), h('b', {}, fmtVnd(b.estimate.totalVnd)),
        h('div', { class: 'small muted' }, `hàng ${fmtVnd(b.estimate.goodsVnd)} + phí ${fmtVnd(b.estimate.feeVnd)}${b.estimate.payFeeVnd ? ` + phí TT ${fmtVnd(b.estimate.payFeeVnd)}` : ''}`)),
      h('div', {}, h('span', {}, b.buyNow ? 'Khách trả trước (mua ngay)' : 'Tiền cọc'), h('b', {}, fmtVnd(b.depositVnd)), h('div', { class: 'small muted' }, DEPOSIT_STATUS[b.depositStatus])),
      b.invoice
        ? h('div', {}, h('span', {}, b.invoice.paid ? 'Đã thu' : 'Còn phải thu'), h('b', { class: 'price' }, fmtVnd(b.invoice.dueVnd)),
            h('div', { class: 'small muted' }, `tổng ${fmtVnd(b.invoice.totalVnd)}${b.invoice.extraFeeVnd ? ` (gồm phụ phí ${fmtVnd(b.invoice.extraFeeVnd)})` : ''} − cọc ${fmtVnd(b.invoice.depositAppliedVnd)}`))
        : null,
      b.intl?.feeVnd !== null && b.intl?.feeVnd !== undefined
        ? h('div', {}, h('span', {}, 'Phí ship Nhật–Việt'), h('b', {}, fmtVnd(b.intl.feeVnd)), h('div', { class: 'small muted' }, b.intl.paid ? 'đã thu' : 'chờ khách trả'))
        : null);

    const isOpen = bidOpen.has(b.id);
    const detail = h('div', { class: 'orow-detail', hidden: !isOpen },
      h('div', { class: 'small muted' }, `Yahoo ${b.auctionId} · tạo ${fmtDate(b.createdAt)} · `, h('a', { href: `/item/${b.auctionId}`, target: '_blank' }, 'Mở trang sản phẩm ↗')),
      facts,
      over ? h('div', { class: 'warn-text' }, '⚠ Giá trên Yahoo đã vượt giá tối đa của khách.') : null,
      b.customerNote ? h('div', { class: 'order-note' }, 'Khách ghi chú: ', b.customerNote) : null,
      b.adminNote ? h('div', { class: 'order-note' }, 'Ghi chú của bạn: ', b.adminNote) : null,
      autoLine(b),
      ['won', 'completed'].includes(b.status) && !b.finishedAt ? adminJourneyBox(b) : null,
      ['won', 'completed'].includes(b.status) && !b.finishedAt ? adminIntlBox(b) : null,
      b.status === 'completed' && !b.finishedAt ? adminDeliveryBox(b) : null,
      b.finishedAt ? h('div', { class: 'order-note finished-note' }, '✅ Đơn đã hoàn thành (khách đã nhận hàng) · ', fmtDate(b.finishedAt)) : null,
      b.refundedVnd ? h('div', { class: 'small muted' }, `Đã hoàn ${fmtVnd(b.refundedVnd)} về ví khách${b.refundedAt ? ` · ${fmtDate(b.refundedAt)}` : ''}`) : null);

    const chev = h('span', { class: 'orow-chev' }, isOpen ? '▴' : '▾');
    const toggle = (e) => {
      if (e.target.closest('a, button, input, select, textarea, details, label')) return;
      const open = detail.hidden;
      detail.hidden = !open;
      chev.textContent = open ? '▴' : '▾';
      if (open) bidOpen.add(b.id); else bidOpen.delete(b.id);
    };

    return h('article', { class: `arow${fl.stuck ? ' stuck' : ''}${isOpen ? ' open' : ''}` },
      h('div', { class: 'arow-main', onclick: toggle, title: 'Bấm để xem chi tiết' },
        bulkKind ? h('input', { type: 'checkbox', class: 'bulk-check', checked: bulkSel.has(b.id), title: 'Chọn để cập nhật hàng loạt', onchange: (e) => {
          if (e.target.checked) bulkSel.add(b.id); else bulkSel.delete(b.id);
          paintBulk();
        } }) : null,
        h('div', { class: 'arow-img' }, b.image ? h('img', { src: b.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => {
          if (!e.currentTarget.src.includes('/img?')) e.currentTarget.src = `/img?url=${encodeURIComponent(b.image)}`;
        } }) : null),
        h('div', { class: 'arow-info' },
          h('div', { class: 'arow-top' },
            h('span', { class: `badge flow-badge flow-${fl.stage || ''}` }, fl.label || BID_STATUS[b.status]?.[0] || b.status),
            fl.stuck ? h('span', { class: 'badge badge-lost', title: 'Đơn ở bước này lâu hơn bình thường' }, '⏰ Lâu') : null,
            b.payOverdue ? h('span', { class: 'badge badge-lost' }, '⌛ Quá hạn TT') : null,
            b.status === 'pending' && b.placedOnYahoo ? h('span', { class: 'badge badge-buy', title: 'Đơn đã đặt trên Yahoo, khách vừa đổi giá tối đa: cập nhật giá mới trên Yahoo' }, '↕ Khách đổi giá') : null,
            over && !b.buyNow ? h('span', { class: 'badge badge-lost', title: 'Giá Yahoo đã vượt giá tối đa của khách' }, 'Bị vượt') : null,
            String(b.auctionId).startsWith('fm-') ? h('span', { class: 'badge badge-fm', title: 'Hàng Yahoo!フリマ (nhánh 2): mua giá cố định trên paypayfleamarket.yahoo.co.jp' }, 'フリマ') : null,
            b.buyNow ? h('span', { class: 'badge badge-buy', title: `Khách mua ngay, đã trả trước ${fmtVnd(b.depositVnd)}` }, '🛒 Mua ngay · đã trả trước') : null,
            b.offer ? h('span', { class: 'badge badge-buy', title: `Khách mặc cả ${yen(b.maxBidJpy)}, giữ cọc ${fmtVnd(b.depositVnd)}` }, `💬 Mặc cả ${yen(b.maxBidJpy)}`) : null),
          h('div', { class: 'arow-title', title: b.title }, b.titleVi || b.title),
          h('div', { class: 'arow-sub small muted' }, h('b', { class: 'order-code' }, b.code), ' · ', b.user?.name || b.user?.email || '',
            fl.customerAction && !primary ? h('span', { class: 'wait-customer' }, ` · ⏳ Chờ khách: ${CUSTOMER_ACTION[fl.customerAction] || fl.customerAction}`) : null)),
        h('div', { class: 'arow-keys' }, keys),
        h('div', { class: 'arow-acts' }, primary, more, chev)),
      detail);
  });
  const autoReady = data.bids.filter((b) => b.status === 'pending' && !['queued', 'running'].includes(b.auto?.status));
  const anyBusy = data.bids.some((b) => ['queued', 'running'].includes(b.auto?.status));
  clearTimeout(bidsRefreshTimer);
  if (anyBusy) bidsRefreshTimer = setTimeout(() => { if (currentTab() === 'bids') renderBids().catch(() => {}); }, 4000);
  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));

  show('bids',
    h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' },
      h('h1', { style: 'margin:0' }, 'Đơn đặt giá'),
      h('div', { class: 'row', style: 'gap:6px' },
        h('button', { class: 'btn btn-sm btn-primary', type: 'button', title: 'Đọc lại giá hiện tại trên Yahoo cho các đơn đang xử lý (không dùng bản lưu đệm)', onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = '⏳ Đang cập nhật…';
          try {
            await renderBids({ fresh: true });
            toast('Đã cập nhật giá mới nhất từ Yahoo.');
          } catch (ex) {
            toast(ex.message, true);
            btn.disabled = false;
            btn.textContent = '🔄 Cập nhật giá';
          }
        } }, '🔄 Cập nhật giá'))),
    board,
    autoInfo.autoBidEnabled
      ? h('div', { class: `auto-banner${autoInfo.autoBidDryRun ? ' dry' : ''}` },
          h('span', {}, autoInfo.autoBidDryRun
            ? '⚡ Tự đặt giá: CHẾ ĐỘ THỬ (chỉ chạy tới bước xác nhận, không đặt thật).'
            : '⚡ Tự đặt giá đang BẬT: duyệt là hệ thống đặt giá thật trên Yahoo.'),
          autoReady.length
            ? h('button', { class: 'btn btn-sm btn-bid', type: 'button', onclick: async () => {
                if (!confirm(`${autoInfo.autoBidDryRun ? 'Chạy thử' : 'Tự đặt giá thật'} cho ${autoReady.length} đơn đang chờ trên trang này?`)) return;
                try {
                  await queueAuto(autoReady.map((b) => b.id));
                } catch (ex) {
                  toast(ex.message, true);
                }
              } }, `⚡ Tự đặt giá ${autoReady.length} đơn đang chờ`)
            : null)
      : null,
    h('div', { class: 'toolbar bids-toolbar' }, search, statusSel),
    h('p', { class: 'muted small' }, bidFilter.queue ? h('span', {}, h('b', {}, queues[bidFilter.queue]?.label || ''), ' · ', h('button', { class: 'link-btn', type: 'button', onclick: () => pick('', '') }, 'bỏ lọc'), ' · ') : null,
      `${fmtNum(data.total)} đơn · giá Yahoo cập nhật mỗi 3 phút`,
      autoInfo.autoBidEnabled ? null : h('span', {}, ' · tự đặt giá tắt (', h('a', { href: '#yahoo' }, 'cài đặt'), ')')),
    bulkBar,
    cards.length ? h('div', { class: 'arow-list' }, cards) : h('div', { class: 'empty panel' }, 'Không có đơn nào.'),
    totalPages > 1
      ? h('nav', { class: 'pager' },
          bidFilter.page > 1 ? h('button', { class: 'btn', type: 'button', onclick: () => { bidFilter.page--; renderBids(); } }, '‹ Trước') : null,
          h('span', { class: 'muted' }, `Trang ${bidFilter.page} / ${totalPages}`),
          bidFilter.page < totalPages ? h('button', { class: 'btn', type: 'button', onclick: () => { bidFilter.page++; renderBids(); } }, 'Sau ›') : null)
      : null);
}

// ---- Tài khoản Yahoo & tự đặt giá -------------------------------------------------------
const ACC_STATUS = { ok: ['Đăng nhập OK', 'badge-ship'], expired: ['Hết hạn – cần đăng nhập lại', 'badge-lost'], error: ['Lỗi kiểm tra', 'badge-lost'], unknown: ['Chưa kiểm tra', 'badge'] };

function cookieField(required = true) {
  return h('label', { class: 'field' }, h('span', {}, 'Cookie Yahoo (JSON xuất từ tiện ích Cookie-Editor, hoặc chuỗi "a=1; b=2")'),
    h('textarea', { name: 'cookies', rows: 6, required, class: 'input', style: 'height:auto;padding:8px 10px;width:100%;font-family:monospace;font-size:12px', placeholder: '[{"name":"Y","value":"...","domain":".yahoo.co.jp",...}]' }));
}

// ---- Kết nối Yahoo bằng tiện ích Chrome: tạo mã dùng một lần, tiện ích gửi cookie yahoo.co.jp về ----
async function connectCodeDialog({ accountId = null, label = '' } = {}) {
  let t;
  try {
    t = await api('/api/admin/yahoo-connect/token', { method: 'POST', json: { accountId, label } });
  } catch (ex) {
    return toast(ex.message, true);
  }
  let open = true;
  let timer = null;
  const left = h('span', {});
  const state = h('div', { class: 'yc-state' }, '⏳ Đang chờ tiện ích gửi đăng nhập…');
  const codeEl = h('div', { class: 'yc-code' }, t.code);
  const tick = async () => {
    if (!open) return;
    const ms = new Date(t.expiresAt).getTime() - Date.now();
    left.textContent = ms > 0 ? `Hết hạn sau ${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}` : 'Mã đã hết hạn';
    try {
      const s = await api(`/api/admin/yahoo-connect/token/${t.ref}`);
      if (s.checking) {
        state.textContent = '⏳ Đã nhận cookie, máy chủ đang kiểm tra đăng nhập (10–40 giây)…';
      } else if (s.used) {
        open = false;
        state.className = `yc-state ${s.loggedIn ? 'ok' : 'err'}`;
        state.textContent = s.loggedIn ? '✅ Đã nhận đăng nhập Yahoo – kiểm tra trên máy chủ: OK.' : `⚠️ Đã nhận cookie nhưng máy chủ kiểm tra chưa đăng nhập được: ${s.message || ''}`;
        renderYahoo();
        return;
      }
      else if (s.expired) {
        open = false;
        state.className = 'yc-state err';
        state.textContent = 'Mã đã hết hạn. Đóng và tạo mã mới.';
        return;
      }
    } catch {
      /* thử lại */
    }
    timer = setTimeout(tick, 2000);
  };
  const dlg = h('dialog', { class: 'dialog yc-dialog' },
    h('h2', {}, accountId ? 'Cập nhật đăng nhập Yahoo' : 'Kết nối tài khoản Yahoo'),
    h('ol', { class: 'howto' },
      h('li', {}, 'Trên Chrome đã cài tiện ích ', h('b', {}, 'Omise – Kết nối Yahoo'), ', đăng nhập ', h('a', { href: 'https://auctions.yahoo.co.jp/', target: '_blank', rel: 'noopener' }, 'auctions.yahoo.co.jp'), ' (tích ログインしたままにする).'),
      h('li', {}, 'Bấm biểu tượng tiện ích, dán mã dưới đây, bấm ', h('b', {}, 'Gửi'), '.')),
    h('div', { class: 'yc-code-row' }, codeEl,
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => navigator.clipboard?.writeText(t.code).then(() => toast('Đã sao chép mã.')) }, 'Sao chép mã')),
    h('div', { class: 'small muted' }, 'Mã dùng một lần. ', left),
    state,
    h('div', { class: 'dialog-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Đóng')));
  dlg.addEventListener('close', () => { open = false; clearTimeout(timer); dlg.remove(); renderYahoo(); });
  document.body.append(dlg);
  dlg.showModal();
  tick();
}

// ---- Đăng nhập Yahoo bằng trình duyệt từ xa ------------------------------------------------------
// Máy chủ mở Chromium vào trang đăng nhập Yahoo; admin xem màn hình và bấm/gõ ngay trong hộp thoại này.
async function remoteLoginDialog({ accountId = null, label = '' } = {}) {
  let st;
  try {
    st = await api('/api/admin/yahoo-login/start', { method: 'POST', json: { accountId, label } });
  } catch (ex) {
    return toast(ex.message, true);
  }
  const base = `/api/admin/yahoo-login/${st.id}`;
  let open = true;
  let timer = null;
  let lastUrl = null;
  const img = h('img', { alt: 'Màn hình trình duyệt Yahoo', draggable: 'false', width: st.width, height: st.height });
  const screen = h('div', { class: 'rl-screen', tabindex: '0', title: 'Bấm vào màn hình rồi gõ phím như bình thường' }, img);
  const urlBar = h('div', { class: 'rl-url' }, st.url);
  const status = h('div', { class: 'rl-status small muted' }, 'Đang tải trang đăng nhập Yahoo…');
  const send = async (body) => {
    try {
      const s = await api(`${base}/input`, { method: 'POST', json: body });
      urlBar.textContent = s.url;
    } catch (ex) {
      toast(ex.message, true);
    }
    refresh(250);
  };
  async function tick() {
    if (!open) return;
    try {
      const r = await fetch(`${base}/screen?t=${Date.now()}`, { credentials: 'same-origin' });
      if (r.status === 404 || r.status === 403) {
        const d = await r.json().catch(() => ({}));
        status.textContent = d.error || 'Phiên đã đóng.';
        open = false;
        return;
      }
      if (r.ok) {
        const blob = await r.blob();
        const old = img.src;
        img.src = URL.createObjectURL(blob);
        if (old.startsWith('blob:')) URL.revokeObjectURL(old);
        const u = decodeURI(r.headers.get('x-page-url') || '');
        if (u && u !== lastUrl) {
          lastUrl = u;
          urlBar.textContent = u;
          const onLogin = /login\.|\/login|config\/login/.test(u);
          status.textContent = onLogin
            ? 'Đăng nhập Yahoo như bình thường (ID/số điện thoại → mật khẩu hoặc mã SMS). Bấm vào ô trên màn hình rồi gõ.'
            : '✅ Có vẻ đã đăng nhập xong. Bấm "Lưu đăng nhập" để lưu.';
          saveBtn.classList.toggle('btn-primary', !onLogin);
        }
      }
    } catch {
      /* mạng chập chờn – thử lại */
    }
    refresh(900);
  }
  function refresh(ms) {
    clearTimeout(timer);
    if (open) timer = setTimeout(tick, ms);
  }
  // Bấm chuột: đổi tọa độ trên ảnh (đã co giãn) về tọa độ thật của trình duyệt.
  img.addEventListener('click', (e) => {
    const r = img.getBoundingClientRect();
    screen.focus();
    send({ type: 'click', x: Math.round(((e.clientX - r.left) / r.width) * st.width), y: Math.round(((e.clientY - r.top) / r.height) * st.height) });
  });
  let wheelAcc = 0;
  let wheelTimer = null;
  screen.addEventListener('wheel', (e) => {
    e.preventDefault();
    wheelAcc += e.deltaY;
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { send({ type: 'scroll', dy: Math.round(wheelAcc) }); wheelAcc = 0; }, 120);
  }, { passive: false });
  // Gõ phím khi màn hình đang được chọn: gom chữ gửi một lần, phím đặc biệt gửi ngay.
  const SPECIAL = ['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
  let buf = '';
  let bufTimer = null;
  const flush = () => {
    if (buf) send({ type: 'type', text: buf });
    buf = '';
  };
  screen.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (SPECIAL.includes(e.key)) {
      e.preventDefault();
      clearTimeout(bufTimer);
      flush();
      send({ type: 'key', key: e.key });
    } else if (e.key.length === 1) {
      e.preventDefault();
      buf += e.key;
      clearTimeout(bufTimer);
      bufTimer = setTimeout(flush, 150);
    }
  });
  screen.addEventListener('paste', (e) => {
    const t = e.clipboardData?.getData('text');
    if (t) {
      e.preventDefault();
      send({ type: 'type', text: t.slice(0, 500) });
    }
  });
  // Ô gõ chữ (dùng trên điện thoại, hoặc dán mã).
  const typeIn = h('input', { class: 'input', placeholder: 'Gõ vào ô đang chọn trên màn hình (vd mã SMS)…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const typeForm = h('form', { class: 'rl-type', onsubmit: (e) => {
    e.preventDefault();
    if (typeIn.value) send({ type: 'type', text: typeIn.value });
    typeIn.value = '';
  } }, typeIn,
  h('button', { class: 'btn btn-sm', type: 'submit' }, 'Gửi chữ'),
  ...[['Enter', '⏎ Enter'], ['Backspace', '⌫ Xóa'], ['Tab', '⇥ Tab']].map(([k, l]) => h('button', { class: 'btn btn-sm', type: 'button', onclick: () => send({ type: 'key', key: k }) }, l)));
  const saveBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = '⏳ Đang kiểm tra đăng nhập…';
    try {
      const r = await api(`${base}/save`, { method: 'POST', json: {} });
      toast(r.loggedIn ? `Đã lưu đăng nhập Yahoo (${r.cookieCount} cookie, đã mã hóa).` : `Đã lưu, nhưng chưa kiểm tra được: ${r.message}`, !r.loggedIn);
      open = false;
      dlg.close();
      renderYahoo();
    } catch (ex) {
      toast(ex.message, true);
      saveBtn.disabled = false;
      saveBtn.textContent = '✅ Lưu đăng nhập';
    }
  } }, '✅ Lưu đăng nhập');
  const dlg = h('dialog', { class: 'dialog rl-dialog' },
    h('div', { class: 'rl-head' },
      h('strong', {}, accountId ? 'Đăng nhập lại Yahoo' : 'Đăng nhập tài khoản Yahoo'),
      h('div', { class: 'rl-nav' },
        h('button', { class: 'btn btn-sm', type: 'button', title: 'Quay lại', onclick: () => send({ type: 'back' }) }, '←'),
        h('button', { class: 'btn btn-sm', type: 'button', title: 'Tải lại', onclick: () => send({ type: 'reload' }) }, '⟳'),
        h('button', { class: 'btn btn-sm', type: 'button', title: 'Về trang đăng nhập', onclick: () => send({ type: 'home' }) }, '🏠')),
      urlBar),
    screen, typeForm, status,
    h('p', { class: 'small muted' }, 'Mật khẩu bạn gõ đi thẳng tới Yahoo, website không lưu mật khẩu – chỉ lưu cookie đăng nhập (mã hóa). Nên chọn "ログインしたままにする" để giữ đăng nhập lâu. Phiên tự đóng sau 10 phút không thao tác.'),
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Hủy'),
      saveBtn));
  dlg.addEventListener('close', () => {
    open = false;
    clearTimeout(timer);
    api(`${base}/close`, { method: 'POST', json: {} }).catch(() => {});
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    dlg.remove();
  });
  document.body.append(dlg);
  dlg.showModal();
  screen.focus();
  tick();
}

async function renderYahoo() {
  const info = await api('/api/admin/yahoo-accounts');
  autoInfo = info;
  const toggle = (key, checked, title, desc, danger) => {
    const input = h('input', { type: 'checkbox', checked, onchange: async (e) => {
      const value = e.target.checked;
      if (key === 'dryRun' && !value && !confirm('Tắt chế độ thử: từ giờ duyệt đơn là hệ thống ĐẶT GIÁ THẬT trên Yahoo bằng tài khoản của bạn. Bạn đã chạy thử và xem ảnh chụp thấy đúng chưa?')) {
        e.target.checked = true;
        return;
      }
      try {
        await api('/api/admin/auto-bid/settings', { method: 'PUT', json: { [key]: value } });
        toast('Đã lưu.');
        renderYahoo();
      } catch (ex) {
        e.target.checked = !value;
        toast(ex.message, true);
      }
    } });
    return h('label', { class: 'switch' }, input, h('div', {}, h('div', {}, h('strong', { style: danger ? 'color:var(--price)' : '' }, title)), h('div', { class: 'desc' }, desc)));
  };

  const accountCard = (a) => {
    const [stLabel, stCls] = ACC_STATUS[a.status] || [a.status, ''];
    const result = h('div');
    const act = (label, fn, cls = '') => h('button', { class: `btn btn-sm ${cls}`, type: 'button', onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        await fn();
      } catch (ex) {
        if (ex.message !== 'Đã hủy.') toast(ex.message, true);
      } finally {
        b.disabled = false;
      }
    } }, label);
    return h('article', { class: 'panel acc-card' },
      h('div', { class: 'order-top' },
        h('strong', {}, a.label, a.isDefault ? h('span', { class: 'badge badge-buy', style: 'margin-left:6px' }, 'Mặc định') : null,
          a.enabled ? null : h('span', { class: 'badge', style: 'margin-left:6px' }, 'Đang tắt')),
        h('span', { class: `badge ${stCls}` }, stLabel)),
      h('div', { class: 'small muted' },
        `${a.cookieCount} cookie · thêm ${fmtDate(a.createdAt)} · kiểm tra ${fmtDate(a.lastCheckAt)} · dùng lần cuối ${fmtDate(a.lastUsedAt)}`),
      a.lastCheckMessage ? h('div', { class: 'small' }, a.lastCheckMessage) : null,
      result,
      h('div', { class: 'order-actions' },
        act('Kiểm tra đăng nhập', async () => {
          setChildren(result, h('div', { class: 'small muted' }, 'Đang mở trình duyệt và kiểm tra (10–40 giây)…'));
          const r = await api(`/api/admin/yahoo-accounts/${a.id}/check`, { method: 'POST', json: {} });
          toast(r.loggedIn ? 'Đăng nhập Yahoo hợp lệ.' : 'Cookie đã hết hạn.', !r.loggedIn);
          await renderYahoo();
        }, 'btn-primary'),
        a.isDefault ? null : act('Đặt mặc định', async () => { await api(`/api/admin/yahoo-accounts/${a.id}`, { method: 'PATCH', json: { isDefault: true } }); renderYahoo(); }),
        act(a.enabled ? 'Tắt' : 'Bật', async () => { await api(`/api/admin/yahoo-accounts/${a.id}`, { method: 'PATCH', json: { enabled: !a.enabled } }); renderYahoo(); }),
        act('🔗 Cập nhật đăng nhập', async () => connectCodeDialog({ accountId: a.id }), 'btn-primary'),
        act('Cập nhật cookie', async () => openForm(`Cập nhật cookie: ${a.label}`, [cookieField()], 'Lưu', async (f) => {
          await api(`/api/admin/yahoo-accounts/${a.id}`, { method: 'PATCH', json: { cookies: f.cookies.value } });
          toast('Đã cập nhật cookie. Hãy bấm "Kiểm tra đăng nhập".');
          renderYahoo();
        })),
        act('Xóa', async () => {
          if (!confirm(`Xóa tài khoản "${a.label}" khỏi hệ thống? (Không ảnh hưởng tài khoản trên Yahoo)`)) return;
          await api(`/api/admin/yahoo-accounts/${a.id}`, { method: 'DELETE' });
          renderYahoo();
        }, 'btn-danger')));
  };

  const newLabel = h('input', { maxlength: 100, placeholder: 'Ví dụ: Yahoo chính (abc***)' });
  const addForm = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/yahoo-accounts', { method: 'POST', json: { label: addForm.label.value, cookies: addForm.cookies.value } });
      toast('Đã lưu tài khoản (cookie được mã hóa). Bấm "Kiểm tra đăng nhập".');
      renderYahoo();
    } catch (ex) {
      toast(ex.message, true);
    }
  } },
  field('Tên gợi nhớ', h('input', { name: 'label', maxlength: 100, placeholder: 'Ví dụ: Yahoo chính (abc***)' })),
  cookieField(),
  h('button', { class: 'btn btn-primary', type: 'submit', disabled: !info.secretKeyConfigured }, 'Lưu tài khoản'));

  show('yahoo',
    h('h1', {}, 'Tài khoản Yahoo & tự đặt giá'),
    info.secretKeyConfigured ? null : h('div', { class: 'notice' }, 'Máy chủ chưa có SECRET_KEY nên chưa lưu được cookie. Chạy lại: sudo bash deploy/update.sh (script tự tạo SECRET_KEY).'),
    h('section', { class: 'panel' },
      toggle('enabled', info.autoBidEnabled, 'Bật tự đặt giá khi duyệt đơn', 'Hiện nút "⚡ Duyệt & tự đặt giá" ở mục Đơn đặt giá. Hệ thống mở trình duyệt, đăng nhập bằng cookie, bấm 入札する với giá tối đa của khách.'),
      toggle('dryRun', info.autoBidDryRun, 'Chế độ thử (khuyên bật khi mới dùng)', 'Chỉ chạy tới bước xác nhận cuối rồi dừng, KHÔNG đặt giá thật. Xem ảnh chụp của từng đơn để chắc chắn hệ thống thao tác đúng rồi mới tắt.', !info.autoBidDryRun),
      h('p', { class: 'small muted' }, `Hàng đợi: ${info.queue.queued} đơn chờ, ${info.queue.running} đang chạy. Mỗi lần chỉ đặt 1 đơn; đơn sắp kết thúc được đặt trước.`)),
    h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', {}, `Tài khoản đã lưu (${info.accounts.length})`)),
      info.accounts.length ? h('div', { class: 'order-list' }, info.accounts.map(accountCard)) : h('div', { class: 'empty panel' }, 'Chưa có tài khoản nào.')),
    h('section', { class: 'panel', style: 'margin-top:16px' },
      h('h2', {}, 'Thêm / kết nối tài khoản Yahoo'),
      h('p', {}, 'Đăng nhập Yahoo trên Chrome của bạn như bình thường, rồi bấm tiện ích "Omise – Kết nối Yahoo" để gửi đăng nhập về đây. Không cần xuất/dán cookie, website không thấy mật khẩu.'),
      h('ol', { class: 'howto' },
        h('li', {}, h('a', { class: 'btn btn-sm', href: '/api/admin/yahoo-connect/extension.zip', download: '' }, '⬇️ Tải tiện ích Chrome (.zip)'), ' rồi giải nén.'),
        h('li', {}, 'Mở ', h('code', {}, 'chrome://extensions'), ', bật ', h('b', {}, 'Chế độ dành cho nhà phát triển'), ' (góc phải trên) → ', h('b', {}, 'Tải tiện ích đã giải nén'), ' → chọn thư mục ', h('code', {}, 'omise-yahoo-connect'), '. (Chỉ làm một lần.)'),
        h('li', {}, 'Đăng nhập ', h('a', { href: 'https://auctions.yahoo.co.jp/', target: '_blank', rel: 'noopener' }, 'auctions.yahoo.co.jp'), ' trên Chrome đó (tích ログインしたままにする).'),
        h('li', {}, 'Bấm "Tạo mã kết nối" bên dưới, dán mã vào tiện ích và bấm Gửi. Trang này tự cập nhật khi nhận được.')),
      h('div', { class: 'row', style: 'gap:8px;align-items:flex-end;flex-wrap:wrap' },
        field('Tên gợi nhớ (tài khoản mới)', newLabel),
        h('button', { class: 'btn btn-primary', type: 'button', disabled: !info.secretKeyConfigured, onclick: () => connectCodeDialog({ label: newLabel.value }) }, '🔗 Tạo mã kết nối')),
      h('div', { class: 'notice', style: 'margin-top:10px' }, 'Sau khi kết nối, tài khoản được dùng từ máy chủ. Nếu "Kiểm tra đăng nhập" báo Yahoo chặn môi trường máy chủ thì không tự đặt giá được – hãy tắt tự đặt giá và đặt giá trên Yahoo bằng trình duyệt của bạn. Đăng nhập có quyền như mật khẩu; tự động hóa có thể vi phạm điều khoản của Yahoo.'),
      h('details', { class: 'cookie-alt' }, h('summary', {}, 'Cách khác: dán cookie thủ công, hoặc trình duyệt từ xa'),
        h('ol', { class: 'howto' },
          h('li', {}, 'Dán cookie: dùng tiện ích ', h('b', {}, 'Cookie-Editor'), ' trên trang Yahoo Auctions → ', h('b', {}, 'Export → JSON'), ', dán vào ô dưới và lưu.'),
          h('li', {}, 'Trình duyệt từ xa (máy chủ mở trang đăng nhập Yahoo – Yahoo có thể chặn): ',
            h('button', { class: 'btn btn-sm', type: 'button', disabled: !info.secretKeyConfigured, onclick: () => remoteLoginDialog({ label: newLabel.value }) }, '🖥️ Mở trình duyệt từ xa'))),
        addForm)));
}

const PREFS = { '01': 'Hokkaido', '02': 'Aomori', '03': 'Iwate', '04': 'Miyagi', '05': 'Akita', '06': 'Yamagata', '07': 'Fukushima', '08': 'Ibaraki',
  '09': 'Tochigi', '10': 'Gunma', '11': 'Saitama', '12': 'Chiba', '13': 'Tokyo', '14': 'Kanagawa', '15': 'Niigata', '16': 'Toyama', '17': 'Ishikawa',
  '18': 'Fukui', '19': 'Yamanashi', '20': 'Nagano', '21': 'Gifu', '22': 'Shizuoka', '23': 'Aichi', '24': 'Mie', '25': 'Shiga', '26': 'Kyoto',
  '27': 'Osaka', '28': 'Hyogo', '29': 'Nara', '30': 'Wakayama', '31': 'Tottori', '32': 'Shimane', '33': 'Okayama', '34': 'Hiroshima', '35': 'Yamaguchi',
  '36': 'Tokushima', '37': 'Kagawa', '38': 'Ehime', '39': 'Kochi', '40': 'Fukuoka', '41': 'Saga', '42': 'Nagasaki', '43': 'Kumamoto', '44': 'Oita',
  '45': 'Miyazaki', '46': 'Kagoshima', '47': 'Okinawa' };

// ---- Tài khoản ngân hàng nhận tiền (VietQR) ----------------------------------------------
function bankSettingsPanel(settings) {
  const bank = settings.bank || {};
  const inp = (name, value, label, attrs = {}) => field(label, h('input', { name, value: value ?? '', required: true, ...attrs }));
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', { method: 'PUT', json: {
        bankName: form.bankName.value, bankBin: form.bankBin.value, bankAccount: form.bankAccount.value,
        bankAccountName: form.bankAccountName.value.toUpperCase(), topupContentPrefix: form.prefix.value, topupMinVnd: Number(form.minTopup.value),
        shipDestPref: form.shipPref.value,
      } });
      toast('Đã lưu tài khoản nhận tiền.');
    } catch (ex) {
      toast(ex.message, true);
    }
  } },
  h('div', { class: 'grid-2' },
    inp('bankName', bank.name, 'Ngân hàng'),
    inp('bankBin', bank.bin, 'Mã BIN ngân hàng (Vietcombank: 970436)', { pattern: '\\d{6}', inputmode: 'numeric' }),
    inp('bankAccount', bank.account, 'Số tài khoản', { pattern: '\\d{6,19}', inputmode: 'numeric' }),
    inp('bankAccountName', bank.accountName, 'Tên chủ tài khoản (không dấu)'),
    field('Tiền tố nội dung chuyển khoản (để trống = chỉ mã khách)', h('input', { name: 'prefix', value: settings.topupContentPrefix || '', maxlength: 10, pattern: '[A-Za-z0-9]*', placeholder: 'Ví dụ: DGN → nội dung DGN15' })),
    field('Số tiền nạp tối thiểu (₫)', h('input', { name: 'minTopup', type: 'number', min: 1000, step: 1000, required: true, value: settings.topupMinVnd })),
    field('Tỉnh nhận hàng tại Nhật (tính phí ship)', h('select', { name: 'shipPref' }, Object.entries(PREFS).map(([code, name]) =>
      h('option', { value: code, selected: (settings.shipDestPref || '27') === code }, `${code} – ${name}`))))),
  h('button', { class: 'btn btn-primary', type: 'submit' }, 'Lưu tài khoản nhận tiền'));
  return h('section', { class: 'panel' }, h('h2', {}, 'Tài khoản nhận tiền nạp (VietQR)'),
    h('p', { class: 'muted small' }, 'Khách bấm "Nạp tiền" sẽ thấy mã VietQR của tài khoản này, nội dung chuyển khoản là mã khách hàng (ID). Bạn đối chiếu sao kê rồi duyệt ở mục "Nạp tiền & hóa đơn".'),
    form);
}

// ---- Nạp tiền & hóa đơn -----------------------------------------------------------------
const TOPUP_STATUS = { pending: ['Chờ duyệt', 'badge-store'], approved: ['Đã cộng tiền', 'badge-ship'], rejected: ['Từ chối', 'badge-lost'], cancelled: ['Khách hủy', 'badge-closed'] };
const financeState = { view: 'topups', topupStatus: 'pending', invoiceStatus: 'unpaid', q: '' };

async function renderFinance() {
  const seg = (items, cur, set) => h('div', { class: 'seg' }, items.map(([v, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(cur === v), onclick: () => { set(v); renderFinance(); } }, label)));
  let content;
  if (financeState.view === 'topups') {
    const params = new URLSearchParams({ status: financeState.topupStatus });
    if (financeState.q) params.set('q', financeState.q);
    const data = await api(`/api/admin/topups?${params}`);
    const c = data.counts;
    const search = h('input', { class: 'input grow', type: 'search', placeholder: 'Tìm mã khách (ID), email, tên, nội dung CK…', value: financeState.q });
    let t;
    search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { financeState.q = search.value.trim(); renderFinance(); }, 400); });
    const rows = data.requests.map((r) => h('article', { class: 'order-card topup-card' },
      h('div', { class: 'order-body' },
        h('div', { class: 'order-top' },
          h('span', { class: 'small muted' }, `#${r.id} · ${fmtDate(r.createdAt)}${r.processedAt ? ` · xử lý ${fmtDate(r.processedAt)}` : ''}`),
          h('span', { class: `badge ${TOPUP_STATUS[r.status][1]}` }, TOPUP_STATUS[r.status][0])),
        h('div', { class: 'order-facts' },
          h('div', {}, h('span', {}, 'Khách hàng'), h('b', {}, `${r.user.name} (ID ${r.user.id})`), h('div', { class: 'small muted' }, r.user.email)),
          h('div', {}, h('span', {}, 'Số tiền khách báo'), h('b', { style: 'font-size:18px' }, fmtVnd(r.amountVnd))),
          h('div', {}, h('span', {}, 'Nội dung CK cần đối chiếu'), h('b', { class: 'price', style: 'font-size:16px' }, r.transferContent)),
          r.creditedVnd !== null ? h('div', {}, h('span', {}, 'Đã cộng'), h('b', { style: 'color:var(--ok)' }, fmtVnd(r.creditedVnd))) : null,
          h('div', {}, h('span', {}, 'Số dư hiện tại'), h('b', {}, fmtBal(r.user.balanceVnd)))),
        r.customerNote ? h('div', { class: 'order-note' }, 'Khách ghi chú: ', r.customerNote) : null,
        r.adminNote ? h('div', { class: 'order-note' }, 'Ghi chú: ', r.adminNote) : null,
        r.status === 'pending'
          ? h('div', { class: 'order-actions' },
              h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => openForm(`Duyệt nạp tiền #${r.id}`, [
                h('p', { class: 'small' }, `Khách ${r.user.name} (ID ${r.user.id}) báo đã chuyển ${fmtVnd(r.amountVnd)}, nội dung "${r.transferContent}". Hãy đối chiếu sao kê ngân hàng trước khi duyệt.`),
                field('Số tiền thực nhận (₫)', h('input', { name: 'amount', type: 'number', min: 1, step: 1, required: true, value: r.amountVnd })),
                field('Ghi chú (không bắt buộc)', h('input', { name: 'note', maxlength: 255 })),
              ], 'Duyệt & cộng tiền', async (f) => {
                await api(`/api/admin/topups/${r.id}/approve`, { method: 'POST', json: { amountVnd: Number(f.amount.value), adminNote: f.note.value } });
                toast(`Đã cộng ${fmtVnd(Number(f.amount.value))} cho ${r.user.email}.`);
                renderFinance();
              }) }, '✓ Duyệt & cộng tiền'),
              h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: () => openForm(`Từ chối nạp tiền #${r.id}`, [
                field('Lý do (khách sẽ thấy)', h('input', { name: 'note', maxlength: 255, required: true, placeholder: 'Ví dụ: Chưa nhận được tiền' })),
              ], 'Từ chối', async (f) => {
                await api(`/api/admin/topups/${r.id}/reject`, { method: 'POST', json: { adminNote: f.note.value } });
                toast('Đã từ chối yêu cầu.');
                renderFinance();
              }) }, 'Từ chối'))
          : null)));
    content = [
      seg([['pending', `Chờ duyệt (${c.pending || 0})`], ['approved', `Đã duyệt (${c.approved || 0})`], ['rejected', `Từ chối (${c.rejected || 0})`], ['cancelled', `Khách hủy (${c.cancelled || 0})`], ['all', 'Tất cả']],
        financeState.topupStatus, (v) => { financeState.topupStatus = v; }),
      h('div', { class: 'toolbar' }, search),
      rows.length ? h('div', { class: 'order-list' }, rows) : h('div', { class: 'empty panel' }, 'Không có yêu cầu nào.'),
    ];
  } else {
    const data = await api(`/api/admin/invoices?status=${financeState.invoiceStatus}`);
    const c = data.counts;
    const rows = data.invoices.map((b) => {
      const inv = b.invoice;
      const enough = b.userBalanceVnd >= inv.dueVnd;
      return h('article', { class: 'order-card' },
        h('a', { class: 'order-img', href: `/item/${b.auctionId}`, target: '_blank' }, b.image ? h('img', { src: b.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => {
          if (!e.currentTarget.src.includes('/img?')) e.currentTarget.src = `/img?url=${encodeURIComponent(b.image)}`;
        } }) : null),
        h('div', { class: 'order-body' },
          h('div', { class: 'order-top' }, h('span', { class: 'small muted' }, `Đơn #${b.id} · ${b.auctionId} · ${fmtDate(b.updatedAt)}`), statusBadge(b.status)),
          h('a', { class: 'order-title', href: `/item/${b.auctionId}`, target: '_blank' }, b.titleVi || b.title),
          h('div', { class: 'order-facts' },
            h('div', {}, h('span', {}, 'Khách'), h('b', {}, `${b.user.name} (ID ${b.user.id})`), h('div', { class: 'small muted' }, b.user.email, b.user.phone ? [' · ☎ ', h('b', {}, b.user.phone)] : '')),
            h('div', {}, h('span', {}, 'Giá thắng (khách trả)'), h('b', {}, yen(inv.goodsJpy)), h('div', { class: 'small muted' }, `× ${fmtNum(b.rateVnd, 4)} = ${fmtVnd(inv.goodsVnd)}`)),
            h('div', {}, h('span', {}, 'Ship nội địa'), h('b', {}, inv.shipPending ? 'chưa có' : fmtVnd(inv.shipVnd)), inv.shipFeeJpy !== null ? h('div', { class: 'small muted' }, yen(inv.shipFeeJpy)) : null),
            h('div', {}, h('span', {}, 'Phí + phụ phí'), h('b', {}, fmtVnd(inv.feeVnd + inv.extraFeeVnd))),
            h('div', {}, h('span', {}, 'Tổng'), h('b', {}, fmtVnd(inv.totalVnd)), h('div', { class: 'small muted' }, `trừ cọc ${fmtVnd(inv.depositAppliedVnd)}`)),
            h('div', {}, h('span', {}, inv.paid ? 'Đã thu' : 'Còn phải thu'), h('b', { class: 'price', style: 'font-size:18px' }, fmtVnd(inv.dueVnd))),
            h('div', {}, h('span', {}, 'Số dư ví khách'), h('b', { style: `color:${enough ? 'var(--ok)' : 'var(--price)'}` }, fmtVnd(b.userBalanceVnd)))),
          b.status === 'won'
            ? h('div', { class: 'order-actions' },
                h('button', { class: 'btn btn-sm btn-primary', type: 'button', disabled: !enough || !b.shipConfirmed, title: !b.shipConfirmed ? 'Chưa xác nhận hóa đơn (tab Đơn đặt giá)' : enough ? '' : 'Số dư ví khách chưa đủ', onclick: async () => {
                  if (!confirm(`Trừ ${fmtVnd(inv.dueVnd)} từ ví của ${b.user.email} để thanh toán đơn #${b.id}?`)) return;
                  try {
                    await api(`/api/admin/bids/${b.id}/charge-wallet`, { method: 'POST', json: { expectedDueVnd: inv.dueVnd } });
                    toast('Đã thu tiền từ ví, đơn hoàn tất.');
                    renderFinance();
                  } catch (ex) {
                    toast(ex.message, true);
                    if (ex.code === 'amount_changed') renderFinance();
                  }
                } }, `Thu ${fmtVnd(inv.dueVnd)} từ ví`),
                h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
                  if (!confirm(`Xác nhận đã nhận chuyển khoản ${fmtVnd(inv.dueVnd)} cho đơn #${b.id} (không trừ ví)?`)) return;
                  try {
                    await api(`/api/admin/bids/${b.id}/status`, { method: 'POST', json: { status: 'completed', depositAction: 'apply', adminNote: 'Đã nhận chuyển khoản' } });
                    toast('Đơn đã hoàn tất.');
                    renderFinance();
                  } catch (ex) {
                    toast(ex.message, true);
                  }
                } }, 'Đã nhận chuyển khoản'),
                h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: async () => {
                  if (!confirm(`Khách không thanh toán đơn #${b.id}: giữ cọc ${fmtVnd(b.depositVnd)}?`)) return;
                  try {
                    await api(`/api/admin/bids/${b.id}/status`, { method: 'POST', json: { status: 'forfeited', adminNote: 'Không thanh toán' } });
                    toast('Đã đánh dấu mất cọc.');
                    renderFinance();
                  } catch (ex) {
                    toast(ex.message, true);
                  }
                } }, 'Không thanh toán – Mất cọc'))
            : null));
    });
    content = [
      seg([['unpaid', `Chờ thanh toán (${c.won || 0})`], ['paid', `Đã thanh toán (${c.completed || 0})`], ['forfeited', `Mất cọc (${c.forfeited || 0})`]],
        financeState.invoiceStatus, (v) => { financeState.invoiceStatus = v; }),
      h('p', { class: 'small muted' }, `${data.invoices.length} hóa đơn · tổng ${financeState.invoiceStatus === 'paid' ? 'đã thu' : 'còn phải thu'}: `, h('b', {}, fmtVnd(data.totals.dueVnd))),
      rows.length ? h('div', { class: 'order-list' }, rows) : h('div', { class: 'empty panel' }, 'Không có hóa đơn nào.'),
    ];
  }
  show('finance',
    h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' },
      h('h1', { style: 'margin:0' }, 'Nạp tiền & hóa đơn'),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: renderFinance }, '↻ Làm mới')),
    h('div', { class: 'tabs-big' },
      h('button', { type: 'button', 'aria-selected': String(financeState.view === 'topups'), onclick: () => { financeState.view = 'topups'; renderFinance(); } }, 'Yêu cầu nạp tiền'),
      h('button', { type: 'button', 'aria-selected': String(financeState.view === 'invoices'), onclick: () => { financeState.view = 'invoices'; renderFinance(); } }, 'Hóa đơn')),
    content);
}

// ---- Email (SMTP) & mẫu email xác minh ----------------------------------------------------
const SMTP_PRESETS = [
  ['', 'Tự nhập'],
  ['gmail', 'Gmail (smtp.gmail.com, 465 SSL – dùng Mật khẩu ứng dụng)'],
  ['zoho', 'Zoho Mail (smtp.zoho.com, 465 SSL)'],
  ['outlook', 'Outlook / Microsoft 365 (smtp.office365.com, 587)'],
];
const PRESET_VALUES = {
  gmail: { host: 'smtp.gmail.com', port: 465, secure: true },
  zoho: { host: 'smtp.zoho.com', port: 465, secure: true },
  outlook: { host: 'smtp.office365.com', port: 587, secure: false },
};

// ---- Sao lưu lên Google Drive ----------------------------------------------------------------
const fmtBytes = (n) => (n === null || n === undefined ? '—' : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const SCHEDULE_LABEL = { off: 'Tắt (chỉ sao lưu khi bấm)', every6h: 'Mỗi 6 giờ', every12h: 'Mỗi 12 giờ', daily: 'Hằng ngày', weekly: 'Hằng tuần' };
const WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

async function renderBackup() {
  const cfg = await api('/api/admin/backup');
  const flash = new URLSearchParams(location.search).get('gdrive');
  if (flash) history.replaceState(null, '', '/admin#backup');
  const flashMsg = {
    ok: ['ok', '✅ Đã kết nối Google Drive.'],
    denied: ['err', 'Bạn đã từ chối cấp quyền Google Drive.'],
    state: ['err', 'Phiên kết nối hết hạn hoặc không hợp lệ, vui lòng bấm Kết nối lại.'],
    norefresh: ['err', 'Google không trả mã làm mới. Vào https://myaccount.google.com/permissions gỡ quyền của ứng dụng rồi kết nối lại.'],
    error: ['err', 'Không kết nối được Google Drive (kiểm tra Client ID/secret và Redirect URI).'],
  }[flash];

  // 1) Kết nối Google
  const cid = h('input', { class: 'input', value: cfg.clientId, placeholder: '…apps.googleusercontent.com', style: 'width:100%' });
  const csec = h('input', { class: 'input', type: 'password', placeholder: cfg.clientSecretSet ? '•••••••• (đã lưu – nhập để thay)' : 'Client secret', autocomplete: 'off', style: 'width:100%' });
  const saveKeys = async () => {
    await api('/api/admin/backup', { method: 'PUT', json: { clientId: cid.value, ...(csec.value ? { clientSecret: csec.value } : {}) } });
  };
  const connectPanel = h('section', { class: 'panel' }, h('h2', {}, '1. Kết nối Google Drive'),
    cfg.connected
      ? h('div', { class: 'gd-status ok' }, '✅ Đã kết nối', cfg.account ? [' với ', h('b', {}, cfg.account)] : '',
          ' · bản sao lưu nằm trong thư mục ', h('b', {}, '"Đấu Giá Nhật – Sao lưu"'), ' trên Drive. ',
          h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
            if (!confirm('Ngắt kết nối Google Drive? Sao lưu tự động sẽ dừng cho tới khi kết nối lại.')) return;
            await api('/api/admin/backup/google/disconnect', { method: 'POST', json: {} });
            toast('Đã ngắt kết nối.');
            renderBackup();
          } }, 'Ngắt kết nối'))
      : h('div', { class: 'gd-status' }, '⚪ Chưa kết nối.'),
    h('details', { class: 'gd-guide', open: !cfg.connected },
      h('summary', {}, 'Hướng dẫn lấy Client ID / Client secret (làm một lần)'),
      h('ol', {},
        h('li', {}, 'Mở ', h('a', { href: 'https://console.cloud.google.com/apis/library/drive.googleapis.com', target: '_blank', rel: 'noopener' }, 'Google Cloud Console → Google Drive API'), ', tạo project (nếu chưa có) và bấm ', h('b', {}, 'Enable'), '.'),
        h('li', {}, 'Vào ', h('a', { href: 'https://console.cloud.google.com/auth/branding', target: '_blank', rel: 'noopener' }, 'OAuth consent screen'), ': loại ', h('b', {}, 'External'), ', điền tên ứng dụng và email. Ở mục Audience bấm ', h('b', {}, 'Publish app'), ' (để kết nối không hết hạn sau 7 ngày).'),
        h('li', {}, 'Vào ', h('a', { href: 'https://console.cloud.google.com/apis/credentials', target: '_blank', rel: 'noopener' }, 'Credentials'), ' → ', h('b', {}, 'Create credentials → OAuth client ID'), ' → loại ', h('b', {}, 'Web application'), '.'),
        h('li', {}, 'Ở ', h('b', {}, 'Authorized redirect URIs'), ' thêm đúng địa chỉ: ', h('code', { class: 'gd-uri' }, cfg.redirectUri), ' ',
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => navigator.clipboard?.writeText(cfg.redirectUri).then(() => toast('Đã sao chép.')) }, 'Sao chép')),
        h('li', {}, 'Dán Client ID và Client secret vào bên dưới, bấm ', h('b', {}, 'Lưu & kết nối'), ', đăng nhập Google và đồng ý.')),
      cfg.siteUrl ? null : h('p', { class: 'small warn-text' }, 'Lưu ý: nên điền "Địa chỉ website" ở mục Email (vd https://omise.vn) để Redirect URI dùng đúng tên miền HTTPS.')),
    h('div', { class: 'grid2' },
      h('label', { class: 'mini-field' }, h('span', {}, 'Client ID'), cid),
      h('label', { class: 'mini-field' }, h('span', {}, 'Client secret'), csec)),
    h('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        try {
          await saveKeys();
          location.href = '/api/admin/backup/google/connect';
        } catch (ex) {
          toast(ex.message, true);
        }
      } }, cfg.connected ? 'Lưu & kết nối lại' : 'Lưu & kết nối Google Drive')));

  // 2) Lịch
  const sched = h('select', { class: 'input' }, Object.entries(SCHEDULE_LABEL).map(([v, l]) => h('option', { value: v, selected: cfg.schedule === v }, l)));
  const time = h('input', { class: 'input', type: 'time', value: cfg.time, style: 'width:120px' });
  const wd = h('select', { class: 'input' }, WEEKDAYS.map((l, i) => h('option', { value: String(i), selected: cfg.weekday === i }, l)));
  const keep = h('input', { class: 'input', type: 'number', min: 1, max: 365, value: cfg.keep, style: 'width:90px' });
  const env = h('input', { type: 'checkbox', checked: cfg.includeEnv });
  const timeWrap = h('label', { class: 'mini-field' }, h('span', {}, 'Lúc (giờ Việt Nam)'), time);
  const wdWrap = h('label', { class: 'mini-field' }, h('span', {}, 'Vào'), wd);
  const syncVis = () => {
    timeWrap.hidden = !['daily', 'weekly'].includes(sched.value);
    wdWrap.hidden = sched.value !== 'weekly';
  };
  sched.addEventListener('change', syncVis);
  syncVis();
  const schedPanel = h('section', { class: 'panel' }, h('h2', {}, '2. Lịch sao lưu tự động'),
    h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap;align-items:flex-end' },
      h('label', { class: 'mini-field' }, h('span', {}, 'Tần suất'), sched), wdWrap, timeWrap,
      h('label', { class: 'mini-field' }, h('span', {}, 'Giữ lại (bản mới nhất)'), keep)),
    h('label', { class: 'check', style: 'margin-top:10px' }, env,
      h('span', {}, 'Kèm file ', h('code', {}, '.env'), ' (chứa SECRET_KEY, mật khẩu DB) – cần để khôi phục cookie Yahoo/mật khẩu SMTP đã mã hóa. ', h('b', {}, 'Chỉ bật nếu Drive của bạn được bảo vệ tốt (bật xác minh 2 bước).'))),
    h('p', { class: 'small muted' }, 'Bản cũ hơn số "giữ lại" được chuyển vào Thùng rác của Drive. ',
      cfg.lastAt ? `Lần sao lưu gần nhất: ${fmtDate(cfg.lastAt)}.` : 'Chưa sao lưu lần nào.'),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      try {
        await api('/api/admin/backup', { method: 'PUT', json: { schedule: sched.value, time: time.value, weekday: Number(wd.value), keep: Number(keep.value), includeEnv: env.checked } });
        toast('Đã lưu lịch sao lưu.');
        renderBackup();
      } catch (ex) {
        toast(ex.message, true);
      }
    } }, 'Lưu lịch'));

  // 3) Sao lưu ngay + lịch sử
  const runBtn = h('button', { class: 'btn btn-bid', type: 'button', disabled: !cfg.connected || cfg.running, onclick: async () => {
    runBtn.disabled = true;
    runBtn.textContent = '⏳ Đang sao lưu…';
    try {
      const r = await api('/api/admin/backup/run', { method: 'POST', json: {} });
      toast(`Đã sao lưu ${r.name} (${fmtBytes(r.size)}) lên Google Drive.`);
    } catch (ex) {
      toast(ex.message, true);
    }
    renderBackup();
  } }, cfg.running ? '⏳ Đang sao lưu…' : '☁️ Sao lưu lên Drive ngay');
  const status = { ok: ['Thành công', 'badge-won'], failed: ['Thất bại', 'badge-lost'], running: ['Đang chạy', ''] };
  const runPanel = h('section', { class: 'panel' }, h('h2', {}, '3. Sao lưu & lịch sử'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, runBtn,
      h('a', { class: 'btn', href: '/api/admin/backup/download', download: '' }, '⬇️ Tải bản sao lưu về máy'),
      cfg.connected ? null : h('span', { class: 'small muted' }, 'Kết nối Google Drive để sao lưu lên Drive.')),
    h('p', { class: 'small muted' }, 'Mỗi bản là 1 file .tar.gz gồm: thư mục ', h('code', {}, 'source/'), cfg.fullSource ? ' (toàn bộ mã nguồn)' : ' (mã nguồn trong container – cập nhật bằng deploy/update.sh để có đủ deploy/, docker-compose.yml)',
      ', ', h('code', {}, 'database.sql'), ' (toàn bộ cơ sở dữ liệu) và ', h('code', {}, 'KHOI-PHUC.txt'), ' (hướng dẫn khôi phục).'),
    cfg.history.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
          h('thead', {}, h('tr', {}, ['Thời gian', 'Kiểu', 'Trạng thái', 'File', 'Dung lượng', 'Ghi chú'].map((x) => h('th', {}, x)))),
          h('tbody', {}, cfg.history.map((b) => h('tr', {},
            h('td', { class: 'nowrap' }, fmtDate(b.startedAt)),
            h('td', {}, b.trigger === 'schedule' ? 'Tự động' : 'Bấm tay'),
            h('td', {}, h('span', { class: `badge ${status[b.status]?.[1] || ''}` }, status[b.status]?.[0] || b.status)),
            h('td', { class: 'wrap' }, b.driveUrl ? h('a', { href: b.driveUrl, target: '_blank', rel: 'noopener' }, b.fileName) : b.fileName || '—'),
            h('td', { class: 'nowrap' }, fmtBytes(b.sizeBytes)),
            h('td', { class: 'wrap small' }, b.message || ''))))))
      : h('p', { class: 'muted' }, 'Chưa có bản sao lưu nào.'));

  show('backup',
    h('h1', {}, 'Sao lưu (Google Drive)'),
    flashMsg ? h('div', { class: flashMsg[0] === 'ok' ? 'notice ok-notice' : 'form-error' }, flashMsg[1]) : null,
    cfg.secretKeyConfigured ? null : h('div', { class: 'notice' }, 'Máy chủ chưa có SECRET_KEY nên chưa lưu được Client secret. Chạy lại deploy/update.sh.'),
    connectPanel, schedPanel, runPanel);
}

async function renderEmail() {
  const cfg = await api('/api/admin/email');
  const sm = cfg.smtp;
  const inp = (name, value, attrs = {}) => h('input', { name, value: value ?? '', ...attrs });
  const preset = h('select', { name: 'preset', onchange: (e) => {
    const v = PRESET_VALUES[e.target.value];
    if (!v) return;
    smtpForm.host.value = v.host;
    smtpForm.port.value = v.port;
    smtpForm.secure.value = v.secure ? '1' : '0';
  } }, SMTP_PRESETS.map(([v, l]) => h('option', { value: v }, l)));

  const smtpForm = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/email', { method: 'PUT', json: {
        host: smtpForm.host.value, port: Number(smtpForm.port.value), secure: smtpForm.secure.value === '1',
        user: smtpForm.user.value, password: smtpForm.password.value,
        fromEmail: smtpForm.fromEmail.value, fromName: smtpForm.fromName.value, siteUrl: smtpForm.siteUrl.value,
      } });
      toast('Đã lưu cấu hình SMTP.');
      renderEmail();
    } catch (ex) {
      toast(ex.message, true);
    }
  } },
  field('Chọn nhanh nhà cung cấp', preset),
  h('div', { class: 'grid-2' },
    field('Máy chủ SMTP', inp('host', sm.host, { required: true, placeholder: 'smtp.gmail.com' })),
    field('Cổng', inp('port', sm.port, { type: 'number', min: 1, max: 65535, required: true })),
    field('Bảo mật', h('select', { name: 'secure' },
      h('option', { value: '0', selected: !sm.secure }, 'STARTTLS / không (thường cổng 587 hoặc 25)'),
      h('option', { value: '1', selected: sm.secure }, 'SSL/TLS (thường cổng 465)'))),
    field('Tên đăng nhập SMTP', inp('user', sm.user, { autocomplete: 'off', placeholder: 'ban@gmail.com' })),
    field(sm.passwordSet ? 'Mật khẩu SMTP (đã lưu – để trống nếu không đổi)' : 'Mật khẩu SMTP', inp('password', '', { type: 'password', autocomplete: 'new-password' })),
    field('Email người gửi', inp('fromEmail', sm.fromEmail, { type: 'email', required: true, placeholder: 'no-reply@tenmien.com' })),
    field('Tên người gửi', inp('fromName', sm.fromName, { maxlength: 100 })),
    field(`Địa chỉ website (dùng trong link, để trống = ${cfg.siteUrlDetected})`, inp('siteUrl', cfg.siteUrl, { placeholder: 'https://omise.vn' }))),
  h('button', { class: 'btn btn-primary', type: 'submit' }, 'Lưu cấu hình SMTP'));

  const testTo = h('input', { class: 'input', type: 'email', placeholder: 'Email nhận thử', value: me.email, style: 'flex:1;min-width:200px' });
  const testBtn = h('button', { class: 'btn', type: 'button', disabled: !cfg.configured, onclick: async () => {
    testBtn.disabled = true;
    testBtn.textContent = 'Đang gửi…';
    try {
      await api('/api/admin/email/test', { method: 'POST', json: { to: testTo.value } });
      toast(`Đã gửi email thử tới ${testTo.value}. Kiểm tra hộp thư (cả Spam).`);
    } catch (ex) {
      toast(ex.message, true);
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = 'Gửi email thử';
    }
  } }, 'Gửi email thử');

  // Mẫu email xác minh + xem trước
  const subject = h('input', { class: 'input', name: 'subject', value: cfg.verifyTemplate.subject, maxlength: 200, style: 'width:100%' });
  const body = h('textarea', { class: 'input', name: 'body', rows: 12, style: 'width:100%;height:auto;padding:8px 10px;font-family:monospace;font-size:12px' });
  body.value = cfg.verifyTemplate.body;
  const preview = h('iframe', { class: 'mail-preview', title: 'Xem trước email', sandbox: '' });
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sample = { name: 'Nguyễn Văn A', email: 'khach@example.com', link: `${cfg.siteUrl || cfg.siteUrlDetected}/verify-email?token=VI-DU`, site: sm.fromName || 'Đấu Giá Nhật' };
  const fill = (tpl) => tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in sample ? esc(sample[k]) : m));
  const updatePreview = () => {
    preview.srcdoc = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#333;padding:12px">
      <div style="color:#888;font-size:12px;margin-bottom:8px">Tiêu đề: <b>${fill(esc(subject.value))}</b></div>
      <div style="background:#e5484d;color:#fff;font-weight:bold;padding:10px 14px;border-radius:6px 6px 0 0">${esc(sample.site)}</div>
      <div style="border:1px solid #eee;border-top:none;padding:14px;line-height:1.6">${fill(body.value)}</div></div>`;
  };
  subject.addEventListener('input', updatePreview);
  body.addEventListener('input', updatePreview);
  updatePreview();
  const tplForm = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/email', { method: 'PUT', json: { verifySubject: subject.value, verifyBody: body.value } });
      toast('Đã lưu mẫu email.');
    } catch (ex) {
      toast(ex.message, true);
    }
  } },
  field('Tiêu đề', subject),
  h('label', { class: 'field' }, h('span', {}, 'Nội dung (HTML). Biến: {{name}} tên khách, {{email}}, {{link}} link kích hoạt (bắt buộc), {{site}} tên website'), body),
  h('div', { class: 'row' },
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'Lưu mẫu email'),
    h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (!confirm('Khôi phục mẫu email mặc định?')) return;
      await api('/api/admin/email', { method: 'PUT', json: { verifySubject: '', verifyBody: DEFAULT_VERIFY_BODY } }).catch((ex) => toast(ex.message, true));
      renderEmail();
    } }, 'Khôi phục mặc định')),
  h('div', { class: 'small muted', style: 'margin:12px 0 4px' }, 'Xem trước (với dữ liệu ví dụ):'),
  preview);

  const verifyToggle = h('input', { type: 'checkbox', checked: cfg.emailVerifyRequired, disabled: !cfg.configured, onchange: async (e) => {
    try {
      await api('/api/admin/email', { method: 'PUT', json: { emailVerifyRequired: e.target.checked } });
      toast(e.target.checked ? 'Đã bật xác minh email khi đăng ký.' : 'Đã tắt xác minh email.');
    } catch (ex) {
      e.target.checked = !e.target.checked;
      toast(ex.message, true);
    }
  } });

  const orderToggle = h('input', { type: 'checkbox', checked: cfg.orderEmailEnabled, disabled: !cfg.configured, onchange: async (e) => {
    try {
      await api('/api/admin/email', { method: 'PUT', json: { orderEmailEnabled: e.target.checked } });
      toast(e.target.checked ? 'Đã bật email thông báo đơn hàng cho khách.' : 'Đã tắt email thông báo đơn hàng.');
    } catch (ex) {
      e.target.checked = !e.target.checked;
      toast(ex.message, true);
    }
  } });

  show('email',
    h('h1', {}, 'Email (SMTP) & xác minh tài khoản'),
    cfg.secretKeyConfigured ? null : h('div', { class: 'notice' }, 'Máy chủ chưa có SECRET_KEY nên chưa lưu được mật khẩu SMTP. Chạy lại deploy/update.sh.'),
    h('section', { class: 'panel' },
      h('label', { class: 'switch' }, verifyToggle, h('div', {},
        h('div', {}, h('strong', {}, 'Bắt buộc xác minh email khi đăng ký')),
        h('div', { class: 'desc' }, cfg.configured
          ? 'Khách đăng ký xong sẽ nhận email kích hoạt; bấm link trong email thì tài khoản được kích hoạt và đăng nhập ngay. Chưa xác minh thì không đăng nhập được.'
          : 'Cần cấu hình SMTP bên dưới trước khi bật.'))),
      h('label', { class: 'switch' }, orderToggle, h('div', {},
        h('div', {}, h('strong', {}, 'Gửi email thông báo tình trạng đơn hàng cho khách')),
        h('div', { class: 'desc' }, cfg.configured
          ? 'Khách nhận email khi: đã đặt giá, thắng/không thắng, đã nhận thanh toán, có phí ship Nhật–Việt, hàng tới kho Nhật/về Việt Nam, sẵn sàng lấy/đã gửi, đơn hoàn thành, nạp tiền được duyệt, bị vượt giá. Khách có thể tự tắt ở trang Tài khoản. Nên điền "Địa chỉ website" bên dưới để email có nút "Xem đơn hàng".'
          : 'Cần cấu hình SMTP bên dưới trước khi bật.')))),
    h('section', { class: 'panel' }, h('h2', {}, 'Máy chủ gửi mail (SMTP)'),
      h('p', { class: 'small muted' }, 'Gmail: bật xác minh 2 bước rồi tạo "Mật khẩu ứng dụng" (App password) để dùng làm mật khẩu SMTP. Mật khẩu được mã hóa trước khi lưu.'),
      smtpForm,
      h('div', { class: 'row', style: 'margin-top:12px' }, testTo, testBtn)),
    h('section', { class: 'panel' }, h('h2', {}, 'Mẫu email kích hoạt tài khoản'), tplForm));
}

const DEFAULT_VERIFY_BODY = `<p>Xin chào <b>{{name}}</b>,</p>
<p>Cảm ơn bạn đã đăng ký tài khoản tại <b>{{site}}</b>. Bấm nút bên dưới để kích hoạt tài khoản:</p>
<p style="margin:24px 0"><a href="{{link}}" style="background:#f15a24;color:#ffffff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">Kích hoạt tài khoản</a></p>
<p>Nếu nút không bấm được, mở đường link sau:<br><a href="{{link}}">{{link}}</a></p>
<p>Link có hiệu lực trong 24 giờ. Nếu bạn không đăng ký, hãy bỏ qua email này.</p>
<p>Trân trọng,<br>{{site}}</p>`;

// ---- Thông báo cho quản trị viên (yêu cầu nạp tiền mới…) ---------------------------------------
let adminUnread = 0;
let adminNotes = [];
const seenNotes = new Set();
let firstPoll = true;
const bellBtn = h('button', { class: 'btn btn-ghost btn-sm bell-btn', type: 'button', title: 'Thông báo', onclick: () => toggleNotePanel() });
const notePanel = h('div', { class: 'note-panel', hidden: true });
const noteStack = h('div', { class: 'note-stack', 'aria-live': 'polite' });
document.body.append(noteStack);

function paintBell() {
  setChildren(bellBtn, '🔔', adminUnread ? h('span', { class: 'bell-n' }, adminUnread > 99 ? '99+' : adminUnread) : null);
}
function openNoteLink(n) {
  api(`/api/notifications/${n.id}/read`, { method: 'POST', json: {} }).catch(() => {});
  if (!n.link) return;
  if (n.link.startsWith('/admin#')) location.hash = n.link.slice(6);
  else if (n.link.startsWith('/admin')) location.hash = '#overview';
  else window.open(n.link, '_blank');
}
function popNote(n) {
  const card = h('div', { class: `note-card t-${n.type}`, role: 'alert', onclick: () => { card.remove(); openNoteLink(n); pollAdminNotes(); } },
    h('button', { class: 'note-x', type: 'button', 'aria-label': 'Đóng', onclick: (e) => { e.stopPropagation(); card.remove(); } }, '×'),
    h('b', {}, n.title), h('div', { class: 'small' }, n.message));
  noteStack.prepend(card);
  setTimeout(() => card.remove(), 20000);
}
function toggleNotePanel(force) {
  notePanel.hidden = force !== undefined ? !force : !notePanel.hidden;
  document.body.classList.toggle('np-open', !notePanel.hidden);
  if (notePanel.hidden) return;
  // Điện thoại: khung cố định ngay dưới header, rộng hết màn hình.
  const hdr = bellBtn.closest('header');
  notePanel.style.setProperty('--np-top', `${Math.round((hdr || bellBtn).getBoundingClientRect().bottom) + 6}px`);
  setChildren(notePanel,
    h('div', { class: 'np-head' }, h('b', {}, 'Thông báo'),
      h('div', { class: 'np-actions' },
        h('button', { class: 'link-btn small', type: 'button', onclick: async () => {
          await api('/api/notifications/read-all', { method: 'POST', json: {} }).catch(() => {});
          await pollAdminNotes();
          toggleNotePanel(true);
        } }, 'Đánh dấu đã đọc'),
        h('button', { class: 'np-close', type: 'button', 'aria-label': 'Đóng', onclick: () => toggleNotePanel(false) }, '×'))),
    pushToggle(),
    adminNotes.length
      ? adminNotes.slice(0, 20).map((n) => h('button', { type: 'button', class: `np-item${n.read ? '' : ' unread'}`, onclick: () => { toggleNotePanel(false); openNoteLink(n); setTimeout(pollAdminNotes, 300); } },
          h('b', {}, n.title), h('span', { class: 'small' }, n.message), h('span', { class: 'small muted' }, fmtDate(n.createdAt))))
      : h('p', { class: 'muted small', style: 'padding:8px 12px' }, 'Chưa có thông báo.'));
}
document.addEventListener('click', (e) => {
  if (!notePanel.hidden && !notePanel.contains(e.target) && !bellBtn.contains(e.target)) toggleNotePanel(false);
});
window.addEventListener('hashchange', () => { if (!notePanel.hidden) toggleNotePanel(false); });

async function pollAdminNotes() {
  let data;
  try {
    data = await api('/api/notifications');
  } catch {
    return;
  }
  adminNotes = data.notifications;
  adminUnread = data.unread;
  paintBell();
  const fresh = adminNotes.filter((n) => !n.read && !seenNotes.has(n.id));
  fresh.forEach((n) => seenNotes.add(n.id));
  if (!firstPoll) fresh.reverse().forEach(popNote);
  firstPoll = false;
  // Có yêu cầu nạp tiền mới: cập nhật mục đang xem (nếu không đang mở hộp thoại).
  if (fresh.some((n) => n.type === 'admin_topup') && !document.querySelector('dialog[open]') && ['overview', 'finance'].includes(currentTab())) route();
  try {
    const st = await api('/api/admin/stats');
    const link = document.querySelector('.admin-nav a[data-tab="finance"]');
    link?.querySelector('.nav-n')?.remove();
    if (st.topupsPending > 0) link?.append(h('span', { class: 'nav-n' }, st.topupsPending));
  } catch {
    /* bỏ qua */
  }
}

// Thông báo đẩy của trình duyệt cho quản trị viên (dùng chung service worker với website).
const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function adminPushSub() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}
async function enableAdminPush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Trình duyệt đang chặn thông báo. Cho phép trong cài đặt trang (biểu tượng ổ khóa) rồi thử lại.');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const { publicKey } = await api('/api/push/key');
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (publicKey.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  await api('/api/push/subscribe', { method: 'POST', json: { subscription: sub.toJSON() } });
  await api('/api/push/test', { method: 'POST', json: {} }).catch(() => {});
}
function pushToggle() {
  if (!pushOk()) return null;
  const box = h('div', { class: 'np-push small' });
  adminPushSub().then((sub) => {
    if (sub && Notification.permission === 'granted') setChildren(box, '✅ Đã bật thông báo trình duyệt trên máy này.');
    else setChildren(box, h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async () => {
      try {
        await enableAdminPush();
        toast('Đã bật thông báo trình duyệt. Bạn vừa nhận một thông báo thử.');
        setChildren(box, '✅ Đã bật thông báo trình duyệt trên máy này.');
      } catch (ex) {
        toast(ex.message, true);
      }
    } }, '🔔 Bật thông báo trình duyệt (kể cả khi đóng trang)'));
  }).catch(() => {});
  return box;
}

function startAdminNotes() {
  paintBell();
  pollAdminNotes();
  setInterval(() => { if (!document.hidden) pollAdminNotes(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pollAdminNotes(); });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'push') pollAdminNotes(); });
  }
}

// ---- Khởi động ------------------------------------------------------------------------
function renderHeader() {
  setChildren(document.getElementById('admin-user'),
    h('div', { class: 'bell-wrap' }, bellBtn, notePanel),
    h('a', { class: 'btn btn-ghost btn-sm', href: '/' }, '← Website'),
    h('a', { class: 'btn btn-ghost btn-sm user-name', href: '/account', title: `${me.name} – ${me.email}` }, '👤', h('span', { class: 'un-text' }, ` ${me.name}`)),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
      await api('/api/auth/logout', { method: 'POST', json: {} }).catch(() => {});
      location.href = '/';
    } }, 'Đăng xuất'));
}

(async () => {
  let data;
  try {
    data = await api('/api/auth/me');
  } catch (ex) {
    setChildren(main, h('div', { class: 'error-box' }, h('h2', {}, 'Không tải được'), h('p', { class: 'muted' }, ex.message)));
    return;
  }
  if (!data.user) {
    location.href = `/login?next=${encodeURIComponent('/admin')}`;
    return;
  }
  me = data.user;
  renderHeader();
  if (me.role !== 'admin') {
    document.querySelector('.admin-nav').hidden = true;
    setChildren(main, h('div', { class: 'error-box' },
      h('h2', {}, 'Bạn không có quyền quản trị'),
      h('p', { class: 'muted' }, 'Hãy đăng nhập bằng tài khoản quản trị viên.'),
      h('p', {}, h('a', { class: 'btn', href: '/' }, 'Về trang chủ'))));
    return;
  }
  route();
  startAdminNotes();
})();
