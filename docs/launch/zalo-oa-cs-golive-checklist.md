# Zalo OA tin Tư vấn/CSKH: danh sách việc go-live

Client: `apps/api/src/modules/integrations/zalo-oa/zalo-oa-message.client.ts`. Chỉ chủ OA làm được các bước có token thật.

## Chưa xác nhận (agent không đọc được tài liệu chính thức, trang dựng bằng JS)
| # | Hạng mục | Code đang giả định | Cách xác nhận |
|---|---|---|---|
| 1 | Gửi tin | POST `https://openapi.zalo.me/v3.0/oa/message/cs`, header `access_token`, thân `{recipient:{user_id}, message:{text}}`, thành công khi `error === 0` | Gửi 1 tin tới tài khoản thử đang trong 48 giờ; kiểm nhận được tin và `error: 0` |
| 2 | Độ dài tin | Cắt ở 2.000 ký tự (`ZALO_OA_CS_TEXT_MAX`, lấy từ tài liệu SDK bên thứ ba) | Đối chiếu giới hạn ở tài liệu Zalo, sửa hằng số nếu khác |
| 3 | Trạng thái quan tâm | GET `https://openapi.zalo.me/v3.0/oa/user/detail?data={"user_id":"…"}`, đọc `data.user_is_follower` (boolean) | Gọi với 1 người đã và 1 người chưa quan tâm; trả khác thì `followerStatus` ra `UNKNOWN` và không gửi (an toàn) |
| 4 | Mã lỗi | Mọi `error !== 0` coi là chưa gửi, chỉ log mã và lời Zalo | Ghi lại mã thật khi gặp hết 48 giờ / token hết hạn để lên bảng nhãn nếu cần |
| 5 | Quyền gửi tin CSKH | OA cần quyền gửi tin tư vấn | Kiểm ở trang quản trị ứng dụng Zalo |

## Cách an toàn khi hợp đồng lệch
Lỗi mạng, `error !== 0` hay thiếu token đều trả `false`/`UNKNOWN`, nơi gọi bỏ kênh OA và ghi lý do. Ngoại lệ: lỗi DB khi đọc token (`getAccessToken`) vẫn ném ra; bộ xử lý bắt và đánh dấu FAILED, thông báo thiện chí giữ PENDING (thà bỏ một tin còn hơn gửi hai). Lệch hợp đồng nên chỉ làm tin không đi, không làm hỏng đơn hàng.
