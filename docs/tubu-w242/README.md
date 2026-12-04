# Bản đồ tính năng Tubu cho release #5–#7 (W242, 04/12)

Bổ sung cho `docs/2026-09-08-feature-map.md` (cũ, tự sinh, không có phần này). Số liệu lấy từ git: `225ee3b7e` (PROD trước #5) tới `c303066f1` (`wave/w219r7-on-r6` = #7 xếp trên #6). Cờ = Admin → Cấu hình → thẻ "Bật/tắt tính năng" (`apps/web/src/lib/admin-feature-flags.ts`; luật ở `apps/api/src/modules/admin/admin-config-rules.ts`). Mọi cờ mới mặc định TẮT; thứ tự bật xem `docs/2026-12-04-ke-hoach-bat-co.md`.

## Trạng thái từng release (lúc viết)
| Release | SHA | Migration | Trạng thái |
|---|---|---|---|
| #5 | `fb969b838` | 0 (360) | ĐÃ lên PROD (W207) |
| #6 | `496f301a9` | 0 (360) | ĐÃ lên PROD (W221), không kèm W217 |
| #7 | `wave/w219r7-on-r6` | 4 (→ 364) | CHƯA deploy (T4 làm sau 14:40). Runbook + rollback: `docs/2026-12-04-release7/` |

Chưa vào release nào: W217 (ký upload cứng hơn), W225 (trả lời đánh giá hàng loạt), W230 (Hỏi đáp chỉ câu chuyên gia), W232/W238 (trang Theo dõi 12.12 + bộ đếm 5xx), W237 (test FAQPage).

## Không có màn/route mới
#5–#7 không thêm `page.tsx` hay `<Route>` Mini nào: mọi thứ cắm vào màn có sẵn (bảng dưới). Không cần dòng mới ở `route-map.json`.

## Theo tính năng
| Tính năng (wave) | Rel | Cờ | Endpoint (API) | Hiện ở | Mã chính |
|---|---|---|---|---|---|
| Thẻ nhắc đánh giá (W146) | 5 | `reviews.reminder_card_enabled` | `GET /me/review-reminder` | Thông báo: web `components/account/review-reminder-card.tsx`; Mini `components/notifications/review-reminder-card.tsx` | `reviews/review-reminder.service.ts`, app-core `review-reminder.ts` |
| Hỏi đáp trên trang món (W147–149) | 5 | `catalog.qa_enabled` | `GET /products/:slug/questions` | PDP: web `san-pham/[slug]/pdp-qa.tsx`; Mini `components/product/pdp-qa.tsx` | `feed/product-questions.*`, app-core `api/product-questions.ts` |
| Thẻ giỏ đang chờ (W152) | 5 | `cart.waiting_card_enabled` | `GET /cart/waiting` | Thanh toán web `thanh-toan/page.tsx` + Mini `pages/checkout.tsx`; Thông báo (`tai-khoan/thong-bao`, Mini `pages/notifications.tsx`) | `cart/cart-waiting.service.ts`, app-core `cart-waiting.ts` |
| Bản tin nhãn theo dõi (W165) | 5 | `brands.follow_digest_enabled` | (cron, chỉ trong app) | Thông báo | `lifecycle/brand-follow-digest.service.ts`; cron 11:00 |
| Nhắc hạn mã giảm giá (W164) | 5 | `coupons.claim_expiry_notice_enabled` | (cron) | Thông báo | cờ ở `admin-config-rules.ts`; mã gửi tin: xem W164 (chưa dẫn tệp) |
| Gói quà + thiệp (W139) | 5 | `checkout.gift_wrap_enabled` | trong đặt đơn | Thanh toán web `thanh-toan/page.tsx` (+ `lib/shop-client.ts`); dòng đơn `order.giftWrapCard/NoCard` | |
| Sắp xếp đánh giá (W162) | 5 | không cờ | `GET …/reviews?sort=` | PDP (nhãn `review.sort.*`) | `reviews.service.ts` |
| Cắt bundle Mini + chữ dự phòng ở API (W173) | 5 | — | `GET /products/:slug` gắn chữ dự phòng ở máy chủ | Mini PDP không còn `withProductCopyFallback` | `catalog.controller.ts`; trần Mini: `mini-entry-baseline.json` |
| Nhập đánh giá sàn + đối chiếu ảnh (W189, W195) | 6 | không cờ (admin) | `/admin/reviews` import | Admin → Đánh giá → `components/admin/external-review-import*.tsx` | `reviews.service.ts`; lý do "ảnh thiếu variantLabel" |
| Số đã bán ngoài sàn (W191, W201) | 6 | không cờ (admin) | `GET /admin/products/sold-sources` | Admin → Sản phẩm → `sold-external-panel.tsx` | `catalog/sold-external-guard.ts`, `sold-returns.ts`; trần `SOLD_EXTERNAL_MAX` |
| Chữ nhắc ảnh thưởng (W192) | 6 | — | — | chỉ docs nháp (`docs/2026-12-04-thuong-anh-danh-gia`), chưa đổi mẫu thật | |
| Báo giá món chỉ xem đang giảm (W193) | 6 | `catalog.viewed_price_notice_enabled` | (cron 10:15) | Thông báo | `lifecycle/viewed-price-notice.service.ts` |
| Upload ảnh/video đánh giá ký theo khách (W198) | 6 | `reviews.upload_signed_enabled`, `reviews.upload_signed_required` | `POST /reviews/upload-signature` | Form đánh giá web + Mini | `reviews/review-upload.ts`, app-core `review-upload-sign.ts` |
| Nhãn "Đã mua" đánh giá sàn (W200, W214) | 6 | không cờ | trong `GET …/reviews` (`isVerified`) | PDP, lightbox | mã đơn `externalOrderSn` chuẩn hoá như `external_orders` |
| Phễu đánh giá (W206) | 6 | `admin.review_funnel_enabled` | `GET /admin/reports/review-funnel` | Admin → `review-funnel-card.tsx` | `admin/review-funnel.ts` |
| Hữu ích + trả lời của shop (W208) | 7 | `reviews.helpful_enabled`, `reviews.shop_reply_enabled` | `POST/DELETE /reviews/:id/helpful`, `GET /products/:slug/reviews/helpful-mine`, `PUT/DELETE /reviews/:id/shop-reply` | PDP: web `san-pham/[slug]/review-feedback.tsx`, Mini `components/review-feedback.tsx`; Admin: `review-reply-box.tsx` | `reviews/review-helpful.service.ts`, `review-shop-reply.service.ts`; cron đối soát CN 03:30 |
| Hộp định kỳ nhiều món (W209) | 7 | `subscriptions.box_enabled` | `/me/subscriptions/boxes` (GET, POST, PATCH `:id`, POST `:id/items`, DELETE `:id/items/:subscriptionId`, POST `:id/status`, `:id/skip`, `:id/run-now`) | CHƯA có UI (chỉ API) | `subscriptions/subscription-boxes.*`; cron `processDueBoxes` 03:00; mẫu tin `SUBSCRIPTION_BOX_SKIPPED` |
| Giá lúc lưu yêu thích (W210) | 7 | `wishlist.saved_price_enabled` | trong danh sách yêu thích | Web `tai-khoan/yeu-thich`, Mini `pages/wishlist.tsx` | app-core `commerce/wishlist-saved-price.ts`, `wishlist/wishlist.service.ts` |
| Thẻ quà tặng (W168) | 7 | — | KHÔNG có route/mã, chỉ bảng | không UI | bảng `GiftCard`… |

## Bảng mới ở #7 (4 migration, chỉ cộng thêm)
- `20261204100000_tubu_w209_subscription_boxes`: bảng `SubscriptionBox`, cột `boxId` ở gói lẻ.
- `20261204120000_tubu_w166_wishlist_price_at_save`: cột `priceAtSave`.
- `20261204120100_tubu_w168_gift_cards`: `GiftCard`, `GiftCardTransaction`, `OrderGiftCardUse` + 2 enum.
- `20261204120200_tubu_w208_review_reply_helpful`: `ReviewHelpful`; `Review.shopReplyText/At/ById`, `helpfulCount`.
Hoàn tác: `docs/2026-12-04-release7/rollback.sql` (tự dừng nếu còn món ACTIVE thuộc hộp).

## Cron mới (nhãn ở `CRON_JOB_LABELS`, giờ VN)
`ViewedPriceNoticeService.sendNotices` 10:15 · `BrandFollowDigestService.sendDigests` 11:00 · `ReviewHelpfulService.reconcile` CN 03:30 · `SubscriptionBoxesService.processDueBoxes` 03:00.

## Quy tắc rút ra cho tab sau
- Thêm GET client mặc định → thêm fallback ở `apps/e2e/tests/support/mock-api.ts` (preflight đỏ nếu thiếu).
- Thêm `@Cron` → nhãn `CRON_JOB_LABELS`. Thêm mẫu tin → đủ 4 chỗ + số "+N mới" của `reference-seed.race-spec.ts`.
- Cờ mới → đăng ký ở `admin-config-rules.ts` + `admin-feature-flags.ts`; cờ không seed → `EXCLUDED_CONFIG_KEYS`.
- Ô nhập mới ở admin → dòng `input-limits.table.ts` (trần literal). Route admin mới → dòng `staff-permissions.matrix.spec.ts`.
- Gộp release xếp chồng: merge (không rebase), gate lại. Xung đột quen: `reviews.service.ts`, `admin-config-rules.ts`, `admin-feature-flags.ts`, `reference-seed.race-spec.ts`, `mini-entry-baseline.json` (đo lại).
- Worktree mới: `pnpm install --offline`, build `packages/shared-types`, rồi mới chạy vitest.

## Chưa kiểm
Mặc định cờ thật trên PROD chưa đọc (cần chủ cho phép). Dòng W164 và W139 chưa dẫn hết tệp mã. Cột "Rel" theo log git và báo cáo release; chưa đối chiếu từng commit.
