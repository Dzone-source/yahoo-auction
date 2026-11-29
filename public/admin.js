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
const TABS = { overview: renderOverview, rate: renderRate, users: renderUsers, settings: renderSettings };
function currentTab() {
  const t = location.hash.replace('#', '').split('?')[0];
  return TABS[t] ? t : 'overview';
}
async function route() {
  const tab = currentTab();
  document.querySelectorAll('.admin-nav a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  setChildren(main, h('div', { class: 'skeleton loading-line', style: 'width:200px;height:24px' }));
  try {
    await TABS[tab]();
  } catch (ex) {
    setChildren(main, h('div', { class: 'error-box' }, h('h2', {}, 'Có lỗi xảy ra'), h('p', { class: 'muted' }, ex.message)));
  }
}
window.addEventListener('hashchange', route);

// ---- Tổng quan ------------------------------------------------------------------
async function renderOverview() {
  const [stats, { settings }] = await Promise.all([api('/api/admin/stats'), api('/api/admin/settings')]);
  const stat = (label, value, sub) => h('div', { class: 'stat' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  show('overview', 
    h('h1', {}, `Xin chào, ${me.name}`),
    h('div', { class: 'stats' },
      stat('Tỷ giá hiện tại', `${fmtNum(settings.jpyToVnd, 4)} ₫`, `1 ¥ · cập nhật ${fmtDate(settings.jpyToVndUpdatedAt)}`),
      stat('Tổng người dùng', fmtNum(stats.total), `${fmtNum(stats.admins)} quản trị viên`),
      stat('Mới trong 7 ngày', fmtNum(stats.new7d)),
      stat('Đăng nhập 24 giờ qua', fmtNum(stats.active24h)),
      stat('Tài khoản bị khóa', fmtNum(stats.locked))),
    h('section', { class: 'panel' },
      h('h2', {}, 'Trạng thái website'),
      h('p', {}, 'Đăng ký tài khoản mới: ', h('strong', {}, settings.allowRegistration ? 'Đang mở' : 'Đang đóng')),
      h('p', {}, 'Khách chưa đăng nhập: ', h('strong', {}, settings.requireLogin ? 'Phải đăng nhập mới xem được' : 'Được xem tự do')),
      h('div', { class: 'row' },
        h('a', { class: 'btn', href: '#rate' }, 'Cập nhật tỷ giá'),
        h('a', { class: 'btn', href: '#users' }, 'Quản lý người dùng'),
        h('a', { class: 'btn', href: '/', target: '_blank' }, 'Mở website ↗'))),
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
    h('section', { class: 'panel' },
      h('p', { class: 'muted small' }, `Tỷ giá đang áp dụng: ${fmtNum(settings.jpyToVnd, 4)} ₫ / 1 ¥ · cập nhật ${fmtDate(settings.jpyToVndUpdatedAt)}. Thay đổi có hiệu lực với mọi người dùng trong khoảng 15 giây.`),
      form),
    h('section', { class: 'panel' },
      h('h2', {}, 'Lịch sử thay đổi'),
      rateHistory.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Thời gian'), h('th', {}, 'Tỷ giá'), h('th', {}, 'Người cập nhật'))),
            h('tbody', {}, rateHistory.map((r) => h('tr', {},
              h('td', {}, fmtDate(r.changedAt)), h('td', {}, `${fmtNum(r.rate, 4)} ₫`), h('td', {}, r.changedBy || '—'))))))
        : h('p', { class: 'muted' }, 'Chưa có thay đổi nào.')),
  );
  input.focus();
}

// ---- Người dùng -----------------------------------------------------------------------
const userFilter = { q: '', role: '', status: '', page: 1 };

async function renderUsers() {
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
  const statusLabel = (s) => (s === 'locked' ? h('span', { class: 'badge badge-closed' }, 'Đã khóa') : h('span', { class: 'badge badge-ship' }, 'Hoạt động'));

  const rows = data.users.map((u) => {
    const self = u.id === me.id;
    return h('tr', {},
      h('td', { class: 'wrap' }, h('div', {}, u.name, self ? h('span', { class: 'muted small' }, ' (bạn)') : null), h('div', { class: 'email' }, u.email)),
      h('td', { 'data-label': 'Vai trò' }, roleLabel(u.role)),
      h('td', { 'data-label': 'Trạng thái' }, statusLabel(u.status)),
      h('td', { 'data-label': 'Ngày tạo' }, fmtDate(u.createdAt)),
      h('td', { 'data-label': 'Đăng nhập gần nhất' }, fmtDate(u.lastLoginAt)),
      h('td', { class: 'cell-actions' }, h('div', { class: 'actions' },
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => editUser(u) }, 'Sửa'),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => resetPassword(u) }, 'Đặt mật khẩu'),
        self ? null : h('button', { class: 'btn btn-sm', type: 'button', onclick: () => toggleLock(u) }, u.status === 'locked' ? 'Mở khóa' : 'Khóa'),
        self ? null : h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: () => deleteUser(u) }, 'Xóa'))));
  });

  show('users', 
    h('h1', {}, 'Người dùng'),
    h('div', { class: 'toolbar' },
      search,
      select('role', [['', 'Mọi vai trò'], ['user', 'Thành viên'], ['admin', 'Quản trị viên']]),
      select('status', [['', 'Mọi trạng thái'], ['active', 'Hoạt động'], ['locked', 'Đã khóa']]),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: createUserDialog }, '+ Thêm người dùng')),
    h('p', { class: 'muted small' }, `${fmtNum(data.total)} người dùng`),
    h('div', { class: 'table-wrap' }, rows.length
      ? h('table', { class: 'data users' },
          h('thead', {}, h('tr', {}, ['Người dùng', 'Vai trò', 'Trạng thái', 'Ngày tạo', 'Đăng nhập gần nhất', ''].map((t) => h('th', {}, t)))),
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
    field('Mật khẩu (ít nhất 8 ký tự)', h('input', { name: 'password', type: 'text', required: true, minlength: 8, autocomplete: 'new-password' })),
    field('Vai trò', roleSelect('user')),
  ], 'Tạo', async (f) => {
    await api('/api/admin/users', { method: 'POST', json: { name: f.name.value, email: f.email.value, password: f.password.value, role: f.role.value } });
    toast('Đã tạo người dùng.');
    renderUsers();
  });
}

function editUser(u) {
  const self = u.id === me.id;
  openForm(`Sửa: ${u.name}`, [
    field('Tên hiển thị', h('input', { name: 'name', required: true, maxlength: 60, value: u.name })),
    field('Email', h('input', { name: 'email', type: 'email', required: true, value: u.email })),
    field(self ? 'Vai trò (không thể tự đổi)' : 'Vai trò', roleSelect(u.role, self)),
  ], 'Lưu', async (f) => {
    const body = { name: f.name.value, email: f.email.value };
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
      sw('requireLogin', 'Yêu cầu đăng nhập để xem', 'Bật để khách phải đăng nhập mới tìm kiếm và xem sản phẩm được.')),
  );
}

// ---- Khởi động ------------------------------------------------------------------------
function renderHeader() {
  setChildren(document.getElementById('admin-user'), 
    h('a', { class: 'btn btn-ghost btn-sm', href: '/' }, '← Website'),
    h('a', { class: 'btn btn-ghost btn-sm user-name', href: '/account', title: me.email }, '👤 ', me.name),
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
})();
