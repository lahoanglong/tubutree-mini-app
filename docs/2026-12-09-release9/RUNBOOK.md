# Release #9 Tubu: deploy trước 10/12 (xếp SAU #8), 0 migration

Nhánh `wave/w272r9-release`, gốc `wave/w246r8-release` (release #8). **Chỉ deploy SAU khi #8 đã lên PROD** (nhánh #9 chứa nguyên #8). SHA phát hành = đầu nhánh lúc đẩy; PHẢI trùng `git rev-parse origin/main` sau khi đẩy. **0 migration, chỉ cộng thêm, mọi cờ mới TẮT.** Bổ sung cho [release #8](../2026-12-05-release8/RUNBOOK.md) và [docs/launch/deploy-rollback-runbook.md](../launch/deploy-rollback-runbook.md); ở đây chỉ phần riêng của #9. Cách chạy ba script dep1/dep2/dep3 và lệnh SSH giống hệt #8.

## Gộp gì
| Wave | Việc | Khách thấy ngay? |
|---|---|---|
| W264 | Mốc 00:00 giờ VN quanh 12.12: ngày trần của mã giảm giá admin nhập qua API đọc theo giờ VN ("2026-12-12" hết lúc 23:59:59.999 VN, bắt đầu lúc 00:00 VN); DTO Giờ vàng + combo từ chối mốc thiếu múi giờ (400); hạn điểm cộng tháng theo lịch VN; 18 spec giả đồng hồ | Không (chỉ ảnh hưởng người nhập ngày ở admin và hạn điểm MỚI) |
| W273 | Lỗi `PRICE_CHANGED` khi Giờ vàng hết suất lúc đặt: Mini + web nêu đúng món, giá mới, giá trước, nút "Bỏ món" | **Có** (chỉ khi gặp lỗi giá đổi lúc đặt) |
| W267 | Mini thanh toán: nhớ lần đặt chưa rõ kết quả qua lần dựng lại màn (mạng chậm/rớt), không đặt trùng | Có (chỉ khi mạng rớt giữa lúc đặt) |
| W276, W265, W266, W269, W278 | Chỉ test: sửa 2 spec race cũ (`reference-seed`, `w42`), kiểm số trang Theo dõi 12.12, chặn cờ mới mặc định BẬT, công tắc tắt khẩn, e2e ảnh 375px PRICE_CHANGED | Không |
| W279, W281, W285, W286, W288, W270, W289 | Gộp ở W290 (đủ 7 nhánh, tất cả đã vào): công tắc admin cho `catalog.qa_customer_answers_enabled`; cảnh báo tự động 12.12 (`admin.campaign_alert_enabled`); xoá cache cấu hình chéo tiến trình (`config.cross_process_invalidate_enabled`); đếm 5xx qua Redis (`ops.server_error_store`); header `Retry-After` cho 503 đặt đơn; gộp tin Giờ vàng/giỏ bỏ quên sau cờ (`notify.flash_starting_group_enabled`, `remarketing.cart_abandon_daily_cap_enabled`, `remarketing.cart_abandon_low_stock_wording_enabled`); bộ lọc "Đơn Giờ vàng" ở tab Đơn hàng (`admin.orders_flash_filter_enabled`). Commit gộp: W279 `c5e14b1ac`, W285 `71a63df5a`, W286 `872b9c992`, W281 `613512c2f`, W288 `5b7bdc960`, W270 `1791be890`, W289 `e74e8b28b` (sau đó sửa `5e0ed629b`, `3e277d515`). | Không (đều sau cờ TẮT, trừ `Retry-After`) |

Không gồm: W243 (để sau 12.12), W259 (T2 chưa xong lúc viết).

## Kiểm trước (đọc PROD chỉ đếm/health; hỏi chủ trước khi đọc)
1. `git -C /opt/tubutree rev-parse HEAD` = SHA phát hành của #8 (xem done của #8), `git status --short` rỗng, `docker ps` api/web healthy; sai thì DỪNG, hỏi.
2. `git fetch origin && git rev-parse origin/main` = SHA phát hành của #9. Chưa đẩy thì: `git push origin wave/w272r9-release:main` (fast-forward từ SHA #8; không --force). Chỉ khi chủ cho phép.
3. Giờ: tránh ±7 phút quanh :00/:30; KHÔNG trong 20:30–23:30; xong trước 10/12 và KHÔNG gần 12.12.
4. Đĩa VPS < 85% (`df -h /`); ≥ 80% thì `docker builder prune -f` trước khi build.
5. Kiểm lại mã 12.12 có sẵn (đọc 2 dòng, chỉ đọc): `TUBU1212`, `XANH1212` có `endAt` = `2026-12-12T16:59:59.000Z`. Bản #9 không đổi dữ liệu này (xem "Giới hạn đã biết").

## Trình tự (0 migration)
Giống #8: **dep1** `<SHA>` (build, giữ image cũ `:prev-<sha8 của #8>` + `:rollback`, `.pending-migrations` phải 0 dòng) → **dep2** `<SHA> 0` (API ngừng ~25 giây; chỉ chạy trong cửa sổ) → **dep3** (go-live post-deploy, smoke, log 10 phút; rồi `mkdir -p /root/golive-archive/<sha8> && mv .golive-pre.txt .golive-post.txt /root/golive-archive/<sha8>/`).

## Kiểm sau, từng mục
- Chung: `/api/health` ok; web `/`, `/san-pham`, một trang món 200; `GET /flash-sales/active` 200; 10 phút sau container healthy, `docker compose logs --since 10m api | grep -i error` không có lỗi mới.
- **Mốc giờ VN (W264):** không có dữ liệu đổi. Đọc lại 2 dòng mã 12.12 như bước 5 (không đổi). Tạo mã/đợt Giờ vàng thử trên PROD là GHI PROD: chỉ làm khi chủ duyệt; nếu làm, nhập ngày kèm múi giờ (`...Z` hoặc `+07:00`) và xoá/tắt sau.
- **Hộp PRICE_CHANGED (W273):** không dựng lại được trên PROD an toàn. Đã kiểm bằng test + ảnh 375px (`/Users/longla/Desktop/w273-shots/`). Sau deploy chỉ theo dõi: số `400 PRICE_CHANGED` ở log đặt đơn không tăng bất thường so với trước.
- **Mini thanh toán (W267):** dựng ZMP mới nếu chủ muốn có hộp mới và việc nhớ lần đặt; Mini cũ vẫn chạy với API #9. Kiểm kích thước gói entry Mini so với trần trước khi dựng (chưa đo ở #9 lúc viết).
- **Cờ mới đều TẮT:** đọc `select key,value from system_configs where key in ('admin.campaign_alert_enabled','config.cross_process_invalidate_enabled','catalog.qa_customer_answers_enabled')` phải không có dòng hoặc `false`; `ops.server_error_store` không có dòng hoặc `memory`.

## Bật cờ (sau deploy, từng cờ, chủ quyết; KHÔNG bật trong cửa sổ deploy)
| Cờ | Ghi chú |
|---|---|
| `admin.campaign_alert_enabled` | Cảnh báo tự động 12.12 tới ADMIN trong app. Đề xuất bật tối 11/12. Ngưỡng mặc định (lỗi cổng 20%, 5xx 20, đơn tụt 50%) là ước lượng: chủ chốt trước khi bật |
| `config.cross_process_invalidate_enabled` | Chỉ cần khi chạy ≥ 2 instance API: tắt cờ khẩn tới mọi instance trong vài giây thay vì ≤ 60 giây |
| `ops.server_error_store` = `redis` | Chỉ khi ≥ 2 instance, để trang Theo dõi 12.12 và cảnh báo thấy tổng 5xx. Đặt ở tab Cấu hình |
| `catalog.qa_customer_answers_enabled` | Hỏi đáp: hiện câu trả lời của khách. Chủ duyệt chữ trước |
| cờ của W270 (gộp tin Giờ vàng, giỏ bỏ quên 1 tin/24h) | Mẫu CART_ABANDONED chưa có `{{urgency}}` nên cờ "khan hàng" chưa có tác dụng; chủ chốt trước khi bật |

## ZNS: hàng `notifications` và việc quay image (W402b, bản #9 mở rộng)
Từ w402b, job `zns-send` không còn mang số điện thoại (worker tra số từ log). Image cũ (bản #8 trở xuống) gặp job mới sẽ đóng log `FAILED` và tin của khách MẤT. Nên **trước khi quay image về bản #8, phải xả hàng `notifications`** (hoặc đối soát theo "Đường 2"), chi tiết ở [runbook chính, mục Cảnh báo quay image xuống dưới bản w402b](../launch/deploy-rollback-runbook.md).
- Xả trước: giữ API #9 chạy tới khi ba lệnh đều ra `0` (ngoài giờ yên tĩnh 21–8 giờ hàng thường về 0 trong vài phút): `redis-cli llen bull:notifications:wait`, `zcard bull:notifications:delayed`, `llen bull:notifications:active` (qua `$DC exec -T redis`).
- Không xả được (đang giờ yên tĩnh hoặc quay gấp): quay ngay rồi đối soát log ZNS `PENDING/RETRYING` từ giờ deploy (ĐỌC/GHI PROD: cần chủ cho phép).
- Kiểm sau deploy #9: đọc 3 lệnh trên chỉ để biết hàng đang có bao nhiêu job; không ghi gì.

## Hoàn tác (từ nhẹ tới nặng; 0 migration nên không đảo lược đồ)
1. Tắt cờ ở trang Bật/tắt tính năng (hoặc tab Cấu hình): tức thì, không mất dữ liệu.
2. **Quay image cũ** (runbook chính mục 7.2): `docker tag tubutree-api:prev-<sha8 #8> tubutree-api:latest` và `tubutree-web:prev-<sha8 #8> → latest`, rồi `docker compose -f docker-compose.vietnix.yml up -d --no-build --no-deps api web`. `git -C /opt/tubutree reset --hard <SHA #8>` chỉ khi chủ cho phép (cây VPS phải khớp image). Kiểm `/api/health`. Không cần `rollback.sql`: #9 không thêm bảng/cột.
3. Khôi phục từ backup (runbook chính 7.3): chỉ khi 1–2 không đủ; dùng `.rollback-dump`.
- Quay #9 KHÔNG hoàn tác #8; quay #8 xem [RUNBOOK #8](../2026-12-05-release8/RUNBOOK.md).
- Quay riêng W264: mã/đợt đã tạo bằng ngày trần vẫn giữ giá trị đã lưu; điểm đã cộng giữ hạn đã lưu. Không có dữ liệu cần đảo.
- Muốn gỡ một wave rồi vẫn giữ #9: revert commit gộp tương ứng (W264 `55eba5e97`, W273 `6247e5373`, W267 `35a2a27be`; W279 `c5e14b1ac`, W285 `71a63df5a`, W286 `872b9c992`, W281 `613512c2f`, W288 `5b7bdc960`, W270 `1791be890`, W289 `e74e8b28b`; hai commit sửa sau gộp `5e0ed629b`, `3e277d515` đi kèm W281/W286/W285/W289, revert cả khối nếu gỡ một wave), rồi build lại: chỉ làm khi chủ cho phép.

## Giới hạn đã biết
- Mã 12.12 (TUBU1212/XANH1212) và ô giờ ở web admin đặt hạn `23:59:59.000`, mất 999 ms cuối ngày 12/12: sửa cần ghi PROD (chủ duyệt).
- Hạn điểm: cron 01:00 trừ lô `expiresAt <= now`, còn tin nhắc ghi "hết ngày D": lô hết hạn 00:00–01:00 VN ngày D bị trừ sớm hơn lời nhắc. Chờ chủ chốt.
- Voucher tự cấp hết đúng giờ cấp + 30 ngày nhưng tin báo chỉ ghi ngày.
- Câu W273 "Giờ vàng đã hết suất" cũng hiện khi Giờ vàng hết GIỜ hoặc vượt giới hạn mỗi khách: chờ chủ duyệt chữ trung tính hơn.
- `@IsZonedDateString` nhận `2026-12-12T23Z` mà `new Date` không đọc được → 500 thay vì 400 (admin, có từ trước).
- Mini (W267): bản đặt đã nhớ có thể kẹt ở màn "giỏ đã trống" sau khi mạng về rồi Thử lại; tự hết khi thoát vào lại; "Kiểm tra lại" gửi đúng khoá cũ nên không đặt trùng. Bản nhớ lưu mã số thuế/email hoá đơn trong localStorage tối đa 30 phút.
- Chưa chạy lại cả bộ race sau W276/W278 và sau phần gom của T1 (xem done W272/W290).
