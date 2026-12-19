#!/usr/bin/env bash
# Đóng gói bản chạy thử "bấm đúp là chạy" (kèm Node.js) cho Windows / macOS / Linux,
# và gói tiện ích Claude Desktop (fnb-shop.mcpb).
#
#   scripts/build-portable.sh                 # tất cả: win-x64 mac-arm64 mac-x64 linux-x64
#   scripts/build-portable.sh win-x64         # chỉ 1 nền tảng
#
# Kết quả nằm trong dist/. Cần: curl, tar, zip, npm.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
DIST="$ROOT/dist"
WORK="$DIST/build"
NODE_MAJOR="${NODE_MAJOR:-22}"
TARGETS=("${@:-win-x64 mac-arm64 mac-x64 linux-x64}")
# shellcheck disable=SC2206
TARGETS=(${TARGETS[*]})
mkdir -p "$DIST" "$WORK/cache"

VERSION="$(node -p "require('./package.json').version")"
NODE_VER="$(curl -fsSL https://nodejs.org/dist/index.json | node -e "
  let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
    const v=JSON.parse(s).find(r=>r.version.startsWith('v${NODE_MAJOR}.'));console.log(v.version)})")"
echo "▶ Node.js $NODE_VER · fnb-shop $VERSION"

# --- 1. Gói Claude Desktop (.mcpb) ---
echo "▶ Đóng gói tiện ích Claude Desktop"
(cd mcp && npx -y @anthropic-ai/mcpb@2 pack . "$DIST/fnb-shop.mcpb" >/dev/null)
mkdir -p public/downloads && cp "$DIST/fnb-shop.mcpb" public/downloads/fnb-shop.mcpb

# --- 2. Mã nguồn ứng dụng + thư viện (thuần JavaScript, dùng chung mọi nền tảng) ---
APP="$WORK/app"
rm -rf "$APP" && mkdir -p "$APP"
cp -r server public scripts package.json package-lock.json .env.example README.md DEPLOY.md CHECKLIST.md "$APP/"
rm -f "$APP/scripts/build-portable.sh"
cat > "$APP/.env" <<'ENV'
# Cấu hình bản chạy thử. Bỏ dấu # ở đầu dòng để bật.
# Bắt đầu trống, không nạp món & đơn mẫu (xóa thư mục data trước):
# SEED_ON_EMPTY=0
# Tài khoản chủ quán tạo ở lần chạy đầu tiên:
# ADMIN_USERNAME=admin
# ADMIN_PASSWORD=admin123
ENV
(cd "$APP" && npm ci --omit=dev --no-audit --no-fund --silent)
if find "$APP/node_modules" -name '*.node' | grep -q .; then
  echo "✖ Có thư viện native (.node) – không thể dùng chung cho mọi nền tảng" >&2; exit 1
fi

for T in "${TARGETS[@]}"; do
  case "$T" in
    win-x64)   NODE_PKG="node-$NODE_VER-win-x64.zip";     OS=windows ;;
    mac-arm64) NODE_PKG="node-$NODE_VER-darwin-arm64.tar.gz"; OS=macos ;;
    mac-x64)   NODE_PKG="node-$NODE_VER-darwin-x64.tar.gz";   OS=macos ;;
    linux-x64) NODE_PKG="node-$NODE_VER-linux-x64.tar.xz";    OS=linux ;;
    *) echo "Nền tảng không hỗ trợ: $T" >&2; exit 1 ;;
  esac
  echo "▶ $T"
  [ -f "$WORK/cache/$NODE_PKG" ] || curl -fsSL -o "$WORK/cache/$NODE_PKG" "https://nodejs.org/dist/$NODE_VER/$NODE_PKG"
  NAME="FnB-Shop-$T"
  OUT="$WORK/$NAME"
  rm -rf "$OUT" && mkdir -p "$OUT/runtime"
  cp -r "$APP" "$OUT/app"
  EX="$WORK/ex-$T"; rm -rf "$EX" && mkdir -p "$EX"
  case "$NODE_PKG" in
    *.zip)    (cd "$EX" && unzip -q "$WORK/cache/$NODE_PKG") ;;
    *.tar.gz) tar -xzf "$WORK/cache/$NODE_PKG" -C "$EX" ;;
    *.tar.xz) tar -xJf "$WORK/cache/$NODE_PKG" -C "$EX" ;;
  esac
  SRC="$EX/${NODE_PKG%.zip}"; SRC="${SRC%.tar.gz}"; SRC="${SRC%.tar.xz}"
  if [ "$OS" = windows ]; then
    cp "$SRC/node.exe" "$SRC/LICENSE" "$OUT/runtime/"
    for f in portable/windows/*.bat; do sed 's/$/\r/' "$f" > "$OUT/$(basename "$f")"; done
    sed 's/$/\r/' portable/HUONG-DAN.txt > "$OUT/HUONG-DAN.txt"
  else
    mkdir -p "$OUT/runtime/bin" && cp "$SRC/bin/node" "$OUT/runtime/bin/" && cp "$SRC/LICENSE" "$OUT/runtime/"
    cp portable/"$OS"/* "$OUT/" && chmod +x "$OUT"/*.command "$OUT"/*.sh 2>/dev/null || true
    cp portable/HUONG-DAN.txt "$OUT/"
  fi
  cp "$DIST/fnb-shop.mcpb" "$OUT/"
  rm -rf "$EX"
  rm -f "$DIST/$NAME.zip"
  (cd "$WORK" && zip -qry "$DIST/$NAME.zip" "$NAME")
  echo "  ✔ dist/$NAME.zip ($(du -h "$DIST/$NAME.zip" | cut -f1))"
done
echo "✅ Xong. File trong $DIST"
