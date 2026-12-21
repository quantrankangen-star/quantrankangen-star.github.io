# 🍜 F&B Shop – Phần mềm bán hàng online cho quán ăn / đồ uống

Menu đặt món qua **link / QR** (tối ưu điện thoại), thanh toán **VietQR** tự điền số tiền và mã đơn, trang **quản trị** cho chủ quán (đơn hàng, ca làm việc, thực đơn, gia vị & phụ kiện, giá vốn, báo cáo doanh thu – chi phí – lợi nhuận).

- Giao diện 100% tiếng Việt · tiền tệ VNĐ (`45.000đ`) · múi giờ `Asia/Ho_Chi_Minh`
- Không hard-code tên quán: tên, logo, SĐT, địa chỉ, giờ mở cửa, ngân hàng… đổi trong **Cài đặt**

## Stack đã chốt

| Phần | Công nghệ | Lý do |
|---|---|---|
| Backend | **Node.js 22 + Express 5** | Nhẹ, phổ biến, dễ deploy |
| CSDL | **SQLite** (module `node:sqlite` có sẵn trong Node, không cần biên dịch) | 1 file, không cần cài DB server; sao lưu = copy file |
| Frontend | HTML + CSS + JavaScript thuần (không cần build) | Tải cực nhanh trên 4G, sửa là chạy |
| QR | Tự sinh chuỗi chuẩn **VietQR/EMVCo** + thư viện `qrcode` | Không phụ thuộc API bên ngoài, chạy cả khi offline |
| Upload ảnh | `multer`, ảnh được **nén ở trình duyệt** (WebP, ≤1200px) trước khi gửi | Ảnh 3MB → ~100KB, menu tải nhanh |

Chỉ 4 thư viện: `express`, `multer`, `qrcode`, `web-push`.

## Cài đặt & chạy

Yêu cầu: **Node.js ≥ 22.13** (kiểm tra bằng `node -v`).

```bash
cd fnb-shop
npm install
npm start
```

- Menu khách: <http://localhost:3000/>
- Quản trị: <http://localhost:3000/admin>

Lần chạy đầu tiên hệ thống **tự tạo dữ liệu mẫu** (4 danh mục, 14 món, 9 nhóm gia vị/phụ kiện, giá vốn theo tháng/ngày, ~300 đơn hàng trong 3 tuần qua chia theo Ca sáng/chiều/tối) để xem báo cáo ngay.

Các lệnh khác:

```bash
npm run dev    # chạy & tự khởi động lại khi sửa code
npm run seed   # XÓA dữ liệu bán hàng & nạp lại dữ liệu mẫu (giữ tài khoản admin + cài đặt)
npm test       # chạy bộ kiểm thử tự động (dùng CSDL tạm, không ảnh hưởng dữ liệu thật)
```

Để điện thoại cùng mạng Wi-Fi truy cập thử: mở `http://<IP-máy-tính>:3000` (ví dụ `http://192.168.1.10:3000`).

## Tài khoản admin mặc định

| Tài khoản | Mật khẩu | Quyền |
|---|---|---|
| `admin` | `admin123` | Chủ quán (toàn quyền) |
| `tieunhi` | `tieunhi123` | Tiểu nhị – nhân viên (tạo sẵn trong dữ liệu mẫu) |

➡️ Đăng nhập xong vào **Cài đặt → Đổi tài khoản / mật khẩu** để đổi ngay. Đổi mật khẩu sẽ đăng xuất mọi phiên cũ.
(Có thể đặt sẵn bằng biến môi trường `ADMIN_USERNAME`, `ADMIN_PASSWORD` trước lần chạy đầu.)

## Đổi tên cửa hàng & thông tin

**Quản trị → Cài đặt → Thông tin cửa hàng**: tên, logo (upload), SĐT, địa chỉ, giờ mở cửa, thông báo ngắn trên menu, bật/tắt nhận đơn, các hình thức nhận (Tại quán / Mang về / Giao hàng).

> **Địa chỉ công khai**: nếu khách truy cập qua tên miền (vd `https://order.tenquan.vn`), điền vào đây để link & QR đặt món dùng đúng địa chỉ.

## Cấu hình ngân hàng VietQR

**Quản trị → Cài đặt → Tài khoản nhận tiền (VietQR)**:

1. Chọn **ngân hàng** (danh sách ~50 ngân hàng kèm mã BIN NAPAS; ngân hàng khác chọn "Khác" và nhập BIN 6 số).
2. Nhập **số tài khoản** và **tên chủ tài khoản** (tự viết hoa, bỏ dấu).
3. **Mẫu nội dung chuyển khoản** – bắt buộc có `{code}` (mã đơn), có thể thêm `{table}`, `{phone}`. Mặc định: `Thanh toan {code}`. Nội dung tự bỏ dấu, tối đa 25 ký tự.
4. (Tùy chọn) Upload **ảnh QR tĩnh dự phòng** và bật "Hiển thị QR dự phòng".
5. Bấm **Xem thử QR 10.000đ** và quét bằng app ngân hàng để kiểm tra (không cần chuyển thật).

Mỗi đơn hàng, server tự sinh QR với **đúng số tiền của đơn (tính ở server)** và **nội dung chứa mã đơn**, khách chỉ cần quét là app ngân hàng điền sẵn.

## 🔔 Chuông báo đơn "Tiểu nhị... tiểu nhị... tiểu nhị"

Khi khách bấm **Xác nhận đặt hàng** (và khi khách bấm "Tôi đã chuyển khoản"), hệ thống đổ chuông cho **chủ quán và mọi nhân viên đang hoạt động**, qua các kênh mỗi người tự bật trong **Chuông báo đơn → Kênh nhận chuông của tôi**:

| Kênh | Cách hoạt động | Cần chuẩn bị |
|---|---|---|
| 🖥️ **Màn hình phần mềm** | Báo tức thì (kết nối trực tiếp SSE): màn hình đỏ, đọc **"Tiểu nhị... tiểu nhị... tiểu nhị"** bằng giọng tiếng Việt (hoặc **file ghi âm giọng của quán**), rung, lặp lại mỗi N giây tới khi bấm **Đã nhận** | Mở trang quản trị; chạm 1 lần để trình duyệt cho phép phát âm thanh (có nút "Bật chuông") |
| 📱 **App trên điện thoại** (PWA + Web Push) | Thông báo đẩy kèm rung **cả khi đã khóa màn hình / đóng app** | Truy cập qua **HTTPS** → "Thêm vào màn hình chính" → bấm **Bật thông báo trên máy này**. iPhone cần iOS 16.4+ và mở từ biểu tượng ngoài màn hình chính |
| 💬 **Zalo** (Zalo Official Account) | Gửi tin nhắn chi tiết đơn tới Zalo từng người | OA của quán + ứng dụng tại developers.zalo.me (App ID, Secret key, Access/Refresh token – phần mềm tự làm mới token); mỗi người follow OA, nhập Zalo user ID |
| 📞 **Gọi điện thoại** | Tổng đài gọi tới số từng người, đọc: *"Tiểu nhị. Tiểu nhị. Tiểu nhị. … có đơn hàng mới, bàn …, … món, tổng … đồng"*. Có thể chọn **chỉ gọi nếu sau N phút đơn chưa được xử lý** để tiết kiệm cước | Tài khoản **Stringee** (Việt Nam) hoặc **Twilio** + đầu số gọi đi |
| ✈️ **Telegram** | Tin nhắn chi tiết đơn (miễn phí) | Bot token từ @BotFather, chat ID từng người |
| 🔗 **Webhook** | POST JSON (đơn hàng, nội dung, câu đọc) | URL n8n / Make / Zapier… để nối thêm SMS, loa báo, Zalo cá nhân qua dịch vụ trung gian |

- Mỗi kênh có nút **Gửi thử**; mục **Nhật ký gửi thông báo** ghi lại thành công/lỗi từng lần gửi.
- Khóa bí mật (token, secret) chỉ chủ quán xem/sửa, không hiển thị lại sau khi lưu.
- ⚠️ Zalo / Stringee / Twilio là dịch vụ bên ngoài: tích hợp viết theo tài liệu API chính thức nhưng **chưa được chạy thử với tài khoản thật** (cần thông tin của quán) — hãy dùng nút **Gửi thử** sau khi nhập cấu hình. Theo chính sách Zalo, OA chỉ gửi tin tư vấn miễn phí cho người đã tương tác với OA gần đây.
- Lịch "gọi sau N phút" được giữ trong bộ nhớ: nếu khởi động lại server trong lúc chờ thì cuộc gọi đó bị bỏ qua.

### Phân quyền nhân viên

**Quản trị → Nhân viên** (chỉ chủ quán): thêm/sửa/khóa/xóa tài khoản, đặt quyền, SĐT, Zalo ID, Telegram ID, kênh nhận chuông, gửi chuông thử.

| Quyền | Được dùng |
|---|---|
| **Chủ quán** | Toàn bộ chức năng |
| **Tiểu nhị** | Đơn hàng (xem, đổi trạng thái, xác nhận thu tiền, tạo đơn tại quầy, in phiếu), mở/đóng ca, nhận chuông & tự cài kênh nhận chuông của mình. Không xem được thực đơn, giá vốn, báo cáo, cài đặt |

Hệ thống luôn giữ ít nhất 1 tài khoản Chủ quán; khóa tài khoản / đổi quyền / đổi mật khẩu sẽ đăng xuất phiên cũ ngay.

## 💻 Bản chạy thử trên máy tính & điện thoại

Không cần cài Node, bấm đúp là chạy. Mỗi gói đã kèm Node.js, dữ liệu mẫu, công cụ mở link HTTPS cho điện thoại và tiện ích Claude Desktop:

| Máy | File |
|---|---|
| Windows 10/11 | `FnB-Shop-win-x64.zip` → giải nén → `1-Chay-thu.bat` |
| Mac chip M1/M2/M3/M4 | `FnB-Shop-mac-arm64.zip` → chuột phải `1-Chay-thu.command` → Open |
| Mac chip Intel | `FnB-Shop-mac-x64.zip` |
| Linux | `FnB-Shop-linux-x64.zip` → `./1-chay-thu.sh` |

**Điện thoại**: chạy tiếp `2-Mo-cho-dien-thoai` → quét mã QR hiện trên màn hình → **Cài đặt ứng dụng / Thêm vào màn hình chính**. Đây là ứng dụng PWA, cài được cả Android lẫn iPhone và nhận được chuông "Tiểu nhị".
Hướng dẫn đầy đủ ở [`portable/HUONG-DAN.txt`](portable/HUONG-DAN.txt).

Tự đóng gói lại: `npm run build:portable` (kết quả nằm trong `dist/`).

## 🤖 Kết nối Claude Desktop

Cài file `fnb-shop.mcpb` vào **Claude Desktop → Settings → Extensions**, rồi hỏi bằng tiếng Việt: *"Hôm nay bán được bao nhiêu?"*, *"Báo hết trân châu"*, *"Giá vốn cà phê sữa từ hôm nay là 9.000đ"*...
Xem chi tiết: [CLAUDE-DESKTOP.md](CLAUDE-DESKTOP.md). Mã nguồn tiện ích nằm trong thư mục `mcp/`.

## Hướng dẫn nhanh cho chủ quán

| Việc | Ở đâu |
|---|---|
| Gửi link menu qua Zalo/SMS, tải QR menu, in QR theo bàn | **QR & Link menu** |
| Xem / duyệt đơn (có chuông báo đơn mới), xác nhận đã thu tiền, chuyển trạng thái, in phiếu | **Đơn hàng** |
| Mở ca / đóng ca, cấu hình khung giờ ca tự động | **Ca làm việc** |
| Thêm/sửa/xóa/sắp xếp danh mục & món, upload ảnh, bật/tắt còn hàng | **Thực đơn** |
| Nhóm gia vị / topping / phụ kiện: 1 hoặc nhiều lựa chọn, bắt buộc, giá cộng thêm, gán cho món hoặc cả danh mục | **Gia vị & Phụ kiện** |
| Nhập giá vốn nhanh dạng bảng, theo **ngày** hoặc **tháng**, xem lịch sử | **Giá vốn** |
| Báo cáo theo ngày / tháng / ca, biểu đồ, xuất CSV (mở bằng Excel) | **Báo cáo** |
| Chuông "Tiểu nhị" qua app / Zalo / gọi điện / Telegram, ghi âm giọng chuông | **Chuông báo đơn** |
| Đơn mang về / giao hàng: giờ hẹn, địa chỉ, **Chỉ đường**, **Sao chép thông tin ship** gửi shipper (kèm tiền thu hộ) | **Đơn hàng** |
| Thời gian chuẩn bị, cho/không cho hẹn giờ, lưu ý phí ship | **Cài đặt → Thông tin cửa hàng** |
| Tài khoản nhân viên & phân quyền | **Nhân viên** |

**Tham số link menu**: `/?table=5&source=qr` → khách ngồi bàn 5, quét QR tại quán; `/?source=link` → khách đặt qua link gửi. Nguồn đơn hiển thị trên từng đơn.

**Trạng thái đơn**: `Mới` → `Chờ thanh toán` (khách bấm "Tôi đã chuyển khoản") → `Đã xác nhận / Đã thu tiền` → `Đang làm` → `Hoàn thành` / `Hủy`.
Doanh thu báo cáo tính trên các đơn **Đã thu tiền / Đang làm / Hoàn thành**.

**Ca làm việc**: khi có ca đang mở, mọi đơn mới gắn vào ca đó; khi không mở ca, đơn tự gắn tên ca theo khung giờ cấu hình (mặc định Ca sáng 06–11h, Ca chiều 11–17h, Ca tối 17–24h).

**Giá vốn theo thời điểm**: mỗi lần lưu tạo một bản ghi "hiệu lực từ ngày X" (theo tháng = ngày 01). Báo cáo của một ngày dùng bản ghi gần nhất trước hoặc bằng ngày đó ⇒ đổi giá vốn hôm nay **không làm sai** số liệu các ngày/tháng trước. Giá vốn món = giá vốn món + giá vốn các phụ kiện có tính phí.

## Cấu trúc thư mục

```
fnb-shop/
├── server/
│   ├── index.js          # Khởi tạo Express, phục vụ API + file tĩnh + ảnh upload
│   ├── config.js         # Cấu hình (cổng, đường dẫn DB, thư mục upload…) qua biến môi trường
│   ├── db.js             # Schema SQLite, cài đặt mặc định, tra cứu giá vốn theo ngày
│   ├── services.js       # Nghiệp vụ: menu, tính giá đơn ở server, ca, báo cáo
│   ├── vietqr.js         # Sinh payload VietQR (EMVCo + CRC16)
│   ├── banks.js          # Danh sách ngân hàng & mã BIN
│   ├── notify.js         # Chuông "Tiểu nhị": SSE, Web Push, Zalo OA, Telegram, gọi điện, webhook
│   ├── seed.js           # Dữ liệu mẫu
│   └── routes/
│       ├── public.js     # API cho khách: menu, đặt hàng, thanh toán, theo dõi đơn
│       └── admin.js      # API quản trị (cần đăng nhập)
├── public/
│   ├── index.html        # Trang khách (menu → giỏ → thanh toán)
│   ├── admin.html        # Trang quản trị
│   ├── css/ app.css, admin.css
│   ├── js/  common.js, customer.js, admin.js, ringer.js (chuông)
│   ├── sw.js, manifest.webmanifest, icons/   # app PWA + thông báo đẩy
├── mcp/                  # Tiện ích Claude Desktop: server/index.js (MCP, không cần thư viện), manifest.json
├── scripts/              # build-portable.sh (đóng gói bản chạy thử), tunnel.js (link HTTPS cho điện thoại)
├── portable/             # File khởi động & hướng dẫn kèm bản chạy thử Windows / macOS / Linux
├── deploy/               # Mẫu systemd, Caddy, Nginx, script sao lưu (xem DEPLOY.md)
├── tests/                # api, notify, mcp (npm test), e2e-ui.js (Playwright)
├── data/                 # (tự tạo) shop.db + uploads/ – KHÔNG commit, nhớ sao lưu
├── .env.example · Dockerfile · CHECKLIST.md
```

## Cấu hình nâng cao (biến môi trường)

Sao chép `.env.example` thành `.env` (được tự đọc khi `npm start`):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `3000` | Cổng chạy |
| `DB_FILE` | `data/shop.db` | File CSDL SQLite |
| `UPLOAD_DIR` | `data/uploads` | Thư mục lưu ảnh upload |
| `UPLOAD_URL_PREFIX` | `/uploads` | Đường dẫn công khai của ảnh |
| `MAX_UPLOAD_BYTES` | `5242880` | Dung lượng ảnh tối đa |
| `AUTH_SECRET` | tự sinh, lưu trong DB | Khóa ký phiên đăng nhập |
| `SEED_ON_EMPTY` | `1` | `0` = không tự nạp dữ liệu mẫu |
| `VAPID_SUBJECT` | `mailto:admin@example.com` | Liên hệ gửi kèm thông báo đẩy – nên đặt email/URL thật của quán |

**Chuyển ảnh lên cloud sau này**: toàn bộ upload nằm trong `server/routes/admin.js` (`multer.diskStorage` + `fileToUrl`). Thay storage bằng S3/R2/Cloudinary và trả URL đầy đủ; DB chỉ lưu URL nên không cần đổi chỗ khác.

## Triển khai (deploy)

> Lưu ý: GitHub Pages chỉ chứa web tĩnh, **không chạy được** backend Node.js. Hãy dùng VPS hoặc dịch vụ hỗ trợ Node + ổ đĩa lưu trữ.

👉 **Hướng dẫn chi tiết từng bước lên VPS có HTTPS (systemd + Caddy/Nginx, sao lưu, cập nhật): [DEPLOY.md](DEPLOY.md)**. File cấu hình mẫu ở thư mục [`deploy/`](deploy/).

- **VPS (Ubuntu)**: cài Node 22 → `npm ci --omit=dev` → chạy bằng systemd (`deploy/fnb-shop.service`) → Caddy/Nginx làm reverse proxy có HTTPS.
- **Docker**:
  ```bash
  docker build -t fnb-shop .
  docker run -d -p 3000:3000 -v $(pwd)/data:/app/data --name fnb fnb-shop
  ```
- **Render / Railway / Fly.io**: chọn Node 22, lệnh `npm start`, gắn **persistent disk** vào thư mục `data/`.

**Sao lưu**: copy thư mục `data/` (file `shop.db*` + `uploads/`).

## Bảo mật đã có

- Giá & tổng tiền **luôn tính lại ở server** (bỏ qua mọi giá gửi từ client); kiểm tra món còn bán, tùy chọn thuộc đúng món, nhóm bắt buộc, giới hạn số lựa chọn.
- Mật khẩu băm `scrypt`, token ký HMAC có hạn, giới hạn số lần đăng nhập sai và số đơn/IP.
- Upload chỉ nhận ảnh JPG/PNG/WEBP/GIF, giới hạn dung lượng; ảnh cũ bị xóa khi thay.
- Trang xem đơn của khách che bớt số điện thoại.
- Phân quyền Chủ quán / Tiểu nhị kiểm tra ở server cho từng API.

> 💡 Nếu đặt sau Nginx, tắt buffering cho `/api/admin/events` và `/api/orders/<mã>/events` (`proxy_buffering off;`, xem `deploy/nginx-fnb-shop.conf`) để chuông báo và trang theo dõi đơn của khách cập nhật tức thì; nếu kết nối trực tiếp bị chặn, quản trị tự kiểm tra 10 giây/lần, trang khách 15 giây/lần.
