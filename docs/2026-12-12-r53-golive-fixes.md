# R53 – Sửa theo review go-live (12/12)

Nguồn: mục 3 của review go-live. Nhánh `feat/tubu-r53-golive-fixes` (gốc `origin/main` bef3ab162) và `feat/tubu-r53b-live-flag-gaps` (gốc nhánh R49). Không push, không deploy, không bật cờ, không ghi PROD.

## Đã làm (mỗi việc một commit, có test)
| Việc | Nội dung |
|---|---|
| 3 | Câu báo theo loại tài khoản: tài khoản email nghe "Xác minh số điện thoại để nhận ưu đãi", không bảo đăng nhập Zalo. Hàm `realUserRequiredMsgFor` / `guestPointsMsgFor` ở `real-user.ts`, dùng ở coupon, coupon-claim, nhóm mua chung, game, season pass. Hằng cũ giữ nguyên cho khách vãng lai (client cũ so khớp "đăng nhập Zalo"). |
| 4 | Go-live: FAIL `login.entry_path` khi không có cách đăng nhập web nào chạy được (email, SĐT, Google) VÀ `web.guest_checkout_enabled` tắt; WARN `env.turnstile`, `env.phone_otp`. Dòng FAIL nằm ở `db-checks.ts` (cờ mua không đăng nhập là cấu hình DB, `env-checks.ts` chỉ thấy biến môi trường). |
| 5 | Nút "Giao vận" hỏi xác nhận như "Đã giao hàng". |
| 6 | `orderStatusLabel` / `paymentStatusLabel` gặp trạng thái lạ trả "Đang xử lý", không lộ mã tiếng Anh; test trạng thái lạ. |
| 7 (chữ) | "CSKH" → "Tubu Tree" ở `marketplace-claim-copy.ts`; nhãn "Chờ bạn đăng nhập để nhận điểm"; tin huỷ điểm chỉ mang lý do chọn từ danh sách `VOID_NOTICE_REASONS` (API nhận `noticeReason` tuỳ chọn), không bao giờ mang chữ admin gõ; câu chung mới "đơn chưa đủ điều kiện tích điểm" (hết lặp ý). |
| 8 | Trang đơn khách vãng lai (`/don/[code]`, cũng là màn sau khi đặt): khối "Cần đổi trả hoặc huỷ? Nhắn Tubu Tree" + hotline lấy từ cấu hình, nút "Chép mã đơn". Chỉ web, không đổi API. |
| 11 | Thư xác nhận đơn: "Xu" → "Điểm Xanh", "(COD)" → "Trả tiền khi nhận hàng", thêm hạn chuyển khoản (giờ lấy từ `orders.pending_payment_ttl_hours`). |
| 12 | Chính sách thanh toán mặc định bỏ ZaloPay và "thanh toán trực tuyến"; test không còn ZaloPay/VNPay ở thanh-toan và doi-tra. |
| 9 | Email dự phòng: MSS chỉ gửi được lời mời kết bạn (`RESULT_SENT` + `stranger`) thì vẫn gửi email nếu khách có email (hook ở `MssOrderEventSender.settle`, chạy nền). Thêm email "đang giao" và "đã huỷ" (`order.shipping`, `order.cancelled`), mỗi sự kiện một khoá chống trùng (`order-email:<mã>:<sự kiện>`); chỉ gửi khi đơn còn đúng trạng thái. Luật chặn cấp đơn chỉ áp cho hai tin xác nhận và không tính tin người lạ. Vẫn sau cờ `notify.order_email_fallback_enabled` (mặc định tắt). Cron quét bù chỉ lo hai tin xác nhận như cũ, KHÔNG quét bù email "đang giao"/"đã huỷ" hay lời mời nếu API tắt đúng lúc. |
| 10 | Khoá `vouchers.winback_enabled` (mặc định TẮT, không có dòng DB) cho cron win-back 2 giờ sáng; có thẻ ở Bật/tắt tính năng, luật `assertBoolean`. Mã chào mừng 30k không đụng. Test cờ tắt, `"true"` chuỗi, thiếu dòng đều không cấp. |
| 2 (nhánh r53b) | Cờ `miniapp.live_enabled` tắt: nút "Mở Zalo Mini App để xác minh" ở Kho quà ẩn; link CTV (`content-kit`) là `https://tubutree.com/san-pham/<slug>?ref=<mã>`; thẻ chiến dịch hộp hàng: API dựng link web (`https://tubutree.com`, màn tích điểm là `/quet-ma`), `claim-url-base` trả thêm `miniappLive`, panel admin cảnh báo. |

## Chưa làm / cần chủ
- Việc 3, phần giao diện: R53 không làm; R60 làm xong, xem mục "R60" bên dưới.
- Việc 7: chưa có ô chọn lý do trên màn admin (API đã nhận `noticeReason`; màn admin cần thêm ô chọn và `shared-types`).
- Việc 12: chữ chính sách trên PROD nằm ở DB (`legal.thanh-toan`, gieo bởi migration W168, admin có thể đã sửa), đổi mặc định trong mã không đổi trang PROD. Chủ/admin phải sửa tay ở admin: xoá dòng "ZaloPay: áp dụng khi hình thức này được hiển thị…" và đổi "Chuyển khoản, Ví Tubu hoặc thanh toán trực tuyến" thành "Chuyển khoản hoặc Ví Tubu". Chưa kiểm được chữ `doi-tra` trên PROD (không đọc DB PROD).
- Việc 11 và phần email của việc 9 nằm chung một commit (cùng sửa `order-confirm-email*`, không tách được sạch).
- Việc 7 trên R49: `marketplace-claim-copy.ts` cũng bị R49 sửa (+10 dòng); gộp có thể phải giải xung đột nhỏ ở dòng `support`.

## R60: gắn số điện thoại bằng mã (việc 3, nhánh feat/tubu-r60-phone-link)
- Cờ `auth.phone_link_enabled` (thẻ Bật/tắt tính năng), mặc định TẮT. Tắt thì `POST /api/auth/phone-link/request|verify` trả 404 và ô gắn số ẩn.
- Bật được khi kênh gửi được mã gắn số: `PHONE_OTP_CHANNEL=mss` đủ biến MSS, hoặc `zns` có `PHONE_OTP_ZNS_LINK_TEMPLATE_ID`. Không cần `PHONE_OTP_ENABLED`. Go-live có dòng `env.phone_link`.
- Tin báo "số vừa gắn vào một tài khoản" chỉ gửi qua ZNS có `PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID`. MSS chưa có route gửi tin thường.
- Mẫu tin trong app `PHONE_LINK_REMOVED` nạp bằng seed-reference (`createOnly`). Chạy seed trên PROD trước khi bật cờ.
- Luật: cần đăng nhập, chỉ web (CORS chỉ origin shop), Turnstile như đăng nhập SĐT. Mã riêng mục đích, buộc theo tài khoản. Chung trần gửi mã SĐT, thêm 5 lần xin mã mỗi giờ mỗi tài khoản.
- Số đã thuộc tài khoản khác: 409, không gộp, ghi sổ admin cả hai bên, mời khách nhắn Tubu Tree.
- Ngoại lệ: số chỉ là số tự gõ chưa xác minh của tài khoản Email khách thường (CUSTOMER, không bị khoá). Người qua mã thắng. Gỡ số bên kia và gắn số bên này trong cùng một transaction; một câu ghi hụt thì cả lượt quay lại, khách nhận 409 thử lại. Số Zalo thật, số đã xác minh, số của nhân sự/CTV hay tài khoản bị khoá không bị gỡ.
- Tài khoản mất số tự gõ không mất claim hay điểm: số chưa xác minh không kéo claim/điểm theo số (`linkableMemberPhone` đòi số đã xác minh).
- Log và sổ admin chỉ có số đã che (`091****678`).
- Chưa làm: tin báo qua MSS; công cụ gộp tài khoản admin chưa nhận ca SĐT bị từ chối (CSKH xử lý tay); PO duyệt chữ ô gắn số (`apps/web/src/lib/phone-link.ts`), tin mã MSS, tin `PHONE_LINK_REMOVED`.
