#!/usr/bin/env bash
# Cập nhật website lên phiên bản mới nhất trên GitHub.
#   sudo bash deploy/update.sh            # chỉ cập nhật khi GitHub có commit mới
#   sudo FORCE=1 bash deploy/update.sh    # build lại kể cả khi không có gì mới
#   sudo BRANCH=main bash deploy/update.sh
#   sudo SKIP_BACKUP=1 bash deploy/update.sh   # bỏ qua bước sao lưu database
#
# Các bước: lấy code mới -> sao lưu MariaDB -> build và khởi động lại (deploy/install.sh) -> kiểm tra.
# Toàn bộ nằm trong hàm main để bash đọc hết script trước khi chạy (git pull có thể sửa chính file này).
set -euo pipefail

main() {
  cd "$(dirname "$0")/.."
  local dir
  dir="$(pwd)"

  if [ "$(id -u)" -ne 0 ]; then
    echo "Hãy chạy bằng sudo: sudo bash deploy/update.sh" >&2
    exit 1
  fi

  # Thư mục do root clone, tránh lỗi "dubious ownership" của git.
  git config --global --get-all safe.directory | grep -qx "$dir" || git config --global --add safe.directory "$dir"

  local branch old new
  branch="${BRANCH:-$(git rev-parse --abbrev-ref HEAD)}"
  old="$(git rev-parse --short HEAD)"

  echo "==> Lấy code mới từ GitHub (nhánh $branch)..."
  git fetch --prune origin "$branch"
  new="$(git rev-parse --short "origin/$branch")"

  if [ "$old" = "$new" ] && [ "${FORCE:-0}" != "1" ]; then
    echo "Đã là phiên bản mới nhất ($old). Không cần cập nhật."
    exit 0
  fi

  # Sao lưu database trước khi cập nhật (giữ 14 ngày).
  if [ "${SKIP_BACKUP:-0}" != "1" ] && [ -f .env ] && docker compose ps --status running -q db 2>/dev/null | grep -q .; then
    mkdir -p backups
    local file="backups/db-$(date +%F-%H%M%S)-before-$new.sql.gz"
    echo "==> Sao lưu database: $file"
    if ! docker compose exec -T db sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction "$MARIADB_DATABASE"' \
      | gzip > "$file"; then
      rm -f "$file"
      echo "Sao lưu database thất bại, dừng cập nhật để an toàn. Xem: docker compose logs db" >&2
      echo "Muốn bỏ qua bước sao lưu: sudo SKIP_BACKUP=1 bash deploy/update.sh" >&2
      exit 1
    fi
    find backups -name 'db-*.sql.gz' -mtime +14 -delete || true
  fi

  if [ "$old" != "$new" ]; then
    echo "==> Cập nhật $old -> $new"
    git log --oneline "$old..origin/$branch" | head -n 20 || true
    if [ "$(git rev-parse --abbrev-ref HEAD)" != "$branch" ]; then
      git checkout "$branch"
    fi
    if ! git merge --ff-only "origin/$branch"; then
      echo "Không cập nhật được: thư mục trên VPS có thay đổi khác với GitHub." >&2
      echo "Xem bằng 'git status'. Nếu không cần giữ thay đổi đó: git reset --hard origin/$branch" >&2
      exit 1
    fi
  fi

  echo "==> Build và khởi động lại..."
  bash deploy/install.sh

  echo
  echo "==> Đã triển khai phiên bản $(git rev-parse --short HEAD): $(git log -1 --pretty=%s)"
}

main "$@"
