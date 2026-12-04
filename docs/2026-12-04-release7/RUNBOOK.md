# Release #7: deploy có migration (W208 + W209 + W210)

Nhánh `wave/w219r7-on-r6` (= `wave/w215r7-release` + release #6 tip `496f301a9`, W219; nhánh `wave/w215r7-release` là bản gốc từ `fb969b838` KHÔNG có #6). Dùng nhánh `w219` khi release #6 đã LIVE: HEAD VPS lúc đó là SHA của #6 (hoặc SHA gộp của #6 do T2 deploy), không phải `fb969b838`. **4 migration, chỉ cộng thêm.** Bản này bổ sung cho runbook chính [docs/launch/deploy-rollback-runbook.md](../launch/deploy-rollback-runbook.md) (mục 0.4 gõ đầu cửa sổ SSH, mục 5 trình tự, mục 7 quay lại): ở đây chỉ ghi phần RIÊNG của release #7. Mọi cờ tính năng mới TẮT mặc định: deploy xong khách không thấy gì khác cho tới khi chủ bật cờ.

| Migration (theo thứ tự áp) | Việc |
|---|---|
| `20261204100000_tubu_w209_subscription_boxes` | bảng `subscription_boxes` + cột NULL `subscriptions.boxId` + chỉ mục + 2 khoá ngoại |
| `20261204120000_tubu_w166_wishlist_price_at_save` | 2 cột NULL `wishlists.priceAtSave`, `variationIdAtSave` |
| `20261204120100_tubu_w168_gift_cards` | 3 bảng phiếu quà mới (RỖNG, chưa có mã nghiệp vụ) + 2 enum + ràng buộc CHECK |
| `20261204120200_tubu_w208_review_reply_helpful` | 4 cột `reviews` (3 NULL + `helpfulCount` mặc định 0), bảng `review_helpful`, 1 chỉ mục, 2 CHECK |

Mã thời điểm: W208 đã đổi tên từ `…120000` sang `…120200` để không trùng tiền tố với W166 (`…120000`).

## Đã kiểm trước (04/12, Postgres 16 tạm, KHÔNG phải PROD)
- Dựng DB đúng schema PROD (đủ 360 migration của `fb969b838`) + dữ liệu mẫu (44 sản phẩm, 30 khách/yêu thích/đánh giá) → `prisma migrate deploy` áp 4 migration trong **< 1 giây** → `migrate diff --exit-code` = "No difference detected"; dòng cũ giữ nguyên. DB dựng từ đầu (364 migration) cũng không lệch, và giống DB nâng cấp.
- **Mã CŨ chạy được với schema MỚI**: chạy bộ race của `fb969b838` (tiền/đơn/đánh giá/yêu thích/định kỳ/gộp + xoá tài khoản, 45 spec) trên schema mới: 44 xanh, 1 đỏ y hệt trên schema cũ (lỗi DI của spec, đã sửa ở release).
- **Đảo schema**: `rollback.sql` áp lên bản sao → `migrate diff` với schema cũ = "No difference detected"; áp lại `migrate deploy` thì khớp schema mới; dữ liệu cũ còn.
- 4 migration đã vào `IMAGE_COMPATIBLE_MIGRATIONS` (`go-live` báo quay lại bằng image cũ là hợp lệ).

## Việc phải có trước ngày deploy
1. **Chủ cho phép đọc PROD (chỉ đếm)** để biết cỡ bảng và lên cửa sổ: `select count(*) from reviews; select count(*) from wishlists; select count(*) from subscriptions;` (không đọc nội dung khách).
2. **Kiểm HEAD VPS đúng SHA release #6 đã deploy** (nhánh `w219`; với nhánh gốc `w215` là `fb969b838`) (từng có phiên khác deploy ngoài quy trình): `git -C /opt/tubutree rev-parse --short HEAD` và `docker image ls` tag đang chạy. Khác thì DỪNG, hỏi.
3. **Release #6 và #7**: #7 dựng từ `fb969b838`. Nếu #6 lên PROD trước, phải rebase/merge #7 lên #6 và chạy lại gate + kiểm thứ tự migration (4 migration #7 phải sau mọi migration của #6; #6 không có migration). Xung đột đã biết: `reviews.service.ts` (W198/W200 cùng sửa `listByProduct`/`create`).
4. **Backup đầy đủ trước khi áp**: `pg_dump -Fc` (mục 1.2 / bước 6 của runbook chính) + ghi số dòng `reviews`, `wishlists`, `subscriptions` + tag image đang chạy (bước 2) để quay lại.
5. Biến môi trường: **#7 không thêm biến mới**. (Release #6 có 3 biến TUỲ CHỌN cho ảnh/video đánh giá có chữ ký: `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `REVIEW_UPLOAD_SECRET`; thiếu thì cờ `reviews.upload_signed_*` không có tác dụng: không liên quan tới migration #7.)
6. Mini App: #7 xếp trên #6 (nhánh `w219`): entry 271.885 B, tổng 2.398.708 B, **còn 7.692 B tới trần 2350 KiB** (#7 thêm +228 B entry, +4.772 B tổng so với #6). Baseline `scripts/release/mini-entry-baseline.json` đo bằng `measure-mini.mjs` (URL API `.invalid`, lệch ~4 B so với gói phát hành): trước khi dựng ZMP đo lại trên bản build có `.env.production` (`UPDATE_MINI_ENTRY_BASELINE=1`), nếu không bước `mini-entry` của `pre-submit-check.sh` có thể báo lệch vài byte.

## Trình tự ngày D (theo mục 5 của runbook chính, kèm phần riêng)
Các bước build, `go-live:check` bằng image mới, ghi image cũ, **dừng API cũ trước khi migrate** làm đúng như runbook chính. Lý do riêng của #7: chỉ mục mới trên `reviews` tạo KHÔNG `CONCURRENTLY`, giữ khoá chặn ghi `reviews` lúc dựng; bảng nhỏ chỉ vài giây, nhưng nếu API còn chạy mà có giao dịch dài thì lệnh có thể xếp hàng và chặn các lượt ghi đánh giá đứng sau.

1. Xin cửa sổ ngắn (đề xuất 15 phút ngoài giờ cao điểm; **không** trong 20:30–23:30). `prisma migrate deploy` bằng image mới chỉ áp 4 migration trên.
2. Sau migrate, kiểm schema (**phải thấy đủ**):
   ```sql
   select migration_name from _prisma_migrations where migration_name like '20261204%' order by 1;           -- 4 dòng
   select count(*) from review_helpful;            -- 0
   select count(*) from gift_cards;                -- 0
   select count(*) from subscription_boxes;        -- 0
   select count(*) filter (where "helpfulCount" <> 0 or "shopReplyText" is not null) from reviews;   -- 0
   select count(*) filter (where "priceAtSave" is not null) from wishlists;                          -- 0 ngay sau migrate
   select count(*) from subscriptions where "boxId" is not null;                                     -- 0
   ```
   Số dòng `reviews`, `wishlists`, `subscriptions` phải bằng số đã ghi ở bước backup.
3. **Chạy seed-reference (dep2) TRƯỚC khi bật API mới** (như bước 7b của runbook chính; mẫu tin `REVIEW_SHOP_REPLY` và `SUBSCRIPTION_BOX_SKIPPED` mới: thiếu mẫu thì khách chỉ thấy câu mặc định).
4. Bật API mới; kiểm: trang chủ, một trang sản phẩm, `GET /products/<slug>/reviews` (KHÔNG có `helpfulCount`, `shopReply`, `helpfulEnabled` vì cờ tắt), `GET /me/wishlist` (không có `savedPrice`), `GET /me/subscriptions/boxes` → 404 "Hộp định kỳ chưa mở."
5. Tab Vận hành: hai việc nền mới có đúng nhãn (`SubscriptionBoxesService.processDueBoxes` 03:00, `ReviewHelpfulService.reconcile` Chủ nhật 03:30); cả hai tự thoát êm khi cờ tắt.
6. Dựng ZMP/Mini mới nếu có (bản Mini cũ vẫn chạy bình thường với API #7).

## Bật cờ (sau deploy, từng cờ một, chủ quyết)
| Cờ | Bật được ngay? | Ghi chú |
|---|---|---|
| `reviews.helpful_enabled` | Có | cần web/Mini #7 đã lên; bản Mini cũ không có nút nhưng không lỗi |
| `reviews.shop_reply_enabled` | Có, sau seed-reference | chỉ ADMIN trả lời, khách nhận một tin trong app |
| `wishlist.saved_price_enabled` | Có | mốc giá đã ghi từ lúc deploy (cả khi cờ tắt); dòng cũ không có nhãn. Giờ vàng: nhãn so với giá niêm yết |
| `subscriptions.box_enabled` | **KHÔNG bật cho khách**: W209 chưa có giao diện (web + Mini) | chỉ API + cron |

Phiếu quà (W168): chỉ bảng, **không có cờ, không có mã đọc**: đừng mở cho khách (cần pháp lý + kế toán duyệt, 8 câu chủ chưa trả lời).

## Hoàn tác (từ nhẹ tới nặng)
1. **Tắt cờ** ở trang cờ tính năng: tức thì, không mất dữ liệu.
2. **Quay image cũ** (runbook chính mục 7.2): hợp lệ vì schema mới tương thích image cũ (đã kiểm). Dữ liệu mới nằm im trong DB, mã cũ không đọc, **NGOẠI LỆ hộp định kỳ**: mã cũ KHÔNG biết `subscriptions.boxId`, nên mọi món ACTIVE thuộc hộp sẽ bị đặt thành MỖI MÓN MỘT ĐƠN (nhiều phí ship, nhiều lần trừ Ví/kiểm COD, nhiều tin nhắc) mà khách không được báo. **Trước khi quay image phải đếm** `select count(*) from subscriptions where "boxId" is not null and status = 'ACTIVE';` = 0. Còn thì tạm dừng chúng trước: `update subscriptions set status = 'PAUSED', "pausedReason" = 'customer' where "boxId" is not null and status = 'ACTIVE';` (cờ `subscriptions.box_enabled` chưa bật cho khách nên bình thường chỉ có hộp thử của tài khoản test).
3. **Bỏ hẳn schema mới** (`rollback.sql` TỰ DỪNG nếu còn món ACTIVE thuộc hộp: tạm dừng trước như mục 2) (chỉ khi chủ chắc chắn muốn xoá dữ liệu của bốn tính năng): sao lưu trước (`pg_dump -Fc`, hoặc ít nhất `\copy` các bảng/cột sẽ mất: `review_helpful`, `subscription_boxes`, cột `boxId`, `wishlists.priceAtSave/variationIdAtSave`, `reviews.shopReply*`/`helpfulCount`, 3 bảng phiếu quà), **quay image cũ trước**, rồi `psql -v ON_ERROR_STOP=1 -f docs/2026-12-04-release7/rollback.sql` (một giao dịch, xoá luôn 4 dòng `_prisma_migrations` để lần deploy sau áp lại). Đã chạy thử: schema về đúng bản cũ.
4. **Khôi phục từ backup** (runbook chính 7.3) chỉ khi 1–3 không đủ.

## Lỗi/giới hạn đã biết
- Chỉ mục `reviews` không `CONCURRENTLY` (xem trên). Muốn tránh mọi khoá phải tách thành bước tay `CREATE INDEX CONCURRENTLY` rồi `migrate resolve`: KHÔNG làm nếu chưa diễn tập.
- Cờ tắt vẫn ghi: `wishlists.priceAtSave` được ghi mỗi lần khách lưu yêu thích ngay sau deploy (chủ ý, để bật cờ có dữ liệu).
- W210 (Giờ vàng): nhãn "Giảm X% từ khi bạn lưu" so với giá niêm yết, không phải giá Giờ vàng khách từng thấy (chờ PO chấp nhận hay ẩn lúc Giờ vàng).
