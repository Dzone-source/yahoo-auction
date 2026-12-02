// Giỏ hàng: khách lưu sản phẩm Yahoo để xem lại / đặt giá sau.
// Khách chưa đăng nhập lưu trên trình duyệt; đăng nhập xong được gộp vào giỏ của tài khoản (/api/cart/merge).
import express from 'express';
import { query, one } from './db.js';
import { HttpError, requireUser } from './auth.js';
import { getItemCached, liveInfo } from './items.js';
import { parseAuctionId } from './yahoo.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const MAX_ITEMS = 200;

const toMysql = (isoStr) => (isoStr ? new Date(isoStr).toISOString().slice(0, 19).replace('T', ' ') : null);

export async function cartCount(userId) {
  return Number((await one('SELECT COUNT(*) AS n FROM cart_items WHERE user_id = ?', [userId])).n);
}

/** Thêm một sản phẩm (lấy tên, ảnh, giá từ Yahoo). Trả về true nếu mới thêm. */
export async function addItem(userId, auctionId) {
  if ((await cartCount(userId)) >= MAX_ITEMS) throw new HttpError(400, `Giỏ hàng tối đa ${MAX_ITEMS} sản phẩm. Hãy xóa bớt sản phẩm cũ.`);
  const exists = await one('SELECT id FROM cart_items WHERE user_id = ? AND auction_id = ?', [userId, auctionId]);
  if (exists) return false;
  const it = await getItemCached(auctionId);
  await query(
    `INSERT IGNORE INTO cart_items (user_id, auction_id, title, image_url, price_jpy, end_time, created_at)
     VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [userId, auctionId, String(it.title || '').slice(0, 500), it.images?.[0]?.thumb?.slice(0, 1000) || it.images?.[0]?.url?.slice(0, 1000) || null,
      Number(it.price) || 0, toMysql(it.endTime)],
  );
  return true;
}

export function cartRouter() {
  const r = express.Router();
  r.use(requireUser);

  // Danh sách giỏ hàng kèm giá hiện tại trên Yahoo (đồng bộ theo chu kỳ giá).
  r.get('/', wrap(async (req, res) => {
    const rows = await query('SELECT * FROM cart_items WHERE user_id = ? ORDER BY end_time IS NULL, end_time ASC, id DESC', [req.user.id]);
    const open = rows.filter((x) => !x.end_time || new Date(x.end_time).getTime() > Date.now() - 3600 * 1000);
    const live = await liveInfo(open.map((x) => x.auction_id));
    const items = [];
    for (const x of rows) {
      const l = live.get(x.auction_id);
      if (l && (l.price !== x.price_jpy || toMysql(l.endTime) !== toMysql(x.end_time))) {
        await query('UPDATE cart_items SET price_jpy = ?, end_time = ? WHERE id = ?', [l.price, toMysql(l.endTime), x.id]);
      }
      items.push({
        auctionId: x.auction_id, title: x.title, image: x.image_url, addedAt: iso(x.created_at),
        price: l?.price ?? x.price_jpy, priceTaxIn: l?.priceTaxIn ?? null, taxPercent: l?.taxPercent ?? 0, bids: l?.bids ?? null, buyNowPrice: l?.buyNowPrice ?? null,
        endTime: l?.endTime ?? iso(x.end_time), status: l?.status ?? null,
        ended: (l?.status && l.status !== 'open') || (x.end_time && new Date(l?.endTime || x.end_time).getTime() <= Date.now()),
      });
    }
    res.json({ items });
  }));

  r.get('/ids', wrap(async (req, res) => {
    const rows = await query('SELECT auction_id FROM cart_items WHERE user_id = ?', [req.user.id]);
    res.json({ ids: rows.map((x) => x.auction_id) });
  }));

  r.post('/', wrap(async (req, res) => {
    const id = parseAuctionId(String(req.body?.auctionId || ''));
    if (!id) throw new HttpError(400, 'Mã sản phẩm không hợp lệ.');
    const added = await addItem(req.user.id, id);
    res.status(added ? 201 : 200).json({ ok: true, added, count: await cartCount(req.user.id) });
  }));

  r.delete('/:auctionId', wrap(async (req, res) => {
    await query('DELETE FROM cart_items WHERE user_id = ? AND auction_id = ?', [req.user.id, String(req.params.auctionId)]);
    res.json({ ok: true, count: await cartCount(req.user.id) });
  }));

  // Gộp giỏ hàng lưu trên trình duyệt (lúc chưa đăng nhập) vào tài khoản.
  r.post('/merge', wrap(async (req, res) => {
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).slice(0, 50).map((x) => parseAuctionId(String(x))).filter(Boolean))];
    let added = 0;
    for (const id of ids) {
      try {
        if (await addItem(req.user.id, id)) added++;
      } catch {
        /* sản phẩm không còn / giỏ đầy: bỏ qua */
      }
    }
    res.json({ ok: true, added, count: await cartCount(req.user.id) });
  }));

  return r;
}
