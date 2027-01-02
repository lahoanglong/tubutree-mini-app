import { parseConsignmentSettleFrom } from '../../modules/merchant/merchant-config';
import { WASTE_CONFIG_KEYS } from '../../modules/waste-exchange/waste-config.keys';
import { OPS_THRESHOLD_KEYS, type OpsThresholds } from '../../modules/ops/ops-alerts';
import { toShippingEta } from '../../modules/system-config/shipping-eta';
import { evaluateDemoData, type DemoDataSnapshot } from './demo-data-checks';
import { sameProvince } from '@tubutree/shared-types';
import { trimInvisible } from '../../common/text-trim';
import { webLoginMethods } from './env-checks';
import { envValue } from './secrets';
import { parseDbSessionOptions, pgDurationToMs, type DbSessionOptionName } from '../../prisma/db-session-options';
import { fail, pass, warn, type CheckResult, type Env, type GoLivePhase } from './types';

const G_DB = 'Cơ sở dữ liệu';

/** Ba migration của đợt này: khoá orders, bảng điểm nhận vỏ, đánh giá theo từng lần mua. */
export const REQUIRED_MIGRATIONS = [
  '20261014213300_r6_admin_orders_recipient_search',
  '20261015070000_r8_refill_locations_table',
  '20261015150000_r8_multi_reviews_unique_per_order',
] as const;
const ORDERS_LOCK_MIGRATION = REQUIRED_MIGRATIONS[0];
const MULTI_REVIEWS_MIGRATION = REQUIRED_MIGRATIONS[2];

/**
 * Migration mà image cũ vẫn chạy đúng trên schema sau khi áp: quay lại bằng image (runbook 7.2) hợp lệ khi danh sách chờ áp chỉ
 * gồm tên trong danh sách này. Gồm ba migration của đợt đầu, hai migration nhỏ thêm sau đó (hai cột NULL trên variations, một
 * cột trên bảng trả hàng cũ), waste_exchange (chỉ thêm bảng và cột mới mà image cũ không đọc), tám migration đợt hardening
 * 05/11 chỉ dựng chỉ mục (không đổi dữ liệu, không đổi cột), hi (một cột NULL mới trên orders mà image cũ không đọc), câu
 * chuyện sản phẩm (một cột JSONB NULL mới trên products mà image cũ không đọc), w5 (chỉ sửa chữ cột `variations.name` của vài
 * chục dòng, không đổi schema), w7 (gỡ một chỉ mục một phần, truy vấn cũ rơi về chỉ mục thường), mss_foundation (cột
 * `orders.backendRoute` có mặc định mà image cũ không đọc, không ghi; trigger chỉ chạy khi câu UPDATE đổi giá trị cột đó),
 * mss_order_events (cột có mặc định trên users/orders và bảng outbox mới mà image cũ không đọc, không ghi), pdp_compare_flag
 * (chỉ thêm một dòng cờ tắt vào `system_configs`, không đổi schema) và engagement_daily_badges (bảng `user_badges` mới, 6 dòng mẫu
 * `missions` có `disabledAt` nên image cũ không liệt kê, không cho nhận; 2 cờ tắt).
 */
export const IMAGE_COMPATIBLE_MIGRATIONS: readonly string[] = [
  ...REQUIRED_MIGRATIONS,
  '20261015160000_r9_sync_stock_same_clock_markers',
  '20261015170000_r10_legacy_returns_received',
  '20261020000000_waste_exchange',
  '20261105130000_hd1_coupon_milestone_period_idx',
  '20261105130100_hd1_users_guest_partial_idx',
  '20261105130200_hd1_notification_inapp_indexes',
  '20261105130300_hd1_points_history_index',
  '20261105130400_hd1_feed_new_order_index',
  '20261105130500_hd1_reviews_public_list_index',
  '20261105140000_payouts_status_index',
  '20261105180000_hg_zns_stuck_logs_index',
  '20261105190000_hi_order_pancake_error_kind',
  '20261105200000_product_story_config',
  '20261105230000_w5_variation_name_repair',
  '20261106010000_w7_drop_zns_failed_sentat_index',
  '20261117040000_mss_foundation',
  '20261117060000_mss_order_events',
  '20261117070000_pdp_compare_flag',
  '20261117083000_game_mini_core',
  '20261117090000_notify_cap_restock',
  // Hai bảng mới (nội dung bổ sung MSS, trạng thái kéo) mà image cũ không đọc; FK trỏ về products chỉ khoá ngắn lúc thêm vì bảng mới rỗng.
  '20261117100000_mss_catalog_enrichment',
  '20261117120000_engagement_daily_badges',
  // Chỉ thêm một dòng cờ tắt vào `system_configs`, không đổi schema.
  '20261118170000_mss_stock_sync_flag',
  // Bảng mới `admin_audit_logs` (sổ dọn đơn thử ở /admin/gio-g), rỗng lúc tạo; image cũ không đọc, không ghi.
  '20261121130000_w13_02_admin_audit_logs',
  // Chỉ thêm chỉ mục trigram một phần trên products (món đang bán + đã duyệt) cho bước chịu gõ sai; image cũ vẫn dùng chỉ mục đầy đủ.
  '20261122090000_w16_03_products_active_approved_trgm_idx',
  // Một cột NULL mới trên orders (mã link CTV của đơn) mà image cũ không đọc, không ghi, kèm chỉ mục thường trên cột đó.
  '20261124090000_w24_01_orders_affiliate_link_code',
  // Cột boolean có mặc định trên orders và cột có mặc định 'buyer' trên outbox MSS; image cũ không đọc hai cột, câu tìm theo (orderId, eventType)
  // và createMany skipDuplicates của nó vẫn chạy trên chỉ mục duy nhất mới; một dòng cờ tắt.
  '20261125070000_w35_01_order_recipient_zalo',
  // Chỉ thêm chỉ mục thường trên `users.mergedIntoId`; không đổi cột, câu của image cũ chỉ được thêm đường đọc.
  '20261127220000_w45_02_users_merged_into_idx',
  // Chỉ thêm hai dòng cờ game mini vào `system_configs`, không đổi schema; image cũ không đọc hai khoá này.
  '20261128140000_w48_01b_game_mini_arcade_flags',
  // Chỉ thêm một dòng `theme.seasonal` vào `system_configs`, không đổi schema; image cũ không đọc khoá này.
  '20261128190000_w57_01_theme_seasonal',
  // Bảng mới `order_staff_notes` rỗng lúc tạo, FK CASCADE về orders (khoá ngắn, lock_timeout 5 giây); image cũ không đọc, không ghi.
  '20261128220000_w51_01_order_staff_notes',
  // Bình luận bài Cẩm nang: 3 bảng mới rỗng + enum + chỉ mục + FK CASCADE về users/articles (lock_timeout 5 giây); image cũ không đọc, không ghi, cờ articles.comments_enabled tắt mặc định.
  '20261207100000_tubu_article_comments',
  // Dấu chấm/duyệt ảnh đánh giá bằng AI: 2 enum + 1 bảng mới rỗng + chỉ mục + FK CASCADE về reviews (lock_timeout 5 giây); image cũ không đọc, không ghi, cờ reviews.ai_image_suggest_enabled tắt mặc định.
  '20261207150000_tubu_w355_review_image_assessments',
  // Checkout SDK của Zalo: chỉ thêm cột NULL mới (gatewayOrderId/TransId/Method, failedAt, failMessage) và một chỉ mục duy nhất trên gatewayOrderId (NULL không đụng nhau) vào payment_attempts;
  // image cũ không đọc, không ghi các cột này, các lệnh ghi ZaloPay cũ vẫn chạy nguyên. Tính năng chỉ sống sau cờ cấu hình ZALO_CHECKOUT_PRIVATE_KEY.
  '20261207210000_tubu_zalo_checkout_attempt',
  // Release #7 (W215), bốn migration chỉ CỘNG THÊM (bảng mới rỗng + cột NULL/có mặc định + chỉ mục + CHECK trên cột mới), không backfill. Đã chạy ĐÚNG image cũ
  // (fb969b838) trên schema mới: 44/45 spec race tiền/đơn/đánh giá/yêu thích/định kỳ/gộp-xoá tài khoản xanh (spec còn lại đỏ y hệt trên schema cũ: lỗi DI của spec). Đường
  // quay lại bằng image cũ hợp lệ (TRỪ hộp định kỳ W209: mã cũ không biết boxId nên mỗi món ACTIVE thuộc hộp thành một đơn riêng; tạm dừng chúng trước, xem RUNBOOK mục Hoàn tác);
  // muốn bỏ hẳn dữ liệu mới thì docs/2026-12-04-release7/rollback.sql.
  '20261204100000_tubu_w209_subscription_boxes',
  '20261204120000_tubu_w166_wishlist_price_at_save',
  '20261204120100_tubu_w168_gift_cards',
  '20261204120200_tubu_w208_review_reply_helpful',
  // Chỉ NỚI hai CHECK của waste_request_lines (khai >= 0, nhận >= 0 và không bắt nhận <= khai khi cờ bật): mọi dòng cũ vẫn thoả, image cũ chạy tiếp được miễn cờ waste.received_credit_enabled chưa từng bật.
  '20261204130000_tubu_w424_waste_received_over_declared',
  // Chỉ mở rộng danh sách giá trị của CHECK nguồn đồng ý nhận tin (không đổi dữ liệu, không thêm cột): image cũ ghi footer_signup/post_order vốn bị CHECK cũ từ chối, CHECK mới nhận hết.
  '20261205000100_tubu_w302_notify_consent_source',
  // Đợt r14: bảng mới `game_action_keys` (khoá chống gửi trùng cho game spin / streak-freeze), rỗng lúc tạo, không FK, không đụng bảng cũ, kèm hai chỉ mục trên bảng mới; image cũ không đọc, không ghi.
  '20261207090000_tubu_game_action_keys',
  // Giá thành viên: một cột TEXT NULL mới `carts.couponSource`, image cũ không đọc, không ghi (ADD COLUMN không mặc định, khoá ngắn, lock_timeout 5s).
  '20261207130000_tubu_member_price_coupon_source',
  // Tin kiểm tra mã quét: một mẫu tin và một cờ tắt (INSERT ON CONFLICT DO NOTHING); image cũ không đọc hai khoá này.
  '20261207130000_tubu_w361_external_points_review_notice',
  // Bảng mới `short_links` (rỗng lúc tạo, không FK vào bảng cũ); image cũ không đọc, không ghi.
  '20261207131000_tubu_w340_short_links',
  // Bảng mới `mss_order_mirror_outbox` (FK ON DELETE CASCADE tới orders chỉ khoá ngắn vì bảng rỗng) và một cờ tắt; image cũ không ghi dòng nào vào đó.
  '20261207160000_tubu_w343_mss_order_mirror_outbox',
  // Hai cột NULL mới trên bảng outbox mới ở trên; image cũ không đọc.
  '20261207160100_tubu_w343d_mss_mirror_synced_order_updated_at',
  '20261207160200_tubu_w343e_mss_mirror_synced_body_hash',
  // Checkout SDK Zalo: năm cột NULL mới trên payment_attempts + chỉ mục UNIQUE trên cột mới (khoá ghi ngắn trên bảng nhỏ); image cũ không đọc, không ghi các cột này.
  '20261207210000_tubu_zalo_checkout_attempt',
  // Lệnh quản trị từ MSS: bảng mss_admin_command mới rỗng + chỉ mục + CHECK trên bảng mới + một dòng cờ mss.admin_commands_enabled (tắt); không động bảng đang chạy; image cũ không đọc, không ghi.
  '20261207150000_tubu_w328_mss_admin_commands',
  // Chỉ thêm một dòng cấu hình mss.admin_command_actors = [] (rỗng = từ chối mọi lệnh), ON CONFLICT DO NOTHING; không đổi schema.
  '20261207150100_tubu_w328_mss_admin_actors',
  // Chỉ thêm một dòng cờ mss.admin_commands_payment_enabled (tắt) vào system_configs, ON CONFLICT DO NOTHING; không đổi schema.
  '20261207150200_tubu_w337_mss_payment_command_flag',
  // Chỉ UPDATE MỘT dòng system_configs (mô tả của khoá mss.admin_commands_enabled): không đổi schema, bảng nhỏ, image cũ không đọc mô tả.
  '20261207150300_tubu_w337_mss_admin_commands_description',
  // R50/R55: UPDATE chữ mẫu tin khách theo code, chỉ khi còn đúng bản cũ (một dòng mỗi lệnh); không đổi schema, image cũ vẫn chạy.
  '20261212120000_r50_customer_message_voice',
  '20261212180000_r55_customer_message_copy_fixes',
  // R52: bảng external_photo_claims + enum mới (image cũ không đọc, không ghi), lock_timeout 5s.
  '20261212160000_tubu_r52_external_photo_claims',
  // R52: một câu CREATE UNIQUE INDEX CONCURRENTLY trên points_transactions (refType EXTERNAL_PHOTO mà image cũ không ghi), không khoá ghi.
  '20261212160100_tubu_r52_photo_points_unique',
  // R52: chỉ INSERT mẫu tin nội bộ OPS_EXTERNAL_CLAIMS_DAILY, ON CONFLICT DO NOTHING; không đổi schema.
  '20261212160200_tubu_r52_claims_daily_reminder',
  // Bảng packing_photos mới (image cũ không đọc, không ghi), route ghi sau cờ tắt, lock_timeout 5s.
  '20261213233000_packing_photos',
  // Bảng refill_swap_basis mới (image cũ không đọc, không ghi). Thêm khoá ngoại tới points_transactions giữ khoá SHARE ROW EXCLUSIVE trên bảng đó trong chốc lát
  // (chặn ghi sổ điểm lúc ấy, đọc không bị chặn); bảng mới rỗng nên không quét dòng cũ. lock_timeout 5s: chờ quá 5s thì migration lỗi, không treo ghi.
  '20261214140000_refill_swap_basis',
  // Thêm MỘT cột kind VARCHAR(12) NOT NULL DEFAULT 'like' vào article_comment_likes (bảng nhỏ, cờ bình luận Cẩm nang tắt); image cũ không đọc, không ghi cột này, lock_timeout 5s.
  '20261216090000_tubu_article_comment_reactions',
  '20261216120000_q_t67_seasonal_event_wheel',
  // Bảng partner_order_pushes mới (trạng thái bền đẩy/huỷ đơn Chợ Deli sang ERP; cờ tắt), không khoá ngoại, không đụng orders; image cũ không đọc, không ghi; lock_timeout 5s.
  '20261217200000_partner_order_pushes',
  // COD qua Checkout SDK Zalo: hai cột NULL mới trên payment_attempts và hai bảng mới rỗng (zalo_checkout_notifies, zalo_order_status_reports); image cũ không đọc, không ghi,
  // lock_timeout 5s. Trước khi lùi image phải xử lý hết đơn COD còn PENDING_PAYMENT: image cũ coi là COD thường và đẩy sang kho (RUNBOOK nộp Zalo, mục 7).
  '20261223200000_zalo_checkout_cod',
  // Một câu CREATE INDEX CONCURRENTLY IF NOT EXISTS trên orders(guestPhone) cho cầu MSS đọc đơn; không khoá ghi, image cũ không dùng chỉ mục.
  '20261217203000_orders_guest_phone_index',
  // Thêm cột ackedAt (nullable) vào partner_order_pushes cho nút "đã kiểm tay"; image cũ không đọc/ghi bảng này.
  '20261218000000_partner_order_pushes_acked_at',
  // Bảng order_flower_proofs mới (ảnh bó hoa thật trước giao), khoá ngoại tới orders có cascade; image cũ không đọc, không ghi bảng này.
  '20261218090000_order_flower_proofs',
  // Một cột NULL mới `orders.paymentHoldUntil`: image cũ không đọc, không ghi; đơn Giờ vàng khi đó chờ theo hạn thường.
  '20261218100000_tubu_order_payment_hold_until',
  // Một câu CREATE INDEX CONCURRENTLY IF NOT EXISTS trên orders(endCustomerKey) cho cầu MSS đọc đơn CTV lên hộ; không khoá ghi, image cũ không dùng chỉ mục.
  '20261218120000_orders_end_customer_key_index',
  // Bốn cột NULL mới trên subscriptions (program, discountPct, deliverySlot, cardMessage) và hai CHECK thêm NOT VALID rồi VALIDATE; gói cũ giữ NULL, image cũ không đọc, không ghi.
  '20261218130000_subscribe_save_partner_programs',
  // Thêm 2 cột vào products: quickSpecs JSONB (rỗng được) và imageIllustrative BOOLEAN DEFAULT false (hằng, không viết lại bảng); image cũ không đọc, không ghi; lock_timeout 5s.
  '20261218170000_product_quick_specs',
  // Một cột NULL trên order_items, không mặc định, không chỉ mục: chỉ đổi danh mục; image cũ không đọc, không ghi. lock_timeout 5s.
  '20261218210000_order_items_subscription_id',
  // Thêm cột cancelAckedAt (nullable) vào partner_order_pushes: "đã kiểm tay" lệnh huỷ tách khỏi lệnh tạo; image cũ không đọc/ghi cột này.
  '20261219040000_partner_order_pushes_cancel_acked_at',
  // Bảng cart_recovery_reminders mới (cờ nhắc giỏ an toàn tắt) và chỉ mục carts(updatedAt); image cũ không đọc, không ghi bảng này, lock_timeout 5s.
  '20261220000000_cart_recovery_reminders',
  // Chỉ dữ liệu: hạ một dòng system_configs `reviews.photo_reward_points` từ 100 xuống 50 (khi còn đúng 100) và ghi một dòng system_config_history;
  // không đổi cấu trúc, image cũ vẫn đọc khoá này từ DB.
  '20261220100000_photo_reward_points_50',
  // Chỉ thêm index seasonal_event_spins(eventId, prizeType) cho phép cộng điểm vòng quay; không đổi cột, image cũ không biết tới. lock_timeout 5s.
  '20261220110000_seasonal_event_spins_event_prize_type_idx',
  // Hai cột NULL mới trên seasonal_event_prizes (tierWeights JSONB, productId TEXT), không mặc định, không chỉ mục; image cũ không đọc, không ghi. lock_timeout 5s.
  '20261220140000_seasonal_event_prizes_tier_weights_product',
  // Sáu bảng mới, rỗng, cho nhiệm vụ thêm lượt quay (cờ event_quests.enabled tắt) và người theo dõi OA; chỉ mục trên chính bảng mới, không FK,
  // không đụng bảng cũ nên image cũ không đọc, không ghi, không chờ khoá.
  '20261220150000_seasonal_event_quests',
  // ADD VALUE IF NOT EXISTS 'NONE' vào enum SeasonalPrizeType: không khoá bảng, không đổi dòng nào. Image cũ đọc dòng giải NONE sẽ lỗi enum,
  // nên chỉ quay lại image cũ an toàn khi sự kiện có ô "Chúc may mắn" còn tắt (chưa ai quay).
  '20261221160000_seasonal_prize_type_none',
  // Chỉ INSERT bốn dòng system_configs (event_wheel.enabled, event_quests.enabled, catalog.discover_search_enabled tắt;
  // ops.external_claims_daily_reminder_enabled bật như mặc định trong mã), ON CONFLICT DO NOTHING: không đổi cấu trúc, không khoá bảng; image cũ đọc cùng khoá với cùng giá trị mặc định.
  '20261221170000_admin_flag_keys_seed',
  // Chỉ thêm: 2 bảng mới catalog_hygiene_scans/catalog_hygiene_issues (khoá ngoại tới products, xoá dây chuyền) và dòng cờ
  // `catalog.hygiene_scan_enabled` = false; image cũ không đọc hai bảng này. Tạo index trên bảng mới rỗng, không khoá products lâu.
  '20261221000000_catalog_hygiene',
  // Bảng mới partner_catalog_sync_runs (đồng bộ danh mục Chợ Deli B2C + Hoa LVEB, cờ catalog.partner_sync.enabled tắt): image cũ không đọc,
  // không ghi bảng này; bảng rỗng nên tạo chỉ mục không khoá lâu, lock_timeout 5s.
  '20261220120000_partner_catalog_sync_runs',
  // ADD COLUMN "shortLabel" TEXT (nullable) vào seasonal_event_prizes: image cũ không chọn cột này, không ghi, không chờ khoá lâu.
  '20261221200000_seasonal_prize_short_label',
  // Bảng b2b_inquiries mới (yêu cầu báo giá quà doanh nghiệp), khoá ngoại tới users SET NULL, 2 dòng cấu hình và 1 mẫu thông báo; image cũ không đọc, không ghi.
  '20261223090000_b2b_gifting_inquiries',
  // Chỉ INSERT hai dòng system_configs (referral.order2_guard_enabled tắt, referral.order2_monthly_cap 0), ON CONFLICT DO NOTHING; image cũ không đọc hai khoá này.
  '20261222230000_referral_order2_guard_config',
  // Một cột game_profiles.bonusSpins INTEGER NOT NULL DEFAULT 0 (hằng, không viết lại bảng): lượt quay tặng của thưởng giới thiệu;
  // image cũ không đọc, không ghi. lock_timeout 5s.
  '20261220200000_referral_bonus_spins',
  // Chỉ thêm hai dòng system_configs khoá phút giờ nghỉ Zalo (INSERT ... ON CONFLICT DO NOTHING); không sửa dòng có sẵn, không đổi cấu trúc.
  // Image cũ không đọc khoá phút.
  '20261221220000_notify_quiet_minutes',
  // Chỉ INSERT một dòng system_configs (event_wheel.entry_enabled tắt), ON CONFLICT DO NOTHING: không đổi cấu trúc, không khoá bảng; image cũ không đọc khoá này.
  '20261222120000_event_wheel_entry_flag',
  // ADD COLUMN firstTouchSource/firstTouchCampaign/firstTouchAt (nullable, không mặc định) vào orders: chỉ sửa catalog, không viết lại bảng, lock_timeout 5s;
  // image cũ không chọn, không ghi ba cột này.
  '20261223090000_orders_first_touch',
  // Một CREATE INDEX CONCURRENTLY trên orders("firstTouchSource", "createdAt"): không chặn ghi đơn; image cũ không phụ thuộc chỉ mục này.
  '20261223090100_orders_first_touch_index',
  // Ba bảng mới (product_list_edits, product_list_edit_lines, admin_screen_daily), không khoá ngoại tới bảng có sẵn: không khoá bảng nào đang dùng;
  // image cũ không đọc, không ghi.
  '20261224100000_product_list_edits_admin_screen_views',
  // Một cột NULL mới articles."scheduledAt" và chỉ mục thường trên bảng nhỏ này; lock_timeout 5s. Image cũ không đọc cột: trước khi lùi image phải đưa bài
  // hẹn giờ chưa tới về nháp (câu SQL ghi trong migration), nếu không bài hiện sớm.
  '20261223113000_tubu_article_scheduled_at',
  // Cột articles.noindex BOOLEAN NULL DEFAULT false (hằng, không viết lại bảng) và bảng mới article_redirects rỗng, FK CASCADE về articles, lock_timeout 5s;
  // image cũ không đọc, không ghi hai thứ này (link cũ của bài đã gộp trả 404 như bài gỡ).
  '20261223100000_article_noindex_redirects',
  // Bảng mới `places` (địa điểm biên tập của Cẩm nang, cờ articles.places_enabled tắt), rỗng lúc tạo, không khoá ngoại, kèm một dòng cờ tắt; image cũ không đọc, không ghi.
  '20261223150000_tubu_places',
  // Hai bảng mới rỗng search_stat_imports, search_stats (số Google admin nhập tay), khoá ngoại chỉ nối hai bảng này: không khoá bảng cũ; image cũ không đọc, không ghi.
  '20261223170000_search_stats',
  // Một cột NULL mới reviews."guestAuthorName" (không viết lại bảng, lock_timeout 5s) và một dòng cờ tắt; image cũ không đọc, không ghi cột. Nếu cờ
  // reviews.guest_order_enabled đã từng bật thì image cũ không xoá tên rút gọn ở cột này khi khách xoá tài khoản.
  '20261223190000_guest_order_reviews',
  // Hai bảng mới rỗng restock_guest_alerts, restock_guest_counters và một dòng system_configs (catalog.restock_guest_enabled tắt): image cũ
  // không đọc, không ghi. Khoá ngoại tới variations tạo trên bảng rỗng nên giữ khoá rất ngắn, lock_timeout 5s.
  '20261223200000_restock_guest_alerts',
  // Bảng mới rỗng article_ideas và hai enum mới, khoá ngoại SET NULL tới articles tạo trên bảng rỗng nên giữ khoá rất ngắn; image cũ không đọc, không ghi.
  '20261223200000_article_ideas',
  // Chỉ thêm hai chỉ mục trên hai bảng nhỏ article_comments, partner_order_pushes, lock_timeout 5s; image cũ đọc và ghi như trước.
  '20261224160000_inbox_queue_indexes',
  // Một cột NULL mới order_status_history."reasonCode" (không viết lại bảng) và chỉ mục (toStatus, createdAt), lock_timeout 5s; image cũ không đọc, không ghi cột.
  // Dựng chỉ mục chặn ghi lịch sử đơn trong lúc chạy (bảng nhỏ).
  '20261225090000_order_cancel_reason_code',
  // Chỉ dữ liệu: nâng một dòng system_configs `checkout.guest_daily_ip_cap` từ 5 lên 20 (khi còn đúng 5) và ghi một dòng system_config_history;
  // không đổi cấu trúc, image cũ đọc cùng khoá từ DB nên cũng theo trần 20.
  '20261225090000_guest_network_cap_20',
  // Chỉ thêm hai cột NULL (contactedAt, contactedById) vào restock_guest_alerts, lock_timeout 5s: image cũ không đọc, không ghi hai cột này.
  '20261224100000_restock_guest_contacted',
  // Hai bảng mới rỗng cart_shares, cart_share_counters, không khoá ngoại, và một dòng system_configs (cart.share_enabled tắt): image cũ không đọc, không ghi.
  '20261224170000_cart_shares',
  // Chỉ UPDATE một dòng system_configs (mốc đếm ngược /tet còn giữ 12/12) kèm một dòng lịch sử, và INSERT khoá hạn đặt rỗng, ON CONFLICT DO NOTHING:
  // không đổi cấu trúc, không khoá bảng; image cũ đọc được mốc mới và không đọc khoá hạn đặt.
  '20261223210000_tet_landing_countdown',
  // Chỉ INSERT mẫu tin nội bộ OPS_ORDER_NEW, ON CONFLICT DO NOTHING; không đổi schema, image cũ không đọc.
  '20261226170000_ops_order_new_template',
  // Chỉ INSERT mẫu tin nội bộ OPS_ORDER_OVERDUE, ON CONFLICT DO NOTHING; không đổi schema, image cũ không đọc.
  '20261227170000_ops_order_overdue_template',
  // Chỉ INSERT khoá cấu hình `merch.refill_shelf_enabled`, ON CONFLICT DO NOTHING; không đổi schema, image cũ không đọc.
  '20261228120000_merch_refill_shelf_flag',
  // Bảng mới rỗng article_ai_runs, không khoá ngoại; image cũ không đọc, không ghi.
  '20261228230000_article_ai_runs',
  // Chỉ INSERT mẫu tin nội bộ OPS_ORDERS_NO_WAYBILL và khoá cấu hình `orders.waybill_reminder_hours`, ON CONFLICT DO NOTHING; không đổi schema, image cũ không đọc.
  '20261229050000_ops_orders_no_waybill_template',
  // Bảng mới rỗng staff_order_zalo_notices, không khoá ngoại, và hai khoá cấu hình `mss.staff_order_zalo_*` (cờ tắt, người nhận trống); image cũ không đọc, không ghi.
  '20261229120000_staff_order_zalo_notices',
  // Hai câu UPDATE, mỗi câu tối đa một dòng notification_templates theo code (khoá duy nhất), chỉ khi còn đúng chữ mặc định cũ; không đổi cấu trúc.
  // Image cũ đọc cùng cột, cùng biến mẫu nên vẫn gửi đúng (chữ mới).
  '20261224150000_payment_templates_neutral_copy',
  // Chỉ INSERT mẫu tin nội bộ OPS_ORDER_CANCELLED_BY_CUSTOMER, ON CONFLICT DO NOTHING; không đổi schema, image cũ không đọc.
  '20261229160000_ops_order_cancelled_by_customer_template',
  // Bảng mới rỗng mss_staff_signins, không khoá ngoại, và khoá cấu hình `mss.staff_signin_enabled` (tắt); image cũ không đọc, không ghi.
  '20261229180000_mss_staff_signins',
  // Chỉ dữ liệu: thay câu cũ trong các dòng system_configs chính sách và ghi system_config_history; không đổi schema, image cũ đọc cùng khoá nên hiện chữ mới.
  '20261229200000_bct_policy_wording',
  // Chỉ UPDATE chữ vài mẫu tin thông báo khi còn đúng bản mặc định cũ; không đổi schema, image cũ đọc cùng mẫu.
  '20261229200100_bct_refund_notice_days',
  // Chỉ UPDATE chữ một mẫu tin (thêm biến {{since_note}}); image cũ không điền biến nên render rỗng, ra đúng câu cũ.
  '20261230100000_refund_bank_since_note',
  // Chỉ UPDATE chữ trang Thanh toán và Bảo mật (bỏ ZaloPay); không đổi schema, image cũ đọc cùng khoá nên hiện chữ mới.
  '20261230200000_bo_zalopay_chinh_sach',
  // Thêm 4 cột rỗng ở orders và hai trigger chỉ đổi đơn có deletedAt; image cũ không đọc, không ghi cột nào trong đó.
  '20261231100000_order_soft_delete',
  // Chỉ INSERT khoá cấu hình `mss.staff_order_late_zalo_enabled` (tắt), ON CONFLICT DO NOTHING; không đổi schema, image cũ không đọc.
  '20261231100000_staff_order_late_zalo_flag',
  // Bảng mới rỗng product_shop_sold (khoá ngoại tới products, xoá theo món); image cũ không đọc, không ghi.
  '20270101100000_product_shop_sold',
  // 2 bảng mới rỗng và 2 khoá cấu hình (cờ tắt); image cũ không đọc, không ghi.
  '20270101120000_review_ai_summary',
  // Hai bảng mới rỗng guest_referral_invites, referral_reward_holds, không khoá ngoại, và một dòng system_configs (referral.guest_invite_enabled tắt).
  // Image cũ không đọc: khách đã nhận link mời sẽ theo luật thưởng cũ, không cần SĐT đã xác minh; dòng chờ nằm yên tới khi image mới chạy lại.
  '20261224110000_guest_referral_invites',
  // Bảng mới rỗng variation_shop_sold và hai cột mặc định 0 ở variations; image cũ không đọc, không ghi.
  '20270101130000_variation_shop_sold',
  // Chỉ UPDATE chữ mục tóm tắt trang đổi trả; không đổi schema, image cũ đọc cùng khoá nên hiện chữ mới.
  '20270101090000_doi_tra_tom_tat',
  // Hai bảng mới rỗng product_marketplace_links, product_marketplace_clicks và hai dòng system_configs để trống; image cũ không đọc, không ghi.
  '20270101200000_product_marketplace_links',
];

/**
 * Migration nặng đã biết trong danh sách chờ áp khi PROD còn ở bản cũ hơn (không chỉ các migration của đợt). `ordersLock`: viết
 * lại bảng orders hoặc dựng chỉ mục (không CONCURRENTLY) trên đó. Các cái còn lại giữ khoá trên users hoặc points_transactions
 * (UPDATE cả bảng, ràng buộc, chỉ mục duy nhất một phần). Chưa đo riêng từng cái: ước theo migration r6. Spec quét mọi migration sau
 * bản PROD (UPDATE, chỉ mục, ràng buộc, LOCK TABLE, SQL động) để danh sách này không thiếu cái mới và cái nào đụng orders thì có ordersLock.
 */
export const HEAVY_MIGRATIONS: ReadonlyArray<{ name: string; ordersLock: boolean }> = [
  { name: '20261010170000_orders_invoice_open_index', ordersLock: true },
  { name: '20261012100000_pd3_points_lot_schema', ordersLock: false },
  { name: '20261012110000_pd3_xu_to_points', ordersLock: false },
  { name: '20261012130000_pd3_freeze_coins', ordersLock: false },
  { name: '20261013172522_p2_pancake_inbound_attention', ordersLock: true },
  { name: '20261013173621_p3_gomdon_order_note_cleanup', ordersLock: true },
  { name: '20261014003644_p1_pancake_outbound_sync_state', ordersLock: true },
  { name: '20261014003831_p8_seller_merchant_fulfilment', ordersLock: true },
  { name: '20261014090000_p5_refunds_returns_queue', ordersLock: false },
  { name: '20261014150000_p4_admin_ops_search', ordersLock: true },
  { name: ORDERS_LOCK_MIGRATION, ordersLock: true },
  { name: '20261016210000_r11_delivered_effects_marker', ordersLock: true },
  { name: '20261018000100_n1_indexes', ordersLock: false },
  { name: '20261018140000_lr_reports_source_indexes', ordersLock: true },
  { name: '20261018170100_lr_orders_filter_indexes', ordersLock: true },
  { name: '20261018210000_points_1d', ordersLock: true },
  { name: '20261019100000_external_orders', ordersLock: false },
  { name: '20261019170000_chat_review1', ordersLock: false },
  { name: '20261020000000_waste_exchange', ordersLock: false },
  { name: '20261020100000_review_return_reversal', ordersLock: false },
  { name: '20261020120000_q19_reversal_effects_marker', ordersLock: true },
  { name: '20261104130000_perf_indexes_notification_points_retention', ordersLock: false },
  { name: '20261104140500_review_image_versions_backfill', ordersLock: false },
  { name: '20261104141000_product_thumbnail_ref', ordersLock: false },
  { name: '20261104142500_feed_post_image_summary_backfill', ordersLock: false },
  { name: '20261104160500_user_affiliate_revoked_backfill', ordersLock: false },
  { name: '20261104180000_order_payment_unlinked', ordersLock: true },
  { name: '20261104180100_order_payment_unlinked_first_at', ordersLock: false },
  { name: '20261105130100_hd1_users_guest_partial_idx', ordersLock: false },
  { name: '20261105130200_hd1_notification_inapp_indexes', ordersLock: false },
  { name: '20261105130300_hd1_points_history_index', ordersLock: false },
  { name: '20261105180000_hg_zns_stuck_logs_index', ordersLock: false },
  { name: '20261117040000_mss_foundation', ordersLock: true },
  { name: '20261117083000_game_mini_core', ordersLock: false },
  { name: '20261208130000_refill_swap_points_unique', ordersLock: false },
  { name: '20261117090000_notify_cap_restock', ordersLock: false },
  // Chỉ mục duy nhất một phần trên points_transactions (thưởng REVIEW_PHOTO, mỗi dòng đơn một lần); không đụng orders.
  { name: '20261118142510_review_green_corner', ordersLock: false },
  // Thêm cột NULL (chỉ sửa catalog) rồi dựng chỉ mục thường (không CONCURRENTLY) trên orders: chặn ghi orders trong lúc dựng.
  { name: '20261124090000_w24_01_orders_affiliate_link_code', ordersLock: true },
  // Một giao dịch: chỉ mục duy nhất trên points_transactions và VALIDATE users chạy trước; ALTER orders đặt cuối nên khoá orders chỉ giữ vài mili giây.
  { name: '20261127100000_w42_01_marketplace_lot_phone_mask', ordersLock: false },
  // Chỉ mục thường (không CONCURRENTLY) trên users.mergedIntoId: chặn ghi users trong lúc dựng; cột thưa, không đụng orders.
  { name: '20261127220000_w45_02_users_merged_into_idx', ordersLock: false },
  // DROP + ADD CHECK + VALIDATE trên users trong một giao dịch: giữ khoá bảng users trong lúc quét; không đụng orders.
  { name: '20261205000100_tubu_w302_notify_consent_source', ordersLock: false },
];

export const ORDERS_LOCK_SECONDS_PER_300K = 14;
const ORDERS_LOCK_SMALL = 50_000;
const ORDERS_LOCK_MIN_SECONDS = 2;
const ORDERS_WINDOW_FACTOR = 5;
const ORDERS_WINDOW_MIN_SECONDS = 120;

/** ~2 giây dưới 50 nghìn đơn, ~14 giây cho mỗi 300 nghìn đơn (đo ở UAT, chỉ cho migration r6); nhân theo số migration nặng trên orders. */
export function estimateOrdersLockSeconds(orderCount: number, heavyCount = 1): number {
  const one = orderCount < ORDERS_LOCK_SMALL ? ORDERS_LOCK_MIN_SECONDS : Math.ceil((orderCount * ORDERS_LOCK_SECONDS_PER_300K) / 300_000);
  return one * Math.max(1, heavyCount);
}

/** Cửa sổ bảo trì nên xin: gấp 5 lần ước tính, tối thiểu 2 phút (còn phải dừng api, backup, khởi động lại). */
export function recommendedWindowSeconds(orderCount: number, heavyCount = 1): number {
  return Math.max(ORDERS_WINDOW_MIN_SECONDS, estimateOrdersLockSeconds(orderCount, heavyCount) * ORDERS_WINDOW_FACTOR);
}

export interface ZnsTemplateRow {
  code: string;
  channel: string;
  zaloTemplateId: string | null;
}

/** Ảnh chụp chỉ-đọc của DB; collector điền, các hàm dưới đây chỉ phân tích. */
export interface DbSnapshot {
  /** Tên migration đã áp xong (finished_at có giá trị, chưa rolled_back). */
  appliedMigrations: string[];
  /** Migration bắt đầu mà chưa xong, chưa rolled_back: hỏng giữa chừng. */
  unfinishedMigrations: string[];
  /** Tên migration trong thư mục prisma/migrations của image đang chạy. */
  expectedMigrations: string[];
  orderCount: number;
  /** `tableExists`: bảng waste_points (migration 20261020000000_waste_exchange) đã có chưa; chưa có thì hai số đếm là 0. */
  /** `activePointsWithoutHours`: điểm ACTIVE chưa có khung giờ mở cửa nào; vắng nghĩa là chưa đo. `activeWarehouseProvinceCodes`: mã tỉnh của các kho ACTIVE; vắng nghĩa là chưa đo. */
  waste: { tableExists: boolean; totalPoints: number; activeWarehouses: number; activeWarehousesWithPhone: number; activePointsWithoutHours?: number; activeWarehouseProvinceCodes?: string[] };
  /** Giá trị các khoá SystemConfig cần xem; khoá không có trong DB thì không xuất hiện. */
  configs: Record<string, unknown>;
  /** pointMultiplier của từng hạng trong membership_tiers; bảng chưa có hoặc trống thì []. */
  membershipTiers: number[];
  dealerTierCount: number;
  adminCount: number;
  pendingAdminGrants: number;
  znsTemplates: ZnsTemplateRow[];
  /** Log ZNS còn PENDING/RETRYING mang tiền tố chờ đối soát tay (cron quét log kẹt đã đánh dấu); vắng nghĩa là chưa đo. */
  znsReviewPending?: number;
  /** COD_MAX_PER_ORDER trong code (checkout-split.ts). */
  codMaxPerOrder: number;
  /** current_setting của ba hạn chờ, đọc trên kết nối dựng đúng như API (cùng DB_SESSION_OPTIONS). */
  sessionTimeouts: Record<DbSessionOptionName, string>;
  demoData?: DemoDataSnapshot;
  /** Phần collector không đọc được vì schema DB cũ hơn mã (P2021/P2022): mã lỗi theo từng phần. Vắng nghĩa là đọc đủ. */
  degraded?: Partial<Record<'configs' | 'waste' | 'membershipTiers' | 'dealerTiers' | 'admin' | 'zns' | 'znsReview' | 'demoData', string>>;
}

export const CONFIG_KEYS_OF_INTEREST = [
  'shipping.free_threshold',
  'shipping.flat_fee_below_threshold',
  'shipping.eta_min_days',
  'shipping.eta_max_days',
  'shipping.gomdon.config',
  'shipping.gomdon.recycling_enabled',
  'waste.enabled',
  'waste.lane_mailin_enabled',
  'waste.lane_pickup_enabled',
  'waste.rules_text',
  'waste.mailin_fee_table',
  'waste.mailin_min_points',
  'waste.pickup_min_points',
  'waste.customer_monthly_cap_points',
  'merchant.commission_pct',
  'merchant.default_shipping_fee',
  'merchant.settlement_hold_days',
  'merchant.consignment_settle_from',
  'payment.bank_bin',
  'payment.bank_account_no',
  'payment.bank_account_name',
  'company.legal_name',
  'company.tax_code',
  'company.address',
  'legal.dieu-khoan',
  'legal.bao-mat',
  'legal.doi-tra',
  'legal.van-chuyen',
  'legal.thanh-toan',
  'legal.gia',
  'legal.khieu-nai',
  'legal.dieu-kien-cung-cap',
  'app.miniapp_base_url',
  'web.guest_checkout_enabled',
  ...Object.values(OPS_THRESHOLD_KEYS).map((t) => t.key),
] as const;

export const COD_CAP_VND = 5_000_000;
// Số mẫu cũ trong migration 20260625070000: chỉ số này mới bị coi là chưa xác nhận; tài khoản thật đã chốt thì PASS.
const PLACEHOLDER_BANK_ACCOUNT = '9984606774';

export interface DbContext {
  phase: GoLivePhase;
  env: Env;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

function listNames(names: string[], max = 4): string {
  return names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} và ${names.length - max} cái nữa`;
}

function migrationChecks(s: DbSnapshot, phase: GoLivePhase): CheckResult[] {
  const out: CheckResult[] = [];
  const applied = new Set(s.appliedMigrations);
  const expected = new Set(s.expectedMigrations);

  out.push(
    s.unfinishedMigrations.length === 0
      ? pass(G_DB, 'db.migrations_failed', 'Migration chạy dở', 'không có')
      : fail(
          G_DB,
          'db.migrations_failed',
          'Migration chạy dở',
          `đang dở: ${listNames(s.unfinishedMigrations)}`,
          'Dừng, không deploy tiếp. Xem mục "Migration lỗi giữa chừng" trong docs/launch/deploy-rollback-runbook.md (prisma migrate resolve --rolled-back, hoặc restore bản backup).',
        ),
  );

  const pending = s.expectedMigrations.filter((m) => !applied.has(m));
  if (pending.length === 0) {
    out.push(pass(G_DB, 'db.migrations_pending', 'Migration đã áp đủ', `${expected.size} trên ${expected.size}`));
  } else if (phase === 'pre-deploy') {
    out.push(warn(G_DB, 'db.migrations_pending', 'Migration đã áp đủ', `${pending.length} cái sẽ được áp khi deploy: ${listNames(pending)}`, 'Bình thường trước khi deploy; chạy lại với --phase=post-deploy sau khi deploy xong.'));
  } else {
    out.push(
      fail(G_DB, 'db.migrations_pending', 'Migration đã áp đủ', `thiếu ${pending.length}: ${listNames(pending)}`, 'Chạy `pnpm exec prisma migrate deploy` bằng image mới (xem runbook), rồi chạy lại kiểm tra.'),
    );
  }

  if (phase === 'pre-deploy' && pending.length > 0) {
    const extra = pending.filter((m) => !IMAGE_COMPATIBLE_MIGRATIONS.includes(m));
    const heavy = HEAVY_MIGRATIONS.filter((h) => pending.includes(h.name)).map((h) => h.name);
    const scopeTitle = 'Phạm vi migration sẽ áp';
    out.push(
      extra.length === 0
        ? pass(
            G_DB,
            'db.pending_scope',
            scopeTitle,
            `chỉ các migration của đợt (${pending.length}): quay lại bằng image cũ (runbook 7.2) hợp lệ${heavy.length > 0 ? `; nặng: ${listNames(heavy, HEAVY_MIGRATIONS.length)}` : ''}; ${
              pending.includes(MULTI_REVIEWS_MIGRATION)
                ? 'r8 còn chờ: 7.2 đếm đánh giá trùng và dựng lại chỉ mục đánh giá cũ'
                : 'r8 đã áp từ trước: 7.2 bỏ qua bước đếm đánh giá trùng và chỉ mục đánh giá cũ'
            }`,
          )
        : warn(
            G_DB,
            'db.pending_scope',
            scopeTitle,
            `${pending.length} migration chờ áp, ${extra.length} cái nằm ngoài các migration của đợt${heavy.length > 0 ? `; nặng: ${listNames(heavy, HEAVY_MIGRATIONS.length)}` : ''}`,
            'Xin cửa sổ theo TOÀN BỘ danh sách chờ áp, không chỉ các migration của đợt (runbook mục 1.0 và 3). Quay lại chỉ bằng image cũ KHÔNG an toàn khi danh sách có migration ngoài IMAGE_COMPATIBLE_MIGRATIONS (db-checks.ts, runbook 7.0): chỉ còn khôi phục bản backup (runbook 7.3).',
          ),
    );
  }

  const ahead = s.appliedMigrations.filter((m) => !expected.has(m));
  out.push(
    ahead.length === 0
      ? pass(G_DB, 'db.migrations_ahead', 'DB không đi trước mã', 'mọi migration trong DB đều có trong image')
      : warn(
          G_DB,
          'db.migrations_ahead',
          'DB không đi trước mã',
          `DB có ${ahead.length} migration mà image này không có: ${listNames(ahead)}`,
          'Image đang chạy cũ hơn DB (vd quay lại image cũ sau khi migrate). Chỉ an toàn khi đã kiểm theo mục Rollback của runbook.',
        ),
  );

  const notInImage = REQUIRED_MIGRATIONS.filter((m) => !expected.has(m));
  const notApplied = REQUIRED_MIGRATIONS.filter((m) => !applied.has(m));
  const reqTitle = 'Ba migration của đợt này';
  if (notInImage.length > 0) {
    out.push(fail(G_DB, 'db.required_migrations', reqTitle, `image không chứa: ${listNames([...notInImage])}`, 'Image chưa build từ mã mới nhất; build lại từ nhánh đã chốt.'));
  } else if (notApplied.length === 0) {
    out.push(pass(G_DB, 'db.required_migrations', reqTitle, 'cả ba migration bắt buộc (r6 recipient_search, r8 bảng điểm nhận cũ, r8 multi_reviews) đều đã áp'));
  } else if (phase === 'pre-deploy') {
    out.push(warn(G_DB, 'db.required_migrations', reqTitle, `chưa áp: ${listNames([...notApplied])}`, 'Bình thường trước khi deploy.'));
  } else {
    out.push(fail(G_DB, 'db.required_migrations', reqTitle, `chưa áp: ${listNames([...notApplied])}`, 'Áp migration theo runbook rồi chạy lại.'));
  }
  return out;
}

function ordersLockCheck(s: DbSnapshot): CheckResult {
  const title = 'Số đơn và thời gian khoá bảng orders';
  const applied = new Set(s.appliedMigrations);
  const expected = new Set(s.expectedMigrations);
  const heavy = HEAVY_MIGRATIONS.filter((h) => h.ordersLock && expected.has(h.name) && !applied.has(h.name)).map((h) => h.name);
  if (applied.has(ORDERS_LOCK_MIGRATION) && heavy.length === 0) {
    return pass(G_DB, 'db.orders_lock', title, `${s.orderCount.toLocaleString('vi-VN')} đơn; migration khoá bảng đã áp xong, không còn rủi ro này`);
  }
  const seconds = estimateOrdersLockSeconds(s.orderCount, heavy.length);
  const window = Math.ceil(recommendedWindowSeconds(s.orderCount, heavy.length) / 60);
  const named = heavy.length > 1 || (heavy.length === 1 && heavy[0] !== ORDERS_LOCK_MIGRATION);
  const many = named ? ` (${heavy.length} migration nặng trên orders chờ áp, mỗi cái tính ngang migration r6: ${listNames(heavy, HEAVY_MIGRATIONS.length)})` : '';
  const detail = `${s.orderCount.toLocaleString('vi-VN')} đơn, ước tính khoá orders ~${seconds} giây${many}, cửa sổ nên xin ≥ ${window} phút`;
  if (s.orderCount < ORDERS_LOCK_SMALL) return pass(G_DB, 'db.orders_lock', title, detail);
  return warn(G_DB, 'db.orders_lock', title, detail, 'Đặt hàng và webhook bị chặn suốt lúc khoá: chọn giờ vắng nhất, báo trước, xin cửa sổ theo số trên (runbook mục 3).');
}

function wastePointCheck(s: DbSnapshot, env: Env): CheckResult {
  const id = 'db.waste_point';
  const title = 'Điểm đổi rác (kho và điểm nhận)';
  const enabled = s.configs['waste.enabled'] === true;
  if (enabled && s.waste.activeWarehouses === 0) {
    return fail(
      G_DB,
      id,
      title,
      'waste.enabled đang bật nhưng chưa có kho (WAREHOUSE) nào đang hoạt động',
      'Thêm một kho đang hoạt động ở Quản trị, Đổi rác và game, Đổi rác, Điểm nhận; nếu chưa kịp thì tắt waste.enabled ở Quản trị, Cấu hình, để khách không gửi được rác khi chưa có nơi nhận.',
    );
  }

  // Khoá vắng nghĩa là đường Gửi về kho đang bật (mặc định true, như waste-public-config.ts).
  const mailinOn = 'waste.lane_mailin_enabled' in s.configs ? s.configs['waste.lane_mailin_enabled'] === true : true;
  if (enabled && mailinOn && s.waste.activeWarehousesWithPhone === 0) {
    return fail(
      G_DB,
      id,
      title,
      'waste.enabled đang bật, đường Gửi về kho đang bật nhưng kho đang hoạt động chưa có số điện thoại (nhà vận chuyển cần số này để giao kiện)',
      'Vào Quản trị, Đổi rác và game, Đổi rác, Điểm nhận, mở kho và điền ô Số điện thoại bằng số thật của kho; hoặc tắt waste.lane_mailin_enabled ở Quản trị, Cấu hình.',
    );
  }

  const rules = s.configs['waste.rules_text'];
  if (enabled && (typeof rules !== 'string' || rules.trim() === '')) {
    return fail(
      G_DB,
      id,
      title,
      'waste.enabled đang bật nhưng thể lệ (waste.rules_text) còn trống: khách phải tick đồng ý với một thể lệ chưa có chữ',
      'Nhập thể lệ ở Quản trị, Cấu hình, nhóm waste; nếu chưa kịp thì tắt waste.enabled.',
    );
  }
  if (enabled && (s.waste.activePointsWithoutHours ?? 0) > 0) {
    return fail(
      G_DB,
      id,
      title,
      `waste.enabled đang bật nhưng ${s.waste.activePointsWithoutHours} điểm đang hoạt động chưa có giờ mở cửa: khách thấy "Chưa cập nhật giờ mở cửa"`,
      'Vào Quản trị, Đổi rác và game, Đổi rác, Điểm nhận, mở từng điểm và điền giờ mở cửa; hoặc tạm dừng điểm đó.',
    );
  }
  const feeZones = (s.configs['waste.mailin_fee_table'] as { zones?: unknown } | undefined)?.zones;
  if (enabled && mailinOn && !(Array.isArray(feeZones) && feeZones.length > 0)) {
    return fail(
      G_DB,
      id,
      title,
      'waste.enabled đang bật, đường Gửi về kho đang bật nhưng bảng vùng phí ship (waste.mailin_fee_table) chưa có vùng nào: mọi khách thấy khung "Toàn quốc"',
      'Điền vùng phí (ít nhất TP.HCM) ở Quản trị, Cấu hình, waste.mailin_fee_table; hoặc tắt waste.lane_mailin_enabled.',
    );
  }

  const whProvinces = s.waste.activeWarehouseProvinceCodes ?? [];
  if (enabled && mailinOn && whProvinces.length > 0 && Array.isArray(feeZones)) {
    const zoneCodes = (feeZones as { provinceCodes?: unknown }[]).flatMap((z) => (Array.isArray(z.provinceCodes) ? z.provinceCodes.filter((c): c is string => typeof c === 'string') : []));
    if (!whProvinces.some((w) => zoneCodes.some((c) => sameProvince(c, w)))) {
      return fail(
        G_DB,
        id,
        title,
        `waste.mailin_fee_table chưa có vùng nào chứa tỉnh của kho đang hoạt động (${whProvinces.join(', ')}): khách cùng tỉnh với kho vẫn thấy khung "Toàn quốc"`,
        'Thêm tỉnh của kho vào một vùng phí ở Quản trị, Cấu hình, waste.mailin_fee_table (mã "79" và "84_VN79" đều được hiểu là cùng một tỉnh).',
      );
    }
  }

  const warnings: string[] = [];
  const hints: string[] = [];
  const gomdonReady = s.configs['shipping.gomdon.recycling_enabled'] === true && Boolean(envValue(env, 'GOMDON_PHONE') && envValue(env, 'GOMDON_PASSWORD'));
  if (s.configs['waste.lane_pickup_enabled'] === true && !gomdonReady) {
    warnings.push('waste.lane_pickup_enabled bật nhưng Gomdon chưa sẵn sàng (công tắc shipping.gomdon.recycling_enabled hoặc GOMDON_PHONE/GOMDON_PASSWORD), nên đường Thu kèm đơn vẫn ẩn');
    hints.push('Chỉ bật waste.lane_pickup_enabled để chạy đơn thử trên bản chưa mở cho khách thật (cờ toàn cục, không có danh sách theo khách); để bật lâu dài khi Gomdon đã trả lời bằng văn bản và đơn thử chạy đạt (spec 12.4), nếu không thì tắt lại. Muốn đơn thử chạy được thì bật công tắc Gomdon và đặt tài khoản Gomdon.');
  }

  const numOr = (key: keyof typeof WASTE_CONFIG_KEYS): number => {
    const v = s.configs[key];
    return isNum(v) ? v : (WASTE_CONFIG_KEYS[key].default as number);
  };
  const cap = numOr('waste.customer_monthly_cap_points');
  const mailin = numOr('waste.mailin_min_points');
  const pickup = numOr('waste.pickup_min_points');
  let capWarned = false;
  if (mailin > cap) {
    warnings.push(`waste.mailin_min_points (${mailin}) lớn hơn waste.customer_monthly_cap_points (${cap}): đường Gửi về kho đóng với mọi khách`);
    capWarned = true;
  }
  if (pickup > cap) {
    warnings.push(`waste.pickup_min_points (${pickup}) lớn hơn waste.customer_monthly_cap_points (${cap}): đường Thu kèm đơn đóng với mọi khách`);
    capWarned = true;
  }
  if (capWarned) hints.push('Hạ ngưỡng tối thiểu hoặc nâng waste.customer_monthly_cap_points ở Quản trị, Cấu hình, nhóm waste.');

  if (warnings.length > 0) return warn(G_DB, id, title, warnings.join('; '), hints.join(' '));
  return pass(G_DB, id, title, enabled ? `${s.waste.activeWarehouses} kho đang hoạt động, ${s.waste.totalPoints} điểm trong bảng waste_points` : 'chương trình đang tắt (waste.enabled)');
}

const SANE: Record<keyof OpsThresholds, [number, number]> = {
  unsyncedMinutes: [5, 240],
  stuckOrders: [1, 50],
  webhookFailed: [1, 50],
  queueFailed1h: [1, 100],
  repeatHours: [1, 48],
  gomdonBacklogMinutes: [5, 240],
};

function opsThresholdCheck(s: DbSnapshot): CheckResult {
  const title = 'Ngưỡng báo động ops.*';
  const problems: string[] = [];
  for (const k of Object.keys(OPS_THRESHOLD_KEYS) as (keyof OpsThresholds)[]) {
    const { key, fallback } = OPS_THRESHOLD_KEYS[k];
    const [lo, hi] = SANE[k];
    if (!(key in s.configs)) {
      problems.push(`${key} chưa có (dùng mặc định ${fallback})`);
      continue;
    }
    const v = s.configs[key];
    if (!isNum(v) || v <= 0) {
      problems.push(`${key} không phải số dương (sẽ dùng mặc định ${fallback})`);
    } else if (v < lo || v > hi) {
      problems.push(`${key}=${v} ngoài khoảng gợi ý ${lo} đến ${hi}`);
    }
  }
  return problems.length === 0
    ? pass(G_DB, 'db.ops_thresholds', title, 'cả 6 ngưỡng là số dương trong khoảng gợi ý')
    : warn(G_DB, 'db.ops_thresholds', title, problems.join('; '), 'Chỉnh ở Quản trị, Cấu hình, nhóm ops. Báo động vẫn chạy với mặc định, nhưng ngưỡng quá lỏng thì đơn kẹt lâu mới được báo.');
}

function shippingRateCheck(s: DbSnapshot): CheckResult {
  const title = 'Phí vận chuyển Tubu giao';
  const keys = ['shipping.free_threshold', 'shipping.flat_fee_below_threshold'] as const;
  const bad = keys.filter((k) => k in s.configs && (!isNum(s.configs[k]) || (s.configs[k] as number) < 0));
  if (bad.length > 0) return fail(G_DB, 'db.shipping_rates', title, `${bad.join(', ')} không phải số không âm`, 'Sửa ở Quản trị, Cấu hình, nhóm shipping; sai là khách bị tính phí sai.');
  const missing = keys.filter((k) => !(k in s.configs));
  if (missing.length > 0) return warn(G_DB, 'db.shipping_rates', title, `chưa có ${missing.join(', ')} (mã dùng mặc định)`, 'Ghi rõ ở Quản trị, Cấu hình, nhóm shipping để con số hiển thị cho khách là con số bạn quyết định.');
  return pass(G_DB, 'db.shipping_rates', title, `freeship từ ${vnd(s.configs[keys[0]] as number)}, phí ${vnd(s.configs[keys[1]] as number)} khi dưới ngưỡng`);
}

function shippingEtaCheck(s: DbSnapshot): CheckResult {
  const title = 'Ngày giao dự kiến (Giao dự kiến ở màn thanh toán)';
  const [min, max] = [s.configs['shipping.eta_min_days'], s.configs['shipping.eta_max_days']];
  const eta = toShippingEta(min, max);
  if (eta) return pass(G_DB, 'db.shipping_eta', title, `${eta.minDays} đến ${eta.maxDays} ngày`);
  const unset = (v: unknown) => v === undefined || v === null;
  const detail =
    unset(min) && unset(max)
      ? 'shipping.eta_min_days và shipping.eta_max_days chưa đặt: khách không thấy dòng "Giao dự kiến"'
      : 'khoảng ngày thiếu hoặc không hợp lệ (cần hai số nguyên 0 đến 60, max không nhỏ hơn min): khách không thấy dòng "Giao dự kiến"';
  return warn(G_DB, 'db.shipping_eta', title, detail, 'Đặt shipping.eta_min_days và shipping.eta_max_days ở Quản trị, Cấu hình, nhóm shipping. Một khoảng chung cho cả nước, chưa theo tỉnh.');
}

function commissionCheck(s: DbSnapshot): CheckResult {
  const title = 'Phí sàn và phí ship đối tác';
  const pct = s.configs['merchant.commission_pct'];
  const fee = s.configs['merchant.default_shipping_fee'];
  if ('merchant.commission_pct' in s.configs && (!isNum(pct) || pct < 0 || pct >= 1)) {
    return fail(G_DB, 'db.merchant_terms', title, 'merchant.commission_pct phải là phân số từ 0 đến dưới 1 (ví dụ 0.15), không phải 15', 'Sửa ở Quản trị, Cấu hình, nhóm merchant; sai là đối soát đối tác sai tiền.');
  }
  if ('merchant.default_shipping_fee' in s.configs && (!isNum(fee) || fee < 0)) {
    return fail(G_DB, 'db.merchant_terms', title, 'merchant.default_shipping_fee không phải số không âm', 'Sửa ở Quản trị, Cấu hình, nhóm merchant.');
  }
  if (!('merchant.commission_pct' in s.configs)) {
    return warn(G_DB, 'db.merchant_terms', title, 'chưa có merchant.commission_pct (mã dùng mặc định 15%)', 'Ghi rõ mức phí sàn bạn đã thoả thuận với đối tác ở Quản trị, Cấu hình.');
  }
  if (pct === 0) {
    return warn(G_DB, 'db.merchant_terms', title, 'phí sàn 0%: Tubu không thu phí trên đơn đối tác tự giao', 'Đúng ý thì bỏ qua; nếu không, đặt lại merchant.commission_pct.');
  }
  return pass(G_DB, 'db.merchant_terms', title, `phí sàn ${((pct as number) * 100).toFixed(2).replace(/\.?0+$/, '')}%, phí ship đối tác ${isNum(fee) ? vnd(fee) : 'mặc định'}`);
}

function holdCheck(s: DbSnapshot): CheckResult {
  const title = 'Số ngày giữ tiền trước khi đối soát';
  const key = 'merchant.settlement_hold_days';
  if (!(key in s.configs)) return pass(G_DB, 'db.settlement_hold', title, 'chưa ghi, mã dùng mặc định 7 ngày');
  const v = s.configs[key];
  if (!isNum(v) || v < 0 || !Number.isInteger(v)) return fail(G_DB, 'db.settlement_hold', title, `${key} không phải số ngày nguyên không âm`, 'Sửa ở Quản trị, Cấu hình, nhóm merchant.');
  if (v !== 7) return warn(G_DB, 'db.settlement_hold', title, `đang là ${v} ngày, quyết định của chủ shop là 7 ngày`, 'Đúng ý thì bỏ qua; nếu không, đặt lại 7 (trùng hạn đổi/trả).');
  return pass(G_DB, 'db.settlement_hold', title, '7 ngày');
}

function consignmentFromCheck(s: DbSnapshot): CheckResult {
  const title = 'Mốc bắt đầu đối soát hàng "Tubu giao hộ"';
  const key = 'merchant.consignment_settle_from';
  const hint = 'Đặt mốc ISO 8601 (ví dụ 2026-10-20T00:00:00Z) ở Quản trị, Cấu hình; thiếu mốc thì đơn đặt trước go-live cũng tự vào bảng kê dù đã thanh toán theo thoả thuận cũ.';
  if (!(key in s.configs)) return warn(G_DB, 'db.consignment_from', title, 'chưa có mốc: mọi đơn giao hộ (kể cả cũ) vào bảng kê', hint);
  const at = parseConsignmentSettleFrom(s.configs[key]);
  if (!at) return warn(G_DB, 'db.consignment_from', title, 'giá trị không phải thời điểm ISO 8601 có thật: bị bỏ qua, không giới hạn theo mốc', hint);
  return pass(G_DB, 'db.consignment_from', title, `từ ${at.toISOString()}`);
}

function bankCheck(s: DbSnapshot): CheckResult {
  const title = 'Tài khoản nhận chuyển khoản (VietQR)';
  const bin = s.configs['payment.bank_bin'];
  const no = s.configs['payment.bank_account_no'];
  const name = s.configs['payment.bank_account_name'];
  const binOk = typeof bin === 'string' && /^\d{6}$/.test(bin.trim());
  const noOk = typeof no === 'string' && /^\d{6,20}$/.test(no.trim());
  const nameOk = typeof name === 'string' && name.trim().length > 0;
  if (!binOk || !noOk || !nameOk) {
    const lack = [!binOk && 'payment.bank_bin (6 chữ số)', !noOk && 'payment.bank_account_no (số)', !nameOk && 'payment.bank_account_name'].filter(Boolean);
    return fail(G_DB, 'db.bank_account', title, `thiếu hoặc sai: ${lack.join(', ')}`, 'Điền ở Quản trị, Cấu hình, nhóm payment; thiếu thì trang chuyển khoản báo lỗi và khách không trả được.');
  }
  const last4 = (no as string).trim().slice(-4);
  if ((no as string).trim() === PLACEHOLDER_BANK_ACCOUNT) {
    return warn(G_DB, 'db.bank_account', title, `số tài khoản (đuôi ${last4}) vẫn là số mẫu cũ`, 'Đổi sang tài khoản thật của Tubu Tree ở Quản trị, Cấu hình, nhóm payment, và liên kết tài khoản đó với Pancake POS để tự đối soát.');
  }
  return pass(G_DB, 'db.bank_account', title, `BIN ${(bin as string).trim()}, số tài khoản đuôi ${last4}`);
}

export const LEGAL_DOCS = { 'legal.dieu-khoan': 'điều khoản', 'legal.bao-mat': 'bảo mật', 'legal.doi-tra': 'đổi trả', 'legal.van-chuyen': 'vận chuyển', 'legal.thanh-toan': 'thanh toán', 'legal.gia': 'giá', 'legal.khieu-nai': 'khiếu nại', 'legal.dieu-kien-cung-cap': 'điều kiện cung cấp' } as const;

function legalPoliciesCheck(s: DbSnapshot, phase: GoLivePhase): CheckResult {
  const title = 'Chính sách hiển thị cho khách';
  const draft = (Object.keys(LEGAL_DOCS) as (keyof typeof LEGAL_DOCS)[]).filter((k) => typeof s.configs[k] !== 'string' || trimInvisible(s.configs[k] as string) === '');
  if (draft.length > 0) {
    // Bản nháp mặc định của web hiện banner "chờ Tubu Tree duyệt"; trước deploy chưa có dòng nào là bình thường.
    const red = phase === 'pre-deploy' ? warn : fail;
    return red(G_DB, 'db.legal_policies', title, `còn bản nháp: ${draft.map((k) => LEGAL_DOCS[k]).join(', ')}`, 'Duyệt và lưu nội dung từng chính sách ở Quản trị, Cấu hình, nhóm legal; chưa lưu thì khách thấy dòng "BẢN NHÁP — chờ Tubu Tree duyệt".');
  }
  return pass(G_DB, 'db.legal_policies', title, 'cả 5 chính sách đã được lưu');
}

function companyIdentityCheck(s: DbSnapshot, phase: GoLivePhase): CheckResult {
  const title = 'Đơn vị vận hành hiển thị cho khách';
  const labels = { 'company.legal_name': 'tên công ty', 'company.tax_code': 'mã số thuế', 'company.address': 'địa chỉ trụ sở' } as const;
  const lack = (Object.keys(labels) as (keyof typeof labels)[]).filter((k) => typeof s.configs[k] !== 'string' || trimInvisible(s.configs[k] as string) === '');
  if (lack.length > 0) {
    // Trước deploy, dòng company.* chưa có là bình thường: seed-reference chạy ở bước 7b.
    const red = phase === 'pre-deploy' ? warn : fail;
    return red(G_DB, 'db.company_identity', title, `chưa điền: ${lack.join(', ')}`, 'Điền ở Quản trị, Cấu hình, nhóm company; thiếu thì chân trang và trang chính sách không nói ai bán hàng (luật thương mại điện tử yêu cầu).');
  }
  return pass(G_DB, 'db.company_identity', title, `đã có ${Object.values(labels).join(', ')}`);
}

/** Host phải là zalo.me và đoạn ngay sau `/s/` phải đúng bằng ID (so chuỗi, không dựng regex từ env). */
function urlPointsToMiniApp(url: string, miniAppId: string): boolean {
  try {
    const u = new URL(url);
    if (u.hostname !== 'zalo.me') return false;
    const segs = u.pathname.split('/');
    const i = segs.indexOf('s');
    return i >= 0 && segs[i + 1] === miniAppId;
  } catch {
    return false;
  }
}

function miniappBaseUrlCheck(s: DbSnapshot, env: Env): CheckResult {
  const title = 'Link Mini App trong cấu hình khớp ZALO_MINIAPP_ID';
  const url = typeof s.configs['app.miniapp_base_url'] === 'string' ? (s.configs['app.miniapp_base_url'] as string).trim() : '';
  const miniAppId = envValue(env, 'ZALO_MINIAPP_ID');
  if (!url || !miniAppId) return pass(G_DB, 'db.miniapp_base_url', title, 'chưa có link hoặc chưa có ZALO_MINIAPP_ID nên không so');
  if (!/^[0-9]+$/.test(miniAppId)) {
    return pass(G_DB, 'db.miniapp_base_url', title, 'không so được: ZALO_MINIAPP_ID sai dạng, xem env.zalo.ids');
  }
  if (!urlPointsToMiniApp(url, miniAppId)) {
    return warn(
      G_DB,
      'db.miniapp_base_url',
      title,
      `app.miniapp_base_url (${url}) không chứa /s/${miniAppId} của ZALO_MINIAPP_ID`,
      'QR thẻ hộp hàng và link chia sẻ của CTV dựng từ app.miniapp_base_url; sai ID thì mở ra Mini App khác hoặc trang lỗi. Sửa ở Quản trị, Cấu hình, nhóm app (hoặc đổi ZALO_MINIAPP_ID nếu cấu hình mới đúng).',
    );
  }
  return pass(G_DB, 'db.miniapp_base_url', title, `link chứa /s/${miniAppId}`);
}

/** Khách phải vào được bằng một trong hai đường: đăng nhập chạy được, hoặc mua không đăng nhập. Cả hai cùng mất thì không ai đặt được đơn. */
function loginPathCheck(s: DbSnapshot, env: Env): CheckResult {
  const title = 'Khách có đường vào (đăng nhập hoặc mua không đăng nhập)';
  const methods = webLoginMethods(env);
  const guest = s.configs['web.guest_checkout_enabled'] === true;
  if (methods.length === 0 && !guest) {
    return fail(
      'Đăng nhập web',
      'login.entry_path',
      title,
      'không có cách đăng nhập web nào chạy được (email, SĐT, Google) và mua không đăng nhập đang tắt',
      'Sửa khoá gửi mã email (SMTP_* hoặc RESEND_API_KEY + EMAIL_OTP_FROM) hoặc bật web.guest_checkout_enabled ở admin. Thiếu cả hai thì khách không đặt được đơn.',
    );
  }
  const parts = [...(methods.length > 0 ? [`đăng nhập: ${methods.join(', ')}`] : []), ...(guest ? ['mua không đăng nhập: bật'] : [])];
  return pass('Đăng nhập web', 'login.entry_path', title, parts.join('; '));
}

function codCapCheck(s: DbSnapshot): CheckResult {
  const title = 'Trần COD mỗi đơn con';
  if (s.codMaxPerOrder !== COD_CAP_VND) {
    return fail(G_DB, 'db.cod_cap', title, `mã đang là ${vnd(s.codMaxPerOrder)}, quyết định là ${vnd(COD_CAP_VND)}`, 'Sửa COD_MAX_PER_ORDER trong checkout-split.ts rồi build lại; không chỉnh được qua cấu hình.');
  }
  return pass(G_DB, 'db.cod_cap', title, `cố định ${vnd(COD_CAP_VND)} mỗi đơn con (hằng số trong mã, không chỉnh qua cấu hình)`);
}

function sessionTimeoutsCheck(s: DbSnapshot, env: Env): CheckResult {
  const title = 'Hạn chờ Postgres của API';
  const raw = envValue(env, 'DB_SESSION_OPTIONS');
  if (!raw) {
    return warn(G_DB, 'db.session_timeouts', title, 'chưa đặt hạn chờ Postgres (runbook 1.19)', 'Thêm DB_SESSION_OPTIONS vào /opt/tubutree/.env rồi tạo lại api (runbook mục 1.19); thiếu thì một câu lệnh hay khoá treo giữ kết nối tới khi cạn pool.');
  }
  const parsed = parseDbSessionOptions(raw);
  if (!parsed.ok) {
    return fail(G_DB, 'db.session_timeouts', title, `DB_SESSION_OPTIONS sai định dạng: ${parsed.errors.join(' ')}`, 'Sửa theo mẫu trong .env.production.example (runbook 1.19); API không khởi động với giá trị này.');
  }
  const mismatched = (Object.entries(parsed.settings) as [DbSessionOptionName, string][])
    .filter(([name, want]) => pgDurationToMs(s.sessionTimeouts[name]) !== pgDurationToMs(want))
    .map(([name, want]) => `${name}: khai báo ${want}, kết nối đọc ra ${s.sessionTimeouts[name]}`);
  if (mismatched.length > 0) {
    return fail(G_DB, 'db.session_timeouts', title, mismatched.join('; '), 'Tạo lại api sau khi sửa .env (docker compose up -d --no-deps api) rồi chạy lại; nếu vẫn lệch, kiểm DATABASE_URL không tự mang options= (runbook 1.19).');
  }
  return pass(G_DB, 'db.session_timeouts', title, Object.entries(parsed.settings).map(([name, v]) => `${name}=${v}`).join(', '));
}

function gomdonToggleChecks(s: DbSnapshot, env: Env): CheckResult[] {
  const out: CheckResult[] = [];
  const toggle = s.configs['shipping.gomdon.recycling_enabled'];
  const hasCreds = Boolean(envValue(env, 'GOMDON_PHONE') && envValue(env, 'GOMDON_PASSWORD'));
  const title = 'Công tắc Gomdon (Thu kèm đơn)';
  const on = toggle === true;
  if (typeof toggle === 'string' || typeof toggle === 'number') {
    out.push(warn(G_DB, 'db.gomdon_toggle', title, 'giá trị không phải true/false thật, nên tính năng đang TẮT', 'Đặt lại đúng kiểu boolean (true) ở Quản trị, Cấu hình, shipping.gomdon.recycling_enabled.'));
  } else if (on && hasCreds) {
    out.push(pass(G_DB, 'db.gomdon_toggle', title, 'bật, đã có tài khoản Gomdon'));
  } else if (on && !hasCreds) {
    out.push(warn(G_DB, 'db.gomdon_toggle', title, 'công tắc bật nhưng chưa có tài khoản Gomdon, nên checkout vẫn ẩn lựa chọn thu gom', 'Đặt GOMDON_PHONE, GOMDON_PASSWORD, GOMDON_WEBHOOK_SECRET trong .env rồi khởi động lại api.'));
  } else if (!on && hasCreds) {
    out.push(warn(G_DB, 'db.gomdon_toggle', title, 'đã có tài khoản Gomdon nhưng công tắc đang tắt: khách không thấy lựa chọn thu gom', 'Bật shipping.gomdon.recycling_enabled ở Quản trị, Cấu hình khi sẵn sàng chạy đơn thu gom thử.'));
  } else {
    out.push(pass(G_DB, 'db.gomdon_toggle', title, 'tắt và chưa có tài khoản: nhất quán khi chưa mở thu gom'));
  }

  if (on || hasCreds) {
    const cfg = s.configs['shipping.gomdon.config'];
    const wh = (cfg && typeof cfg === 'object' ? (cfg as { defaultWarehouse?: Record<string, unknown> }).defaultWarehouse : undefined) ?? {};
    const lack = ['name', 'phone', 'address', 'ward', 'province'].filter((k) => !(typeof wh[k] === 'string' && (wh[k] as string).trim()));
    const whTitle = 'Kho lấy hàng gửi Gomdon';
    if (cfg === undefined) {
      out.push(warn(G_DB, 'db.gomdon_warehouse', whTitle, 'chưa có shipping.gomdon.config, mã dùng kho mặc định "Fuwa3e Tubu HCM"', 'Xác nhận đúng kho thật và ghi rõ ở Quản trị, Cấu hình, shipping.gomdon.config.'));
    } else if (lack.length > 0) {
      out.push(fail(G_DB, 'db.gomdon_warehouse', whTitle, `thiếu ${lack.join(', ')} trong defaultWarehouse`, 'Điền đủ tên, SĐT, địa chỉ, phường, tỉnh/thành (địa chỉ 2 cấp, không cần quận); thiếu là Gomdon từ chối tạo vận đơn.'));
    } else if (wh.ward === 'Phường Long Bình' && wh.district === 'Thành phố Thủ Đức') {
      out.push(warn(G_DB, 'db.gomdon_warehouse', whTitle, 'kho vẫn là giá trị mặc định trong seed, địa giới phường/quận theo cách gọi cũ (UAT GOMDON-7)', 'Hỏi Gomdon xem địa chỉ này có được nhận không; sửa ở Quản trị, Cấu hình, shipping.gomdon.config nếu cần.'));
    } else {
      out.push(pass(G_DB, 'db.gomdon_warehouse', whTitle, 'defaultWarehouse đủ tên, SĐT, địa chỉ, phường, tỉnh/thành'));
    }
  }
  return out;
}

function adminCheck(s: DbSnapshot): CheckResult {
  const title = 'Có tài khoản quản trị';
  if (s.adminCount > 0) return pass(G_DB, 'db.admin_user', title, `${s.adminCount} tài khoản ADMIN`);
  if (s.pendingAdminGrants > 0) {
    return warn(G_DB, 'db.admin_user', title, `chưa có ADMIN nào, nhưng có ${s.pendingAdminGrants} quyền cấp theo SĐT chờ người đó đăng nhập`, 'Người được cấp phải đăng nhập một lần để quyền có hiệu lực; kiểm lại ngay sau đó.');
  }
  return fail(G_DB, 'db.admin_user', title, 'không có tài khoản ADMIN nào', 'Cấp admin đầu tiên: `docker compose -f docker-compose.vietnix.yml run --rm --no-deps -e ADMIN_PHONE=<SĐT> api node scripts/grant-admin.js` (SĐT 10 số dạng 0912345678 hoặc +84912345678, script tự chuẩn hoá; hoặc ops.yml, hành động grant-admin).');
}

/** Hệ số điểm đã chốt cho Mầm Xanh, Lộc Biếc, Đại Thụ, Cổ Thụ (A8). */
const REQUIRED_TIER_MULTIPLIERS = [1, 1.2, 1.5, 2] as const;
const viNum = (n: number) => String(n).replace('.', ',');

const SEED_FLAG_HINT = 'Chạy `pnpm run prisma:seed:reference --with-business-defaults` trong container api (chỉ tạo dòng thiếu, chạy lại an toàn; runbook bước 7b).';

function membershipTierCheck(s: DbSnapshot, phase: GoLivePhase): CheckResult {
  const title = 'Hạng thành viên và hệ số điểm';
  const have = new Set(s.membershipTiers.map((m) => Math.round(m * 100) / 100));
  const missing = REQUIRED_TIER_MULTIPLIERS.filter((m) => !have.has(m));
  if (s.membershipTiers.length === 0) {
    // Trước deploy, DB mới chưa có hạng là bình thường: seed-reference chạy ở bước deploy.
    const red = phase === 'pre-deploy' ? warn : fail;
    const detail = phase === 'pre-deploy' ? 'chưa có hạng nào (sẽ nạp ở bước 7b khi deploy)' : 'chưa có hạng nào: mọi khách hệ số x1, không có freeship theo hạng';
    return red(G_DB, 'db.membership_tiers', title, detail, SEED_FLAG_HINT);
  }
  if (missing.length > 0) {
    return fail(G_DB, 'db.membership_tiers', title, `thiếu hạng có hệ số ${missing.map(viNum).join(', ')} (đã chốt x1, x1,2, x1,5, x2); đang có ${s.membershipTiers.map(viNum).join(', ')}`, `Sửa ở Quản trị, Hạng thành viên, hoặc ${SEED_FLAG_HINT}`);
  }
  return pass(G_DB, 'db.membership_tiers', title, `${s.membershipTiers.length} hạng, hệ số ${[...s.membershipTiers].sort((a, b) => a - b).map(viNum).join(', ')}`);
}

function dealerTierCheck(s: DbSnapshot): CheckResult {
  const title = 'Bậc đại lý';
  if (s.dealerTierCount === 0) {
    return warn(G_DB, 'db.dealer_tiers', title, 'chưa có bậc đại lý nào: admin không duyệt được hồ sơ đại lý hay cấp vai trò DEALER', SEED_FLAG_HINT);
  }
  return pass(G_DB, 'db.dealer_tiers', title, `${s.dealerTierCount} bậc`);
}

function znsCheck(s: DbSnapshot): CheckResult {
  const title = 'Mẫu ZNS đã có mã Zalo duyệt';
  const zns = s.znsTemplates.filter((t) => t.channel === 'ZNS');
  if (zns.length === 0) return warn(G_DB, 'db.zns_templates', title, 'không có mẫu thông báo nào ở kênh ZNS', 'Mẫu thông báo do seed tạo; kiểm Quản trị, Mẫu thông báo có dữ liệu chưa.');
  const missing = zns.filter((t) => !t.zaloTemplateId || !t.zaloTemplateId.trim()).map((t) => t.code);
  const invalid = zns.filter((t) => t.zaloTemplateId && t.zaloTemplateId.trim() && !/^\d{1,20}$/.test(t.zaloTemplateId.trim())).map((t) => t.code);
  if (invalid.length > 0) {
    return fail(G_DB, 'db.zns_templates', title, `mã mẫu sai dạng (phải là số): ${listNames(invalid)}`, 'Nhập lại mã số Zalo cấp ở Quản trị, Mẫu thông báo.');
  }
  if (missing.length > 0) {
    return warn(
      G_DB,
      'db.zns_templates',
      title,
      `${missing.length}/${zns.length} mẫu chưa có mã Zalo, nên chỉ gửi trong app: ${listNames(missing)}`,
      'Đăng ký mẫu trong Zalo OA (ZNS, Tạo mẫu thông báo), chờ Zalo duyệt, rồi nhập mã số vào Quản trị, Mẫu thông báo. Chưa được duyệt thì khách không nhận tin Zalo.',
    );
  }
  return pass(G_DB, 'db.zns_templates', title, `${zns.length} mẫu ZNS đều có mã số`);
}

function znsReviewCheck(s: DbSnapshot): CheckResult {
  const title = 'Log ZNS chờ đối soát tay';
  const n = s.znsReviewPending ?? 0;
  if (n === 0) return pass(G_DB, 'db.zns_review_pending', title, 'không có log nào');
  return warn(
    G_DB,
    'db.zns_review_pending',
    title,
    `${n} log ZNS còn PENDING/RETRYING mà tác vụ gửi đã hoàn tất hoặc đã mất khỏi hàng đợi, chưa rõ Zalo đã nhận tin chưa; tin cùng sự kiện bị chặn gửi lại cho tới khi đối soát`,
    'Lọc cột error bắt đầu bằng "Chờ đối soát tay". Đối soát từng log với Zalo OA (tracking_id = id log): Zalo đã nhận thì ghi SENT, chưa nhận thì đóng FAILED. Cách làm ở runbook 1.20.',
  );
}

/**
 * Dòng của phần DB không đọc được vì schema cũ: trước deploy VÀ còn migration chờ áp thì chỉ WARN (sẽ kiểm lại ở bước 10 sau migrate).
 * Sau deploy, hoặc hết migration chờ mà vẫn thiếu cột/bảng, là FAIL: schema phải đã khớp mã, nên đó là lệch schema hay lỗi mã.
 */
function degradeResults(results: CheckResult[], code: string, phase: GoLivePhase, pendingCount: number): CheckResult[] {
  if (phase === 'pre-deploy' && pendingCount > 0) {
    return results.map((r) =>
      warn(G_DB, r.id, r.title, `chưa kiểm được trước khi migrate (schema cũ: ${code}), sẽ kiểm lại ở bước 10 sau migrate`, 'Bình thường khi DB còn ở bản cũ; chạy lại với giai đoạn post-deploy sau khi migrate.'),
    );
  }
  return results.map((r) => fail(G_DB, r.id, r.title, `không đọc được (${code}): schema DB chưa khớp mã`, 'Áp migration theo runbook (prisma migrate deploy bằng image mới) rồi chạy lại kiểm tra.'));
}

function pendingMigrationCount(s: DbSnapshot): number {
  const applied = new Set(s.appliedMigrations);
  return s.expectedMigrations.filter((m) => !applied.has(m)).length;
}

/** Phân tích ảnh chụp DB thành các dòng kiểm tra. Hàm thuần: không chạm DB. */
export function evaluateDb(s: DbSnapshot, ctx: DbContext): CheckResult[] {
  const d = s.degraded ?? {};
  const pendingCount = pendingMigrationCount(s);
  const part = (key: keyof NonNullable<DbSnapshot['degraded']>, results: CheckResult[], extraKey?: keyof NonNullable<DbSnapshot['degraded']>): CheckResult[] => {
    const code = d[key] ?? (extraKey ? d[extraKey] : undefined);
    return code ? degradeResults(results, code, ctx.phase, pendingCount) : results;
  };
  const configPart = (results: CheckResult[]) => part('configs', results);
  const demo = evaluateDemoData(d.demoData ? EMPTY_DEMO : s.demoData, ctx.env, ctx.phase);

  return [
    ...migrationChecks(s, ctx.phase),
    ordersLockCheck(s),
    ...part('waste', [wastePointCheck(s, ctx.env)], 'configs'),
    ...configPart([
      opsThresholdCheck(s),
      shippingRateCheck(s),
      shippingEtaCheck(s),
      commissionCheck(s),
      holdCheck(s),
      consignmentFromCheck(s),
      bankCheck(s),
      companyIdentityCheck(s, ctx.phase),
      legalPoliciesCheck(s, ctx.phase),
      miniappBaseUrlCheck(s, ctx.env),
      loginPathCheck(s, ctx.env),
    ]),
    codCapCheck(s),
    sessionTimeoutsCheck(s, ctx.env),
    ...configPart(gomdonToggleChecks(s, ctx.env)),
    ...part('membershipTiers', [membershipTierCheck(s, ctx.phase)]),
    ...part('dealerTiers', [dealerTierCheck(s)]),
    ...part('admin', [adminCheck(s)]),
    ...part('zns', [znsCheck(s)]),
    ...part('znsReview', [znsReviewCheck(s)]),
    ...(d.demoData ? degradeResults(demo, d.demoData, ctx.phase, pendingCount) : demo),
  ];
}

const EMPTY_DEMO: DemoDataSnapshot = { products: { found: 0, active: 0 }, activeVariations: 0, liveCoupons: [] };
