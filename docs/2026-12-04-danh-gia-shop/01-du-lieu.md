# 01. Dữ liệu (Prisma diff + migration), đã kiểm thật

Chưa duyệt, chưa vào `schema.prisma` hay thư mục `migrations`. Hai tệp đi kèm:
- `schema.patch`: bản vá `schema.prisma` (`git apply -p1`; đã `--check` sạch trên origin/main 225ee3b7e).
- `migration.sql`: đầu ra `prisma migrate diff --script` + 2 ràng buộc CHECK viết tay.

## Kết quả kiểm (Postgres 16 thật, container tạm, đã xoá)
- `prisma validate` bản schema mới: hợp lệ.
- Áp `migrate deploy` đủ **360** migration hiện có, rồi áp `migration.sql`: sạch.
- `prisma migrate diff --from-url <DB> --to-schema-datamodel <schema mới> --exit-code`: **"No difference detected"**.
- Thử vi phạm trên DB thật, cả 6 bị chặn đúng:

| Thử | Kết quả |
|---|---|
| có chữ trả lời mà thiếu mốc `shopReplyAt` | CHECK `reviews_shop_reply_chk` |
| có mốc mà không có chữ | CHECK `reviews_shop_reply_chk` |
| chữ trả lời chỉ có dấu cách | CHECK `reviews_shop_reply_chk` |
| chữ dài 1.001 ký tự | CHECK `reviews_shop_reply_chk` |
| `helpfulCount` = -1 | CHECK `reviews_helpful_count_chk` |
| cùng khách bấm Hữu ích hai lần một đánh giá | unique `review_helpful_reviewId_userId_key` |

Đường hợp lệ (chữ 1.000 ký tự + mốc; một lượt bấm) chạy qua. Xoá đánh giá thì lượt bấm xoá theo (CASCADE, đếm còn 0). Chưa kiểm: hành vi dưới tải song song (việc của spec race ở wave A).

## Thay đổi

| Đối tượng | Thêm | Vì sao |
|---|---|---|
| `reviews.shopReplyText` (`TEXT`, null) | câu trả lời công khai | một câu cho mỗi đánh giá, không cần bảng riêng |
| `reviews.shopReplyAt` (`TIMESTAMP`, null) | lần ghi gần nhất | cùng null/không null với chữ (CHECK) |
| `reviews.shopReplyById` (`TEXT`, null) | người viết lần gần nhất | truy vết; **không khoá ngoại** để xoá/ẩn danh tài khoản không kéo theo câu trả lời |
| `reviews.helpfulCount` (`INT`, mặc định 0) | số lượt Hữu ích | đọc nhanh cho danh sách; cộng/trừ cùng giao dịch với lượt bấm; CHECK ≥ 0 |
| bảng `review_helpful` | `id`, `reviewId` (FK CASCADE), `userId` (FK CASCADE), `createdAt` | một lượt/khách/đánh giá; unique `(reviewId, userId)`, chỉ mục `userId` |
| chỉ mục `reviews(productId, isVisible, helpfulCount DESC, createdAt DESC)` | phục vụ xếp "Hữu ích nhất" | cùng dạng các chỉ mục sẵn có của `listByProduct` |
| CHECK `reviews_shop_reply_chk`, `reviews_helpful_count_chk` | chốt cuối ở DB | service kiểm trước; DB chặn khi có đường ghi khác |

## Quyết định
1. **Cột trên `reviews`, không bảng trả lời riêng**: giới hạn một câu trả lời cho một đánh giá, danh sách công khai đọc cùng dòng, không thêm JOIN.
2. **`helpfulCount` denormalized**: sắp theo số lượt bấm cần cột có chỉ mục. Đổi lại phải giữ đúng (một service duy nhất ghi, cùng giao dịch, khoá dòng đánh giá `FOR UPDATE` trước khi cộng/trừ) và có cron đối soát.
3. **`userId` của lượt bấm có FK CASCADE** (như `feed_reactions`): lượt bấm không phải chứng từ kế toán. Xoá tài khoản thì xoá lượt; service phải trừ lại `helpfulCount` trong luồng xoá/gộp tài khoản (thêm ở wave A; nếu quên, cron đối soát bắt lệch).
4. **Không có cột "đã bấm" trên đánh giá**: trạng thái cá nhân đọc từ `review_helpful` qua endpoint riêng, không lọt vào bản cache công khai.
5. **Chỉ mục mới trên `reviews` tạo không `CONCURRENTLY`** (như migration Prisma thường): khoá ghi bảng trong lúc dựng. Bảng còn nhỏ nên chắc chỉ vài giây, nhưng tôi chưa đọc số dòng PROD (cần chủ cho phép); áp ngoài giờ cao điểm.
6. **Cột mới đều có mặc định hoặc null**: `ADD COLUMN ... DEFAULT 0` ở Postgres 16 chỉ ghi metadata, không viết lại bảng; đọc/ghi hiện tại không đổi.

## Bất biến cần test (wave A)
- `helpfulCount` = số dòng `review_helpful` của đánh giá, sau mọi dãy bật/bỏ/xoá tài khoản, kể cả chạy song song.
- Khách bấm đôi song song: một dòng, đếm +1.
- Khách bấm đánh giá của chính mình: bị chặn.
- Đánh giá bị ẩn/xoá: bấm bị từ chối; trả lời bị từ chối (ẩn) hay biến mất (xoá).
- Trả lời: chủ gian hàng khác không ghi được; chữ trống/chỉ dấu cách/>1.000 ký tự bị từ chối ở service trước khi tới DB.
- Thông báo khách: đúng một lần cho mỗi đánh giá; sửa/xoá/trả lời lại không báo thêm.
- Bản `GET /products/:slug/reviews` công khai không chứa trường "tôi đã bấm".

## Cách áp (khi được duyệt)
1. `git apply -p1 docs/2026-12-04-danh-gia-shop/schema.patch` (không chạy `prisma format` toàn cục: nó định dạng lại cả tệp).
2. Tạo thư mục migration `<mốc giờ>_tubu_review_reply_helpful` chứa `migration.sql`.
3. Chạy lại bước kiểm trên (áp sau 360 migration + `migrate diff --exit-code`) trước khi gộp, rồi `npx prisma generate`.
4. Thêm hai cờ ở `README.md` vào `EXCLUDED_CONFIG_KEYS` kèm lý do (spec `reference-config-selection` bắt buộc).
