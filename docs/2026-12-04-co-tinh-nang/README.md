# Bảng cờ và tính năng sau đêm 03–04/12/2026 (chủ đọc sáng 04/12)

Nguồn: báo cáo `*.done.md` của từng wave (T1/T2/T3), `git` (nhánh nào đã nằm trong `origin/main`), không đọc PROD. Điểm mốc: **PROD = release #2 = `origin/main` 4b46ad2c8** (02:13 04/12, 0 migration, tổng 360 migration). Release #1 = 30342da7c (23:39 03/12). Các nhánh ghi "CHƯA lên PROD" đang nằm local, chờ T1 gom release kế. Cột "bật/tắt" là ĐỀ XUẤT, chủ quyết.

## 1. Cờ và khoá cấu hình

Chỗ đặt: admin → tab **Cấu hình** (khoá `campaign.*`, `coupon.*`, `remarketing.*`…) hoặc thẻ **Bật/tắt tính năng** (khoá `catalog.*`, `retention.*`, `reviews.*`, `growth.*`). Chỉ giá trị `true` kiểu boolean mới bật; chuỗi "true" bị chặn lúc lưu (trừ ghi chú riêng).

### 1.1 Chiến dịch 12.12 / Tết

| Khoá | Mặc định | Điều khiển | Rủi ro | Lên PROD | Đề xuất |
|---|---|---|---|---|---|
| `campaign.tet_landing_enabled` | false | Trang web `/tet` (đếm ngược, banner mã, combo). Tắt: `/tet` 404, noindex, không vào sitemap | Chữ còn NHÁP (`apps/web/src/lib/tet-landing-copy.ts`), câu "giá cả bộ đã giảm" phải đúng với combo đang bật. Bật/tắt thấy sau ~10 phút, sitemap 1–2 giờ. Trùng nội dung combo với `/bo-qua-tang`. Mini không có trang này | CÓ (W99, #1) | Bật SAU khi duyệt chữ và có mã 12.12 |
| `campaign.tet_landing_countdown_to` | `2026-12-12T16:59:59Z` (23:59:59 12/12 giờ VN) | Mốc đếm ngược; qua mốc tự ẩn | — | CÓ | Giữ mặc định |
| `campaign.tet_landing_coupon_code` | rỗng | Mã hiện ở banner `/tet` (chỉ khi mã đang chạy, còn lượt, công khai, không dành khách mới, không thuộc lô in thẻ, không giới hạn sản phẩm) | Mã chỉ có sau khi chủ duyệt chạy `campaign:1212-tet --apply` | CÓ | Đặt sau `--apply` |
| `campaign.sale1212_home_enabled` | false | Khối "12.12 Siêu ưu đãi" ở Trang chủ web + Mini (đếm ngược, mã, tối đa 2 combo). Tắt: Trang chủ y như cũ, không thêm request | Chữ NHÁP (`packages/app-core/src/sale-1212-view.ts`). Nằm dưới "Bán chạy nhất". Web thấy sau 5–10 phút, Mini sau lượt tải cấu hình kế | KHÔNG (W140, chưa gộp) | Chỉ có tác dụng sau khi release kế lên; bật sau duyệt chữ + đặt mã |
| `campaign.sale1212_home_ends_at` | `2026-12-12T16:59:59Z` | Hạn khối; quá hạn tự ẩn (cả máy chủ lẫn giờ máy) | — | KHÔNG | Giữ mặc định, khỏi tắt tay sau 12/12 |
| `campaign.sale1212_home_coupon_code` | rỗng | Mã hiện trên khối Trang chủ (cùng luật lọc mã với `/tet`) | Mã phải tồn tại và đủ điều kiện | KHÔNG | Đặt TRƯỚC khi bật cờ khối |

Việc chủ cho 12.12 (từ W91): duyệt chạy `campaign:1212-tet --apply` (2 mã + 3 combo, mọi thứ ở trạng thái TẮT): `TUBU1212` giảm 50.000đ đơn từ 499.000đ, 300 lượt; `XANH1212` giảm 12% đơn từ 299.000đ tối đa 60.000đ, 500 lượt; mỗi khách 1 lần; hiệu lực 10/12 00:00 → 12/12 23:59:59; 3 combo giảm 10/5/10%. Duyệt chữ mùa `/bo-qua-tang` và 5 mô tả chính sách. Món `nuoc-lau-san-que-fuwa3e-1l` không còn trên web: bỏ khỏi combo An Khang hoặc nhập lại.

### 1.2 Chống lạm dụng và giữ chân

| Khoá | Mặc định | Điều khiển | Rủi ro | Lên PROD | Đề xuất |
|---|---|---|---|---|---|
| `coupon.abuse_guard_mode` | `report` (`off` / `report` / `block`) | Một người nhiều tài khoản dùng mã "mỗi khách N lần": so 9 số cuối SĐT + địa chỉ giao. `report` chỉ ghi và hiện thẻ ở admin → Mã giảm giá (`GET /admin/analytics/coupon-abuse`, ADMIN). `block` chặn (400 `COUPON_PER_PERSON`) chỉ khi trùng SĐT; trùng địa chỉ một mình chỉ báo cáo | Trước khi bật `block`: SĐT là SĐT NGƯỜI NHẬN nên hai khách tặng quà cho cùng một người có thể bị chặn nhầm (nguy cơ mùa Tết); số liệu thẻ có thể phồng; thêm vài truy vấn mỗi đơn có mã; thẻ hiện cho MARKETING nhưng API chỉ ADMIN (403) | CÓ (W125, #2) | **Giữ `report` qua 12.12**, vài ngày sau mới cân nhắc `block` |
| `remarketing.cart_abandon_enabled` | true | Công tắc TẮT KHẨN CẤP cron nhắc giỏ bỏ dở (mỗi giờ): tắt thì không đọc giỏ, không gửi tin, không ghi sự kiện. Chuỗi "false" nhập tay cũng tính là tắt | Tắt cũng dừng tin đang chạy. Nhắc chỉ tới khách đã đồng ý nhận tin | CÓ (W109, #2) | Giữ bật; chỉ tắt khi có sự cố (ghi PROD cần lệnh của chủ) |
| `remarketing.cart_abandon_min_hours` / `_max_hours` | 6 / 72 | Khung giờ coi là giỏ bỏ dở | — | có từ trước | Giữ |
| `mss.cart_abandoned_zalo_enabled` | PROD đang `true` | Nhắc giỏ bỏ dở qua Zalo (MSS): cần `notifyPromo` + `notifyOrderZalo`, SĐT đã xác minh | — | có từ trước | Giữ |

### 1.3 Tìm kiếm, báo hàng, thưởng (thẻ Bật/tắt tính năng)

| Khoá | Mặc định | Điều khiển | Rủi ro | Đề xuất |
|---|---|---|---|---|
| `catalog.search_fuzzy_enabled` | false | Tìm chịu gõ sai/gần đúng (trigram, từ đồng nghĩa). Tắt: kết quả y hệt cũ | Đo W101: p95 < 80 ms, 44/47 truy vấn đạt. Trạng thái PROD chưa đọc | **BẬT trước 12.12** (không đụng tiền) |
| `catalog.search_popular_enabled` | false | Gợi ý tìm kiếm phổ biến | như trên | **BẬT cùng cờ trên**; rồi nhập 3 từ đồng nghĩa ở thẻ "Từ khoá tìm kiếm": shampoo → dầu gội, coffee → cà phê, hand wash → rửa tay |
| `catalog.restock_alert_enabled` | tắt | Báo khi có hàng lại | Trạng thái PROD chưa đọc | Đề xuất bật (không đụng tiền) |
| `retention.refill_21d_reminder_enabled` | tắt | Nhắc refill sau 21 ngày | như trên | Đề xuất bật (không đụng tiền) |
| `reviews.green_corner_enabled` | tắt | Góc Sống Xanh, thưởng điểm cho review ảnh | **CÓ TIỀN**: duyệt mức thưởng trước | CHƯA bật, chờ duyệt mức thưởng |
| `growth.referral_viral_enabled` | tắt | Giới thiệu bạn bè (thưởng) | **CÓ TIỀN**: duyệt mức thưởng trước | CHƯA bật, chờ duyệt mức thưởng |
| `auth.zalo_link_public` | tắt | Hiện thẻ "Xác minh bằng Zalo" | Chờ Zalo duyệt; cố ý KHÔNG thêm dòng giải thích khi tắt | Giữ tắt |

### 1.4 Chữ pháp lý và thông tin công ty (không phải cờ, nhưng chủ phải làm)

- `legal.dieu-khoan`, `legal.bao-mat` (lưu ở Quản trị): bản ĐÃ LƯU trên PROD đè bản mặc định trong code. `legal.bao-mat` còn dẫn NĐ 52/85 (hết hiệu lực); `legal.dieu-khoan` chưa có câu về VAT. Chữ mới ở W106/W107 (nhánh chưa lên PROD): điền 4 chỗ "CHỦ ĐIỀN" rồi dán lại.
- `company.representative`: chưa nhập; chân trang không hiện người đại diện khi trống; cần cho tờ khai Mẫu 01 (Bộ Công Thương).
- `notifyPromo` (cờ hồ sơ khách, KHÔNG phải khoá cấu hình): mặc định TRUE từ trước, không khớp "đồng ý rõ ràng" NĐ 13/2023. W142 thêm ô đăng ký có đồng ý rõ ràng nhưng KHÔNG đổi mặc định; đề xuất chỉ gửi khuyến mãi cho tài khoản có `notifyPromoAt` (sẽ giảm số người nhận). Chủ + pháp lý quyết.

## 2. Tính năng theo wave

Trạng thái: **LIVE** = trong `origin/main` 4b46ad2c8; **CHỜ** = nhánh local, chưa gộp release. Mọi wave: 0 migration.

### Đã LIVE (release #1 = 30342da7c, release #2 = 4b46ad2c8)
| Wave | Nội dung | Nhánh / commit | Việc cho chủ |
|---|---|---|---|
| W89 | Thẻ admin campaign-readiness, bài Tết link combo, câu lỗi mã | feat/tubu-w89-01 | — |
| W90-01 | Release #1 + sửa cron huy hiệu | wave/w90-01-release 30342da7c | Kiểm log cron huy hiệu 03:40 sáng 04/12 không còn lỗi 23502 |
| W91 | SEO §3 (title, mô tả, 404 có title), kit 12.12 | b9e2cadfd | Duyệt `--apply`, chữ `/bo-qua-tang`, 5 chữ chính sách; sửa Fuselab ghi nhầm thương hiệu |
| W92 | Tài khoản/điểm/CTV (ngày chốt/trả hoa hồng, ngày duyệt rút) | 9d381690e | Khoá Turnstile/Resend chủ đặt tay |
| W93 | Mini ↔ web parity | 6fbbb55b5 | `npx zmp login` rồi đẩy Mini Testing |
| W94 | `price:audit -- --csv` xuất CSV sửa giá Pancake | f51177807 | Cho phép chạy trên PROD; chủ điền giá mới |
| W95 | Zalo OA go-live prep, checklist | 29a01924f | Gửi tin thử bằng token OA thật trong 48 giờ |
| W96 | Canonical `/san-pham?brand=` → `/brand/<slug>` | ae2d26e31 | `/danh-muc/<slug>` hoãn, cần wave riêng |
| W97 | Đo tải checkout (không cần index) | dbb0002d4 | Cân nhắc giới hạn tốc độ theo SKU nếu có món nóng |
| W98 | Chốt chặn huy hiệu `userId IS NOT NULL` | ceb499a62 | — |
| W99 | Trang `/tet` (cờ tắt) | b0435d213, 8627120b9 | Duyệt chữ rồi bật cờ |
| W100 | Trang theo dõi đơn khách vãng lai | 4082b9296 | Chấp nhận hiện mã vận đơn qua link có khoá |
| W101 | Tìm kiếm chịu lỗi chính tả (sau cờ) | a5fd659dc | Bật 2 cờ `catalog.search_*` |
| W102 | "Thường mua kèm" chỉ đếm đơn còn hiệu lực | 3d95a994c | Ngưỡng ≥ 2 đơn làm khối ít xuất hiện: giữ hay hạ về 1 |
| W103 | Thẻ admin "Vận hành 12.12" | 5f19e8682 | — |
| W104 | Review ảnh gắn sai SP: chốt chặn, `reviews:audit-match`, AggregateRating chỉ từ đánh giá trong app | 6ba38975d, fed4b5945 | **Dữ liệu PROD CHƯA sửa**: duyệt SQL gỡ ảnh 12 review mức "multi" (có sao lưu/hoàn tác), xem 63 review "sibling". Hệ quả đã chấp nhận: PROD 0 đánh giá trong app nên SP mất AggregateRating JSON-LD |
| W105 | Giỏ: "Lưu yêu thích", "Đã xem gần đây" ở giỏ trống; bảng 25 tính năng sàn | 0350e1e9f | Chọn bật các cờ mục 1.3 |
| W109 | Công tắc tắt khẩn cấp giỏ bỏ dở + báo cáo | 5b4e417ef | Mặc định công tắc; có làm email nhắc giỏ không |
| W110 | Mini hiệu năng (CSS khởi động −947 B gzip, `pnpm perf:mini`) | 819e9ad92 | Đo thời gian mở trong Zalo thật |
| W111 | Admin gỡ/khôi phục từng ảnh review (có audit) | 760a71901 | Luật cho review chờ duyệt bị gỡ hết ảnh |
| W112 | E2E 12.12 (TUBU1212/XANH1212 + freeship + COD) | 23dc25e1e | Đổi mức giảm mã thì cập nhật 3 tệp test |
| W113 | Admin: phễu mua theo kênh vào | a388a0d38 | — |
| W114 | Rà 375px: 70 màn Mini + 15 trang web | fd5938756 | Quay tay vài màn trong Zalo thật |
| W115 | Release #2 | wave/w115-release 4b46ad2c8 | Cắt/nâng trần bundle Mini trước release #3 (còn 6.595 B tới trần 2350 KiB) |
| W116 | Admin: thẻ "Nội dung còn thiếu" + CSV | 53f59b94a | Lưu trạng thái "không cần" cần migration |
| W118/118b | Bảo mật auth/OTP (dò SĐT, X-Powered-By, canonicalEmail, refresh xác định) | eb95e5f45, 1918a007c | Thêm `https://tubutree.com` vào CORS_ORIGINS CHỈ sau khi DNS apex trỏ về Next; chọn cách chặn spam OTP theo IP/thiết bị (theo hộp thư có thể bị lợi dụng khoá đăng nhập) |
| W119 | Chia sẻ Zalo: giá trong thẻ, giữ tham số `s` web→Mini | ad5252675 | Thử chia sẻ vào Zalo thật |
| W120 | Thanh toán: chữ khi mã bị trần giảm chung cắt | 9dc1faf51 | — |
| W121 | Hạng thành viên: dòng tiến độ lên hạng | cc9bf0c9d | Chữ "Giao xong đơn này..." có thêm "dự kiến" không |
| W122 | Đo lab hiệu năng web (docs) | 157f34298 | — |
| W123 | Cẩm nang ↔ sản phẩm hai chiều | 684d7197d | — |
| W125 | Chống lạm dụng mã (cờ `coupon.abuse_guard_mode`) | 0bdf7aea2 (đã trong main) | Giữ `report` |

### CHỜ release kế (nhánh local, đã kiểm KHÔNG nằm trong `origin/main`)
| Wave | Nội dung | Nhánh / commit | Việc cho chủ |
|---|---|---|---|
| W106 | Hồ sơ Bộ Công Thương (NĐ 248/2026, Mẫu 01 qua Cổng DVC) | 720636d38, fa9377db1 | Trả lời: giá đã gồm VAT chưa, người đại diện, số ngày khiếu nại; số Điều trích từ trang trung gian, chưa đối chiếu bản gốc |
| W107 | Chữ pháp lý theo Luật TMĐT 122/2025 + NĐ 248/2026 | 5755bc620 | Đọc diff, điền 4 "CHỦ ĐIỀN", đổi ngày hiệu lực; cố ý loại khỏi #2 |
| W108 | Tờ khai Mẫu 01 xuất từ admin + khối đơn vị vận hành `/gioi-thieu` | 75e92e55d | Nhập `company.representative`; so biểu mẫu gốc |
| W124 | Thiết kế (không code): đặt định kỳ nhiều món, Q&A, giá lúc lưu yêu thích | docs/tubu-w124 4bbd14d27 | Duyệt thứ tự giá-lúc-lưu → Q&A → hộp định kỳ |
| W126 | Soát chữ: 35 chuỗi | b6354c0e3 | Lời mời bạn bè, hai câu giới hạn thao tác web vs Mini, "Tạm hết hàng/Hết hàng", "Chép/Sao chép" |
| W127 | Admin đơn: lọc theo khung giờ (giờ VN) cho danh sách, đếm, CSV, phiếu soạn | b9da0b4e3 | Không in nhãn giao hàng hàng loạt (cố ý, in từ Pancake) |
| W128 | Mini lần mở đầu: lý do xin SĐT, câu khi từ chối | 9bf77ea0d | Bật lại khảo sát chào mừng thì PO chốt |
| W129 | Admin đối soát Pancake ↔ web (`/admin/doi-soat-kho?tab=pancake-web`, chỉ ADMIN, chỉ đọc) | 200772479 | Chạy thử 1 lần bằng ADMIN (mỗi lần bấm đọc cả danh mục Pancake) |
| W130 | A11y luồng mua: axe 0 vi phạm | 359e668a8 | — |
| W131 | Bộ lọc Công dụng + Mùi hương (suy từ tên SP vì `products.tags` trống) | 21fcbcd8b | Ngành hàng duyệt bảng từ khoá `packages/shared-types/src/product-facets.ts` |
| W132 | Trang chủ: "Đã xem gần đây" dưới "Mua lại" cho khách cũ | cc9e58df2 | "Combo người mới" cần cột mới (migration) nên chưa làm |
| W133 | Admin xem trước mọi tin gửi khách (chỉ đọc) | de5b8cf94 | — |
| W134 | "Đơn của tôi": thêm "Đánh giá (n SP)" ở khối đơn trang Tài khoản | c6e91d7b2 | "Mua lại" đúng 1 chạm (không qua sheet): PO quyết |
| W135 | Hộp thông báo: chip nhóm, xoá mềm tin | 7d063d2e0 | Xoá không hoàn tác được từ phía khách |
| W136 | Test hồi quy giá đồng bộ Pancake (~45 ca, không đổi mã chạy) | 3d1f6c94a | — |
| W137 | Giỏ/checkout Mini ↔ web: 3 lệch nhẹ (không lệch tiền) | 890ea1a65 | Nguồn Điểm Xanh Mini vs web khác nhau (tổng vẫn khớp) |
| W140 | Khối 12.12 Trang chủ web + Mini (cờ mục 1.1) | ed89fb1b1 | Duyệt chữ `sale-1212-view.ts`; ghim combo cụ thể cần thêm khoá |
| W141 | Trang hãng: "Khách nói gì về {hãng}" (`GET /brand/public/:slug/reviews`) | 03ee3cbb4 | JSON-LD AggregateRating trang hãng chưa làm |
| W142 | Ô đăng ký nhận tin có đồng ý rõ ràng (chân trang + sau đặt đơn), huỷ 1 chạm | 635ff3475 | Duyệt chữ đồng ý (`newsletter-consent.ts`, cần tư vấn pháp lý); quyết mặc định `notifyPromo` |

### Chưa làm / không có báo cáo
W117 (phân tích lỗi 4xx API ~771/ngày, đang PARKED, cần cho phép ssh chỉ-đọc vào Vietnix), W138 (sửa giá hàng loạt, cần Opus), W139 (quà Tết: gói quà + thiệp, đang T2), W144 (dọn nợ kỹ thuật, chưa bắt đầu).

## 3. Thứ tự gợi ý cho sáng nay (chủ quyết)

1. Bật 2 cờ tìm kiếm (mục 1.3) + nhập 3 từ đồng nghĩa; có thể bật `catalog.restock_alert_enabled`, `retention.refill_21d_reminder_enabled`.
2. Giữ `coupon.abuse_guard_mode = report`.
3. Duyệt `campaign:1212-tet --apply` (2 mã + 3 combo, vẫn TẮT), duyệt chữ `/tet` và khối Trang chủ; rồi bật `campaign.tet_landing_*` và (sau release có W140) `campaign.sale1212_home_*`.
4. Duyệt SQL gỡ ảnh review W104 ("multi" 12 dòng, có hoàn tác).
5. Cho T1 gom release #3 (W125 đã trong #2; xem danh sách CHỜ). Mini entry sát trần: đo lại và cắt trước.
6. Việc cần tay chủ: `npx zmp login` (token -2001) đẩy Mini Testing; điền `company.representative`; chữ pháp lý W106–W108; khoá Turnstile/Resend.

## 4. Giới hạn của tài liệu này
Không đọc PROD: trạng thái bật/tắt hiện tại của các cờ mục 1.3 chưa được kiểm (mặc định ghi theo báo cáo/mã). Nhánh ghi LIVE/CHỜ theo báo cáo và `git merge-base --is-ancestor` với `origin/main` 4b46ad2c8 (đã kiểm trực tiếp cho W116, W119, W123, W125 = LIVE; W127, W129, W132, W134–W137, W140–W142 = CHƯA); các wave khác theo báo cáo của T1.
