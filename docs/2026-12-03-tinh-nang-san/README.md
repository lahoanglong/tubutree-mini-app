# Tính năng kiểu sàn (Shopee, Lazada, TikTok Shop): đã có, thiếu, nên làm gì (tubu-w105, 03/12/2026)

Mục tiêu của chủ: những gì khách quen trên sàn thì Mini App và web cũng có, để khách quay lại mua lâu dài. Bảng dưới đọc từ mã trên `origin/main` `60593174b` (chưa chạy app, chưa đọc PROD).

## 1. Bảng đối chiếu (25 tính năng)

| # | Tính năng sàn | Trạng thái | Bằng chứng chính |
|---|---|---|---|
| 1 | Ví voucher, "Lưu mã" | Có (web + Mini) | `components/offers/offers-collect.tsx` hai app; `POST /coupons/claim` |
| 2 | Voucher khách mới / đơn đầu | Có | `vouchers.service.ts grantWelcomeNow`; thẻ `new-customer-gift` hai app |
| 3 | Điểm danh hằng ngày | Có (thưởng là nước tưới Vườn Xanh, không phải điểm) | `game/checkin-streak.ts`; `checkin-streak.tsx` hai app |
| 4 | Dùng điểm/xu trừ tiền | Có | `checkout.service.ts` (`pointsToUse`); `usePoints` hai app |
| 5 | Flash sale theo khung giờ, đếm ngược | Có | `gio-vang/flash-slots-view.tsx`, `pages/flash-sale.tsx` |
| 6 | Combo / mua kèm | Có | `pdp-fbt.tsx`, `cart-combo-block.tsx` hai app |
| 7 | Mua lại một chạm | Có | `order-actions.tsx`, `order-detail.tsx` (`useReorder`) |
| 8 | Đặt định kỳ | Có | `subscriptions.service.ts`; `SubscribeSheet` hai app |
| 9 | Thanh tiến độ freeship ở giỏ và trang sản phẩm | Có ở giỏ (thanh); trang sản phẩm có câu chữ "Món này + X là miễn phí giao" | `cart-page.tsx`, `cart.tsx`, `pdp-ship-decision.tsx` |
| 10 | Hạng thành viên và quyền lợi | Có | `diem-xanh/page.tsx`, `loyalty.tsx` |
| 11 | Voucher sinh nhật | Có | `vouchers.service.ts birthdayVouchers` |
| 12 | Báo giảm giá / có hàng lại | Một phần: giảm giá món yêu thích tự báo; có hàng lại đăng ký từng món, sau cờ `catalog.restock_alert_enabled`; món chỉ xem thì không báo | `lifecycle.service.ts notifyWishlistPriceDrop` |
| 13 | Đánh giá có ảnh nhận điểm | Có, sau cờ `reviews.green_corner_enabled` | `review-green-corner.ts` |
| 14 | Giới thiệu bạn | Có (thưởng đơn đầu sau cờ `growth.referral_viral_enabled`, mặc định tắt) | `referral-reward.ts`, `InviteShareCard` |
| 15 | Đã xem gần đây | Có ở hub duyệt và (từ wave này) ở giỏ trống; không có ở Trang chủ | `recently-viewed-rail.tsx` |
| 16 | "Đã bán", sao trên thẻ | Có | `card-meta.ts` |
| 17 | Hỏi đáp trên sản phẩm (Q&A) | THIẾU | không có model; chỉ FAQ tĩnh |
| 18 | Chia sẻ, chia sẻ kiếm tiền | Có | `share-button.tsx`, CTV |
| 19 | Theo dõi shop nhận voucher | Một phần: theo dõi nhãn có, không có voucher hay thông báo cho người theo dõi | `brand.controller.ts` |
| 20 | Thông báo trạng thái đơn | Có qua Zalo ZNS + thông báo trong app; KHÔNG có web push | `notification-delivery.ts` |
| 21 | Vòng quay, mini game | Có | `game.controller.ts spin` |
| 22 | Nhắc mua lại hàng tiêu dùng | Có (cờ riêng cho nhắc Refill 21 ngày) | `lifecycle.service.ts`, `refill-reminder.service.ts` |
| 23 | Trung tâm "Săn voucher" | Có | `uu-dai/page.tsx`, `offers.tsx` |
| 24 | Bảo vệ giá / hoàn chênh | THIẾU | chỉ có chặn đặt khi tổng tăng (`total-changed.ts`) |
| 25 | Theo dõi giá yêu thích ("giảm X% từ khi lưu") | Một phần: có báo giảm giá và chip "Đang giảm", không có giá lúc lưu | `schema.prisma Wishlist` không có cột giá |
| + | Lưu món vừa bỏ khỏi giỏ để mua sau (TikTok/Shopee) | THIẾU → ĐÃ LÀM ở wave này | xem mục 2 |

Kết luận: nền tảng đã gần đủ so với sàn; khoảng trống lớn là Q&A, bảo vệ giá, web push, giá lúc lưu yêu thích (đều cần dữ liệu mới hoặc khoá ngoài), và nhiều tính năng ĐÃ CÓ nhưng đang TẮT.

## 2. Đã làm trong wave này (0 migration, web + Mini, dùng chung app-core)

**"Lưu yêu thích" ở thanh Hoàn tác của Giỏ.** Khách bỏ một món khỏi giỏ: thanh "Đã bỏ khỏi giỏ" giờ có thêm nút "Lưu yêu thích" cạnh "Hoàn tác". Bấm thì món vào danh sách yêu thích của tài khoản (API yêu thích sẵn có; đã có sẵn trong danh sách vẫn là đã lưu), thanh Hoàn tác đóng, báo "Đã lưu vào yêu thích". Chỉ hiện khi đã đăng nhập và dòng giỏ có mã sản phẩm. Không đổi giỏ, tiền, điểm hay mã giảm giá. Vì sao chọn: bỏ món khỏi giỏ là lúc khách dễ bỏ luôn món đó; yêu thích còn kéo theo thông báo giảm giá và chip "Đang giảm" có sẵn, nên một chạm giữ khách lại. Không thêm hàng hay nút mới vào dòng giỏ (luật chống nhồi ở 375px), chỉ thêm nút vào thanh nổi tạm thời.
Mã: `packages/app-core/src/commerce/cart-save.ts` (+ spec), `apps/web/src/app/gio-hang/cart-page.tsx` (+ `cart-save-wishlist.spec.tsx`), `apps/miniapp/src/pages/cart.tsx` (+ ca trong `cart.spec.tsx`).

**"Đã xem gần đây" ở giỏ trống.** Giỏ trống (web + Mini) hiện dải "Đã xem gần đây" (thành phần sẵn có `RecentlyViewedRail`) phía trên kệ "Có thể bạn thích", chỉ khi máy có lịch sử xem; chưa xem gì thì không có khối nào, không giữ chỗ. Mã: `apps/web/src/app/gio-hang/empty-cart.tsx`, `apps/miniapp/src/pages/cart.tsx` (+ test hai app).

Đã cân nhắc và KHÔNG làm (lý do):
- Thanh tiến độ freeship ở trang sản phẩm: đã có câu chữ, thêm thanh là lặp.
- "Thêm tất cả yêu thích vào giỏ": món yêu thích là sản phẩm, không rõ phân loại (cỡ), thêm hàng loạt dễ sai món. Cần chọn phân loại từng món.
- Mục "Đã xem gần đây" ở Trang chủ Mini: Trang chủ nằm trong gói đầu có ngân sách chặt; nếu làm phải tải lười. Để wave sau, kèm đo gói.

## 3. Việc CÓ SẴN nhưng đang TẮT: chủ quyết bật (không thêm mã)

| Cờ (thẻ Bật/tắt tính năng) | Làm gì | Gợi ý |
|---|---|---|
| `catalog.restock_alert_enabled` | Nút "Báo khi có hàng lại" từng phân loại, Zalo/trong app | Bật: rẻ, giữ khách món hết hàng |
| `reviews.green_corner_enabled` | Đánh giá có ảnh/video nhận Điểm Xanh | Bật sau khi duyệt mức thưởng (+10.000 điểm ảnh, +15.000 video: tiền) |
| `growth.referral_viral_enabled` | Thưởng đơn đầu của chương trình giới thiệu | Chủ duyệt ngân sách trước |
| `retention.refill_21d_reminder_enabled` + gửi ZNS | Nhắc hết hàng tiêu dùng sau 21 ngày | Bật nhắc trong app trước; ZNS sau khi OA duyệt |
| `catalog.search_fuzzy_enabled`, `catalog.search_popular_enabled` | Tìm chịu gõ sai, gợi ý tìm phổ biến (W101) | Bật cả hai |
Trạng thái thật trên PROD chưa đọc (cần chủ cho phép).

## 4. Thiết kế cho phần CẦN migration hoặc khoá ngoài (DỪNG, chờ chủ duyệt)

1. **Giá lúc lưu yêu thích** ("giảm 12% từ khi bạn lưu"). Thêm `Wishlist.priceAtSave Int?` (null cho dòng cũ, điền khi thêm mới, không điền ngược). Web + Mini hiện nhãn khi giá hiện tại < `priceAtSave`. Migration nhẹ (một cột null), 0 backfill. Nhóm chip "Đang giảm" giữ nguyên.
2. **Hỏi đáp sản phẩm (Q&A).** Bảng `product_questions` (productId, userId, text, answer, answeredBy, answeredAt, status) + duyệt ở admin + chat CSKH trả lời + hiện 3 câu đã trả lời ở trang sản phẩm (kèm FAQ JSON-LD). Cần quy tắc kiểm duyệt, giới hạn tần suất. Wave riêng.
3. **Bảo vệ giá** ("hạ giá trong 7 ngày sau mua, hoàn chênh vào Ví"). Là chính sách tiền: cần chủ định mức, thời hạn, phạm vi (loại Giờ vàng, mã giảm giá), sổ Ví `PRICE_PROTECT`, chống lạm dụng (đặt rồi huỷ). Cần Opus reviewer + chủ duyệt. Không làm khi chưa có quy tắc.
4. **Web push** (thông báo đơn, giảm giá khi không mở Zalo). Service worker + VAPID (khoá do chủ tạo) + bảng đăng ký. Mini App không dùng (Zalo có ZNS). Chủ cấp khoá thì làm.
5. **Theo dõi nhãn nhận voucher / tin sản phẩm mới.** Cần bảng gửi hàng loạt có giới hạn tần suất và đồng ý nhận tin; liên quan quy định tin nhắn. Làm sau W95 (OA).
6. **Báo giá/có hàng cho món chỉ xem** cần ghi lượt xem phía máy chủ (bảng mới + chính sách dữ liệu cá nhân).
