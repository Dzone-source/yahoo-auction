// Chuẩn bị cơ sở dữ liệu cho test. Cần biến TEST_DATABASE_URL trỏ tới một database MariaDB TRỐNG,
// ví dụ: mysql://test:testpw@127.0.0.1:3306/yahoo_test  (dữ liệu trong đó sẽ bị xóa).
import mysql from 'mysql2/promise';
import { initDb, closeDb } from '../src/db.js';

export const TEST_DB = process.env.TEST_DATABASE_URL;
export const skipNoDb = TEST_DB ? false : 'cần TEST_DATABASE_URL (MariaDB) để chạy';

export async function resetDb() {
  const conn = await mysql.createConnection(TEST_DB);
  await conn.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const t of ['order_stats_archive', 'yahoo_connect_tokens', 'backups', 'cart_items', 'push_subscriptions', 'order_events', 'warehouses', 'email_tokens', 'notifications', 'wallet_transactions', 'topup_requests', 'bid_requests', 'yahoo_accounts', 'rate_history', 'sessions', 'settings', 'users']) await conn.query(`DROP TABLE IF EXISTS ${t}`);
  await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  await conn.end();
  await closeDb();
  await initDb({ url: TEST_DB, retries: 3, delayMs: 500 });
}

export { closeDb };
