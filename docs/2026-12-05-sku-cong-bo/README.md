# Báo cáo SKU: số công bố / ATTP trong catalog mẫu của seed (TB-39)

Tạo bằng `pnpm --filter @tubutree/api exec tsx scripts/report-sku-disclosure.ts` (chỉ đọc mảng `PRODUCTS` trong `apps/api/prisma/seed.ts`, không nối DB, không có dữ liệu khách).

**Đọc kỹ trước khi dùng:**
- Đây là catalog MẪU của seed, KHÔNG phải catalog thật trên PROD. Kết luận cho hàng thật cần đọc dữ liệu PROD (chưa làm, chủ phải cho phép).
- Seed chưa có trường riêng cho số công bố/ATTP. Dấu hiệu duy nhất là chữ trong `certifications` hoặc mô tả ngắn có dạng "số công bố", "tự công bố", "ATTP", "CBMP", "SCB" hay số hiệu dạng `123/2024/...`. Kết quả "0 có" nghĩa là seed không ghi số nào, không có nghĩa hàng thật thiếu giấy.
- "Nhóm hồ sơ cần" là gợi ý theo danh mục để pháp chế/chủ xác nhận, không phải kết luận pháp lý. Danh mục Cho bé / Cho mẹ bầu lẫn mỹ phẩm và thực phẩm nên ghi "Chưa rõ".
- Cờ `seo.hide_genuine_claim` (mặc định TẮT) ẩn chữ "chính hãng" khỏi tiêu đề/mô tả meta của web; nên bật khi chưa chắc có đủ giấy công bố cho từng SKU (xem done W342).

## Kết quả (chạy 05/12)

Sản phẩm mẫu: 44, SKU (phân loại): 48. Có dấu hiệu số công bố/ATTP: 0 sản phẩm.

| Nhóm hồ sơ cần (gợi ý) | Sản phẩm | SKU | Có số công bố/ATTP | Thiếu |
|---|---|---|---|---|
| Mỹ phẩm: số công bố sản phẩm mỹ phẩm | 17 | 19 | 0 | 17 |
| Thực phẩm/đồ uống: tự công bố sản phẩm hoặc giấy ATTP | 14 | 15 | 0 | 14 |
| Hoá chất gia dụng: không thuộc hai nhóm trên, pháp chế xét riêng | 4 | 5 | 0 | 4 |
| Chưa rõ (danh mục lẫn mỹ phẩm và thực phẩm) | 9 | 9 | 0 | 9 |

| Thương hiệu | Sản phẩm | SKU | Nhóm hồ sơ cần | Có số công bố/ATTP |
|---|---|---|---|---|
| Visante | Serum dưỡng ẩm Visante | 2 | MY_PHAM | thiếu |
| Visante | Kem dưỡng cho mẹ bầu Visante | 1 | CHUA_RO | thiếu |
| Visante | Nước tẩy trang rau má Visante | 1 | MY_PHAM | thiếu |
| Visante | Kem chống nắng khoáng Visante SPF50 | 1 | MY_PHAM | thiếu |
| Visante | Mặt nạ rau má phục hồi Visante | 1 | MY_PHAM | thiếu |
| Visante | Son dưỡng gấc Visante | 1 | MY_PHAM | thiếu |
| Pơ Lang | Dầu gội bưởi Pơ Lang | 2 | MY_PHAM | thiếu |
| Pơ Lang | Sữa tắm sả chanh Pơ Lang | 1 | MY_PHAM | thiếu |
| Pơ Lang | Dầu gừng massage Pơ Lang | 1 | MY_PHAM | thiếu |
| Pơ Lang | Tinh dầu sả chanh Pơ Lang | 1 | MY_PHAM | thiếu |
| Pơ Lang | Xịt khoáng hoa hồng Pơ Lang | 1 | MY_PHAM | thiếu |
| Fuwa3e | Nước rửa chén sinh học Fuwa3e | 2 | HOA_CHAT_GIA_DUNG | thiếu |
| Fuwa3e | Nước giặt sinh học Fuwa3e | 1 | CHUA_RO | thiếu |
| Fuwa3e | Nước lau sàn enzyme Fuwa3e | 1 | HOA_CHAT_GIA_DUNG | thiếu |
| Fuwa3e | Nước rửa tay sinh học Fuwa3e | 1 | HOA_CHAT_GIA_DUNG | thiếu |
| Fuwa3e | Nước rửa bình sữa Fuwa3e | 1 | CHUA_RO | thiếu |
| Cobote | Dầu tràm cho bé Cobote | 1 | CHUA_RO | thiếu |
| Cobote | Nước tắm gội thảo dược cho bé Cobote | 1 | CHUA_RO | thiếu |
| Cobote | Phấn rôm thảo dược Cobote | 1 | CHUA_RO | thiếu |
| Cobote | Kem chống hăm Cobote | 1 | CHUA_RO | thiếu |
| Le Plateau Coffee | Cà phê Arabica Cầu Đất Le Plateau | 2 | THUC_PHAM | thiếu |
| Le Plateau Coffee | Cà phê Robusta Honey Le Plateau | 1 | THUC_PHAM | thiếu |
| Le Plateau Coffee | Cà phê phin giấy Le Plateau (hộp 10) | 1 | THUC_PHAM | thiếu |
| Le Plateau Coffee | Cold Brew túi lọc Le Plateau | 1 | THUC_PHAM | thiếu |
| BH.Nong | Mật ong rừng nguyên chất BH.Nong | 1 | THUC_PHAM | thiếu |
| BH.Nong | Hạt điều rang mộc BH.Nong | 1 | THUC_PHAM | thiếu |
| BH.Nong | Tiêu đen Chư Sê BH.Nong | 1 | THUC_PHAM | thiếu |
| BH.Nong | Trà thảo mộc thanh nhiệt BH.Nong | 1 | THUC_PHAM | thiếu |
| Sokfarm | Gạo lứt huyết rồng Sokfarm | 1 | THUC_PHAM | thiếu |
| Sokfarm | Dầu dừa ép lạnh Sokfarm | 1 | CHUA_RO | thiếu |
| Sokfarm | Bột rau má nguyên chất Sokfarm | 1 | THUC_PHAM | thiếu |
| Sokfarm | Granola ngũ cốc hạt Sokfarm | 1 | THUC_PHAM | thiếu |
| Hector | Sáp vuốt tóc Hector Matte | 1 | MY_PHAM | thiếu |
| Hector | Sữa rửa mặt than tre Hector | 1 | MY_PHAM | thiếu |
| Hector | Dầu gội bạc hà mát lạnh Hector | 1 | MY_PHAM | thiếu |
| Hector | Lăn khử mùi thiên nhiên Hector | 1 | MY_PHAM | thiếu |
| Visante | Tinh chất Vitamin C Visante | 1 | MY_PHAM | thiếu |
| Visante | Kem mắt rau má Visante | 1 | MY_PHAM | thiếu |
| Pơ Lang | Dầu dưỡng tóc bồ kết Pơ Lang | 1 | MY_PHAM | thiếu |
| Fuwa3e | Nước lau kính enzyme Fuwa3e | 1 | HOA_CHAT_GIA_DUNG | thiếu |
| Cobote | Dầu massage cho bé Cobote | 1 | CHUA_RO | thiếu |
| Le Plateau Coffee | Cà phê sữa hoà tan Le Plateau (hộp 12) | 1 | THUC_PHAM | thiếu |
| BH.Nong | Cao cà gai leo BH.Nong | 1 | THUC_PHAM | thiếu |
| Sokfarm | Hạt chia Úc Sokfarm | 1 | THUC_PHAM | thiếu |
