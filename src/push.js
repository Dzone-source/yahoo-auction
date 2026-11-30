// Thông báo đẩy (Web Push) tới trình duyệt của khách: hiện cả khi khách không mở website.
// - Khóa VAPID tự sinh lần đầu, lưu trong bảng settings (khóa bí mật được mã hóa bằng SECRET_KEY nếu có).
// - Mỗi trình duyệt khách bật thông báo -> lưu một "subscription"; mỗi thông báo mới gửi tới mọi trình duyệt của khách.
// - Trình duyệt báo subscription hết hạn (404/410) -> tự xóa.
import crypto from 'node:crypto';
import express from 'express';
import webpush from 'web-push';
import { query, one, getRawSetting, setSetting, getSettings } from './db.js';
import { HttpError, requireUser } from './auth.js';
import { encrypt, decrypt, hasSecretKey } from './crypto.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

let vapid = null;
async function vapidKeys() {
  if (vapid) return vapid;
  let pub = await getRawSetting('vapid_public');
  let priv = await getRawSetting('vapid_private');
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey;
    priv = hasSecretKey() ? `enc:${encrypt(k.privateKey)}` : k.privateKey;
    await setSetting('vapid_public', pub);
    await setSetting('vapid_private', priv);
  }
  const privateKey = priv.startsWith('enc:') ? decrypt(priv.slice(4)) : priv;
  vapid = { publicKey: pub, privateKey };
  return vapid;
}

async function subject() {
  const s = await getSettings();
  if (s.siteUrl && /^https:\/\//.test(s.siteUrl)) return s.siteUrl.replace(/\/+$/, '');
  if (s.smtp?.fromEmail) return `mailto:${s.smtp.fromEmail}`;
  return 'mailto:admin@localhost.localdomain';
}

/** Gửi thông báo đẩy tới mọi trình duyệt của khách. Không ném lỗi (chạy nền). */
export async function sendPush(userId, { title, body, url = '/', tag = null }) {
  try {
    const subs = await query('SELECT * FROM push_subscriptions WHERE user_id = ?', [userId]);
    if (!subs.length) return 0;
    const { publicKey, privateKey } = await vapidKeys();
    const opts = { vapidDetails: { subject: await subject(), publicKey, privateKey }, TTL: 24 * 3600, urgency: 'high' };
    const payload = JSON.stringify({ title: String(title).slice(0, 120), body: String(body).slice(0, 300), url, tag });
    let sent = 0;
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, opts);
        sent++;
        await query('UPDATE push_subscriptions SET last_ok_at = UTC_TIMESTAMP() WHERE id = ?', [s.id]);
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) await query('DELETE FROM push_subscriptions WHERE id = ?', [s.id]);
        else console.error(`push #${s.id}: ${err.statusCode || ''} ${err.message}`);
      }
    }));
    return sent;
  } catch (err) {
    console.error('push:', err.message);
    return 0;
  }
}

export function pushRouter() {
  const r = express.Router();

  r.get('/key', wrap(async (_req, res) => {
    res.json({ publicKey: (await vapidKeys()).publicKey });
  }));

  r.post('/subscribe', requireUser, wrap(async (req, res) => {
    const sub = req.body?.subscription;
    const endpoint = String(sub?.endpoint || '');
    const p256dh = String(sub?.keys?.p256dh || '');
    const auth = String(sub?.keys?.auth || '');
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
      throw new HttpError(400, 'Thông tin đăng ký thông báo không hợp lệ.');
    }
    const ua = String(req.get('user-agent') || '').slice(0, 255);
    await query(
      `INSERT INTO push_subscriptions (user_id, endpoint_hash, endpoint, p256dh, auth, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth), user_agent = VALUES(user_agent)`,
      [req.user.id, sha(endpoint), endpoint, p256dh, auth, ua],
    );
    res.json({ ok: true });
  }));

  r.post('/unsubscribe', requireUser, wrap(async (req, res) => {
    const endpoint = String(req.body?.endpoint || '');
    await query('DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?', [sha(endpoint), req.user.id]);
    res.json({ ok: true });
  }));

  r.post('/test', requireUser, wrap(async (req, res) => {
    const n = await sendPush(req.user.id, { title: 'Thông báo đã được bật 🔔', body: 'Bạn sẽ nhận thông báo khi bị vượt giá, hàng về kho, đơn được cập nhật…', url: '/orders', tag: 'test' });
    if (!n) throw new HttpError(400, 'Trình duyệt này chưa bật thông báo.');
    res.json({ ok: true, sent: n });
  }));

  r.get('/status', requireUser, wrap(async (req, res) => {
    const row = await one('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', [req.user.id]);
    res.json({ devices: Number(row.n) });
  }));

  return r;
}
