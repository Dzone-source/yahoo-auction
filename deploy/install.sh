#!/usr/bin/env bash
# Cài đặt / cập nhật Đấu Giá Nhật trên Ubuntu bằng Docker.
# Chạy trong thư mục mã nguồn:  sudo bash deploy/install.sh
# Tùy chọn: DOMAIN=example.com sudo -E bash deploy/install.sh   (bật HTTPS tự động)
set -euo pipefail

cd "$(dirname "$0")/.."

if [ "$(id -u)" -ne 0 ]; then
  echo "Hãy chạy bằng sudo: sudo bash deploy/install.sh" >&2
  exit 1
fi

# 1. Cài Docker nếu chưa có (script chính thức của Docker).
if ! command -v docker >/dev/null 2>&1; then
  echo "==> Đang cài Docker..."
  apt-get update -y
  apt-get install -y ca-certificates curl
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "==> Đang cài Docker Compose plugin..."
  apt-get update -y && apt-get install -y docker-compose-plugin
fi

# 2. Tạo file cấu hình .env nếu chưa có.
if [ ! -f .env ]; then
  cp .env.example .env
  echo "==> Đã tạo .env từ .env.example"
fi

get_env() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | tr -d '"' || true; }
set_env() {
  if grep -qE "^$1=" .env; then
    sed -i "s|^$1=.*|$1=$2|" .env
  else
    echo "$1=$2" >> .env
  fi
}
# Chỉ đặt giá trị khi biến đang trống/chưa có (không ghi đè cấu hình của bạn).
default_env() { [ -n "$(get_env "$1")" ] || set_env "$1" "$2"; }
random_secret() { tr -dc 'A-Za-z0-9' </dev/urandom | head -c "${1:-24}" || true; }

# Ghi DOMAIN / ADMIN_EMAIL nếu được truyền qua biến môi trường.
[ -n "${DOMAIN:-}" ] && set_env DOMAIN "$DOMAIN"
[ -n "${ADMIN_EMAIL:-}" ] && set_env ADMIN_EMAIL "$ADMIN_EMAIL"
DOMAIN_IN_ENV="$(get_env DOMAIN)"

# Bổ sung biến còn thiếu (kể cả với .env tạo từ phiên bản cũ) và sinh mật khẩu ngẫu nhiên.
default_env DB_NAME yahoo_auction
default_env DB_USER yahoo
default_env DB_PASSWORD "$(random_secret 32)"
default_env DB_ROOT_PASSWORD "$(random_secret 32)"
default_env SECRET_KEY "$(random_secret 48)"
NEW_ADMIN_PASSWORD=""
if [ -z "$(get_env ADMIN_EMAIL)" ]; then
  set_env ADMIN_EMAIL "admin@${DOMAIN_IN_ENV:-yahoo-auction.local}"
fi
if [ -z "$(get_env ADMIN_PASSWORD)" ]; then
  NEW_ADMIN_PASSWORD="$(random_secret 16)"
  set_env ADMIN_PASSWORD "$NEW_ADMIN_PASSWORD"
fi
chmod 600 .env

# 3. Build và chạy.
if [ -n "$DOMAIN_IN_ENV" ]; then
  echo "==> Chạy kèm HTTPS cho tên miền: $DOMAIN_IN_ENV"
  docker compose --profile https up -d --build
else
  # Không có tên miền: mở trực tiếp cổng ứng dụng ra ngoài.
  if grep -q '^APP_BIND=127.0.0.1' .env; then
    sed -i 's|^APP_BIND=.*|APP_BIND=0.0.0.0|' .env
  fi
  docker compose up -d --build
fi

docker image prune -f >/dev/null 2>&1 || true

echo
echo "==> Đang chờ ứng dụng khởi động..."
APP_PORT_VAL="$(get_env APP_PORT)"; APP_PORT_VAL="${APP_PORT_VAL:-3000}"
READY=0
for _ in $(seq 1 90); do
  if curl -fsS "http://127.0.0.1:${APP_PORT_VAL}/healthz" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 2
done
if [ "$READY" -ne 1 ]; then
  echo "Ứng dụng chưa sẵn sàng. Xem lỗi bằng: docker compose logs --tail 100 app db" >&2
  exit 1
fi

IP="$(hostname -I | awk '{print $1}')"
if [ -n "$DOMAIN_IN_ENV" ]; then
  SITE="https://$DOMAIN_IN_ENV"
else
  SITE="http://$IP:$APP_PORT_VAL"
fi
echo "Xong! Website:   $SITE"
echo "      Quản trị:  $SITE/admin"
echo "      Email quản trị: $(get_env ADMIN_EMAIL)"
if [ -n "$NEW_ADMIN_PASSWORD" ]; then
  echo "      Mật khẩu quản trị (mới tạo, hãy lưu lại): $NEW_ADMIN_PASSWORD"
else
  echo "      Mật khẩu quản trị: xem ADMIN_PASSWORD trong .env (nếu chưa đổi trên web)"
fi
echo "Xem log:   docker compose logs -f app"
