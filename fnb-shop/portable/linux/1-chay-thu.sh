#!/bin/bash
# F&B Shop – chạy thử trên máy Mac. Đóng cửa sổ Terminal để tắt.
DIR="$(cd "$(dirname "$0")" && pwd)"

cd "$DIR/app" || exit 1
mkdir -p data
export HOST=0.0.0.0 PORT="${PORT:-3000}"
echo "Đang khởi động phần mềm... Trình duyệt sẽ tự mở trang Quản trị."
echo "Tài khoản thử: admin / admin123   (tiểu nhị: tieunhi / tieunhi123)"
( sleep 4; command -v xdg-open >/dev/null && xdg-open "http://localhost:$PORT/admin" >/dev/null 2>&1 ) &
"$DIR/runtime/bin/node" --env-file-if-exists=.env --disable-warning=ExperimentalWarning server/index.js
echo; read -n 1 -s -r -p "Phần mềm đã dừng. Nhấn phím bất kỳ để đóng..."
