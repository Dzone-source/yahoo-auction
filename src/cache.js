// Bộ nhớ đệm đơn giản trong RAM, có thời hạn (TTL) và giới hạn số phần tử.
export class TTLCache {
  constructor({ ttlMs, max = 1000 }) {
    this.ttlMs = ttlMs;
    this.max = max;
    this.map = new Map();
  }

  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    // Đưa lên cuối để giữ thứ tự "dùng gần nhất".
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }

  set(key, value, ttlMs = this.ttlMs) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, expires: Date.now() + ttlMs });
    while (this.map.size > this.max) {
      this.map.delete(this.map.keys().next().value);
    }
  }

  // Gộp các lời gọi trùng nhau đang chạy để không gửi nhiều request giống nhau.
  async wrap(key, fn, ttlMs) {
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    this.pending ??= new Map();
    if (this.pending.has(key)) return this.pending.get(key);
    const p = (async () => {
      try {
        const value = await fn();
        this.set(key, value, ttlMs);
        return value;
      } finally {
        this.pending.delete(key);
      }
    })();
    this.pending.set(key, p);
    return p;
  }
}
