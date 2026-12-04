# Kế hoạch bật cờ sau release #5 (và chuẩn bị cho release #6)

Ngày 04/12/2026. Release #5 `fb969b838` đã LIVE lúc 10:22 (0 migration, không bật cờ nào). Tài liệu này chỉ là kế hoạch. **Không cờ nào được bật tự động.** Người bật là chủ (hoặc người chủ giao), ở một chỗ duy nhất: admin → tab **Cấu hình** → thẻ **Bật/tắt tính năng**. Mỗi lần bật hay tắt, màn hình hiện hộp xác nhận kèm cảnh báo; có hiệu lực ngay (cache cấu hình tối đa 60 giây).

## 0. Trước khi bật bất kỳ cờ nào
1. Mở thẻ **Bật/tắt tính năng** và ghi lại giá trị thật của mọi cờ. Tài liệu này dựa vào mặc định trong mã, chưa đọc PROD.
2. Mở tab **Vận hành**, xem các cron: không việc nào có số lần lỗi liên tiếp lớn hơn 0.
3. Nhớ rằng **Mini App trên Zalo vẫn là bản cũ**: deploy #5 chỉ cập nhật web và API. Các thẻ và khối mới của #5 hiện trên **web** ngay khi bật cờ; trên **Mini App** chỉ hiện sau khi dựng bản ZMP mới và Zalo cho phát hành. Cờ bật sớm hơn bản Mini thì khách web thấy, khách Mini chưa thấy. Điều này không gây lỗi.
4. Bật **từng cờ một**, cách nhau ít nhất vài giờ, và nhìn ảnh màn 375px trước khi bật cờ thứ hai có thẻ trong hộp thông báo (nhiều thẻ cùng lúc đẩy danh sách thông báo xuống thấp).
5. Không bật cờ nào trong 20:30–23:30 và trong ±7 phút quanh :00 và :30 nếu cờ đó có cron (nhắc mã 9:30, bản tin nhãn 10:15, báo giá 11:00 chạy sáng, nên bật buổi chiều hôm trước hoặc ngay sau khi cron sáng đã chạy xong).

## 1. Thứ tự bật đề xuất cho cờ của release #5

| # | Cờ | Rủi ro | Khi nào bật | Điều kiện trước |
|---|---|---|---|---|
| 1 | `reviews.reminder_card_enabled` (thẻ nhắc đánh giá) | Thấp: tính khi khách mở hộp thông báo, không gửi tin ra ngoài | Sớm nhất, ngày 05–06/12 | Không có |
| 2 | `catalog.qa_enabled` (Hỏi đáp trang sản phẩm) | Thấp về kỹ thuật, trung bình về vận hành: có người thật phải trả lời | Khi có người trực trả lời trong mục Cộng đồng, ngày 06–08/12 | Có người trực; biết nhãn "Chuyên gia Tubu" hiện cho nhân viên |
| 3 | `brands.follow_digest_enabled` (bản tin nhãn) | Trung bình: tối đa 1 tin/ngày/khách, lần đầu có thể nêu cả món đã giảm từ trước | Sau khi 1 và 2 chạy yên 1–2 ngày, và **không vào ngày 12/12** | Đã chạy seed-reference (deploy đã thêm 1 mẫu tin; xác nhận mẫu `BRAND_FOLLOW_DIGEST` có trong trang Mẫu tin) |
| 4 | `coupons.claim_expiry_notice_enabled` (nhắc mã sắp hết hạn) | Trung bình: gửi tin thật vào hộp thông báo, chữ hiện còn dùng "Voucher" và giọng hối thúc (xem mục 3) | Trước 12/12 nếu mã 12.12 có hạn, ngày 09–10/12 | **Sửa chữ mẫu `VOUCHER_EXPIRING` trước** (admin → Mẫu tin, không cần migration); bộ lọc tài khoản gộp/tắt tin KM đã vào #5 |
| 5 | `checkout.gift_wrap_enabled` (gói quà + thiệp) | Vận hành: miễn phí, kho phải gói và viết thiệp | Khi kho xác nhận đủ người và vật liệu, gắn với Tết | Kho đã đọc mục gói quà trong hướng dẫn admin W182; phiếu soạn có khung "Gói quà + thiệp" |
| 6 | `cart.waiting_card_enabled` (thẻ giỏ hàng đang chờ) | Cao nhất của nhóm: bật thẻ làm lịch ghi mốc giỏ, nên nhắc giỏ bỏ quên trong app (`remarketing.cart_abandon_enabled`, bật sẵn) có thể gửi nhiều tin hơn trước | **Sau 12/12**, hoặc khi PO chấp nhận mức nhắc cao hơn | PO đồng ý bằng văn bản; xem lại số tin nhắc giỏ bỏ quên sau 1 ngày |

Lý do thứ tự: bật cái nhìn thấy mà không gửi gì và không cần người vận hành trước; cái cần người trực (hỏi đáp) sau; cái gửi tin (bản tin nhãn, nhắc mã) sau nữa, và đều bị chặn bởi chữ; cái đổi hành vi của nhắc giỏ để cuối vì đụng tin đang chạy.

## 2. Từng cờ: ai bật, kiểm gì, tắt thế nào

Cách đọc: "Kiểm" là việc làm ngay sau khi bật. Cron lỗi thì admin nhận cảnh báo `OPS_CRON_FAILED`. Cách tắt luôn là đổi cờ về **tắt** ở cùng thẻ; không cần deploy.

### 2.1 `reviews.reminder_card_enabled` (W146)
- **Màn khách**: hộp thông báo, thẻ ở đầu danh sách khi có đơn đã giao đủ 3 ngày (không quá 14 ngày) còn món chưa đánh giá; nêu tối đa 3 món.
- **Kiểm**: (a) đăng nhập tài khoản thử có đơn giao từ 3–14 ngày trước, mở hộp thông báo trên web, thấy thẻ, bấm một món mở đúng form đánh giá; (b) `GET /me/review-reminder` trả `{ card: {...} }` cho tài khoản đó và `{ card: null }` cho tài khoản không có đơn; (c) viết xong đánh giá, mở lại hộp: món đó biến khỏi thẻ.
- **Không đổi**: tin mời đánh giá gửi theo giờ (`REVIEW_REQUEST`) chạy độc lập.
- **Tắt**: thẻ biến mất ngay. Không để lại dữ liệu.

### 2.2 `catalog.qa_enabled` (W161)
- **Màn khách**: trang sản phẩm có khối "Hỏi đáp" (tối đa 3 câu đã có người trả lời) và nút "Đặt câu hỏi".
- **Kiểm**: (a) `GET /products/<slug>/questions` trả `enabled: true`; (b) món chưa có câu hỏi đã trả lời thì khối không hiện, chỉ có nút hỏi; (c) đặt một câu hỏi thử bằng tài khoản thử, câu hỏi chờ duyệt, nhân viên trả lời trong Cộng đồng, câu hiện sau khi được duyệt, câu trả lời của nhân viên mang nhãn "Chuyên gia Tubu".
- **Người trực**: một người xem mục Cộng đồng mỗi ngày trong tuần đầu.
- **Giới hạn đã biết**: câu HỎI chưa được kiểm liên kết trần (chỉ câu trả lời được kiểm); nhân viên duyệt câu hỏi có link lạ.
- **Tắt**: khối và nút biến mất; câu đã đăng vẫn nằm trong Cộng đồng.

### 2.3 `brands.follow_digest_enabled` (W165)
- **Khách nhận**: mỗi ngày lúc 10:15, khách đã đăng nhập đang theo dõi nhãn nhận tối đa MỘT tin trong hộp thông báo, gom món mới (3 ngày) và món đang giảm từ 10%. Không có Zalo, email hay SMS.
- **Kiểm**: sau 10:15 ngày đầu: (a) tab Vận hành, việc "Bản tin nhãn khách theo dõi: món mới, đang giảm giá (chỉ trong app)" chạy xong, số lần lỗi liên tiếp 0; (b) tài khoản thử đang theo dõi một nhãn có món mới nhận đúng 1 tin, đọc câu có hợp lý không; (c) hỏi chủ xem số tin gửi có hợp lý (một khách không quá 1 tin/ngày).
- **Lưu ý**: lần chạy đầu có thể nêu cả món đã giảm giá từ trước (hệ thống không lưu lịch sử giá nên không nói "vừa giảm"). Chỉ bật bản này; **bản có mã kèm theo nằm ở release #6 và chưa được bật** (xem mục 4).
- **Tắt**: cron vẫn chạy nhưng không gửi gì; tin đã gửi nằm lại trong hộp khách.

### 2.4 `coupons.claim_expiry_notice_enabled` (W164)
- **Khách nhận**: mỗi ngày 9:30, khách đã đăng nhập có mã đã lưu hết hạn trong 48 giờ mà chưa dùng nhận một tin cho mỗi mã. Khách tắt nhóm tin khuyến mãi, tài khoản đã gộp thì không nhận.
- **Trước khi bật**: sửa chữ mẫu `VOUCHER_EXPIRING` ở admin → Mẫu tin (xem mục 3, gợi ý câu thay), vì đổi qua seed cần migration nên làm tay trong trang Mẫu tin.
- **Kiểm**: sau 9:30 ngày đầu: (a) việc "Nhắc mã đã lưu sắp hết hạn (chỉ trong app)" chạy xong, lỗi liên tiếp 0; (b) tài khoản thử có mã hết hạn trong 48 giờ nhận đúng 1 tin cho mỗi mã, hôm sau không nhận lại; (c) số tin gửi nhỏ hơn số mã đã lưu sắp hết hạn (kiểm bằng mắt, không có trần cứng ngoài 2.000 dòng mỗi lượt).
- **Tắt**: cron vẫn chạy, không đọc không gửi.

### 2.5 `checkout.gift_wrap_enabled` (W139)
- **Khách thấy**: ô "Gói quà + thiệp lời chúc" ở thanh toán, miễn phí, tối đa 200 ký tự lời chúc. Lựa chọn nằm dòng đầu ghi chú đơn và in trên phiếu soạn hàng.
- **Điều kiện**: kho sẵn sàng; các bản sửa sau review (a8f8c9560, 524305f6b) đã nằm trong #5.
- **Kiểm**: đặt một đơn COD thử có gói quà và lời chúc có dấu; chi tiết đơn của khách chỉ hiện một dòng "gói quà" (không lộ dòng nội bộ); phiếu soạn trong admin có khung "Gói quà + thiệp" với đúng lời chúc; giỏ toàn hàng đối tác vẫn bị từ chối gói quà. Huỷ đơn thử.
- **Tắt**: ô biến khỏi thanh toán; đơn đã đặt vẫn giữ dòng "Gói quà" để kho gói.

### 2.6 `cart.waiting_card_enabled` (W152)
- **Khách thấy**: thẻ "Giỏ hàng đang chờ bạn" ở hộp thông báo khi giỏ còn món, không đổi từ 2 giờ, chưa quá 14 ngày. Giỏ lưu theo tài khoản nên món thêm ở web hay Mini đều hiện.
- **Tác dụng phụ đã biết** (PO phải đồng ý): khi cờ bật, mỗi lần khách thêm hoặc tăng món sẽ ghi mốc giỏ, nên nhắc giỏ bỏ quên trong app có thể gửi nhiều tin hơn so với khi cờ tắt.
- **Kiểm**: (a) `GET /cart/waiting` trả `{ card }` đúng dạng, `{ card: null }` khi giỏ trống; (b) tài khoản thử để giỏ 2 giờ rồi mở hộp thông báo thấy thẻ, bấm "Xem giỏ"; (c) sau 24 giờ đếm số tin nhắc giỏ bỏ quên đã gửi, so với hôm trước.
- **Tắt**: thẻ biến mất và việc ghi mốc giỏ dừng ngay, nhắc giỏ về như cũ.

## 3. Soát chữ tiếng Việt các màn mới của #5 và #6

Cách làm: một agent đọc chữ mới (khách đọc, bỏ admin, pháp lý, tiền) của hai khoảng `225ee3b7e..fb969b838` (#5) và `fb969b838..wave/w199r6-release` (#6) theo chuẩn W126; tôi kiểm lại từng mục trước khi sửa. **Không đổi** chữ đồng ý nhận tin, điều khoản, hoá đơn, số tiền và phần trăm.

### 3.1 Đã sửa trên nhánh `copy/tubu-w211` (release #5, chữ khách đọc)
| Chỗ | Trước | Sau | Lý do |
|---|---|---|---|
| Thẻ nhắc đánh giá (web + Mini dùng chung) | "… chưa có đánh giá. Chạm một món để viết." | "… chưa có đánh giá. Chọn một món để viết đánh giá nhé." | "Chạm" chỉ đúng với điện thoại; web máy tính dùng chung câu |
| Lỗi đặt đơn khi giỏ có hàng đối tác kèm gói quà | "Gói quà chỉ áp dụng cho hàng Tubu giao. …" | "Gói quà chưa dùng được cho món của đối tác. Bạn bỏ gói quà để đặt đơn nhé." | Khách không biết món nào "Tubu giao" |

Hai spec ghim chuỗi thẻ nhắc và một spec lỗi gói quà đã đổi theo.

### 3.2 Chưa sửa, cần người có quyền
| Chỗ | Chữ hiện tại | Đề xuất | Vì sao chưa sửa |
|---|---|---|---|
| Mẫu `VOUCHER_EXPIRING` (đã LIVE từ #3, gửi khách thật khi bật cờ 2.4) | "⏰ Voucher {{code}} … Dùng ngay kẻo lỡ nhé!" | "⏰ Mã giảm giá {{code}} của bạn sắp hết hạn ({{expires}}). Bạn dùng sớm nhé." | Đổi seed sau mốc PROD phải qua migration. Cách nhanh không cần migration: chủ sửa tay ở admin → Mẫu tin **trước khi** bật cờ 2.4 |
| Mẫu `BRAND_FOLLOW_DIGEST` | "{{summary}}. Xem ngay nhé 💚" | "{{summary}}. Bạn xem thử nhé 💚" | Nhẹ, không bắt buộc; mẫu đã được seed lên PROD ở #5 nên đổi seed không đổi chữ đang có, sửa ở Mẫu tin nếu muốn |
| Nút "Xem Trang chủ" (bản tin nhãn không có nhãn) | "Xem Trang chủ" | "Xem trang chủ" | Rất nhẹ; "Trang chủ" là tên tab nên viết hoa cũng chấp nhận được; bỏ qua |
| Câu đồng ý nhận tin (W142, "Tubu Tree"/"Tubu") | giữ nguyên | giữ nguyên | Chữ đồng ý (pháp lý), chủ và pháp lý chốt |

### 3.3 Release #6 (nhánh `wave/w199r6-release`, không đụng ở đây): chữ cần sửa trên nhánh đó
| Chỗ | Chữ hiện tại | Đề xuất |
|---|---|---|
| `reviews.service.ts` lỗi ảnh đánh giá không phải do khách tải (cả dòng video ngay sau) | "Ảnh đánh giá phải do chính bạn tải lên từ ứng dụng. Hãy chọn lại ảnh từ thư viện của máy." | "Ảnh này chưa tải được. Bạn chọn lại ảnh từ thư viện trong máy nhé." (video tương tự) |
| `brand-follow-digest.service.ts` câu có mã | "{who} có …, kèm mã X giảm Y cho người theo dõi (nhập ở giỏ hàng)" | Tách hai câu: "…, kèm mã X giảm Y. Bạn nhập mã ở giỏ hàng." Cùng lúc xử lý ba mục review Opus của bản có mã (mục 4) |

### 3.4 Đã soát và đạt
Khối 12.12 (mã giảm giá, sao chép không được), lời mời nhận quà khi chưa có số điện thoại, ghi chú gói quà ở thanh toán và chi tiết đơn, thẻ giỏ hàng đang chờ, khối Hỏi đáp (nhãn "Chuyên gia Tubu", "Đặt câu hỏi"), sắp xếp và lọc đánh giá, nhãn bản tin nhãn và báo giá món đã xem, nhãn "Xem mã giảm giá", hộp thông báo trống, chữ bản tin ưu đãi (không đổi), "Đã bán" từ 10 trở lên (không thêm chữ). Chưa soát: chữ dựng lúc chạy và chữ chỉ nằm trong DB (mẫu tin sửa tay ở admin).


## 4. Cờ của release #6 (chưa lên PROD, chỉ ghi để chuẩn bị)

Release #6 là `wave/w199r6-release`, chưa deploy. Cờ mới mà #6 đưa vào: ba cờ dưới đây. Hai cờ nữa nằm ở nhánh riêng (chưa vào #6).

| Cờ | Nhánh | Điều kiện trước khi bật |
|---|---|---|
| `catalog.viewed_price_notice_enabled` (báo giá món khách đã xem, 11:00 mỗi ngày, trong app) | W193 trong #6 | Đã deploy #6 và chạy seed-reference để có mẫu `VIEWED_PRICE_NOTICE`; chỉ bật sau khi bản tin nhãn (2.3) chạy yên vài ngày, để không bật hai loại tin hằng ngày cùng lúc |
| `brands.follow_digest_enabled` bản **kèm mã** | W193 trong #6 | **Chưa bật bản có mã**: review Opus còn 3 mục (tài khoản chỉ có email có thể nhận lời hứa mã không dùng được; chữ "A, B có N món mới, kèm mã X" dễ hiểu sai nhãn nào có mã; chữ mã không ghi hạn dùng). Sửa trước |
| `reviews.upload_signed_enabled` rồi `reviews.upload_signed_required` (tải ảnh/video đánh giá có chữ ký, W198) | trong nhánh W198, đã gộp vào #6 | Cần khoá Cloudinary + `REVIEW_UPLOAD_SECRET` ở API. Bật `enabled` trước; **`required` chỉ bật khi bản Mini có chữ ký đã được Zalo duyệt và phần lớn khách đã cập nhật**, nếu không bản Mini cũ bị từ chối ảnh/video |
| `admin.review_funnel_enabled` (phễu đánh giá cho admin, W206) | `feat/tubu-w206`, chưa vào #6 | Chỉ nội bộ, không khách thấy; bật khi nhánh đã lên |
| `subscriptions.box_enabled` (hộp định kỳ, W209) | `feat/tubu-w209`, chưa vào #6 | **Đừng bật**: chưa có giao diện cho khách; cần migration `20261204100000` đã deploy; đừng tắt lại khi đã có hộp (xem báo cáo W209) |

## 5. Việc cần chủ quyết (không tự làm)
1. Duyệt thứ tự ở mục 1 và ngày bật từng cờ.
2. Chấp nhận mức nhắc giỏ bỏ quên cao hơn trước khi bật `cart.waiting_card_enabled`, hay để sau 12/12.
3. Duyệt câu thay cho mẫu `VOUCHER_EXPIRING` ở mục 3 rồi tự sửa trong trang Mẫu tin (hoặc cho phép một migration cập nhật mẫu).
4. Cho phép dựng ZMP mới để các khối và thẻ của #5 hiện cả trên Mini.
5. Chữ đồng ý nhận tin (W142) giữ nguyên "Tubu Tree": chủ và pháp lý chốt, không đổi trong wave này.
