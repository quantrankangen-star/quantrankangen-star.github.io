# ✅ Checklist kiểm thử

Cột **Kiểm chứng**: `API` = bộ test tự động `npm test` (24 test), `E2E` = kịch bản trình duyệt `node tests/e2e-ui.js` (10 bước, Playwright), `Tay` = kiểm tra trực tiếp trên giao diện (ảnh chụp điện thoại & máy tính).

## 1. Cấu hình linh hoạt
- [x] Tên mặc định `Cửa Hàng Demo`, đổi tên/logo/SĐT/địa chỉ/giờ mở cửa/thông báo trong **Cài đặt**, áp dụng ngay cho menu — *API, Tay*
- [x] Ngân hàng (chọn theo BIN), STK, chủ TK, mẫu nội dung CK, ảnh QR dự phòng cấu hình trong admin — *API, Tay*
- [x] Mẫu nội dung CK bắt buộc có `{code}`; BIN/STK sai bị từ chối — *API*

## 2. Khách hàng
- [x] Mở menu qua link (`?source=link`) và QR theo bàn (`?table=7&source=qr`), hiện "Bàn 7", không cần đăng ký — *E2E*
- [x] Menu theo danh mục, tìm kiếm không dấu ("tra sua" → "Trà sữa"), lọc danh mục — *E2E*
- [x] Món hiển thị ảnh, tên, mô tả, giá, trạng thái **Hết hàng** (không bấm được, server cũng từ chối) — *API, Tay*
- [x] Ngăn kéo chọn **gia vị** (radio 1 lựa chọn) và **phụ kiện** (checkbox nhiều lựa chọn, giới hạn tối đa), cờ **bắt buộc**, giá cộng thêm 0đ/có phí — *E2E*
- [x] Chặn thêm món khi chưa chọn nhóm bắt buộc — *E2E* (client) + *API* (server)
- [x] Ghi chú riêng từng món + ghi chú chung — *E2E*
- [x] Giỏ hàng: thêm/bớt số lượng, sửa món, xóa món; tạm tính = `(giá món + phụ kiện) × SL` (vd (15.000 + 3.000) × 3 = 54.000đ) — *E2E*
- [x] Form xác nhận: tên, SĐT (kiểm tra định dạng), Tại quán / Mang về / Giao hàng, địa chỉ bắt buộc khi giao — *API, E2E*
- [x] Xác nhận đặt hàng → lưu đơn với **mã duy nhất** `DHxxxxxx` → chuyển ngay sang màn hình thanh toán — *API, E2E*
- [x] **Tổng tiền tính ở server**: gửi `total: 1` / `price: 1` từ client bị bỏ qua — *API*

## 3. Thanh toán VietQR
- [x] QR chuẩn VietQR/EMVCo: BIN, STK, **đúng số tiền của đơn**, **nội dung chứa mã đơn**, CRC16 hợp lệ — *API* (giải mã từng trường)
- [x] Ảnh QR được giải mã lại (jsQR) khớp 100% chuỗi payload — *Tay*
- [x] Nút sao chép STK / số tiền / nội dung CK; nút **Tải ảnh QR** (ảnh PNG kèm số tiền + nội dung; trên điện thoại mở menu chia sẻ để lưu ảnh) — *Tay*
- [x] Hiện ảnh QR tĩnh dự phòng khi chủ quán bật — *Tay*
- [x] "Tôi đã chuyển khoản" → trạng thái `Chờ thanh toán`, admin thấy nhãn "Khách báo đã CK" (đưa lên đầu danh sách, có chuông báo) — *API, E2E*
- [x] **Mang về / Giao hàng**: chọn "Sớm nhất" hoặc **hẹn giờ** (theo giờ mở cửa, thời gian chuẩn bị, tối đa N ngày); giao hàng có số nhà/đường, phường/xã, **vị trí GPS**, hướng dẫn shipper, người nhận khác; nhớ thông tin cho lần sau — *API, Tay*
- [x] Khách theo dõi trạng thái đơn: quán bấm xác nhận → trang khách đổi **tức thì** (đo < 1 giây), tự cuộn lên, thông báo nổi, rung; dự phòng 15 giây/lần; mục "Đơn của tôi" — *API, E2E*

## 4. Quản trị
- [x] Đăng nhập; API admin trả 401 khi chưa đăng nhập; đổi mật khẩu vô hiệu hóa phiên cũ — *API*
- [x] Tạo & tải **QR menu chung**, **QR theo bàn/kênh** (in hàng loạt), **Copy link menu**, chia sẻ Zalo/SMS — *E2E, Tay*
- [x] Danh mục & món: thêm, sửa, xóa (xóa mềm nếu đã có đơn để giữ báo cáo), sắp xếp ↑↓, bật/tắt hiển thị & còn/hết hàng — *Tay*
- [x] **Upload ảnh món** từ máy/điện thoại, xem trước, **tự nén** (2.742KB → 109KB WebP), thay ảnh (file cũ tự xóa), xóa ảnh — *API, Tay*
- [x] Nhóm gia vị/phụ kiện: tạo, sửa, bật/tắt nhóm (tắt = ẩn khỏi menu), xóa — *API*
- [x] Lựa chọn trong nhóm: **thêm/sửa/xóa**, giá cộng thêm, giá vốn, thứ tự, mặc định, còn/hết — *API, E2E*
- [x] Gán nhóm cho **từng món** hoặc **cả danh mục** — *API, Tay*
- [x] Danh sách đơn mới nhất lên đầu, chi tiết món + gia vị/phụ kiện + ghi chú + khách + thanh toán; lọc trạng thái/ngày; tìm kiếm; in phiếu; tạo đơn tại quầy — *E2E, Tay*
- [x] Đơn giao hàng: nhãn giờ hẹn (vàng khi còn ≤ 30 phút, đỏ khi trễ), **Chỉ đường Google Maps từ quán**, **Sao chép / Gửi thông tin ship** (điểm lấy, điểm giao, GPS, người nhận, giờ giao, tiền thu hộ COD), in phiếu có địa chỉ & COD — *Tay*
- [x] Chuyển trạng thái nhanh `Mới → Chờ thanh toán → Đã xác nhận/Đã thu tiền → Đang làm → Hoàn thành / Hủy` — *API, E2E*
- [x] **Mở ca / Đóng ca** (tổng kết đơn & doanh thu), khung giờ ca tự động; đơn tự gắn với ca đang mở hoặc ca theo giờ — *API, Tay*

## 5. Giá vốn & Báo cáo
- [x] Giá vốn từng món và phụ kiện có tính phí — *API*
- [x] Cập nhật giá vốn **theo ngày** hoặc **theo tháng**, có lịch sử (xem/xóa bản ghi) — *API, E2E*
- [x] **Đổi giá vốn hôm nay không làm sai báo cáo hôm qua** (60.000đ vẫn là 60.000đ sau khi tăng giá vốn) — *API*
- [x] Nhập nhanh dạng bảng nhiều món (Enter để xuống dòng), lưu 1 lần — *E2E*
- [x] Báo cáo **theo ngày**, **theo tháng** (1 tháng hoặc so sánh nhiều tháng), **theo ca**, khoảng ngày tùy chỉnh — *API, E2E*
- [x] Tổng đơn (tách hoàn thành / hủy / đang xử lý), doanh thu, chi phí vốn, lợi nhuận gộp, tỷ lệ cost %; tổng chi tiết món = tổng doanh thu — *API*
- [x] Bảng chi tiết món: SL bán, đơn giá TB, giá vốn TB, doanh thu, chi phí, lợi nhuận — *Tay*
- [x] Biểu đồ doanh thu vs chi phí (+ đường lợi nhuận) theo ngày/tháng/ca — *E2E, Tay*
- [x] **Xuất CSV** tổng hợp & chi tiết món (UTF-8 BOM, mở bằng Excel đúng tiếng Việt) — *API, E2E*

## 6. Kỹ thuật & giao diện
- [x] Dữ liệu mẫu tự nạp lần đầu (`npm run seed` để làm mới) — *Tay*
- [x] Mobile-first cho khách, nút lớn ≥ 48px; admin dùng tốt trên máy tính/máy tính bảng/điện thoại — *Tay*
- [x] Không lỗi JavaScript trên trang trong toàn bộ kịch bản E2E — *E2E*

## 7. Chuông báo đơn "Tiểu nhị" & phân quyền
- [x] Khách xác nhận đặt hàng → mọi màn hình quản trị đang mở nhận sự kiện tức thì (SSE) và đổ chuông "Tiểu nhị... tiểu nhị... tiểu nhị" — *API, E2E*
- [x] Màn hình chuông lặp lại đến khi bấm **Đã nhận** / **Tắt chuông**; nhiều đơn dồn vào cùng danh sách — *E2E*
- [x] Báo thêm khi khách bấm "Tôi đã chuyển khoản"; bật/tắt từng loại sự kiện — *API*
- [x] Tiểu nhị đăng nhập trên điện thoại nhận chuông khi khách đặt món — *Tay (Playwright, Pixel 7)*
- [x] Dự phòng kiểm tra đơn mới 10 giây/lần nếu kết nối trực tiếp bị chặn — *Tay (code)*
- [x] Âm chuông: giọng đọc tiếng Việt tự động, **ghi âm trực tiếp** hoặc tải file MP3/M4A; nghe thử — *API (upload), Tay*
- [x] App PWA (manifest, icon, service worker) + đăng ký/hủy **Web Push** theo thiết bị — *API*. Nhận thông báo đẩy thật trên điện thoại **chưa kiểm chứng được** trong môi trường kiểm thử (Chrome headless không hỗ trợ push)
- [x] Webhook nhận đúng nội dung + câu đọc "Tiểu nhị. Tiểu nhị. Tiểu nhị." — *API (server webhook cục bộ)*
- [ ] Zalo OA / Telegram / gọi điện Stringee / Twilio: đã viết theo tài liệu API, có nút Gửi thử & nhật ký lỗi rõ ràng (đã kiểm tra nhánh lỗi) — **cần thử với tài khoản thật của quán**
- [x] Khóa bí mật được ẩn khi đọc lại, để trống = giữ nguyên — *API*
- [x] Quyền **Tiểu nhị** chỉ dùng Đơn hàng / Ca / Chuông của mình; gọi API khác bị chặn 403, menu ẩn mục không có quyền — *API, Tay*
- [x] Quản lý nhân viên: thêm, sửa, khóa (đăng xuất ngay), xóa; luôn giữ ≥ 1 Chủ quán — *API*
- [x] Nhật ký gửi thông báo theo từng kênh/người nhận — *API*
