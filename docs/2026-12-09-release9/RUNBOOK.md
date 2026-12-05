# Release #9 Tubu (ứng viên mở rộng): deploy **06/12 lúc 09:10** (nếu đủ điều kiện, xem "Kiểm trước" mục 0), nếu không thì 08/12; 1 migration, mọi cờ mới TẮT

Nhánh `wave/tubu-w383q-r9-ext2`, gốc `origin/main` = `428936e57` (release #8 bản (a), ĐÃ LIVE). Đẩy lên `main` là fast-forward. SHA phát hành = đầu nhánh lúc chủ cho đẩy, ghi ở `/tmp/waves/tubu/tubu-w302-tb01.done.md` (mục cuối) và PHẢI trùng `git rev-parse origin/main` sau khi đẩy. Bổ sung cho [release #8](../2026-12-05-release8/RUNBOOK.md) và [docs/launch/deploy-rollback-runbook.md](../launch/deploy-rollback-runbook.md); cách chạy dep1/dep2/dep3 và lệnh SSH giống hệt #8.

**Khác bản #9 cũ (nhánh `wave/w272r9-release`, đã bỏ):** nay có **1 migration**, và gồm cả R10-B, W380/W424 (Chọn sơ sơ), W402b, W418, W300b/c, W423/W423e, hotfix Refill. Dùng `dep2 <SHA> 1`, KHÔNG dùng `0` (dep2 dừng nếu `.pending-migrations` khác số mong đợi, trước khi ngừng API).

## Migration (1)
`20261204130000_tubu_w424_waste_received_over_declared`: DROP + ADD hai CHECK trên `waste_request_lines` (`waste_request_lines_declared_chk`: `declaredQty >= 1 OR (declaredQty = 0 AND receivedQty IS NOT NULL AND receivedQty >= 1)`, tức cho dòng khai = 0 chỉ khi đã có số nhận ≥ 1; `waste_request_lines_received_chk`: `receivedQty IS NULL OR receivedQty >= 0`; không còn ép nhận ≤ khai, luật đó nay ở tầng app khi cờ tắt). Không `NOT VALID`: giữ khoá `ACCESS EXCLUSIVE` bảng đó lúc quét; bảng nhỏ, nằm trong cửa sổ khi API đã ngừng. Chỉ NỚI luật nên mọi dòng cũ thoả. Đã vào `IMAGE_COMPATIBLE_MIGRATIONS` (quay image cũ được, miễn `waste.received_credit_enabled` chưa từng bật). Tên sắp xếp TRƯỚC `20261205000100_tubu_w302_...` đã áp ở PROD: `migrate deploy` vẫn áp; dòng `ORDER BY migration_name DESC LIMIT 1` của dep2 in ra w302, không phải w424 (không lỗi, chỉ đừng nhầm).

## Gộp gì (tóm tắt; chi tiết từng wave ở file done tương ứng)
| Nhóm | Việc | Khách thấy ngay? |
|---|---|---|
| #9 gốc (W264, W273, W267, W279..W289 và test) | Mốc giờ VN quanh 12.12; hộp PRICE_CHANGED; Mini nhớ lần đặt chưa rõ kết quả; công tắc admin, cảnh báo 12.12, Retry-After 503 | Chỉ khi gặp lỗi giá đổi hoặc mạng rớt; còn lại sau cờ |
| R10-B (M1; xem `git log --merges 428936e57..HEAD`) | Điều hướng web, nhãn, ảnh BCT, story v2, chip Refill, vùng, xuất dữ liệu, OTP SĐT, super-admin, ảnh đóng gói, báo lỗi client... | Gần như không (sau cờ TẮT); vài sửa không cờ (theme-color, canonical mặc định `tubutree.com`, host `app.*`) |
| W402b | Job ZNS không mang SĐT thô | Không (xem mục ZNS) |
| W418, W418b, W418c, W400d/e | Giờ vàng: chặn sửa giá món đang/sắp Giờ vàng; suất ngoài ngưỡng min/max coi như không chạy ở MỌI chỗ; báo admin | **Có, KHÔNG sau cờ**: suất lệch ngưỡng biến mất khỏi danh sách và tính giá thường (xem "Kiểm trước" mục 6) |
| W380, W424, W424b, W424c | "Chọn sơ sơ" (đổi đồ tái chế): cộng điểm theo số thực nhận; sau cờ `waste.simple_pick_enabled`, `waste.received_credit_enabled` | Không (cờ TẮT) |
| W300b, W300c | Voucher chào mừng cho tài khoản OTP, mỗi NGƯỜI một lần | Không (`PHONE_OTP_ENABLED` TẮT); đường Zalo ghi dấu người ngay cả khi cờ tắt |
| W423, W423d, W423e, W335 | Gửi mã OTP qua MSS/ZNS; Turnstile bắt buộc (fail-closed) cho kênh mss | Không (cờ OTP TẮT) |
| Hotfix Refill W386e + W386g | Thẻ Túi Refill ghi giá Giờ vàng chỉ khi thêm 1 gói còn vừa suất; ghi số tiền giỏ tăng thật khi thêm gói làm cả dòng mất giá | **Có** nếu cờ cặp Refill đang bật ở PROD (sửa lỗi ghi giá sai đang chạy) |
| W417 | Sửa spec e2e (link nằm trong câu không tính luật 44px) | Không |

Không gồm: W243 (sau 12.12), W264c (để #10), W401 + W442 (ký upload đánh giá, để #10: bản #9 CHƯA có ký upload đánh giá), W259.

## Kiểm trước (đọc PROD chỉ khi chủ cho phép)
0. **Điều kiện để deploy 06/12 09:10:** gate đầy đủ XANH trên ĐÚNG SHA sẽ đẩy (đọc từng exit, HEAD đầu = HEAD cuối, cây sạch), Opus GO, và SHA đẩy = SHA đã gate (sửa tài liệu sau gate đi nhánh docs riêng, không đổi SHA phát hành). Số dung lượng Mini và gói ZMP đo lại trên SHA đó. Thiếu một điều thì giữ 08/12.
1. `git -C /opt/tubutree rev-parse HEAD` = `428936e57`, `git status --short` rỗng, `docker ps` api/web healthy; sai thì DỪNG, hỏi.
2. `git fetch origin && git rev-parse origin/main` = SHA phát hành. Chưa đẩy: `git push origin wave/tubu-w383q-r9-ext2:main` (fast-forward, không `--force`), chỉ khi chủ cho phép.
3. Giờ: tránh ±7 phút quanh :00/:30 (nên bắt đầu dep2 từ **09:10**, không phải 09:00); KHÔNG trong 20:30–23:30; KHÔNG gần 12.12. Mục tiêu 06/12 09:10 (coordinator chốt 23:5x 05/12) CHỈ khi mục 0 thoả; không thì 08/12 sáng (cửa sổ 08:00–10:00, vẫn tránh :00/:30 ±7 phút). Hạn nộp Mini #9 là trước 09/12 (W482): 06/12 còn 3 ngày đệm, 08/12 chỉ còn 1.
4. Đĩa VPS < 85% (`df -h /`); ≥ 80% thì `docker builder prune -f` trước khi build.
5. **Env PROD:** `PHONE_HMAC_SECRET` ĐÃ đặt trên PROD (05/12, coordinator, chủ duyệt). Chỉ KIỂM có (`grep -c '^PHONE_HMAC_SECRET=.' /opt/tubutree/.env` ra `1`, không in giá trị); KHÔNG đặt lại, KHÔNG đổi về sau. Đổi khoá làm khách vãng lai đã mua suất Giờ vàng được đếm lại từ đầu (PROD hiện không có suất nào) và làm mất dấu "mỗi người một voucher" đã ghi qua đường Zalo. Sau deploy phải tạo lại container api (`up -d`) để nhận biến.
6. W418c không có cờ: muốn biết trước bao nhiêu suất Giờ vàng đang/sắp chạy lệch ngưỡng min/max (sẽ biến mất khỏi danh sách), đếm bằng truy vấn chỉ đọc (cần chủ cho phép đọc PROD). Cron 15 phút gửi thông báo trong app cho ADMIN về suất bị ẩn (tối đa 200/lượt).
7. 12.12: mã `TUBU1212`, `XANH1212` có `endAt` hiện tại (bản này không đổi dữ liệu mã; ngày kéo tới 05/02/2027 do W264b/W264c, chủ làm riêng).
8. **Khoá băm SĐT đổi lúc tạo lại container api (A2):** container api đang chạy dùng khoá suy từ `JWT_ACCESS_SECRET`; lần tạo lại kế tiếp (`up -d api` ở dep2) chuyển sang `PHONE_HMAC_SECRET`. Hai hệ quả phải kiểm NGAY TRƯỚC dep2 (số 05/12 18:00 không thay cho số lúc deploy; cần chủ cho đọc PROD): (a) đếm khoá `fsk:h:` (phần A0 của `docs/2026-12-08-sql-kiem-r9.sql`, W499): nếu > 0 trong suất Giờ vàng chưa hết thì deploy NGOÀI suất đó (khoá chặn mua lặp theo người đổi dạng băm); (b) đếm `external_points_claims` trạng thái REVIEW (05/12 18:00 là 2): sau đổi khoá, ô khớp tên người nhận của các yêu cầu đó báo sai, nên duyệt hoặc ghi nhận trước deploy, hoặc báo người duyệt.
9. **`.pending-migrations` (B4):** `dep1` đếm bằng `prisma migrate status` rồi lọc dòng bắt đầu bằng 14 chữ số; mong đợi ĐÚNG 1 dòng (migration W424, tên sắp xếp trước `20261205000100_tubu_w302` đã áp: vẫn áp được). Ra 0 hoặc 2 dòng thì DỪNG, không ép `EXPECT` (chưa kiểm được `migrate status` trên PROD).


## Trình tự (1 migration)
**dep1** `<SHA>` (build, giữ image cũ `:prev-428936e5` + `:rollback`; `.pending-migrations` phải đúng **1 dòng** = migration W424) → **dep2** `<SHA> 1` (API ngừng ~25 giây; chỉ chạy trong cửa sổ) → **dep3** (go-live post-deploy, smoke, log 10 phút; rồi `mkdir -p /root/golive-archive/<sha8> && mv .golive-pre.txt .golive-post.txt /root/golive-archive/<sha8>/`).

## Kiểm sau, từng mục
- Chung: `/api/health` ok; web `/`, `/san-pham`, một trang món 200; `GET /flash-sales/active` 200; 10 phút sau container healthy, `docker compose logs --since 10m api | grep -i error` không có lỗi mới.
- Migration: `select migration_name, finished_at from _prisma_migrations where migration_name like '%w424%'` có đúng 1 dòng, `finished_at` không NULL.
- Cờ mới đều TẮT: các khoá ở "Danh sách cờ" không có dòng hoặc `false` (`ops.server_error_store`: không có dòng hoặc `memory`; `PHONE_OTP_ENABLED` không đặt hoặc `false`).
- Giờ vàng (W418c): đợt đang chạy hiện đúng ở trang chủ và trang món, giỏ cùng giá; thông báo admin "suất bị ẩn" (nếu có) khớp số đếm bước 6.
- Thẻ Refill (hotfix): món có cặp Refill, thêm 1 gói vào giỏ rồi xem thẻ: số ghi bằng số tiền giỏ tăng.
- Mini: dựng ZMP mới (gói nộp W482) nếu muốn có phần Mini của #9; Mini cũ vẫn chạy với API #9. Bản #9 chưa có ký upload đánh giá. **Phần Mini của #9 chỉ tới khách khi Zalo duyệt**: chưa có đường lên Live (KYB Fuwa, ticket 31131 còn chặn nút Tiếp tục, W482 mục 0), thời gian Zalo duyệt không có số trong repo: KHÔNG hứa hạn 09/12 cho khách (B2).
- **Lệnh kiểm sau deploy, chỉ đọc (W549 mục C; CHƯA chạy; cần chủ cho đọc PROD; chạy trong `/opt/tubutree`):**
```
DC="docker compose -f docker-compose.vietnix.yml"
git rev-parse HEAD; cat .last-deployed-sha; git status --short | wc -l           # HEAD = SHA phát hành, hai dòng giống nhau, 0
$DC ps --format '{{.Service}} {{.State}} {{.Health}}'                              # api, web healthy
$DC exec -T api printenv PHONE_HMAC_SECRET | wc -c                                 # 65 (64 ký tự + xuống dòng); KHÔNG bỏ "| wc -c" (A3: .env đúng chưa chứng minh container đã nhận)
$DC exec -T api sh -c 'for v in PHONE_OTP_ENABLED STAFF_SUPER_ADMIN_PHONES PHONE_OTP_ZNS_TEMPLATE_ID; do printf "%s=%s\n" $v $(printenv $v | wc -c); done'   # chỉ đếm ký tự: mỗi biến 1 (rỗng) hoặc PHONE_OTP_ENABLED=false
curl -s https://api.tubutree.com/api/health; echo
for p in / /san-pham; do curl -s -o /dev/null -w "$p %{http_code}\n" https://app.tubutree.com$p; done
curl -s -o /dev/null -w 'flash-sales/active %{http_code}\n' https://api.tubutree.com/api/flash-sales/active
$DC logs --since 10m api 2>&1 | grep -ciE '\berror\b'                             # đếm; mong 0 hoặc bằng mức trước deploy
$DC logs --since 10m api 2>&1 | grep -iE '\berror\b' | grep -v ErrorBoundary | tail -5 | sed -E 's/[0-9]{9,11}/<so>/g; s/([0-9]{1,3}\.){3}[0-9]{1,3}/<ip>/g; s/[A-Fa-f0-9]{32,}/<hex>/g'   # che số, IP, chuỗi hex trước khi đọc
$DC exec -T redis redis-cli llen bull:notifications:wait                           # chỉ số lượng (cũng zcard ...delayed, llen ...active)
$DC exec -T redis redis-cli info memory | grep -E 'used_memory_human|maxmemory_human'
$DC exec -T redis redis-cli info persistence | grep -E 'aof_rewrite_in_progress|aof_last_bgrewrite_status'
df -h / | tail -1; docker image ls | grep -E ':prev-|:rollback' | awk '{print $1, $2, $3}'
```
Trong Postgres (`psqlq` của dep2, chỉ đọc): `select migration_name, finished_at is not null as done from _prisma_migrations where migration_name like '%w424%';` (1 dòng, done = t) và `select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid = 'waste_request_lines'::regclass and conname in ('waste_request_lines_declared_chk','waste_request_lines_received_chk');` (đúng hai định nghĩa ở mục Migration). Cờ mới TẮT, cron, mã 12.12, Giờ vàng, voucher chào mừng, đơn 60 phút: `docs/2026-12-08-sql-kiem-r9.sql` phần A (W499; kiểm trên DB tạm rỗng, tên cron A6 suy từ mã, A6b dự phòng).
- **B1:** `dep3-check.sh` (dòng ~45) in tối đa 5 dòng log API có chữ `error` NGUYÊN VĂN (có thể chứa SĐT, IP khách, mã giỏ): ưu tiên đọc dòng lệnh che số ở khối trên, đừng dán nguyên văn dòng `dep3` ra kênh chung.
- **W426 (B3), sau khi #9 LIVE (coordinator chạy):** trước khi chạy kiểm `used_memory_human` và `df -h /` (BGREWRITEAOF fork tiến trình Redis: cần RAM và đĩa trống; tránh giờ có suất Giờ vàng); sau khi chạy kiểm `aof_rewrite_in_progress:0` và `aof_last_bgrewrite_status:ok` (hai dòng cuối của khối lệnh trên). Giữa deploy và W426, hàng đợi còn job cũ mang SĐT thô; quay image xuống #8 trong lúc đó vẫn gặp job mới (xả hàng như mục ZNS).

## Danh sách cờ mới (đều TẮT khi deploy; chủ quyết bật từng cờ SAU deploy, KHÔNG trong cửa sổ)
`packing.photos_enabled`, `waste.received_credit_enabled`, `waste.simple_pick_enabled`, `waste.collect_guide_enabled`, `web.nav_unified_back_enabled`, `auth.login_zalo_first`, `notify.short_order_links`, `web.client_error_report_enabled`, `admin.orders_moved_banner_enabled`, `web.nav_labels_v2_enabled`, `zones.enabled`, `config.cross_process_invalidate_enabled`, `admin.campaign_alert_enabled`, `catalog.qa_customer_answers_enabled`, `catalog.refill_variant_ui_enabled`, `notify.flash_starting_group_enabled`, `remarketing.cart_abandon_daily_cap_enabled`, `remarketing.cart_abandon_low_stock_wording_enabled`, `reviews.image_shrink_enabled`, `seo.hide_genuine_claim`, `legal.bct_badge_image_enabled`, `me.data_export_enabled`, `admin.orders_flash_filter_enabled`; biến môi trường `PHONE_OTP_ENABLED` (chỉ `true`/`1` mới bật; mặc định TẮT), `PHONE_OTP_CHANNEL` (`fake` chỉ có tác dụng ngoài production; ở production không đặt thì dùng ZNS nháp và không gửi tin nào), `ops.server_error_store` (mặc định `memory`). Bảng cờ ↔ biến môi trường PROD: `/tmp/waves/tubu/tubu-w484-flag-env-matrix.done.md`. Ghi chú bật:
- `PHONE_OTP_ENABLED`: bật SAU `PHONE_HMAC_SECRET` (Kiểm trước, mục 5) và cần khoá Turnstile; thiếu khoá thì đăng nhập SĐT kênh mss bị chặn (cố ý).
- `catalog.refill_variant_ui_enabled`: còn lỗi đã biết ở "Giới hạn đã biết"; nên bật sau khi sửa ở #10.
- `waste.received_credit_enabled`: một khi bật thì quay image cũ KHÔNG an toàn (có thể có dòng khai = 0).
- `admin.campaign_alert_enabled`: đề xuất bật tối 11/12; ngưỡng mặc định (lỗi cổng 20%, 5xx 20, đơn tụt 50%) là ước lượng, chủ chốt trước khi bật. `config.cross_process_invalidate_enabled` và `ops.server_error_store=redis` chỉ cần khi chạy ≥ 2 instance API.

## Biến môi trường PROD khác (mới ở #9; mặc định rỗng = TẮT, không đặt trong cửa sổ deploy)
| Biến | Mặc định | Ý nghĩa và cảnh báo |
|---|---|---|
| `STAFF_SUPER_ADMIN_PHONES` | rỗng | Danh sách SĐT super admin, cách nhau bằng dấu phẩy (`0xxxxxxxxx`, `+84…`, `84…` đều nhận). Rỗng = không ai là super admin. **Gõ sai hoặc không có số hợp lệ nào thì mọi admin bị khoá khỏi route lương** (log API cảnh báo "không ai là super admin"). Đặt xong phải kiểm lại bằng tài khoản super admin thật. |
| `PHONE_OTP_ZNS_TEMPLATE_ID` | rỗng | Mã mẫu ZNS gửi OTP (tham số `otp`), chỉ dùng khi `PHONE_OTP_CHANNEL=zns`. Rỗng = kênh ZNS không gửi được; không ảnh hưởng gì khi `PHONE_OTP_ENABLED` còn tắt. |

## ZNS: hàng `notifications` và việc quay image (W402b)
Từ w402b, job `zns-send` không còn mang số điện thoại (worker tra số từ log). Image cũ (bản #8 trở xuống) gặp job mới sẽ đóng log `FAILED` và tin của khách MẤT. **Trước khi quay image về #8, phải xả hàng `notifications`** (hoặc đối soát theo "Đường 2"), chi tiết ở [runbook chính, mục Cảnh báo quay image xuống dưới bản w402b](../launch/deploy-rollback-runbook.md).
- Xả trước: giữ API #9 chạy tới khi ba lệnh đều ra `0` (qua `$DC exec -T redis`): `redis-cli llen bull:notifications:wait`, `zcard bull:notifications:delayed`, `llen bull:notifications:active`. Ngoài giờ yên tĩnh 21–8 giờ hàng thường về 0 trong vài phút.
- Không xả được hoặc quay gấp: quay ngay rồi đối soát log ZNS `PENDING/RETRYING` từ giờ deploy (đọc/ghi PROD: cần chủ cho phép).
- Job cũ (trước w402b) còn trong Redis mang SĐT thô: dọn bằng W426 sau khi #9 LIVE (chủ đã duyệt; coordinator chạy).

## Hoàn tác (từ nhẹ tới nặng)
1. Tắt cờ ở trang Bật/tắt tính năng (hoặc tab Cấu hình): tức thì, không mất dữ liệu.
2. **Quay image cũ** (runbook chính mục 7.2): `docker tag tubutree-api:prev-428936e5 tubutree-api:latest` và `tubutree-web:prev-428936e5 → latest`, rồi `docker compose -f docker-compose.vietnix.yml up -d --no-build --no-deps api web`. Trước đó xả hàng `notifications` (mục ZNS). `git -C /opt/tubutree reset --hard 428936e57` chỉ khi chủ cho phép. Kiểm `/api/health`. Hợp lệ vì migration W424 chỉ nới CHECK; KHÔNG hợp lệ nếu `waste.received_credit_enabled` từng bật hoặc đã có dòng `declaredQty = 0`.
3. Khôi phục từ backup (runbook chính 7.3): khi 1–2 không đủ; dùng `.rollback-dump` (dep2 chỉ ghi sau bước backup: nhìn dòng `gunzip OK` đã in TRƯỚC khi sang migrate; không thấy thì dừng, chưa migrate).
- **Ai quyết quay lại và khi nào (B5, đề xuất, coordinator và chủ chốt):** coordinator quyết với chủ; ngưỡng đề xuất: `5xx` của đặt đơn hoặc thanh toán kéo dài > 10 phút sau deploy, hoặc health không `healthy` sau 5 phút, hoặc job ZNS bị đóng `FAILED` hàng loạt. Quay bậc nhẹ (tắt cờ) trước; bậc 2 chỉ sau khi đã xả hàng `notifications` (mục ZNS).
- Quay #9 không hoàn tác #8. Quay riêng W418c: không có cờ, phải revert commit gộp, chỉ khi chủ cho phép.

## Dung lượng (chủ duyệt 05/12: nâng trần cho #9, giảm ở #10; W457/W458)
Mini: tổng 2.423.366 B đo ở `f91ce6f0f`, và 2.423.378 B (còn 430 B tới trần 2367 KiB = 2.423.808 B), entry 274.495 B (baseline 271.885 → 274.495) đo ở gate `469d63929`. **Phải đo lại trên SHA phát hành** (nhánh còn nhận commit sau `f91ce6f0f`: W495 đổi Mini; gói ZMP của W482 ghi nguồn `685d082c8`, phải dựng lại); dư chỉ ~430 B nên một thay đổi nhỏ cũng làm gate dung lượng đỏ. Chỉ deploy khi gate đầy đủ XANH trên đúng SHA đẩy. Web JS gzip 6 route nâng trần theo số đo (xem `scripts/ci/web-budget.json`). Phải giảm lại ở #10 theo bảng W458.

## Giới hạn đã biết
- Chip Refill (`catalog.refill_variant_ui_enabled`, TẮT): khi suất của khách hoặc giỏ chưa tải xong, chip và nút "Thêm vào giỏ" có thể ghi giá Giờ vàng thấp hơn số máy chủ tính (máy chủ tính đúng, chỉ lệch số hiển thị). Thẻ Refill (đường không chip) đã chặn. Sửa ở #10.
- Mini hỏi suất hai lần cho gói Refill; chip và thẻ có thể đọc hai bản chụp khác nhau lúc đang tải. LOW.
- W418b: khoá giá đối tác kiểm ngoài giao dịch (khe ~100 ms); không ảnh hưởng khách, quy tắc ẩn và thông báo admin bắt được.
- Sheet "Mua lại" (`flashActive` ở `orders.service.ts`) chưa dùng quy tắc ẩn của W418c: thông báo "giá đã đổi" có thể không hiện cho món Giờ vàng đã bị ẩn; giá tính vẫn đúng. LOW.
- Từ bản #9 gốc: mã 12.12 và ô giờ ở admin đặt hạn `23:59:59.000`; hạn điểm cron 01:00 lệch lời nhắc; câu W273 "Giờ vàng đã hết suất" cũng hiện khi hết GIỜ hoặc vượt giới hạn mỗi khách; `@IsZonedDateString` nhận `2026-12-12T23Z` thành 500; Mini W267 có thể kẹt ở "giỏ đã trống" tới khi thoát vào lại (chi tiết: `git show wave/w272r9-release:docs/2026-12-09-release9/RUNBOOK.md`).
- Đỏ sẵn trên main (không do #9): `quet-ma` 1280 (chân trang 578,5 > 505), pw-mini `bundles-cls`, `home-back-scroll`, `touch-ergonomics-p4` ×3.
- Chưa kiểm: gate đầy đủ XANH trên SHA phát hành (xem done, mục "gate cuối"); lượt `469d63929` (21:15 05/12) đỏ 4 bước, sửa test đang chờ gộp rồi gate lại một lượt.
