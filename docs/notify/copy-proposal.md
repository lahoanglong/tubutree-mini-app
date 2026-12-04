# Đề xuất chữ trên thẻ thông báo (TB-53)

Trạng thái: ĐỀ XUẤT, chưa duyệt. Thẻ là dữ liệu (`payload.card`) để app vẽ; chữ hiển thị do app quyết. Tiêu đề dưới đây đã nằm trong `notification-card.ts` làm giá trị `title`, đổi chữ chỉ cần sửa một chỗ đó.

## Nguyên tắc
- Con số trên thẻ là đúng chuỗi `{{points}}` trong thân tin (cùng định dạng vi-VN, vd `1.200`), không tính lại.
- Thẻ không có tên, SĐT, địa chỉ, email; mã đơn là mã công khai của đơn (`TB…`).
- Thẻ chỉ có khi cờ `notify.cards_enabled` bật; cờ tắt thì payload như cũ và app vẫn đọc `body`.
- Không hứa ngày chắc chắn: `expectedDate` là "dự kiến".

## Tin điểm
| Trạng thái (`state`) | Tiêu đề thẻ | Dòng phụ đề xuất (app ghép từ trường thẻ) |
|---|---|---|
| `expiring` | Điểm Xanh sắp hết hạn | `{points}` điểm hết hạn trong `{days}` ngày tới, sớm nhất `{date}` (`days` là cửa sổ nhắc, không phải số ngày còn lại) |
| `pending` | Điểm Xanh đang chờ cộng | `{points}` điểm, dự kiến cộng `{expectedDate}` (không có ngày thì: "cộng sau khi đơn giao thành công") |
| `credited` | Điểm Xanh đã vào tài khoản | `+{points}` điểm |
| `refunded` | Điểm Xanh đã hoàn lại | `+{points}` điểm hoàn từ đơn đổi/trả |
| `converted` | Xu cũ đã đổi thành Điểm Xanh | `{points}` điểm, không hết hạn |
| `reversed` | Điểm Xanh đã thu hồi | `-{points}` điểm (lý do nằm trong thân tin, không đưa vào thẻ) |

## Tin đơn
| `state` | Tiêu đề thẻ | Phụ đề |
|---|---|---|
| `confirmed` | Đơn đã được xác nhận | mã đơn |
| `packed` | Đơn đã đóng gói | mã đơn |
| `shipping` | Đơn đang được giao | mã đơn |
| `delivered` | Đơn đã giao thành công | mã đơn |
| `cancelled` | Đơn đã huỷ | mã đơn (lý do hoàn tiền ở thân tin) |
| `returned` | Đơn đã hoàn trả | mã đơn |
| `awaiting_payment` | Đơn đang chờ thanh toán | mã đơn |
| `payment_reminder` | Nhắc thanh toán đơn | mã đơn |
| `payment_expired` | Đơn đã huỷ vì quá hạn thanh toán | mã đơn |
| `underpaid` | Đơn còn thiếu tiền | mã đơn (số tiền ở thân tin) |

## Câu hỏi cho chủ
1. Có muốn thẻ cho tin tiền (số tiền đơn, hoàn tiền) không? Mặc định: KHÔNG ở v1 (số tiền chưa nằm trong thẻ).
2. `expectedDate` của điểm chờ lấy từ `releaseAt` của claim; tin `CHAT_ORDER_POINTS_LINKED` chưa truyền ngày nên thẻ không có `expectedDate`. Muốn bổ sung không? Mặc định: chưa.
3. Tin khuyến mãi, nhắc giỏ, nhắc mua lại không có thẻ (v1 chỉ điểm và đơn).
