#!/usr/bin/env bash
# Chuyển website sang tên miền mới (vĩnh viễn). Tên miền cũ tự chuyển hướng 301 về tên miền mới.
#   sudo bash deploy/change-domain.sh omise.vn
#   sudo NO_REDIRECT=1 bash deploy/change-domain.sh omise.vn   # bỏ hẳn tên miền cũ (không chuyển hướng)
#   sudo SKIP_DNS_CHECK=1 bash deploy/change-domain.sh omise.vn # bỏ qua bước kiểm tra DNS
#
# Việc script làm:
#   1. Ghi DOMAIN, PUBLIC_URL, OLD_DOMAINS vào .env
#   2. Đặt "Địa chỉ website" trong cơ sở dữ liệu = https://<tên miền mới> (link trong email, Google Drive…)
#   3. Khởi động lại Caddy (tự xin chứng chỉ HTTPS cho tên miền mới) và ứng dụng
set -euo pipefail

main() {
  cd "$(dirname "$0")/.."
  if [ "$(id -u)" -ne 0 ]; then
    echo "Hãy chạy bằng sudo: sudo bash deploy/change-domain.sh <tên-miền-mới>" >&2
    exit 1
  fi
  local new="${1:-}"
  new="$(printf '%s' "$new" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##')"
  if ! printf '%s' "$new" | grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$'; then
    echo "Tên miền không hợp lệ. Ví dụ: sudo bash deploy/change-domain.sh omise.vn" >&2
    exit 1
  fi
  [ -f .env ] || { echo "Không thấy file .env – hãy chạy deploy/install.sh trước." >&2; exit 1; }

  get_env() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | tr -d '"' || true; }
  set_env() {
    if grep -qE "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi
  }

  local old ip resolved
  old="$(get_env DOMAIN)"
  echo "==> Tên miền hiện tại: ${old:-<chưa có>}  ->  mới: $new"

  # Kiểm tra DNS: tên miền mới phải trỏ về VPS này thì mới xin được chứng chỉ HTTPS.
  ip="$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
  # Hỏi DNS công cộng trước (máy chủ DNS của VPS có thể còn nhớ nameserver cũ tới vài giờ sau khi đổi).
  resolve() {
    local r=""
    if command -v dig >/dev/null 2>&1; then
      for ns in 1.1.1.1 8.8.8.8; do
        r="$(dig +short +time=3 +tries=1 A "$1" @"$ns" 2>/dev/null | grep -E '^[0-9.]+$' | head -n1 || true)"
        [ -n "$r" ] && break
      done
    fi
    [ -n "$r" ] || r="$(getent ahostsv4 "$1" 2>/dev/null | awk '{print $1; exit}' || true)"
    printf '%s' "$r"
  }
  resolved="$(resolve "$new")"
  if [ -z "$resolved" ] && [ "${SKIP_DNS_CHECK:-0}" != "1" ]; then
    echo "!! $new chưa có bản ghi DNS. Tạo bản ghi A: $new -> $ip rồi chạy lại." >&2
    exit 1
  fi
  if [ -n "$resolved" ] && [ "$resolved" != "$ip" ]; then
    echo "!! $new đang trỏ về $resolved, không phải IP của VPS này ($ip)."
    echo "   - Dùng Cloudflare: để Let's Encrypt cấp chứng chỉ, hãy TẠM chuyển bản ghi $new sang 'DNS only' (đám mây xám),"
    echo "     chạy lại script này, cấp xong mới bật lại đám mây cam với SSL/TLS = Full (strict)."
    echo "   - Không dùng Cloudflare: sửa bản ghi A về $ip rồi chạy lại."
    read -r -p "   Vẫn tiếp tục? [y/N] " ok
    [ "${ok:-n}" = "y" ] || exit 1
  fi

  # Tên miền phụ: tên miền cũ + www.<mới> (nếu có DNS) -> chuyển hướng 301 về tên miền mới.
  local olds=""
  if [ "${NO_REDIRECT:-0}" != "1" ]; then
    local list=()
    IFS=',' read -r -a prev <<< "$(get_env OLD_DOMAINS)"
    for d in "${prev[@]}" "$old"; do
      d="$(printf '%s' "$d" | tr -d ' ')"
      [ -n "$d" ] && [ "$d" != "$new" ] && [[ ! " ${list[*]-} " == *" $d "* ]] && list+=("$d")
    done
    if [ -n "$(resolve "www.$new")" ] && [[ ! " ${list[*]-} " == *" www.$new "* ]]; then list+=("www.$new"); fi
    olds="$(IFS=','; echo "${list[*]-}" | sed 's/,/, /g')"
  fi

  set_env DOMAIN "$new"
  set_env PUBLIC_URL "https://$new"
  set_env OLD_DOMAINS "\"$olds\""
  echo "==> Đã ghi .env: DOMAIN=$new, PUBLIC_URL=https://$new, OLD_DOMAINS=${olds:-<không>}"

  echo "==> Khởi động lại Caddy và ứng dụng..."
  docker compose --profile https up -d --build

  # Địa chỉ website trong cài đặt (link email, Redirect URI Google Drive).
  local tries=0
  until docker compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" -e "SELECT 1" "$MARIADB_DATABASE"' >/dev/null 2>&1; do
    tries=$((tries + 1)); [ "$tries" -ge 30 ] && break; sleep 2
  done
  docker compose exec -T db sh -c "mariadb -uroot -p\"\$MARIADB_ROOT_PASSWORD\" \"\$MARIADB_DATABASE\" -e \"INSERT INTO settings (skey, value, updated_at) VALUES ('site_url', 'https://$new', UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at)\"" \
    && echo "==> Đã đặt Địa chỉ website = https://$new" \
    || echo "!! Chưa cập nhật được Địa chỉ website – vào /admin → Email để sửa tay."
  docker compose restart app >/dev/null

  echo "==> Chờ chứng chỉ HTTPS (có thể mất 1–2 phút)..."
  local i
  for i in $(seq 1 40); do
    if curl -fsS --max-time 5 "https://$new/healthz" >/dev/null 2>&1; then
      echo "Xong! Website: https://$new   Quản trị: https://$new/admin"
      [ -n "$olds" ] && echo "     Tên miền cũ chuyển hướng 301 về https://$new: $olds"
      echo
      echo "Việc cần làm thêm (xem README mục \"Đổi tên miền\"): cập nhật Redirect URI Google Drive, Search Console."
      exit 0
    fi
    sleep 3
  done
  echo "Chưa truy cập được https://$new. Xem log: docker compose logs --tail 80 caddy" >&2
  exit 1
}

main "$@"
