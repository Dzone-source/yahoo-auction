// Nạp tiền vào ví bằng chuyển khoản VietQR (khách gửi yêu cầu, quản trị viên duyệt) và hóa đơn đơn thắng.
import { createNotification, notifyAdmins } from './notify.js';
import express from 'express';
import { query, one, withTransaction, getSettings } from './db.js';
import { HttpError, requireUser, requireAdmin } from './auth.js';
import { changeBalance, payFromWallet, publicBid, invoiceOf } from './bids.js';
import { vietQrSvg, vietQrImageUrl, cleanContent } from './vietqr.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const MAX_TOPUP = 1_000_000_000;
const MAX_PENDING_PER_USER = 5;

/** Nội dung chuyển khoản của khách: tiền tố (nếu có) + mã khách hàng (ID). */
export const transferContent = (settings, userId) => cleanContent(`${settings.topupContentPrefix || ''}${userId}`);

function bankInfo(s) {
  return { bin: s.bank.bin, name: s.bank.name, account: s.bank.account, accountName: s.bank.accountName };
}

function publicTopup(t) {
  return {
    id: t.id,
    amountVnd: Number(t.amount_vnd),
    creditedVnd: t.credited_vnd === null ? null : Number(t.credited_vnd),
    transferContent: t.transfer_content,
    status: t.status,
    customerNote: t.customer_note,
    adminNote: t.admin_note,
    createdAt: iso(t.created_at),
    processedAt: iso(t.processed_at),
    user: t.user_email ? { id: t.user_id, email: t.user_email, name: t.user_name, balanceVnd: Number(t.user_balance) } : undefined,
  };
}

function parseVnd(v, min) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > MAX_TOPUP) {
    throw new HttpError(400, `Số tiền phải là số nguyên từ ${min.toLocaleString('vi-VN')} ₫ trở lên.`);
  }
  return n;
}

// ---- Khách: /api/topups ---------------------------------------------------------------

export function topupsRouter() {
  const r = express.Router();
  r.use(requireUser);

  r.get('/', wrap(async (req, res) => {
    const s = await getSettings();
    const rows = await query('SELECT * FROM topup_requests WHERE user_id = ? ORDER BY id DESC LIMIT 50', [req.user.id]);
    res.json({
      requests: rows.map(publicTopup),
      bank: bankInfo(s),
      transferContent: transferContent(s, req.user.id),
      customerId: req.user.id,
      minVnd: s.topupMinVnd,
    });
  }));

  // Mã VietQR cho số tiền khách chọn (SVG).
  r.get('/qr', wrap(async (req, res) => {
    const s = await getSettings();
    const amount = parseVnd(req.query.amount, s.topupMinVnd);
    const content = transferContent(s, req.user.id);
    // Ảnh QR lấy từ VietQR (img.vietqr.io); mã tự tạo (cùng chuẩn) chỉ dùng dự phòng khi không tải được ảnh.
    const imageUrl = vietQrImageUrl({ bin: s.bank.bin, account: s.bank.account, amount, content, accountName: s.bank.accountName });
    const { svg, payload } = await vietQrSvg({ bin: s.bank.bin, account: s.bank.account, amount, content });
    res.json({ imageUrl, svg, payload, amountVnd: amount, transferContent: content, bank: bankInfo(s) });
  }));

  // Khách báo đã chuyển khoản -> tạo yêu cầu chờ duyệt.
  r.post('/', wrap(async (req, res) => {
    const s = await getSettings();
    const amount = parseVnd(req.body?.amountVnd, s.topupMinVnd);
    const note = String(req.body?.note ?? '').trim().slice(0, 255) || null;
    const pending = Number((await one("SELECT COUNT(*) AS n FROM topup_requests WHERE user_id = ? AND status = 'pending'", [req.user.id])).n);
    if (pending >= MAX_PENDING_PER_USER) {
      throw new HttpError(429, `Bạn đang có ${pending} yêu cầu chờ duyệt. Vui lòng đợi quản trị viên xử lý.`);
    }
    const ins = await query(
      `INSERT INTO topup_requests (user_id, amount_vnd, transfer_content, status, customer_note, created_at)
       VALUES (?, ?, ?, 'pending', ?, UTC_TIMESTAMP())`,
      [req.user.id, amount, transferContent(s, req.user.id), note],
    );
    const vndText = `${amount.toLocaleString('vi-VN')} ₫`;
    await notifyAdmins({
      type: 'admin_topup',
      title: `💰 Yêu cầu nạp tiền mới #${ins.insertId}: ${vndText}`,
      message: `${req.user.name} (${req.user.email}) báo đã chuyển ${vndText}, nội dung "${transferContent(s, req.user.id)}". Đối chiếu sao kê rồi duyệt.`,
      link: '/admin#finance',
    });
    res.status(201).json({ request: publicTopup(await one('SELECT * FROM topup_requests WHERE id = ?', [ins.insertId])) });
  }));

  r.post('/:id/cancel', wrap(async (req, res) => {
    const result = await query(
      "UPDATE topup_requests SET status = 'cancelled', processed_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND status = 'pending'",
      [Number(req.params.id), req.user.id],
    );
    if (!result.affectedRows) throw new HttpError(400, 'Chỉ hủy được yêu cầu đang chờ duyệt.');
    res.json({ ok: true });
  }));

  return r;
}

// ---- Quản trị: /api/admin/topups, /api/admin/invoices -------------------------------------

export function adminTopupsRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  r.get('/topups', wrap(async (req, res) => {
    const status = String(req.query.status || 'pending');
    const where = [];
    const params = [];
    if (['pending', 'approved', 'rejected', 'cancelled'].includes(status)) {
      where.push('t.status = ?');
      params.push(status);
    }
    const q = String(req.query.q || '').trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      where.push('(u.email LIKE ? OR u.name LIKE ? OR t.transfer_content LIKE ? OR CAST(u.id AS CHAR) = ?)');
      params.push(like, like, like, q);
    }
    const rows = await query(
      `SELECT t.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone, u.balance_vnd AS user_balance
       FROM topup_requests t JOIN users u ON u.id = t.user_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY ${status === 'pending' ? 't.id ASC' : 't.id DESC'} LIMIT 200`,
      params,
    );
    const counts = Object.fromEntries((await query('SELECT status, COUNT(*) AS n FROM topup_requests GROUP BY status')).map((c) => [c.status, Number(c.n)]));
    res.json({ requests: rows.map(publicTopup), counts });
  }));

  // Duyệt: cộng tiền vào ví (có thể sửa số tiền thực nhận).
  r.post('/topups/:id/approve', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const adminNote = String(req.body?.adminNote ?? '').trim().slice(0, 255) || null;
    const result = await withTransaction(async (c) => {
      const t = await c.one('SELECT * FROM topup_requests WHERE id = ? FOR UPDATE', [id]);
      if (!t) throw new HttpError(404, 'Không tìm thấy yêu cầu.');
      if (t.status !== 'pending') throw new HttpError(409, 'Yêu cầu này đã được xử lý.');
      const amount = req.body?.amountVnd !== undefined && req.body.amountVnd !== '' ? parseVnd(req.body.amountVnd, 1) : Number(t.amount_vnd);
      await changeBalance(c, t.user_id, amount, 'topup', { note: `Nạp tiền #${t.id} (CK "${t.transfer_content}")${adminNote ? ` – ${adminNote}` : ''}`.slice(0, 255), by: req.user.id });
      await c.q(
        "UPDATE topup_requests SET status = 'approved', credited_vnd = ?, admin_note = ?, processed_at = UTC_TIMESTAMP(), processed_by = ? WHERE id = ?",
        [amount, adminNote, req.user.id, id],
      );
      return c.one('SELECT t.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone, u.balance_vnd AS user_balance FROM topup_requests t JOIN users u ON u.id = t.user_id WHERE t.id = ?', [id]);
    });
    const credited = Number(result.credited_vnd);
    await createNotification(result.user_id, {
      type: 'topup',
      title: `✅ Đã nạp ${credited.toLocaleString('vi-VN')} ₫ vào ví`,
      message: `Yêu cầu nạp tiền #${id} đã được duyệt. Số dư hiện tại: ${Number(result.user_balance).toLocaleString('vi-VN')} ₫.${adminNote ? ` Ghi chú: ${adminNote}` : ''}`,
      link: '/account#wallet',
    }).catch((err) => console.error('notify:', err.message));
    res.json({ request: publicTopup(result) });
  }));

  r.post('/topups/:id/reject', wrap(async (req, res) => {
    const adminNote = String(req.body?.adminNote ?? '').trim().slice(0, 255) || null;
    const result = await query(
      "UPDATE topup_requests SET status = 'rejected', admin_note = ?, processed_at = UTC_TIMESTAMP(), processed_by = ? WHERE id = ? AND status = 'pending'",
      [adminNote, req.user.id, Number(req.params.id)],
    );
    if (!result.affectedRows) throw new HttpError(409, 'Yêu cầu không còn chờ duyệt.');
    const t = await one('SELECT * FROM topup_requests WHERE id = ?', [Number(req.params.id)]);
    await createNotification(t.user_id, {
      type: 'topup',
      title: `❌ Yêu cầu nạp tiền #${t.id} chưa được duyệt`,
      message: `Chúng tôi chưa xác nhận được khoản chuyển ${Number(t.amount_vnd).toLocaleString('vi-VN')} ₫.${adminNote ? ` Lý do: ${adminNote}.` : ''} Vui lòng kiểm tra lại hoặc liên hệ chúng tôi.`,
      link: '/account#wallet',
    }).catch((err) => console.error('notify:', err.message));
    res.json({ ok: true });
  }));

  // Hóa đơn: đơn đã thắng (chưa/đã thanh toán).
  r.get('/invoices', wrap(async (req, res) => {
    const status = req.query.status === 'paid' ? 'completed' : req.query.status === 'forfeited' ? 'forfeited' : 'won';
    const rows = await query(
      `SELECT b.*, u.email AS user_email, u.name AS user_name, u.phone AS user_phone, u.balance_vnd AS user_balance
       FROM bid_requests b JOIN users u ON u.id = b.user_id WHERE b.status = ?
       ORDER BY b.updated_at ${status === 'won' ? 'ASC' : 'DESC'} LIMIT 300`,
      [status],
    );
    const invoices = rows.map((b) => ({ ...publicBid(b), userBalanceVnd: Number(b.user_balance) }));
    const totals = invoices.reduce((acc, b) => {
      acc.dueVnd += b.invoice?.dueVnd || 0;
      acc.totalVnd += b.invoice?.totalVnd || 0;
      return acc;
    }, { dueVnd: 0, totalVnd: 0 });
    const counts = Object.fromEntries((await query("SELECT status, COUNT(*) AS n FROM bid_requests WHERE status IN ('won','completed','forfeited') GROUP BY status")).map((c) => [c.status, Number(c.n)]));
    res.json({ invoices, totals, counts });
  }));

  // Thu tiền hóa đơn từ số dư ví của khách.
  r.post('/bids/:id/charge-wallet', wrap(async (req, res) => {
    const bid = await payFromWallet(Number(req.params.id), { by: req.user.id, expectedDueVnd: req.body?.expectedDueVnd ?? null });
    res.json({ bid: publicBid(bid), invoice: invoiceOf(bid) });
  }));

  return r;
}
