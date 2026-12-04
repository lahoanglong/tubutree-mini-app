# Hồ sơ đồng ý nhận tin và bảng luồng gửi tin (Tubu Tree và MSS)

Tài liệu nội bộ, viết 04–05/12/2026 (wave TB-18, chỉ docs). Mục đích: một chỗ cho chủ và luật sư xem (1) hiện trạng đồng ý nhận tin, (2) câu chữ khách đang thấy, (3) phương án hợp lệ, (4) mọi đường gửi tin của Tubu và MSS kèm kênh, mô hình đồng ý và cách huỷ, (5) chỗ hở và wave đề xuất. Không có dòng code nào thay đổi bởi tài liệu này. Tài liệu không kết luận pháp lý.

## 0. Nguồn đã đọc (hash) và quy ước

| Repo | Hash đã đọc | Ghi chú |
|---|---|---|
| Tubu Tree (`tubutree-mini-app`) | `c859ff0f6` = `origin/main` (kiểm bằng `git show c859ff0f6:<đường dẫn>`) | Mọi `file:dòng` của Tubu là ở hash này, trừ khi ghi nhãn nhánh |
| MSS (`chodeli-marketing-support-system`) | `428c6edfd` = `origin/master` | Mọi `file:dòng` của MSS là ở hash này |
| Nhánh Tubu CHƯA merge | W302 `fix/tubu-newsletter-consent-source` `4ddf8dc4c`; W305 `feat/tubu-w305-promo-consent-gate` `060d268e4`; W312 `feat/tubu-w312-promo-gate-sql` `437fb3f4a` | Nhãn **[W302]**, **[W305]**, **[W312]** |

Nhãn: **[main]** có trên `origin/main` (đã gộp, chưa chắc đã deploy PROD); **[W302/W305/W312]** chỉ có trên nhánh; **[đề xuất]** chưa có code. Chưa kiểm trạng thái PROD của bất kỳ cờ nào (mục 8).

Commit w142 (ô "Đăng ký nhận tin", `635ff3475`) đã nằm trong `origin/main`, `wave/w246r8-release` (#8) và `wave/w272r9-release` (#9).

## 1. Tóm tắt

1. **Tubu: "mặc định có" chưa phải đồng ý.** `notifyPromo` mặc định `true` (`apps/api/prisma/schema.prisma:276`) và nhóm PROMO chỉ xét `notifyPromo === true` (`apps/api/src/modules/notifications/notification-categories.ts:58-65`). Khách cũ chưa bấm gì vẫn thuộc nhóm nhận khuyến mãi; mốc bằng chứng `notifyPromoAt` của họ là NULL (`schema.prisma:283`).
2. **Ô "Đăng ký nhận tin" (w142) là đồng ý chủ động** (nút bấm, không tích sẵn, câu đồng ý nêu nội dung, kênh, mục đích, cách huỷ; ghi mốc/nguồn/phiên bản chữ) tại `packages/app-core/src/newsletter-consent.ts:9-15` và `apps/web/src/components/newsletter-optin.tsx:22-80`. **Nhưng trên `origin/main` ô này lỗi khi lưu**: ràng buộc DB `users_notify_consent_source_check` chỉ cho `settings | onboarding | unsubscribe_link` (`apps/api/prisma/migrations/20261117090000_notify_cap_restock/migration.sql:41-45`), còn API ghi `footer_signup`/`post_order` (`notifications.service.ts:32`, `newsletter-optin.tsx:28`). Bản vá **[W302]** (migration `20261205000100_tubu_w302_notify_consent_source`, trên `4ddf8dc4c`) chưa merge.
3. **Huỷ nhận tin trên main cũng lỗi CHECK**: nút "Huỷ nhận tin" và "Không nhận tin" của ô nhận tin gửi `notifyPromo:false` kèm nguồn `footer_signup`/`post_order` (`apps/web/src/components/newsletter-optin.tsx:28,76,100`; `apps/miniapp/src/components/newsletter-optin.tsx:28,66,82`; `notifications.service.ts:851`) nên bị CHECK từ chối: trên main ô này không ghi được cả đồng ý lẫn từ chối, chỉ công tắc Cài đặt hoạt động. Ngoài ra Tubu không có đường huỷ qua link trong tin: nguồn `unsubscribe_link` được DB/API cho phép nhưng không có code nào ghi nó (grep ở `c859ff0f6`). Huỷ chỉ qua công tắc Cài đặt và nút "Huỷ nhận tin".
4. **Tubu không có email tiếp thị** (mục 5.4). ZNS khuyến mãi đi khi mẫu tin có kênh ZNS + mã mẫu (mục 2.2), hoặc khi người gọi truyền sẵn `znsTemplateId` (tier-drop, mục 5.2); seed chỉ có `ORDER_CONFIRMED`/`ORDER_SHIPPING` ở kênh ZNS (`apps/api/prisma/seed.ts:863-864`), mẫu khuyến mãi seed ở kênh `INAPP`. Mẫu trên PROD có bị admin đổi sang ZNS hay không: **chưa kiểm**.
5. **MSS gửi tin Zalo từ tài khoản cá nhân; không có ZNS/SMS** (chưa tìm thấy bộ gửi). Có luồng opt-in do đối tác khai (Tubu), luồng opt-out (chiến dịch, chăm sóc, định kỳ) và luồng lạnh (lời mời kết bạn, thư giới thiệu tự động, kịch bản theo dõi). `Party.marketingOptOut` được kiểm ở hầu hết đường gửi tự động; tin soạn tay trong hộp thư không kiểm (G7).
6. **Bằng chứng MSS nhận từ Tubu là lời khai**: MSS chỉ kiểm hình dạng (`src/lib/cart-rescue/schema.ts:117-145`). Phía Tubu, `consent.at` của nhắc giỏ = `notifyPromoAt ?? notifyOrderZaloAt ?? now` (`apps/api/src/modules/integrations/mss/mss-cart-event-types.ts:84-91`): khách cũ chưa có mốc khuyến mãi bị gắn mốc của đồng ý KHÁC hoặc giờ hiện tại (G3).

## 2. Hiện trạng Tubu (đồng ý, bằng chứng, cổng)

### 2.1 Dữ liệu đồng ý (users)
- Công tắc: `notifyPromo` mặc định `true` (`schema.prisma:276`); tin hành trình đơn qua Zalo `notifyOrderZalo` mặc định `false` (`:293`).
- Bằng chứng: `notifyPromoAt/Source/TextVersion` (`:283-285`), `notifyOrderZaloAt/Source/TextVersion` (`:294-298`). Người cũ: mốc NULL.
- Ghi bằng chứng: `NotificationsService.updatePrefs` ghi mốc, nguồn (mặc định `settings`) và phiên bản chữ (`notifications.service.ts:838-858`). Lưu ý: tắt công tắc cũng có thể ghi mốc, nên `notifyPromoAt` khác NULL không tự nó nghĩa là "đã đồng ý nhận" (người đọc nên kiểm cùng `notifyPromo`).
- Ràng buộc nguồn: `users_notify_consent_source_check` (`migration.sql:41-45`). **[W302]** mở thêm `footer_signup`, `post_order`, `account_card`.

### 2.2 Cổng gửi hiện hành
- `isAllowedByPrefs` (`notification-categories.ts:58-65`): PROMO chỉ cho khi `notifyPromo === true`.
- `notify()` (`notifications.service.ts:230-279`): lưu tin trong app trước; ZNS khi mẫu có kênh ZNS + mã mẫu, hoặc người gọi truyền `znsTemplateId` (có ở tier-drop và MSS).
- **[W305]** `promoAllowed(user, requireConfirmed)` + cờ `notify.promo_require_confirmed_enabled` (mặc định TẮT): cờ bật thì ZNS khuyến mãi, nhắc mua lại Refill, nhắc giỏ MSS chỉ gửi khi `notifyPromoAt` khác NULL; tin trong app của `notify()` không đổi, **trừ** nhắc Refill (trả `NO_CONSENT` trước khi gọi `notify`, nên cả tin trong app cũng ngừng) và nhắc mã sắp hết hạn của W312 (SQL thô); tin đơn hàng không đổi; endpoint admin chỉ đọc `GET /admin/notifications/promo-consent-gap`. **[W312]** thêm cổng cho SQL thô nhắc mã sắp hết hạn và log cảnh báo khi dùng mốc thay thế.

## 3. Câu chữ khách đang thấy và đề xuất

| Phiên bản | Chữ | Nơi dùng | Nguồn |
|---|---|---|---|
| `newsletter-v1-2026-12-04` | "Khi bấm "Đăng ký nhận tin", bạn đồng ý để Tubu Tree gửi tin khuyến mãi, mã giảm giá và ưu đãi qua thông báo trong ứng dụng và Zalo. Tubu Tree dùng thông tin tài khoản của bạn chỉ cho việc này. Bạn huỷ được bất cứ lúc nào chỉ bằng một chạm." Nút "Đăng ký nhận tin"; huỷ: "Huỷ nhận tin" | Chân trang web, màn đặt xong web và Mini App | `packages/app-core/src/newsletter-consent.ts:9,14-15`; `apps/web/src/components/newsletter-optin.tsx:22-80`; `site-footer.tsx:162`; `order-success.tsx:395,481`; miniapp `order-success.tsx:278` **[main]** |
| `notify-prefs-v2-2026-11-17` | Công tắc Cài đặt | Web và Mini App | `packages/app-core/src/api/account.ts:84-86`; `apps/web/src/app/tai-khoan/cai-dat/page.tsx:175`; `apps/miniapp/src/pages/settings.tsx:184` **[main]** |
| `notify-prefs-v1` | Chữ cũ, dùng khi đẩy lựa chọn lưu trên máy lên máy chủ | Client cũ | `account.ts:84-86` **[main]** |
| **v2 [đề xuất]** | "Nhận mã giảm giá và khuyến mãi từ Tubu Tree qua thông báo trong ứng dụng và Zalo. Tubu Tree chỉ dùng tài khoản của bạn cho việc này; bạn huỷ được bất cứ lúc nào bằng một chạm." Nút "Đăng ký nhận ưu đãi" | Thay v1 sau cờ `newsletter.simple_v2_enabled` | Spec `/tmp/waves/tubu/specs/final-nav-newsletter.md`: **chưa có code**, chờ chủ và luật sư duyệt chữ |

Đổi chữ thì phải đổi hằng phiên bản để bằng chứng ghi đúng bản khách thấy. Chính sách bảo mật hiển thị dẫn Nghị định 52/2013, 85/2021, 13/2023 (`packages/app-core/src/legal-core.ts:349`, `legal.ts:85,124`); migration w11_02 còn dẫn Luật 91/2025 và Nghị định 356/2025. **Việc các văn bản đó áp dụng thế nào là câu hỏi cho luật sư (mục 9).**

## 4. Phương án (để chủ và luật sư chọn; chưa đánh giá pháp lý từng phương án)

| Phương án | Nội dung | Ưu | Nhược / rủi ro | Trạng thái |
|---|---|---|---|---|
| A. Giữ mặc định có, chỉ ghi nhận | Không đổi | Không giảm tiếp cận | Khách cũ nhận khuyến mãi (cả nhắc giỏ qua MSS) khi chưa có hành động đồng ý | Hiện trạng |
| B. Cổng "chỉ khi có mốc" | Bật `notify.promo_require_confirmed_enabled` | Không sửa dữ liệu, bật/tắt một cờ, có số đếm trước | Giảm lượng tin; bật ban ngày (tin đã xếp hàng không kiểm lại) | **[W305][W312]** chưa merge; cờ tắt |
| C. Mời xác nhận rõ ràng | Ô nhận tin v1/v2 cho người cũ chưa có mốc | Tạo bằng chứng thật | Cần sửa CHECK trước (W302); khách vãng lai chưa đăng ký được | v1 **[main]** (lỗi CHECK), vá **[W302]**; v2 **[đề xuất]** |
| D. Link huỷ trong tin | Trang huỷ + token ký (tái dùng mẫu `guest-track-link`); ghi nguồn `unsubscribe_link` | Huỷ ngay trong tin | Mẫu ZNS mới là việc ngoài | **[đề xuất]**, cờ `newsletter.unsubscribe_page_enabled` |
| E. Chuyển hẳn opt-in (đặt `notifyPromo=false` cho người chưa có mốc) | Đổi dữ liệu hàng loạt | Sạch về bằng chứng | Mất tiếp cận ngay | Không đề xuất đêm nay |

Thứ tự khuyến nghị: vá CHECK (W302) → xem số đếm → quyết bật B → v2 + D theo luật sư. Không phương án nào tự bật.

## 5. Bảng luồng gửi của Tubu Tree (`c859ff0f6`)

"Mô hình": **opt-in** = cần hành động đồng ý có ghi bằng chứng; **opt-out** = gửi trừ khi khách tắt; **giao dịch** = tin việc của chính khách.

### 5.1 Thu thập và thay đổi đồng ý
| Luồng | file:dòng | Kênh | Mô hình | Bằng chứng | Cách huỷ |
|---|---|---|---|---|---|
| Ô "Đăng ký nhận tin" web | `apps/web/src/components/newsletter-optin.tsx:22-80` (lưu :28, huỷ :76-78), `site-footer.tsx:162`, `order-success.tsx:395,481` | Trong app và Zalo (theo chữ hứa) | **opt-in** | Mốc, nguồn `footer_signup`/`post_order`, phiên bản v1 (`notifications.service.ts:838-858`). **Lỗi CHECK trên main; vá [W302]** | Nút "Huỷ nhận tin" (**cũng lỗi CHECK trên main**), công tắc Cài đặt |
| Ô nhận tin Mini App | `apps/miniapp/src/components/checkout/order-success.tsx:278` | như trên | **opt-in** | như trên | như trên (`apps/miniapp/src/components/newsletter-optin.tsx:28,66,82`) |
| Công tắc khuyến mãi | `apps/web/src/app/tai-khoan/cai-dat/page.tsx:175`, `apps/miniapp/src/pages/settings.tsx:184` | như trên | Người cũ thấy **BẬT mặc định** (opt-out); đổi công tắc ghi nguồn `settings` | `notifications.service.ts:838-858` | Tắt công tắc |
| Đồng ý tin hành trình đơn qua Zalo (MSS gửi) | `schema.prisma:293-298`; cờ tick sẵn `mss.order_consent_prechecked` (`seed.ts:442`, `mss-flag-keys.ts:33`, dùng ở `apps/web/src/components/checkout/guest-checkout.tsx:132`) | Zalo qua MSS | **opt-in** (mặc định false; cờ có thể tick sẵn) | `notifyOrderZaloAt/Source/TextVersion` | Công tắc; MSS báo khách từ chối thì Tubu tắt (`mss_opt_out`) |
| Nguồn `onboarding`, `unsubscribe_link` | `notifications.service.ts:32` | n/a | Chưa có nơi ghi | n/a | **Chưa có route huỷ bằng link** |

### 5.2 Các đường gửi tin khuyến mãi (nhóm PROMO, `notification-categories.ts:14-27`)
| Luồng | file:dòng | Kênh | Mô hình | Điều kiện/cờ mặc định | Cách huỷ |
|---|---|---|---|---|---|
| Nhắc bỏ quên giỏ | `apps/api/src/modules/lifecycle/remarketing.service.ts:109` | Trong app (ZNS theo mẫu) | **opt-out** | `remarketing.cart_abandon_enabled` mặc định **true** (`:18,:58`) | Tắt công tắc khuyến mãi |
| Nhắc bỏ quên giỏ qua Zalo (MSS) | `remarketing.service.ts:129-140`; `mss-cart-event-types.ts:84-91` (consent.at :90) | Zalo qua MSS | Cần `notifyOrderZalo` và `notifyPromo`; **chưa cần `notifyPromoAt`** (main); **[W305]** thêm cổng | `mss.cart_abandoned_zalo_enabled` (`mss-flag-keys.ts:19`) | Công tắc; MSS: trả lời DUNG |
| Nhắc mua lại | `apps/api/src/modules/lifecycle/lifecycle.service.ts:181` | Trong app (ZNS theo mẫu) | **opt-out** | cấu hình `reorder.*` | Tắt công tắc |
| Nhắc Refill 21 ngày | `refill-reminder.service.ts:236-241` (`inAppOnly: !zns`); điều kiện `refill-reminder.rules.ts:35-40` | Trong app; ZNS khi cờ bật | **opt-out** | `retention.refill_21d_reminder_enabled`, `retention.refill_21d_zns_enabled` (`rules.ts:5,7`) | Tắt công tắc. **[W305]** cờ bật: chưa có mốc thì không gửi (cả tin trong app) |
| Cảnh báo giảm giá | `lifecycle.service.ts:265` | Trong app (ZNS theo mẫu) | **opt-out** | — | Tắt công tắc |
| Nhắc mã sắp hết hạn | `lifecycle/coupon-claim-expiry.service.ts:101,113-117` (`inAppOnly`) | Chỉ trong app | **opt-out** | `coupons.claim_expiry_notice_enabled` mặc định tắt | Tắt công tắc. **[W312]** cờ bật: cần `notifyPromoAt` |
| Bản tin thương hiệu | `:350` (`inAppOnly`; `brand-follow-digest.service.ts`) | Chỉ trong app | **opt-out** | `brands.follow_digest_enabled` mặc định tắt (`:16,:105`) | Công tắc khuyến mãi |
| Thông báo đã xem giá | `:105-109` (`inAppOnly`; `viewed-price-notice.service.ts`) | Chỉ trong app | **opt-out** | `catalog.viewed_price_notice_enabled` mặc định tắt | Công tắc khuyến mãi |
| Voucher chào mừng / sinh nhật / quay lại / đơn thứ hai | `apps/api/src/modules/vouchers/vouchers.service.ts:110-118` (`notifySafe`, không `inAppOnly`); 4 cron: hàng giờ (`:202`), 01:00 (`:249`), 02:00 (`:298`), 10:00 (`:476`); mẫu seed kênh `INAPP` (`seed.ts:927-931`) | Trong app; ZNS nếu admin đổi mẫu sang ZNS (chưa kiểm PROD) | **opt-out**, chạy tự động; **W305/W312 không chặn** | Không thấy cờ bật/tắt ở các cron này | Công tắc khuyến mãi |
| Nhắc mã sắp hết hạn (đường thứ hai) | `lifecycle/remarketing.service.ts:169-209` (cron 05:00, `VOUCHER_EXPIRING`, không `inAppOnly`) | Trong app; ZNS nếu mẫu ZNS | **opt-out** | Không thấy cờ bật/tắt; **W312 chỉ chặn `coupon-claim-expiry`, không chặn đường này** | Công tắc khuyến mãi |
| Sản phẩm nổi bật cho chủ gian hàng | `apps/api/src/modules/storefront/storefront-reminder.service.ts:41` (cron thứ Hai 09:00), `:90` | Trong app; ZNS theo mẫu | **opt-out** (nhóm PROMO) | Không thấy cờ bật/tắt | Công tắc khuyến mãi |
| Nhắc xin đánh giá (`REVIEW_REQUEST`) | `notification-delivery.ts:175` xếp nhóm promo, nhưng không có trong `PROMO_CODES` (`notification-categories.ts:14-27`) nên `isAllowedByPrefs` coi là giao dịch | Trong app | **không qua công tắc khuyến mãi** | — | Không có công tắc riêng (chưa kiểm sâu) |
| Báo điểm sắp hết hạn, báo rớt hạng (`POINTS_EXPIRING`, `TIER_DROP_NOTICE`) | `notification-delivery.ts:158,160` (tin chủ động, xếp giao dịch); `apps/api/src/modules/loyalty/tier-drop-notice.service.ts:62-63,128-133` truyền `znsTemplateId` từ cấu hình | Trong app; **ZNS đi được kể cả khi mẫu là INAPP** (do `znsTemplateId` truyền sẵn) | giao dịch/chăm sóc, không qua công tắc khuyến mãi | cấu hình tier-drop | Không có |

### 5.3 Giao dịch và tin ngoài
- Tin đơn hàng, thanh toán, hoàn tiền là `TRANSACTIONAL` (`notification-categories.ts`); ZNS đơn `seed.ts:863-864`. Tin hành trình đơn qua Zalo do MSS gửi cho khách đã bật `notifyOrderZalo`.

### 5.4 Email
Tìm trong `apps/api/src/modules`: chỉ có email OTP, tóm tắt vận hành và email xác nhận đơn dự phòng. **Không có email tiếp thị.** `newsletter-consent.ts` chủ ý không hứa email.

## 6. Bảng luồng gửi của MSS (`428c6edfd`)

Kênh Zalo = tài khoản cá nhân qua cầu zca-js, trừ khi ghi khác. Nền tảng opt-out: `Party.marketingOptOut` (`prisma/schema.prisma:782-783`), sự kiện `MARKETING_OPT_OUT` (`src/lib/care/contact-policy.ts:436`). Chính sách chung: khung gửi mặc định 09:00-23:00 (`src/lib/shared/quiet-window.ts:9-10`); tin tự động (không có người thao tác) chỉ trong 08:30-20:30 và tối đa 1 tin/tuần khi luật khoá `CARE_FLOWS_ENABLED` bật (`src/lib/care/contact-policy.ts:68-76,212-213`; trạng thái PROD chưa kiểm); giới hạn tin tiếp thị/24 giờ cấu hình được từ 1 đến 5 (`:112`). Khách trả lời nguyên tin bằng một trong các cụm "dừng", "stop", "hủy nhận tin"… (`contact-policy.ts:397-415`, gọi ở `src/lib/zalo/message-ingest.ts:525-526`) thì đặt `marketingOptOut`.

| Luồng | file:dòng | Kênh | Đối tượng | Mô hình | Bằng chứng | Cách huỷ | Công tắc |
|---|---|---|---|---|---|---|---|
| Chiến dịch một lần | `src/lib/zalo/campaign-send-job.ts:75-98,269`; duyệt `src/app/api/broadcast/[id]/approve-schedule/route.ts:15-19` (khoá agent, 403) | Zalo 1-1 | `ALL_FRIENDS`, `SELECTED_CONTACTS`, `PHONE_LIST` (`schema.prisma:1081`) | **opt-out** (bạn bè); người ngoài danh bạ là **lạnh** | Không có; chỉ kiểm opt-out | Trả lời "Dừng"; không có dòng huỷ trong nội dung | Người có quyền duyệt ở `/broadcast` |
| `POST /api/ext/zalo/v1/broadcasts` | `src/lib/zalo/operator-broadcast.ts:14-17,97-171` | Chỉ tạo **bản NHÁP** | Chỉ bạn bè (`:124`) | opt-out như trên | Nhật ký | như trên | Khoá Muse/agent `zalo:operator`; 2/phút, 5/ngày; **không phải Tubu gọi** |
| Tubu → nhắc giỏ Zalo | `src/lib/cart-rescue/schema.ts:117-145`; thân tin `constants.ts:58`, `templates.ts:72` | Zalo 1-1 | Khách Tubu | do đối tác khai, không kiểm chứng; phần khuyến mãi phía Tubu lấy từ `notifyPromo` mặc định true nên thực chất gần opt-out (mục 1.1) | `CartRescueEvent.consentAt/consentSource`; `consent.zalo_reminders` phải `true` nếu không 422 | Câu cuối "…bạn nhắn DUNG." | `CART_ABANDONED_ZALO_ENABLED` |
| Tubu → tin đơn | `src/lib/tubu-order-events/schema.ts:222-225`; mẫu `friend/templates.ts:114` | Zalo 1-1 | Người đặt/nhận đơn | **giao dịch**, đồng ý do đối tác khai | `TubuOrderEvent.consentAt` | Trả lời DUNG; **mẫu tin đơn không còn dòng huỷ** | cờ đơn Tubu |
| Tubu → care-events (**Tubu ở `c859ff0f6` chưa có nơi gửi sự kiện này**: grep `care-events` trong `apps/api/src` không có kết quả; dòng này mô tả phía nhận của MSS) | `src/lib/care-flows/sender.ts:295-323` | Zalo 1-1 | Khách Tubu | **opt-in nếu Tubu gửi `promo` thật từ đồng ý có mốc; nếu lấy từ `notifyPromo` mặc định true thì là opt-out trên thực tế** | `CareFlowConsent` | Dòng huỷ cuối tin; DUNG | `CARE_FLOWS_ENABLED` |
| Hàng đợi lời mời kết bạn | `src/lib/zalo/friend-requests.ts:47-55,104,307,660`; nguồn `schema.prisma:987` | Lời mời kết bạn | Nhóm, danh sách SĐT, cộng đồng, thủ công, COLD_LEAD | **lạnh** | `FriendRequest` (`schema.prisma:982-1010`): không có cột đồng ý | Kiểm opt-out trước khi gửi | tối đa 20/ngày (`:104`) |
| Lời chào sau kết bạn | `friend-requests.ts:66-84`, kích hoạt `:817-855`, tối đa/lượt `:152` | Zalo 1-1 | Ai chấp nhận lời mời | Không có đồng ý tiếp thị nào được ghi (chấp nhận kết bạn có phải đồng ý hay không: câu hỏi luật sư) | Chỉ `introMessageSentAt` | Không có dòng huỷ | — |
| Hàng đợi kết bạn từ Google Maps | `src/lib/lead-crawler/cold-lead-friend-queue-job.ts:98,103` (không bước duyệt; loại `marketingOptOut`) | Lời mời kết bạn | `LeadPlace` | **lạnh** | Không | Loại opt-out | cần xác minh `outbound_cold_queue_retired_at` trên PROD |
| Kịch bản theo dõi khách lạnh | `src/lib/lead-crawler/cold-lead-followup-job.ts:160,191` | Zalo 1-1 | Bạn bè COLD_LEAD chưa trả lời | **lạnh** | Không | Kiểm opt-out; không có dòng huỷ | — |
| Máy gửi theo nhịp | `src/lib/outbound/pre-send-checklist.ts:58-130` | Lời mời, Zalo 1-1 | Quán đã duyệt | lạnh có người duyệt | `OutboundSendLog` | Kiểm opt-out trước khi gửi | `P-ENGINE` mặc định false (`src/lib/params/registry.ts:99`) |
| Quy tắc chăm sóc | `src/lib/care/care-job.ts:200-231` | Zalo 1-1 | Khách khớp quy tắc | **opt-out** | `MarketingTouch` | `checkContactAllowed`; không có dòng huỷ | `CareRule.isActive` |
| Khuyến mãi | `src/lib/care/promotion-job.ts:149` (nhóm), `:158` (1-1) | Zalo nhóm, 1-1 | Thành viên | **opt-out** (1-1); **nhóm không kiểm từng thành viên** | — | `checkContactAllowed` (1-1) | — |
| Chiến dịch định kỳ | `src/lib/zalo/recurring-campaign-job.ts:227,393-426` | Zalo 1-1 và nhóm | Nhiều loại đối tượng | **opt-out** (1-1) | `MarketingTouch` | kiểm blacklist/opt-out | `isActive` mặc định **true** (`schema.prisma:1196`) |
| Đăng ký thành viên qua QR | `src/lib/marketing/member-signup.ts:433-480` | Zalo 1-1, lời mời | Ai gửi form công khai | không có ô đồng ý (cách xếp loại: câu hỏi luật sư) | Hàng `MemberSignup` | Form ghi "nhắn 'Dừng'" (`SignupForm.tsx:86`) | — |
| Chiến dịch email | `src/lib/email/send-campaign-job.ts:163` | Email | `EmailContact` ACTIVE, không opt-out | **opt-in chỉ theo trạng thái**; nguồn ACTIVE chưa kiểm | Không có mốc/nguồn | Chân thư (`src/lib/email/body.ts:30-31`); một chạm `src/app/api/email/unsubscribe/route.ts:37-88` | — |
| Email giới thiệu tự động cho khách cào | `src/lib/lead-crawler/auto-intro-email.ts:134-198` | Email | `LeadPlace` | **lạnh** | Không | Chân thư; **thiếu link khi `APP_URL` không đặt** (`lead-email-unsubscribe.ts:53`) | `lead_auto_intro_email_enabled` |
| Đăng bài nội dung lên Zalo (cá nhân, nhóm) | `src/lib/social-content/publishers/zalo-personal.ts:190-191` (opt-out chỉ kiểm cho liên hệ, `:100-105`) | Zalo 1-1 và nhóm | Liên hệ/nhóm | opt-out | — | Kiểm opt-out liên hệ | — |
| Cảm ơn giới thiệu; hàng đợi mua lại | `src/lib/marketing/referrals.ts:143-146`; `src/lib/care/reorder-queue-read.ts:331` | Zalo 1-1 | Người giới thiệu; khách tới hạn | opt-out | `MarketingTouch` | `checkContactAllowed` | — |
| Email thủ công tới khách cào | `src/app/(app)/acquire/leads/actions.ts:517-535` | Email | `LeadPlace` | **lạnh** | Không | cùng lỗ hổng thiếu link khi `APP_URL` không đặt như G12 | — |
| Gửi qua API operator | `src/lib/zalo/operator-api.ts:~1022` | Zalo 1-1 | Theo yêu cầu operator | chưa kiểm sâu | — | — | Khoá `zalo:operator` |
| Nhắc thanh toán chờ | `src/lib/pending-payment/sender.ts` | Zalo 1-1 | Khách có đơn chờ | giao dịch | — | — | `pending-payment-tick` |
| Messenger | `src/lib/facebook-inbox/send.ts:95-97` | Messenger | Người đã nhắn trang | Trả lời trong cửa sổ | Chưa kiểm | không có | — |

Không tìm thấy bộ gửi ZNS hay SMS trong mã MSS. Lưu ý: `src/lib/pancake/create-probe.ts:397` gợi ý Pancake có thể gửi SMS/ZNS sau khi MSS tạo đơn: **chưa kiểm**.

## 7. Chỗ hở và wave đề xuất (mỗi wave sau một cờ TẮT mặc định)

| # | Chỗ hở | Bằng chứng | Wave đề xuất | Cờ đề xuất |
|---|---|---|---|---|
| G1 | **Ô nhận tin lỗi trên main** (CHECK) | `migration.sql:41-45` vs `notifications.service.ts:32` | Merge W302 | Không (sửa lỗi) |
| G2 | Khách cũ chưa có mốc vẫn nhận khuyến mãi ngoài app, nhắc Refill, nhắc giỏ MSS, nhắc mã của `coupon-claim-expiry`. **W305+W312 không phủ**: voucher tự động (chào mừng/sinh nhật/quay lại/đơn thứ hai), `VOUCHER_EXPIRING` của `remarketing`, `REORDER_REMINDER` chung, sản phẩm nổi bật, nhắc đánh giá, báo điểm/rớt hạng (mục 5.2) | mục 2.2, 5.2 | Merge W305 + W312, thêm wave G2b: gate các đường còn lại theo cùng cờ | `notify.promo_require_confirmed_enabled` (mở rộng phạm vi) |
| G2b | (xem G2) | | Wave mới: áp `promoAllowed` cho vouchers.service, remarketing voucher-expiry, storefront-reminder, REVIEW_REQUEST | cùng cờ, chỉ bật cùng lúc | `notify.promo_require_confirmed_enabled` (đã có, tắt) |
| G3 | Bằng chứng gửi MSS dán nhãn sai: `consent.at` lấy mốc đồng ý khác và `consent.source` suy từ `notifyOrderZaloSource` (`mss-cart-event-types.ts:97-100`) | `mss-cart-event-types.ts:84-91` | Gửi nhãn đúng của mốc, hoặc không dùng mốc thay thế; cần chốt nhãn MSS chấp nhận | `mss.cart_consent_label_v2_enabled` |
| G4 | Không có link huỷ trong tin Tubu | mục 5.1 | Trang huỷ + API ký token; mẫu ZNS có link là việc ngoài | `newsletter.unsubscribe_page_enabled` |
| G5 | Chữ v1 là bản nháp; v2 chưa có code; khách vãng lai chưa đăng ký được | mục 3 | Code v2 sau luật sư duyệt chữ | `newsletter.simple_v2_enabled` |
| G6 | Cài đặt hiện công tắc khuyến mãi BẬT cho người cũ trong khi ô nhận tin coi họ "chưa đồng ý" | `cai-dat/page.tsx:175` vs `newsletter-consent.ts` | Đồng bộ hiển thị trạng thái "chưa xác nhận" | `newsletter.settings_pending_state_enabled` |
| G7 | MSS: tin soạn tay trong hộp thư không kiểm `marketingOptOut` (`src/app/(app)/inbox/actions.ts:~82`, `commerce-actions.ts:~75`; chưa kiểm thượng nguồn); riêng bản nháp agent có kiểm (`src/lib/outbound/replies/inbox-drafts.ts:225-269`) | Cảnh báo khi gửi cho khách đã opt-out | `MSS_INBOX_OPTOUT_WARN` |
| G8 | MSS: nhóm Zalo không kiểm từng thành viên | `promotion-job.ts:149`, `recurring-campaign-job.ts:227` | Loại nhóm khỏi chiến dịch tiếp thị hoặc ghi rủi ro | `MSS_GROUP_MARKETING_GUARD` |
| G9 | MSS: phần lớn tin tiếp thị không có dòng huỷ trong nội dung; tin đơn Tubu bỏ dòng DUNG | mục 6; `friend/templates.ts:114` | Thêm dòng huỷ chuẩn vào mẫu tiếp thị | `MSS_OPTOUT_LINE_ON_MARKETING` |
| G10 | MSS: luồng lạnh không có bằng chứng đồng ý | mục 6 | Quyết định chính sách (luật sư); xác minh `outbound_cold_queue_retired_at`; xem tắt `lead_auto_intro_email_enabled` | cờ sẵn có |
| G11 | MSS: đăng ký QR không ô đồng ý; người thứ ba nhập SĐT người khác | `SignupForm.tsx:86` | Thêm ô đồng ý, xác minh SĐT | `MSS_SIGNUP_CONSENT_V2` |
| G12 | MSS: email giới thiệu tự động thiếu link huỷ khi thiếu `APP_URL` | `lead-email-unsubscribe.ts:53` | Chặn gửi khi không có link huỷ | `MSS_EMAIL_REQUIRE_UNSUB_LINK` |
| G13 | Đối tác khai đồng ý, MSS không kiểm chứng | `cart-rescue/schema.ts:117-145` | Ghi nhận rủi ro; có thể gọi lại Tubu xác nhận | `MSS_PARTNER_CONSENT_CALLBACK` |

Tên cờ trong cột cuối là gợi ý đặt tên, chưa có trong code.

## 8. Cần chủ / ngoài hệ thống

1. Merge W302 vào bản phát hành nào (ô nhận tin đang lỗi ở main/#8/#9)? Mặc định: bản kế.
2. Có bật cổng B không, lúc nào (ban ngày), sau khi xem `promo-consent-gap`? Mặc định: giữ tắt.
3. Duyệt chữ v2 và cách hiển thị "chưa xác nhận" ở Cài đặt. Mặc định: chạy v1.
4. Mẫu tin có link huỷ cần đăng ký với Zalo (ngoài hệ thống). Mặc định: chỉ làm trang huỷ và API.
5. Đọc Config PROD (chỉ đọc) để biết cờ nào thật sự bật (Tubu: `remarketing.cart_abandon_enabled`, `mss.cart_abandoned_zalo_enabled`, `retention.refill_21d_*`, kênh của từng mẫu thông báo; MSS: `P-ENGINE`, `CARE_FLOWS_ENABLED`, `CART_ABANDONED_ZALO_ENABLED`, `lead_auto_intro_email_enabled`, `outbound_cold_queue_retired_at`). **Tài liệu này chưa đọc PROD.**
6. Chính sách cho luồng lạnh của MSS và nhóm Zalo.

## 9. Câu hỏi cho luật sư

1. Khách cũ có `notifyPromo=true` mặc định nhưng không có mốc: gửi khuyến mãi trong ứng dụng có cần đồng ý rõ ràng không, hay chỉ kênh ngoài app?
2. Văn bản nào áp dụng cho tin quảng cáo qua Zalo/email và dữ liệu cá nhân (repo dẫn NĐ 52/2013, 85/2021, 13/2023, Luật 91/2025, NĐ 356/2025), và hiệu lực với Tubu và MSS?
3. Câu đồng ý v1/v2 đã đủ nội dung, kênh, mục đích, cách huỷ chưa? Có cần nêu bên thứ ba (MSS xử lý tin Zalo) và thời hạn lưu bằng chứng?
4. Đồng ý khi đăng nhập hoặc đặt hàng có thay cho đồng ý nhận quảng cáo không?
5. Tin hành trình đơn qua Zalo do MSS gửi (đồng ý do Tubu khai) có cần bằng chứng mạnh hơn, hay dòng huỷ trong nội dung (đã bỏ khỏi mẫu)?
6. Lời mời kết bạn, tin giới thiệu tự động, thư giới thiệu tới email cào được, đăng ký QR không ô đồng ý: có được phép không, điều kiện tối thiểu?
7. Gửi khuyến mãi vào nhóm Zalo (không kiểm từng thành viên) có coi là gửi cho từng thành viên không?
8. Lời khai đồng ý của đối tác mà MSS không kiểm chứng: ai chịu trách nhiệm chứng minh, MSS cần giữ gì?
9. Dùng mốc đồng ý khác hoặc giờ hiện tại làm `consent.at` (G3) có làm sai lệch bằng chứng không, và khách cũ nên được mời xác nhận lại thế nào?
10. Huỷ một chạm trong ứng dụng nhưng chưa có link huỷ trong tin: có đủ yêu cầu không?

## 10. Phụ lục: cách kiểm lại và phần chưa kiểm

- Tubu: `git show c859ff0f6:<đường dẫn> | cat -n | sed -n '<từ>,<đến>p'`; nhánh: `4ddf8dc4c` (W302), `060d268e4` (W305), `437fb3f4a` (W312). MSS: `git show 428c6edfd:<đường dẫn>`.
- Chưa kiểm: trạng thái bật/tắt của các cron voucher/storefront trên PROD (không thấy cờ trong code); trạng thái PROD của mọi cờ và kênh mẫu; cách `EmailContact` thành `ACTIVE`; cột đồng ý Messenger; thượng nguồn của `inbox/actions.ts` và `commerce-actions.ts`; 
- Số dòng ghi `~` là gần đúng. Bằng chứng đồng ý do client tự khai: `source` và `textVersion` đến từ client (`packages/app-core/src/api/account.ts:92-97`), máy chủ chỉ kiểm `textVersion` bằng regex (`apps/api/src/modules/notifications/notifications.controller.ts:16`), nên mốc/nguồn/phiên bản chữ là bằng chứng yếu (một client có thể tự đóng dấu). Bản chữ v2 và spec nằm ở `/tmp/waves/tubu/specs/final-nav-newsletter.md` (chưa lưu bền: cần sao vào repo trước khi gửi luật sư). Nguồn `source` của `FriendRequest` ở `prisma/schema.prisma:988`. `legal.ts:85,124` = `packages/app-core/src/legal.ts`. Link huỷ email 'một chạm': đường RFC 8058 một chạm thật là `route.ts:56-72`; link chân thư mở trang xác nhận (GET rồi POST). `FRIEND_REQUEST_SENT`/`INTRO_MESSAGE_SENT` chỉ là chú thích lược đồ (`prisma/schema.prisma:1057`) và chỗ đọc (`src/lib/leads/channel-funnel.ts:390`); bản ghi thật là `FriendRequest.status='SENT'`, `sentAt`, `introMessageSentAt` (`schema.prisma:982-1010`).
