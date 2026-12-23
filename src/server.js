import { userTier, tierConfig } from './tiers.js';
import { shippingRatesRouter, intlCustomerRouter, intlAdminRouter } from './intlship.js';
import { cartRouter, cartCount } from './cart.js';
import { pushRouter } from './push.js';
import { journeyRouter, journeyAdminRouter, startTrackingPoller } from './tracking.js';
import { deliveryRouter, deliveryAdminRouter } from './delivery.js';
import { termsRouter, termsAdminRouter, currentTermsVersion } from './terms.js';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { TTLCache } from './cache.js';
import * as yahoo from './yahoo.js';
import { translateMany, providerOrder } from './translate.js';
import { initDb, getSettings, query, closeDb } from './db.js';
import { authRouter, loadUser, csrfGuard, rateLimit, ensureAdminFromEnv, publicUser, HttpError, verifyEmailHandler } from './auth.js';
import { emailAdminRouter } from './mailer.js';
import { adminRouter } from './admin.js';
import { getItemCached, getShippingCached, liveInfo, PRICE_SYNC_MS } from './items.js';
import { bidsRouter, adminBidsRouter, changeBalance } from './bids.js';
import { autoBidAdminRouter, startAutoBidWorker } from './autobid.js';
import { topupsRouter, adminTopupsRouter } from './topups.js';
import { notificationsRouter, startOutbidMonitor, openOrderCount } from './notify.js';
import { backupAdminRouter, startBackupScheduler } from './backup.js';
import { startRetentionScheduler } from './retention.js';
import { telegramAdminRouter } from './telegram.js';
import { rateAutoAdminRouter, startRateScheduler } from './fxrate.js';
import { startPaymentDeadlineChecker } from './paydeadline.js';
import { startAutoWinChecker } from './autowin.js';
import { processRouter, processAdminRouter, processConfig } from './process.js';
import { pagesRouter, landingHtml, LANDING_SLUGS } from './landing.js';
import { remoteLoginRouter } from './remote-login.js';
import { yahooConnectPublicRouter, yahooConnectAdminRouter } from './yahoo-connect.js';
import { securityHeaders, pageMeta, renderHead, baseUrl, robotsTxt, sitemapXml, homeHtml } from './seo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const searchCache = new TTLCache({ ttlMs: PRICE_SYNC_MS, max: 300 });

// Dải IP của Cloudflare (https://www.cloudflare.com/ips/): khi website đứng sau Cloudflare, tin header
// X-Forwarded-For từ các IP này để lấy đúng IP thật của khách (giới hạn số lần thử tính theo từng khách).
export const CLOUDFLARE_IPS = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

const IMAGE_HOSTS = /(^|\.)(yimg\.jp|yahoo\.co\.jp|yahoo\.net)$/i;
const MAX_TRANSLATE_CHARS = 30000;

// Gắn ?v=<mã băm nội dung> vào các file /xxx.js và /xxx.css trong HTML để trình duyệt luôn tải bản mới
// sau khi cập nhật. Kết quả được tính một lần cho mỗi trang (file không đổi khi đang chạy).
const htmlCache = new Map();
function versionedHtml(name) {
  if (htmlCache.has(name)) return htmlCache.get(name);
  const html = fs
    .readFileSync(path.join(PUBLIC_DIR, name), 'utf8')
    .replace(/(src|href)="\/([\w.-]+\.(?:js|css))"/g, (m, attr, file) => {
      const full = path.join(PUBLIC_DIR, file);
      if (!fs.existsSync(full)) return m;
      const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 10);
      return `${attr}="/${file}?v=${hash}"`;
    });
  if (process.env.NODE_ENV === 'production') htmlCache.set(name, html);
  return html;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Tin header X-Forwarded-* từ proxy nội bộ (Caddy/Nginx) để biết IP thật và HTTPS.
  app.set('trust proxy', process.env.TRUST_PROXY ?? ['loopback', 'uniquelocal', ...CLOUDFLARE_IPS]);
  app.use(securityHeaders);
  app.use(express.json({ limit: '200kb' }));

  app.get('/robots.txt', (req, res) => res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(robotsTxt(req)));
  app.get('/sitemap.xml', (req, res) => res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(sitemapXml(req)));

  app.get('/healthz', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false, error: 'database' });
    }
  });

  // Tiện ích Chrome gửi đăng nhập Yahoo: xác thực bằng mã kết nối dùng một lần (không dùng cookie website),
  // nên đặt trước lớp chống CSRF (yêu cầu đến từ chrome-extension://).
  app.use('/api/yahoo-connect', yahooConnectPublicRouter());
  app.use('/api', csrfGuard);
  // Giới hạn tần suất chung theo IP (chống dò quét / lạm dụng); dịch máy chủ và tìm kiếm Yahoo chặt hơn.
  app.use('/api', rateLimit({ windowMs: 60 * 1000, max: Number(process.env.API_RATE_LIMIT) || 300, message: 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.' }));
  app.use(['/api/translate', '/api/search'], rateLimit({ windowMs: 60 * 1000, max: Number(process.env.SEARCH_RATE_LIMIT) || 60, message: 'Bạn tìm kiếm quá nhanh, vui lòng thử lại sau 1 phút.' }));
  app.use('/img', rateLimit({ windowMs: 60 * 1000, max: Number(process.env.IMG_RATE_LIMIT) || 600, message: 'Quá nhiều yêu cầu ảnh.' }));
  app.use(loadUser);
  app.use('/api/auth', authRouter());
  app.use('/api/admin', adminRouter());
  app.use('/api/bids', bidsRouter());
  app.use('/api/admin', adminBidsRouter());
  app.use('/api/admin', autoBidAdminRouter());
  app.use('/api/admin', remoteLoginRouter());
  app.use('/api/admin', yahooConnectAdminRouter());
  app.use('/api/topups', topupsRouter());
  app.use('/api/notifications', notificationsRouter());
  app.use('/api/push', pushRouter());
  app.use('/api/cart', cartRouter());
  app.use('/api/shipping-rates', shippingRatesRouter());
  app.use('/api/intl', intlCustomerRouter(changeBalance));
  app.use('/api/admin', intlAdminRouter());
  app.use('/api/admin', emailAdminRouter());
  app.use('/api/admin', termsAdminRouter());
  app.use('/api/admin', deliveryAdminRouter());
  app.use('/api/admin', journeyAdminRouter());
  app.use('/api/journey', journeyRouter());
  app.use('/api/delivery', deliveryRouter());
  app.use('/api/terms', termsRouter());
  app.get('/verify-email', verifyEmailHandler);
  app.use('/api/admin', adminTopupsRouter());
  app.use('/api/admin', backupAdminRouter());
  app.use('/api/admin', telegramAdminRouter());
  app.use('/api/admin', rateAutoAdminRouter());
  app.use('/api/process', processRouter());
  app.use('/api/pages', pagesRouter());
  app.use('/api/admin', processAdminRouter());

  app.get('/api/config', async (req, res, next) => {
    try {
      const s = await getSettings();
      const tier = req.user ? await userTier(req.user, s) : null;
      res.json({
        jpyToVnd: s.jpyToVnd,
        jpyToVndUpdatedAt: s.jpyToVndUpdatedAt,
        allowRegistration: s.allowRegistration,
        requireLogin: s.requireLogin,
        requireLoginItem: s.requireLoginItem,
        bidsEnabled: s.bidsEnabled,
        fleamaEnabled: s.fleamaEnabled,
        emailVerifyRequired: s.emailVerifyRequired,
        bidDepositVnd: s.bidDepositVnd,
        bidMinBalanceVnd: s.bidMinBalanceVnd,
        paymentDeadlineDays: s.paymentDeadlineDays,
        orderRetentionDays: s.orderRetentionDays,
        bidFeePercent: tier ? tier.feePercent : s.bidFeePercent,
        bidFeeFixedVnd: tier ? tier.feeFixedVnd : s.bidFeeFixedVnd,
        tiers: tierConfig(s),
        termsVersion: await currentTermsVersion(),
        shipDestPref: s.shipDestPref,
        zaloPhone: s.zaloPhone,
        process: (({ popupEnabled, hours }) => ({ popupEnabled, hours }))(processConfig(s)),
        translateProviders: providerOrder().map((p) => p.name),
        user: req.user ? { ...publicUser(req.user), tier, cartCount: await cartCount(req.user.id), openOrders: await openOrderCount(req.user.id) } : null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Nếu quản trị viên bật "Yêu cầu đăng nhập", chặn các API xem dữ liệu với khách.
  const gate = async (req, _res, next) => {
    try {
      if (!req.user) {
        const s = await getSettings();
        if (s.requireLogin) return next(new HttpError(401, 'Vui lòng đăng nhập để xem nội dung.'));
        // Chi tiết sản phẩm chỉ cho thành viên; khách được xem bản xem trước (ảnh, tên, giá) để mời đăng ký.
        const itemApi = req.baseUrl === '/api/item';
        if (itemApi && s.requireLoginItem && !(req.method === 'GET' && req.query.preview === '1' && /^\/[^/]+$/.test(req.path))) {
          return next(new HttpError(401, 'Vui lòng đăng ký tài khoản (miễn phí) để xem chi tiết sản phẩm.', 'login_required'));
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
  app.use(['/api/search', '/api/item', '/api/translate', '/img'], gate);

  // Tìm kiếm sản phẩm. Tham số: q, page, sort, condition, type, min, max, category,
  // translate (1/0: dịch tiêu đề), qvi (1: dịch từ khóa tiếng Việt sang tiếng Nhật).
  app.get('/api/search', async (req, res, next) => {
    try {
      const one = (v) => (Array.isArray(v) ? v[0] : v);
      const q = String(one(req.query.q) ?? '');
      const [page, sort, condition, type, min, max, category] = ['page', 'sort', 'condition', 'type', 'min', 'max', 'category']
        .map((k) => one(req.query[k]));
      const market = one(req.query.market) === 'fm' ? 'fm' : undefined; // nhánh 2: Yahoo!フリマ
      const wantTranslate = req.query.translate === '1'; // mặc định không dịch: trình duyệt của khách tự dịch bằng Google

      // Người dùng dán link/mã sản phẩm vào ô tìm kiếm -> chuyển thẳng tới trang sản phẩm.
      const directId = /auction\/|aID=|paypayfleamarket|^fm-/i.test(q) || /^[a-z]?\d{9,11}$/i.test(q.trim()) ? yahoo.parseAuctionId(q) : null;
      const fleamaOn = (await getSettings()).fleamaEnabled;
      if (market === 'fm' && !fleamaOn) return res.status(404).json({ error: 'Yahoo!フリマ đang tạm ẩn.' });
      if (directId?.startsWith('fm-') && !fleamaOn) return res.status(404).json({ error: 'Hiện chưa hỗ trợ sản phẩm Yahoo!フリマ.' });
      if (directId) return res.json({ redirect: `/item/${directId}` });

      let query = q.trim();
      let queryJa = null;
      let queryJaBy = null;
      // Từ khóa tiếng Nhật do trình duyệt của khách dịch sẵn (Google Dịch) hoặc khách tự sửa.
      const qja = String(one(req.query.qja) ?? '').trim().slice(0, 200);
      if (qja) {
        queryJa = qja;
        query = qja;
        queryJaBy = 'browser';
      } else if (req.query.qvi === '1' && query && !/[぀-ヿ㐀-鿿]/.test(query)) {
        const { texts } = await translateMany([query], { from: 'vi', to: 'ja' });
        if (texts[0]) {
          queryJa = texts[0];
          query = queryJa;
          queryJaBy = 'server';
        }
      }

      if (!query && !category) return res.status(400).json({ error: 'Hãy nhập từ khóa tìm kiếm.' });

      const params = market ? { market, q: query, page, sort, condition, min, max, category } : { q: query, page, sort, condition, type, min, max, category };
      const key = JSON.stringify(params);
      const data = await searchCache.wrap(key, () => yahoo.search(params));
      const result = {
        ...data,
        query,
        queryJa,
        queryJaBy,
        page: Math.max(1, parseInt(page, 10) || 1),
        items: data.items.map((it) => ({ ...it, titleVi: null })),
        categories: data.categories.map((c) => ({ ...c, nameVi: null })),
        translation: null,
      };

      if (wantTranslate) {
        const texts = [
          ...result.items.map((it) => it.title),
          ...result.categories.map((c) => c.name),
          result.currentCategory?.name || '',
        ];
        const tr = await translateMany(texts);
        const n = result.items.length;
        result.items.forEach((it, i) => (it.titleVi = tr.texts[i]));
        result.categories.forEach((c, i) => (c.nameVi = tr.texts[n + i]));
        if (result.currentCategory) result.currentCategory.nameVi = tr.texts[texts.length - 1];
        result.translation = { provider: tr.provider, error: tr.error };
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Giá hiện tại (trang sản phẩm tự gọi mỗi phút để đồng bộ giá, lượt đấu, giờ kết thúc).
  app.get('/api/item/:id/live', async (req, res, next) => {
    try {
      const id = yahoo.parseAuctionId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Mã sản phẩm không hợp lệ.' });
      const live = (await liveInfo([id])).get(id);
      if (!live) return res.status(404).json({ error: 'Không đọc được giá hiện tại.' });
      res.set('Cache-Control', 'no-store');
      // Trang sản phẩm: luôn theo nhịp thường (đồng bộ 30 giây chỉ dành cho trang Đơn của khách).
      res.json({ ...live, syncMs: PRICE_SYNC_MS });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/item/:id', async (req, res, next) => {
    try {
      const id = yahoo.parseAuctionId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Mã sản phẩm không hợp lệ.' });
      if (req.query.preview === '1' && !req.user) {
        const it = await getItemCached(id);
        return res.json({
          preview: true, id: it.id, title: it.title, image: it.images?.[0]?.url || null, price: it.price, taxPercent: it.taxPercent ?? 0,
          buyNowPrice: it.buyNowPrice || null, bids: it.bids, endTime: it.endTime, status: it.status,
        });
      }
      const item = structuredClone(await getItemCached(id));
      item.shipping = await getShippingCached(item, (await getSettings()).shipDestPref).catch(() => null);
      item.vi = null;
      item.translation = null;

      if (req.query.translate === '1') {
        const fields = [
          item.title,
          item.productName || '',
          item.conditionVi ? '' : item.condition || '',
          item.shipSchedule || '',
          item.brand || '',
          item.seller.location || '',
          ...item.shippingMethods,
          ...item.categoryPath.map((c) => c.name),
        ];
        const [short, desc] = await Promise.all([
          translateMany(fields),
          translateMany([item.descriptionText]),
        ]);
        const t = short.texts;
        let k = 6;
        item.vi = {
          title: t[0],
          productName: t[1] || null,
          condition: item.conditionVi || t[2] || null,
          shipSchedule: t[3] || null,
          brand: t[4] || null,
          location: t[5] || null,
          shippingMethods: item.shippingMethods.map(() => t[k++]),
          categoryPath: item.categoryPath.map(() => t[k++]),
          description: desc.texts[0],
        };
        item.translation = {
          provider: desc.provider || short.provider,
          error: short.error || desc.error,
        };
      }
      res.json(item);
    } catch (err) {
      next(err);
    }
  });

  // Dịch theo yêu cầu: { texts: string[], from?, to? }
  app.post('/api/translate', async (req, res, next) => {
    try {
      const { texts, from = 'ja', to = 'vi' } = req.body || {};
      if (!Array.isArray(texts) || texts.some((t) => typeof t !== 'string')) {
        return res.status(400).json({ error: '"texts" phải là mảng chuỗi.' });
      }
      const total = texts.reduce((n, t) => n + t.length, 0);
      if (texts.length > 200 || total > MAX_TRANSLATE_CHARS) {
        return res.status(413).json({ error: 'Văn bản quá dài.' });
      }
      const langs = /^(auto|[a-z]{2}(-[A-Za-z]{2,4})?)$/;
      if (!langs.test(from) || !langs.test(to)) return res.status(400).json({ error: 'Mã ngôn ngữ không hợp lệ.' });
      res.json(await translateMany(texts, { from, to }));
    } catch (err) {
      next(err);
    }
  });

  // Proxy ảnh: chỉ cho phép ảnh từ máy chủ của Yahoo, tránh bị chặn hotlink/referrer.
  app.get('/img', async (req, res) => {
    let target;
    try {
      target = new URL(String(req.query.url || ''));
    } catch {
      return res.status(400).send('URL ảnh không hợp lệ');
    }
    if (!/^https?:$/.test(target.protocol) || !IMAGE_HOSTS.test(target.hostname)) {
      return res.status(403).send('Máy chủ ảnh không được phép');
    }
    try {
      const upstream = await fetch(target, {
        headers: { 'user-agent': 'Mozilla/5.0', accept: 'image/*' },
        signal: AbortSignal.timeout(20000),
        redirect: 'manual', // không đi theo chuyển hướng ra ngoài danh sách máy chủ ảnh
      });
      const type = (upstream.headers.get('content-type') || '').toLowerCase();
      // Không phục vụ SVG/HTML từ tên miền của mình (tránh XSS qua ảnh).
      if (!upstream.ok || !/^image\/(jpeg|png|gif|webp|avif|bmp)/.test(type)) {
        return res.status(upstream.ok ? 415 : 502).send('Không tải được ảnh');
      }
      res.set('content-type', type);
      res.set('content-security-policy', "default-src 'none'; sandbox");
      res.set('cache-control', 'public, max-age=86400');
      const len = upstream.headers.get('content-length');
      if (len) res.set('content-length', len);
      Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
    } catch {
      if (!res.headersSent) res.status(504).send('Hết thời gian tải ảnh');
    }
  });

  // File tĩnh: URL có ?v=<mã nội dung> được lưu đệm lâu dài; còn lại trình duyệt phải hỏi lại máy chủ mỗi lần
  // (dùng ETag, file không đổi thì trả 304 rất nhanh). Nhờ vậy cập nhật phiên bản mới là trình duyệt thấy ngay.
  app.use(
    express.static(PUBLIC_DIR, {
      index: false,
      cacheControl: false,
      setHeaders: (res) => {
        const versioned = /[?&]v=[0-9a-f]{8,}/.test(res.req.originalUrl);
        res.setHeader('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );

  // Ứng dụng một trang: mọi đường dẫn giao diện đều trả về index.html.
  // Mỗi trang có tiêu đề, mô tả, canonical, Open Graph và dữ liệu có cấu trúc riêng (máy tìm kiếm đọc được).
  const sendPage = (name) => async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    let html = versionedHtml(name);
    try {
      html = renderHead(html, await pageMeta(req), baseUrl(req));
    } catch {
      /* lỗi meta không được làm hỏng trang */
    }
    // Trang đích SEO: trả sẵn nội dung trong <main> để máy tìm kiếm đọc được ngay.
    const lp = req.path === '/' && name === 'index.html' ? homeHtml() : landingHtml(req.path.slice(1));
    if (lp) html = html.replace(/<main id="app" class="wrap" tabindex="-1">[\s\S]*?<\/main>/, `<main id="app" class="wrap" tabindex="-1">${lp}</main>`);
    res.type('html').send(html);
  };
  app.get(['/', '/fm', '/search', '/item/:id', '/login', '/register', '/account', '/orders', '/terms', '/cart', '/shipping', '/process', '/forgot-password', '/reset-password', ...LANDING_SLUGS.map((s) => `/${s}`)], sendPage('index.html'));
  app.get(['/admin', '/admin/*'], sendPage('admin.html'));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Không tìm thấy API.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    const message = status >= 500 && !(err instanceof yahoo.YahooError) ? 'Lỗi máy chủ.' : err.message;
    res.status(status).json({ error: message || 'Lỗi máy chủ.', ...(err.publicCode ? { code: err.publicCode } : {}) });
  });

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  try {
    await initDb();
    await ensureAdminFromEnv();
    if (process.env.AUTO_BID_WORKER !== '0') await startAutoBidWorker();
    if (process.env.OUTBID_MONITOR !== '0') startOutbidMonitor();
    if (process.env.BACKUP_SCHEDULER !== '0') startBackupScheduler();
    if (process.env.TRACKING_CHECK !== '0') startTrackingPoller();
    if (process.env.ORDER_RETENTION !== '0') startRetentionScheduler();
    if (process.env.RATE_AUTO !== '0') startRateScheduler();
    if (process.env.PAY_DEADLINE !== '0') startPaymentDeadlineChecker();
    if (process.env.AUTO_WIN !== '0') startAutoWinChecker();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const httpServer = createApp().listen(port, host, () => {
    console.log(`Yahoo Auction VN đang chạy tại http://${host}:${port}`);
  });
  // Docker dừng/khởi động lại container (cập nhật): đóng gọn kết nối HTTP và database,
  // tránh cảnh báo "Aborted connection" trong log MariaDB.
  let stopping = false;
  const shutdown = (sig) => {
    if (stopping) return;
    stopping = true;
    console.log(`Nhận ${sig}, đang dừng...`);
    const force = setTimeout(() => process.exit(0), 8000);
    force.unref();
    httpServer.close(() => closeDb().catch(() => {}).finally(() => process.exit(0)));
    httpServer.closeIdleConnections?.();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
