# Thiết kế: giá lúc lưu yêu thích ("Giảm X% từ khi bạn lưu")

## Mục tiêu
Khách lưu một món vào Yêu thích; về sau thấy ngay món đó đã giảm bao nhiêu so với lúc mình lưu. Đây là móc quay lại mua của sàn (Shopee/Lazada hiện "Giá giảm từ lúc bạn lưu").

## Hiện trạng
- `wishlists` chỉ có `id, userId, productId, createdAt` (duy nhất theo cặp user + sản phẩm). Không có giá.
- Có báo giảm giá tự động (`LifecycleService.notifyWishlistPriceDrop`, gọi từ đồng bộ Pancake và Giờ vàng): chỉ khi lượt đồng bộ ghi thấy giá đổi (cũ → mới), ngưỡng `wishlist.price_drop_min_pct` (5%), nghỉ `wishlist.price_drop_cooldown_days` (7 ngày), trần 2.000 người nhận mỗi lần, chỉ sản phẩm công khai.
- Màn Yêu thích (web `tai-khoan/yeu-thich`, Mini `wishlist.tsx`) có chip "Đang giảm" dựa trên `wishlist-filter.ts` (thẻ đang vẽ giá khuyến mãi của sản phẩm hoặc suất Giờ vàng, không phải so với giá lúc lưu).
- API (`apps/api/src/modules/wishlist`): `POST /me/wishlist {productId}`, `GET /me/wishlist` (thẻ sản phẩm), `GET /me/wishlist/ids`.

## Quyết định thiết kế
### Giá nào là "giá lúc lưu"
Giá niêm yết đang bán thấp nhất của các phân loại CÒN BÁN (đủ ngưỡng giá hợp lệ > 1.000đ, cùng luật `SANE_PRICE_VARIATION_WHERE`): `min(salePrice ?? retailPrice)`. KHÔNG tính giá Giờ vàng (tạm thời, sẽ làm "giảm" giả khi hết đợt). So sánh ở hiện tại dùng cùng công thức, nên chỉ phản ánh thay đổi giá niêm yết/khuyến mãi thật.
Máy chủ tự tính lúc lưu (không nhận từ máy khách).

### Dữ liệu cũ (đã lưu trước khi có cột)
`priceAtSave = NULL` và KHÔNG điền ngược bằng giá hôm nay (nếu điền, nhãn "từ khi bạn lưu" sẽ nói sai: khách lưu từ tháng trước ở giá khác). Dòng NULL không hiện nhãn, chỉ giữ chip "Đang giảm" cũ. Chủ quyết có muốn "đóng dấu giá khi khách mở màn Yêu thích lần đầu" hay không: khuyến nghị KHÔNG.

## Dữ liệu (migration)
```sql
ALTER TABLE "wishlists" ADD COLUMN IF NOT EXISTS "priceAtSave" INTEGER;
```
- Không mặc định, không NOT NULL, không backfill; không cần chỉ mục mới. Prisma: `priceAtSave Int?` trong `model Wishlist`.
- Tránh `db push`; viết file migration tay và thêm vào spec danh sách migration nếu có.
- Rollback: cột null vô hại, mã mới bỏ qua khi cờ tắt; rollback mã không cần đảo migration.

## API
- `POST /me/wishlist`: lúc tạo dòng mới tính `priceAtSave` (đọc phân loại công khai, bỏ giá lỗi). Đã có dòng thì giữ nguyên (nhấn lại không đổi mốc giá). Xoá rồi lưu lại tạo mốc mới (hợp lý: khách chọn lại).
- `GET /me/wishlist`: mỗi thẻ thêm `savedPrice?: number` và `currentPrice` (đã có trong thẻ) khi cờ `wishlist.saved_price_enabled` bật; tính `dropPct` ở app-core, không ở API.
- Thông báo giảm giá hiện có: thêm cụm "(so với lúc bạn lưu: …)" CHỈ khi `priceAtSave` có và giá mới thấp hơn nó; không đổi ngưỡng, nghỉ hay trần.

## Giao diện (web + Mini, dùng chung app-core)
- Hàm thuần `wishlistSavedPriceLabel({ savedPrice, currentPrice })` ở `packages/app-core`: trả `"Giảm 12% từ khi bạn lưu"` khi giảm ≥ 3% (làm tròn xuống), `null` khi tăng, không đổi, thiếu dữ liệu hay giá hiện tại không hợp lệ. Không bao giờ hiện nhãn "tăng giá".
- Thẻ Yêu thích hiện nhãn dưới giá; chip lọc "Đang giảm" giữ nguyên, thêm tiêu chí "giảm từ lúc lưu".
- Chữ mới ở file chữ riêng của tính năng (không vào `shop-copy-boot`), kèm trần độ dài; chạy `terminology.spec` / `shop-copy.spec` nếu đụng bảng chữ chung.

## Quy tắc sai chỗ cần chặn (kiểm bằng test)
- Giá lỗi (0đ, ≤ 1.000đ) không bao giờ thành `priceAtSave`, và `currentPrice` lỗi không hiện nhãn.
- Sản phẩm chưa công khai, hết hàng toàn bộ: không hiện nhãn giảm (khách không mua được).
- Giờ vàng không làm nhãn nhảy.
- Đổi tài khoản/đăng xuất: nhãn chỉ của chủ dòng.

## Cần chủ quyết
1. Ngưỡng hiện nhãn (đề xuất ≥ 3%) và có hiện "đã giảm X đ" song song không.
2. Giữ NULL cho dòng cũ (khuyến nghị) hay đóng dấu giá lần mở đầu.
3. Có thêm cụm "so với lúc bạn lưu" vào thông báo giảm giá hiện có không (liên quan chữ thông báo gửi khách: chủ duyệt chữ).

## Kế hoạch wave (1 wave nhỏ)
1. Migration một cột + Prisma + cờ (3 chỗ đăng ký).
2. `WishlistService`: tính và ghi `priceAtSave` (có test giá lỗi, cặp trùng, xoá-lưu lại); `GET` trả `savedPrice` sau cờ.
3. App-core helper + test; web và Mini hiển thị; spec Mini/web; đo gói Mini.
4. Thông báo: thêm cụm nhãn khi cờ bật (test mẫu chữ).
5. Opus reviewer (chữ gửi khách, so giá); gate: jest wishlist + lifecycle, vitest hai app, preflight.

## Tiêu chí nghiệm thu
- Lưu một món 200.000đ rồi giá niêm yết xuống 170.000đ: thẻ hiện "Giảm 15% từ khi bạn lưu" ở web và Mini; món lưu trước migration không hiện nhãn; cờ tắt thì không đổi gì so với hôm nay.
