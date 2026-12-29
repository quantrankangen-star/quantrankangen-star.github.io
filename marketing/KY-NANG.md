# Skill dùng cho video, kênh và quản lý

Nằm trong `.claude/skills/`. Mở Claude Code tại thư mục gốc của repo là dùng được, không cần cài thêm skill.

| Skill | Dùng để | Bộ phận nhận | Gọi thế nào |
|---|---|---|---|
| HyperFrames | Dựng video, chữ động, phụ đề, biểu đồ rồi render MP4 | Dựng video, Lồng tiếng, Bàn duyệt, Tái chế nội dung | `/hyperframes làm video dọc 20 giây về <chủ đề>` |
| Frontend Design | Thumbnail, landing page, form, checklist | Thiết kế hình, Cập nhật trang, Form thu khách, Quà tặng | `/frontend-design làm trang giới thiệu <sản phẩm>` |
| Agent Browser | Mở trang công khai để đọc và chụp | Dò xu hướng, Nghiên cứu khán giả, Tìm từ khoá, Theo dõi thương hiệu, Cập nhật trang | `/agent-browser mở <link> và tóm tắt` |
| Grill Me | Hỏi vặn để lộ lỗ hổng của kế hoạch | Điều phối và bạn | `/grill-me tôi muốn mở kênh về <ngách>` |
| Find Skills | Tìm thêm skill khi đội thiếu khả năng | Điều phối và bạn | `/find-skills tìm skill <việc cần>` |

HyperFrames đi theo bộ 6 skill: `hyperframes`, `hyperframes-cli`, `hyperframes-registry` (chuyển cảnh, chữ động có sẵn), `media-use` (nhạc, âm thanh, tách nền), `style-sampling` (làm theo phong cách có sẵn), `reverse-any-video` (dựng lại video bạn có quyền dùng). `grill-me` gọi sang `grilling`.

## Trả lời khách khi livestream

Skill `tro-ly-livestream`, do Trả lời bình luận và Gom phản hồi dùng. Dùng được cho TikTok, Facebook, YouTube vì bạn dán bình luận vào.

1. Trước live: `/doi-marketing live <kênh>` soạn bộ câu hỏi đáp, bạn duyệt.
2. Trong live: `python marketing/mkt.py live <kênh>`, dán bình luận, nhận ngay câu đã duyệt. Câu lạ, khiếu nại hoặc hỏi sức khoẻ thì báo MC.
3. Sau live: đội gom câu chưa có đáp án để soạn cho buổi sau.

Công cụ chỉ gợi ý câu, chưa tự lấy bình luận hay tự gửi lên nền tảng. Câu duyệt quá 7 ngày phải duyệt lại.

## Skill marketing

Các agent tự nạp khi cần. Bạn cũng gọi thẳng được bằng `/<tên skill>`.

| Skill | Dùng để | Bộ phận nhận |
|---|---|---|
| product-marketing | Lập hồ sơ kênh: khán giả, giọng, điều cấm nói | Điều phối, qua `/doi-marketing ho-so <kênh>` |
| social | Hook, kịch bản video ngắn, carousel | Viết bài đăng, Tái chế nội dung |
| content-strategy | Cụm chủ đề, xếp ưu tiên bài | Tìm từ khoá, Lên lịch đăng, Viết bài SEO |
| customer-research | Tìm nỗi đau và cách nói thật của khán giả | Nghiên cứu khán giả |
| competitor-profiling | Hồ sơ kênh đối thủ | Dò xu hướng |
| emails | Tiêu đề, bản tin, chuỗi email | Viết email, Bản tin, Chuỗi email, Gọi khách cũ |
| lead-magnets | Quà tặng đổi email | Quà tặng đổi email |
| seo-audit | Lỗi SEO, tụt hạng | Viết bài SEO, Theo dõi thứ hạng, Cập nhật trang |
| cro | Lý do trang hoặc form không ra đơn | Cập nhật trang, Form thu khách |
| attribution | Bài nào, kênh nào thật sự ra hoa hồng | Đếm khách từng bài, Theo dõi doanh thu |
| ab-testing | Kết quả thử nghiệm có đáng tin không | Phân tích bài đăng, Phân tích email, Nạp lại vòng lặp |

Bộ này viết cho thị trường Mỹ. Luật dùng cho kênh Việt Nam nằm ở `luat_skill` trong `so-do.json`.

## Chạy trên máy của bạn

- HyperFrames cần Node.js 22.19 trở lên và FFmpeg.
- Agent Browser: chạy một lần `npm i -g agent-browser && agent-browser install`.

## Giới hạn

- Agent Browser chỉ đọc trang công khai. Agent không được dùng nó để đăng nhập, đăng bài, nhắn tin hay mua hàng.
- HyperFrames chỉ render ra file. Video vẫn phải qua `python marketing/mkt.py duyet` trước khi đăng.
- Tính năng của HeyGen (nhạc, giọng đọc, avatar) cần đăng nhập và có thể tốn credit. Agent phải hỏi trước khi dùng.
- Thống kê sử dụng của HyperFrames đã tắt trong `.claude/settings.json`.

## Nguồn và phiên bản

| Skill | Nguồn | Commit | Giấy phép |
|---|---|---|---|
| frontend-design | github.com/anthropics/skills | 719bc4d | Apache-2.0 |
| grill-me, grilling | github.com/mattpocock/skills | 558baad | MIT |
| bộ HyperFrames | github.com/heygen-com/hyperframes | 6d65e6a | Apache-2.0 |
| agent-browser | github.com/vercel-labs/agent-browser | e461e8e | Apache-2.0 |
| 11 skill marketing | github.com/coreyhaines31/marketingskills | 47035bb | MIT |
| find-skills | github.com/vercel-labs/skills | d39719a | MIT |

Skill được chép nguyên bản để cả đội dùng cùng một phiên bản; muốn cập nhật thì chép lại từ nguồn.
