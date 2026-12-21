# 🚀 Triển khai lên VPS có HTTPS

Hướng dẫn cho **VPS Ubuntu 22.04 / 24.04** và một **tên miền riêng**. Khoảng 20–30 phút.
Kết quả: `https://order.tenquan.vn` (menu khách) và `https://order.tenquan.vn/admin` (quản trị), HTTPS tự gia hạn, app tự chạy lại khi lỗi hoặc khởi động lại máy, sao lưu hằng ngày.

> Trong hướng dẫn: thay `order.tenquan.vn` bằng tên miền của bạn, `IP_VPS` bằng địa chỉ IP của VPS.
> Các file cấu hình mẫu nằm trong thư mục [`deploy/`](deploy/).

## 0. Chuẩn bị

| Cần | Gợi ý |
|---|---|
| VPS | 1 vCPU, 1GB RAM, 20GB ổ là đủ cho 1 quán. Nên chọn máy chủ đặt ở Việt Nam hoặc Singapore để tải nhanh |
| Tên miền | Mua ở nhà đăng ký bất kỳ, có thể dùng tên miền con như `order.tenquan.vn` |
| Máy tính | Có SSH (Windows: PowerShell hoặc PuTTY; macOS/Linux: Terminal) |

**Trỏ tên miền về VPS**: trong trang quản lý DNS, tạo bản ghi **A**: tên `order` (hoặc `@`) → giá trị `IP_VPS`.
Nếu dùng Cloudflare, để **DNS only (mây xám)** để lấy chứng chỉ HTTPS dễ dàng.
Kiểm tra: `ping order.tenquan.vn` phải ra đúng `IP_VPS` (có thể mất vài phút đến vài giờ).

## 1. Đăng nhập & bảo vệ VPS

```bash
ssh root@IP_VPS

apt update && apt upgrade -y
apt install -y git curl sqlite3 ufw

# Tường lửa: chỉ mở SSH, HTTP, HTTPS
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443
ufw --force enable
```

## 2. Cài Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
node -v   # phải là v22.13 trở lên
```

## 3. Tải mã nguồn & cài đặt

```bash
# Tài khoản hệ thống riêng để chạy app (không chạy bằng root)
adduser --system --group --home /var/lib/fnb fnb

mkdir -p /opt/fnb-shop && chown fnb:fnb /opt/fnb-shop
sudo -u fnb git clone --depth 1 -b claude/awesome-edison-wijkzl \
  https://github.com/quantrankangen-star/quantrankangen-star.github.io.git /opt/fnb-shop

cd /opt/fnb-shop/fnb-shop
sudo -u fnb npm ci --omit=dev
sudo -u fnb mkdir -p data
```

> Khi nhánh đã được gộp vào `main`, đổi `-b claude/awesome-edison-wijkzl` thành `-b main`.

## 4. Cấu hình `.env` (làm TRƯỚC lần chạy đầu tiên)

```bash
cd /opt/fnb-shop/fnb-shop
sudo -u fnb cp .env.example .env
sudo -u fnb nano .env
```

Nội dung khuyến nghị:

```ini
PORT=3000
HOST=127.0.0.1            # chỉ nhận kết nối từ proxy HTTPS trên cùng máy
AUTH_SECRET=...           # dán kết quả của: openssl rand -hex 32
ADMIN_USERNAME=chuquan
ADMIN_PASSWORD=MatKhauManh@2026
SEED_ON_EMPTY=0           # 0 = bắt đầu trống, không nạp món & đơn mẫu
VAPID_SUBJECT=mailto:email-cua-quan@gmail.com
```

- `SEED_ON_EMPTY=0` để **không** tạo dữ liệu mẫu, nhất là tài khoản mẫu `tieunhi / tieunhi123` có mật khẩu công khai. Muốn có món mẫu để xem thử thì bỏ dòng này, nhưng sau đó **phải xóa hoặc đổi mật khẩu tài khoản `tieunhi`** trong mục Nhân viên.
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` chỉ có tác dụng ở lần chạy đầu (khi chưa có tài khoản nào).

```bash
chmod 600 .env   # chỉ tài khoản fnb đọc được
```

## 5. Chạy app như dịch vụ (systemd)

```bash
cp /opt/fnb-shop/fnb-shop/deploy/fnb-shop.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now fnb-shop
systemctl status fnb-shop        # phải thấy "active (running)"
curl -I http://127.0.0.1:3000/   # phải thấy HTTP/1.1 200 OK
```

Xem nhật ký: `journalctl -u fnb-shop -f`

## 6. Bật HTTPS – chọn **một** trong hai cách

### Cách A (khuyên dùng): Caddy, tự động HTTPS

```bash
apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy

cp /opt/fnb-shop/fnb-shop/deploy/Caddyfile /etc/caddy/Caddyfile
nano /etc/caddy/Caddyfile          # đổi order.tenquan.vn thành tên miền của bạn
systemctl reload caddy
```

Mở `https://order.tenquan.vn`, xong. Caddy tự xin và tự gia hạn chứng chỉ Let's Encrypt.
(Ubuntu 24.04 có thể cài nhanh bằng `apt install -y caddy` từ kho mặc định.)

### Cách B: Nginx + Certbot

```bash
apt install -y nginx certbot python3-certbot-nginx

cp /opt/fnb-shop/fnb-shop/deploy/nginx-fnb-shop.conf /etc/nginx/sites-available/fnb-shop
nano /etc/nginx/sites-available/fnb-shop     # đổi order.tenquan.vn
ln -s /etc/nginx/sites-available/fnb-shop /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

certbot --nginx -d order.tenquan.vn --redirect --agree-tos -m email-cua-quan@gmail.com
```

Certbot tự thêm cấu hình HTTPS và tự gia hạn (kiểm tra: `certbot renew --dry-run`).
File mẫu đã **tắt đệm cho `/api/admin/events` và `/api/orders/<mã>/events`** để chuông "Tiểu nhị" báo tức thì và trang theo dõi đơn của khách đổi trạng thái ngay, và cho phép upload tới 8MB.

## 7. Việc cần làm ngay sau khi lên HTTPS

1. Vào `https://order.tenquan.vn/admin`, đăng nhập bằng tài khoản ở bước 4.
2. **Cài đặt → Thông tin cửa hàng → Địa chỉ công khai**: nhập `https://order.tenquan.vn`, rồi Lưu. Bắt buộc để link và QR đặt món đúng tên miền.
3. **Cài đặt → Tài khoản nhận tiền (VietQR)**: nhập ngân hàng thật, bấm **Xem thử QR 10.000đ** và quét bằng app ngân hàng.
4. **QR & Link menu**: tải hoặc in lại QR bàn (QR cũ tạo lúc chạy local sẽ trỏ sai địa chỉ).
5. **Nhân viên**: tạo tài khoản Tiểu nhị. Mỗi người mở `https://order.tenquan.vn/admin` trên điện thoại → **Thêm vào màn hình chính** → mở app → **Chuông báo đơn → Bật thông báo trên máy này** → **Gửi thử**.
6. Đặt thử 1 đơn từ điện thoại khác và kiểm tra máy quản trị đổ chuông.

## 8. Sao lưu tự động hằng ngày

```bash
cp /opt/fnb-shop/fnb-shop/deploy/backup.sh /usr/local/bin/fnb-backup
chmod +x /usr/local/bin/fnb-backup
fnb-backup                       # chạy thử: tạo /var/backups/fnb-shop/fnb-YYYYMMDD-HHMM.tar.gz

# Lịch 3h15 sáng mỗi ngày, giữ 14 ngày gần nhất
( crontab -l 2>/dev/null; echo '15 3 * * * /usr/local/bin/fnb-backup >> /var/log/fnb-backup.log 2>&1' ) | crontab -
```

Script dùng `sqlite3 .backup` nên sao lưu an toàn cả khi app đang chạy, sau đó kiểm tra tính toàn vẹn rồi nén cùng ảnh upload.
**Nên copy bản sao lưu ra ngoài VPS** định kỳ (máy tính, Google Drive qua `rclone`…). Tải về máy tính:

```bash
scp root@IP_VPS:/var/backups/fnb-shop/fnb-*.tar.gz .
```

**Khôi phục:**

```bash
systemctl stop fnb-shop
cd /opt/fnb-shop/fnb-shop
mkdir -p /tmp/restore && tar -xzf /var/backups/fnb-shop/fnb-YYYYMMDD-HHMM.tar.gz -C /tmp/restore
rm -f data/shop.db data/shop.db-wal data/shop.db-shm
cp /tmp/restore/shop.db data/shop.db && rm -rf data/uploads && cp -r /tmp/restore/uploads data/uploads
chown -R fnb:fnb data && systemctl start fnb-shop
```

## 9. Cập nhật phiên bản mới

```bash
fnb-backup
cd /opt/fnb-shop
sudo -u fnb git pull
cd fnb-shop && sudo -u fnb npm ci --omit=dev
systemctl restart fnb-shop
```

CSDL tự nâng cấp cấu trúc khi khởi động, dữ liệu được giữ nguyên.

## 10. Xử lý sự cố

| Hiện tượng | Kiểm tra |
|---|---|
| Trình duyệt báo **502 Bad Gateway** | App chưa chạy: `systemctl status fnb-shop`, `journalctl -u fnb-shop -n 50` |
| Không lấy được HTTPS | DNS đã trỏ đúng IP chưa (`ping`), cổng 80/443 đã mở (`ufw status`), Cloudflare để mây xám; xem `journalctl -u caddy -n 50` hoặc log certbot |
| Chuông không báo tức thì (chậm ~10 giây), trang khách chậm đổi trạng thái (~15 giây) | Proxy đang đệm SSE. Nginx: dùng đúng file mẫu (có `proxy_buffering off` cho `/api/admin/events`). Chấm tròn cạnh tên tài khoản ở góc trái phải **xanh** |
| Không bật được thông báo đẩy trên điện thoại | Phải mở bằng **https**; iPhone cần iOS 16.4+ và mở từ biểu tượng ngoài màn hình chính; kiểm tra quyền thông báo của trình duyệt |
| Upload ảnh báo lỗi **413** | Ảnh vượt 8MB (giới hạn proxy). Ảnh được nén ở trình duyệt nên hiếm gặp; tăng `client_max_body_size` / `max_size` nếu cần |
| Link / QR trỏ sai địa chỉ | Chưa đặt **Địa chỉ công khai** ở mục 7.2 |
| Quên mật khẩu chủ quán | Xem bên dưới |

**Đặt lại mật khẩu chủ quán** (chạy trên VPS):

```bash
cd /opt/fnb-shop/fnb-shop
sudo -u fnb node --disable-warning=ExperimentalWarning -e "
const {db}=require('./server/db');const {hashPassword}=require('./server/util');
db.prepare(\"UPDATE admins SET password_hash=?, token_version=token_version+1, active=1 WHERE role='owner'\").run(hashPassword('MatKhauMoi@123'));
console.log('Đã đặt lại mật khẩu cho tài khoản Chủ quán');"
```

## Phương án Docker (nếu VPS đã dùng Docker)

```bash
cd /opt/fnb-shop/fnb-shop
docker build -t fnb-shop .
docker run -d --name fnb --restart unless-stopped -p 127.0.0.1:3000:3000 \
  --env-file .env -e HOST=0.0.0.0 -v /opt/fnb-shop/fnb-shop/data:/app/data fnb-shop
```

Sau đó làm tiếp bước 6 (Caddy hoặc Nginx) như trên.
