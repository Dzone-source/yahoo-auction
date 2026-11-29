// Kết nối MariaDB (hoặc MySQL) qua mysql2, tự tạo bảng khi khởi động.
//
// Cấu hình bằng DATABASE_URL (mysql://user:pass@host:3306/dbname)
// hoặc DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.
import mysql from 'mysql2/promise';

const DEFAULT_SETTINGS = {
  jpy_vnd_rate: String(Number(process.env.JPY_VND_RATE) || 170),
  allow_registration: '1',
  require_login: '0',
};

let pool = null;

function poolConfig(url = process.env.DATABASE_URL) {
  const common = {
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_POOL_SIZE) || 10,
    charset: 'utf8mb4',
    timezone: 'Z', // lưu và đọc thời gian theo UTC
    supportBigNumbers: true,
  };
  if (url) return { uri: url, ...common };
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'yahoo',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'yahoo_auction',
    ...common,
  };
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     email         VARCHAR(200) NOT NULL,
     name          VARCHAR(60)  NOT NULL,
     password_hash VARCHAR(255) NOT NULL,
     role          ENUM('user','admin')     NOT NULL DEFAULT 'user',
     status        ENUM('active','locked')  NOT NULL DEFAULT 'active',
     created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     last_login_at DATETIME NULL,
     UNIQUE KEY uq_users_email (email)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash CHAR(64) NOT NULL PRIMARY KEY,
     user_id    INT UNSIGNED NOT NULL,
     expires_at BIGINT NOT NULL,
     created_at BIGINT NOT NULL,
     KEY idx_sessions_user (user_id),
     KEY idx_sessions_expires (expires_at),
     CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS settings (
     skey       VARCHAR(64) NOT NULL PRIMARY KEY,
     value      VARCHAR(255) NOT NULL,
     updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_by INT UNSIGNED NULL,
     CONSTRAINT fk_settings_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS rate_history (
     id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     rate       DECIMAL(12,4) NOT NULL,
     changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     changed_by INT UNSIGNED NULL,
     KEY idx_rate_history_changed (changed_at),
     CONSTRAINT fk_rate_history_user FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

/**
 * Mở kết nối và tạo bảng. Thử lại nhiều lần vì container MariaDB có thể khởi động chậm hơn ứng dụng.
 */
export async function initDb({ retries = 30, delayMs = 2000, url } = {}) {
  if (pool) return pool;
  const p = mysql.createPool(poolConfig(url));
  p.pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));
  for (let attempt = 1; ; attempt++) {
    try {
      const conn = await p.getConnection();
      conn.release();
      break;
    } catch (err) {
      if (attempt >= retries) {
        await p.end().catch(() => {});
        throw new Error(`Không kết nối được MariaDB: ${err.code || err.message}`);
      }
      console.log(`Đang chờ MariaDB (${attempt}/${retries}): ${err.code || err.message}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  for (const sql of SCHEMA) await p.query(sql);
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    await p.query('INSERT IGNORE INTO settings (skey, value) VALUES (?, ?)', [k, v]);
  }
  pool = p;
  settingsCache = null;
  return pool;
}

export function getPool() {
  if (!pool) throw new Error('Cơ sở dữ liệu chưa được khởi tạo (gọi initDb() trước).');
  return pool;
}

export async function closeDb() {
  if (pool) await pool.end();
  pool = null;
  settingsCache = null;
}

/** Trả về mảng bản ghi. */
export async function query(sql, params = []) {
  const [rows] = await getPool().execute(sql, params);
  return rows;
}

/** Trả về bản ghi đầu tiên hoặc null. */
export async function one(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] ?? null;
}

// ---- Cài đặt (có bộ nhớ đệm ngắn để không truy vấn ở mỗi request) ----------------

let settingsCache = null;
const SETTINGS_TTL_MS = 15000;

export async function getSettings() {
  if (settingsCache && settingsCache.expires > Date.now()) return settingsCache.value;
  const rows = await query('SELECT skey, value, updated_at FROM settings');
  const map = Object.fromEntries(rows.map((r) => [r.skey, r.value]));
  const rateRow = rows.find((r) => r.skey === 'jpy_vnd_rate');
  const value = {
    jpyToVnd: Number(map.jpy_vnd_rate) || Number(DEFAULT_SETTINGS.jpy_vnd_rate),
    jpyToVndUpdatedAt: rateRow?.updated_at ? new Date(rateRow.updated_at).toISOString() : null,
    allowRegistration: map.allow_registration !== '0',
    requireLogin: map.require_login === '1',
  };
  settingsCache = { value, expires: Date.now() + SETTINGS_TTL_MS };
  return value;
}

export async function setSetting(key, value, userId = null) {
  await query(
    `INSERT INTO settings (skey, value, updated_by, updated_at) VALUES (?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
    [key, String(value), userId],
  );
  settingsCache = null;
}
