# Runbook gửi duyệt Zalo Mini App Pro (1 trang)

Mục tiêu: trước khi bấm gửi duyệt, một lệnh nói rõ đã đủ chưa. Chủ sở hữu bấm gửi, không phải agent.

## 1. Dựng bản V44 và đo
1. `pnpm install --frozen-lockfile`
2. Build Mini App đúng cấu hình phát hành (API production): `VITE_API_BASE_URL=https://api.tubutree.com/api pnpm --filter @tubutree/miniapp build`
3. `node scripts/zalo-review/check-pro-readiness.mjs` (hoặc `pnpm check:zalo-pro`)
   - Dung lượng: tổng bản build ≤ trần dự án 2.442.240 B (2385 KiB), entry ≤ 312 KiB. Mốc 2,42 MB (2.420.000 B) của V44 chỉ được in kèm để so.
   - Số byte lệch chục byte nếu URL API khác bản phát hành: luôn đo lại trên đúng SHA.

## 2. Checkout SDK: tạm gỡ khỏi Mini App
Theo lệnh chủ 20/12, Mini App KHÔNG tích hợp Checkout SDK (Zalo từ chối v41: "đã tích hợp Checkout SDK nhưng chưa ghi nhận thanh toán qua Checkout SDK"). Mini App chỉ cho COD, chuyển khoản, Ví. Máy chủ giữ nguyên; khi PROD chưa đặt khoá thì `/payments/zalo-checkout/config` trả `enabled:false`.

Script kiểm tĩnh, không gọi mạng:
- Mini App: `mini.no-sdk` (mã trong `apps/miniapp/src` không import API thanh toán của zmp-sdk: `CheckoutSDK`, `createOrder`, `checkTransaction`...), `mini.no-endpoints` (không gọi `/payments/zalo-checkout/`), `mini.permissions` (`zalo-permissions.json` không khai API thanh toán).
- Máy chủ (giữ để bật lại): ký `createOrder` bằng HMAC-SHA256, khoá `ZALO_CHECKOUT_PRIVATE_KEY` chỉ ở máy chủ; callback kiểm cả `mac` và `overallMac`; đủ route config, session, sync, bind, webhook.

Việc chủ làm (script không kiểm): trên console Zalo để mục Thanh toán INACTIVE, không phương thức, Callback trống.

Bật lại khi có merchant ZaloPay (chủ quyết): revert commit `5f1227179` (khôi phục `services/zalo-checkout.ts`, trang `/zalo-payment/:code`) và dòng `zalo-payment.tsx` trong `scripts/uiux/ds-baseline.json` (bỏ ở `eecbcceff`); trả các mục `mini.create/events/verify/endpoints` cũ của script (bỏ ở `bea78c613`); đặt `ZALO_CHECKOUT_PRIVATE_KEY`, `ZALO_MINIAPP_ID` trên PROD, điền Callback URL `https://api.tubutree.com/api/webhooks/zalo-checkout`, thử một đơn thật nhỏ thấy lật PAID rồi mới gửi duyệt.

## 3. Hồ sơ
- Script chạy luôn `check-submission.mjs` (quyền, pháp lý, xoá tài khoản, thanh toán).
- Quyền, giấy ĐKKD, xác thực chủ sở hữu và KYB: chủ tự nộp trên console Zalo.

## 4. Gửi
1. Tất cả mục `ĐẠT`, thoát mã 0.
2. Dựng gói ZMP bằng `scripts/ops/publish-zmp-release.sh` (đọc kỹ trước khi chạy), tải lên Testing, quét QR thử một đơn COD và một đơn chuyển khoản.
3. Chủ bấm gửi duyệt Live.

## Gặp lỗi
- `bundle.total` đỏ: cắt byte Mini trước (xem `scripts/release/mini-entry-baseline.json`), không nâng trần khi chưa có chủ duyệt.
- `hmac.*` đỏ: ai đó đổi `zalo-checkout.service.ts`; đối chiếu `zalo-checkout.service.spec.ts` rồi sửa code, không sửa script.
- `mini.*` đỏ: có người đưa Checkout SDK trở lại Mini App khi chưa có merchant ZaloPay; gỡ ra, không sửa script.
