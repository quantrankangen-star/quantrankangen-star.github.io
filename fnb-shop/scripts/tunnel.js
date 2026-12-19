#!/usr/bin/env node
'use strict';
/**
 * Mở đường link HTTPS tạm thời (miễn phí, không cần tài khoản) tới phần mềm đang chạy trên máy này,
 * để điện thoại ở bất kỳ đâu mở được và CÀI ỨNG DỤNG (PWA) + nhận thông báo đẩy "Tiểu nhị".
 *
 * Dùng Cloudflare Quick Tunnel (cloudflared). Lần đầu sẽ tự tải cloudflared (~20–40MB) vào thư mục runtime/.
 *
 *   node scripts/tunnel.js [port]        (mặc định cổng 3000)
 *
 * Lưu ý: link đổi mỗi lần chạy, chỉ dùng để THỬ NGHIỆM. Khi bán thật hãy deploy lên VPS (DEPLOY.md).
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const PORT = Number(process.argv[2] || process.env.PORT || 3000);
// Bản đóng gói: <gói>/runtime ; khi chạy từ mã nguồn: data/bin
const PKG_RUNTIME = path.resolve(__dirname, '..', '..', 'runtime');
const RUNTIME = process.env.FNB_RUNTIME_DIR || (fs.existsSync(PKG_RUNTIME) ? PKG_RUNTIME : path.resolve(__dirname, '..', 'data', 'bin'));
const BASE = 'https://github.com/cloudflare/cloudflared/releases/latest/download/';

function assetName() {
  const arch = os.arch() === 'arm64' ? 'arm64' : 'amd64';
  if (process.platform === 'win32') return { file: `cloudflared-windows-${arch}.exe`, bin: 'cloudflared.exe' };
  if (process.platform === 'darwin') return { file: `cloudflared-darwin-${arch}.tgz`, bin: 'cloudflared', tgz: true };
  return { file: `cloudflared-linux-${arch}`, bin: 'cloudflared' };
}

function findOnPath(name) {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], { stdio: ['ignore', 'pipe', 'ignore'] });
    return String(out).split(/\r?\n/)[0].trim() || null;
  } catch {
    return null;
  }
}

async function ensureCloudflared() {
  const a = assetName();
  const local = path.join(RUNTIME, a.bin);
  if (fs.existsSync(local)) return local;
  const sys = findOnPath('cloudflared');
  if (sys) return sys;
  fs.mkdirSync(RUNTIME, { recursive: true });
  console.log(`⏬ Đang tải cloudflared (lần đầu) từ GitHub: ${a.file} ...`);
  const res = await fetch(BASE + a.file, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Tải cloudflared thất bại: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (a.tgz) {
    const tmp = path.join(RUNTIME, a.file);
    fs.writeFileSync(tmp, buf);
    execFileSync('tar', ['-xzf', tmp, '-C', RUNTIME]);
    fs.unlinkSync(tmp);
  } else {
    fs.writeFileSync(local, buf);
  }
  if (process.platform !== 'win32') fs.chmodSync(local, 0o755);
  if (process.platform === 'darwin') {
    try {
      execFileSync('xattr', ['-d', 'com.apple.quarantine', local], { stdio: 'ignore' });
    } catch {}
  }
  console.log(`✅ Đã tải xong: ${local}`);
  return local;
}

async function checkServer() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/store`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch {
    return false;
  }
}

async function printQR(url) {
  try {
    const QR = require(require.resolve('qrcode', { paths: [path.resolve(__dirname, '..')] }));
    console.log(await QR.toString(url, { type: 'terminal', small: true }));
  } catch {
    /* không có thư viện qrcode: bỏ qua */
  }
}

(async () => {
  if (!(await checkServer())) {
    console.log(`⚠️  Chưa thấy phần mềm chạy ở cổng ${PORT}. Hãy mở "Chạy thử" trước rồi chạy lại cửa sổ này.`);
    if (process.stdin.isTTY) await new Promise((r) => setTimeout(r, 8000));
    process.exit(1);
  }
  const bin = await ensureCloudflared();
  console.log('🔗 Đang mở đường link HTTPS tạm thời... (10–20 giây)');
  const cf = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let shown = false;
  const onData = async (d) => {
    const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (!m || shown) return;
    shown = true;
    const url = m[0];
    // Chờ DNS của link mới có hiệu lực
    await new Promise((r) => setTimeout(r, 4000));
    console.log('\n================================================================');
    console.log(' ✅ ĐÃ CÓ LINK HTTPS (giữ cửa sổ này mở trong lúc thử nghiệm)');
    console.log('================================================================');
    console.log(` 📱 Quản trị / cài app cho chủ quán & tiểu nhị:  ${url}/admin`);
    console.log(` 🍜 Menu cho khách đặt món:                     ${url}/`);
    console.log('\n Quét mã QR dưới đây bằng camera điện thoại để mở trang quản trị:\n');
    await printQR(`${url}/admin`);
    console.log(' Cài app lên điện thoại:');
    console.log('   • Android (Chrome): menu ⋮ → "Cài đặt ứng dụng" / "Thêm vào màn hình chính"');
    console.log('   • iPhone (Safari):  nút Chia sẻ → "Thêm vào MH chính" (cần iOS 16.4+ để nhận thông báo)');
    console.log('   Sau đó mở app → đăng nhập → Chuông báo đơn → "Bật thông báo trên máy này".');
    console.log('\n Mẹo: vào Quản trị → QR & Link menu để in QR bàn theo link này (QR đổi khi chạy lại).');
    console.log(' Đóng cửa sổ này (hoặc Ctrl+C) để tắt link.\n');
  };
  cf.stdout.on('data', onData);
  cf.stderr.on('data', onData);
  cf.on('exit', (code) => {
    console.log(`cloudflared đã dừng (mã ${code}).`);
    process.exit(code || 0);
  });
  const stop = () => cf.kill();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  setTimeout(() => {
    if (!shown) console.log('⏳ Chưa nhận được link sau 60 giây. Kiểm tra kết nối Internet hoặc tường lửa.');
  }, 60000);
})().catch((e) => {
  console.error('❌', e.message);
  process.exit(1);
});
