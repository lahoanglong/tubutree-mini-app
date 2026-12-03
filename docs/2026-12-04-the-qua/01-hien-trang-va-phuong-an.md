# 01. Hiện trạng và các phương án

## Hiện trạng (đọc từ mã trên `origin/main` 225ee3b7e)

| Thứ khách có | Làm gì | Vì sao KHÔNG phải thẻ quà |
|---|---|---|
| **Ví Tubu** (`users.walletBalance`, sổ `wallet_transactions`, `WalletTxType`) | Tiền hoàn đơn, hoa hồng CTV, cashback. Chỉ dùng trả hàng | Điều khoản mục 6: *không nạp tiền mặt vào, không rút, không phải ví điện tử*. Không có đường nạp nào trong mã |
| **Mã giảm giá** (`coupons`, `coupon_claims`, `coupon_redemptions`) | `AMOUNT`/`PERCENT`/`FREESHIP`; mã ẩn scope `CLAIM` nhận qua link `?claim=` hay gõ mã (`CouponClaimService`); `usageLimit`, `perUserLimit`, `minOrder`, hạn dùng | Là **giảm giá**, không giữ số dư: mã 200.000đ dùng cho đơn 150.000đ mất 50.000đ, không còn phần dư. Không có "tiền khách đã trả trước" |
| **Điểm Xanh** | Thưởng và đổi giảm giá | Không phải tiền khách nạp |
| **Gói quà + thiệp** (W139, cờ `checkout.gift_wrap_enabled` tắt) | Khách mua hàng, kho gói quà và kèm thiệp, giao tới địa chỉ người nhận | Không để người nhận tự chọn hàng; vẫn là một đơn hàng bình thường |
| **Combo quà Tết** (AI lắp combo, W87; kệ "Bộ quà tặng") | Bộ hàng bán sẵn | Người nhận không chọn được |
| **Thanh toán**: COD, `BANK_TRANSFER` (QR, admin xác nhận), ZaloPay, VNPay, `WALLET`, `XU` cũ | Đơn hàng | Chưa có "đơn" nào không phải hàng hoá |
| **Hoàn tiền** (`OrderReversalService`, `OrderCustomerRefund`, `WalletTxType.ORDER_REFUND`) | Huỷ/trả đơn hoàn về Ví hoặc ngân hàng | Chưa có chỗ hoàn về "thẻ" |
| **Đơn 0đ** (`quotedZeroTotal`, checkout) | Điểm/mã phủ hết hàng thì ép COD, CONFIRMED, không thu tiền | Đây là chỗ cắm tự nhiên cho "phiếu trả hết đơn" |

Quy tắc đang có và liên quan:
- Hàng gian hàng đối tác tự giao chỉ thanh toán COD hoặc Ví (điều khoản mục 2). Phiếu quà phải theo luật này.
- `SANE_PRICE_VARIATION_WHERE` bỏ giá lỗi ≤ 1.000đ.
- Bản `legal.*` đã lưu ở Quản trị ghi đè bản mặc định trong mã: chữ điều khoản phiếu quà phải chủ dán thủ công.
- Gói Mini đang vượt trần 7.208 B (báo cáo release #3): mọi giao diện thêm vào Mini phải kèm quyết định về trần.
- Mini App đang bị Zalo trả hồ sơ vì nhóm hàng đặc thù: bán phiếu/thẻ trả trước trong Mini là một chủ đề duyệt riêng, tránh ở bản đầu.

## Ba phương án

### Phương án 0: không làm thẻ, dùng cái đã có (G0a)
Gói quà + thiệp (W139) và combo quà Tết. Người mua trả tiền, hàng đi thẳng tới người nhận có thiệp.
- Ưu: 0 rủi ro pháp lý mới, 0 việc kế toán mới, có sẵn.
- Nhược: người nhận không tự chọn; người mua phải biết địa chỉ hoặc nhờ người nhận điền.

### Phương án 1: "phiếu" thủ công bằng mã `CLAIM` (G0b, không code)
Nhân viên nhận chuyển khoản ngoài hệ thống (Zalo OA/chat), rồi tạo mã `AMOUNT` scope `CLAIM`, `usageLimit` = 1, `minOrder` = mệnh giá (không có phần dư bị mất), `endAt` = hạn dùng; gửi link `?claim=MÃ` cho người mua chuyển tiếp. Bộ công cụ "thẻ in" và tạo mã hàng loạt có sẵn.
- Ưu: dùng ngay, không code, không migration.
- Nhược nghiêm trọng: hệ thống ghi nhận là **giảm giá**, không phải **tiền nhận trước**. Doanh thu, hoá đơn và công nợ bị ghi sai nếu kế toán không tách tay. Không có sổ số dư, không báo cáo "phiếu chưa dùng". Không hoàn lại khi đơn bị huỷ (mã đã dùng hết lượt).
- Điều kiện nếu dùng: kế toán duyệt cách ghi (tách khoản nhận trước ngoài hệ thống), giới hạn số phiếu (đề xuất ≤ 50 phiếu, ≤ 500.000đ mỗi phiếu), ghi sổ phát hành bằng bảng tính do kế toán giữ, mệnh giá = `minOrder` để không mất phần dư.

### Phương án 2: phiếu quà đóng vòng, làm đủ trong hệ thống (G1, thiết kế ở `02` và `03`)
Sổ riêng cho từng phiếu (số dư, hạn, trạng thái), người mua trả trước qua chuyển khoản có đối soát, người nhận nhận phiếu vào tài khoản, dùng ở bước thanh toán như một nguồn trả tiền (không phải mã giảm giá), phần dư giữ lại, hoàn đơn thì hoàn về đúng phiếu.
- Ưu: ghi sổ đúng bản chất (nợ phải trả cho tới khi phiếu được dùng), báo cáo công nợ phiếu, hạn dùng, chống lạm dụng, không đụng Ví.
- Nhược: 3 bảng mới (migration), đụng đường đặt đơn và hoàn tiền (vùng tiền, bắt buộc Opus reviewer), cần luật sư và kế toán duyệt, 4 wave.

### Phương án bị loại: bán thẻ rồi cộng vào Ví Tubu
Mâu thuẫn điều khoản Ví (nạp tiền mặt, ví không phải ví điện tử), tạo công cụ giữ tiền khách có thể rút ngầm (cộng Ví rồi dùng Ví trả đơn, hoàn đơn về Ví...), và có thể bị xem là phát hành công cụ thanh toán phải có giấy phép. Không làm.

## So sánh

| Tiêu chí | 0 | 1 | 2 |
|---|---|---|---|
| Thời gian | có sẵn | vài giờ cài tay | 4 wave |
| Mã/migration | 0/0 | 0/0 | có/có (3 bảng) |
| Ghi nhận tiền nhận trước | không cần | **sai nếu không tách tay** | đúng (sổ phiếu) |
| Người nhận tự chọn hàng | không | có | có |
| Phần dư sau khi dùng | không có | **mất** (hoặc ép đơn ≥ mệnh giá) | giữ lại |
| Hoàn khi huỷ/trả đơn | như đơn thường | không hoàn lại mã | hoàn về đúng phiếu |
| Rủi ro pháp lý mới | không | thấp (quy mô nhỏ) nhưng kế toán phức tạp | trung bình, cần luật sư + kế toán |
| Cần chủ duyệt | không | kế toán | chủ + luật sư + kế toán + migration |

## Khuyến nghị
- **Tết 2027:** Phương án 0 (W139 bật cờ khi kho sẵn sàng; combo quà Tết). Nếu chủ muốn thử "phiếu", Phương án 1 với giới hạn nhỏ và kế toán duyệt trước.
- **Sau Tết:** quyết G1 (phương án 2) dựa trên số khách thực sự hỏi thẻ quà (đếm yêu cầu qua chat/OA trước khi đầu tư).
