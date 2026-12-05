# 05. Kế hoạch wave, cờ, test, duyệt

Chỉ áp cho Phương án 2 (G1). **Không bắt đầu wave A khi chưa có đủ ba chữ ký**: chủ (có làm không, nguyên tắc đóng vòng, mệnh giá/hạn), luật sư (câu hỏi ở `04`, tối thiểu 1, 2, 3), kế toán (ghi nhận nhận trước, hoá đơn). Lý do: nếu luật sư nói phiếu rơi vào diện phải xin phép, toàn bộ thiết kế phải đổi.

## Cờ (tất cả mặc định TẮT; đăng ký đủ: công tắc admin và `EXCLUDED_CONFIG_KEYS` kèm lý do)
- `giftcard.enabled`: hiện mục và trang phiếu.
- `giftcard.purchase_enabled`: cho mua mới (tắt khi có sự cố mà vẫn cho dùng phiếu đã bán).
- `giftcard.redeem_enabled`: cho dùng phiếu ở thanh toán.
- Cấu hình số (có mặc định trong mã): mệnh giá cho phép, hạn dùng (tháng), trần người mua mỗi ngày, số lần nhập mã sai, ngưỡng nhắc hết hạn.

## Wave A: nền tảng sổ phiếu (không giao diện khách, không đụng đặt đơn)
- Áp migration (xem `02`), `GiftCardService` (phát hành thủ công bởi ADMIN, một hàm `applyDelta` duy nhất, khoá advisory theo phiếu, băm mã, sinh mã), cron đối soát `balance = SUM(delta)`, cron hết hạn, nhắc hết hạn trong app (mẫu W164).
- Admin: tạo/huỷ/điều chỉnh, danh sách, công nợ phiếu chưa dùng, CSV (chỉ ADMIN, vào ma trận quyền staff, nhãn cron).
- Test: bất biến ở `02`; spec race trên Postgres thật (dùng song song, ISSUE đôi, REFUND quá mức, hết hạn giữa chừng, cron lệch); jest + race-spec; `reference-config-selection`, ma trận quyền staff.
- Duyệt: Opus reviewer (tiền). Khách chưa thấy gì.
- Việc tay đi kèm: chủ/kế toán phát hành vài phiếu thử bằng admin, đối chiếu CSV với sổ.

## Wave B: mua và nhận phiếu (web)
- `POST /gift-cards/purchase` (trạng thái `PENDING_PAYMENT`), xác nhận tiền (admin, hoặc tự khớp nếu đối soát chuyển khoản sẵn có), phát hành, mã hiện một lần, tin trong app; `POST /gift-cards/claim` có giới hạn tốc độ và thông báo lỗi chung chung; trang `/qua-tang`, mục "Phiếu quà" trong Tài khoản.
- Giới hạn: trần ngày, số phiếu chờ, chỉ tài khoản thật, không mua bằng Điểm/Ví/mã/phiếu, không cộng điểm/hoa hồng/cashback cho đơn mua phiếu.
- Test: chống dò mã, chống nhận đôi (khoá), idempotency xác nhận tiền, giới hạn; vitest web; e2e chuyển khoản trên DB tạm (không chạm Pancake/Zalo).
- Duyệt: Opus reviewer (tiền + tin gửi khách); chữ qua `terminology.spec`; chữ điều khoản do chủ dán ở Quản trị.

## Wave C: dùng phiếu ở thanh toán + hoàn khi huỷ/trả (vùng tiền, nặng nhất)
- `giftCardIds` ở báo giá/đặt đơn, ghi `order_gift_card_uses`, trừ trong transaction, đơn 0đ khi phiếu trả hết, dòng ghi trên chi tiết đơn/phiếu soạn hàng/Pancake, đơn tách (chỉ phần Tubu giao), `OrderReversalService` hoàn về đúng phiếu, gộp tài khoản chuyển phiếu.
- Test: dùng song song hai đơn, hết hạn giữa chừng, đơn tách, hoàn từng phần/nhiều lần, hết hạn lúc hoàn (cấp lại tối thiểu 30 ngày), idempotency đặt đơn, `expectedTotal`; race trên Postgres thật; vitest web + Mini; kiểm không có đường nào ra tiền mặt/Ví.
- Duyệt: **Opus reviewer bắt buộc** (tiền, đụng `placeOrder`/hoàn tiền), một lượt, sửa theo review.
- `giftcard.redeem_enabled` bật riêng, chỉ sau Wave C và sau khi kế toán xác nhận cách xuất hoá đơn.

## Wave D: giao diện Mini + báo cáo
- Mini: danh sách phiếu, nhận bằng mã, dòng dùng phiếu ở thanh toán (phải quyết trần gói trước), **không có mua trong Mini**.
- Admin: công nợ theo hạn, nhật ký thử mã sai, điều chỉnh có duyệt.
- Test: vitest Mini + preflight + đo gói Mini.

## Wave E: thử có kiểm soát rồi mở
1. Chủ/kế toán xác nhận chữ điều khoản (đã dán ở Quản trị) và cách ghi sổ.
2. Thử với ≤ 50 phiếu, ≤ 500.000đ mỗi phiếu, người mua do chủ chọn, theo dõi 2 tuần (dùng, hoàn, công nợ khớp sổ).
3. Mở dần theo cờ; `giftcard.purchase_enabled` làm công tắc khẩn.

## Tóm tắt

| Wave | Trọng tâm | Migration | Vùng tiền | Opus |
|---|---|---|---|---|
| A | sổ + admin + cron | có (3 bảng) | có (sổ) | bắt buộc |
| B | mua + nhận (web) | không | có (nhận tiền, phát hành) | bắt buộc |
| C | dùng + hoàn | không | có (đặt đơn, hoàn) | bắt buộc |
| D | Mini + báo cáo | không | không | không |
| E | thử và mở | không | — | — |

## Việc phải làm trước, không phải mã
- Chủ: quyết 8 điểm ở cuối `README.md`.
- Luật sư: câu hỏi ở `04`.
- Kế toán: câu hỏi ở `04`.
- Chủ: đếm số khách thật sự hỏi thẻ quà trong 2–4 tuần (chat/OA) trước khi chọn G1, vì G1 tốn 4 wave và thêm rủi ro pháp lý mới.
