# Runbook gửi duyệt Zalo Mini App Pro (1 trang)

Mục tiêu: trước khi bấm gửi duyệt, một lệnh nói rõ đã đủ chưa. Chủ sở hữu bấm gửi, không phải agent.

## 1. Dựng bản V44 và đo
1. `pnpm install --frozen-lockfile`
2. Build Mini App đúng cấu hình phát hành (API production): `VITE_API_BASE_URL=https://api.tubutree.com/api pnpm --filter @tubutree/miniapp build`
3. `node scripts/zalo-review/check-pro-readiness.mjs` (hoặc `pnpm check:zalo-pro`)
   - Dung lượng: tổng bản build ≤ trần dự án 2.442.240 B (2385 KiB), entry ≤ 312 KiB. Mốc 2,42 MB (2.420.000 B) của V44 chỉ được in kèm để so.
   - Số byte lệch chục byte nếu URL API khác bản phát hành: luôn đo lại trên đúng SHA.

## 2. Checkout SDK (thanh toán qua Zalo)
Script kiểm tĩnh, không gọi mạng:
- Máy chủ ký `createOrder` bằng HMAC-SHA256, khoá `ZALO_CHECKOUT_PRIVATE_KEY` chỉ ở máy chủ.
- Callback `POST /webhooks/zalo-checkout` kiểm cả `mac` và `overallMac`, sai chữ ký trả 401, đúng thì trả `{returnCode:1, returnMessage:"success"}`.
- Đủ route config, session, sync, bind; Mini App tra `checkTransaction` rồi hỏi máy chủ, không tự kết luận đã trả.

Việc chỉ chủ làm được (script không kiểm): đặt `ZALO_CHECKOUT_PRIVATE_KEY` và `ZALO_MINIAPP_ID` trên PROD; điền Callback URL `https://api.tubutree.com/api/webhooks/zalo-checkout` ở Zalo for Developers; thử một đơn thật nhỏ rồi xem đơn lật PAID.

## 3. Hồ sơ
- Script chạy luôn `check-submission.mjs` (quyền, pháp lý, xoá tài khoản, thanh toán).
- Quyền, giấy ĐKKD, xác thực chủ sở hữu và KYB: chủ tự nộp trên console Zalo.

## 4. Gửi
1. Tất cả mục `ĐẠT`, thoát mã 0.
2. Dựng gói ZMP bằng `scripts/ops/publish-zmp-release.sh` (đọc kỹ trước khi chạy), tải lên Testing, quét QR thử một đơn Zalo.
3. Chủ bấm gửi duyệt Live.

## Gặp lỗi
- `bundle.total` đỏ: cắt byte Mini trước (xem `scripts/release/mini-entry-baseline.json`), không nâng trần khi chưa có chủ duyệt.
- `hmac.*` đỏ: ai đó đổi `zalo-checkout.service.ts`; đối chiếu `zalo-checkout.service.spec.ts` rồi sửa code, không sửa script.
