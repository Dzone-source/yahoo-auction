// Dịch văn bản (mặc định tiếng Nhật -> tiếng Việt) với nhiều nhà cung cấp dự phòng.
//
// Thứ tự thử (có thể đổi bằng biến môi trường TRANSLATE_PROVIDERS, ví dụ "deepl,google"):
//   deepl        - cần DEEPL_API_KEY
//   googlecloud  - cần GOOGLE_API_KEY (Google Cloud Translation API v2)
//   libre        - cần LIBRETRANSLATE_URL (tùy chọn LIBRETRANSLATE_API_KEY)
//   google       - miễn phí, không cần key (endpoint công khai của Google Translate)
import { TTLCache } from './cache.js';

const cache = new TTLCache({ ttlMs: 24 * 60 * 60 * 1000, max: 20000 });
const MAX_CHARS = 4000;
const TIMEOUT_MS = 15000;

export class TranslateError extends Error {}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new TranslateError(`HTTP ${res.status}`);
  return res.json();
}

// ---- Nhà cung cấp ---------------------------------------------------------

const googleFree = {
  name: 'google',
  available: () => true,
  // Thử lại khi gặp lỗi tạm thời (429/5xx), chờ tăng dần. Không thử lại khi Google đã chặn.
  async translateOne(text, sl, tl, attempt = 0) {
    try {
      return await this.request(text, sl, tl);
    } catch (err) {
      if (attempt >= 2 || !err.retryable) throw err;
      await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
      return this.translateOne(text, sl, tl, attempt + 1);
    }
  },
  async request(text, sl, tl) {
    const url =
      'https://translate.googleapis.com/translate_a/single?' +
      new URLSearchParams({ client: 'gtx', sl, tl, dt: 't', ie: 'UTF-8', oe: 'UTF-8' });
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: new URLSearchParams({ q: text }),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) {
      throw new TranslateError('Google tạm chặn địa chỉ IP này do quá nhiều yêu cầu');
    }
    if (!res.ok) throw Object.assign(new TranslateError(`HTTP ${res.status}`), { retryable: res.status >= 500 || res.status === 429 });
    const data = await res.json();
    if (!Array.isArray(data?.[0])) throw new TranslateError('Phản hồi Google không hợp lệ.');
    return data[0].map((seg) => (Array.isArray(seg) ? seg[0] ?? '' : '')).join('');
  },
  // Gộp nhiều chuỗi ngắn (một dòng) thành một yêu cầu, ngăn cách bằng xuống dòng.
  async translateBatch(texts, sl, tl) {
    const out = new Array(texts.length);
    const singleLine = [];
    const multi = [];
    texts.forEach((t, i) => (t.includes('\n') ? multi : singleLine).push(i));

    for (const group of packByChars(singleLine.map((i) => texts[i]), MAX_CHARS)) {
      const idx = singleLine.splice(0, group.length);
      let parts = null;
      if (group.length > 1) {
        const joined = await this.translateOne(group.join('\n'), sl, tl);
        parts = joined.split('\n');
      }
      if (!parts || parts.length !== group.length) {
        parts = await mapLimit(group, 4, (t) => this.translateOne(t, sl, tl));
      }
      idx.forEach((orig, k) => (out[orig] = parts[k].trim()));
    }
    await mapLimit(multi, 4, async (i) => {
      out[i] = await this.translateOne(texts[i], sl, tl);
    });
    return out;
  },
};

const deepl = {
  name: 'deepl',
  available: () => !!process.env.DEEPL_API_KEY,
  async translateBatch(texts, sl, tl) {
    const key = process.env.DEEPL_API_KEY;
    const host = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
    const out = [];
    for (const group of chunkArray(texts, 50)) {
      const data = await postJson(
        `${host}/v2/translate`,
        {
          text: group,
          source_lang: sl === 'auto' ? undefined : sl.toUpperCase(),
          target_lang: tl.toUpperCase(),
        },
        { authorization: `DeepL-Auth-Key ${key}` },
      );
      out.push(...data.translations.map((t) => t.text));
    }
    return out;
  },
};

const googleCloud = {
  name: 'googlecloud',
  available: () => !!process.env.GOOGLE_API_KEY,
  async translateBatch(texts, sl, tl) {
    const out = [];
    for (const group of chunkArray(texts, 100)) {
      const data = await postJson(
        `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(process.env.GOOGLE_API_KEY)}`,
        { q: group, source: sl === 'auto' ? undefined : sl, target: tl, format: 'text' },
      );
      out.push(...data.data.translations.map((t) => t.translatedText));
    }
    return out;
  },
};

const libre = {
  name: 'libre',
  available: () => !!process.env.LIBRETRANSLATE_URL,
  async translateBatch(texts, sl, tl) {
    const base = process.env.LIBRETRANSLATE_URL.replace(/\/+$/, '');
    const out = [];
    for (const group of chunkArray(texts, 50)) {
      const data = await postJson(`${base}/translate`, {
        q: group,
        source: sl,
        target: tl,
        format: 'text',
        api_key: process.env.LIBRETRANSLATE_API_KEY || undefined,
      });
      const arr = Array.isArray(data.translatedText) ? data.translatedText : [data.translatedText];
      out.push(...arr);
    }
    return out;
  },
};

const PROVIDERS = { deepl, googlecloud: googleCloud, libre, google: googleFree };

export function providerOrder() {
  const configured = (process.env.TRANSLATE_PROVIDERS || 'deepl,googlecloud,libre,google')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((n) => PROVIDERS[n]);
  return configured.map((n) => PROVIDERS[n]).filter((p) => p.available());
}

// ---- API công khai ---------------------------------------------------------

/**
 * Dịch một mảng chuỗi. Trả về { texts, provider, error }.
 * texts[i] là bản dịch, hoặc null nếu không dịch được.
 */
export async function translateMany(texts, { from = 'ja', to = 'vi' } = {}) {
  const result = new Array(texts.length).fill(null);
  const todo = new Map(); // chuỗi -> danh sách vị trí
  texts.forEach((t, i) => {
    const text = typeof t === 'string' ? t.trim() : '';
    if (!text) {
      result[i] = text;
      return;
    }
    if (!needsTranslation(text, from)) {
      result[i] = text;
      return;
    }
    const hit = cache.get(`${from}|${to}|${text}`);
    if (hit !== undefined) {
      result[i] = hit;
      return;
    }
    if (!todo.has(text)) todo.set(text, []);
    todo.get(text).push(i);
  });

  if (todo.size === 0) return { texts: result, provider: 'cache', error: null };

  // Chia văn bản dài thành nhiều đoạn theo dòng để không vượt giới hạn ký tự.
  const uniques = [...todo.keys()];
  const segments = [];
  const owners = [];
  uniques.forEach((text, u) => {
    for (const seg of splitLongText(text, MAX_CHARS)) {
      segments.push(seg);
      owners.push(u);
    }
  });

  let lastError = null;
  for (const provider of providerOrder()) {
    try {
      const translated = await provider.translateBatch(segments, from, to);
      if (translated.length !== segments.length) throw new TranslateError('Số đoạn dịch không khớp.');
      const joined = uniques.map(() => []);
      translated.forEach((t, k) => joined[owners[k]].push(t));
      uniques.forEach((text, u) => {
        const value = joined[u].join('\n');
        cache.set(`${from}|${to}|${text}`, value);
        for (const i of todo.get(text)) result[i] = value;
      });
      return { texts: result, provider: provider.name, error: null };
    } catch (err) {
      lastError = `${provider.name}: ${err.message}`;
    }
  }
  return { texts: result, provider: null, error: lastError || 'Chưa cấu hình dịch vụ dịch.' };
}

export async function translateText(text, opts) {
  const { texts, provider, error } = await translateMany([text], opts);
  return { text: texts[0], provider, error };
}

// ---- Tiện ích -------------------------------------------------------------

// Bỏ qua chuỗi không có ký tự tiếng Nhật (số, mã sản phẩm, tiếng Anh...).
export function needsTranslation(text, from) {
  if (from !== 'ja') return true;
  return /[぀-ヿ㐀-鿿ｦ-ﾟ]/.test(text);
}

export function splitLongText(text, maxChars) {
  if (text.length <= maxChars) return [text];
  const lines = text.split('\n');
  const out = [];
  let cur = '';
  for (let line of lines) {
    while (line.length > maxChars) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
      out.push(line.slice(0, maxChars));
      line = line.slice(maxChars);
    }
    if (cur && cur.length + 1 + line.length > maxChars) {
      out.push(cur);
      cur = line;
    } else {
      cur = cur ? `${cur}\n${line}` : line;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function packByChars(texts, maxChars) {
  const groups = [];
  let cur = [];
  let len = 0;
  for (const t of texts) {
    if (cur.length && len + t.length + 1 > maxChars) {
      groups.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(t);
    len += t.length + 1;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
