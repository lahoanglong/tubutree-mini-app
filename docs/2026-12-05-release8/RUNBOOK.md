# Release #8 Tubu: deploy sáng 05/12 (08:00–10:00), 1 migration (phương án (a): #8 + vá TB-01)

Nhánh `wave/w246r8-release` (xếp trên `origin/main` c859ff0f6 = release #7 `c303066f1` + W245 `761ea9ce3` + 2 commit tài liệu sản phẩm; đã merge `origin/main` vào nhánh nên đẩy lên `main` là fast-forward). SHA phát hành ghi ở `/tmp/waves/tubu/tubu-w246-release8-prep.done.md` (mục SHA) và PHẢI trùng `git rev-parse origin/main` sau khi đẩy. **0 migration, chỉ cộng thêm, mọi cờ mới TẮT.** Bổ sung cho [docs/launch/deploy-rollback-runbook.md](../launch/deploy-rollback-runbook.md) và [release #7](../2026-12-04-release7/RUNBOOK.md); ở đây chỉ phần riêng của #8.

## Gộp gì
| Wave | Việc | Khách thấy ngay? |
|---|---|---|
| W245 | Đặt đơn: hết hạn kết nối/khoá → 503 "bạn thử lại sau ít giây" thay 500; giao dịch đặt đơn chờ 10 s/15 s; P2028/P2024 → 503 + Retry-After, vẫn báo Sentry | Có (chỉ khi đông/quá tải: lỗi êm hơn) |
| W230 + W237 | Hỏi đáp trang món chỉ hiện câu chuyên gia (ADMIN, hoặc STAFF nhóm CSKH/Marketing); câu khách sau cờ `catalog.qa_customer_answers_enabled`; nhập đánh giá sàn: mỗi mã đơn xác nhận một đánh giá | **Có nếu `catalog.qa_enabled` đang BẬT ở PROD** (xem mục Kiểm trước) |
| W225 | Admin trả lời đánh giá hàng loạt (cờ `reviews.shop_reply_bulk_enabled`, TẮT) | Không |
| W232 + W238 | Trang admin `/admin/theo-doi-1212` (chỉ đọc, ADMIN) + bộ đếm 5xx trong bộ nhớ; cờ `admin.campaign_watch_enabled` TẮT | Không |
| W224 | Bỏ 43 khoá SHOP_COPY không dùng (Mini tổng −2.065 B) | Không |
| W227 | CSS/a11y chạm 44px | Nhẹ |
| W253 | Trang cờ admin: chữ giờ chạy của 4 cờ ghi thống nhất (3 giờ sáng, 9 giờ 30, 10 giờ 15, 11 giờ), chỉ đổi chữ | Không (chỉ admin) |
| W213 | Chỉ file spec e2e | Không |
| W226/W228/W233/W242 | Tài liệu | Không |

W243 (rút ngắn giữ khoá kho) CHỈ vào nếu có GO (xem done.md); nếu không, bỏ qua.

## Kiểm trước (đọc PROD chỉ đếm/health; hỏi chủ nếu cần thêm)
1. `git -C /opt/tubutree rev-parse HEAD` = `c303066f1cec90b482e21d6b06840a78d49a0dfc`, `git status --short` rỗng, `docker ps` api/web healthy; sai thì DỪNG, hỏi.
2. `git fetch origin && git rev-parse origin/main` = SHA phát hành của #8 (sau khi điều phối đẩy). Chưa đẩy thì: `git push origin wave/w246r8-release:main` (fast-forward từ c859ff0f6, đã kiểm `git merge-base --is-ancestor origin/main <nhánh>`; không --force; nếu `origin/main` đã đi tiếp thì merge vào nhánh trước, nếu có code thì DỪNG và báo).
3. Giờ: 08:00–10:00 ngày 05/12, tránh ±7 phút quanh :00/:30 (dùng 08:10–08:23 hoặc 08:38–08:53). KHÔNG trong 20:30–23:30.
4. Hỏi chủ một câu trước W230: cờ `catalog.qa_enabled` trên PROD đang bật hay tắt (đọc `select value from system_configs where key='catalog.qa_enabled'`, chỉ đọc 1 dòng). Bật + có câu chỉ do STAFF khác nhóm trả lời: những câu đó biến mất khỏi trang món và JSON-LD sau deploy. Chủ chấp nhận thì tiếp tục.
5. Đĩa VPS < 85% (`df -h /`); ≥ 80% thì `docker builder prune -f` trước khi build.

## Trình tự (1 migration, chỉ đổi ràng buộc CHECK của bảng users)
Ba script nằm ở `docs/2026-10-28-review/tools/deploy/` (`dep1-prepare.sh`, `dep2-window.sh`, `dep3-check.sh`); nạp IP bằng `source ~/.config/tubu/ops.env` rồi chạy từng cái qua SSH `ssh -i ~/.ssh/chodeli_vietnix_vps root@$TUBU_VPS_IP 'bash -s' -- <SHA> [EXPECT] < script`.
1. **dep1** `<SHA>`: ff-only, giữ image đang chạy (`:prev-c303066f` + `:rollback`), build api + web (~6 phút, API vẫn phục vụ), check-env, go-live pre-deploy (0 FAIL; WARN cũ là bình thường), `.pending-migrations` phải có **1 dòng**.
2. **dep2** `<SHA> 1`: dừng API, backup `pg_dump` + gunzip OK, `migrate deploy` (áp đúng 1 migration `20261205000100_tubu_w302_notify_consent_source`, 364 → 365; mất chưa tới 1 giây, API đã dừng nên không giao dịch nào chờ khoá `users`), seed-reference, bật web rồi API; API ngừng ~25 giây. Đây là bước làm khách gián đoạn: chỉ chạy trong cửa sổ.
3. **dep3**: go-live post-deploy, smoke, ảnh /api/img, WELCOME30, log 10 phút. Sau đó `mkdir -p /root/golive-archive/<sha8> && mv .golive-pre.txt .golive-post.txt /root/golive-archive/<sha8>/`.

## Kiểm sau (cờ mới TẮT, không có gì lạ cho khách)
- Ràng buộc mới: `select convalidated from pg_constraint where conname='users_notify_consent_source_check'` → `t`; `select migration_name from _prisma_migrations order by 1 desc limit 1` → `20261205000100_tubu_w302_notify_consent_source` (365 dòng).
- Ô "Đăng ký nhận tin" ở chân trang: đăng ký bằng một tài khoản thử, không còn lỗi lưu (kiểm bằng log API: không có `users_notify_consent_source_check`).
- `/api/health` ok; web `/`, `/san-pham`, một trang món 200; `GET /products/<slug>/reviews` 200; số dòng bảng không đổi.
- `GET /admin/dashboard/campaign-watch` (cần token admin) → `{"enabled":false}`; không có token → 401.
- Trang món có Hỏi đáp: chỉ câu chuyên gia (so với trước deploy nếu có `catalog.qa_enabled`).
- 10 phút sau: health, container healthy, `docker compose logs --since 10m api | grep -i error` không có lỗi mới, đĩa/RAM ổn.
- Mini: gói đổi (−2.065 B, 43 khoá copy): dựng ZMP mới nếu chủ muốn; bản Mini cũ chạy bình thường với API #8.

### Bảng soát: mỗi tính năng của #8 → dòng kiểm sau deploy (W261)
Mọi lệnh chỉ ĐỌC, không ghi PROD. `<slug>` = một món có hỏi đáp; `$T` = token admin của người trực (không dán vào chat).
| Wave | Dòng kiểm sau deploy | Mong đợi |
|---|---|---|
| W245 | `docker compose -f docker-compose.vietnix.yml logs --since 10m api \| grep -cE 'P2028\|P2024'` | 0 trong giờ thường. Có dòng: đếm theo phút; 503 "bạn thử lại sau ít giây" khi đặt đơn là CHỦ Ý (không phải lỗi mới), nhưng nhiều dòng liên tục = pool/khoá kho nghẽn → báo điều phối, không tự tăng pool. Đường 503 chỉ kiểm được dưới tải (đã có spec `prisma-exception.filter` + script đo W245 trên DB tạm), KHÔNG thử trên PROD |
| W230 + W237 | `curl -s https://<host>/api/products/<slug>/questions` và xem JSON-LD trang món (`curl -s https://<host>/san-pham/<slug> \| grep -o 'FAQPage'`) | Chỉ câu có nhãn Chuyên gia; câu của khách không có trong JSON lẫn JSON-LD (khi `catalog.qa_customer_answers_enabled` chưa bật). Nếu `catalog.qa_enabled` tắt: `{"enabled":false,"total":0,"items":[]}` và không có FAQPage. So với bản ghi trước deploy (mục Kiểm trước, dòng 4) |
| W230 (nhập đánh giá sàn: mỗi mã đơn một đánh giá) | KHÔNG kiểm trên PROD (cần nhập dữ liệu) | Chạy lại spec `external-review-import` trước khi gộp; ghi "chưa kiểm PROD" |
| W225 | `curl -s -o /dev/null -w '%{http_code}' -X POST -H "authorization: Bearer $T" -H 'content-type: application/json' -d '{"ids":[],"text":"x"}' https://<host>/api/reviews/shop-reply/bulk` | Cờ TẮT = 404 (không phải 5xx, không phải 200). Không có token = 401. Đừng gửi `ids` thật |
| W232 | `curl -s -H "authorization: Bearer $T" https://<host>/api/admin/dashboard/campaign-watch`; mở `/admin/theo-doi-1212` bằng tài khoản ADMIN | Cờ TẮT: `{"enabled":false}`, trang mở được và hiện "Trang này chưa bật…", có mục "Theo dõi 12.12" trong trang admin. Tài khoản STAFF không thấy mục này; không token = 401 |
| W238 | Chỉ kiểm sau khi chủ bật `admin.campaign_watch_enabled` (cờ tắt thì API không trả `serverErrors`): lặp lệnh campaign-watch ở trên | `serverErrors.total` là số, `windowMinutes` = 5; sau khi khởi động lại API số về 0 (đếm trong bộ nhớ). Không dùng làm cảnh báo khi chạy 2 instance |
| W224 | `curl -sI https://<host>/` + mở Mini bản cũ (Trang chủ, Giờ vàng, Giỏ) | Không có chữ trống/`undefined` ở chỗ từng dùng 43 khoá bị bỏ; web 200. Mini mới chỉ khi chủ dựng ZMP |
| W227 | Mở 375px: màn trả lời đánh giá admin, ô nhập đánh giá sàn, Mini nút/chạm chính | Vùng chạm ≥ 44px, ô trả lời/nhập cao tối thiểu 44px; không tràn ngang. Chỉ ảnh chụp, không ghi gì |
| W253 | Mở trang cờ tính năng (admin) | 4 cờ ghi giờ chạy đúng chữ: 3 giờ sáng, 9 giờ 30, 10 giờ 15, 11 giờ (không đổi hành vi) |
| W213, W226, W228, W233, W242 | Không có hành vi chạy → không cần dòng kiểm | Chỉ spec/tài liệu |

## Bật cờ (sau deploy, từng cờ, chủ quyết; KHÔNG bật trong cửa sổ deploy)
| Cờ | Ghi chú |
|---|---|
| `admin.campaign_watch_enabled` | bật trước 12.12 để người trực xem; chỉ đọc, ADMIN. Mục "Thanh toán lỗi" = đơn cổng bị huỷ khi chưa thu được tiền (ngưỡng tô đỏ 10%, đủ 10 đơn) |
| `reviews.shop_reply_bulk_enabled` | cần thêm `reviews.shop_reply_enabled` đã bật; tối đa 20 đánh giá một lượt |
| `catalog.qa_customer_answers_enabled`, `catalog.qa_expert_groups` | CHƯA có công tắc ở trang cờ (cần ghi dòng cấu hình trực tiếp hoặc thêm công tắc ở wave sau) |

## Hoàn tác (từ nhẹ tới nặng; 1 migration chỉ MỞ RỘNG ràng buộc nên image cũ chạy tốt với schema mới, không cần đảo)
1. Tắt cờ ở trang cờ tính năng: tức thì.
2. **Quay image cũ** (runbook chính mục 7.2): `docker tag tubutree-api:prev-c303066f tubutree-api:latest` và `tubutree-web:prev-c303066f → latest`, rồi `docker compose -f docker-compose.vietnix.yml up -d --no-build --no-deps api web`, và `git -C /opt/tubutree reset --hard c303066f1cec90b482e21d6b06840a78d49a0dfc` chỉ khi chủ cho phép (cây VPS phải khớp image để lần deploy sau không lệch). Kiểm: `/api/health` ok. Không cần `rollback.sql`: #8 không thêm bảng/cột; migration duy nhất chỉ mở rộng CHECK `users_notify_consent_source_check` (thêm `footer_signup`, `post_order`, `account_card`), image cũ vẫn chạy tốt (nó vốn ghi hai giá trị đó và bị từ chối, CHECK mới nhận). KHÔNG đặt lại CHECK về 3 giá trị khi còn hàng đã ghi `footer_signup`/`post_order`: `VALIDATE` sẽ lỗi.
3. Khôi phục từ backup (runbook chính 7.3): chỉ khi 1–2 không đủ; dùng `.rollback-dump`.
Lưu ý: hoàn tác #8 KHÔNG hoàn tác #7. Quay #7 xem [RUNBOOK #7](../2026-12-04-release7/RUNBOOK.md) (cần đếm hộp định kỳ ACTIVE).

## Giới hạn đã biết
- Cờ chưa có công tắc: xem bảng trên (W230).
- Mục "Lỗi máy chủ (5xx)" của trang Theo dõi 12.12 đếm trong bộ nhớ một tiến trình API: mất khi khởi động lại, với 2 instance chỉ thấy phần của instance trả lời.
- Danh sách "Lỗi khách gặp" lấy đường dẫn do client tự gửi (có thể bị giả); chỉ ADMIN xem.
