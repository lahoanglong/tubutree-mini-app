# Runbook vận hành ngày 12.12 (cho người trực)

Viết 04/12/2026. Ngày sale: **thứ Bảy 12/12/2026**. Chỉ là tài liệu. Bổ sung (không thay) ba tài liệu: playbook cho chủ ([playbook](2026-12-04-playbook-1212.md)), [kế hoạch bật cờ](2026-12-04-ke-hoach-bat-co.md) (W211) và [runbook deploy/rollback](launch/deploy-rollback-runbook.md). Tài liệu này là **bảng lệnh đọc-chỉ** + ngưỡng + rollback từng release cho người ngồi trực. Lịch từng giờ 11/12 20:00 → 13/12 02:00 nằm ở [sổ trực](2026-12-04-so-truc-1212.md).

## Quy tắc người trực
1. **Chỉ ĐỌC.** Người trực không bật/tắt cờ, không ghi DB, không deploy. Tắt cờ / quay bản là việc của chủ hoặc người chủ giao (ghi tên ở mục 6).
2. Mọi câu SQL dưới đây là `SELECT`. Chạy bằng `psqlq` (khối gõ đầu cửa sổ SSH ở mục 0.4 của runbook deploy).
3. Không chạy lệnh nặng giữa giờ cao điểm: đừng bấm liên tục "đối soát Pancake" (đọc cả danh mục), đừng chạy `price:audit` trên PROD khi chưa được phép.
4. Mọi con số "ngưỡng" dưới đây là **đề xuất**, chưa có số nền từ PROD. Chủ chỉnh sau ngày đầu theo dõi.
5. Release/restart: **tránh ±7 phút quanh :00 và :30** (cron chạy), tránh 20:30–23:30. Từ **10/12 00:00 đóng băng release** trừ sửa lỗi nghiêm trọng (chủ quyết).

## 1. Hiện trạng bản (điền/cập nhật khi có thay đổi)
| Release | SHA | Lên PROD | Migration | Ghi chú |
|---|---|---|---|---|
| #4 | `225ee3b7e` | 04/12 05:08 | 0 | |
| #5 | `fb969b838` | 04/12 10:23 (W207) | 0 | image trước: `tubutree-{api,web}:prev-225ee3b7` (đã ghi ở báo cáo W207) |
| #6 | `496f301a9` | 04/12 12:38 (W221) | 0 | image trước: `tubutree-{api,web}:prev-fb969b83` (đã ghi ở báo cáo W221); dump DB `/var/backups/tubutree/tubutree_20261204_123748.sql.gz` |
| #7 | `c303066f1` | 04/12 14:47 (theo coordinator; chưa kiểm HEAD VPS ở tài liệu này) | **4** (thêm cột/bảng; 360 → 364) | rollback có thêm bước DB (mục 5); đã diễn tập local (W250) |

HEAD đang chạy: `git -C /opt/tubutree rev-parse --short HEAD`. Tag image: `docker image ls | grep tubutree`.

**Mini App chưa phát hành** (V39 còn Testing; bản Mini cũ trên Zalo không có tính năng mới của #5–#7). Khách 12.12 dùng **web**.

## 2. Cờ: cái nào bật/tắt lúc nào
Chỗ đổi: admin → **Cấu hình** → thẻ **Bật/tắt tính năng** (khoá `campaign.*`, `coupon.*`, `remarketing.*` ở tab Cấu hình). **Ghi vào PROD là việc của chủ.** Giá trị cờ thật trên PROD: xem ở đó (tài liệu này chưa kiểm PROD).

### 2.1 Cờ của chiến dịch 12.12 (chi tiết ở playbook W174)
| Cờ / việc | Khi nào | Ghi chú |
|---|---|---|
| `campaign.tet_landing_coupon_code`, `campaign.sale1212_home_coupon_code` | T-3 (09/12) trước khi bật hiển thị | mã trước, cờ sau |
| `campaign.tet_landing_enabled`, rồi `campaign.sale1212_home_enabled` | T-3 (09/12) | qua mốc `2026-12-12T16:59:59Z` tự ẩn |
| Mã `TUBU1212`/`XANH1212` + 3 combo | hiệu lực 10/12 00:00 → 12/12 23:59:59 | kiểm ở admin → Mã giảm giá (ghi chú cũ lệch nhau, chưa rõ đã ghi PROD chưa) |
| `checkout.gift_wrap_enabled` | T-1 nếu kho sẵn sàng gói + chép lời chúc | không chắc thì để tắt |
| `catalog.search_fuzzy_enabled`, `catalog.search_popular_enabled` | T-8 → T-5 | an toàn, tắt = y như cũ |
| `coupon.abuse_guard_mode` | **giữ `report` cả ngày 12/12** | `block` có nguy cơ chặn nhầm quà tặng |

### 2.2 Cờ MỚI của #5–#7 (tất cả TẮT khi deploy; bật từng cái, cách vài giờ, xem ảnh 375px; KHÔNG bật mới trong ngày 12/12)
| Cờ | Bản | Bật được? | Điều kiện / lưu ý |
|---|---|---|---|
| `reviews.reminder_card_enabled` | #5 | có (trước 10/12) | thẻ nhắc đánh giá trong hộp thông báo |
| `catalog.qa_enabled` | #5 | **CHƯA** | chờ chủ chốt W223 mục 1 (bình luận khách "hay nhất" lên trang không qua duyệt) |
| `brands.follow_digest_enabled` | #5 | chờ | bản tin KÈM MÃ (`brands.follow_voucher_codes`) chưa bật |
| `coupons.claim_expiry_notice_enabled` | #5 | **KHÔNG trước 12/12** | đợt thẻ in > 2.000 mã thì mã thứ 2.001 trở đi không được báo; sửa chữ mẫu `VOUCHER_EXPIRING` trước |
| `cart.waiting_card_enabled` | #5 | sau 12/12 | nhắc giỏ bỏ quên nhiều hơn: PO chấp nhận trước |
| `catalog.viewed_price_notice_enabled` | #6 | chờ | cần mẫu tin `VIEWED_PRICE_NOTICE` (seed-reference) |
| `reviews.upload_signed_enabled` | #6 | khi có 3 biến Cloudinary ở API | thiếu biến thì cờ không có tác dụng |
| `reviews.upload_signed_required` | #6 | **KHÔNG** | bản Mini cũ tải không ký sẽ bị từ chối ảnh/video; chỉ khi Mini mới đã duyệt |
| `admin.review_funnel_enabled` | #6 | có (admin) | thẻ chỉ đọc, truy vấn nặng nhẹ: bật ngoài giờ cao điểm |
| `reviews.helpful_enabled` | #7 | sau khi #7 ổn | cần web #7; Mini cũ không có nút nhưng không lỗi |
| `reviews.shop_reply_enabled` | #7 | sau seed-reference | chỉ ADMIN trả lời |
| `wishlist.saved_price_enabled` | #7 | chờ chủ chốt | nhãn "Giảm X% từ khi bạn lưu" so với giá niêm yết, không phải giá Giờ vàng |
| `subscriptions.box_enabled` | #7 | **KHÔNG khi chưa có giao diện** (W209b) | hộp chưa có UI web/Mini; bật rồi tắt làm món trong hộp ngừng giao |

Đừng bật thêm: `reviews.green_corner_enabled`, `growth.referral_viral_enabled` (có tiền thưởng, chờ chủ duyệt mức); `auth.zalo_link_public` (chờ Zalo duyệt). Phiếu quà (W168): chỉ có bảng, không có cờ, **không mở**.

## 3. Chỉ số cần nhìn (chỉ đọc)
Mở đầu mỗi cửa sổ SSH:
```bash
cd /opt/tubutree
export DC="docker compose -f docker-compose.vietnix.yml"
PGUSER=$(grep -E '^POSTGRES_USER=' .env | cut -d= -f2- || true); PGUSER=${PGUSER:-tubu}
PGDB=$(grep -E '^POSTGRES_DB=' .env | cut -d= -f2- || true); PGDB=${PGDB:-tubutree}
psqlq() { $DC exec -T postgres psql -U "$PGUSER" -d "$PGDB" "$@"; }
```

### 3.1 Sức khoẻ hệ thống (mỗi 30 phút, cả ngày)
| Việc | Lệnh | Bình thường | Báo động (đề xuất) |
|---|---|---|---|
| API sống | `curl -s -o /dev/null -w '%{http_code}\n' https://<api>/api/health` và đọc thân (`db`, `redis` = up) | 200, db/redis up | khác 200 hoặc db/redis không up → gọi chủ + kỹ thuật ngay |
| Container | `$DC ps` | api, web, postgres, redis đều `running (healthy)` | có container khác `healthy`/`Restarting` |
| Lỗi API 15 phút | `$DC logs --since 15m api 2>&1 \| grep -E '\bERROR\b' \| wc -l` | 0 (vài dòng đơn lẻ OK) | ≥ 10 dòng, hoặc cùng một lỗi lặp |
| Lỗi web (5xx) 15 phút | `$DC logs --since 15m web 2>&1 \| grep -cE ' 5[0-9]{2} '` | 0 | 5xx lặp liên tục vài phút |
| Cron lỗi liên tiếp | `psqlq -c "select job, \"consecutiveFailures\", \"lastOutcome\", \"lastErrorAt\", left(\"lastError\",80) from cron_runs where \"consecutiveFailures\" > 0 order by 2 desc"` | 0 dòng | bất kỳ dòng nào |
| Cron lâu không chạy | `psqlq -c "select job, \"lastFinishedAt\" from cron_runs order by \"lastFinishedAt\" asc limit 5"` | lần cuối trong chu kỳ của job | job quá 2 chu kỳ |
| Đĩa | `df -h /` | < 80% | ≥ 85% (xem `docker builder prune -f` ở runbook deploy; chủ quyết) |
| Redis giữ job | `$DC exec -T redis redis-cli config get maxmemory-policy` | `noeviction` | khác `noeviction` |
| Smoke 5 trang × 360/375px | `node scripts/smoke/prod-smoke.mjs` (chạy từ máy có repo) | ĐẠT 12/12 | trang nào lỗi / cuộn ngang |

Tab admin **Vận hành** hiển thị cùng dữ liệu cron, kèm nhãn tiếng Việt (cron mới: hộp định kỳ 03:00, đối soát Hữu ích CN 03:30; cả hai tự thoát êm khi cờ tắt).

### 3.2 Đơn hàng (mỗi giờ; thẻ admin "Vận hành 12.12" cho cùng số)
```bash
# Giờ trong kết quả là UTC (cột không có múi giờ, lưu UTC): giờ VN = UTC + 7. Muốn xem thẳng giờ VN, dùng câu ở cuối khối này.
# Đơn đặt mỗi 15 phút, 3 giờ qua (bỏ huỷ)
psqlq -c "select date_trunc('hour', \"createdAt\") + (extract(minute from \"createdAt\")::int / 15) * interval '15 min' as slot, count(*) filter (where status <> 'CANCELLED') as don, count(*) filter (where \"paymentStatus\" = 'FAILED') as loi_tt from orders where \"createdAt\" > now() - interval '3 hours' group by 1 order by 1"

# Đơn chờ đóng gói quá 2 giờ (kho chưa soạn hoặc thiếu hàng)
psqlq -c "select count(*), min(\"createdAt\") from orders where status = 'CONFIRMED' and \"createdAt\" < now() - interval '2 hours'"

# Đơn chờ thanh toán quá lâu
psqlq -c "select count(*), min(\"createdAt\") from orders where status = 'PENDING_PAYMENT' and \"createdAt\" < now() - interval '1 hour'"

# Đơn Pancake cần xử lý (hàng đợi đồng bộ)
psqlq -c "select count(*) from orders where \"pancakeAttentionAt\" is not null"

# Như câu "đơn mỗi 15 phút" ở trên nhưng cột slot_vn là giờ VN (đã chạy thử W258)
psqlq -c "select (date_trunc('hour', \"createdAt\") + (extract(minute from \"createdAt\")::int / 15) * interval '15 min') + interval '7 hours' as slot_vn, count(*) filter (where status <> 'CANCELLED') as don, count(*) filter (where \"paymentStatus\" = 'FAILED') as loi_tt from orders where \"createdAt\" > now() - interval '3 hours' group by 1 order by 1"
```
| Số | Bình thường | Báo động (đề xuất) | Làm gì |
|---|---|---|---|
| Đơn/15 phút | quanh mức giờ trước | tụt gần 0 hơn 30 phút giữa giờ đông, hoặc tăng vọt | tụt: kiểm Trang chủ + thanh toán + `/api/health`; vọt: xem tồn, log lỗi |
| `loi_tt` (thanh toán lỗi) | ~0 | ≥ 3 liên tiếp ở một khung | báo chủ (ZaloPay/ngân hàng) |
| Chờ đóng gói > 2 giờ | 0 | ≠ 0 | báo kho soạn; xem Pancake có nhận đơn |
| Chờ thanh toán > 1 giờ | vài đơn | tăng đều | CSKH nhắc khách / chờ cron huỷ |
| `pancakeAttentionAt` | 0 | ≠ 0 và tăng | báo kỹ thuật (xem tab Vận hành, webhook Pancake) |

### 3.3 Mã giảm giá, tồn, Giờ vàng
| Số | Cách xem | Báo động (đề xuất) |
|---|---|---|
| Mã đã dùng ≥ 95% lượt | thẻ "Vận hành 12.12" dòng 3 / admin → Mã giảm giá | quyết: để hết hay thêm lượt (chủ) |
| Combo còn ≤ 5 bộ, món ≤ 5 | thẻ dòng 2 | tắt combo hoặc nhập tồn |
| Mã nghi lạm dụng | admin → Mã giảm giá → thẻ chống lạm dụng (chỉ ADMIN; chế độ `report`) | ca lặp lại: báo chủ, KHÔNG đổi sang `block` |
| Tồn lệch Pancake–web | admin → `/admin/doi-soat-kho` tab `pancake-web` (chỉ đọc, mỗi lần đọc cả danh mục) | lệch nhiều: báo chủ/kho, đừng bấm liên tục |
| Giờ vàng hết suất | tự đổi trạng thái | không cần làm gì |

### 3.4 Tin nhắn khách (gián đoạn Zalo/ZNS)
```bash
psqlq -c "select \"templateCode\", status, count(*) from notification_logs where \"sentAt\" > now() - interval '1 hour' group by 1,2 order by 3 desc limit 15"
```
Báo động: `FAILED`/`RETRYING` tăng mạnh cho một mẫu (token Zalo OA hết hạn là nguyên nhân thường gặp). Tin chỉ-trong-app (mới của #5–#7) không đi qua Zalo.

## 4. Lịch theo dõi ngày 12/12 (đề xuất)
| Giờ | Việc |
|---|---|
| 07:30 | Trước giờ mở: mục 3.1 đầy đủ + smoke + một đơn thử COD (huỷ ngay, ghi giờ) + kiểm khối 12.12 ở Trang chủ, `/tet`, mã ở thanh toán |
| 08:00–23:59 | Mục 3.1 mỗi 30 phút (xem ở :05 và :35, tránh trùng phút :00/:30 của cron); mục 3.2 + 3.3 mỗi giờ |
| Giờ đông (theo số đơn thực tế) | mục 3.2 mỗi 15 phút |
| 23:59:59 | khối Trang chủ và `/tet` tự ẩn; sáng 13/12 kiểm Trang chủ không còn khối, xem thẻ chống lạm dụng tổng kết |

## 5. Rollback #5 / #6 / #7 (chủ quyết; chi tiết ở runbook deploy mục 7)
Quay lại **luôn** là: (1) tắt cờ gây vấn đề nếu được (tức thì, không mất dữ liệu); (2) quay image; (3) chỉ khi bắt buộc: đảo DB.

| Đang chạy | Quay về | Cách | Mất dữ liệu? |
|---|---|---|---|
| #5 (`fb969b838`) | #4 `225ee3b7e` | gắn lại image `:prev-225ee3b7` (api + web) rồi `$DC up -d`; 0 migration | không |
| #6 (`496f301a9`) | #5 `fb969b838` | gắn `:prev-fb969b83`; 0 migration | không (cờ #6 tắt; ảnh/video đã tải ký vẫn hợp lệ) |
| #7 | #6 `496f301a9` | gắn `:prev-496f301a` (api + web). **TRƯỚC khi quay phải đếm và tạm dừng món ACTIVE thuộc hộp định kỳ** (xem dưới) | không (dữ liệu mới nằm im, mã cũ không đọc) |
| #7, muốn xoá hẳn schema mới | schema #6 | `docs/2026-12-04-release7/rollback.sql` (một giao dịch, tự dừng nếu còn món ACTIVE thuộc hộp) SAU khi quay image, và SAU khi sao lưu | **có**: hộp, giá lúc lưu, Hữu ích/trả lời, phiếu quà |

Trước khi quay #7 (mã cũ không biết `boxId` nên mỗi món ACTIVE trong hộp thành MỘT đơn riêng: nhiều phí ship, nhiều lần trừ Ví, khách không được báo):
```bash
psqlq -c "select count(*) from subscriptions where \"boxId\" is not null and status = 'ACTIVE'"   # phải = 0
# còn thì CHỦ quyết rồi mới tạm dừng (GHI PROD):
#   update subscriptions set status = 'PAUSED', "pausedReason" = 'customer' where "boxId" is not null and status = 'ACTIVE';
```
Chạy `rollback.sql` bằng `psql -v ON_ERROR_STOP=1 -f docs/2026-12-04-release7/rollback.sql` (tệp đã có BEGIN/COMMIT, không thêm `-1`). Nếu còn món ACTIVE thuộc hộp, tệp báo `Còn món ACTIVE thuộc hộp định kỳ...` và dừng, DB giữ nguyên (đã diễn tập W250 trên local: `_prisma_migrations` vẫn 364, số dòng các bảng không đổi). Sau khi tạm dừng rồi chạy lại: thành công, DB về đúng schema #6 (`migrate diff` = No difference), 360 migration, áp lại `migrate deploy` được. Hậu quả cần báo chủ: các món vừa tạm dừng vẫn PAUSED sau rollback (khách phải tự mở lại), tư cách thành viên hộp, giá lúc lưu, lượt Hữu ích và lời trả lời đánh giá mất hẳn (số đánh giá, yêu thích, món định kỳ vẫn còn). Thời gian đo ở dữ liệu giả nhỏ (xem báo cáo W250): chưa phản ánh PROD.
Sao lưu trước deploy nằm ở `/var/backups/tubutree/` (đường dẫn dump gần nhất: `/opt/tubutree/.rollback-dump`). Khôi phục từ backup (7.3) chỉ khi các cách trên không đủ.

## 6. Ai trực (CHỦ ĐIỀN, để trống)
| Vai | Tên | SĐT/Zalo | Giờ |
|---|---|---|---|
| Người trực chính (đọc chỉ số, mục 3) | | | |
| Người quyết tắt cờ / quay bản (chủ hoặc người chủ giao) | | | |
| Kỹ thuật (đọc log, deploy, DB) | | | |
| CSKH (báo khách khi tắt combo/mã/hết hàng) | | | |
| Kho (soạn hàng, báo thiếu) | | | |

Leo thang: 5xx/`health` lỗi/đơn tụt → gọi người quyết ngay (không chờ giờ kiểm kế); lỗi nhỏ ghi sổ, gom báo cuối giờ.

## 7. CẦN CHỦ CHỐT
1. Điền bảng mục 6 (tên, số, giờ) và xác nhận người nào được **ghi** PROD (tắt cờ, quay bản).
2. Chốt ngưỡng báo động mục 3 sau 1 ngày có số nền thật (hiện là đề xuất).
3. Hộp định kỳ W209: có làm giao diện (W209b) trước hay sau 12/12; trước đó `subscriptions.box_enabled` không được bật.
4. Ba mục bảo mật W223 (Hỏi đáp: bình luận khách "hay nhất" chưa qua duyệt; nhãn "Chuyên gia" cho mọi STAFF; nhãn "Đã mua" khi nhập đánh giá sàn không kiểm sản phẩm): đang chờ chủ; `catalog.qa_enabled` chưa bật tới khi chốt.
5. Có cho chạy `price:audit` trên PROD trước sale hay không (chỉ đọc, cần cho phép).

## 8. Chưa kiểm (unverified)
- Giá trị thật của cờ và số nền đơn/giờ trên PROD; lượng khách ngày 12/12 (số 35–74 đơn/giây của W97 đo trên máy dev, không phải cam kết; kịch bản tải W212 chưa chạy được).
- Lệnh SQL và lệnh shell ở mục 3 chưa chạy trên PROD (chỉ kiểm cú pháp trên Postgres tạm; chạy thật là việc của người trực).
- Tên image `:prev-…`: của #5 và #6 lấy từ báo cáo W207/W221; của #7 (`:prev-496f301a`) theo cùng quy ước, xác nhận bằng `docker image ls` sau W222. Thẻ `:rollback` bị gắn lại sau MỖI lần deploy (luôn trỏ bản ngay trước), nên dùng tên `:prev-<sha8>` khi cần quay về một bản cụ thể.
- Khôi phục từ backup chưa diễn tập ở tài liệu này.
