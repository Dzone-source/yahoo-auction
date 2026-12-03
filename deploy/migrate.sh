#!/usr/bin/env bash
# Chuyển toàn bộ website (mã nguồn, .env, database, ảnh, chứng chỉ HTTPS) sang VPS mới – một lệnh.
#
# Chạy trên VPS CŨ, trong thư mục mã nguồn:
#   sudo bash deploy/migrate.sh root@IP-VPS-MỚI
#
# Tùy chọn (biến môi trường):
#   SSH_PORT=2222            cổng SSH của VPS mới (mặc định 22)
#   TARGET_DIR=/opt/yahoo-auction   thư mục cài trên VPS mới (mặc định: giống thư mục hiện tại)
#   KEEP_OLD_RUNNING=1       không tạm dừng website cũ khi sao chép (mặc định: tạm dừng app để
#                            không mất đơn/nạp tiền phát sinh trong lúc chuyển; database vẫn chạy)
#
# Không SSH trực tiếp được từ VPS cũ sang VPS mới? Làm 2 bước thủ công:
#   VPS cũ:  sudo bash deploy/migrate.sh export            -> tạo /root/omise-migrate-*.tar.gz
#            (tải file đó và deploy/migrate.sh sang VPS mới bằng scp/WinSCP…)
#   VPS mới: sudo bash migrate.sh import /root/omise-migrate-*.tar.gz
#
# Gói chuyển chứa mật khẩu và khóa bí mật (.env): chỉ root đọc được, tự xóa sau khi nhập xong.
set -euo pipefail

say() { printf '\n==> %s\n' "$*" >&2; }
die() { printf '\nLỖI: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Hãy chạy bằng sudo."

SELF="$(readlink -f "$0")"
SSH_PORT="${SSH_PORT:-22}"
TAR_IMAGE="mariadb:11"   # dùng image database (máy nào cũng có) để đóng gói volume, khỏi tải thêm
SSH_CTL="/tmp/omise-migrate-ssh-%r@%h:%p"
SSH_OPTS=(-p "$SSH_PORT" -o ControlMaster=auto -o "ControlPath=$SSH_CTL" -o ControlPersist=15m -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30)

project_name() { docker compose config 2>/dev/null | awk '/^name:/{print $2; exit}'; }

# Lưu một volume Docker thành file .tar.gz (bỏ qua nếu volume không tồn tại).
volume_export() {
  local vol="$1" out="$2"
  if docker volume inspect "$vol" >/dev/null 2>&1; then
    docker run --rm -v "$vol:/v:ro" "$TAR_IMAGE" sh -c 'cd /v && tar czf - .' > "$out"
  fi
}
volume_import() {
  local vol="$1" file="$2" proj="$3" short="$4"
  [ -s "$file" ] || return 0
  # Gắn nhãn như Docker Compose tự tạo, để Compose nhận đúng volume (không cảnh báo "not created by Docker Compose").
  docker volume create --label "com.docker.compose.project=$proj" --label "com.docker.compose.volume=$short" "$vol" >/dev/null
  docker run --rm -i -v "$vol:/v" "$TAR_IMAGE" sh -c 'cd /v && tar xzf -' < "$file"
}

table_counts() {
  docker compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" -N "$MARIADB_DATABASE" -e "
    SELECT \"users\", COUNT(*) FROM users UNION ALL
    SELECT \"bid_requests\", COUNT(*) FROM bid_requests UNION ALL
    SELECT \"wallet_transactions\", COUNT(*) FROM wallet_transactions UNION ALL
    SELECT \"topup_requests\", COUNT(*) FROM topup_requests UNION ALL
    SELECT \"notifications\", COUNT(*) FROM notifications"' 2>/dev/null | tr '\t' '=' | sort
}

# ---------------------------------------------------------------------------------------------
# EXPORT: đóng gói trên VPS cũ. In ra đường dẫn gói ở dòng cuối.
# ---------------------------------------------------------------------------------------------
do_export() {
  cd "$(dirname "$SELF")/.."
  local src proj ts work bundle
  src="$(pwd)"
  [ -f .env ] || die "Không thấy file .env trong $src (hãy chạy trong thư mục website)."
  command -v docker >/dev/null || die "Máy này chưa có Docker."
  docker compose ps --status running -q db 2>/dev/null | grep -q . || die "Database (container db) không chạy. Bật lên: docker compose up -d db"
  proj="$(project_name)"
  ts="$(date +%Y%m%d-%H%M%S)"
  work="$(mktemp -d /root/omise-migrate-work.XXXXXX)"
  bundle="/root/omise-migrate-$ts.tar.gz"
  chmod 700 "$work"

  if [ "${KEEP_OLD_RUNNING:-0}" != "1" ]; then
    say "Tạm dừng website cũ (app) để dữ liệu không đổi trong lúc chuyển (database vẫn chạy)"
    docker compose stop app >/dev/null
    echo "   Muốn bật lại website cũ: docker compose start app" >&2
  fi

  say "Sao lưu database"
  docker compose exec -T db sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction --routines --triggers --hex-blob --default-character-set=utf8mb4 "$MARIADB_DATABASE"' \
    | gzip > "$work/db.sql.gz"
  [ "$(gzip -dc "$work/db.sql.gz" | head -c 100000 | grep -c 'CREATE TABLE')" -gt 0 ] || die "File sao lưu database trống."
  table_counts > "$work/counts.txt"
  echo "   $(du -h "$work/db.sql.gz" | cut -f1) – $(tr '\n' ' ' < "$work/counts.txt")" >&2

  say "Đóng gói mã nguồn (kèm lịch sử git) và .env"
  tar czf "$work/source.tar.gz" --exclude=./node_modules --exclude=./backups --exclude=./data --exclude='./omise-migrate-*' -C "$src" .

  say "Đóng gói ảnh chụp tự đặt giá và chứng chỉ HTTPS"
  volume_export "${proj}_app_data" "$work/app_data.tar.gz"
  volume_export "${proj}_caddy_data" "$work/caddy_data.tar.gz"

  {
    echo "created=$(date -Is)"
    echo "source_dir=$src"
    echo "project=$proj"
    echo "commit=$(git -C "$src" rev-parse --short HEAD 2>/dev/null || echo '?')"
    echo "branch=$(git -C "$src" rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
    echo "keep_running=${KEEP_OLD_RUNNING:-0}"
  } > "$work/manifest.txt"

  tar czf "$bundle" -C "$work" .
  chmod 600 "$bundle"
  rm -rf "$work"
  say "Đã tạo gói chuyển: $bundle ($(du -h "$bundle" | cut -f1))"
  BUNDLE="$bundle"
}

# ---------------------------------------------------------------------------------------------
# IMPORT: chạy trên VPS mới.
# ---------------------------------------------------------------------------------------------
install_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    say "Cài Docker"
    apt-get update -y
    apt-get install -y ca-certificates curl
    curl -fsSL https://get.docker.com | sh
    systemctl enable --now docker
  fi
  if ! docker compose version >/dev/null 2>&1; then
    apt-get update -y && apt-get install -y docker-compose-plugin
  fi
  command -v git >/dev/null 2>&1 || { apt-get update -y && apt-get install -y git; }
}

do_import() {
  local bundle="${1:-}" work src_dir dir proj
  [ -f "$bundle" ] || die "Không thấy gói chuyển: $bundle"
  work="$(mktemp -d /root/omise-migrate-import.XXXXXX)"
  chmod 700 "$work"
  tar xzf "$bundle" -C "$work"
  [ -f "$work/db.sql.gz" ] && [ -f "$work/source.tar.gz" ] || die "Gói chuyển không đúng định dạng."
  src_dir="$(grep '^source_dir=' "$work/manifest.txt" | cut -d= -f2-)"
  dir="${TARGET_DIR:-${src_dir:-/opt/yahoo-auction}}"

  install_docker

  if [ -f "$dir/.env" ] && [ "${FORCE:-0}" != "1" ]; then
    die "$dir đã có website (file .env). Muốn ghi đè: chạy lại với FORCE=1."
  fi
  say "Giải nén mã nguồn vào $dir"
  mkdir -p "$dir"
  tar xzf "$work/source.tar.gz" -C "$dir"
  chmod 600 "$dir/.env"
  cd "$dir"
  git config --global --get-all safe.directory 2>/dev/null | grep -qx "$dir" || git config --global --add safe.directory "$dir"
  proj="$(project_name)"

  if docker volume inspect "${proj}_db_data" >/dev/null 2>&1; then
    [ "${FORCE:-0}" = "1" ] || die "Máy này đã có database của website (${proj}_db_data). Muốn xóa và nhập lại: FORCE=1."
    docker compose down >/dev/null 2>&1 || true
    docker volume rm "${proj}_db_data" >/dev/null
  fi

  say "Khôi phục ảnh chụp và chứng chỉ HTTPS"
  volume_import "${proj}_app_data" "$work/app_data.tar.gz" "$proj" app_data
  volume_import "${proj}_caddy_data" "$work/caddy_data.tar.gz" "$proj" caddy_data

  say "Khởi động database mới và nhập dữ liệu"
  docker compose up -d db
  for i in $(seq 1 60); do
    docker compose exec -T db healthcheck.sh --connect --innodb_initialized >/dev/null 2>&1 && break
    [ "$i" -eq 60 ] && die "Database không khởi động được. Xem: docker compose logs db"
    sleep 3
  done
  gzip -dc "$work/db.sql.gz" | docker compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" --default-character-set=utf8mb4 "$MARIADB_DATABASE"'

  say "Kiểm tra số dữ liệu đã nhập"
  table_counts > "$work/counts-new.txt"
  if diff -q "$work/counts.txt" "$work/counts-new.txt" >/dev/null; then
    echo "   Khớp với VPS cũ: $(tr '\n' ' ' < "$work/counts-new.txt")"
  else
    echo "   VPS cũ: $(tr '\n' ' ' < "$work/counts.txt")"
    echo "   VPS mới: $(tr '\n' ' ' < "$work/counts-new.txt")"
    if grep -q '^keep_running=1' "$work/manifest.txt"; then
      echo "   (Website cũ vẫn chạy lúc sao lưu nên có thể lệch vài dòng – tiếp tục.)"
    else
      die "Số dữ liệu không khớp – dừng lại để kiểm tra."
    fi
  fi

  say "Build và chạy website"
  bash deploy/install.sh

  rm -rf "$work"
  rm -f "$bundle"
  local domain ip
  domain="$(grep -E '^DOMAIN=' .env | tail -n1 | cut -d= -f2- | tr -d '"' || true)"
  ip="$(curl -fsS -4 --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
  say "CHUYỂN XONG trên VPS mới ($ip), thư mục $dir"
  if [ -n "$domain" ]; then
    cat <<EOF
   Việc còn lại: đổi bản ghi DNS của $domain sang IP mới $ip
     - Cloudflare: DNS -> sửa bản ghi A "$domain" (và www nếu có) thành $ip
     - Tên miền cũ chuyển hướng (OLD_DOMAINS) cũng trỏ về $ip
   Trong lúc DNS chưa đổi xong, có thể kiểm tra trước bằng:
     curl -sk --resolve $domain:443:$ip https://$domain/healthz
EOF
  fi
}

# ---------------------------------------------------------------------------------------------
# PUSH: một lệnh trên VPS cũ -> đóng gói, gửi sang VPS mới, nhập và chạy.
# ---------------------------------------------------------------------------------------------
do_push() {
  local target="$1" bundle remote_tmp sudo_cmd
  [[ "$target" == *@* ]] || target="root@$target"
  say "Kiểm tra kết nối SSH tới $target (nhập mật khẩu VPS mới nếu được hỏi – chỉ một lần)"
  ssh "${SSH_OPTS[@]}" "$target" 'echo "   Đã kết nối: $(hostname) – $(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-?}")"' \
    || die "Không SSH được tới $target. Kiểm tra IP, mật khẩu/khóa SSH và cổng (SSH_PORT)."
  sudo_cmd=""
  [ "${target%%@*}" = "root" ] || sudo_cmd="sudo"

  do_export
  bundle="$BUNDLE"
  remote_tmp="/tmp/omise-migrate-$$"

  say "Gửi gói sang VPS mới"
  ssh "${SSH_OPTS[@]}" "$target" "mkdir -p $remote_tmp && chmod 700 $remote_tmp"
  scp -P "$SSH_PORT" -o "ControlPath=$SSH_CTL" "$bundle" "$SELF" "$target:$remote_tmp/"

  say "Cài đặt và khôi phục trên VPS mới (mất vài phút để build)"
  local env_pass="FORCE=${FORCE:-0}"
  [ -n "${TARGET_DIR:-}" ] && env_pass="$env_pass TARGET_DIR=$TARGET_DIR"
  ssh -t "${SSH_OPTS[@]}" "$target" "$sudo_cmd env $env_pass bash $remote_tmp/migrate.sh import $remote_tmp/$(basename "$bundle") && rm -rf $remote_tmp" \
    || die "Nhập trên VPS mới thất bại (xem lỗi ở trên). Website cũ vẫn còn nguyên: docker compose start app"

  rm -f "$bundle"
  say "Website cũ đang tạm dừng (app). Sau khi DNS trỏ sang VPS mới và mọi thứ ổn, có thể tắt hẳn VPS cũ."
  echo "   Muốn bật lại website cũ (quay lui): cd $(dirname "$SELF")/.. && docker compose start app"
}

case "${1:-}" in
  export) do_export; echo "$BUNDLE" ;;
  import) shift; do_import "${1:-}" ;;
  ""|-h|--help) sed -n '2,19p' "$SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) do_push "$1" ;;
esac
