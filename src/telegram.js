// Bot Telegram gửi tin mới nhất cho quản trị viên: đơn đặt giá mới, khách thanh toán, yêu cầu nạp tiền,
// khách hủy đơn, khách mới đăng ký, sao lưu lỗi… (mọi thông báo gửi tới admin qua notifyAdmins).
//
// Cài đặt trong Quản trị → Cài đặt → "Bot Telegram":
//   1. Tạo bot với @BotFather -> lấy token, dán vào admin (token được mã hóa bằng SECRET_KEY, không trả ra API).
//   2. Nhắn /start cho bot (hoặc thêm bot vào nhóm), bấm "Tìm Chat ID" -> chọn chat để nhận tin.
import express from 'express';
import { getRawSetting, setSetting, getSettings } from './db.js';
import { encrypt, decrypt, hasSecretKey } from './crypto.js';
import { HttpError, requireAdmin } from './auth.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const apiBase = () => (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
const TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/;
const CHAT_RE = /^-?\d{1,20}$|^@[A-Za-z0-9_]{5,32}$/;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function token() {
  const enc = await getRawSetting('telegram_bot_token_enc');
  if (!enc) return '';
  try {
    return decrypt(enc);
  } catch {
    return '';
  }
}

const parseChats = (raw) => String(raw || '').split(/[\s,;]+/).map((x) => x.trim()).filter((x) => CHAT_RE.test(x));

async function config() {
  return {
    enabled: (await getRawSetting('telegram_enabled')) === '1',
    token: await token(),
    chatIds: parseChats(await getRawSetting('telegram_chat_ids')),
  };
}

async function call(tok, method, body) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${apiBase()}/bot${tok}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) {
      const desc = data.description || `HTTP ${res.status}`;
      throw new Error(/unauthorized/i.test(desc) ? 'Token bot không đúng (Telegram từ chối).' : /chat not found/i.test(desc) ? 'Không tìm thấy chat – hãy nhắn /start cho bot trước.' : `Telegram: ${desc}`);
    }
    return data.result;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Không kết nối được Telegram (quá thời gian chờ).');
    throw err;
  } finally {
    clearTimeout(t);
  }
}

function siteBase(s) {
  const u = s.siteUrl || process.env.PUBLIC_URL || '';
  return /^https?:\/\//i.test(u) ? u.replace(/\/+$/, '') : '';
}

async function sendTo(cfg, text) {
  let sent = 0;
  for (const chat of cfg.chatIds) {
    await call(cfg.token, 'sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true });
    sent++;
  }
  return sent;
}

// Gửi lần lượt, chạy nền: lỗi Telegram không ảnh hưởng thao tác của khách/admin.
let queue = Promise.resolve();
/** Chờ các tin đang gửi xong (dùng trong kiểm thử). */
export const flushTelegram = () => queue;

/** Gửi một thông báo admin tới Telegram (nếu đã bật). */
export function sendAdminTelegram({ title, message, link }) {
  queue = queue.then(async () => {
    const cfg = await config();
    if (!cfg.enabled || !cfg.token || !cfg.chatIds.length) return 0;
    const base = siteBase(await getSettings());
    const url = base && link ? `${base}${link.startsWith('/') ? link : `/${link}`}` : '';
    const text = `<b>${esc(title)}</b>\n${esc(message)}${url ? `\n\n<a href="${esc(url)}">Mở trang quản trị ›</a>` : ''}`;
    return sendTo(cfg, text.slice(0, 4000));
  }).catch((err) => console.error('telegram:', err.message));
  return queue;
}

export function telegramAdminRouter() {
  const r = express.Router();
  r.use(requireAdmin);

  const state = async () => {
    const cfg = await config();
    let bot = null;
    if (cfg.token) bot = { username: (await getRawSetting('telegram_bot_username')) || null };
    return { enabled: cfg.enabled, tokenSet: !!cfg.token, bot, chatIds: cfg.chatIds, secretKey: hasSecretKey() };
  };

  r.get('/telegram', wrap(async (_req, res) => res.json(await state())));

  r.put('/telegram', wrap(async (req, res) => {
    const b = req.body || {};
    const by = req.user.id;
    if (b.token !== undefined && String(b.token).trim()) {
      const tok = String(b.token).trim();
      if (!TOKEN_RE.test(tok)) throw new HttpError(400, 'Token không đúng dạng (ví dụ 123456789:AAH…). Lấy token từ @BotFather.');
      if (!hasSecretKey()) throw new HttpError(400, 'Chưa cấu hình SECRET_KEY trên máy chủ nên không lưu token an toàn được.');
      const me = await call(tok, 'getMe').catch((err) => { throw new HttpError(400, err.message); });
      await setSetting('telegram_bot_token_enc', encrypt(tok), by);
      await setSetting('telegram_bot_username', me.username || '', by);
    }
    if (b.clearToken) {
      await setSetting('telegram_bot_token_enc', '', by);
      await setSetting('telegram_bot_username', '', by);
      await setSetting('telegram_enabled', '0', by);
    }
    if (b.chatIds !== undefined) {
      const list = Array.isArray(b.chatIds) ? b.chatIds.map(String) : String(b.chatIds).split(/[\s,;]+/);
      const bad = list.map((x) => x.trim()).filter((x) => x && !CHAT_RE.test(x));
      if (bad.length) throw new HttpError(400, `Chat ID không hợp lệ: ${bad.join(', ')} (dạng số, ví dụ 123456789 hoặc -100123… cho nhóm).`);
      await setSetting('telegram_chat_ids', parseChats(list.join(',')).slice(0, 10).join(','), by);
    }
    if (b.enabled !== undefined) {
      const cfg = await config();
      if (b.enabled && (!cfg.token || !cfg.chatIds.length)) throw new HttpError(400, 'Cần nhập token bot và ít nhất một Chat ID trước khi bật.');
      await setSetting('telegram_enabled', b.enabled ? '1' : '0', by);
    }
    res.json(await state());
  }));

  // Tìm Chat ID: lấy các cuộc trò chuyện vừa nhắn cho bot (/start) hoặc nhóm có bot.
  r.post('/telegram/detect', wrap(async (_req, res) => {
    const tok = await token();
    if (!tok) throw new HttpError(400, 'Hãy lưu token bot trước.');
    const updates = await call(tok, 'getUpdates', { limit: 50, allowed_updates: ['message', 'my_chat_member', 'channel_post'] })
      .catch((err) => { throw new HttpError(400, err.message); });
    const chats = new Map();
    for (const u of updates || []) {
      const chat = u.message?.chat || u.my_chat_member?.chat || u.channel_post?.chat;
      if (!chat) continue;
      const name = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id);
      chats.set(String(chat.id), { id: String(chat.id), name, type: chat.type, username: chat.username || null });
    }
    res.json({ chats: [...chats.values()] });
  }));

  r.post('/telegram/test', wrap(async (req, res) => {
    const cfg = await config();
    if (!cfg.token) throw new HttpError(400, 'Hãy lưu token bot trước.');
    if (!cfg.chatIds.length) throw new HttpError(400, 'Hãy thêm ít nhất một Chat ID.');
    const sent = await sendTo(cfg, `<b>✅ Kết nối thành công</b>\nBot sẽ gửi tin mới nhất cho quản trị viên tại đây (đơn mới, thanh toán, nạp tiền, hủy đơn…).\nGửi bởi: ${esc(req.user.email)}`)
      .catch((err) => { throw new HttpError(400, err.message); });
    res.json({ sent });
  }));

  return r;
}
