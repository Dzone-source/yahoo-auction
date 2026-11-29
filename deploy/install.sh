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

# Ghi DOMAIN vào .env nếu được truyền qua biến môi trường.
if [ -n "${DOMAIN:-}" ]; then
  if grep -q '^DOMAIN=' .env; then
    sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" .env
  else
    echo "DOMAIN=${DOMAIN}" >> .env
  fi
fi
DOMAIN_IN_ENV="$(grep -E '^DOMAIN=' .env | cut -d= -f2- | tr -d '"' || true)"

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
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$(grep -E '^APP_PORT=' .env | cut -d= -f2- || echo 3000)/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

IP="$(hostname -I | awk '{print $1}')"
if [ -n "$DOMAIN_IN_ENV" ]; then
  echo "Xong! Truy cập: https://$DOMAIN_IN_ENV"
else
  echo "Xong! Truy cập: http://$IP:$(grep -E '^APP_PORT=' .env | cut -d= -f2- || echo 3000)"
fi
echo "Xem log:   docker compose logs -f app"
