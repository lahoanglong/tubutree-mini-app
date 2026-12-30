# Bật Checkout SDK Zalo để Mini App Pro được duyệt

Bản v41 bị Zalo từ chối (03/12/2026) chỉ vì chưa tích hợp thanh toán. KYB đã "Đã xác thực". Cần làm đủ các việc dưới đây, theo thứ tự.

## 1. Lấy Private Key

Mini App Portal → chọn Mini App Tubu Tree (ID `2070857098114207963`) → **Thanh toán / Checkout SDK** → copy **Private Key**. Không gửi qua chat, không commit.

## 2. Đặt biến trên VPS

```bash
source ~/.config/tubu/ops.env   # có TUBU_VPS_IP
ssh -i ~/.ssh/chodeli_vietnix_vps root@$TUBU_VPS_IP
cd /opt/tubutree
grep -q '^ZALO_CHECKOUT_PRIVATE_KEY=' .env && echo "đã có dòng, sửa tay" || echo 'ZALO_CHECKOUT_PRIVATE_KEY=<dán Private Key, không dấu nháy>' >> .env
grep '^ZALO_MINIAPP_ID=' .env          # phải là 2070857098114207963
docker compose up -d --force-recreate api
```

Cổng chỉ bật khi có **cả** `ZALO_CHECKOUT_PRIVATE_KEY` và `ZALO_MINIAPP_ID`. Thiếu một thì `GET /api/payments/zalo-checkout/config` trả `{"enabled":false}` và Mini App ẩn "Thanh toán qua Zalo".

Trước khi đặt `ZALO_CHECKOUT_PRIVATE_KEY` trên PROD: trang Thanh toán và trang Bảo mật phải nêu "Thanh toán qua Zalo" (Zalo Checkout) và dữ liệu gửi đi (mã đơn, số tiền). Hai trang này đã bỏ chữ ZaloPay nên hiện chưa nêu.

## 3. Điền Portal

| Ô trên Portal | Giá trị |
|---|---|
| Callback URL | `https://api.tubutree.com/api/webhooks/zalo-checkout` |
| Phương thức thanh toán | Bật **ZaloPay** (và **MoMo/VNPay** nếu Zalo cấp). Chuyển khoản ngân hàng (BANK) có thể bật nhưng máy chủ không tự ghi PAID, chỉ báo admin đối soát. **COD** không bật ở đây: COD có đường riêng trong app, qua Checkout SDK nó không được tính là đã trả. |
| Private Key | Giữ nguyên bản đã lấy ở bước 1 |

Bấm lưu, rồi gửi lại bản duyệt.

## 4. Kiểm tra

```bash
# a. Cổng bật chưa (cần HTTP 200 và enabled=true)
curl -s -o /dev/null -w '%{http_code}\n' https://api.tubutree.com/api/payments/zalo-checkout/config
curl -s https://api.tubutree.com/api/payments/zalo-checkout/config

# b. Callback sống: body rỗng phải 400 "thiếu data, mac hoặc overallMac" (404/502 là sai URL hoặc api chết)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.tubutree.com/api/webhooks/zalo-checkout \
  -H 'content-type: application/json' -d '{}'

# c. Chữ ký sai phải bị từ chối: 401 "Sai chữ ký" (không được 200)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.tubutree.com/api/webhooks/zalo-checkout \
  -H 'content-type: application/json' -d '{"data":{"appId":"x"},"mac":"x","overallMac":"x"}'
```

Kết quả đúng: (a) `200` + `{"enabled":true}`; (b) `400`; (c) `401`. Nút "Gửi thử callback" trên Portal (nếu có) phải nhận HTTP 200 với `{"returnCode":1,"returnMessage":"success"}`.

Go-live check `env.zalo.checkout`: PASS là xong. WARN là chưa đặt khoá. FAIL là khoá quá ngắn hoặc thiếu `ZALO_MINIAPP_ID`.

## 5. Thử một đơn thật

1. Mini App bản Testing → đặt đơn nhỏ → chọn "Thanh toán qua Zalo" → trả bằng ZaloPay.
2. Đơn phải sang `PAID/CONFIRMED` trong vài giây. Chưa thì bấm "Kiểm tra lại" trong đơn: máy chủ hỏi get-status của Zalo; cron đối soát cũng quét lại trong 48 giờ.
3. Đơn trả bằng `*_SANDBOX` ở production hoặc COD **không** thành PAID: máy chủ ghi lệnh thất bại và báo admin "cần xem". Đây là chủ ý.

## Máy chủ xử lý callback thế nào

- Ký: `overallMac` = HMAC-SHA256(Private Key, mọi trường `data` sắp tăng dần `k=v` nối `&`); `mac` = HMAC trên `appId, amount, description, orderId, message, resultCode, transId`. Cả hai phải đúng, nếu không 401 và không ghi gì.
- `appId` trong data phải bằng `ZALO_MINIAPP_ID`.
- Callback trùng luôn trả `returnCode 1`; tiền chỉ ghi một lần. Lần trả thứ hai cùng phiên vào hàng hoàn tiền.
- Thất bại (`resultCode` khác 1) chỉ đóng lần thử, đơn vẫn chờ thanh toán.

## Sự cố

| Triệu chứng | Nguyên nhân thường gặp |
|---|---|
| Callback trả `returnCode -1 "not configured"` | Thiếu Private Key hoặc `ZALO_MINIAPP_ID`; chưa recreate api |
| Log api có "sai chữ ký" | Private Key dán thừa khoảng trắng/dấu nháy, hoặc Portal dùng khoá khác |
| Log "appId không khớp" | `ZALO_MINIAPP_ID` sai (nhầm với `ZALO_APP_ID`) |
| Đơn kẹt chờ thanh toán dù khách đã trả | Phương thức là BANK/lạ: xem mục "cần xem" ở admin, đối soát sao kê |
