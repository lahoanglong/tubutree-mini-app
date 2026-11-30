# Cẩm nang Xanh: 10 bài nháp đợt đầu (30/11/2026)

Trạng thái: **nháp, chưa duyệt, chưa đăng**. Chỉ là tệp; không đụng DB, PROD, không commit.
Thiết kế: `docs/superpowers/specs/2026-11-30-cam-nang-bai-viet-video-design.md` (mục 4 và mục 9.1).

| # | Tiêu đề | Từ khoá chính | Chủ đề | Sản phẩm (slug) | Số warnWords |
|---|---|---|---|---|---|
| 1 | [Bảo quản rau củ trong tủ lạnh: 8 mẹo để rau tươi lâu hơn](01-bao-quan-rau-cu-trong-tu-lanh.md) | bảo quản rau củ trong tủ lạnh | `an-sach-rau-cu` | `nuoc-lau-da-nang-fuwa3e-500ml-cbb309`<br>`nuoc-ngam-rua-thuc-pham-fuwa3e-1l-809601` | 1 |
| 2 | [Vệ sinh bình sữa cho bé: 5 bước mẹ làm mỗi ngày](02-ve-sinh-binh-sua-cho-be.md) | vệ sinh bình sữa cho bé | `me-va-be` | `bot-rua-binh-sua-cho-be-pineboo-500ml-91e8c5` | 2 |
| 3 | [Rửa tay đúng cách mà da tay không khô rát](03-rua-tay-dung-cach-khong-kho-da.md) | rửa tay đúng cách | `da-tay-rua-chen` | `nuoc-rua-tay-dang-bot-fuwa3e-300ml-fdf345`<br>`nuoc-rua-tay-dang-gel-fuwa3e-300ml-37dfc0` | 1 |
| 4 | [Dọn nhà khi có trẻ nhỏ: lịch dọn theo từng vùng, nhẹ tay mà sạch](04-don-nha-co-tre-nho.md) | dọn nhà có trẻ nhỏ | `nha-sach-tre-nho` | `nuoc-lau-san-sa-chanh-fuwa3e-1l-51b16f`<br>`nuoc-lau-da-nang-fuwa3e-500ml-cbb309` | 1 |
| 5 | [Chăm tóc mùa hanh khô: lịch gội, ủ, sấy nhẹ nhàng](05-cham-toc-mua-hanh-kho.md) | chăm tóc mùa hanh khô | `toc-da-dau` | `dau-goi-thao-duoc-po-lang-300g-77bb42`<br>`dau-u-toc-po-lang-50ml-867391` | 2 |
| 6 | [Đường hoa dừa có thay được đường cát không? Cách dùng cho vừa](06-duong-hoa-dua-thay-duong-cat.md) | đường hoa dừa | `an-uong-lanh-manh` | `duong-hoa-dua-sokfarm-d6c685`<br>`duong-hoa-dua-sokfarm-hu-thuy-tinh-150g-b67af3` | 2 |
| 7 | [Bữa sáng với granola: 4 cách trộn nhanh cho cả nhà](07-bua-sang-voi-granola.md) | bữa sáng với granola | `an-uong-lanh-manh` | `granola-mix-trai-cay-say-bh-nong-lon-450g-1f07d6`<br>`sua-hat-gao-lut-nay-mam-bh-nong-lon-400g-e0cafb` | 3 |
| 8 | [Môi khô mùa lạnh: thói quen dưỡng môi mỗi ngày](08-moi-kho-mua-lanh.md) | môi khô mùa lạnh | `mua-lanh` | `son-duong-bo-tuoi-po-lang-a08-b6ae3f`<br>`combo-son-duong-po-lang-1-thoi-co-mau-1-thoi-khong-mau-4de7da` | 1 |
| 9 | [Quà Tết cho bố mẹ: 5 điều nên nghĩ trước khi chọn](09-qua-tet-cho-bo-me.md) | quà Tết cho bố mẹ | `qua-bieu-suc-khoe` | `hop-thiec-banh-mam-hat-yen-mach-225g-091083`<br>`tra-gao-lut-ray-dau-den-bh-nong-500g-0d8278` | 2 |
| 10 | [Refill là gì? Dùng can refill 10L để bớt rác nhựa trong nhà](10-refill-giam-rac-nhua.md) | refill giảm rác nhựa | `song-xanh` | `refill-nuoc-giat-cam-fuwa3e-10l-dc4433`<br>`refill-nuoc-lau-san-sa-chanh-fuwa3e-10l-b63811` | 0 |

## Cách đọc tệp

- Phần đầu mỗi tệp là YAML (slug, tiêu đề, meta, chủ đề, sản phẩm, FAQ, nguồn, `warnWords`, ý ảnh bìa).
- Thân bài chỉ dùng `##`, `###`, đoạn văn, **đậm**, *nghiêng*, danh sách `-` và `1.`, hộp mẹo `> `, dòng sản phẩm `{{product:<slug>}}`, link nội bộ `https://tubutree.com/...`.
- FAQ và nguồn nằm ở phần đầu tệp (web dựng riêng), không lặp trong thân bài. Dòng cuối thân bài là dòng lưu ý bắt buộc.
- `warnWords`: chữ mức cảnh báo (kiến thức sức khoẻ chung) có trong thân bài và FAQ, để người duyệt tích "đã xem". Mức chặn: 0 chữ.
- Độ dài: thân bài 902–946 chữ (đếm `wc -w`, tính theo tiếng), cả tệp 1.217–1.358.

## Người duyệt cần kiểm trước khi đăng

1. **Số liệu và nguồn** (chỉ ghi trang chủ tổ chức, không có link sâu): WHO rửa tay 40–60 giây; WHO dưới 5 °C cho đồ cần làm lạnh; WHO 400 g rau trái cây mỗi ngày; WHO đường tự do dưới 10% (thêm lợi ích khi dưới 5%, khoảng 25 g); WHO sữa pha bỏ sau khoảng 2 giờ; CDC chà xà phòng ít nhất 20 giây; UNEP hơn 400 triệu tấn nhựa mỗi năm; Luật Bảo vệ môi trường 2020 phân loại rác tại nguồn từ 2025; AAD lời khuyên về da môi và nước gội. Chủ đối chiếu bằng nguồn gốc rồi mới đăng.
2. **Giá trong bài 10** (nước giặt Cam, nước lau sàn Sả chanh, refill 10L) lấy từ `du-lieu-web-30-11.csv`, ghi rõ "niêm yết ngày 30/11/2026". Kiểm lại ngày đăng.
3. **Bài 7**: dạng "Sữa hạt gạo lứt nảy mầm BH.Nong lon 400g" (bột pha hay đồ uống sẵn) chưa xác nhận; bài chỉ ghi "pha theo hướng dẫn trên lon". Đối chiếu bao bì.
4. **Sản phẩm đối tác** (BH.Nong, Sokfarm, Pơ Lang): bài chỉ dùng tên món và điều có trong mô tả đã đăng. Chưa gửi đối tác duyệt.
5. **Bài 9** cố ý không dùng Hector (chờ chủ hỏi loại đăng ký). Không dùng CHOCO-OKE, Anbinest (ẩn chờ kiểm hạn), Fuselab và món hết hàng.
6. Link chéo giữa các bài dùng đường dẫn `/cam-nang/<slug>`; chỉ chạy được khi trang đã lên.
7. Tránh trùng từ khoá blog cũ: không có bài nào lấy rửa chén, ngâm rửa rau củ quả làm từ khoá chính. Bài 1 chỉ nhắc nước ngâm rửa một đoạn ngắn. Bài 4 lấy "dọn nhà có trẻ nhỏ", không dùng "nước lau sàn an toàn cho bé". Chủ so với danh sách từ khoá Search Console trước khi đăng.
