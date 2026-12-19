#!/usr/bin/env bash
# Sao lưu CSDL + ảnh/âm thanh upload. Chạy hằng ngày bằng cron (xem DEPLOY.md).
# Dùng lệnh .backup của sqlite3 nên an toàn kể cả khi app đang chạy.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/fnb-shop/fnb-shop}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/fnb-shop}"
KEEP_DAYS="${KEEP_DAYS:-14}"

stamp="$(TZ=Asia/Ho_Chi_Minh date +%Y%m%d-%H%M)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$BACKUP_DIR"

sqlite3 "$APP_DIR/data/shop.db" ".backup '$work/shop.db'"
sqlite3 "$work/shop.db" "PRAGMA integrity_check;" | grep -qx ok
tar -czf "$BACKUP_DIR/fnb-$stamp.tar.gz" -C "$work" shop.db -C "$APP_DIR/data" uploads
find "$BACKUP_DIR" -name 'fnb-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
echo "Đã sao lưu: $BACKUP_DIR/fnb-$stamp.tar.gz"
