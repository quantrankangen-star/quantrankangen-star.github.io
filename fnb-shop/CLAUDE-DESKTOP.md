# 🤖 Kết nối Claude Desktop – quản lý quán bằng cách trò chuyện

Tiện ích **"Quán của tôi – Đặt món F&B"** (file `fnb-shop.mcpb`) đưa phần mềm bán hàng vào menu **Extensions** của Claude Desktop.
Sau khi cài, chỉ cần hỏi Claude bằng tiếng Việt. Claude tự gọi đúng chức năng của phần mềm (giao thức MCP).

## 1. Lấy file cài

Có 3 nơi lấy file:
- Có sẵn trong thư mục bản chạy thử (`FnB-Shop-…zip`), cạnh file `HUONG-DAN.txt`.
- Tải từ chính quán sau khi deploy: `https://order.tenquan.vn/downloads/fnb-shop.mcpb`. Khi chạy thử thì dùng `http://localhost:3000/downloads/fnb-shop.mcpb`.
- Tự đóng gói: `scripts/build-portable.sh`, kết quả ở `dist/fnb-shop.mcpb`.

## 2. Cài vào Claude Desktop

1. Mở **Claude Desktop**, vào **Settings → Extensions**. Bấm đúp file `fnb-shop.mcpb` hoặc kéo thả file vào cửa sổ đó.
2. Bấm **Install** rồi điền thông tin:

   | Ô | Điền |
   |---|---|
   | Địa chỉ quán | `http://localhost:3000` (bản chạy thử trên cùng máy) hoặc `https://order.tenquan.vn` |
   | Tài khoản quản trị | `admin` (nên dùng tài khoản **Chủ quán**) |
   | Mật khẩu | mật khẩu tài khoản trên (Claude Desktop lưu ở kho bảo mật của máy) |
   | Chỉ xem | bật nếu chỉ muốn Claude tra cứu, không cho thay đổi gì |

3. Bật công tắc của tiện ích, mở cuộc trò chuyện mới và thử hỏi: **"Hôm nay quán thế nào?"**

> Claude Desktop có sẵn Node.js cho tiện ích, máy **không cần cài thêm** gì.
> Nếu dùng tài khoản **Tiểu nhị**: chỉ xem/sửa được đơn hàng và ca. Báo cáo, menu, giá vốn cần tài khoản Chủ quán.

## 3. Điều chỉnh, thay thế, gỡ bỏ

- **Đổi địa chỉ quán, tài khoản, bật Chỉ xem**: Settings → Extensions → *Quán của tôi – Đặt món F&B* → **Configure**.
- **Tạm tắt**: gạt công tắc của tiện ích.
- **Cập nhật / thay bản mới**: cài đè file `.mcpb` mới (cùng tên `fnb-shop`, phiên bản cao hơn).
- **Gỡ**: Settings → Extensions → tiện ích → **Uninstall**.
- **Nhiều quán**: sửa `name` trong `mcp/manifest.json` (ví dụ `fnb-shop-q1`), đóng gói lại và cài thêm.

## 4. Claude làm được gì

| Bạn nói | Claude dùng |
|---|---|
| "Hôm nay bán được bao nhiêu?", "Đang có đơn nào chờ?" | `today_overview` – doanh thu, lãi gộp, đơn chưa xong, đơn khách báo đã chuyển khoản |
| "Tìm đơn của chị Lan", "Đơn bàn 5", "Các đơn hủy tuần này" | `list_orders`, `get_order` |
| "Đơn DH12AB34 đã nhận tiền rồi", "Chuyển đơn … sang đang làm / hoàn thành / hủy" | `update_order` |
| "Báo hết trân châu và bánh flan", "Bánh flan có lại rồi" | `set_availability` |
| "Tăng giá cà phê sữa đá lên 27.000đ", "Ẩn món phở", "Thêm món Trà vải 39.000đ vào Đồ uống" | `update_product`, `create_product` |
| "Tạo đơn mang về: 2 cà phê sữa size L ít đá cho anh Nam 0901234567" | `create_order` (giá do phần mềm tự tính) |
| "Doanh thu tháng 12 theo ca", "Tuần qua món nào lãi nhiều nhất?" | `sales_report` |
| "Giá vốn cà phê sữa từ hôm nay là 9.000đ", "Giá vốn tháng 1 của trân châu là 2.500đ" | `list_costs`, `set_costs` |
| "Mở ca sáng", "Đóng ca, ghi chú tiền mặt 1.200.000đ" | `open_shift`, `close_shift`, `list_shifts` |
| "Tạm ngưng nhận đơn 30 phút", "Đổi thông báo trên menu" | `set_store_status`, `get_store_info` |

Claude Desktop sẽ hỏi lại trước khi chạy các thao tác thay đổi dữ liệu (tùy cài đặt quyền của bạn).

## 5. Cài thủ công (không dùng file .mcpb)

Cách này cần cài Node.js 18+ trên máy. Mở **Settings → Developer → Edit Config** rồi thêm vào `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "fnb-shop": {
      "command": "node",
      "args": ["C:\\duong-dan\\fnb-shop\\mcp\\server\\index.js"],
      "env": {
        "FNB_URL": "https://order.tenquan.vn",
        "FNB_USERNAME": "admin",
        "FNB_PASSWORD": "mat-khau",
        "FNB_READ_ONLY": "false"
      }
    }
  }
}
```

Khởi động lại Claude Desktop. Cách này cũng dùng được cho Claude Code: `claude mcp add fnb-shop -e FNB_URL=… -e FNB_USERNAME=… -e FNB_PASSWORD=… -- node mcp/server/index.js`.

## 6. Chỉnh sửa chính phần mềm bằng Claude

Tiện ích ở trên dùng để **vận hành** quán. Muốn **sửa thiết kế phần mềm** (giao diện, tính năng, màu sắc...), dùng **Claude Code** ngay trong Claude Desktop (tab **Code**):
1. Chọn repo GitHub `quantrankangen-star/quantrankangen-star.github.io` (hoặc thư mục mã nguồn trên máy).
2. Yêu cầu bằng tiếng Việt, ví dụ: "Đổi màu chủ đạo sang xanh lá", "Thêm phí giao hàng theo km".
3. Claude sửa mã trong thư mục `fnb-shop/`, chạy `npm test`, rồi bạn cập nhật lên VPS theo [DEPLOY.md](DEPLOY.md#9-cập-nhật-phiên-bản-mới).

Thêm công cụ mới cho tiện ích Claude: sửa `mcp/server/index.js` (mỗi công cụ là một lệnh `tool(...)`), tăng `version` trong `mcp/manifest.json`, chạy `scripts/build-portable.sh` rồi cài đè file `.mcpb`.

## 7. Bảo mật

- Tiện ích chỉ gọi tới địa chỉ quán bạn nhập; mật khẩu không gửi đi nơi nào khác.
- Nên tạo một tài khoản Chủ quán **riêng cho Claude** trong mục *Nhân viên*, để có thể khóa riêng khi cần.
- Bật **Chỉ xem** nếu máy có nhiều người dùng chung.
