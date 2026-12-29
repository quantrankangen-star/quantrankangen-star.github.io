# Đội marketing một người

35 agent chuyên môn và Claude Code điều phối, chạy theo vòng: nghiên cứu → sáng tạo → **bạn duyệt** → đăng → phân tích → quay lại nghiên cứu.

Cần Python 3.11 trở lên, không cần cài thư viện. Mở Claude Code tại thư mục gốc của repo.

| Khi nào | Làm gì |
|---|---|
| Mỗi sáng | `/doi-marketing sang` |
| Lần đầu với mỗi kênh | `/doi-marketing ho-so <kênh>` |
| Đầu tuần | `/doi-marketing tuan <kênh> 3` |
| Có bài chờ | Tự gõ trong terminal: `python marketing/mkt.py duyet` |
| Sau khi duyệt | `/doi-marketing dang` |
| Trước buổi live | `/doi-marketing live <kênh>`, rồi tự duyệt như trên |
| Trong buổi live | Chạy `python marketing/mkt.py live <kênh>`, dán bình luận để lấy câu trả lời đã duyệt |
| Cuối tuần | `/doi-marketing tong-ket` |

`python marketing/mkt.py bang` tạo bảng điều khiển ở `marketing/data/bang-dieu-khien.html`.

## Cổng duyệt

- `duyet` chỉ chạy trong terminal có người ngồi gõ, và `.claude/settings.json` chặn Claude gọi lệnh này.
- Duyệt gắn với dấu vân tay của nội dung và file media. Sửa bất cứ gì sau khi duyệt thì bài tự về nháp.
- Đây là chốt chống nhầm lẫn, không phải lớp bảo mật: chương trình có toàn quyền trên máy vẫn sửa được cơ sở dữ liệu.

## Nối n8n

`xuat` ghi mỗi bài đã duyệt thành một file JSON trong `marketing/data/hop-gui/`. Cho n8n theo dõi thư mục này và **chỉ** đăng từ đây. Trước khi đăng, n8n phải nhớ `id` đã xử lý để không đăng trùng. Đăng xong thì chạy:

    python marketing/mkt.py da-dang <id> <link>

Giờ trong `lich_dang` là giờ của máy bạn.

## Số liệu

CSV là số **cộng dồn** của từng bài tính tới ngày đó, tiền là VND không dấu phẩy:

    bai_id,ngay,luot_xem,click,don,hoa_hong
    1,2026-01-31,12000,240,5,310000

Đặt mã bài vào sub-id của link affiliate để biết bài nào ra đơn. `vong-lap` so trong từng kênh và chỉ chọn kiểu thắng khi có ít nhất 2 kiểu, mỗi kiểu 3 bài, và đã có đơn.

## Skill

Danh sách skill, bộ phận nào dùng và cách gọi: [KY-NANG.md](KY-NANG.md).

## Sửa agent

Sửa `so-do.json` (skill của từng agent ở `skill_them`) rồi chạy `python marketing/mkt.py sinh-agent`. Kiểm tra: `python marketing/tests/test_mkt.py`.

`marketing/data/` không vào git vì repo này công khai. Hãy tự sao lưu thư mục đó.
