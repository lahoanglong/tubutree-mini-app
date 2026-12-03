# Trả lời đánh giá của shop + nút "Hữu ích" (W172): thiết kế, CHƯA code

Ngày 04/12/2026. Chỉ thiết kế: 0 dòng mã, `schema.prisma` và thư mục `migrations` không đổi. Nhánh `docs/tubu-w172`, gốc origin/main 225ee3b7e.

## Kết luận ngắn
1. Hiện chưa có cả hai. `Review` không có chỗ cho câu trả lời, không có bảng lượt bấm; danh sách đánh giá chỉ sắp `newest`, `rating_desc`, `rating_asc`.
2. **Một migration duy nhất**: 4 cột trên `reviews`, 1 bảng `review_helpful`, 1 chỉ mục, 2 ràng buộc CHECK. Đã kiểm thật trên Postgres 16 (xem `01-du-lieu.md`). Chỉ cộng thêm: đọc ghi cũ không đổi.
3. Cả hai tính năng **không đụng** điểm sao: `average`, `count`, `distribution`, JSON-LD AggregateRating vẫn chỉ tính theo sao như hôm nay.
4. Chia 3 wave nhỏ (A nền + API, B giao diện web + Mini, C công cụ trả lời cho đối tác), mỗi wave có cờ tắt. Không đụng tiền, nhưng **cần Opus** cho wave A vì có tin gửi khách và quyền theo sản phẩm.

## Các tệp
| Tệp | Nội dung |
|---|---|
| `01-du-lieu.md` | Prisma diff, lý do từng cột, kết quả kiểm trên Postgres thật |
| `02-ui-phac.md` | Phác giao diện 375 px web + Mini, chữ hiển thị, trạng thái |
| `migration.sql` | SQL migration đề xuất (đã kiểm) |
| `schema.patch` | Bản vá `schema.prisma` (`git apply -p1` được, đã kiểm `--check`) |

## Quy tắc

### Trả lời của shop
- **Mỗi đánh giá tối đa một câu trả lời**, 1–1.000 ký tự, sửa và xoá được. Sửa không báo lại khách; xoá chỉ gỡ chữ.
- **Ai được trả lời**: `ADMIN`; `STAFF` có quyền quản trị đánh giá (giống `setVisibility`); chủ gian hàng (`Storefront.ownerUserId`) hoặc chủ thương hiệu (`Brand.ownerUserId`) của sản phẩm đó, chỉ trên sản phẩm của họ. Khách thường không bao giờ.
- **Chỉ đánh giá đang hiện** (`isVisible = true`) mới nhận trả lời. Đánh giá bị ẩn sau đó: câu trả lời giữ trong DB nhưng không lộ ra ngoài.
- **Đánh giá nhập từ sàn** (`source ≠ APP`): đề xuất **không** trả lời ở bản đầu. Khách đó không có tài khoản Tubu để nhận thông báo, và trả lời công khai dưới tên một người đã mua ở sàn khác dễ gây nhầm. Chủ quyết (xem cuối).
- **Tên hiển thị**: "Tubu Tree" khi ADMIN/STAFF trả lời; tên gian hàng/thương hiệu khi đối tác trả lời. Không bao giờ hiện tên nhân viên hay số điện thoại.
- **Chữ**: bỏ thẻ HTML, cắt khoảng trắng đầu cuối, từ chối chữ chỉ có dấu cách; không cho link ngoài (chống quảng cáo/lừa đảo). Hiển thị văn bản thuần (React tự thoát ký tự).
- **Thông báo cho khách đã viết đánh giá**: một tin trong app (`inAppOnly`), `dedupeKey = review-reply:<reviewId>` nên **chỉ báo lần đầu**; sửa/xoá/trả lời lại không báo thêm. Không gửi ZNS/Zalo (không ăn vào hạn mức tin quảng cáo). Đánh giá từ sàn hay khách đã xoá tài khoản: bỏ qua.
- **Truy vết**: `shopReplyById` ghi ai viết lần gần nhất; thêm dòng nhật ký quản trị chuẩn khi trả lời/xoá.

### Nút "Hữu ích"
- **Mỗi khách một lượt cho mỗi đánh giá**, bấm lại là bỏ. Chỉ khách đăng nhập tài khoản thật.
- **Không tự bấm đánh giá của chính mình** (service chặn; DB không ép được).
- Chỉ đánh giá đang hiện. Đánh giá bị xoá: lượt bấm xoá theo (CASCADE). Đánh giá bị ẩn: lượt bấm đứng yên.
- **Không thưởng gì** (không điểm, không hạng): nút này không được thành đường kiếm điểm, chỉ cần chặn bấm hàng loạt.
- **Giới hạn tốc độ**: tối đa 30 lượt bấm/khách/phút và 300/ngày.
- **Số liệu**: `helpfulCount` cộng/trừ cùng giao dịch với dòng `review_helpful` (unique `reviewId,userId` chống bấm đôi). Cron đối soát hằng tuần so `helpfulCount` với `COUNT(review_helpful)`, lệch thì báo OPS (như đối soát Ví).
- **Xếp "Hữu ích nhất"**: thêm `helpful` vào `REVIEW_SORTS`; thứ tự `helpfulCount desc, createdAt desc, id desc`; con trỏ keyset thêm `helpfulCount` và tên thứ tự (như `rating_desc`); con trỏ thứ tự khác vẫn 400. Chỉ đổi thứ tự dòng, không đổi số liệu tổng.

### Bộ nhớ đệm công khai (điểm dễ sai nhất)
`GET /products/:slug/reviews` đang `@PublicCache('USER_CONTENT')`, **dùng chung mọi khách**:
- `helpfulCount` và câu trả lời của shop **vào bản công khai** (giống nhau cho mọi khách).
- "Tôi đã bấm Hữu ích" **không được** vào bản công khai. Dùng endpoint riêng cần đăng nhập (bảng dưới), app gọi sau khi có danh sách và chỉ khi đã đăng nhập. Spec phải chặn việc trường cá nhân lọt vào bản cache chung.
- App cập nhật số ngay phía máy khách (lạc quan), không chờ cache công khai hết hạn.

## API đề xuất
| Phương thức | Đường dẫn | Ai | Việc |
|---|---|---|---|
| POST | `/reviews/:id/helpful` | khách đăng nhập | bật lượt Hữu ích, trả `{ helpful: true, count }` |
| DELETE | `/reviews/:id/helpful` | khách đăng nhập | bỏ lượt, trả `{ helpful: false, count }` |
| GET | `/products/:slug/reviews/helpful-mine?ids=` | khách đăng nhập | id đánh giá (trong `ids`, ≤ 100) khách đã bấm |
| PUT | `/reviews/:id/shop-reply` | ADMIN/STAFF/chủ gian hàng–thương hiệu | tạo hoặc sửa câu trả lời |
| DELETE | `/reviews/:id/shop-reply` | như trên | xoá câu trả lời |
| GET | `/admin/reviews`, `/merchant/reviews` | quản trị / đối tác | đánh giá cần trả lời (lọc chưa trả lời) |

Cờ `reviews.shop_reply_enabled` và `reviews.helpful_enabled`, mặc định **tắt**, đăng ký đủ (công tắc admin + `EXCLUDED_CONFIG_KEYS` kèm lý do). Tắt cờ: giao diện ẩn nút/khối, API ghi trả 404, danh sách công khai không trả hai trường.

## Chia wave (mỗi wave cờ tắt, một lượt review)
- **Wave A (API + dữ liệu):** áp migration, `ReviewHelpfulService` (bật/bỏ trong giao dịch, khoá dòng đánh giá), `ShopReplyService` (quyền theo sản phẩm, làm sạch chữ, thông báo một lần), trường mới trong `listByProduct`, thứ tự `helpful`, endpoint "mine", cron đối soát + nhãn cron, `shared-types`/`app-core`. Test: jest + race trên Postgres thật (bấm song song cùng khách, bấm vào đánh giá của mình, ẩn đánh giá giữa chừng, quyền chủ gian hàng khác), spec chặn trường cá nhân khỏi bản cache chung. **Opus bắt buộc.**
- **Wave B (giao diện khách):** nút "Hữu ích" + khối trả lời trên PDP web + Mini (xem `02`), thêm "Hữu ích nhất" vào ô Sắp xếp sẵn có (W162). Test: vitest web + Mini, đo gói Mini (trần entry), ảnh 375 px.
- **Wave C (công cụ người trả lời):** tab "Đánh giá" cho quản trị (trả lời, lọc chưa trả lời) và màn đối tác. Có thể gộp vào A nếu chỉ làm cho quản trị.

## Việc chủ quyết
1. **Có làm không, thứ tự nào:** đề xuất "Hữu ích" trước (rẻ, ít rủi ro), trả lời của shop sau.
2. **Ai trả lời được ở bản đầu:** chỉ ADMIN/STAFF, hay cả đối tác? (Đối tác = chữ công khai do người ngoài viết dưới tên shop: cần điều khoản.)
3. **Đánh giá nhập từ sàn có trả lời được không:** đề xuất không.
4. **Tên người trả lời:** "Tubu Tree" hay "Phản hồi từ shop"?
5. **Có thưởng Điểm Xanh cho lượt bấm Hữu ích không:** đề xuất không.
6. **Giới hạn bấm** 30/phút, 300/ngày có hợp lý không.

## Không làm (cố ý)
Hội thoại nhiều lượt. Báo cáo vi phạm đánh giá. Nút "Không hữu ích". Hiện danh sách người đã bấm. Gửi ZNS/email khi shop trả lời. Đổi điểm sao hay thứ tự mặc định.
