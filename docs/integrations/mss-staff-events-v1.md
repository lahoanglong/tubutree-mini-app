# Tubu → MSS: tin nội bộ báo đơn cho người phụ trách, đề xuất hợp đồng v1 (29/12/2026)

MSS nhắn một tin Zalo tới **một nhóm hoặc một người của shop** khi có đơn mới, hoặc khi khách tự huỷ đơn. Đây là tin cho nhân viên, không phải tin
cho khách.

**Trạng thái:** phía Tubu đã có mã, sau cờ `mss.staff_order_zalo_enabled` (mặc định tắt). **Phía MSS chưa có endpoint này.** Các endpoint đang có
(`order-events`, `points-events`, `refill-events`) đều nhắn khách, có luật đồng ý và giờ yên tĩnh của khách, nên không dùng lại được.

## Gọi

- `POST /api/ext/tubu/v1/staff-events`, chữ ký v2 như `refill-events` (gắn method, path, `Idempotency-Key`).
- `Idempotency-Key: stf-<40 hex thường>`, bắt buộc. Cố định theo đơn và loại tin.
- Cờ route đề xuất: `TUBU_STAFF_EVENTS_ENABLED`, mặc định tắt; tắt thì `503 disabled`.

```json
{
  "event_id": "01KDMZ7Q3M8R2V5X9B4N6T0HJW",
  "type": "staff.order_new",
  "sender": "tubutree",
  "occurred_at": "2026-12-29T09:30:30+07:00",
  "recipient": { "kind": "group", "group_id": "1234567890123456789" },
  "order": { "code": "TB123", "url": "https://tubutree.com/admin?tab=orders&q=TB123", "is_test": false },
  "text": "Đơn mới TB123\nTổng tiền: 213.750đ\nCách trả: trả khi nhận hàng (COD)\nMở đơn: https://tubutree.com/admin?tab=orders&q=TB123"
}
```

| Trường | Giá trị |
|---|---|
| `type` | `staff.order_new` hoặc `staff.order_cancelled` |
| `recipient` | `{"kind":"group","group_id"}`: `threadId` của nhóm Zalo; hoặc `{"kind":"person","phone"}`: số `0xxxxxxxxx` |
| `order.is_test` | `true` khi đơn của tài khoản nhân viên hoặc đơn thử; `text` khi đó mở đầu bằng `[ĐƠN THỬ]` |
| `text` | Chữ đầy đủ, MSS gửi nguyên văn, không thêm dòng từ chối nhận tin. Tối đa 500 ký tự |

Thân không có tên, số điện thoại hay địa chỉ khách. Số điện thoại duy nhất có thể có là của người nhận (nhân viên).

## MSS phải bảo đảm

1. **Một khoá, một tin.** So trùng chỉ theo `Idempotency-Key`. Cùng khoá mà thân khác (đơn vừa đổi, người nhận khai lại) thì vẫn trả câu trả lời lần
   đầu với `"duplicate": true`, không nhắn lại, không trả `409`. Tubu gửi lại khi hết giờ chờ nên có thể gọi lại sau khi MSS đã nhận.
2. **Chỉ ghi khoá khi đã nhận tin.** Trả `4xx` hoặc `5xx` thì khoá chưa bị chiếm, lần gọi sau với cùng khoá vẫn gửi được.
3. **Gửi ngay, mọi giờ.** Không áp giờ yên tĩnh, đồng ý nhận tin, trần tin chăm sóc của khách.
4. **Chỉ nhắn nơi đã biết.** Tài khoản Zalo của shop phải đang ở trong nhóm, hoặc là bạn của người nhận. Không thì `422 recipient_unavailable`; không
   tự kết bạn.
5. Đã trả `202` thì MSS chịu trách nhiệm gửi. Gửi hỏng thì báo động ở phía MSS, vì Tubu không hỏi lại.

## Trả lời

| Trường hợp | Mã |
|---|---|
| Đã nhận, đã xếp gửi | `202 {"status":"queued","duplicate":false}` |
| Gọi lại cùng khoá | `202`, `"duplicate":true`, không gửi lại |
| Thân sai | `422 unexpected_field`, `invalid_field` |
| Không nhắn được nơi nhận | `422 recipient_unavailable` |
| Tắt | `503 disabled` |

## Phía Tubu

- Cron mỗi phút đọc đơn đã ghi trong DB, ghi một dòng `staff_order_zalo_notices` cho mỗi đơn và loại tin, rồi gửi. Luồng đặt đơn không gọi MSS.
- Mọi lỗi (kể cả 4xx) thử lại sau 30 giây, 2 phút, 10 phút, 30 phút, rồi mỗi 2 giờ, tới 24 giờ thì thôi. Lỗi liên tiếp thì báo ở Sức khoẻ hệ thống.
- Không báo bù đơn đặt trước lúc cả cờ lẫn nơi nhận đều đã khai, và không bao giờ lùi quá 24 giờ.
