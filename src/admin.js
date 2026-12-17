// API quản trị: /api/admin/*  (chỉ tài khoản role = 'admin').
import { tierConfig, tierFor, spentByUser, saveTierConfig, isTierKey } from './tiers.js';
import express from 'express';
import { diagnoseFleama } from './fleama.js';
import { estimate } from './bids.js';
import { purgeExpiredOrders, countExpiredOrders } from './retention.js';
import { applyRate } from './fxrate.js';

const withTiers = (s) => ({ ...s, memberTiers: tierConfig(s) });
import { query, one, getSettings, setSetting } from './db.js';
import {
  HttpError,
  requireAdmin,
  validatePhone,
  publicUser,
  createUser,
  setPassword,
  deleteUserSessions,
  validateName,
  validateEmail,
} from './auth.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function activeAdminCount() {
  const row = await one("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'");
  return Number(row.n);
}

async function findUser(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Mã người dùng không hợp lệ.');
  const u = await one('SELECT * FROM users WHERE id = ?', [n]);
  if (!u) throw new HttpError(404, 'Không tìm thấy người dùng.');
  return u;
}

export function adminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  // ---- Tổng quan ------------------------------------------------------------------
  // Chẩn đoán tìm kiếm Yahoo!フリマ từ máy chủ: /api/admin/fleama-check?q=iphone
  r.get('/fleama-check', wrap(async (req, res) => {
    const q = String(req.query.q || 'iphone').slice(0, 100);
    res.set('Cache-Control', 'no-store');
    res.json(await diagnoseFleama(q));
  }));

  r.get('/stats', wrap(async (_req, res) => {
    const row = await one(`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(role = 'admin'), 0) AS admins,
             COALESCE(SUM(status = 'locked'), 0) AS locked,
             COALESCE(SUM(created_at >= UTC_TIMESTAMP() - INTERVAL 7 DAY), 0) AS new7d,
             COALESCE(SUM(last_login_at >= UTC_TIMESTAMP() - INTERVAL 1 DAY), 0) AS active24h,
             COALESCE(SUM(balance_vnd), 0) AS balanceTotal
      FROM users`);
    const bids = await one(`
      SELECT COALESCE(SUM(status = 'pending'), 0) AS bidsPending,
             COALESCE(SUM(status = 'placed'), 0) AS bidsPlaced,
             COALESCE(SUM(status = 'won'), 0) AS bidsWon,
             COALESCE(SUM(CASE WHEN deposit_status = 'held' THEN deposit_vnd ELSE 0 END), 0) AS depositsHeld
      FROM bid_requests`);
    const topups = await one("SELECT COUNT(*) AS topupsPending, COALESCE(SUM(amount_vnd), 0) AS topupsPendingVnd FROM topup_requests WHERE status = 'pending'");
    Object.assign(bids, topups);
    res.json(Object.fromEntries(Object.entries({ ...row, ...bids }).map(([k, v]) => [k, Number(v)])));
  }));

  // ---- Thống kê cho biểu đồ (theo giờ Việt Nam) ---------------------------------------------
  // range = 7 | 30 | 90 ngày (cột theo ngày) hoặc 365 (cột theo tháng).
  r.get('/stats/charts', wrap(async (req, res) => {
    const days = [7, 30, 90, 365].includes(Number(req.query.range)) ? Number(req.query.range) : 30;
    const monthly = days === 365;
    const VN = 7 * 3600 * 1000;
    const now = Date.now();
    const vnKey = (d) => {
      const t = new Date(new Date(d).getTime() + VN).toISOString();
      return monthly ? t.slice(0, 7) : t.slice(0, 10);
    };
    // Danh sách mốc (ngày hoặc tháng) liên tục, cũ -> mới.
    const keys = [];
    if (monthly) {
      const v = new Date(now + VN);
      for (let i = 11; i >= 0; i--) keys.push(new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
    } else {
      for (let i = days - 1; i >= 0; i--) keys.push(new Date(now + VN - i * 86400000).toISOString().slice(0, 10));
    }
    const since = monthly ? new Date(`${keys[0]}-01T00:00:00Z`).getTime() - VN : new Date(`${keys[0]}T00:00:00Z`).getTime() - VN;
    const sinceSql = new Date(since).toISOString().slice(0, 19).replace('T', ' ');
    const zero = () => Object.fromEntries(keys.map((k) => [k, 0]));
    const fee = zero();
    const intl = zero();
    const orders = zero();
    const users = zero();

    // Phí đặt hộ của đơn đã thanh toán, tính theo thời điểm thanh toán (sự kiện "paid", không có thì lúc cập nhật).
    const paid = await query(`
      SELECT b.final_price_jpy, b.final_total_jpy, b.rate_vnd, b.fee_percent, b.fee_fixed_vnd, b.extra_fee_vnd, b.tax_percent,
             COALESCE((SELECT MIN(e.created_at) FROM order_events e WHERE e.bid_id = b.id AND e.kind = 'paid'), b.updated_at) AS paid_at
      FROM bid_requests b WHERE b.status = 'completed' AND b.final_price_jpy IS NOT NULL`);
    const nowVn = new Date(now + VN).toISOString();
    const totals = { feeAll: 0, feeMonth: 0, feeToday: 0, feeRange: 0, goodsAll: 0, extraAll: 0, paidOrders: paid.length };
    for (const b of paid) {
      const e = estimate(b.final_price_jpy, b.rate_vnd, b.fee_percent, b.fee_fixed_vnd, 0, 0, b.tax_percent, b.final_total_jpy);
      totals.feeAll += e.feeVnd;
      totals.goodsAll += e.goodsVnd;
      totals.extraAll += Number(b.extra_fee_vnd || 0);
      const k = new Date(new Date(b.paid_at).getTime() + VN).toISOString();
      if (k.slice(0, 7) === nowVn.slice(0, 7)) totals.feeMonth += e.feeVnd;
      if (k.slice(0, 10) === nowVn.slice(0, 10)) totals.feeToday += e.feeVnd;
      const key = vnKey(b.paid_at);
      if (key in fee) {
        fee[key] += e.feeVnd;
        totals.feeRange += e.feeVnd;
      }
    }
    // Đơn cũ đã bị xóa theo thời hạn lưu trữ: cộng số liệu ẩn danh đã lưu lại.
    const archived = await query('SELECT * FROM order_stats_archive');
    for (const a of archived) {
      if (a.paid_at) {
        const feeVnd = Number(a.fee_vnd);
        totals.paidOrders += 1;
        totals.feeAll += feeVnd;
        totals.goodsAll += Number(a.goods_vnd);
        totals.extraAll += Number(a.extra_vnd);
        const k = new Date(new Date(a.paid_at).getTime() + VN).toISOString();
        if (k.slice(0, 7) === nowVn.slice(0, 7)) totals.feeMonth += feeVnd;
        if (k.slice(0, 10) === nowVn.slice(0, 10)) totals.feeToday += feeVnd;
        const key = vnKey(a.paid_at);
        if (key in fee) {
          fee[key] += feeVnd;
          totals.feeRange += feeVnd;
        }
      }
      if (a.intl_paid_at) {
        const key = vnKey(a.intl_paid_at);
        if (key in intl) intl[key] += Number(a.intl_fee_vnd || 0);
      }
      if (new Date(a.created_at).getTime() >= since) {
        const key = vnKey(a.created_at);
        if (key in orders) orders[key] += 1;
      }
    }
    for (const x of await query('SELECT intl_fee_vnd, intl_paid_at FROM bid_requests WHERE intl_paid_at IS NOT NULL')) {
      const key = vnKey(x.intl_paid_at);
      if (key in intl) intl[key] += Number(x.intl_fee_vnd || 0);
    }
    for (const x of await query('SELECT created_at FROM bid_requests WHERE created_at >= ?', [sinceSql])) {
      const key = vnKey(x.created_at);
      if (key in orders) orders[key] += 1;
    }
    for (const x of await query("SELECT created_at FROM users WHERE created_at >= ? AND role = 'user'", [sinceSql])) {
      const key = vnKey(x.created_at);
      if (key in users) users[key] += 1;
    }
    const sums = await one(`
      SELECT COALESCE(SUM(CASE WHEN intl_paid_at IS NOT NULL THEN intl_fee_vnd END), 0) AS intlAll,
             COALESCE(SUM(CASE WHEN deposit_status = 'forfeited' THEN deposit_vnd END), 0) AS forfeitAll
      FROM bid_requests`);
    const arch = await one(`SELECT COALESCE(SUM(intl_fee_vnd), 0) AS intlAll, COALESCE(SUM(forfeit_vnd), 0) AS forfeitAll FROM order_stats_archive`);
    sums.intlAll = Number(sums.intlAll) + Number(arch.intlAll);
    sums.forfeitAll = Number(sums.forfeitAll) + Number(arch.forfeitAll);
    const topup = await one("SELECT COALESCE(SUM(COALESCE(credited_vnd, amount_vnd)), 0) AS n FROM topup_requests WHERE status = 'approved'");
    const statusRows = await query('SELECT status, finished_at IS NOT NULL AS fin, COUNT(*) AS n FROM bid_requests GROUP BY status, fin');
    const status = {};
    for (const a of archived) {
      const k = a.status === 'completed' && Number(a.finished) ? 'finished' : a.status;
      status[k] = (status[k] || 0) + 1;
    }
    for (const s of statusRows) {
      const k = s.status === 'completed' && Number(s.fin) ? 'finished' : s.status;
      status[k] = (status[k] || 0) + Number(s.n);
    }
    res.json({
      range: days, monthly, labels: keys,
      series: { fee: keys.map((k) => fee[k]), intl: keys.map((k) => intl[k]), orders: keys.map((k) => orders[k]), users: keys.map((k) => users[k]) },
      totals: { ...totals, intlAll: Number(sums.intlAll), forfeitAll: Number(sums.forfeitAll), topupAll: Number(topup.n) },
      status,
    });
  }));

  // ---- Cài đặt / tỷ giá -----------------------------------------------------------
  // ---- Thời hạn lưu dữ liệu đơn -------------------------------------------------------
  r.get('/retention', wrap(async (_req, res) => {
    const days = (await getSettings()).orderRetentionDays;
    const archived = await one('SELECT COUNT(*) AS n, MAX(purged_at) AS last FROM order_stats_archive');
    res.json({ days, due: await countExpiredOrders(days), purgedTotal: Number(archived.n), lastPurgedAt: archived.last ? new Date(archived.last).toISOString() : null });
  }));
  r.post('/retention/run', wrap(async (_req, res) => {
    res.json(await purgeExpiredOrders());
  }));

  r.get('/settings', wrap(async (_req, res) => {
    const history = await query(`
      SELECT h.rate, h.changed_at, h.source, u.name AS changed_by_name, u.email AS changed_by_email
      FROM rate_history h LEFT JOIN users u ON u.id = h.changed_by
      ORDER BY h.id DESC LIMIT 20`);
    res.json({
      settings: withTiers(await getSettings()),
      rateHistory: history.map((h) => ({
        rate: Number(h.rate),
        changedAt: new Date(h.changed_at).toISOString(),
        changedBy: h.changed_by_name ? `${h.changed_by_name} <${h.changed_by_email}>` : null,
        source: h.source || null,
      })),
    });
  }));

  r.put('/settings', wrap(async (req, res) => {
    const body = req.body || {};
    const current = await getSettings();
    if (body.jpyToVnd !== undefined) {
      const rate = Number(body.jpyToVnd);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 100000) {
        throw new HttpError(400, 'Tỷ giá phải là số dương (ví dụ 170 hoặc 168.5).');
      }
      const rounded = Math.round(rate * 10000) / 10000;
      if (rounded !== current.jpyToVnd) await applyRate(rounded, { by: req.user.id });
    }
    if (body.allowRegistration !== undefined) {
      await setSetting('allow_registration', body.allowRegistration ? '1' : '0', req.user.id);
    }
    if (body.requireLoginItem !== undefined) {
      await setSetting('require_login_item', body.requireLoginItem ? '1' : '0', req.user.id);
    }
    if (body.requireLogin !== undefined) {
      await setSetting('require_login', body.requireLogin ? '1' : '0', req.user.id);
    }
    if (body.fleamaEnabled !== undefined) {
      await setSetting('fleama_enabled', body.fleamaEnabled ? '1' : '0', req.user.id);
    }
    if (body.bidsEnabled !== undefined) {
      await setSetting('bids_enabled', body.bidsEnabled ? '1' : '0', req.user.id);
    }
    const vndSetting = async (field, key, label) => {
      if (body[field] === undefined) return;
      const n = Number(body[field]);
      if (!Number.isInteger(n) || n < 0 || n > 10_000_000_000) throw new HttpError(400, `${label} phải là số nguyên ₫ không âm.`);
      await setSetting(key, n, req.user.id);
    };
    await vndSetting('bidDepositVnd', 'bid_deposit_vnd', 'Tiền cọc mỗi đơn');
    if (body.paymentFeeJpy !== undefined) {
      const n = Number(body.paymentFeeJpy);
      if (!Number.isInteger(n) || n < 0 || n > 100000) throw new HttpError(400, 'Phí thanh toán phải là số nguyên ¥ từ 0 đến 100.000.');
      await setSetting('payment_fee_jpy', n, req.user.id);
    }
    await vndSetting('bidMinBalanceVnd', 'bid_min_balance_vnd', 'Số dư tối thiểu');
    if (body.paymentDeadlineDays !== undefined) {
      const n = Number(body.paymentDeadlineDays);
      if (!Number.isInteger(n) || n < 1 || n > 30) throw new HttpError(400, 'Hạn thanh toán phải từ 1 đến 30 ngày.');
      await setSetting('payment_deadline_days', n, req.user.id);
    }
    if (body.paymentAutoForfeit !== undefined) await setSetting('payment_auto_forfeit', body.paymentAutoForfeit ? '1' : '0', req.user.id);
    if (body.autoWinEnabled !== undefined) await setSetting('auto_win_enabled', body.autoWinEnabled ? '1' : '0', req.user.id);
    if (body.orderRetentionDays !== undefined) {
      const n = Number(body.orderRetentionDays);
      if (!Number.isInteger(n) || n < 0 || n > 3650) throw new HttpError(400, 'Số ngày lưu dữ liệu đơn phải là số nguyên từ 0 (giữ mãi) đến 3650.');
      await setSetting('order_retention_days', n, req.user.id);
    }
    await vndSetting('bidFeeFixedVnd', 'bid_fee_fixed_vnd', 'Phí cố định');
    if (body.bidFeePercent !== undefined) {
      const n = Number(body.bidFeePercent);
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new HttpError(400, 'Phí phần trăm phải từ 0 đến 100.');
      await setSetting('bid_fee_percent', Math.round(n * 1000) / 1000, req.user.id);
    }
    const textSetting = async (field, key, max, re, label) => {
      if (body[field] === undefined) return;
      const v = String(body[field]).trim().slice(0, max);
      if (re && !re.test(v)) throw new HttpError(400, `${label} không hợp lệ.`);
      await setSetting(key, v, req.user.id);
    };
    await textSetting('bankBin', 'bank_bin', 6, /^\d{6}$/, 'Mã BIN ngân hàng (6 số)');
    await textSetting('bankName', 'bank_name', 60, /\S/, 'Tên ngân hàng');
    await textSetting('bankAccount', 'bank_account', 19, /^\d{6,19}$/, 'Số tài khoản');
    await textSetting('bankAccountName', 'bank_account_name', 60, /\S/, 'Tên chủ tài khoản');
    await textSetting('topupContentPrefix', 'topup_content_prefix', 10, /^[A-Za-z0-9]*$/, 'Tiền tố nội dung (chỉ chữ và số)');
    await vndSetting('topupMinVnd', 'topup_min_vnd', 'Số tiền nạp tối thiểu');
    await textSetting('shipDestPref', 'ship_dest_pref', 2, /^(0[1-9]|[1-3]\d|4[0-7])$/, 'Mã tỉnh nhận hàng (01–47)');
    if (body.zaloPhone !== undefined) {
      const z = String(body.zaloPhone).replace(/[\s.-]/g, '');
      if (z && !/^(\+?84|0)\d{9,10}$/.test(z)) throw new HttpError(400, 'Số Zalo không hợp lệ (ví dụ 0796969444). Để trống để ẩn nút Zalo.');
      await setSetting('zalo_phone', z, req.user.id);
    }
    if (body.memberTiers !== undefined) await saveTierConfig(body.memberTiers, req.user.id);
    if (body.topupInstructions !== undefined) {
      const t = String(body.topupInstructions).slice(0, 2000);
      await setSetting('topup_instructions', t, req.user.id);
    }
    res.json({ settings: withTiers(await getSettings()) });
  }));

  // ---- Người dùng -------------------------------------------------------------------
  r.get('/users', wrap(async (req, res) => {
    const pageSize = 20;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const where = [];
    const params = [];
    const q = String(req.query.q || '').trim();
    if (q) {
      where.push('(email LIKE ? OR name LIKE ? OR phone LIKE ?)');
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      params.push(like, like, like);
    }
    if (['user', 'admin'].includes(req.query.role)) {
      where.push('role = ?');
      params.push(req.query.role);
    }
    if (['active', 'locked', 'unverified'].includes(req.query.status)) {
      where.push('status = ?');
      params.push(req.query.status);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((await one(`SELECT COUNT(*) AS n FROM users ${whereSql}`, params)).n);
    // LIMIT/OFFSET là số nguyên đã kiểm tra, ghép trực tiếp vì prepared statement của MariaDB không nhận tham số ở đây.
    const rows = await query(
      `SELECT * FROM users ${whereSql} ORDER BY id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const s = await getSettings();
    const cfg = tierConfig(s);
    const spent = await spentByUser(rows.map((u) => u.id));
    res.json({ users: rows.map((u) => ({ ...publicUser(u), tier: tierFor(u, spent.get(u.id) ?? 0, cfg) })), total, page, pageSize, tiers: cfg });
  }));

  r.post('/users', wrap(async (req, res) => {
    const { name, email, password, role = 'user', phone } = req.body || {};
    const user = await createUser({ name, email, password, role, phone });
    res.status(201).json({ user: publicUser(user) });
  }));

  r.patch('/users/:id', wrap(async (req, res) => {
    const target = await findUser(req.params.id);
    const { name, email, role, status, tierOverride, phone } = req.body || {};
    const isSelf = target.id === req.user.id;
    const sets = [];
    const params = [];

    if (name !== undefined) {
      sets.push('name = ?');
      params.push(validateName(name));
    }
    if (phone !== undefined) {
      sets.push('phone = ?');
      params.push(validatePhone(phone, { required: false }));
    }
    if (email !== undefined) {
      const e = validateEmail(email);
      const dup = await one('SELECT id FROM users WHERE email = ? AND id <> ?', [e, target.id]);
      if (dup) throw new HttpError(409, 'Email này đã được dùng cho tài khoản khác.');
      sets.push('email = ?');
      params.push(e);
    }
    if (role !== undefined && role !== target.role) {
      if (!['user', 'admin'].includes(role)) throw new HttpError(400, 'Vai trò không hợp lệ.');
      if (isSelf) throw new HttpError(400, 'Không thể tự thay đổi vai trò của chính mình.');
      if (target.role === 'admin' && target.status === 'active' && (await activeAdminCount()) <= 1) {
        throw new HttpError(400, 'Phải còn ít nhất một quản trị viên.');
      }
      sets.push('role = ?');
      params.push(role);
    }
    if (status !== undefined && status !== target.status) {
      if (!['active', 'locked'].includes(status)) throw new HttpError(400, 'Trạng thái không hợp lệ.');
      if (status === 'active' && target.status === 'unverified') sets.push('email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP())');
      if (isSelf) throw new HttpError(400, 'Không thể tự khóa tài khoản của chính mình.');
      if (status === 'locked' && target.role === 'admin' && (await activeAdminCount()) <= 1) {
        throw new HttpError(400, 'Phải còn ít nhất một quản trị viên.');
      }
      sets.push('status = ?');
      params.push(status);
    }
    if (tierOverride !== undefined) {
      const t = tierOverride === null || tierOverride === '' ? null : String(tierOverride);
      if (t !== null && !isTierKey(t)) throw new HttpError(400, 'Hạng thành viên không hợp lệ.');
      sets.push('tier_override = ?');
      params.push(t);
    }
    if (sets.length) {
      await query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...params, target.id]);
      if (status === 'locked') await deleteUserSessions(target.id); // đăng xuất ngay
    }
    res.json({ user: publicUser(await one('SELECT * FROM users WHERE id = ?', [target.id])) });
  }));

  r.post('/users/:id/password', wrap(async (req, res) => {
    const target = await findUser(req.params.id);
    await setPassword(target.id, req.body?.password);
    if (target.id !== req.user.id) await deleteUserSessions(target.id);
    else await deleteUserSessions(target.id, req.sessionHash);
    res.json({ ok: true });
  }));

  r.delete('/users/:id', wrap(async (req, res) => {
    const target = await findUser(req.params.id);
    if (target.id === req.user.id) throw new HttpError(400, 'Không thể xóa tài khoản của chính mình.');
    if (target.role === 'admin' && target.status === 'active' && (await activeAdminCount()) <= 1) {
      throw new HttpError(400, 'Phải còn ít nhất một quản trị viên.');
    }
    await query('DELETE FROM users WHERE id = ?', [target.id]);
    res.json({ ok: true });
  }));

  return r;
}
