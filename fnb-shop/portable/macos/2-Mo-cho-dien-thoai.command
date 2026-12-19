#!/bin/bash
# Mở link HTTPS tạm thời để điện thoại cài app & nhận thông báo. Đóng cửa sổ để tắt link.
DIR="$(cd "$(dirname "$0")" && pwd)"
xattr -dr com.apple.quarantine "$DIR" 2>/dev/null
cd "$DIR/app" || exit 1
"$DIR/runtime/bin/node" scripts/tunnel.js "${PORT:-3000}"
echo; read -n 1 -s -r -p "Nhấn phím bất kỳ để đóng..."
