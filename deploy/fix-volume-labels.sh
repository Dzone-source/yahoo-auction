#!/usr/bin/env bash
# Sửa cảnh báo của Docker Compose sau khi chuyển VPS bằng deploy/migrate.sh (bản cũ):
#   WARN volume "yahoo-auction_app_data" already exists but was not created by Docker Compose
# Volume vẫn chứa đúng dữ liệu, chỉ thiếu nhãn của Compose. Script tạo lại volume có nhãn và chép nguyên dữ liệu
# (ảnh chụp tự đặt giá, chứng chỉ HTTPS). Database không bị đụng tới.
#
#   cd /opt/yahoo-auction && sudo bash deploy/fix-volume-labels.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" -eq 0 ] || { echo "Hãy chạy bằng sudo." >&2; exit 1; }

IMG="mariadb:11" # image có sẵn trên máy (dùng để chép file)
proj="$(docker compose config 2>/dev/null | awk '/^name:/{print $2; exit}')"
[ -n "$proj" ] || { echo "Không đọc được tên project (chạy trong thư mục website)." >&2; exit 1; }

count_files() { docker run --rm -v "$1:/v:ro" "$IMG" sh -c 'find /v | wc -l'; }

need=()
for short in app_data caddy_data caddy_config; do
  vol="${proj}_${short}"
  docker volume inspect "$vol" >/dev/null 2>&1 || continue
  label="$(docker volume inspect "$vol" --format '{{ index .Labels "com.docker.compose.project" }}' 2>/dev/null || true)"
  [ "$label" = "$proj" ] && continue
  need+=("$short")
done
if [ ${#need[@]} -eq 0 ]; then
  echo "Các volume đều đã đúng nhãn của Docker Compose – không cần sửa."
  exit 0
fi

echo "==> Cần gắn nhãn lại: ${need[*]}"
echo "==> Tạm dừng app và caddy (website gián đoạn vài giây)"
docker compose --profile https stop app caddy >/dev/null 2>&1 || true
docker compose --profile https rm -f app caddy >/dev/null 2>&1 || true

for short in "${need[@]}"; do
  vol="${proj}_${short}"
  tmp="${vol}_fixtmp"
  before="$(count_files "$vol")"
  echo "==> $vol ($before mục): sao chép tạm"
  docker volume rm "$tmp" >/dev/null 2>&1 || true
  docker volume create "$tmp" >/dev/null
  docker run --rm -v "$vol:/from:ro" -v "$tmp:/to" "$IMG" sh -c 'cd /from && tar cf - . | (cd /to && tar xpf -)'
  [ "$(count_files "$tmp")" = "$before" ] || { echo "Sao chép tạm không đủ dữ liệu – dừng, volume gốc vẫn nguyên." >&2; exit 1; }
  docker volume rm "$vol" >/dev/null
  docker volume create --label "com.docker.compose.project=$proj" --label "com.docker.compose.volume=$short" "$vol" >/dev/null
  docker run --rm -v "$tmp:/from:ro" -v "$vol:/to" "$IMG" sh -c 'cd /from && tar cf - . | (cd /to && tar xpf -)'
  after="$(count_files "$vol")"
  if [ "$after" != "$before" ]; then
    echo "Chép lại không khớp ($after/$before) – bản sao vẫn giữ trong volume $tmp, KHÔNG xóa." >&2
    exit 1
  fi
  docker volume rm "$tmp" >/dev/null
  echo "    xong ($after mục)"
done

echo "==> Chạy lại website"
if grep -qE '^DOMAIN=.+' .env 2>/dev/null; then
  docker compose --profile https up -d
else
  docker compose up -d
fi
echo "Đã sửa. Lần cập nhật sau sẽ không còn cảnh báo về volume."
