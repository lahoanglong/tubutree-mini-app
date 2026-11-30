# Rà sản phẩm và chuẩn bị mùa 12/12 → Tết 2027

Làm ngày 30/11/2026. Hạn chuẩn bị xong: 12/12/2026. Tết Nguyên Đán: 06/02/2027.

Chỉ đọc trang công khai. Chưa sửa gì trên web, Mini App, sàn hay mạng xã hội. Bổ sung cho bản rà kênh ngày 29/11 ở `docs/2026-11-29-kenh-ban-hang/review-va-chien-luoc.md` (bản đó rà kênh, bản này rà từng món).

## Đọc theo thứ tự

| Tệp | Nội dung |
|---|---|
| [01-bang-ra-san-pham.md](01-bang-ra-san-pham.md) | Bảng 117 món web: giá web, giá Lazada, ảnh, mô tả, video, đánh giá |
| [02-thieu-tung-kenh.md](02-thieu-tung-kenh.md) | Món sàn có mà web chưa có, món giá web cao hơn sàn, lỗi tên và lỗi dữ liệu trên web |
| [03-mo-ta-moi.md](03-mo-ta-moi.md) | Mô tả mới cho 20 dòng hàng, chờ chủ duyệt từng đợt |
| [04-video-theo-san-pham.md](04-video-theo-san-pham.md) | Link video YouTube khớp từng dòng hàng, cho phiên làm giao diện |
| [05-bay-hang-12-12-tet.md](05-bay-hang-12-12-tet.md) | Món lên đầu trang chủ, combo quà Tết, món kéo khách, món bán kèm, giá cần chỉnh |
| [06-lich-dang-bai.md](06-lich-dang-bai.md) | Lịch đăng 30/11 → Tết cho Facebook, TikTok, YouTube, Instagram, kèm bài mẫu |
| [du-lieu-web-30-11.csv](du-lieu-web-30-11.csv) | Số liệu thô của bảng 01, mở bằng Excel |

## 7 điều chính

1. **Web có 117 món, tất cả đều mô tả sơ sài.** Mỗi món chỉ 1–2 câu (dài nhất 160 chữ cái), viết lại từ tên. 6 món trống mô tả. 98 món ghi thành phần "theo tên sản phẩm". Chủ thấy "chưa hấp dẫn" là đúng.
2. **27 món không có ảnh nào, 50 món chỉ có 1 ảnh, 0 món có video.** Kênh YouTube đã có 1.156 video, nhiều video khớp sản phẩm (tệp 04).
3. **Web chưa có combo và bộ quà nào.** Trang `/bo-qua-tang` đang trống. Lazada Fuwa3e Vietnam đã có "Bộ quà Tết Fuwa3e" 288.000đ, "Mua 2 tặng quà", combo 3 chai.
4. **Giá web cao hơn Lazada ở 5 chỗ chắc chắn** (xịt khử mùi ô tô, lau bàn thờ, nước giặt 500ml, 2 can ngâm 3,8L, 3 chai lau đa năng 500ml) và 3 chỗ cần chủ kiểm. Còn lại web rẻ hơn hoặc ngang. Chi tiết ở tệp 02 mục B.
5. **Giá Visante trên web thấp bất thường** (dầu xả 500ml 68.000đ trên web, Lazada 286.160đ). Có thể Lazada bán combo, có thể web nhập sai. Chủ kiểm trước khi chạy khuyến mãi.
6. **Web 0 đánh giá, 0 lượt bán hiển thị** ở cả 117 món.
7. **Shopee chưa rà được.** Chrome của chủ chưa nối với Claude, trình duyệt riêng bắt đăng nhập. Cột Shopee để trống; cách bổ sung ở cuối tệp 02.

## Việc chủ cần quyết (theo thứ tự gấp)

| # | Việc | Khi nào |
|---|---|---|
| 1 | Hạ giá 5 chỗ web đang đắt hơn Lazada (tệp 02 mục B) | Trước 05/12 |
| 2 | Kiểm giá Visante trên web | Trước 05/12 |
| 3 | Duyệt đợt 1 mô tả mới (10 dòng Fuwa3e chủ lực, tệp 03) | Trước 05/12 |
| 4 | Duyệt 3 combo quà Tết cho web (tệp 05 mục 2) | Trước 08/12 |
| 5 | Thêm món sàn có mà web chưa có, đợt 1 (tệp 02 mục A) | Trước 10/12 |
| 6 | Nối lại Chrome để rà Shopee | Khi tiện |

Mỗi đợt sửa trên trang quản trị, Claude hỏi lại chủ trước khi bấm.

## Cách đo

- Giá web: API công khai `api.tubutree.com/api/products` và `/api/products/<slug>`, đọc 10:55–11:10 ngày 30/11. Mini App dùng chung danh mục này.
- Lazada: trang trưng bày của 2 gian hàng, đọc 30/11. Lazada hiện tên tiếng Anh vì trình duyệt đặt tiếng Anh. Trang "tất cả sản phẩm" bị Lazada chặn kiểm tra máy, không vượt; nên Lazada chỉ có món trên trang trưng bày (Tubu Tree khoảng 60 món, Fuwa3e Vietnam khoảng 30 món).
- Giá Lazada là giá trên thẻ sản phẩm, chưa trừ mã của sàn. Món có nhiều dung tích thì Lazada hiện giá dung tích rẻ nhất; ô có dấu `~` là chưa chắc cùng dung tích với web.
- YouTube: danh sách công khai của kênh `@tubu_tree`, 12 video dài + 1.144 Shorts, kèm lượt xem.
