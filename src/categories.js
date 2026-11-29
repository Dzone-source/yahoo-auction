// Cây danh mục giống Yahoo! Auctions, tên tiếng Việt dịch sẵn.
// - Danh mục cấp 1 cố định (TOP_CATEGORIES). Danh mục con, số lượng sản phẩm được học từ Yahoo (trang danh mục,
//   kết quả tìm kiếm, trang sản phẩm) và lưu vào bảng `categories`.
// - Tên tiếng Việt: admin sửa tay > từ điển dịch sẵn > dịch tự động trên máy chủ (nếu dịch được) > tên gốc.
import express from 'express';
import { query, one } from './db.js';
import { HttpError, requireAdmin } from './auth.js';
import { TOP_CATEGORIES, TOP_IDS, dictVi } from './category-names.js';
import { translateMany } from './translate.js';
import * as yahoo from './yahoo.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const CHILDREN_TTL_MS = 24 * 3600 * 1000;

// Bộ nhớ đệm id -> { ja, vi, parent } để gắn tên tiếng Việt nhanh mà không truy vấn mỗi lần.
const names = new Map();
let namesLoaded = false;
for (const c of TOP_CATEGORIES) names.set(String(c.id), { ja: c.ja, vi: c.vi, parent: null });

async function loadNames() {
  if (namesLoaded) return;
  const rows = await query('SELECT id, parent_id, name_ja, name_vi FROM categories');
  for (const r of rows) {
    const id = String(r.id);
    const top = TOP_CATEGORIES.find((c) => String(c.id) === id);
    names.set(id, { ja: r.name_ja, vi: r.name_vi || top?.vi || dictVi(r.name_ja), parent: r.parent_id ? String(r.parent_id) : null });
  }
  namesLoaded = true;
}

export function categoryVi(id, ja) {
  const n = names.get(String(id));
  return n?.vi || dictVi(ja) || null;
}

/**
 * Ghi nhận danh mục thấy được từ Yahoo (tên gốc, cha, số lượng). Điền tên tiếng Việt từ từ điển nếu chưa có.
 * list: [{ id, name, count?, isLeaf? }]
 */
export async function learnCategories(list, parentId = undefined) {
  await loadNames();
  const rows = (list || []).filter((c) => c && c.id && String(c.id) !== '0' && c.name);
  for (const c of rows) {
    const id = String(c.id);
    const vi = TOP_CATEGORIES.find((t) => String(t.id) === id)?.vi || dictVi(c.name);
    const parent = parentId === undefined ? undefined : parentId ? String(parentId) : null;
    await query(
      `INSERT INTO categories (id, parent_id, name_ja, name_vi, item_count, is_leaf, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE
         name_ja = VALUES(name_ja),
         parent_id = COALESCE(VALUES(parent_id), parent_id),
         name_vi = IF(vi_manual = 1 OR name_vi IS NOT NULL, name_vi, VALUES(name_vi)),
         item_count = COALESCE(VALUES(item_count), item_count),
         is_leaf = VALUES(is_leaf) OR is_leaf,
         updated_at = UTC_TIMESTAMP()`,
      [id, parent ?? null, String(c.name).slice(0, 200), vi, c.count ?? null, c.isLeaf ? 1 : 0],
    );
    const prev = names.get(id);
    names.set(id, { ja: c.name, vi: prev?.vi || vi, parent: parent ?? prev?.parent ?? null });
  }
}

/** Ghi nhận đường dẫn cha -> con (mỗi phần tử là cha của phần tử sau). */
export async function learnPath(path) {
  const list = (path || []).filter((c) => String(c.id) !== '0');
  for (let i = 0; i < list.length; i++) await learnCategories([list[i]], i === 0 ? null : list[i - 1].id);
}

/** Thử dịch tự động các tên chưa có tiếng Việt (máy chủ có thể bị Google chặn: khi đó để trống, trình duyệt sẽ dịch). */
let translating = false;
export async function translatePending(limit = 200) {
  if (translating) return 0;
  translating = true;
  try {
    const rows = await query(`SELECT id, name_ja FROM categories WHERE name_vi IS NULL LIMIT ${Math.max(1, Math.min(500, Number(limit) || 200))}`);
    if (!rows.length) return 0;
    const { texts } = await translateMany(rows.map((r) => r.name_ja));
    let n = 0;
    for (let i = 0; i < rows.length; i++) {
      const vi = texts[i] && texts[i] !== rows[i].name_ja ? texts[i].slice(0, 200) : null;
      if (!vi) continue;
      await query('UPDATE categories SET name_vi = ? WHERE id = ? AND name_vi IS NULL AND vi_manual = 0', [vi, rows[i].id]);
      const c = names.get(String(rows[i].id));
      if (c) c.vi = vi;
      n++;
    }
    return n;
  } catch {
    return 0;
  } finally {
    translating = false;
  }
}

/** Tải danh mục con của một danh mục từ Yahoo và lưu lại. */
export async function refreshChildren(id) {
  const data = await yahoo.search({ category: String(id) });
  await learnPath(data.categoryPath);
  if (data.currentCategory && String(data.currentCategory.id) !== '0') {
    await learnCategories([{ ...data.currentCategory, count: data.currentCategory.count ?? data.total }]);
  }
  await learnCategories(data.categories, id);
  await query('UPDATE categories SET children_at = UTC_TIMESTAMP() WHERE id = ?', [String(id)]);
  return data.categories.length;
}

// Làm mới danh mục con của các danh mục cấp 1 (chạy nền, lần lượt, chậm rãi).
let refreshing = null;
export function refreshTopCategories({ force = false, delayMs = 1500 } = {}) {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    await loadNames();
    let ok = 0;
    for (const top of TOP_CATEGORIES) {
      const row = await one('SELECT children_at FROM categories WHERE id = ?', [top.id]);
      const fresh = row?.children_at && Date.now() - new Date(row.children_at).getTime() < CHILDREN_TTL_MS;
      if (fresh && !force) continue;
      try {
        await refreshChildren(top.id);
        ok++;
      } catch (err) {
        console.error(`categories: không tải được danh mục ${top.id}: ${err.message}`);
      }
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    }
    await translatePending();
    return ok;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export function startCategoryRefresher() {
  const run = () => refreshTopCategories().catch((err) => console.error('categories:', err.message));
  setTimeout(run, 5000).unref?.();
  setInterval(run, 6 * 3600 * 1000).unref?.();
}

/** Cây danh mục: cấp 1 + danh mục con (tên tiếng Việt). */
export async function categoryTree() {
  await loadNames();
  const ids = TOP_CATEGORIES.map((c) => c.id);
  const marks = ids.map(() => '?').join(',');
  const rows = await query(`SELECT * FROM categories WHERE parent_id IN (${marks}) ORDER BY item_count IS NULL, item_count DESC, id`, ids);
  const counts = new Map((await query(`SELECT id, item_count FROM categories WHERE id IN (${marks})`, ids))
    .map((r) => [String(r.id), r.item_count]));
  return TOP_CATEGORIES.map((c) => ({
    id: c.id,
    name: c.vi,
    ja: c.ja,
    icon: c.icon,
    count: counts.get(String(c.id)) ?? null,
    children: rows
      .filter((r) => String(r.parent_id) === String(c.id))
      .map((r) => ({ id: Number(r.id), name: r.name_vi || dictVi(r.name_ja) || r.name_ja, ja: r.name_ja, count: r.item_count, isLeaf: !!r.is_leaf })),
  }));
}

// ---- Gắn tên tiếng Việt vào kết quả tìm kiếm / sản phẩm ------------------------------------
export async function localizeSearch(result) {
  await loadNames();
  await learnPath(result.categoryPath);
  const parent = result.currentCategory && String(result.currentCategory.id) !== '0' ? result.currentCategory.id : null;
  await learnCategories(result.categories, parent === null ? undefined : parent);
  for (const c of result.categories) c.nameVi = categoryVi(c.id, c.name);
  if (result.currentCategory) result.currentCategory.nameVi = categoryVi(result.currentCategory.id, result.currentCategory.name);
  result.categoryPath = (result.categoryPath || []).map((c) => ({ ...c, nameVi: categoryVi(c.id, c.name) }));
  return result;
}

export async function localizeItemPath(path) {
  await loadNames();
  await learnPath(path);
  return (path || []).map((c) => ({ ...c, nameVi: categoryVi(c.id, c.name) }));
}

// ---- API -----------------------------------------------------------------------------------
export function categoriesRouter() {
  const r = express.Router();
  r.get('/', wrap(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ categories: await categoryTree() });
  }));
  return r;
}

export function categoriesAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  r.get('/categories', wrap(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const where = [];
    const params = [];
    if (q) {
      where.push('(c.name_ja LIKE ? OR c.name_vi LIKE ? OR c.id = ?)');
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      params.push(like, like, /^\d+$/.test(q) ? q : -1);
    }
    if (req.query.untranslated === '1') where.push('c.name_vi IS NULL');
    if (req.query.parent) {
      where.push('c.parent_id = ?');
      params.push(String(req.query.parent));
    }
    const rows = await query(
      `SELECT c.*, p.name_vi AS parent_vi, p.name_ja AS parent_ja FROM categories c LEFT JOIN categories p ON p.id = c.parent_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.parent_id IS NOT NULL, c.parent_id, c.item_count IS NULL, c.item_count DESC LIMIT 300`,
      params,
    );
    const stats = await one('SELECT COUNT(*) AS total, SUM(name_vi IS NULL) AS untranslated FROM categories');
    res.json({
      categories: rows.map((c) => ({
        id: Number(c.id), parentId: c.parent_id ? Number(c.parent_id) : null, ja: c.name_ja, vi: c.name_vi, manual: !!c.vi_manual,
        count: c.item_count, parentName: c.parent_vi || c.parent_ja || null, top: TOP_IDS.has(String(c.id)),
      })),
      total: Number(stats.total), untranslated: Number(stats.untranslated || 0),
      tops: TOP_CATEGORIES.map((c) => ({ id: c.id, name: c.vi })),
    });
  }));

  r.put('/categories/:id', wrap(async (req, res) => {
    const id = String(req.params.id);
    if (!/^\d+$/.test(id)) throw new HttpError(400, 'Mã danh mục không hợp lệ.');
    const vi = String(req.body?.vi ?? '').trim().slice(0, 200);
    const row = await one('SELECT name_ja FROM categories WHERE id = ?', [id]);
    if (!row) throw new HttpError(404, 'Không tìm thấy danh mục.');
    // Để trống = bỏ tên sửa tay, dùng lại từ điển.
    const value = vi || dictVi(row.name_ja);
    await query('UPDATE categories SET name_vi = ?, vi_manual = ? WHERE id = ?', [value, vi ? 1 : 0, id]);
    const c = names.get(id);
    if (c) c.vi = value;
    res.json({ ok: true, vi: value });
  }));

  r.post('/categories/refresh', wrap(async (_req, res) => {
    refreshTopCategories({ force: true }).catch(() => {});
    res.json({ ok: true, message: 'Đang tải danh mục từ Yahoo (mất khoảng 1 phút).' });
  }));

  return r;
}
