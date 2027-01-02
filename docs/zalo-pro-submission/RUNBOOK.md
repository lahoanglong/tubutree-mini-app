# Các bước nộp lại Mini App Zalo

Chữ, ảnh, quyền, rủi ro: [ho-so-gui-duyet.md](ho-so-gui-duyet.md). Chi tiết Checkout SDK và sự cố: [zalo-checkout-pro-activation.md](../runbooks/zalo-checkout-pro-activation.md). Làm đúng thứ tự. Bước ghi **Chủ** thì không ai làm thay được.

## 1. Kiểm gói, không cần khoá

Lượt "Gói nộp Zalo" trên GitHub phải xanh ở đúng SHA sắp lên: dựng gói phát hành, đo cỡ, chạy hai bộ kiểm, chụp ảnh. Chạy tay ở máy:

```bash
VITE_API_BASE_URL=https://api.tubutree.com/api VITE_WEB_BASE_URL=https://tubutree.com pnpm --filter @tubutree/miniapp build
node scripts/zalo-review/check-pro-readiness.mjs      # gọi luôn check-submission.mjs
```

Trần cỡ gói: tổng 2.442.240 B, tệp đầu 319.488 B.

## 2. Nhập khoá và khai Checkout

Trên trang quản lý Mini App `2070857098114207963`, mục Thanh toán / Checkout SDK:

1. **Chủ** chấp nhận điều khoản nếu trang hỏi, bật COD, tắt mọi cách khác.
2. **Chủ** điền Notify URL `https://api.tubutree.com/api/webhooks/zalo-checkout/notify` và Callback URL `https://api.tubutree.com/api/webhooks/zalo-checkout`.
3. **Chủ** chép Private Key, chạy script nhập khoá Coordinator đưa rồi dán. Khoá không hiện, không gửi qua chat, có hiệu lực ở lần deploy kế tiếp.

## 3. Lên bản (Coordinator, sau khi chủ đồng ý)

1. Bản nền `e5e679dbaa` phải đang chạy. Sao lưu DB, 2 migration (tên ở mục 7), API, rồi web. Thiếu khoá thì chưa lên API: Mini App sẽ không đặt được đơn có tiền.
2. Chủ đọc xong thì nhập sáu chính sách đã sửa vào Cấu hình: `legal.thanh-toan`, `legal.dieu-khoan`, `legal.van-chuyen`, `legal.doi-tra`, `legal.dieu-kien-cung-cap`, `legal.bao-mat`.
3. Kiểm cổng theo mục 4 của zalo-checkout-pro-activation.md. Go-live check `env.zalo.checkout` phải PASS.

## 4. Đưa gói lên kênh Testing

1. **Chủ** đăng nhập: `cd apps/miniapp && zmp login`, quét QR bằng Zalo của tài khoản quản lý.
2. Coordinator chạy `bash scripts/ops/publish-zmp-release.sh --testing "<mô tả phiên bản>"`. Script kiểm API, dựng gói, đo cỡ rồi tải lên Testing, không bao giờ nộp duyệt.

## 5. Thử bốn ca trên điện thoại, đủ mới nộp

Khi khoá `checkout.ordering_paused` đang bật, chỉ tài khoản ADMIN hoặc STAFF đặt được: thử bằng tài khoản đó. Người duyệt Zalo là khách thường nên không đặt được (rủi ro R13 trong hồ sơ).

1. Đặt đơn nhỏ, chọn COD trong màn của Zalo: đơn sang "Đã xác nhận" sau vài giây, vẫn là chưa thanh toán.
2. Đặt đơn khác, đóng màn của Zalo: đơn chờ xác nhận. Mở chi tiết đơn, bấm "Xác nhận đặt hàng", chọn COD.
3. Huỷ đơn ở ca 1: trang quản lý Checkout hiện thất bại.
4. Đơn ở ca 2 giao xong và đã thu tiền: trang quản lý hiện thành công.

**Dừng, không nộp** nếu log API có "get-status chưa trả extradata" và đơn ca 1 không tự xác nhận. Báo người phụ trách mã.

## 6. Nộp duyệt

1. Coordinator dán mô tả, ảnh, lý do xin quyền và ghi chú cho người duyệt từ hồ sơ.
2. **Chủ** đọc lại, chấp nhận điều khoản nếu trang hỏi, bấm gửi duyệt.

## 7. Lùi bản

Bản lùi là `e5e679dbaab0193471e9ed39d71f6dd9abcb106e` (dưới đây gọi là bản nền), bản chạy ngay trước chuyến này. So với bản nền có 2 migration: `20261223200000_zalo_checkout_cod` và `20261224150000_payment_templates_neutral_copy`. Khi lùi thì giữ nguyên cả hai. Không lùi về bản cũ hơn.

API cũ coi đơn COD chưa xác nhận là đơn COD thường: đẩy sang kho, kho có thể giao đơn khách đã bỏ dở. Nó cũng không nhận báo từ Zalo và không tự huỷ loại đơn này. Làm đúng thứ tự:

1. Bỏ trống khoá Checkout trong `.env` của API mới rồi TẠO LẠI container (`docker compose -f docker-compose.vietnix.yml up -d --force-recreate --no-deps api`; `restart` không đọc lại `.env`): Mini App ngừng nhận đơn có tiền, web vẫn bán. Gọi thử POST `/api/webhooks/zalo-checkout/notify` với thân `{}` phải thấy "not configured".
2. Xử lý từng đơn còn chờ: tra trang quản lý Checkout của Zalo trước, khách đã chọn COD thì xác nhận tay, chưa chọn thì huỷ. Đơn cùng một giỏ phải xử lý cùng nhau. Làm tới khi câu này ra 0: `SELECT count(*) FROM orders WHERE status = 'PENDING_PAYMENT' AND "paymentMethod" = 'COD';`
3. Chạy khối lệnh mục 7.2 của [deploy-rollback-runbook.md](../launch/deploy-rollback-runbook.md): dừng cả web và API rồi bật lại image của bản nền. Không dùng mục 7.5 hay `doi-ban.sh api`, vì hai API sẽ chạy cùng lúc. Giữ migration.
4. Giữ khoá Checkout trống suốt thời gian chạy bản nền. Có khoá thì bản nền vẫn báo Mini App là đặt được, và gói Mini mới sẽ tạo đơn COD đi thẳng sang kho khi khách chưa xác nhận. Khoá trống thì gói mới báo chưa đặt hàng được, trừ khi nó không tải được cấu hình: gói mới đã phát hành thì gọi xác nhận từng đơn COD từ Mini App trước khi giao. Gói cũ đặt như trước.
5. Lên lại chuyến này: không còn migration nào chờ (khai 0), nhập khoá trước khi API mới chạy.

Lúc lên bản cũng vậy: dừng API và worker cũ trước khi bản mới nhận đơn, không để hai bản chạy cùng lúc. Cửa đang bật (`COMPOSE_PROFILES` có `cua`) thì `dep2-window.sh` mặc định cho hai bản chạy song song: chạy với `DUNG_API_TRUOC=1`.

## Bộ kiểm báo đỏ

- `bundle.total`: cắt byte Mini trước, không nâng trần khi chủ chưa duyệt.
- `hmac.*`: có người đổi cách ký hoặc kiểm chữ ký ở `apps/api/src/modules/integrations/payment/`. Sửa mã theo spec, không sửa script.
- `mini.no-bypass`, `server.bypass`: còn lối trả tiền ngoài SDK. Đóng lối đó, không sửa script. Nộp lúc này sẽ bị từ chối lần nữa.
