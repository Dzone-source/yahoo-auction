// Giao hàng sau khi khách thanh toán: giao tới địa chỉ khách nhập hoặc khách tự lấy tại kho.
// Kho hàng do admin quản lý. Admin cập nhật trạng thái giao (đang chuẩn bị, đã gửi + mã vận đơn, sẵn sàng lấy, đã giao).
import { maskDelivery, pickupRevealed } from './intlship.js';
import { cachedSettings } from './db.js';
import { addEvent } from './tracking.js';
import express from 'express';
import { query, one } from './db.js';
import { HttpError, requireUser, requireAdmin } from './auth.js';
import { createNotification } from './notify.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const iso = (d) => (d ? new Date(d).toISOString() : null);

export const DELIVERY_STATUSES = ['requested', 'processing', 'shipped', 'ready', 'delivered'];
export const DELIVERY_LABEL = {
  requested: 'Đã chọn – chờ xử lý',
  processing: 'Đang chuẩn bị hàng',
  shipped: 'Đã gửi hàng',
  ready: 'Sẵn sàng lấy tại kho',
  delivered: 'Đã giao / đã nhận',
};

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function publicWarehouse(w) {
  return { id: w.id, name: w.name, address: w.address, phone: w.phone, hours: w.hours, note: w.note, mapUrl: w.map_url, active: !!w.active };
}

/** Thông tin giao hàng gắn vào đơn (dùng trong publicBid). */
/** Hoàn thành đơn: ghi thời điểm, đánh dấu đã giao/nhận, bỏ sản phẩm khỏi giỏ hàng của khách, báo khách. */
export async function finishOrder(bid) {
  await query(
    `UPDATE bid_requests SET finished_at = UTC_TIMESTAMP(),
       delivery_status = IF(delivery_method IS NULL, delivery_status, 'delivered'), delivery_updated_at = UTC_TIMESTAMP()
     WHERE id = ? AND finished_at IS NULL`,
    [bid.id],
  );
  await query('DELETE FROM cart_items WHERE user_id = ? AND auction_id = ?', [bid.user_id, bid.auction_id]);
  await addEvent(bid.id, 'finished', 'Đơn hàng đã hoàn thành', 'Khách đã nhận hàng').catch(() => {});
  const name = (bid.title_vi || bid.title || '').slice(0, 80);
  await createNotification(bid.user_id, {
    type: 'delivery', bidId: bid.id, title: `✅ Đơn #${bid.id} đã hoàn thành`,
    message: `Đơn #${bid.id} "${name}" đã hoàn thành. Cảm ơn bạn đã sử dụng dịch vụ!`, link: '/orders',
  }).catch(() => {});
}

export function deliveryOf(r) {
  if (!r.delivery_method) return null;
  return {
    method: r.delivery_method,
    status: r.delivery_status,
    statusLabel: DELIVERY_LABEL[r.delivery_status] || r.delivery_status,
    name: r.delivery_name,
    phone: r.delivery_phone,
    address: r.delivery_address,
    warehouseId: r.delivery_warehouse_id,
    note: r.delivery_note,
    tracking: r.delivery_tracking,
    updatedAt: iso(r.delivery_updated_at),
    editable: r.delivery_status === 'requested',
  };
}

function cleanPhone(v) {
  const p = String(v ?? '').replace(/[\s.()-]/g, '');
  if (!/^(\+?84|0)\d{9,10}$/.test(p)) throw new HttpError(400, 'Số điện thoại không hợp lệ (ví dụ 0912345678).');
  return p;
}

// ---- Khách -------------------------------------------------------------------------------
export function deliveryRouter() {
  const r = express.Router();
  r.use(requireUser);

  // Kho đang hoạt động + địa chỉ giao gần nhất của khách (để điền sẵn).
  r.get('/options', wrap(async (req, res) => {
    const warehouses = await query('SELECT * FROM warehouses WHERE active = 1 ORDER BY sort, id');
    const last = await one(
      `SELECT delivery_name, delivery_phone, delivery_address FROM bid_requests
       WHERE user_id = ? AND delivery_method = 'ship' ORDER BY delivery_updated_at DESC LIMIT 1`,
      [req.user.id],
    );
    // Địa chỉ, điện thoại, bản đồ kho chỉ hiện cho khách sau khi thanh toán phí vận chuyển (nếu bật).
    const hide = (cachedSettings()?.intlPrepayRequired ?? true);
    res.json({
      warehouses: warehouses.map(publicWarehouse).map((w) => (hide ? { ...w, address: null, phone: null, mapUrl: null } : w)),
      lastAddress: last ? { name: last.delivery_name, phone: last.delivery_phone, address: last.delivery_address } : { name: req.user.name, phone: '', address: '' },
    });
  }));

  // Khách tự xác nhận đã nhận hàng (đơn giao tận nơi đã gửi) -> đơn hoàn thành, admin không phải bấm thêm.
  r.post('/:bidId/received', wrap(async (req, res) => {
    const bid = await one('SELECT * FROM bid_requests WHERE id = ? AND user_id = ?', [Number(req.params.bidId), req.user.id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (bid.finished_at) throw new HttpError(409, 'Đơn này đã hoàn thành.');
    if (bid.status !== 'completed' || bid.delivery_status !== 'shipped') throw new HttpError(400, 'Chỉ xác nhận được khi đơn đang được giao tới bạn.');
    await finishOrder(bid);
    res.json({ ok: true });
  }));

  // Chọn / đổi cách nhận hàng cho đơn đã thanh toán.
  r.put('/:bidId', wrap(async (req, res) => {
    const bid = await one('SELECT * FROM bid_requests WHERE id = ? AND user_id = ?', [Number(req.params.bidId), req.user.id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (bid.status !== 'completed') throw new HttpError(400, 'Chỉ chọn cách nhận hàng sau khi đơn đã được thanh toán.');
    if (bid.delivery_status && bid.delivery_status !== 'requested') {
      throw new HttpError(409, 'Đơn đang được xử lý giao hàng, không đổi được nữa. Vui lòng liên hệ chúng tôi.');
    }
    const b = req.body || {};
    const note = text(b.note, 500) || null;
    let fields;
    if (b.method === 'ship') {
      const name = text(b.name, 100);
      const address = text(b.address, 500);
      if (name.length < 2) throw new HttpError(400, 'Vui lòng nhập tên người nhận.');
      if (address.length < 10) throw new HttpError(400, 'Vui lòng nhập địa chỉ nhận hàng đầy đủ (số nhà, đường, phường/xã, quận/huyện, tỉnh/thành).');
      fields = { delivery_method: 'ship', delivery_name: name, delivery_phone: cleanPhone(b.phone), delivery_address: address, delivery_warehouse_id: null };
    } else if (b.method === 'pickup') {
      const w = await one('SELECT * FROM warehouses WHERE id = ? AND active = 1', [Number(b.warehouseId)]);
      if (!w) throw new HttpError(400, 'Vui lòng chọn kho nhận hàng.');
      fields = {
        delivery_method: 'pickup',
        delivery_name: text(b.name, 100) || req.user.name,
        delivery_phone: b.phone ? cleanPhone(b.phone) : null,
        // Lưu bản sao tên + địa chỉ kho tại thời điểm chọn.
        delivery_address: `${w.name} – ${w.address}`.slice(0, 500),
        delivery_warehouse_id: w.id,
      };
    } else {
      throw new HttpError(400, 'Hãy chọn giao tận nơi hoặc nhận tại kho.');
    }
    const cols = Object.keys(fields);
    await query(
      `UPDATE bid_requests SET ${cols.map((c) => `${c} = ?`).join(', ')}, delivery_note = ?, delivery_status = 'requested',
         delivery_updated_at = UTC_TIMESTAMP() WHERE id = ?`,
      [...cols.map((c) => fields[c]), note, bid.id],
    );
    const updated = await one('SELECT * FROM bid_requests WHERE id = ?', [bid.id]);
    res.json({ delivery: maskDelivery(deliveryOf(updated), updated) });
  }));

  return r;
}

// ---- Admin -------------------------------------------------------------------------------
export function deliveryAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  r.get('/warehouses', wrap(async (_req, res) => {
    const rows = await query('SELECT * FROM warehouses ORDER BY sort, id');
    res.json({ warehouses: rows.map(publicWarehouse) });
  }));

  const readWarehouse = (b) => {
    const w = {
      name: text(b.name, 100), address: text(b.address, 500), phone: text(b.phone, 30) || null,
      hours: text(b.hours, 200) || null, note: text(b.note, 500) || null, map_url: text(b.mapUrl, 500) || null,
      active: b.active === false ? 0 : 1, sort: Number.isInteger(Number(b.sort)) ? Number(b.sort) : 0,
    };
    if (w.name.length < 2) throw new HttpError(400, 'Vui lòng nhập tên kho.');
    if (w.address.length < 10) throw new HttpError(400, 'Vui lòng nhập địa chỉ kho đầy đủ.');
    if (w.map_url && !/^https?:\/\//i.test(w.map_url)) throw new HttpError(400, 'Link bản đồ phải bắt đầu bằng http(s)://');
    return w;
  };

  r.post('/warehouses', wrap(async (req, res) => {
    const w = readWarehouse(req.body || {});
    const ins = await query(
      'INSERT INTO warehouses (name, address, phone, hours, note, map_url, active, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())',
      [w.name, w.address, w.phone, w.hours, w.note, w.map_url, w.active, w.sort],
    );
    res.status(201).json({ warehouse: publicWarehouse(await one('SELECT * FROM warehouses WHERE id = ?', [ins.insertId])) });
  }));

  r.put('/warehouses/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!(await one('SELECT id FROM warehouses WHERE id = ?', [id]))) throw new HttpError(404, 'Không tìm thấy kho.');
    const w = readWarehouse(req.body || {});
    await query('UPDATE warehouses SET name = ?, address = ?, phone = ?, hours = ?, note = ?, map_url = ?, active = ?, sort = ? WHERE id = ?',
      [w.name, w.address, w.phone, w.hours, w.note, w.map_url, w.active, w.sort, id]);
    res.json({ warehouse: publicWarehouse(await one('SELECT * FROM warehouses WHERE id = ?', [id])) });
  }));

  r.delete('/warehouses/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const used = await one("SELECT COUNT(*) AS n FROM bid_requests WHERE delivery_warehouse_id = ? AND delivery_status <> 'delivered'", [id]);
    if (Number(used.n) > 0) throw new HttpError(409, `Có ${used.n} đơn đang chờ nhận tại kho này. Hãy tắt kho thay vì xóa.`);
    await query('DELETE FROM warehouses WHERE id = ?', [id]);
    res.json({ ok: true });
  }));

  // Đánh dấu đơn đã hoàn thành (khách đã nhận hàng). Đơn phải đã thanh toán tiền hàng và (nếu có) phí ship.
  r.post('/bids/:id/finish', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (bid.status !== 'completed') throw new HttpError(400, 'Chỉ hoàn thành được đơn đã thanh toán tiền hàng.');
    if (bid.finished_at) throw new HttpError(409, 'Đơn này đã được đánh dấu hoàn thành.');
    if (bid.intl_fee_vnd !== null && !bid.intl_paid_at) {
      throw new HttpError(400, 'Khách chưa thanh toán phí vận chuyển Nhật–Việt. Bấm "Đã thu phí trực tiếp" nếu khách đã trả.');
    }
    await finishOrder(bid);
    res.json({ ok: true });
  }));

  // Cập nhật trạng thái giao hàng (+ mã vận đơn), báo cho khách.
  r.patch('/bids/:id/delivery', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const bid = await one('SELECT * FROM bid_requests WHERE id = ?', [id]);
    if (!bid) throw new HttpError(404, 'Không tìm thấy đơn.');
    if (!bid.delivery_method) throw new HttpError(400, 'Khách chưa chọn cách nhận hàng.');
    const status = String(req.body?.status || '');
    if (!DELIVERY_STATUSES.includes(status)) throw new HttpError(400, 'Trạng thái giao hàng không hợp lệ.');
    if (status === 'shipped' && bid.delivery_method !== 'ship') throw new HttpError(400, 'Đơn nhận tại kho: dùng "Sẵn sàng lấy tại kho".');
    if (status === 'ready' && bid.delivery_method !== 'pickup') throw new HttpError(400, 'Đơn giao tận nơi: dùng "Đã gửi hàng".');
    if (['ready', 'shipped', 'delivered'].includes(status) && !pickupRevealed(bid)) {
      throw new HttpError(400, 'Khách chưa thanh toán phí vận chuyển Nhật–Việt. Nhập phí (mục Hành trình) và chờ khách thanh toán, hoặc bấm "Đã thu phí" nếu khách trả trực tiếp.');
    }
    const tracking = req.body?.tracking !== undefined ? text(req.body.tracking, 120) || null : bid.delivery_tracking;
    await query('UPDATE bid_requests SET delivery_status = ?, delivery_tracking = ?, delivery_updated_at = UTC_TIMESTAMP() WHERE id = ?', [status, tracking, id]);
    if (status === 'delivered' && !bid.finished_at) {
      await finishOrder({ ...bid, delivery_status: 'delivered' });
      return res.json({ delivery: deliveryOf(await one('SELECT * FROM bid_requests WHERE id = ?', [id])) });
    }
    if (status !== bid.delivery_status && status !== 'requested') {
      await addEvent(id, `dl_${status}`, DELIVERY_LABEL[status], status === 'shipped' && tracking ? `Mã vận đơn: ${tracking}` : null).catch(() => {});
      const name = (bid.title_vi || bid.title || '').slice(0, 80);
      const msg = {
        processing: `Chúng tôi đang chuẩn bị hàng cho đơn #${id} "${name}".`,
        shipped: `Đơn #${id} "${name}" đã được gửi tới ${bid.delivery_address}.${tracking ? ` Mã vận đơn: ${tracking}.` : ''}`,
        ready: `Đơn #${id} "${name}" đã sẵn sàng. Mời bạn tới lấy tại ${bid.delivery_address}.`,
        delivered: `Đơn #${id} "${name}" đã giao/nhận xong. Cảm ơn bạn!`,
      }[status];
      await createNotification(bid.user_id, { type: 'delivery', bidId: id, title: `Đơn #${id}: ${DELIVERY_LABEL[status]}`, message: msg, link: '/orders' }).catch(() => {});
    }
    res.json({ delivery: deliveryOf(await one('SELECT * FROM bid_requests WHERE id = ?', [id])) });
  }));

  return r;
}
