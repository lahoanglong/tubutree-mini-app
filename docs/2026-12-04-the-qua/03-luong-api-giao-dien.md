# 03. Luồng, API, giao diện, chống lạm dụng (Phương án 2)

Tất cả ở dạng thiết kế. Mỗi phần nói rõ chỗ nào của hệ thống hiện tại bị đụng.

## Nguyên tắc
1. **Đóng vòng**: phiếu chỉ trả tiền hàng Tubu Tree giao. Không vào Ví, không rút, không đổi tiền, không chuyển giữa tài khoản sau khi đã nhận.
2. **Chỉ có một cổng ghi vào sổ**: `GiftCardService.applyDelta` (một chỗ duy nhất, trong transaction, dưới khoá advisory theo phiếu). Cron đối soát chỉ đọc. Không code nào ghi `gift_cards.balance` trực tiếp.
3. **Tách ba cờ**, để tắt từng phần khi có sự cố mà không mất phiếu đã bán: `giftcard.purchase_enabled` (mua), `giftcard.redeem_enabled` (dùng), `giftcard.enabled` (hiện cả mục). Dùng phiếu luôn tắt/bật độc lập với mua. Tất cả mặc định TẮT.

## Luồng 1: mua phiếu (chỉ web, người mua đã đăng nhập thật)
1. Khách chọn mệnh giá (100.000 / 200.000 / 500.000đ, cấu hình), nhập tên người nhận và lời nhắn (không bắt buộc, làm sạch như ghi chú đơn, tối đa 200 ký tự). **Không thu số điện thoại hay email người nhận.**
2. `POST /gift-cards/purchase` tạo phiếu `PENDING_PAYMENT` + `purchaseRef` (mã tham chiếu chuyển khoản), trả hướng dẫn chuyển khoản (VietQR cùng cách đơn chuyển khoản hiện tại). Chỉ chuyển khoản ở bản đầu: có đối soát và không có hoàn tiền kiểu thẻ ngân hàng (chargeback) nên ít rủi ro hơn.
3. Tiền về → admin xác nhận (hoặc tự khớp, nếu đã có đối soát tự động) → một transaction: `status = ACTIVE`, `issuedAt`, `expiresAt = +12 tháng`, `balance = initialAmount`, dòng sổ `ISSUE` (`refId = purchaseRef`, unique chống phát hành đôi), sinh mã ngẫu nhiên 16 ký tự (không có ký tự dễ nhầm), lưu băm.
4. Mã hiện **một lần** ở màn người mua + tin trong app. Người mua chia sẻ link `/qua-tang?c=<mã>` hoặc đọc mã cho người nhận. Mất mã: liên hệ CSKH, admin huỷ phiếu chưa dùng và cấp lại (`VOID` rồi phát hành mới, ghi sổ).
5. Giới hạn: mệnh giá tối đa 5.000.000đ (CHECK), người mua tối đa 5.000.000đ mỗi ngày và 20 phiếu đang chờ thanh toán (cấu hình). **Không dùng Điểm Xanh, Ví, mã giảm giá hay phiếu khác để mua phiếu**, và mua phiếu **không** được cộng điểm, hoa hồng CTV, cashback hay mã thưởng (tránh biến ưu đãi thành tiền mặt tương đương).
6. Không mua bằng tài khoản khách (`guest_`), không mua bằng COD.

## Luồng 2: nhận phiếu
- Người nhận đăng nhập, mở link hoặc gõ mã ở mục "Phiếu quà" → `POST /gift-cards/claim { code }`: kiểm băm, phiếu `ACTIVE` chưa hết hạn, chưa có `recipientId` (người đầu tiên thắng, dưới khoá advisory như `CouponClaimService`), gắn `recipientId`.
- Người mua cũng có thể tự nhận phiếu của mình (mua cho chính mình).
- Sau khi nhận **không chuyển được** sang tài khoản khác. Gộp tài khoản (`MERGE`) chuyển phiếu theo tài khoản được gộp (cần ghi trong luồng gộp, việc của wave C).
- Chống dò mã: giới hạn số lần sai theo tài khoản và IP (ví dụ 5 lần/giờ, khoá 1 giờ), mã dài + ngẫu nhiên, chỉ báo "mã không dùng được" chung chung cho mọi lý do (không nói đúng/sai/đã nhận), ghi nhật ký lần sai.

## Luồng 3: dùng phiếu ở thanh toán
- Ở `POST /checkout/quote` và `placeOrder` thêm `giftCardIds?: string[]` (hoặc tự chọn các phiếu của khách theo thứ tự hết hạn gần nhất trước). **Phiếu là nguồn trả tiền áp sau giảm giá/điểm, trước phương thức thanh toán**; phần còn lại theo COD/chuyển khoản như hiện nay.
- **Chỉ áp cho phần hàng Tubu giao.** Đơn có hàng gian hàng đối tác: phiếu chỉ trừ phần đơn con Tubu, đơn con đối tác giữ luật hiện tại (COD/Ví). Nếu giỏ toàn hàng đối tác thì không dùng được phiếu (400 rõ ràng), cùng cách W139 từ chối gói quà.
- Phiếu **được trả cả phí giao** (là một phần giá trị đơn). Không dùng cho đơn đại lý (`OrderType.DEALER`) ở bản đầu.
- `placeOrder`, trong cùng transaction tạo đơn: khoá advisory theo từng `cardId` (theo thứ tự id để không deadlock), kiểm `ACTIVE`, chưa hết hạn, `balance` đủ; ghi `order_gift_card_uses(orderId, cardId, amount)` và dòng sổ `REDEEM` (`refId = orderId`, unique chặn trừ đôi khi gửi lại); giảm `balance`; `EXHAUSTED` khi về 0. Hết hạn/không đủ giữa lúc đặt đơn → 409 với câu rõ, giỏ không đổi.
- `expectedTotal` và idempotency key: số tiền phiếu vào báo giá nên đổi số phiếu = đổi tổng = khoá idempotency đổi (cùng cách W139 xoay khoá khi đổi tuỳ chọn).
- **Đơn trả hết bằng phiếu** (tổng phải thu = 0): dùng đường "đơn 0đ" hiện có (`quotedZeroTotal`, ép COD không thu tiền, CONFIRMED) kèm dòng ghi rõ "đã thanh toán bằng phiếu quà" trong chi tiết đơn và phiếu soạn hàng/Pancake (không để kho thu COD nhầm).
- Điểm Xanh/cashback/hoa hồng CTV tính trên **số tiền khách trả thật + phần phiếu** (phiếu là tiền thật đã trả trước): đề xuất tính như tiền thật; chủ quyết (xem `05`).
- Hoá đơn VAT: phát sinh theo đơn hàng khi giao (xem `04`), không theo lúc mua phiếu.

## Luồng 4: huỷ/trả đơn có dùng phiếu
- `OrderReversalService` thêm bước: với mỗi `order_gift_card_uses` của đơn, hoàn **về đúng phiếu** (`REFUND`, `refId = orderId[:returnId]`, `refundedAmount` tăng, `balance` tăng không vượt `initialAmount`, kiểm bất biến).
- Phần khách trả bằng tiền (COD/chuyển khoản) hoàn theo luồng hiện tại. **Phần phiếu không bao giờ ra tiền mặt hay Ví.**
- Phiếu đã hết hạn lúc hoàn: **tạo lại hạn tối thiểu 30 ngày kể từ ngày hoàn** (đề xuất, luật sư/chủ xác nhận), ghi sổ rõ lý do.
- Phiếu đã `VOID` (admin thu hồi vì gian lận): không hoàn, đưa vào hàng chờ xử lý tay.

## Luồng 5: hết hạn
- Cron hằng ngày (giờ VN, khoá lượt chạy, chống chạy chồng như các cron hiện có): phiếu `ACTIVE` quá `expiresAt` → `EXPIRED`, dòng sổ `EXPIRE` (-số dư còn lại, để đối soát và kế toán ghi nhận), không còn dùng được.
- Nhắc trong app trước 30 ngày và 7 ngày (tin trong app, dùng `dedupeKey` theo phiếu và mốc, `inAppOnly`, cùng mẫu W164). Không gửi ra ngoài app.
- Điều kiện hạn dùng được hiển thị rõ ở màn mua, màn phiếu và tin xác nhận (luật bảo vệ người tiêu dùng, xem `04`).

## Luồng 6: người mua đổi ý
- Chưa nhận tiền (`PENDING_PAYMENT`): huỷ tự do, không phát sinh gì.
- Đã `ACTIVE`, **chưa dùng đồng nào** (`balance = initialAmount`, không có `REDEEM`), trong 7 ngày kể từ lúc phát hành: huỷ + hoàn đủ về đúng tài khoản/ngân hàng người mua đã chuyển (`VOID`, qua luồng hoàn ngân hàng hiện có `OrderCustomerRefund` hoặc quy trình thủ công của kế toán). Quá 7 ngày hoặc đã dùng một phần: không hoàn tiền, trừ trường hợp luật bắt buộc (luật sư xác nhận mốc 7 ngày).

## API (tên đề xuất)

| Đường | Ai | Việc |
|---|---|---|
| `POST /gift-cards/purchase` | khách đăng nhập | tạo phiếu `PENDING_PAYMENT` + hướng dẫn chuyển khoản |
| `GET /me/gift-cards` | chủ phiếu (người nhận hoặc người mua chưa chuyển) | danh sách, số dư, hạn, trạng thái (không trả mã) |
| `POST /gift-cards/claim` | khách đăng nhập | nhận phiếu bằng mã (giới hạn tốc độ) |
| `GET /gift-cards/purchases/:id` | người mua | trạng thái thanh toán |
| `POST /checkout/quote` / `placeOrder` | khách | thêm `giftCardIds?`, trả `giftCardApplied` |
| `POST /admin/gift-cards/:id/confirm-payment` | ADMIN | xác nhận tiền → phát hành |
| `POST /admin/gift-cards/:id/void` | ADMIN | huỷ phiếu chưa dùng/thu hồi, có lý do |
| `POST /admin/gift-cards/:id/adjust` | ADMIN | điều chỉnh tay, bắt buộc lý do, ghi `AdminAuditLog` |
| `GET /admin/gift-cards` | ADMIN | tìm theo 4 số cuối, mã tham chiếu, người mua/nhận; xuất CSV cho kế toán |
| `GET /admin/gift-cards/liability` | ADMIN | tổng số dư chưa dùng (nợ phải trả), theo hạn dùng |

Quyền: mọi đường admin chỉ ADMIN (không STAFF), vào bảng quyền staff (spec ma trận route bắt buộc).

## Giao diện (web + Mini, chia sẻ app-core)
- **Web**: trang `/qua-tang` (mua + nhận bằng mã, một trang gọn), mục "Phiếu quà" trong Tài khoản (danh sách, số dư, hạn), một dòng "Dùng phiếu quà (-X)" **bên trong khối thanh toán hiện có** (không thêm thanh/nút nổi, theo luật chống nhồi nhét UI).
- **Mini**: bản đầu chỉ **giữ và dùng** phiếu (danh sách + dòng ở thanh toán + nhận bằng mã); **mua chỉ ở web** để không động tới hồ sơ duyệt Zalo. Mọi giao diện Mini mới phải kèm quyết định về trần gói (đang vượt 7.208 B).
- **Admin**: tab "Phiếu quà" (danh sách, xác nhận, huỷ, điều chỉnh, công nợ, CSV).
- Chữ cho khách (mua, nhận, hạn, hoàn) viết ở file chữ riêng, không có "đổi sang tiền", không có từ "ví điện tử/nạp/rút"; qua `terminology.spec`.

## Chống lạm dụng và gian lận (tóm)

| Mối đe doạ | Biện pháp |
|---|---|
| Đoán mã | 16 ký tự ngẫu nhiên, giới hạn sai theo tài khoản + IP, thông báo chung chung, nhật ký |
| Dùng đôi (hai đơn cùng lúc) | khoá advisory theo phiếu + unique sổ `(cardId,type,refId)` + CHECK số dư |
| Phát hành đôi (xác nhận tiền hai lần) | `purchaseRef` unique + `ISSUE` unique |
| Rửa giá trị khuyến mãi thành tiền | không mua phiếu bằng Điểm/Ví/mã; mua phiếu không cộng điểm/hoa hồng/cashback; không mua phiếu bằng phiếu |
| Mua phiếu bằng tiền không rõ nguồn | chỉ tài khoản thật, chỉ chuyển khoản có đối soát, trần ngày, trần phiếu |
| Hoàn đơn để lấy tiền mặt từ phiếu | phần phiếu hoàn về phiếu; không có đường ra tiền |
| Hoàn lại hạn bất tận | hoàn về phiếu hết hạn chỉ cấp tối thiểu 30 ngày một lần mỗi đơn |
| Gộp tài khoản làm mất/dư phiếu | `recipientId` theo tài khoản được gộp, ghi sổ |
| Nhân viên điều chỉnh bậy | chỉ ADMIN, bắt buộc lý do, `AdminAuditLog`, báo cáo điều chỉnh |
| Cron đối soát thấy lệch | báo OPS, khoá dùng phiếu bị lệch cho tới khi xử lý |
