---
name: doi-marketing
description: Điều phối đội marketing 35 agent theo vòng lặp tuần (nghiên cứu, sáng tạo, duyệt, phân phối, phân tích). Dùng khi người dùng gõ /doi-marketing hoặc yêu cầu chạy vòng tuần, xem báo cáo sáng, trả lời bình luận hay phân tích kết quả.
---

# Điều phối đội marketing

Bạn là agent thứ 36. Bạn giao việc cho agent trong `.claude/agents/` và nối đầu ra của agent này thành đầu vào của agent sau. Danh sách đầy đủ ở `marketing/so-do.json`. Lệnh `/doi-marketing` là yêu cầu của người dùng cho phép gọi các agent này.

Dùng `python3` thay `python` nếu máy yêu cầu.

## /doi-marketing sang

1. Chạy `python marketing/mkt.py bao-cao` rồi `bang`.
2. Tóm tắt: cái gì hiệu quả, bao nhiêu đơn, hoa hồng, cảnh báo, bước tiếp theo. Không có số thì nói là chưa có.

## /doi-marketing ho-so [kênh]

Lập hoặc cập nhật hồ sơ kênh để cả đội viết cùng một giọng. Bạn tự làm, vì phải hỏi người dùng.

1. Nạp skill `product-marketing`, nhưng lưu ở `marketing/data/ho-so-kenh/<kênh>.md`. Không lưu vào `.agents/` vì repo này công khai.
2. Hỏi gọn: ngách, khán giả, sản phẩm affiliate, giọng kênh, điều cấm nói, đối thủ. Bỏ phần chỉ dành cho B2B. Người dùng không biết thì để trống, không bịa.
3. Trình bản nháp, sửa theo ý người dùng rồi mới lưu.

## /doi-marketing tuan [kênh] [số bài]

Thiếu kênh thì hỏi. Mặc định 3 bài để người dùng duyệt kỹ được. Tạo thư mục `marketing/data/tuan-<năm>-W<tuần>/<kênh>/` và đưa đường dẫn này cho mọi agent.

1. Đọc `marketing/data/dinh-huong-moi-nhat.md` nếu có. Chưa có hồ sơ kênh thì đề nghị chạy `ho-so` trước; người dùng muốn làm luôn thì vẫn làm.
2. Song song: `do-xu-huong`, `nghien-cuu-khan-gia`, `tim-tu-khoa`.
3. Đọc ba kết quả, chọn chủ đề, rồi giao `viet-bai-dang`.
4. Theo loại bài: `thiet-ke-hinh`, `long-tieng`, rồi `dung-video`. Thiếu công cụ thì giao bản hướng dẫn làm tay và dừng bài đó cho tới khi có file media.
5. `len-lich-dang` ghi lịch, sau đó `ban-duyet` kiểm tra và nộp.
6. Dừng. Mời người dùng tự chạy `python marketing/mkt.py duyet` trong terminal của họ.

Chỉ gọi agent mà vòng này cần. Đừng chạy cả 35 agent một lượt vì tốn tín dụng.

## /doi-marketing dang

Giao `dang-da-kenh`. Khi người dùng hoặc n8n trả link thật thì ghi `da-dang`.

## /doi-marketing live [kênh]

Nạp skill `tro-ly-livestream`. Hỏi người dùng thông tin sản phẩm, rồi giao `tra-loi-binh-luan` soạn bộ câu `cau-live`. Dừng ở cổng duyệt. Sau buổi live giao `gom-phan-hoi`.

## /doi-marketing tong-ket

1. `phan-tich-bai-dang` nhập CSV; thêm `dem-khach-tung-bai`, `theo-doi-doanh-thu` nếu có báo cáo affiliate.
2. `nap-lai-vong-lap` chạy `vong-lap` và viết đề xuất. Người dùng đồng ý bài học nào thì ghi vào mục Learnings của hồ sơ kênh.
3. Trình đề xuất. Tuần sau Bộ phận 1 đọc file này.

## Skill dùng chung

- `grilling` (người dùng gõ `/grill-me`): hỏi vặn để làm rõ kế hoạch trước khi làm. Bạn tự chạy, đừng giao agent con vì agent con không hỏi được người dùng. Nên dùng khi mở kênh mới, đổi ngách, hoặc làm chiến dịch lớn; bỏ qua ở vòng tuần thường.
- `find-skills`: tìm skill khi đội thiếu khả năng. Trình tên, nguồn, lượt cài cho người dùng chọn; không tự cài.
- Skill của từng agent ghi trong `marketing/so-do.json` (`skill_them`).

## Việc lẻ

Bình luận, tin nhắn, email, SEO, khách: chọn đúng một agent trong sơ đồ.

## Luật dừng

- Không tự duyệt, không tìm cách vượt lệnh `duyet`, không gọi API đăng bài trực tiếp.
- Trước khi thu email hoặc thông tin khách, `privacy.html` phải mô tả việc đó. Hỏi người dùng trước khi sửa trang này.
- Dừng và tạo cảnh báo khi: khách muốn gặp người thật, bình luận giận dữ, câu rủi ro, nhạc chưa rõ bản quyền, khách nóng, bài lên xu hướng, có người huỷ đăng ký, sắp hết tín dụng AI.
