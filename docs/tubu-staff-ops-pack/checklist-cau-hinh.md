# Checklist cấu hình: ảnh đóng gói R2 + chấm công (cụm #15)

Nhánh `feat/tubu-staff-ops-pack` = w316 (đồng ý định vị) + w358 (chấm công web) + w345/w345c (ảnh đóng gói + dọn hạn lưu). Mọi cờ TẮT mặc định. Bật gì trên PROD cần chủ đồng ý từng cờ.

## Migration (2, đều bảng mới rỗng, đã khai ở IMAGE_COMPATIBLE_MIGRATIONS)
- `20261207110000_tubu_w345_packing_photos`: 2 enum + bảng `packing_photos` + 2 chỉ mục, không khoá ngoại.
- `20261207120000_tubu_w316_staff_consents`: enum + bảng `staff_consents` + chỉ mục duy nhất + FK CASCADE về `users` (khoá ngắn trên `users`, lock_timeout 5 giây).
- Image cũ không đọc, không ghi hai bảng này; rollback image không cần đảo migration.

## A. Ảnh đóng gói trên Cloudflare R2 (`PACKING_R2_*`)
Biến môi trường của API (file `.env` trên VPS; mẫu đã có ở `.env.production.example`). Thiếu một biến bắt buộc thì kho tắt êm, route ảnh trả 503.

| Biến | Bắt buộc | Ghi chú |
|---|---|---|
| `PACKING_R2_ACCOUNT_ID` | có | chỉ chữ và số (Cloudflare account id) |
| `PACKING_R2_ACCESS_KEY_ID` | có | token API tạo ở R2 → Manage API tokens |
| `PACKING_R2_SECRET_ACCESS_KEY` | có | không ghi vào log, chat, ticket |
| `PACKING_R2_BUCKET` | có | chữ thường, số, `-`, `.` |
| `PACKING_R2_ENDPOINT` | không | chỉ cho MinIO thử; PROD để trống |

- [ ] Tạo bucket RIÊNG, khác bucket video (`R2_BUCKET`). KHÔNG bật truy cập công khai, KHÔNG gắn tên miền.
- [ ] Token API chỉ quyền Object Read & Write trên đúng bucket này.
- [ ] CORS của bucket: ảnh đi thẳng từ máy nhân viên lên R2 bằng URL ký (PUT), nên bucket phải cho phép PUT từ nguồn web Tubu và nguồn webview Mini App, header `Content-Type` và `Cache-Control`. Chưa kiểm trên R2 thật: thử một lần ở máy thật trước khi bật cờ.
- [ ] Điền 4 biến vào `.env` VPS, khởi động lại API. Kiểm: route ảnh không còn 503.
- [ ] Giới hạn trong mã (không cấu hình): tối đa 6 ảnh/đơn, 5 MB/ảnh, chỉ `image/jpeg` và `image/webp`, URL ký sống 300 giây, ảnh chỉ ADMIN được ẩn.
- [ ] Cờ `packing.photos_enabled` (false): bật SAU khi kho R2 chạy. Cờ này cũng mở tra mã đơn ở bàn đóng gói (w317).
- [ ] Hạn lưu: `retention.packing_photos_days` (mặc định 90, sàn 30, chủ chốt số ngày) và `retention.packing_photos_purge_enabled` (false = chỉ đếm). Bật dọn chỉ khi chủ đã chốt số ngày: xoá thật cả tệp R2 và dòng ảnh, KHÔNG khôi phục. Job chạy 04:50 mỗi đêm, cũng dọn ảnh tải lên dở quá 7 ngày. Nên chạy tắt vài đêm, xem số "sẽ xoá" rồi mới bật.

## B. Chấm công (`attendance.*`, bảng Cấu hình ở admin)
Chốt chặn chính là IP Wi-Fi kho. API lấy IP từ `req.ip` (Express `trust proxy=1`, IP thật sau Caddy).

| Khoá | Mặc định | Việc |
|---|---|---|
| `attendance.office_ips` | `[]` | Danh sách IP/CIDR của Wi-Fi kho, ví dụ `["203.0.113.10", "203.0.113.0/28"]` |
| `attendance.enforce_ip` | `true` | Kiểm IP. Rỗng `office_ips` thì coi như chưa có IP để kiểm |
| `attendance.office_lat` / `office_lng` | `null` | Toạ độ kho |
| `attendance.radius_m` | 150 | Bán kính cho phép, mét |
| `attendance.late_grace_min` / `checkin_early_min` | 30 / 60 | Trễ cho phép, vào sớm tối đa (phút) |
| `attendance.heartbeat_stale_min` | 10 | Quá số phút không có nhịp thì phiên coi là bỏ |
| `attendance.out_of_range_max_count` / `_max_min` | mặc định trong mã | Trần số lần và số phút ra ngoài vùng |
| `attendance.web_checkin_enabled` | false | Chấm công trên web |
| `attendance.location_consent_required` | false | Bắt nhân viên bấm đồng ý định vị |

- [ ] Hỏi nhà mạng/IT kho IP công cộng TĨNH của Wi-Fi. IP động thì `office_ips` sai sau vài ngày. Kiểm IPv6: nếu máy ra internet bằng IPv6, IPv4 kho không khớp.
- [ ] Nhập `attendance.office_ips` (JSON mảng chuỗi). Từ máy ở Wi-Fi kho mở trang trạng thái chấm công, đối chiếu IP API thấy.
- [ ] `attendance.web_checkin_enabled` chỉ có tác dụng khi đang kiểm IP (`enforce_ip` true VÀ `office_ips` không rỗng); không nới điều kiện IP. Nhập IP trước, bật cờ sau.
- [ ] `attendance.location_consent_required`: bật CHỈ khi chủ đã duyệt chữ đồng ý và nhân viên đã dùng bản Mini App có hộp đồng ý (nhánh này đổi Mini App: cần ZMP bản mới). Bật sớm thì nhân viên bản cũ không vào ca được.
- [ ] Thử một ca thật: vào ca, nhịp, ra ca; thử từ mạng ngoài kho phải bị từ chối.

## Thứ tự bật đề xuất
1. Deploy (hai migration chạy, mọi cờ tắt) → kiểm API khởi động, `go-live` db-checks xanh.
2. Điền `PACKING_R2_*`, thử CORS, rồi bật `packing.photos_enabled`.
3. Nhập `attendance.office_ips` (+ toạ độ, bán kính), thử ca thật.
4. Bật `attendance.web_checkin_enabled`.
5. Chủ duyệt chữ đồng ý, đẩy ZMP mới, bật `attendance.location_consent_required`.
6. Chốt số ngày lưu ảnh, chạy dọn chế độ đếm vài đêm, rồi mới bật `retention.packing_photos_purge_enabled`.
