# Bật Checkout SDK Zalo (COD) để Mini App Pro được duyệt

Zalo từ chối bản 41 (có SDK nhưng giao dịch không ghi nhận qua SDK) và bản 46 ngày 23/12/2026 ("Mini App có phát sinh giao dịch thanh toán nhưng chưa tích hợp Checkout SDK"). Từ nay mọi đơn có tiền trong Mini App là COD và được khách xác nhận trong Checkout SDK. Web không đổi. Làm đủ các việc dưới đây, theo thứ tự.

**Thiếu Private Key thì khách không đặt được đơn có tiền trong Mini App.** Máy chủ chặn cả bản Mini App cũ. Mini App báo "Chưa đặt hàng được trong Mini App, bạn thử lại sau nhé". Vì vậy đặt khoá trước hoặc cùng lúc đưa API mới lên.

## 1. Lấy Private Key

Trang quản lý Mini App → chọn Mini App Tubu Tree (ID `2070857098114207963`) → **Thanh toán / Checkout SDK** → copy **Private Key**. Không gửi qua chat, không commit.

## 2. Đặt biến trên VPS

```bash
source ~/.config/tubu/ops.env   # có TUBU_VPS_IP
ssh -i ~/.ssh/chodeli_vietnix_vps root@$TUBU_VPS_IP
cd /opt/tubutree
# Dán khoá rồi Enter: không hiện trên màn hình, không vào lịch sử lệnh
grep -q '^ZALO_CHECKOUT_PRIVATE_KEY=' .env && echo "đã có dòng, sửa tay" || { read -rs K; printf 'ZALO_CHECKOUT_PRIVATE_KEY=%s\n' "$K" >> .env; unset K; }
grep '^ZALO_MINIAPP_ID=' .env          # phải là 2070857098114207963
docker compose up -d --force-recreate api
```

Cổng chỉ bật khi có **cả** `ZALO_CHECKOUT_PRIVATE_KEY` và `ZALO_MINIAPP_ID`. Thiếu một thì API vẫn chạy bình thường, nhưng `GET /api/payments/zalo-checkout/config` trả `enabled: false`.

Trước khi đặt `ZALO_CHECKOUT_PRIVATE_KEY` trên PROD: trang Thanh toán và trang Bảo mật phải nêu "Thanh toán qua Zalo" (Zalo Checkout) và dữ liệu gửi đi (mã đơn, số tiền). Hai trang này đã bỏ chữ ZaloPay nên hiện chưa nêu.

## 3. Điền trang quản lý của Zalo

| Ô | Giá trị |
|---|---|
| Phương thức thanh toán | Bật **COD**. Chưa bật BANK, ZaloPay hay ví nào khác: máy chủ chỉ mở COD |
| Notify URL | `https://api.tubutree.com/api/webhooks/zalo-checkout/notify` |
| Callback URL | `https://api.tubutree.com/api/webhooks/zalo-checkout` |
| Private Key | Giữ nguyên bản đã lấy ở bước 1 |

COD báo về qua **Notify URL**, không qua Callback URL. Để trống Notify URL thì đơn của khách đứng ở "Chờ xác nhận" rồi tự huỷ.

## 4. Kiểm tra

```bash
# a. Cổng đã bật: thân rỗng phải 400. Trả "not configured" là API chưa nhận khoá; 404/502 là sai URL hoặc api chết
curl -s -w '\n%{http_code}\n' -X POST https://api.tubutree.com/api/webhooks/zalo-checkout/notify \
  -H 'content-type: application/json' -d '{}'

# b. Chữ ký sai phải bị từ chối: 401 (không được 200)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.tubutree.com/api/webhooks/zalo-checkout/notify \
  -H 'content-type: application/json' -d '{"data":{"appId":"x","orderId":"x","method":"COD"},"mac":"x"}'
```

`GET /api/payments/zalo-checkout/config` cần đăng nhập, gọi trần luôn trả 401, nên không dùng để kiểm.

Go-live check `env.zalo.checkout`: PASS là xong. WARN là chưa đặt khoá. FAIL là khoá quá ngắn hoặc thiếu `ZALO_MINIAPP_ID`.

## 5. Thử đơn thật trước khi gửi duyệt

Dùng bản Testing trên máy thật.

1. **Xác nhận COD:** đặt một đơn nhỏ, chọn COD trong màn của Zalo. Đơn phải sang "Đã xác nhận" trong vài giây và vẫn là chưa thanh toán.
2. **Thoát rồi mở lại:** đặt đơn khác, đóng màn của Zalo. Đơn ở "Chờ xác nhận", kho chưa nhận. Mở chi tiết đơn, bấm "Xác nhận đặt hàng", chọn COD.
3. **Huỷ:** huỷ đơn ở ca 1. Trang quản lý Checkout của Zalo phải hiện giao dịch thất bại.
4. **Giao xong:** đơn ở ca 2 chuyển "Đã giao" và đã thu tiền. Trang quản lý phải hiện thành công.

**Phải xem kỹ ca 1.** Máy chủ khớp giao dịch với đơn bằng `extradata` mà get-status của Zalo trả lại. Tài liệu Zalo không nói rõ đơn COD có trả trường này không, và chưa thử được khi chưa có khoá thật. Nếu log có dòng "get-status chưa trả extradata" và đơn không tự xác nhận thì **dừng, không gửi duyệt**, báo người phụ trách mã.

## Máy chủ xử lý thế nào

- **Phiên ký:** máy chủ lấy số tiền từ đơn, gắn sẵn cách trả COD và ký. Chỉ chủ đơn xin được phiên.
- **Notify:** `mac` = HMAC-SHA256(Private Key, `appId=..&orderId=..&method=..`). Sai chữ ký trả 401 và không ghi gì. `appId` lạ trả 400. Notify trùng luôn trả `returnCode 1` và chỉ xác nhận một lần.
- **Khớp đơn:** máy chủ hỏi lại Zalo (get-status) để biết giao dịch thuộc lần thử nào. Mã do điện thoại gửi lên không bao giờ đủ để xác nhận đơn. Notify tới trước khi điện thoại báo mã vẫn khớp được.
- **Chưa khớp được:** cron thử lại, giãn dần. Sau 5 lần thì báo admin "cần xem", sau 48 giờ thì thôi.
- **COD không bao giờ thành "đã thanh toán"** từ notify, callback hay get-status. Tiền chỉ ghi khi giao xong như trước.
- **Khách không xác nhận:** đơn tự huỷ theo `orders.pending_payment_ttl_hours` (mặc định 24 giờ), trả lại hàng, mã giảm giá và điểm. Đơn Thực phẩm và Hoa có hạn ngắn hơn: giờ chốt của ngày giao hoặc hạn đặt của khung giờ, cộng 10 phút. Khách xác nhận sau hạn đó thì đơn vẫn tự huỷ, khách được báo lý do.
- **Báo trạng thái về Zalo:** giao xong và đã thu tiền là 1, huỷ hoặc giao hỏng là -1, hoàn tiền sau khi đã báo 1 là 2. Báo lỗi thì thử lại, không chặn việc xử lý đơn.

## Sự cố

| Triệu chứng | Nguyên nhân thường gặp |
|---|---|
| Mini App báo "Chưa đặt hàng được trong Mini App" | Thiếu Private Key hoặc `ZALO_MINIAPP_ID`; chưa tạo lại container api |
| Notify trả `returnCode -1 "not configured"` | Như trên |
| Log api có "sai chữ ký" | Private Key dán thừa khoảng trắng/dấu nháy, hoặc trang quản lý dùng khoá khác |
| Log "appId không phải của Mini App này" | `ZALO_MINIAPP_ID` sai (nhầm với `ZALO_APP_ID`) |
| Đơn đứng ở "Chờ xác nhận" dù khách đã chọn COD | Notify URL trống hoặc sai; hoặc Zalo không trả `extradata`. Đối chiếu trên trang quản lý Checkout rồi xác nhận đơn bằng tay ở admin |
| Zalo không hiện trạng thái cuối | Xem cron `payments.zalo-order-status` ở trang Sức khoẻ hệ thống; đơn xác nhận bằng tay không có giao dịch Zalo nên không được báo |
