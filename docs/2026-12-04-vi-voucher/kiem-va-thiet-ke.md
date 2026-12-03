# W153: Ví voucher, kiểm cái đã có và thiết kế phần còn thiếu (04/12/2026)

Gốc: origin/main 7d2b67af3. Kết luận: gần như đủ rồi. Không cần bảng mới, không có code trong wave này. Còn hai chỗ cần PO quyết trước khi làm.

## 1. Đã có (đối chiếu theo code)

| Yêu cầu | Hiện trạng | Chỗ trong code |
|---|---|---|
| Khách "lưu mã" | Có. Bảng `CouponClaim` (unique couponId + userId), `POST /coupons/claim` | `prisma/schema.prisma` model CouponClaim; `coupons.controller.ts`, `coupon-claim.service.ts` |
| Kho mã để lưu | Có. `GET /coupons/collectable` (mã admin bật `listed`) và `collectable/mine` (phần riêng của khách: đã nhận chưa, còn dùng được không) | `coupon-collect.service.ts` |
| Trang ưu đãi có nút Lưu mã | Có, cả web và Mini, tab "Nhận mã / Mã của tôi / Đã dùng–hết hạn" | `components/offers/offers-collect.tsx` (web và Mini), `use-claim-coupon.ts` |
| Xem mã đã lưu kèm hạn | Có. Thẻ voucher có chữ hạn ("Dùng đến 30/11", "Còn 2 ngày", "Hết hạn hôm nay") | `packages/app-core/src/commerce/voucher.ts` |
| Checkout chọn mã tốt nhất áp được | Có. `pickBestCoupon`: mức tiết kiệm lớn nhất (giảm tiền hàng + phí giao được miễn), hoà thì mã mất ít mệnh giá nhất, rồi mã hết hạn sớm | `packages/app-core/src/coupon-use.ts` |
| Giỏ gợi ý mã đủ điều kiện, nhắc mã sắp mở khoá | Có, cả web lẫn Mini | `use-cart-voucher-hint.ts`, `commerce/cart-voucher-hint.ts` |

## 2. Hai chỗ lệch với yêu cầu của wave

### 2.1. Thanh toán đang TỰ ÁP mã, yêu cầu ghi "gợi ý, không tự áp"

Từ commit 88a77a2ea, `CouponBox` ở thanh toán tự áp mã `pickBestCoupon` khi giỏ chưa có mã (`autoApply` bật ở `thanh-toan/page.tsx:1225` khi đã có địa chỉ). Có nhãn "Tubu đã tự áp mã tốt nhất" và nút "Gỡ"; nhớ theo phiên: khách đã gỡ thì không áp lại (`autoCouponMemory`); không tự áp khi thanh toán một phần. Mini App có `use-coupon-hint.ts` cùng logic.

Đây là hành vi đã chạy trên PROD và có spec. Wave này không gỡ nó. Đổi sang "chỉ gợi ý" là quyết định của PO: sẽ giảm tỷ lệ khách được giảm giá tự động, và đụng cả tiền của đơn.

Phương án nếu PO muốn "không tự áp":
- A. Giữ nguyên (khuyên chọn): khách thấy ngay mã đã áp, gỡ được một chạm, mã vẫn do khách đang có. Ít khách bỏ quên mã.
- B. Tắt `autoApply` ở web (`thanh-toan/page.tsx:1225`) và `use-coupon-hint.ts` ở Mini; thanh toán hiện một dòng "Mã nên dùng: XANH1212, tiết kiệm 30.000đ · Áp dụng". Việc nhỏ (một cờ + một dòng gợi ý dùng lại hàng gợi ý của giỏ), nhưng phải có Opus reviewer vì đổi kết quả tính tiền, và test parity web ↔ Mini.
- C. Cờ cấu hình (`checkout.coupon_auto_apply`), mặc định như hiện nay, PO tắt được không cần deploy. Cần thêm một dòng cấu hình, không cần bảng mới.

Đề xuất: C nếu PO muốn có công tắc, còn không thì A.

### 2.2. Trang chiến dịch (khối 12.12) chỉ cho "Sao chép mã", chưa có "Lưu mã"

`components/campaign/campaign-body.tsx` vẽ mã của chiến dịch bằng `VoucherTicket` với nút "Sao chép mã" (`campaign.copyCode`). Mini App (`pages/campaign.tsx`) làm giống. Khách phải nhớ mã rồi gõ lại ở giỏ.

Thiết kế để thêm "Lưu mã":
1. Chỉ mã `scope = CLAIM` và `listed = true` lưu được (luật của `POST /coupons/claim`). Mã chiến dịch dùng chung (ai cũng nhập được) thì không có dòng `CouponClaim`. Cần phân biệt ở dữ liệu chiến dịch: API `GET /campaigns/:slug` thêm cờ `claimable` cho từng mã (đọc từ cùng điều kiện với `listedWindow` của `coupon-collect.service.ts`). Không cần cột mới.
2. Web và Mini: thẻ mã có cờ `claimable` đổi nút chính từ "Sao chép mã" sang "Lưu mã" (dùng lại `useClaimCoupon` và chữ `coupon.save` / `coupon.saved` / `coupon.loginToSave`); mã không lưu được vẫn "Sao chép mã". Không thêm nút thứ hai (luật chống nhồi nhét: một hành động chính mỗi thẻ).
3. Rủi ro: gói đầu Mini App còn 6.595 B tới trần (xem `project-w90-01-release`); đổi `pages/campaign.tsx` phải đo lại entry. Nếu vượt thì tách phần nút vào gói lười của trang chiến dịch.
4. Chưa làm vì: cần PO chốt (a) mã chiến dịch có nên lưu được vào ví, hay cứ nhập tay, (b) mã chiến dịch chung có được đổi sang loại `CLAIM` để lưu không (việc của admin, không phải code).

## 3. Không cần bảng mới

Ví = `CouponClaim` (đã có). "Mã tốt nhất" tính từ xem trước của máy chủ, không lưu. Không migration cho cả hai chỗ lệch ở mục 2.

## 4. Không làm gì trong wave này

Không sửa code. Lý do: phần lớn đã có; hai chỗ còn lại cần PO quyết (2.1 đổi hành vi đã chạy trên PROD, 2.2 cần chốt cách lưu mã dùng chung).

## 5. Việc đề xuất cho wave sau (khi PO quyết)

1. PO chọn A, B hay C ở mục 2.1 và có muốn "Lưu mã" ở trang chiến dịch (2.2) không.
2. Nếu làm 2.2: API cờ `claimable` + test; web và Mini nút Lưu; đo entry Mini; parity test.
3. Nếu làm 2.1-B hoặc C: đổi `autoApply`, dòng gợi ý, Opus reviewer, test thanh toán web và Mini.

## Không kiểm được

Chưa chạy giao diện thật. Chưa xem dữ liệu PROD (mã nào đang `listed`, mã chiến dịch thuộc `scope` nào).
