# W192 — Thưởng ảnh đánh giá + chữ nhắc (NHÁP, chờ chủ duyệt)

Trạng thái: **nháp**. Không đổi mẫu thông báo thật, không đổi cờ, không gửi tin nào. Chủ duyệt xong mới đưa vào hệ thống (xem "Cách áp dụng").

## 1. Phát hiện cần chủ biết trước

Mẫu `REVIEW_REQUEST` đang chạy nói: "lần đầu đánh giá mỗi sản phẩm được cộng Điểm Xanh". Khi bật cờ `reviews.green_corner_enabled`:
- Bảng thưởng cũ (chữ 5.000, ảnh 10.000, video 15.000) **ngừng**.
- Đánh giá chỉ chữ hiện ngay nhưng **không** được điểm.
- Chỉ đánh giá có ảnh/video thật, được admin duyệt, mới nhận `reviews.photo_reward_points` (mặc định 100 Điểm Xanh = 100đ), mỗi dòng đơn một lần, mỗi khách tối đa `reviews.photo_reward_daily_cap` (mặc định 3) đánh giá được thưởng cho các đánh giá viết cùng ngày.

Nghĩa là: bật cờ mà giữ chữ nhắc cũ thì khách viết chữ theo lời mời nhưng không có điểm. Cần đổi chữ cùng lúc bật cờ.

Nguồn: bảng thưởng cũ dừng ở `reviews.service.ts` `createFirst` (dòng ~362-366); thưởng ảnh trả ở `approve` (dòng ~845-864); cấu hình `apps/api/prisma/seed.ts:146-149`. Mẫu `REVIEW_REQUEST` trên PROD đến từ migration `20261010190500_order_review_invite_second_order` (seed `seed.ts:926` cùng chữ).

**Thưởng tính theo từng lần mua (dòng đơn), không phải "lần đầu mỗi sản phẩm"** khi cờ bật: khách mua lại cùng món mỗi tháng và đăng ảnh mỗi lần vẫn được thưởng mỗi lần; chỉ admin duyệt chặn được. Mô hình chi phí bên dưới chỉ tính lượt mời đầu (lời mời bỏ qua món khách từng đánh giá), nên **chưa gồm** chi cho khách mua lại. Khuyên: admin không duyệt thưởng ảnh lặp rõ ràng, hoặc giữ mức thưởng ≤ 1.000.

## 2. Chữ nháp `REVIEW_REQUEST`

Ràng buộc kỹ thuật: mẫu này chỉ điền được `{{order_code}}` và `{{product}}` (`apps/api/src/modules/notifications/notification-variables.ts:52`). Dùng biến khác thì khách nhận chỗ trống. Vì vậy **không ghi con số điểm** trong chữ (số nằm ở cấu hình, đổi được, sẽ lệch chữ). Muốn ghi số thì cần thêm biến `points` ở mã: việc riêng, không làm ở gói này.

| Bản | Chữ |
|---|---|
| Hiện tại (đang chạy) | Đơn {{order_code}} đã đến tay bạn. Bạn thấy {{product}} thế nào? Viết đánh giá để giúp người mua sau, lần đầu đánh giá mỗi sản phẩm được cộng Điểm Xanh 🌿 |
| **A (khuyên dùng)** | Đơn {{order_code}} đã đến tay bạn. Bạn thấy {{product}} thế nào? Đánh giá kèm ảnh thật của bạn có thể nhận Điểm Xanh sau khi được duyệt 🌿 |
| B (ngắn) | Đơn {{order_code}} đã đến. Gửi ảnh và vài dòng về {{product}}, được duyệt có thể nhận Điểm Xanh 🌿 |
| C (nhấn giúp người mua sau) | Đơn {{order_code}} đã đến tay bạn. Một tấm ảnh thật của {{product}} giúp người mua sau chọn đúng, và có thể giúp bạn nhận Điểm Xanh khi đánh giá được duyệt 🌿 |

Vì sao khuyên A: nói đúng điều kiện (có ảnh, được duyệt), không hứa điều cờ không còn làm, giữ gần câu cũ, ngắn. Dùng "có thể nhận", không dùng "là nhận": duyệt xong vẫn có thể được 0 điểm khi chạm trần ngày (ví dụ lời mời ghi "A và 3 sản phẩm khác", khách đăng 4 ảnh cùng ngày, cái thứ 4 không có điểm), dòng đơn đã trả hàng, dòng đã thưởng, hoặc cấu hình = 0. Khi `{{product}}` là "A và N sản phẩm khác" cả ba bản vẫn đọc được (tên sản phẩm không đứng giữa câu hỏi).

Kênh: mẫu được tạo là `INAPP` (seed + migration `20261010190500`). Tin chỉ đi ZNS nếu hàng trên PROD đã bị đổi sang kênh `ZNS` kèm `zaloTemplateId`; khi đó chữ khách nhận là mẫu Zalo đã duyệt, sửa `bodyTemplate` không đổi tin đó. Cần chủ cho kiểm kênh của hàng này trên PROD (chỉ đọc) trước khi tin chữ mới sẽ đến khách. Bản nháp viết cho kênh trong app.

## 3. Chi phí điểm theo tháng (mô phỏng, KHÔNG phải số thật)

**Không đọc PROD** (không được phép trong phiên này), nên mọi đầu vào là giả định để chủ thay số.

Công thức: `đơn giao/tháng × tỉ lệ viết đánh giá × tỉ lệ có ảnh × 90% được duyệt × mức thưởng`.
Chi phí thật = điểm phát ra × tỉ lệ đổi điểm (giả định 60%; điểm hết hạn và điểm không đổi không tốn tiền).
Trần ngày (3 đánh giá/khách/ngày) hầu như không chạm với khách thường, nên không tính vào.

Ba kịch bản hành vi (sau khi có lời nhắc kèm ảnh):

| Kịch bản | Viết đánh giá / đơn | Có ảnh / đánh giá |
|---|---|---|
| Thấp | 4% | 25% |
| Vừa | 8% | 40% |
| Cao | 12% | 55% |

Ba mức thưởng: **100** (mặc định trong mã; PROD có thể đã đổi, chưa đọc), **1.000**, **5.000** Điểm Xanh (tối đa của cấu hình là 20.000).

**Mốc so sánh quan trọng:** nếu cờ đang TẮT thì hôm nay mỗi lần đánh giá đầu tiên của một sản phẩm được 5.000 (chỉ chữ), 10.000 (ảnh) hoặc 15.000 (video) Điểm Xanh ngay lúc gửi. Mô hình trên chỉ tính chi **mới** khi bật cờ; so với chi hiện tại (cùng giả định, ~5.000đ/đánh giá), bật cờ ở mức 1.000 hoặc 5.000 nhiều khả năng là **giảm** chi, không tăng. Chưa tính số liệu thật nên đây là hướng, không phải kết luận.

Chi phí thật/tháng (đ), giả định đổi 60%:

| Đơn/tháng | Kịch bản | 100đ | 1.000đ | 5.000đ |
|---|---|---|---|---|
| 300 | Thấp | 180 | 1.800 | 9.000 |
| 300 | Vừa | 540 | 5.400 | 27.000 |
| 300 | Cao | 1.080 | 10.800 | 54.000 |
| 1.000 | Thấp | 540 | 5.400 | 27.000 |
| 1.000 | Vừa | 1.740 | 17.400 | 87.000 |
| 1.000 | Cao | 3.540 | 35.400 | 177.000 |
| 3.000 | Thấp | 1.620 | 16.200 | 81.000 |
| 3.000 | Vừa | 5.160 | 51.600 | 258.000 |
| 3.000 | Cao | 10.680 | 106.800 | 534.000 |

Số đánh giá ảnh được duyệt/tháng (Thấp / Vừa / Cao): 300 đơn: 3 / 9 / 18; 1.000 đơn: 9 / 29 / 59; 3.000 đơn: 27 / 86 / 178.

Đọc nhanh:
- Mức 100 gần như không tốn tiền, nhưng 100đ khó đủ để khách chụp và gửi ảnh. Chưa có số liệu để nói nó có kéo thêm ảnh hay không.
- Mức 1.000 ở 1.000 đơn/tháng tốn khoảng 5–35 nghìn đ/tháng.
- Mức 5.000 chỉ nên thử khi mức 1.000 không đủ kéo; ở 3.000 đơn/tháng kịch bản Cao tốn khoảng 534 nghìn đ/tháng.
- Bảng thưởng cũ lúc gửi (ảnh 10.000, video 15.000) cao hơn cả mức 5.000: bật cờ mà không đổi `reviews.photo_reward_points` là **hạ** thưởng ảnh từ 10.000 xuống giá trị cấu hình (100 nếu PROD còn mặc định).

**Việc để chủ quyết:** (a) mức thưởng 100 / 1.000 / 5.000; (b) chọn bản chữ A/B/C; (c) cho đọc số đơn giao và tỉ lệ đánh giá thật trên PROD để thay giả định (chỉ đọc).

## 4. Cách áp dụng (khi chủ duyệt; KHÔNG làm ở W192)

0. **Điều kiện bắt buộc trước khi bật cờ:** Mini App bản có Góc Sống Xanh đã lên Zalo. Bản cũ cho chọn 5 ảnh (máy chủ báo lỗi quá 3 ảnh), báo đánh giá chờ duyệt là "đã ẩn" và vẫn hứa thưởng 10.000 lúc gửi (ghi chú sẵn trong cấu hình PROD, migration `20261118142510_review_green_corner`).
1. Đặt `reviews.photo_reward_points` theo mức chủ chọn (giới hạn 0–20.000). Đây là ghi cấu hình PROD: cần chủ duyệt.
2. Sửa chữ `REVIEW_REQUEST` ở trang quản lý mẫu thông báo (hoặc migration cập nhật mẫu): `seed.ts:926` là `createOnly`, nên đổi ở seed không ghi đè mẫu đã có trên PROD.
3. Bật `reviews.green_corner_enabled` cùng lúc hoặc sau bước 2, không trước.
4. Theo dõi tuần đầu: số đánh giá chờ duyệt, điểm phát ra, ảnh bị admin gỡ.
5. Tin mời đã gửi trước lúc đổi (cửa sổ mời tối đa 7 ngày, `review.invite_max_age_days`) vẫn mang chữ cũ "lần đầu đánh giá … được cộng Điểm Xanh": khách viết chữ theo tin đó sẽ không được điểm. Dự kiến vài phản hồi tuần đầu; chuẩn bị sẵn một câu trả lời mẫu cho hỗ trợ.
