# Runbook gửi duyệt Zalo Mini App Pro (1 trang)

Mục tiêu: trước khi bấm gửi duyệt, một lệnh nói rõ đã đủ chưa. Chủ sở hữu bấm gửi, không phải agent.

## 1. Dựng bản phát hành và đo
1. `pnpm install --frozen-lockfile`
2. Build Mini App đúng cấu hình phát hành (API production): `VITE_API_BASE_URL=https://api.tubutree.com/api pnpm --filter @tubutree/miniapp build`
3. `node scripts/zalo-review/check-pro-readiness.mjs` (hoặc `pnpm check:zalo-pro`)
   - Dung lượng: tổng bản build ≤ trần dự án 2.442.240 B (2385 KiB), entry ≤ 312 KiB. Mốc 2,42 MB (2.420.000 B) của V44 chỉ được in kèm để so.
   - Số byte lệch chục byte nếu URL API khác bản phát hành: luôn đo lại trên đúng SHA.

## 2. Checkout SDK: bắt buộc cho mọi đơn có tiền
Ngày 23/12 Zalo từ chối bản 46: "Mini App có phát sinh giao dịch thanh toán nhưng chưa tích hợp Checkout SDK", và yêu cầu cập nhật đủ trạng thái sau thanh toán, gồm thành công và thất bại. Từ đó Mini App chỉ nhận COD, khách chọn và xác nhận COD trong Checkout SDK. Không cần merchant ZaloPay. Chuyển khoản và Ví chỉ còn trên web. Đơn 0đ không mở SDK.

Script kiểm tĩnh, không gọi mạng:
- Mini App: `mini.sdk` (createOrder, PaymentDone, OpenApp, checkTransaction), `mini.sdk-one-place`, `mini.endpoints`, `mini.flow` (đặt xong đi tới `/zalo-payment/:code`), `mini.permissions` (khai `CheckoutSDK`), `mini.no-bypass` (đỏ khi còn lối tạo đơn hay thu tiền ngoài SDK).
- Máy chủ: ký HMAC-SHA256, khoá `ZALO_CHECKOUT_PRIVATE_KEY` chỉ ở máy chủ; callback và notify kiểm chữ ký; `server.gate` và `server.bypass` (bản Mini App cũ cũng không tạo được đơn ngoài SDK); `cod.order-status` báo giao xong, huỷ, hoàn về Zalo.

Việc chủ làm trên trang quản lý của Zalo (script không kiểm được): bật phương thức COD, điền Notify URL. Từng bước ở `docs/runbooks/zalo-checkout-pro-activation.md`.

## 3. Hồ sơ
- Script chạy luôn `check-submission.mjs` (quyền, pháp lý, xoá tài khoản, thanh toán).
- Quyền, giấy ĐKKD, xác thực chủ sở hữu và KYB: chủ tự nộp trên console Zalo.

## 4. Gửi
1. Tất cả mục `ĐẠT`, thoát mã 0.
2. API có khoá đã chạy trên PROD và `/api/payments/zalo-checkout/config` trả `{"enabled":true,"methods":["COD"]}`.
3. Dựng gói ZMP bằng `scripts/ops/publish-zmp-release.sh` (đọc kỹ trước khi chạy), tải lên Testing, quét QR.
4. Thử bốn ca trên máy thật: xác nhận COD; thoát SDK rồi mở lại từ chi tiết đơn; huỷ đơn đã xác nhận; đơn giao xong. Trang quản lý Checkout của Zalo phải ghi nhận giao dịch và trạng thái cuối.
5. Chủ bấm gửi duyệt Live.

## Gặp lỗi
- `bundle.total` đỏ: cắt byte Mini trước (xem `scripts/release/mini-entry-baseline.json`), không nâng trần khi chưa có chủ duyệt.
- `hmac.*` đỏ: ai đó đổi cách ký hoặc kiểm chữ ký ở `apps/api/src/modules/integrations/payment/`; đối chiếu spec cạnh tệp rồi sửa code, không sửa script.
- `mini.no-bypass` hoặc `server.bypass` đỏ: có lối trả tiền không qua SDK; gỡ hoặc đóng lối đó, không sửa script. Gửi duyệt lúc này sẽ bị từ chối lần nữa.
