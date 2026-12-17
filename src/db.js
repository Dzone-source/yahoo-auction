// Kết nối MariaDB (hoặc MySQL) qua mysql2, tự tạo bảng khi khởi động.
//
// Cấu hình bằng DATABASE_URL (mysql://user:pass@host:3306/dbname)
// hoặc DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.
import mysql from 'mysql2/promise';

const DEFAULT_SETTINGS = {
  jpy_vnd_rate: String(Number(process.env.JPY_VND_RATE) || 170),
  allow_registration: '1',
  require_login: '0',
  bids_enabled: '1',
  bid_deposit_vnd: '200000',
  payment_fee_jpy: '330', // phí thanh toán mỗi đơn (¥), cộng vào hóa đơn
  order_retention_days: '30', // xóa đơn đã kết thúc sau N ngày (0 = giữ mãi)
  payment_deadline_days: '3', // hạn thanh toán sau khi thắng (ngày)
  payment_auto_forfeit: '0', // quá hạn: '1' = tự chuyển "mất cọc", '0' = chỉ báo admin
  auto_win_enabled: '1', // phiên kết thúc, giá tối đa > giá cuối -> tự chuyển "Thắng" (chờ admin xác nhận hóa đơn)
  bid_min_balance_vnd: '200000',
  bid_fee_percent: '0',
  bid_fee_fixed_vnd: '0',
  topup_instructions: '',
  auto_bid_enabled: '0',
  auto_bid_dry_run: '1',
  bank_bin: '970436',
  bank_name: 'Vietcombank',
  bank_account: '1026126306',
  bank_account_name: 'VU VIET DUNG',
  topup_content_prefix: '',
  topup_min_vnd: '10000',
  ship_dest_pref: '27',
  zalo_phone: '0796969444',
  intl_prepay_required: '1',
  smtp_host: '',
  smtp_port: '587',
  smtp_secure: '0',
  smtp_user: '',
  smtp_pass_enc: '',
  smtp_from_email: '',
  smtp_from_name: 'Đấu Giá Nhật',
  site_url: '',
  email_verify_required: '0',
  order_email_enabled: '1',
  process_popup_enabled: '1',
  process_popup_hours: '12',
  verify_subject: 'Kích hoạt tài khoản {{site}}',
  verify_body: `<p>Xin chào <b>{{name}}</b>,</p>
<p>Cảm ơn bạn đã đăng ký tài khoản tại <b>{{site}}</b>. Bấm nút bên dưới để kích hoạt tài khoản:</p>
<p style="margin:24px 0"><a href="{{link}}" style="background:#f15a24;color:#ffffff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">Kích hoạt tài khoản</a></p>
<p>Nếu nút không bấm được, mở đường link sau:<br><a href="{{link}}">{{link}}</a></p>
<p>Link có hiệu lực trong 24 giờ. Nếu bạn không đăng ký, hãy bỏ qua email này.</p>
<p>Trân trọng,<br>{{site}}</p>`,
};

let pool = null;

function poolConfig(url = process.env.DATABASE_URL) {
  const common = {
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_POOL_SIZE) || 10,
    charset: 'utf8mb4',
    timezone: 'Z', // lưu và đọc thời gian theo UTC
    supportBigNumbers: true,
    // Kết nối rảnh quá 5 phút thì tự đóng (trước khi MariaDB tự ngắt kết nối nhàn rỗi), giữ tối đa 3 kết nối rảnh;
    // keep-alive TCP phát hiện kết nối đã chết -> tránh lỗi "connection lost" sau thời gian dài không dùng.
    maxIdle: 3,
    idleTimeout: 5 * 60 * 1000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 30 * 1000,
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
     status        ENUM('active','locked','unverified') NOT NULL DEFAULT 'active',
     created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     last_login_at DATETIME NULL,
     email_verified_at DATETIME NULL,
     UNIQUE KEY uq_users_email (email)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS email_tokens (
     token_hash CHAR(64) NOT NULL PRIMARY KEY,
     user_id    INT UNSIGNED NOT NULL,
     purpose    VARCHAR(20) NOT NULL,
     expires_at BIGINT NOT NULL,
     created_at BIGINT NOT NULL,
     used_at    BIGINT NULL,
     KEY idx_email_tokens_user (user_id),
     CONSTRAINT fk_email_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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
     value      TEXT NOT NULL,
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
  `CREATE TABLE IF NOT EXISTS bid_requests (
     id              INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     user_id         INT UNSIGNED NOT NULL,
     auction_id      VARCHAR(20)  NOT NULL,
     title           VARCHAR(500) NOT NULL,
     title_vi        VARCHAR(500) NULL,
     image_url       VARCHAR(1000) NULL,
     end_time        DATETIME NULL,
     price_at_request_jpy INT UNSIGNED NULL,
     max_bid_jpy     INT UNSIGNED NOT NULL,
     final_price_jpy INT UNSIGNED NULL,
     extra_fee_vnd   BIGINT NOT NULL DEFAULT 0,
     ship_fee_jpy    INT UNSIGNED NULL,
     ship_status     VARCHAR(16) NULL,
     outbid_price_jpy INT UNSIGNED NULL,
     outbid_at       DATETIME NULL,
     rate_vnd        DECIMAL(12,4) NOT NULL,
     fee_percent     DECIMAL(6,3) NOT NULL DEFAULT 0,
     fee_fixed_vnd   BIGINT NOT NULL DEFAULT 0,
     deposit_vnd     BIGINT NOT NULL,
     deposit_status  ENUM('held','refunded','captured','forfeited') NOT NULL DEFAULT 'held',
     status          ENUM('pending','placed','won','lost','rejected','cancelled','completed','forfeited') NOT NULL DEFAULT 'pending',
     customer_note   VARCHAR(500) NULL,
     admin_note      VARCHAR(500) NULL,
     auto_status     ENUM('none','queued','running','success','failed','unknown','dry_run') NOT NULL DEFAULT 'none',
     auto_message    VARCHAR(1000) NULL,
     auto_account_id INT UNSIGNED NULL,
     auto_requested_by INT UNSIGNED NULL,
     auto_started_at DATETIME NULL,
     auto_finished_at DATETIME NULL,
     auto_screenshot VARCHAR(255) NULL,
     created_at      DATETIME NOT NULL,
     updated_at      DATETIME NOT NULL,
     updated_by      INT UNSIGNED NULL,
     KEY idx_bids_user (user_id, created_at),
     KEY idx_bids_status (status, end_time),
     KEY idx_bids_auction (auction_id),
     CONSTRAINT fk_bids_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT fk_bids_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS yahoo_accounts (
     id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     label         VARCHAR(100) NOT NULL,
     cookies_enc   MEDIUMTEXT NOT NULL,
     cookie_count  INT UNSIGNED NOT NULL DEFAULT 0,
     is_default    TINYINT(1) NOT NULL DEFAULT 0,
     enabled       TINYINT(1) NOT NULL DEFAULT 1,
     status        ENUM('unknown','ok','expired','error') NOT NULL DEFAULT 'unknown',
     last_check_at DATETIME NULL,
     last_check_message VARCHAR(500) NULL,
     last_used_at  DATETIME NULL,
     created_at    DATETIME NOT NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS topup_requests (
     id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     user_id       INT UNSIGNED NOT NULL,
     amount_vnd    BIGINT NOT NULL,
     transfer_content VARCHAR(100) NOT NULL,
     status        ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
     credited_vnd  BIGINT NULL,
     customer_note VARCHAR(255) NULL,
     admin_note    VARCHAR(255) NULL,
     created_at    DATETIME NOT NULL,
     processed_at  DATETIME NULL,
     processed_by  INT UNSIGNED NULL,
     KEY idx_topups_status (status, id),
     KEY idx_topups_user (user_id, id),
     CONSTRAINT fk_topups_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT fk_topups_processed_by FOREIGN KEY (processed_by) REFERENCES users(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS yahoo_connect_tokens (
     token_hash        CHAR(64) NOT NULL PRIMARY KEY,
     ref               VARCHAR(20) NOT NULL,
     account_id        INT UNSIGNED NULL,
     label             VARCHAR(100) NULL,
     created_by        INT UNSIGNED NOT NULL,
     expires_at        BIGINT NOT NULL,
     created_at        BIGINT NOT NULL,
     used_at           BIGINT NULL,
     result_account_id INT UNSIGNED NULL,
     result_ok         TINYINT(1) NULL,
     result_message    VARCHAR(500) NULL,
     KEY idx_ycon_ref (ref)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  // Số liệu ẩn danh của đơn đã bị xóa theo thời hạn lưu trữ (không có thông tin khách/sản phẩm),
  // để biểu đồ doanh thu trong admin không bị hụt khi đơn cũ bị xóa.
  `CREATE TABLE IF NOT EXISTS order_stats_archive (
     bid_id        INT UNSIGNED NOT NULL PRIMARY KEY,
     status        VARCHAR(16) NOT NULL,
     finished      TINYINT(1) NOT NULL DEFAULT 0,
     created_at    DATETIME NOT NULL,
     paid_at       DATETIME NULL,
     goods_vnd     BIGINT NOT NULL DEFAULT 0,
     fee_vnd       BIGINT NOT NULL DEFAULT 0,
     extra_vnd     BIGINT NOT NULL DEFAULT 0,
     intl_fee_vnd  BIGINT NULL,
     intl_paid_at  DATETIME NULL,
     forfeit_vnd   BIGINT NOT NULL DEFAULT 0,
     purged_at     DATETIME NOT NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  // Thông tin sản phẩm Yahoo!フリマ đọc từ kết quả tìm kiếm (dùng khi trang chi tiết Yahoo!フリマ không đọc được).
  `CREATE TABLE IF NOT EXISTS fm_snapshots (
     id          VARCHAR(20) NOT NULL PRIMARY KEY,
     data        TEXT NOT NULL,
     seen_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     KEY idx_fm_seen (seen_at)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS backups (
     id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     started_at    DATETIME NOT NULL,
     finished_at   DATETIME NULL,
     status        VARCHAR(10) NOT NULL,
     trigger_kind  VARCHAR(10) NOT NULL,
     file_name     VARCHAR(200) NULL,
     size_bytes    BIGINT NULL,
     drive_file_id VARCHAR(200) NULL,
     message       VARCHAR(500) NULL,
     created_by    INT UNSIGNED NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS warehouses (
     id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     name       VARCHAR(100) NOT NULL,
     address    VARCHAR(500) NOT NULL,
     phone      VARCHAR(30) NULL,
     hours      VARCHAR(200) NULL,
     note       VARCHAR(500) NULL,
     map_url    VARCHAR(500) NULL,
     active     TINYINT(1) NOT NULL DEFAULT 1,
     sort       INT NOT NULL DEFAULT 0,
     created_at DATETIME NOT NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS order_events (
     id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     bid_id     INT UNSIGNED NOT NULL,
     kind       VARCHAR(20) NOT NULL,
     title      VARCHAR(200) NOT NULL,
     detail     VARCHAR(500) NULL,
     created_at DATETIME NOT NULL,
     KEY idx_events_bid (bid_id)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
     id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     user_id       INT UNSIGNED NOT NULL,
     endpoint_hash CHAR(64) NOT NULL,
     endpoint      VARCHAR(1000) NOT NULL,
     p256dh        VARCHAR(200) NOT NULL,
     auth          VARCHAR(100) NOT NULL,
     user_agent    VARCHAR(255) NULL,
     created_at    DATETIME NOT NULL,
     last_ok_at    DATETIME NULL,
     UNIQUE KEY uq_push_endpoint (endpoint_hash),
     KEY idx_push_user (user_id)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS cart_items (
     id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     user_id    INT UNSIGNED NOT NULL,
     auction_id VARCHAR(20) NOT NULL,
     title      VARCHAR(500) NOT NULL,
     image_url  VARCHAR(1000) NULL,
     price_jpy  INT UNSIGNED NOT NULL DEFAULT 0,
     end_time   DATETIME NULL,
     created_at DATETIME NOT NULL,
     UNIQUE KEY uq_cart_user_item (user_id, auction_id),
     KEY idx_cart_user (user_id)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS notifications (
     id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     user_id    INT UNSIGNED NOT NULL,
     type       VARCHAR(32) NOT NULL,
     bid_id     INT UNSIGNED NULL,
     title      VARCHAR(200) NOT NULL,
     message    VARCHAR(1000) NOT NULL,
     link       VARCHAR(255) NULL,
     created_at DATETIME NOT NULL,
     read_at    DATETIME NULL,
     KEY idx_notif_user (user_id, read_at, id),
     CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT fk_notif_bid FOREIGN KEY (bid_id) REFERENCES bid_requests(id) ON DELETE CASCADE
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS wallet_transactions (
     id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
     user_id       INT UNSIGNED NOT NULL,
     amount_vnd    BIGINT NOT NULL,
     balance_after BIGINT NOT NULL,
     type          ENUM('topup','adjust','deposit_hold','deposit_refund','payment','refund') NOT NULL,
     bid_id        INT UNSIGNED NULL,
     note          VARCHAR(255) NULL,
     created_at    DATETIME NOT NULL,
     created_by    INT UNSIGNED NULL,
     KEY idx_wallet_user (user_id, id),
     CONSTRAINT fk_wallet_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT fk_wallet_bid FOREIGN KEY (bid_id) REFERENCES bid_requests(id) ON DELETE SET NULL,
     CONSTRAINT fk_wallet_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

// Nâng cấp cấu trúc cho database đã tạo từ phiên bản cũ (chạy được trên cả MariaDB và MySQL).
async function migrate(p) {
  const [[{ db }]] = await p.query('SELECT DATABASE() AS db');
  const column = async (table, col) => {
    const [rows] = await p.query(
      'SELECT DATA_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [db, table, col],
    );
    return rows[0]?.t ?? null;
  };
  if (!(await column('users', 'balance_vnd'))) {
    await p.query('ALTER TABLE users ADD COLUMN balance_vnd BIGINT NOT NULL DEFAULT 0 AFTER status');
  }
  const autoCols = {
    auto_status: "ENUM('none','queued','running','success','failed','unknown','dry_run') NOT NULL DEFAULT 'none'",
    auto_message: 'VARCHAR(1000) NULL',
    auto_account_id: 'INT UNSIGNED NULL',
    auto_requested_by: 'INT UNSIGNED NULL',
    auto_started_at: 'DATETIME NULL',
    auto_finished_at: 'DATETIME NULL',
    auto_screenshot: 'VARCHAR(255) NULL',
    // Đơn "Mua ngay": khách trả trước toàn bộ chi phí (giữ trong deposit_vnd), tự quyết toán khi hóa đơn xác nhận.
    buy_now: 'TINYINT(1) NOT NULL DEFAULT 0',
    is_offer: 'TINYINT(1) NOT NULL DEFAULT 0', // Yahoo!フリマ: khách mặc cả (値下げ交渉), chờ người bán đồng ý
  };
  if (!(await column('bid_requests', 'intl_fee_vnd'))) {
    await p.query(`ALTER TABLE bid_requests
      ADD COLUMN intl_weight_kg DECIMAL(7,2) NULL, ADD COLUMN intl_fee_vnd BIGINT NULL,
      ADD COLUMN intl_note VARCHAR(255) NULL, ADD COLUMN intl_paid_at DATETIME NULL`);
  }
  // Phụ phí thu thêm khi giao hàng (vd: hàng cồng kềnh, đóng gói lại) + lý do; intl_fee_vnd là tổng phải trả.
  // Phí thanh toán (¥) chốt theo từng đơn lúc đặt; đơn cũ để NULL = không tính.
  // Thuế tiêu dùng Nhật (%) của sản phẩm lúc đặt (hàng shop thường 10%, người bán cá nhân 0): tiền hàng tính theo giá gồm thuế.
  // Lúc đơn được đặt giá trên Yahoo lần đầu: từ đó khách không hủy được nữa (kể cả khi nâng giá, đơn quay về chờ cập nhật).
  // Nguồn của mỗi lần đổi tỷ giá: NULL = admin nhập tay, 'dcom' = bấm cập nhật từ DCOM, 'dcom-auto' = tự động.
  // Tiền hàng khách phải trả cho đơn thắng (¥) đúng như admin nhập / Yahoo báo (đã gồm thuế nếu đơn có thuế).
  // NULL (đơn cũ) = tính từ giá thắng + thuế của đơn.
  // Lúc đơn thắng (tính hạn thanh toán), lúc đã nhắc sắp hết hạn, lúc ghi nhận quá hạn.
  if (!(await column('bid_requests', 'won_at'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN won_at DATETIME NULL, ADD COLUMN pay_reminded_at DATETIME NULL, ADD COLUMN pay_overdue_at DATETIME NULL');
    await p.query(`UPDATE bid_requests b SET won_at = COALESCE(
        (SELECT MIN(e.created_at) FROM order_events e WHERE e.bid_id = b.id AND e.kind = 'won'), b.updated_at)
      WHERE b.status IN ('won','completed','forfeited') AND b.won_at IS NULL`);
  }
  // Admin đã xác nhận phí ship nội địa Nhật của đơn thắng -> khách mới thanh toán được; hạn thanh toán tính từ lúc này.
  // Đơn cũ: đã thanh toán, hoặc đơn thắng đã có phí ship cụ thể -> coi như đã xác nhận (lúc thắng).
  // Lúc đã xét kết quả phiên sau khi kết thúc (tự thắng / báo admin kiểm tra) – tránh xét lặp.
  // Hoàn tiền đơn đã thanh toán (admin hủy đơn / hoàn một phần).
  if (!(await column('bid_requests', 'refunded_vnd'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN refunded_vnd BIGINT NOT NULL DEFAULT 0, ADD COLUMN refunded_at DATETIME NULL');
  }
  if (!(await column('bid_requests', 'ended_checked_at'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN ended_checked_at DATETIME NULL');
  }
  if (!(await column('bid_requests', 'ship_confirmed_at'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN ship_confirmed_at DATETIME NULL');
    await p.query(`UPDATE bid_requests SET ship_confirmed_at = COALESCE(won_at, updated_at)
      WHERE status IN ('completed','forfeited') OR (status = 'won' AND ship_status = 'fixed' AND ship_fee_jpy IS NOT NULL)`);
  }
  if (!(await column('bid_requests', 'final_total_jpy'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN final_total_jpy INT UNSIGNED NULL');
  }
  if (!(await column('rate_history', 'source'))) {
    await p.query('ALTER TABLE rate_history ADD COLUMN source VARCHAR(20) NULL');
  }
  if (!(await column('bid_requests', 'yahoo_placed_at'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN yahoo_placed_at DATETIME NULL');
    await p.query("UPDATE bid_requests SET yahoo_placed_at = updated_at WHERE status IN ('placed','won','lost','completed','forfeited')");
  }
  if (!(await column('bid_requests', 'tax_percent'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN tax_percent DECIMAL(5,2) NOT NULL DEFAULT 0');
  }
  if (!(await column('bid_requests', 'payment_fee_jpy'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN payment_fee_jpy INT NULL');
  }
  // Phiên đăng nhập: có "ghi nhớ đăng nhập" (60 ngày) hay không.
  if (!(await column('sessions', 'remember'))) {
    await p.query('ALTER TABLE sessions ADD COLUMN remember TINYINT(1) NOT NULL DEFAULT 1');
  }
  // Lần cuối khách xem popup "Quy trình đấu giá" (nhắc lại sau N giờ).
  if (!(await column('users', 'process_seen_at'))) {
    await p.query('ALTER TABLE users ADD COLUMN process_seen_at DATETIME NULL');
  }
  // Khách chọn nhận email thông báo tình trạng đơn hàng (mặc định có).
  if (!(await column('users', 'email_notify'))) {
    await p.query('ALTER TABLE users ADD COLUMN email_notify TINYINT(1) NOT NULL DEFAULT 1');
  }
  // Số điện thoại khách (đối soát khi nhận hàng, in trên phiếu nhận hàng).
  if (!(await column('users', 'phone'))) {
    await p.query('ALTER TABLE users ADD COLUMN phone VARCHAR(20) NULL');
  }
  if (!(await column('bid_requests', 'intl_surcharge_vnd'))) {
    await p.query(`ALTER TABLE bid_requests
      ADD COLUMN intl_surcharge_vnd BIGINT NULL, ADD COLUMN intl_surcharge_note VARCHAR(255) NULL`);
  }
  if (!(await column('bid_requests', 'jp_tracking'))) {
    await p.query(`ALTER TABLE bid_requests
      ADD COLUMN jp_carrier VARCHAR(20) NULL, ADD COLUMN jp_tracking VARCHAR(60) NULL, ADD COLUMN jp_tracking_url VARCHAR(500) NULL,
      ADD COLUMN jp_last_status VARCHAR(300) NULL, ADD COLUMN jp_checked_at DATETIME NULL,
      ADD COLUMN jp_arrived_at DATETIME NULL, ADD COLUMN vn_arrived_at DATETIME NULL`);
  }
  if (!(await column('bid_requests', 'delivery_method'))) {
    await p.query(`ALTER TABLE bid_requests
      ADD COLUMN delivery_method VARCHAR(10) NULL, ADD COLUMN delivery_status VARCHAR(16) NULL,
      ADD COLUMN delivery_name VARCHAR(100) NULL, ADD COLUMN delivery_phone VARCHAR(20) NULL,
      ADD COLUMN delivery_address VARCHAR(500) NULL, ADD COLUMN delivery_warehouse_id INT UNSIGNED NULL,
      ADD COLUMN delivery_note VARCHAR(500) NULL, ADD COLUMN delivery_tracking VARCHAR(120) NULL,
      ADD COLUMN delivery_updated_at DATETIME NULL`);
  }
  // Đơn đã hoàn thành (khách đã nhận hàng) – admin đánh dấu hoặc giao/nhận xong.
  if (!(await column('bid_requests', 'finished_at'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN finished_at DATETIME NULL');
    // Đơn đã giao/nhận xong từ trước: coi là hoàn thành, bỏ khỏi giỏ hàng.
    await p.query("UPDATE bid_requests SET finished_at = COALESCE(delivery_updated_at, UTC_TIMESTAMP()) WHERE delivery_status = 'delivered'");
    await p.query(`DELETE c FROM cart_items c JOIN bid_requests b ON b.user_id = c.user_id AND b.auction_id = c.auction_id
      WHERE b.finished_at IS NOT NULL`);
  }
  if (!(await column('users', 'terms_version'))) {
    await p.query('ALTER TABLE users ADD COLUMN terms_version INT UNSIGNED NULL, ADD COLUMN terms_accepted_at DATETIME NULL');
  }
  if (!(await column('users', 'tier_override'))) {
    await p.query('ALTER TABLE users ADD COLUMN tier_override VARCHAR(16) NULL');
  }
  if (!(await column('users', 'email_verified_at'))) {
    await p.query('ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL');
  }
  const [[userStatus]] = await p.query(
    "SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'status'",
    [db],
  );
  if (userStatus && !String(userStatus.t).includes("'unverified'")) {
    await p.query("ALTER TABLE users MODIFY status ENUM('active','locked','unverified') NOT NULL DEFAULT 'active'");
  }
  if (!(await column('bid_requests', 'outbid_price_jpy'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN outbid_price_jpy INT UNSIGNED NULL, ADD COLUMN outbid_at DATETIME NULL');
  }
  if (!(await column('bid_requests', 'ship_fee_jpy'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN ship_fee_jpy INT UNSIGNED NULL, ADD COLUMN ship_status VARCHAR(16) NULL');
  }
  if (!(await column('bid_requests', 'extra_fee_vnd'))) {
    await p.query('ALTER TABLE bid_requests ADD COLUMN extra_fee_vnd BIGINT NOT NULL DEFAULT 0 AFTER final_price_jpy');
  }
  const [[txType]] = await p.query(
    "SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'wallet_transactions' AND COLUMN_NAME = 'type'",
    [db],
  );
  if (txType && !String(txType.t).includes("'refund'")) {
    await p.query("ALTER TABLE wallet_transactions MODIFY type ENUM('topup','adjust','deposit_hold','deposit_refund','payment','refund') NOT NULL");
  }
  for (const [col, def] of Object.entries(autoCols)) {
    if (!(await column('bid_requests', col))) await p.query(`ALTER TABLE bid_requests ADD COLUMN ${col} ${def}`);
  }
  if ((await column('settings', 'value')) === 'varchar') {
    await p.query('ALTER TABLE settings MODIFY value TEXT NOT NULL');
  }
}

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
  await migrate(p);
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

/**
 * Chạy fn(conn) trong một giao dịch: lỗi thì rollback toàn bộ.
 * conn.q(sql, params) trả về mảng bản ghi; conn.one(sql, params) trả về bản ghi đầu.
 */
export async function withTransaction(fn) {
  const conn = await getPool().getConnection();
  const wrapped = {
    q: async (sql, params = []) => (await conn.execute(sql, params))[0],
    one: async (sql, params = []) => (await conn.execute(sql, params))[0][0] ?? null,
  };
  try {
    await conn.beginTransaction();
    const result = await fn(wrapped);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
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
let lastSettings = null;
/** Cài đặt đã tải gần nhất (đồng bộ, có thể null khi chưa tải lần nào). */
export function cachedSettings() {
  return lastSettings;
}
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
    // Khách chưa đăng nhập xem được trang chủ / danh mục / tìm kiếm, nhưng phải đăng ký mới xem chi tiết sản phẩm (mặc định bật).
    requireLoginItem: map.require_login_item !== '0',
    bidsEnabled: map.bids_enabled !== '0',
    // Nhánh 2 Yahoo!フリマ: mặc định ẩn (Yahoo!フリマ có thể không trả dữ liệu cho máy chủ).
    fleamaEnabled: map.fleama_enabled === '1',
    bidDepositVnd: Number(map.bid_deposit_vnd ?? DEFAULT_SETTINGS.bid_deposit_vnd),
    paymentDeadlineDays: Math.min(30, Math.max(1, Math.floor(Number(map.payment_deadline_days ?? DEFAULT_SETTINGS.payment_deadline_days)) || 3)),
    paymentAutoForfeit: map.payment_auto_forfeit === '1',
    autoWinEnabled: (map.auto_win_enabled ?? DEFAULT_SETTINGS.auto_win_enabled) !== '0',
    paymentFeeJpy: Number(map.payment_fee_jpy ?? DEFAULT_SETTINGS.payment_fee_jpy) || 0,
    orderRetentionDays: Math.max(0, Math.floor(Number(map.order_retention_days ?? DEFAULT_SETTINGS.order_retention_days) || 0)),
    bidMinBalanceVnd: Number(map.bid_min_balance_vnd ?? DEFAULT_SETTINGS.bid_min_balance_vnd),
    bidFeePercent: Number(map.bid_fee_percent ?? 0),
    bidFeeFixedVnd: Number(map.bid_fee_fixed_vnd ?? 0),
    memberTiersRaw: map.member_tiers || '',
    topupInstructions: map.topup_instructions ?? '',
    bank: {
      bin: map.bank_bin ?? DEFAULT_SETTINGS.bank_bin,
      name: map.bank_name ?? DEFAULT_SETTINGS.bank_name,
      account: map.bank_account ?? DEFAULT_SETTINGS.bank_account,
      accountName: map.bank_account_name ?? DEFAULT_SETTINGS.bank_account_name,
    },
    topupContentPrefix: map.topup_content_prefix ?? '',
    topupMinVnd: Number(map.topup_min_vnd ?? DEFAULT_SETTINGS.topup_min_vnd),
    shipDestPref: /^\d{2}$/.test(map.ship_dest_pref || '') ? map.ship_dest_pref : '27',
    zaloPhone: map.zalo_phone ?? DEFAULT_SETTINGS.zalo_phone,
    intlPrepayRequired: (map.intl_prepay_required ?? DEFAULT_SETTINGS.intl_prepay_required) !== '0',
    shippingRatesHtml: map.shipping_rates_html || '',
    smtp: {
      host: map.smtp_host || '',
      port: Number(map.smtp_port) || 587,
      secure: map.smtp_secure === '1',
      user: map.smtp_user || '',
      passwordSet: !!map.smtp_pass_enc,
      fromEmail: map.smtp_from_email || '',
      fromName: map.smtp_from_name ?? DEFAULT_SETTINGS.smtp_from_name,
    },
    siteUrl: map.site_url || '',
    emailVerifyRequired: map.email_verify_required === '1',
    orderEmailEnabled: (map.order_email_enabled ?? DEFAULT_SETTINGS.order_email_enabled) === '1',
    processHtml: map.process_html || '',
    processPopupEnabled: (map.process_popup_enabled ?? DEFAULT_SETTINGS.process_popup_enabled) === '1',
    processPopupHours: Number(map.process_popup_hours ?? DEFAULT_SETTINGS.process_popup_hours) || 12,
    verifyTemplate: { subject: map.verify_subject ?? DEFAULT_SETTINGS.verify_subject, body: map.verify_body ?? DEFAULT_SETTINGS.verify_body },
    autoBidEnabled: map.auto_bid_enabled === '1',
    autoBidDryRun: map.auto_bid_dry_run !== '0',
  };
  settingsCache = { value, expires: Date.now() + SETTINGS_TTL_MS };
  lastSettings = value;
  return value;
}

/** Đọc một cài đặt thô (dùng cho giá trị bí mật như mật khẩu SMTP đã mã hóa, không trả ra ngoài). */
export async function getRawSetting(key) {
  const row = await one('SELECT value FROM settings WHERE skey = ?', [key]);
  return row?.value ?? '';
}

export async function setSetting(key, value, userId = null) {
  await query(
    `INSERT INTO settings (skey, value, updated_by, updated_at) VALUES (?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
    [key, String(value), userId],
  );
  settingsCache = null;
}
