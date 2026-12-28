# Trợ Lý Kênh: hướng dẫn sử dụng

App chạy trên Windows 10/11 (64-bit), không cần n8n hay phần mềm khác. Dữ liệu nằm trên máy của anh.

## 1. Cài đặt

1. Giải nén `TroLyKenh-1.5.0-win-x64.zip` vào một thư mục cố định, ví dụ `C:\TroLyKenh`, rồi chạy `Tro Ly Kenh.exe`. App chưa có chữ ký số nên Windows có thể cảnh báo. Chỉ bấm **Thông tin thêm > Vẫn chạy** nếu file lấy đúng từ nơi anh nhận bàn giao.
2. Đóng cửa sổ thì app vẫn chạy dưới khay đồng hồ. Muốn dừng hẳn: bấm chuột phải vào biểu tượng, chọn **Thoát**.
3. Máy phải bật và có mạng thì bài mới lên đúng giờ.

### Tạo thư mục C:\affiliate-factory

Vào **Cài đặt > Thư mục làm việc**, bấm **Tạo bộ khung**. App tạo đủ cây thư mục, `channels.json` (5 hệ kênh), `affiliate_links.csv` (7 sản phẩm mẫu). Không cần chạy `setup_folders.py`; nếu anh đã chạy rồi thì app dùng luôn file có sẵn, không ghi đè.

- Sửa `channels.json` hay `affiliate_links.csv` bằng tay thì app tự nhận trong vòng một phút. Đóng Excel trước khi sửa sản phẩm trong app.
- File là UTF-8 không BOM. Nếu mở bằng Excel thấy lỗi dấu, dùng **Dữ liệu > Từ Văn bản/CSV** và chọn UTF-8.
- Nhớ thay link `DEMO_...`. App không bao giờ đăng link mẫu.
- Bỏ ảnh vào `raw_images`, clip vào `raw_clips` để Claude dựng video. Video anh đã làm xong thì bỏ vào `final_render`: CSV tự đổi sang `READY_TO_POST`, rồi bấm **Soạn bộ nội dung**.
- Bài đã đăng được ghi vào `02_published_logs`.

## Bắt đầu miễn phí bằng gói nội dung, chưa cần khóa

1. Giải nén gói nội dung (ví dụ `kenh-chi-van.zip`) vào một thư mục cố định.
2. Vào **Video**, bấm **Nhập gói nội dung**, chọn thư mục có file `noi-dung.json`.
3. Chọn ai đăng:
   - **Ngân An đăng:** app hiện lịch và nhắc khi tới giờ. App không đăng, nên không bị trùng.
   - **App tự đăng:** cần kết nối Page ở mục 3. Anh bấm **Duyệt**, app đăng cả video và ảnh đúng giờ.
4. Có gói mới thì nhập như trên. Bài đã có trong app sẽ được bỏ qua.

Khi chưa có khóa, app chưa tự viết kịch bản và chưa tự soạn trả lời bình luận.

## 2. Kết nối Claude

Vào platform.claude.com, nạp tiền, tạo API key, rồi dán vào **Cài đặt > Claude** và bấm **Kiểm tra kết nối**. Khóa này tính phí theo lượng dùng, tách riêng gói Claude.ai. Mức chi tối đa mặc định là 3 USD mỗi ngày (app ước tính); nên đặt thêm hạn mức trong trang của Claude.

## 3. Kết nối Facebook Page

1. Vào developers.facebook.com, tạo một app và lấy **App ID**, **App Secret**.
2. Mở **Graph API Explorer**, chọn app vừa tạo, xin các quyền: `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`, `pages_manage_posts`, `pages_manage_engagement`, `read_insights`.
3. Bấm **Generate Access Token**, chọn các Page của anh.
4. Dán token, App ID và App Secret vào **Cài đặt > Kết nối Facebook**.
5. Đăng thử một video, rồi mở bằng tài khoản khác để chắc người ngoài xem được. Nếu app Meta còn ở chế độ phát triển, bài có thể chỉ hiện với quản trị viên của app.

## 4. Hình và giọng đọc

- **Gemini:** lấy khóa tại aistudio.google.com, dán vào **Cài đặt > Google Gemini**. Claude viết kịch bản, Gemini vẽ hình minh họa cho cảnh chưa có ảnh thật và đọc lời thoại. App cũng tạo được ảnh đại diện, ảnh bìa trong **Kênh > Xem nhận diện**. Ảnh Gemini chỉ minh họa bối cảnh; hình sản phẩm luôn phải là ảnh thật của anh. Caption tự ghi chú có dùng AI. Mặc định tối đa 40 ảnh mỗi ngày.

- **Windows (miễn phí):** Cài đặt Windows > Thời gian & ngôn ngữ > Giọng nói > Thêm giọng nói > Tiếng Việt.
- **Google Cloud:** bật Text-to-Speech API, tạo API key, dán vào Cài đặt.
- **Không giọng đọc:** video chỉ có chữ và nhạc nền.

## 5. Làm việc hằng ngày

1. **Kênh:** thêm kênh hoặc nhờ Claude lập. Claude soạn tên, mô tả, ý tưởng; anh tự tạo kênh trên nền tảng.
2. **Sản phẩm:** điền link tiếp thị, thông tin thật, và chọn thư mục ảnh/clip. Tên file nên mô tả cảnh.
3. **Giao việc:** nhắn cho Claude như nhắn nhân viên.
4. **Video:** xem rồi bấm **Duyệt**. Page Facebook đã kết nối sẽ tự đăng; TikTok, YouTube, Instagram thì app báo giờ, anh chép caption và đăng tay.
   Mỗi hệ kênh có một trang chính (Facebook) làm video. Duyệt xong, app xếp lịch luôn cho TikTok và YouTube cùng hệ.
   Loại nội dung được chọn theo tỷ lệ 60% giá trị (không gắn link), 30% review, 10% chốt đơn. Sửa được theo từng kênh.
5. **Lịch đăng** và **Tổng quan:** xem 7 ngày tới, KPI tuần và kênh nào còn dưới 5 video.
6. **Bình luận:** sửa câu trả lời nếu cần rồi gửi.

### Báo cáo kênh

Mục **Báo cáo** cho xem 7, 28 hoặc 90 ngày của từng kênh: tăng trưởng so với mục tiêu, tương tác, thời gian xem, hiệu quả theo loại nội dung, khung giờ, sản phẩm, bình luận và bán hàng. Bấm **Nhờ Claude nhận xét** để Claude phân tích, **Xuất Excel** để lấy file.

- **Facebook:** app tự đọc mỗi 3 giờ, cần quyền `read_insights`. Một số số liệu cả Page chỉ có khi Page từ 100 lượt thích, và Facebook thường trễ một ngày.
- **Bài đăng ngoài app:** app tự đọc các Reels trên Page trong 90 ngày gần đây. App chỉ lấy số liệu, không đọc bình luận của các bài này. Page nhiều bài thì mất vài lượt mới đủ số.
- **Video đang bật:** từ 1.000 lượt xem và gấp 3 lần mức thường ngày của Page. App báo một lần và có nút **Làm tiếp chủ đề này** ở Tổng quan.
- **Đánh giá kênh:** Dồn sức, Theo dõi thêm, Nên tạm dừng hoặc Chưa đủ số liệu (cần 8 bài). Đây là gợi ý, app không tự dừng kênh nào.
- **TikTok, YouTube:** bấm **Nhập số liệu kênh** đều mỗi tuần. Số của từng video nhập ở bảng cuối trang.
- **Đơn hàng, hoa hồng:** bấm **Nhập đơn hàng**, lấy số từ trang báo cáo của chương trình tiếp thị liên kết.
- Ô "chưa có" là chưa có số liệu, không phải bằng 0. Tăng trưởng cần ít nhất hai ngày có số liệu.

### Khi có người yêu cầu xóa dữ liệu

Vào **Bình luận**, bấm **Xóa dữ liệu người xem**, nhập tên hiển thị của họ, rồi báo lại cho họ. App tự xóa bình luận sau 12 tháng và số liệu sau 24 tháng.

### Chạy tự động một Page

Kết nối Facebook xong, vào **Kênh**, bấm **Chạy tự động** ở Page cần chạy. App tự viết, dựng, đăng video, gắn link khi đủ điều kiện và trả lời bình luận thông thường.

- Lần đầu bật, app đọc các bài Page đã đăng để học giọng viết. Muốn chính xác hơn thì bấm **Học giọng viết** và dán 5-10 bài do chủ trang tự viết.
- Mặc định 3 video đầu cần anh duyệt, sau đó app tự đăng. Mỗi video vẫn qua một lượt kiểm tra riêng của Claude; video có vấn đề được giữ lại ở mục **Video**.
- Đăng lỗi 2 lần liên tiếp hoặc mã truy cập hết hạn thì app dừng kênh đó và báo anh.
- Ảnh, clip thật để trong `raw_images`, `raw_clips` của sản phẩm sẽ được dùng trước hình AI.
- Muốn dừng: bấm **Dừng tự động** ở kênh, hoặc bỏ tích **Tự lái** để dừng tất cả. Bài đã lên lịch vẫn đăng, muốn bỏ thì vào **Video** bấm **Bỏ duyệt**.

### Tự lái

Bật **Tự lái** thì Claude tự làm video đủ số ngày đã đặt, đọc bình luận và soạn trả lời. Mặc định vẫn chờ anh duyệt. Muốn chạy hoàn toàn tự động cho kênh nào, vào **Sửa kênh** và bật **Tự đăng** và **Tự trả lời**. Khiếu nại, hoàn tiền, sức khỏe và câu trả lời có link luôn được để lại cho anh. Mỗi giờ app tự trả lời tối đa 20 bình luận.

### Gắn link sản phẩm

Link được đăng ở bình luận sau khi bài lên khoảng 2 phút, chỉ khi kênh đạt đủ 4 điều kiện: người theo dõi, số bài, lượt xem, số ngày hoạt động. Các mức mặc định (1.000 / 20 / 10.000 / 14) là gợi ý ban đầu, không phải quy định của nền tảng; anh sửa theo từng kênh.

## 6. App không làm những việc sau

- Không tự theo dõi chéo, thả tim hay bình luận ảo. Thay vào đó có giới thiệu chéo trong caption và danh sách để anh tự bấm theo dõi.
- Không tải video của kênh khác về dựng lại.
- Không tự tạo tài khoản mạng xã hội.

## 7. Dành cho người sửa mã

```
npm install
npm start              # chạy thử
npm test               # kiểm thử luật
npm run test:app       # kiểm thử cả app với Facebook và Claude giả
npm run build:win      # đóng gói ZIP; trên Windows thêm bộ cài: npx electron-builder --win nsis
```

Bản cài kèm FFmpeg (giấy phép GPL v3, ffmpeg.org).
