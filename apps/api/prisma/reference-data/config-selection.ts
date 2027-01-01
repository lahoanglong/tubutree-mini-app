import type { ConfigSeed } from '../../src/modules/system-config/config-seed';

/**
 * Chọn khoá SystemConfig nào trong `seed.ts` được nạp lên DB thật (`seed-reference.ts`).
 *
 * Mọi khoá đều có mặc định trong mã nên không khoá nào "thiếu thì hỏng"; nạp để admin THẤY và sửa được ở tab Cấu hình
 * (tab chỉ liệt kê dòng đã có trong DB). Dòng có giá trị BẰNG mặc định trong mã thì nạp không đổi hành vi. Dòng có giá
 * trị KHÁC mặc định trong mã (BUSINESS_CONFIG_KEYS) thì nạp là đổi hành vi, nên chỉ nạp khi chủ dự án đã duyệt từng giá trị.
 * Danh sách theo tiền tố là danh sách cho phép: tiền tố mới chưa ai duyệt thì KHÔNG được nạp, và
 * reference-config-selection.spec.ts đỏ để buộc người thêm khoá quyết định nạp hay loại.
 */
export const REFERENCE_CONFIG_PREFIXES: readonly string[] = [
  'admin',
  'articles',
  'campaign',
  'me',
  'loyalty',
  'voucher',
  'coupon',
  'affiliate',
  'cashback',
  'wallet',
  'referral',
  'support',
  'company',
  'community',
  'game',
  'subscribe',
  'wishlist',
  'flashsale',
  'orders',
  'merchant',
  'ops',
  'storefront',
  'dealer',
  'seasonpass',
  'groupbuy',
  'notifications',
  'legal',
  'shipping',
  'returns',
  'remarketing',
  'reorder',
  'attendance',
  'retention',
  'pancake',
  'home',
  'catalog',
  'chat',
  'staff',
  'packing',
  'pricing',
  'articles',
];

/**
 * Tiền tố cố ý không nạp, kèm lý do. Khớp theo `<tiền tố>.` nên một tiền tố hẹp (shipping.gomdon) loại cả họ khoá, kể cả
 * khoá Gomdon mới thêm sau, mà không kéo theo phần còn lại của `shipping`.
 */
export const EXCLUDED_CONFIG_PREFIXES: Readonly<Record<string, string>> = {
  payment: 'tài khoản nhận tiền: seed chứa số tài khoản mẫu; migration 20260625070000 đã tạo dòng, chủ shop nhập số thật ở admin',
  'shipping.gomdon': 'thuộc gói đổi rác/Gomdon (phiên khác); migration 20260926100000 đã tạo dòng',
  web: 'cờ tính năng của website (web.guest_cart_enabled, web.guest_checkout_enabled): migration 20261117030000_web_guest_cart_flag và 20261118205436_web_guest_checkout đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), bật tắt ở thẻ Bật/tắt tính năng',
  engagement: 'nhiệm vụ hằng ngày và huy hiệu (engagement.daily_missions_enabled, engagement.badges_enabled): migration 20261117120000_engagement_daily_badges đã tạo 2 dòng bằng mặc định trong mã (cờ TẮT, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  waste: 'thuộc gói Đổi rác lấy quà; migration 20261020000000_waste_exchange đã tạo 21 dòng và migration 20261030100001_waste_rules_version tạo thêm waste.rules_version, đều bằng giá trị mặc định (ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa',
  notify: 'trần tin chủ động ngoài app (notify.proactive_cap_enabled, notify.proactive_per_day, notify.proactive_per_week): migration 20261117090000_notify_cap_restock đã tạo 3 dòng bằng mặc định trong mã (cờ TẮT, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; email xác nhận đơn khi Zalo không tới (notify.order_email_fallback_enabled): không có migration, dòng được tạo tay lúc release w38-02 (step4-flag.sql), seed giữ createOnly; bật tắt ở thẻ Bật/tắt tính năng',
  eco: 'nhãn xanh và Hộ chiếu Xanh (eco.product_badges_enabled, eco.passport_enabled): migration 20261118010454_eco_facts đã tạo 2 dòng bằng mặc định trong mã (cờ TẮT, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa',
  checkout: 'thẻ xem trước chuyển khoản (checkout.transfer_preview_enabled): migration 20261118060137_checkout_transfer_preview_flag đã tạo dòng; trần đơn khách vãng lai (checkout.guest_cod_max 500000, checkout.guest_daily_ip_cap 20, checkout.guest_blocked_phones []): migration 20261118205436_web_guest_checkout đã tạo dòng và migration 20261225090000_guest_network_cap_20 nâng trần theo mạng 5 → 20 (chỉ khi còn 5); gợi ý gửi lại bao bì (checkout.return_packaging_nudge_enabled): migration 20261118170000_return_packaging_nudge_flag đã tạo dòng; chuyển khoản trước cho đơn một đối tác (checkout.partner_transfer_enabled, checkout.partner_transfer_slugs): không có migration, mặc định trong mã là tắt và ["la-vie-est-belle"], công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu. Đều bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở tab Cấu hình, nhóm checkout',
  commerce: 'Hộp Xanh (commerce.green_box_enabled, commerce.green_box_tiers): migration 20261118100038_green_box_smart_interval_flags đã tạo 2 dòng; dải bù đơn ở giỏ (commerce.freeship_booster_enabled): migration 20261118150000_freeship_booster_flag đã tạo dòng; quà tặng dùng thử 0đ (commerce.gift_trial_enabled, commerce.gift_trial_min_order, commerce.gift_trial_options): migration 20261118155435_gift_trial đã tạo 3 dòng. Đều bằng mặc định trong mã (cờ TẮT, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa',
  subscriptions: 'gợi ý giao định kỳ theo nhịp mua (subscriptions.smart_interval_enabled): migration 20261118100038_green_box_smart_interval_flags đã tạo dòng bằng mặc định trong mã (cờ TẮT, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa',
  reviews: 'Góc Sống Xanh (reviews.green_corner_enabled, reviews.photo_reward_points, reviews.photo_reward_daily_cap): migration 20261118142510_review_green_corner đã tạo 3 dòng (cờ TẮT, ON CONFLICT DO NOTHING) và migration 20261220100000_photo_reward_points_50 hạ thưởng ảnh 100 → 50 theo mặc định mới trong mã (chủ chốt C5 20/12, chỉ khi còn 100); đánh giá đơn khách không đăng nhập (reviews.guest_order_enabled): migration 20261223190000_guest_order_reviews đã tạo dòng (cờ TẮT), nên nạp lại ở seed-reference là thừa',
  merch: 'Xếp kệ (merch.shelves_enabled, merch.best_seller_min_products, merch.best_seller_min_sold): migration 20261118211128_merch_shelf_pins đã tạo 3 dòng bằng mặc định trong mã (cờ TẮT, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa',
  theme: 'giao diện theo mùa của Trang chủ (theme.seasonal): migration 20261128190000_w57_01_theme_seasonal đã tạo dòng "christmas" (ON CONFLICT DO NOTHING) theo yêu cầu gói w57-01, mã mặc định là "none"; đổi ở Trung tâm tăng trưởng → Giao diện theo mùa',
  perf: 'đo tốc độ trên máy khách (perf.rum_enabled, perf.rum_sample_pct): migration 20261118211205_perf_rum_flags đã tạo 2 dòng bằng mặc định trong mã (cờ TẮT, lấy mẫu 100, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  b2b: 'Quà tặng doanh nghiệp (b2b.gifting_enabled, b2b.gifting_tiers): migration 20261223090000_b2b_gifting_inquiries đã tạo 2 dòng bằng mặc định trong mã (cờ TẮT, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa',
  mss: 'cờ kết nối MSS; migration 20261117040000_mss_foundation đã tạo 10 dòng, đều TẮT và bằng giá trị mặc định trong mã (ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa',
};

/** Khoá cố ý không nạp (nằm trong tiền tố được nạp), kèm lý do. */
export const EXCLUDED_CONFIG_KEYS: Readonly<Record<string, string>> = {
  'config.cross_process_invalidate_enabled': 'cờ tắt mặc định trong mã (CONFIG_CROSS_INVALIDATE_KEY ở config-invalidation-bus.ts, W285): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'catalog.qa_customer_answers_enabled': 'cờ tắt mặc định trong mã (câu "hay nhất" của khách ở Hỏi đáp, W230): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (W279), nên nạp ở seed-reference là thừa',
  'ops.server_error_store': 'nơi đếm lỗi 5xx cho trang Theo dõi 12.12 (tubu-w286): "memory" (mặc định trong mã, từng instance đếm riêng) hoặc "redis" (cộng mọi instance). Chỉ cần đặt "redis" khi chạy nhiều hơn một instance API; mặc định trong mã nên không nạp dòng nào, không cần migration',
  'ops.page_freeze_alert_enabled': 'cờ tắt mặc định trong mã (cảnh báo nhóm nội bộ khi một trang web đứng từ 3 lượt trong 24 giờ, PAGE_FREEZE_ALERT_ENABLED_KEY ở page-freeze.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'catalog.qa_expert_groups': 'mặc định nằm trong mã (CSKH + MARKETING, W230): chưa có dòng seed, chỉ tạo khi admin chỉnh nhóm',
  'loyalty.scan_funnel_events_enabled': 'cờ tắt mặc định trong mã (web đếm các bước phần trên của phễu /quet-ma, ẩn danh): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như web.client_error_report_enabled)',
  'loyalty.scan_shop_shelf_enabled': 'cờ tắt mặc định trong mã (kệ món Tubu bán chạy dưới kết quả quét ở /quet-ma cho khách chưa đăng nhập): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như loyalty.scan_funnel_events_enabled)',
  'checkout.bank_transfer_paused': 'cờ tắt mặc định trong mã (BANK_TRANSFER_PAUSED_KEY ở checkout/bank-transfer-pause.ts, tạm dừng nhận chuyển khoản): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'web.guest_cart_reminder_enabled': 'cờ tắt mặc định trong mã (Trang chủ web nhắc khách chưa đăng nhập về giỏ còn bỏ dở): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (luật ghi cho phép ghi khi chưa có dòng)',
  'web.guest_reorder_enabled': 'cờ tắt mặc định trong mã (đặt lại đơn cũ ở /don kèm giá lần trước và địa chỉ trên máy đã đặt): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như web.guest_cart_reminder_enabled)',
  'web.guest_order_cancel_enabled': 'cờ tắt mặc định trong mã (khách chưa đăng nhập tự huỷ đơn chưa đóng gói ở /don bằng mã đơn và SĐT): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như web.guest_reorder_enabled)',
  'web.client_error_report_enabled': 'cờ tắt mặc định trong mã (web báo lỗi màn lỗi về analytics, W346): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như catalog.qa_enabled)',
  'admin.orders_moved_banner_enabled': 'cờ tắt mặc định trong mã (biển báo "Đơn hàng chuyển dần sang MSS" ở tab Đơn admin, W323): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như catalog.qa_enabled)',
  'web.nav_labels_v2_enabled': 'cờ tắt mặc định trong mã (bộ nhãn đơn ở thanh đầu máy tính web, W327): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như catalog.qa_enabled)',
  'product_story.v2_enabled': 'cờ tắt mặc định trong mã (STORY_V2_FLAG ở shared-types, TB-72): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'catalog.refill_variant_ui_enabled': 'cờ tắt mặc định trong mã (chip "Túi/Can Refill" chung hàng chọn Loại ở trang sản phẩm, W301): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu (như catalog.qa_enabled); cần cả catalog.refill_first_enabled làm nguồn cặp',
  'zones.enabled': 'cờ khu hàng riêng (TB-82) tắt mặc định trong mã (ZONES_ENABLED_KEY ở catalog/zone-storefronts.ts), không có migration: công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'zones.food_enabled': 'cờ giao diện khu thực phẩm B2C (Giao bởi Chợ Deli) tắt mặc định trong mã (ZONE_FOOD_ENABLED_KEY ở catalog/zone-storefronts.ts), không có migration: công tắc ở trang cờ tính năng, nên nạp ở seed-reference là thừa',
  'zones.flower_enabled': 'cờ khu Hoa & Quà tặng (La Vie Est Belle) tắt mặc định trong mã (ZONE_FLOWER_ENABLED_KEY ở catalog/zone-storefronts.ts), không có migration: công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'zones.ai_concierge_enabled': 'cờ trợ lý chọn hoa, viết thiệp và giỏ bữa cơm tắt mặc định trong mã (AI_CONCIERGE_ENABLED_KEY ở ai-advisor/concierge-picker.ts), không có migration: công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'zones.hcm_only_enabled': 'luật giao hàng do chủ chốt (09/12); seed createOnly, không có migration nên không nạp giá trị',
  'zones.hcm_excluded_wards': 'ranh giới TP.HCM cũ do chủ/vận hành cung cấp danh sách phường; seed createOnly, không nạp giá trị',
  'zones.internal_preview_enabled': 'cờ thử nghiệm nội bộ khu Thực phẩm/Hoa tắt mặc định trong mã (ZONE_INTERNAL_PREVIEW_KEY ở catalog/zone-internal-preview.ts), chỉ chủ bật tay khi cần thử; không nạp giá trị',
  'zones.internal_preview_user_ids': 'danh sách mã tài khoản test do chủ điền tay, mặc định rỗng trong mã (ZONE_INTERNAL_PREVIEW_USERS_KEY); không nạp giá trị',
  'zones.cutoff_time': 'giờ chốt hiển thị của khu (TB-84) là quyết định của chủ, mặc định rỗng thì không có dải giờ chốt; seed createOnly, không có migration nên không nạp giá trị',
  'catalog.zone_storefronts': 'mã gian hàng của từng khu là quyết định của chủ (gian hàng thật chưa tạo): mặc định rỗng thì không ẩn gì, nên không nạp giá trị',
  'food.muaho.enabled': 'cờ đồng bộ hàng Mua hộ từ ERP Chợ Deli, tắt mặc định trong mã (FOOD_MUAHO_ENABLED_KEY ở chodeli-flags.ts), không có migration: công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'food.sync.schedule_enabled': 'cờ lịch 19:40 của đồng bộ thực đơn Chodeli, tắt mặc định trong mã (chodeli-flags.ts), không có migration: công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'food.sync.enabled': 'cờ đồng bộ thực đơn Chodeli (TB-81) tắt mặc định trong mã (CHODELI flags ở integrations/chodeli/chodeli-flags.ts), không có migration: công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'food.chodeli_storefront_id': 'mã gian hàng nhận sản phẩm Chodeli là quyết định của chủ (gian hàng thật chưa tạo): mặc định rỗng thì lệnh đồng bộ dừng với lỗi rõ, nên không nạp giá trị',
  'food.chodeli.default_stock': 'tồn ban đầu của sản phẩm Chodeli mới là quyết định của chủ: mặc định 0 trong mã (chưa bán được) tới khi chủ đặt mức trần, nên không nạp giá trị',
  'catalog.qa_enabled': 'cờ tắt mặc định trong mã (khối Hỏi đáp trang món, W161): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'wishlist.saved_price_enabled': 'cờ tắt mặc định trong mã (WISHLIST_SAVED_PRICE_ENABLED_KEY ở shared-types, W166): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu.',
  'cart.waiting_card_enabled': 'cờ tắt mặc định trong mã (CART_WAITING_ENABLED_KEY ở shared-types): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'coupons.claim_expiry_notice_enabled': 'cờ tắt mặc định trong mã (COUPON_CLAIM_EXPIRY_ENABLED_KEY ở coupon-claim-expiry.service.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'brands.follow_digest_enabled': 'cờ tắt mặc định trong mã (BRAND_FOLLOW_DIGEST_ENABLED_KEY ở brand-follow-digest.service.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'brands.follow_voucher_codes': 'mặc định {} (không mã nào) trong mã (BRAND_FOLLOW_VOUCHER_CODES_KEY ở brand-follow-digest.service.ts): chưa có dòng seed, admin đặt khi muốn tặng mã cho người theo dõi một nhãn',
  'admin.review_funnel_enabled': 'cờ tắt mặc định trong mã (REVIEW_FUNNEL_ENABLED_KEY ở review-funnel.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'admin.orders_flash_filter_enabled': 'cờ tắt mặc định trong mã (bộ lọc "Đơn Giờ vàng" ở tab Đơn hàng admin, W289): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'admin.campaign_alert_enabled': 'cờ tắt mặc định trong mã (CAMPAIGN_ALERT_ENABLED_KEY ở campaign-alert.ts, W281): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'admin.campaign_alert_pay_fail_pct': 'ngưỡng cảnh báo 12.12 (W281), mặc định 20 nằm trong mã: chưa có dòng seed, chỉ tạo khi admin chỉnh',
  'admin.campaign_alert_pay_min_sample': 'ngưỡng cảnh báo 12.12 (W281), mặc định 10 nằm trong mã: chưa có dòng seed, chỉ tạo khi admin chỉnh',
  'admin.campaign_alert_server_errors': 'ngưỡng cảnh báo 12.12 (W281), mặc định 20 nằm trong mã: chưa có dòng seed, chỉ tạo khi admin chỉnh',
  'admin.campaign_alert_order_drop_pct': 'ngưỡng cảnh báo 12.12 (W281), mặc định 50 nằm trong mã: chưa có dòng seed, chỉ tạo khi admin chỉnh',
  'admin.campaign_alert_order_min_baseline': 'ngưỡng cảnh báo 12.12 (W281), mặc định 10 nằm trong mã: chưa có dòng seed, chỉ tạo khi admin chỉnh',
  'admin.campaign_watch_enabled': 'cờ tắt mặc định trong mã (CAMPAIGN_WATCH_ENABLED_KEY ở campaign-watch.ts, W232): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'notify.flash_starting_group_enabled': 'cờ tắt mặc định trong mã (FLASH_STARTING_GROUP_ENABLED_KEY ở flash-starting-group.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'remarketing.cart_abandon_daily_cap_enabled': 'cờ tắt mặc định trong mã (CART_ABANDON_DAILY_CAP_ENABLED_KEY ở remarketing.service.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'remarketing.cart_abandon_low_stock_wording_enabled': 'cờ tắt mặc định trong mã (CART_ABANDON_LOW_STOCK_WORDING_ENABLED_KEY ở remarketing.service.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'remarketing.cart_recovery_safe_enabled': 'cờ tắt mặc định trong mã (CART_RECOVERY_SAFE_ENABLED_KEY ở cart-recovery-window.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu',
  'remarketing.cart_abandon_low_stock_threshold':'mặc định 10 trong mã (CART_ABANDON_DEFAULT_LOW_STOCK_THRESHOLD ở remarketing.service.ts), chỉ đọc khi cờ câu "hết hàng" bật: chưa có dòng seed, admin đặt khi cần',
  'seo.hide_genuine_claim': 'cờ tắt mặc định trong mã (SEO_HIDE_GENUINE_CLAIM_KEY ở public-config.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'catalog.viewed_price_notice_enabled': 'cờ tắt mặc định trong mã (VIEWED_PRICE_NOTICE_ENABLED_KEY ở viewed-price-notice.service.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'articles.places_enabled': 'cờ địa điểm biên tập trong bài Cẩm nang: migration 20261223150000_tubu_places đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'articles.comments_enabled': 'cờ bình luận bài Cẩm nang, tắt mặc định trong mã (ARTICLE_COMMENTS_ENABLED_KEY ở article-comments.constants.ts): chưa có dòng seed, công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu, nên nạp ở seed-reference là thừa',
  'articles.comments_premoderate': 'cờ duyệt trước bình luận bài Cẩm nang: như articles.comments_enabled (tắt mặc định, bình luận hiện ngay trừ khi dính từ cấm/link)',
  'voucher.winback_max_per_run': 'trần số khách mỗi lượt win-back 02:00: không đặt = không trần (hành vi cũ, VouchersService.winbackCap); nạp một số sẽ tự đặt trần mà chưa ai quyết, chủ đặt ở tab Cấu hình khi cần',
  'articles.comments_purchase_badge': 'cờ huy hiệu "Đã mua hàng" cạnh tên người bình luận bài Cẩm nang (tắt mặc định; chỉ bật khi chủ duyệt chữ; chỉ đơn đã giao tính)',
  'loyalty.external_since': 'mặc định null (chỉ áp tuổi đơn tối đa) mà EXTRA_CONFIGS không nạp được null; migration 20261019130000_external_claims đã tạo dòng với giá trị null (ON CONFLICT DO NOTHING) nên nạp lại ở seed-reference là thừa',
  'loyalty.chat_order_earn_pct': 'mặc định null (dùng loyalty.earn_pct của đơn app) mà EXTRA_CONFIGS không nạp được null; migration 20261019160000_chat_order_points đã tạo dòng với giá trị null (ON CONFLICT DO NOTHING) nên nạp lại ở seed-reference là thừa',
  'shipping.free_threshold': 'phí ship là quyết định của chủ shop: để trống thì go-live:check WARN (db.shipping_rates) buộc xác nhận, nạp 199k sẽ làm WARN biến mất mà chưa ai xác nhận',
  'shipping.flat_fee_below_threshold': 'như shipping.free_threshold',
  'shipping.first_order_free_enabled': 'migration 20261018150010_claim_freeship_config đã tạo dòng với giá trị bằng mặc định trong mã (ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa',
  'shipping.first_order_free_min_subtotal': 'như shipping.first_order_free_enabled',
  'catalog.pdp_compare_enabled': 'cờ bảng "So với món tương tự" trên trang sản phẩm: migration 20261117070000_pdp_compare_flag đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'orders.timeline_v2_enabled': 'cờ một dòng thời gian ở chi tiết đơn: migration 20261118015753_order_timeline_v2_referral_share_card đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'orders.tracking_stale_hours': 'như orders.timeline_v2_enabled (mặc định 72 giờ)',
  'referral.share_card_enabled': 'cờ trang đích link mời /moi/<mã> và tiến độ mời: như orders.timeline_v2_enabled',
  'referral.guest_invite_enabled': 'cờ mời bạn cho khách đặt không đăng nhập: migration 20261224110000_guest_referral_invites đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'referral.order2_guard_enabled': 'cờ chống tự mời ở thưởng đơn thứ hai: migration 20261222230000_referral_order2_guard_config đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'referral.order2_monthly_cap': 'như referral.order2_guard_enabled (mặc định 0 = không giới hạn), sửa ở Trung tâm tăng trưởng',
  'growth.referral_viral_enabled': 'cờ thưởng đơn đầu của chương trình giới thiệu và thẻ thành tích Sổ tay Xanh: migration 20261119230000_referral_first_order_reward đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'growth.referral_first_order_points': 'như growth.referral_viral_enabled (mặc định 100 Điểm Xanh mỗi bên)',
  'growth.referral_first_order_min': 'như growth.referral_viral_enabled (mặc định 199.000đ)',
  'growth.referral_monthly_cap': 'như growth.referral_viral_enabled (mặc định 10 lần mỗi người mời mỗi tháng)',
  'growth.referral_spins': 'lượt quay tặng mỗi bên khi thưởng đơn đầu: mặc định 0 (tắt) trong mã, không có dòng sẵn; PO đặt số ở trang Tăng trưởng (cột game_profiles.bonusSpins ở migration 20261220200000_referral_bonus_spins)',
  'growth.referral_voucher_code': 'mã voucher CLAIM bỏ vào ví cả người mời và bạn được mời cùng lúc thưởng đơn đầu; tắt mặc định trong mã (rỗng), không có migration: đặt ở trang cấu hình sau khi tạo mã CLAIM không tổng lượt',
  'catalog.search_fuzzy_enabled': 'cờ ô tìm chịu gõ sai: migration 20261118041423_search_fuzzy_popular đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'catalog.search_popular_enabled': 'cờ hàng "Tìm phổ biến": như catalog.search_fuzzy_enabled',
  'catalog.discover_search_enabled': 'cờ kệ liên khu ở trang kết quả tìm: migration 20261221170000_admin_flag_keys_seed đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'event_wheel.entry_enabled': 'cờ lối vào vòng quay và Túi quà ở Tài khoản và màn Đặt hàng thành công: migration 20261222120000_event_wheel_entry_flag đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'catalog.search_popular_terms': 'từ khoá dự phòng của "Tìm phổ biến": như catalog.search_fuzzy_enabled (8 cụm lấy từ tên hàng thật), sửa ở /admin/tu-khoa-tim',
  'catalog.restock_alert_enabled': 'cờ nút "Báo tôi khi có hàng" trên trang sản phẩm: migration 20261117090000_notify_cap_restock đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'catalog.restock_guest_enabled': 'cờ khách chưa đăng nhập để lại số điện thoại ở món hết hàng: migration 20261223200000_restock_guest_alerts đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'cart.share_enabled': 'cờ nút "Gửi giỏ này" và trang nhận giỏ: migration 20261224170000_cart_shares đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'catalog.refill_first_enabled': 'cờ gợi ý gói Refill cho khách đã có chai (giỏ và kệ "Mua lại món quen"): migration 20261118234308_refill_first_and_repeat_request_flags đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'catalog.refill_pairs_override': 'cặp chai ↔ gói Refill ghép tay: như catalog.refill_first_enabled (mặc định [])',
  'catalog.refill_pairs_block': 'slug không ghép chai ↔ gói Refill: như catalog.refill_first_enabled (mặc định [])',
  'retention.refill_21d_reminder_enabled': 'cờ nhắc đổi sang gói Refill 21 ngày sau khi giao chai: migration 20261121000000_refill_21d_reminder đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'retention.smart_reorder_cycle_enabled': 'chu kỳ nhắc Refill theo dung tích chai: cờ mới, mặc định false trong mã; dòng tạo bởi seed.ts (createOnly), không nạp ở seed-reference; bật tắt ở thẻ Bật/tắt tính năng',
  'retention.reorder_cycle_enabled': 'cờ nhắc mua lại theo chu kỳ từng nhóm hàng: như retention.smart_reorder_cycle_enabled (mặc định false trong mã, dòng tạo bởi seed.ts createOnly)',
  'retention.reorder_cycle_zns_enabled': 'kênh ZNS của tin nhắc mua lại theo chu kỳ: như retention.reorder_cycle_enabled (mặc định false)',
  'retention.reorder_cycle_food_days': 'số ngày chu kỳ thực phẩm: như retention.reorder_cycle_enabled (mặc định 7 trong mã)',
  'retention.reorder_cycle_dish_days': 'số ngày chu kỳ nước rửa chén: như retention.reorder_cycle_enabled (mặc định 30 trong mã)',
  'retention.reorder_cycle_laundry_days': 'số ngày chu kỳ nước giặt: như retention.reorder_cycle_enabled (mặc định 45 trong mã)',
  'loyalty.refill_swap_points_enabled': 'cờ thưởng Điểm Xanh khi châm lại Refill: như retention.smart_reorder_cycle_enabled (mặc định false)',
  'loyalty.refill_swap_points': 'số Điểm Xanh thưởng khi châm lại Refill: như retention.smart_reorder_cycle_enabled (mặc định 1000)',
  'retention.refill_21d_zns_enabled': 'kênh ZNS của tin nhắc Refill 21 ngày: như retention.refill_21d_reminder_enabled (mặc định false)',
  'retention.repurchase_due_card_enabled': 'cờ thẻ Mua lại hàng tiêu hao ở Tài khoản và giỏ trống: migration 20261125090000_w36_01_mss_cart_events đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng',
  'retention.repurchase_due_repeat_only': 'chế độ chỉ khách mua lặp của thẻ Mua lại, tắt mặc định trong mã (REPURCHASE_DUE_REPEAT_ONLY_KEY ở orders/repurchase-due.rules.ts); seed createOnly, không có migration nên không nạp giá trị',
  'app.miniapp_base_url': 'như shipping.first_order_free_enabled (mặc định rỗng, không rơi về biến môi trường: link thiếu thì QR dùng đường dẫn tương đối)',
  'vouchers.winback_enabled': 'cờ bật cron mã win-back 50k (tubu-r53): mặc định trong mã là tắt và không nạp dòng nào; admin bật ở thẻ Bật/tắt tính năng khi chủ muốn gửi lại mã cho khách lâu không mua. Mã chào mừng không phụ thuộc cờ này',
  'miniapp.live_enabled': 'cờ Mini App đã Live trên Zalo (tubu-r49): mặc định trong mã là tắt và không nạp dòng nào, vì Mini App chưa được Zalo duyệt phát hành nên link mở Mini App trên web phải ẩn; admin bật ở thẻ Bật/tắt tính năng sau khi Zalo duyệt (luật ghi cho phép ghi khi chưa có dòng)',
  'auth.phone_link_enabled': 'cờ ô "Gắn số điện thoại" bằng mã cho khách Email/Google/Zalo web (tubu-r60): mặc định trong mã là tắt và không nạp dòng nào; admin bật ở thẻ Bật/tắt tính năng khi kênh PHONE_OTP_CHANNEL đã gửi được tin thật (luật ghi cho phép ghi khi chưa có dòng)',
  'home.personal_feed_enabled': 'cờ Trang chủ cá nhân hoá (dải Đã xem gần đây cho cả khách chưa mua, lưới Gợi ý ưu tiên món cùng loại món vừa xem qua GET /products/viewed-picks): mặc định trong mã là tắt và không nạp dòng nào; admin bật ở thẻ Bật/tắt tính năng',
  'auth.zalo_link_public': 'cờ mở "Xác minh bằng Zalo" cho mọi khách (tubu-w80-01): mặc định trong mã là tắt và không nạp dòng nào, vì Zalo chưa duyệt đăng nhập web (-14029); admin bật ở thẻ Bật/tắt tính năng sau khi Zalo duyệt (luật ghi cho phép ghi khi chưa có dòng)',
  'auth.login_zalo_first': 'cờ xếp Zalo lên đầu trang /dang-nhap (tubu-w299): mặc định trong mã là tắt và không nạp dòng nào, vì Zalo chưa duyệt đăng nhập web (-14029); admin bật ở thẻ Bật/tắt tính năng sau khi Zalo duyệt (luật ghi cho phép ghi khi chưa có dòng)',
  'auth.zalo_link_tester_ids': 'danh sách mã tài khoản thử "Xác minh bằng Zalo" khi auth.zalo_link_public còn tắt (tubu-w81-03): mặc định trong mã là [] và không nạp dòng nào, vì mã tài khoản khác nhau giữa các DB; admin thêm bằng PUT /admin/config (luật ghi cho phép ghi khi chưa có dòng)',
  'app.mobile_miniapp_redirect_enabled': 'cờ tự mở Zalo Mini App trên web điện thoại: migration 20261127100000_w42_01_marketplace_lot_phone_mask đã tạo dòng bằng mặc định trong mã (false, ON CONFLICT DO NOTHING), nên nạp lại ở seed-reference là thừa; bật tắt ở thẻ Bật/tắt tính năng sau khi thử máy thật',
  'miniapp.hide_restricted_products': 'cờ ẩn Mỹ phẩm và thực phẩm bảo vệ sức khoẻ trên Mini App khi chờ Zalo duyệt: mặc định trong mã là true (ẩn) nên thiếu dòng vẫn đúng, không cần migration; bật tắt ở thẻ Bật/tắt tính năng, lần ghi đầu tạo dòng',
  'merchant.consignment_settle_from': 'mốc đối soát hàng giao hộ là quyết định của chủ shop: thiếu dòng thì go-live:check WARN (db.consignment_from) buộc đặt mốc; nạp ngày nào cũng làm WARN thành PASS mà chưa ai xác nhận, và nạp null chỉ đổi WARN sang thông báo "giá trị không hợp lệ". Chủ shop đặt ở Quản trị, Cấu hình (ghi được dù chưa có dòng nhờ luật ghi trong SystemConfigService.JSON_RULES), theo gợi ý của go-live:check',
  'pricing.default_quantity_tiers': 'bậc "Mua nhiều giảm sâu" mặc định cho hàng Tubu (W85): mặc định trong mã là [] (tắt) và cấu hình từng sản phẩm qua PATCH /admin/catalog-products/:id/quantity-tiers; admin muốn đặt bậc chung toàn kho thì ghi qua PUT /admin/config (luật ghi trong admin-config-rules.ts cho phép ghi khi chưa có dòng)',
};

/**
 * Khoá nằm trong tiền tố được nạp nhưng giá trị seed là quyết định kinh doanh (tiền, điểm, xác suất) khác mặc định trong mã,
 * kèm hai giá trị để chủ dự án so. Chỉ nạp với `--with-business-defaults`; không cờ thì DB giữ hành vi như bảng trống.
 */
export const BUSINESS_CONFIG_KEYS: Readonly<Record<string, string>> = {
  'game.spin_prizes': 'mã mặc định [] (vòng quay tắt); seed mở 8 giải, có voucher 20k/50k và tới 50.000 điểm Xanh (1 điểm = 1đ)',
  'referral.milestones_points': 'mã mặc định [] (không thưởng mốc); seed thưởng 20.000/40.000/100.000 điểm Xanh ở mốc 3/5/10 bạn',
  'subscribe.discount_tiers': 'mã mặc định một bậc bằng subscribe.discount_pct (12%); seed thêm 14% (3 gói) và 15% (5 gói)',
  'shipping.tier_freeship_overrides': 'mã mặc định {} (không hạng nào freeship sớm); seed cho Lộc Biếc freeship từ 99k, Đại Thụ và Cổ Thụ freeship hết',
  'game.streak_7_bonus': 'mã mặc định { seeds: 20 }; seed { seeds: 30 } (nhịp chơi người mới)',
  'game.daily_login_seeds': 'mã mặc định 10; seed 15 (nhịp chơi người mới)',
  'game.tank_capacity': 'mã mặc định 1000 (từ 17/11, trước là 500); seed 1000 (bình 500 nhỏ hơn cây thứ ba 600)',
  'game.streak_freeze_cost': 'mã mặc định 40 (từ 17/11, trước là 80); seed 40',
  'game.streak_repair_cost': 'mã mặc định 50 (từ 17/11, trước là 150); seed 50',
  'game.harvest_coupon_daily_cap': 'mã mặc định 1; seed 1, giữ trong nhóm này để chủ duyệt cùng trần 4 mã/tháng game.harvest_coupon_monthly_cap (mã mặc định cũng 4)',
  'seasonpass.tiers': 'mã mặc định [] ; seed 5 bậc thưởng (Season Pass đang ẩn, SEASON_PASS_ENABLED=false)',
};

/**
 * Khoá mã đọc nhưng `seed.ts` chưa có, nạp đúng giá trị mặc định trong mã để admin thấy (D4-021).
 * `fallbackSource` là đoạn mã nguồn đang giữ mặc định đó; reference-config-selection.spec.ts đối chiếu để hai nơi không lệch.
 */
export interface ExtraConfig extends ConfigSeed {
  fallbackSource: { file: string; text: string };
}

const TET_LANDING = 'src/modules/campaigns/tet-landing.ts';
const HOLIDAY_LANDING = 'src/modules/campaigns/holiday-landing.ts';
const REMARKETING = 'src/modules/lifecycle/remarketing.service.ts';
const CART_RECOVERY = 'src/modules/lifecycle/cart-recovery-window.ts';
const COUPON_ABUSE = 'src/modules/coupons/coupon-abuse.ts';
const SALE_1212 = 'src/modules/campaigns/sale-1212.ts';
const DATA_EXPORT = 'src/modules/data-export/data-export.service.ts';
const FEED = 'src/modules/feed/community-feed.service.ts';
const PUBLIC_CONFIG = 'src/modules/system-config/public-config.ts';
const COMMISSION_RATE = 'src/modules/affiliate/commission-rate-csv.ts';
const COMMISSION_DEFAULT_RATE = 'src/modules/affiliate/commission-rate.ts';
const COMMISSION_ROLES = 'src/modules/affiliate/commission-eligibility.ts';
const STOREFRONT_CONFIG = 'src/modules/storefront/storefront-config.ts';
const AFFILIATE_AUTO_TRANSFER = 'src/modules/affiliate/affiliate-auto-transfer-config.ts';
const PANCAKE_CATEGORY_MAP = 'src/modules/integrations/pancake/pancake-sync.service.ts';
const PANCAKE_TOTAL = 'src/modules/integrations/pancake/pancake-total.ts';
const PANCAKE_STAFF_NOTE = 'src/modules/integrations/pancake/pancake-staff-note.ts';
const EXTERNAL_ORDER_CONFIG = 'src/modules/external-points/external-order.config.ts';
const EXTERNAL_CLAIM_CONFIG = 'src/modules/external-points/external-claim.config.ts';
const EARN_RATES = 'src/modules/loyalty/earn-rates.ts';
const EXTERNAL_CHAT_CONFIG = 'src/modules/external-points/external-chat.config.ts';
const GOODWILL_NOTICE = 'src/modules/loyalty/goodwill-notice.service.ts';
const PACKING_LOOKUP = 'src/modules/staff/packing/packing-lookup.service.ts';
const GAME_ARCADE_CONFIG = 'src/modules/game/game-arcade.constants.ts';
const MEMBER_PRICING = 'src/modules/member-pricing/member-pricing.service.ts';

const ARTICLE_HEALTH = 'src/modules/articles/article-health.rules.ts';

export const EXTRA_CONFIGS: readonly ExtraConfig[] = [
  { key: 'articles.quality_gate_enabled', value: false, category: 'articles', description: 'Cổng chất lượng bài Cẩm nang lúc đăng: chặn bài dưới 600 chữ, bài có con số hoặc lời khẳng định về sức khoẻ, thành phần mà không có nguồn, bài trùng từ khoá chính với bài đã đăng; cảnh báo thiếu liên kết nội bộ, giống bài đã đăng, mở đầu chưa trả lời, thiếu ảnh. Bài đang đăng không bị ảnh hưởng. false = đăng như cũ', fallbackSource: { file: 'src/modules/articles/article-quality.service.ts', text: 'ARTICLE_QUALITY_GATE_KEY, false' } },
  { key: 'articles.auto_draft_enabled', value: false, category: 'articles', description: 'Mỗi tuần máy soạn 2 bài Cẩm nang nháp từ ý tưởng điểm cao có món đang bán, chờ admin bấm Duyệt; không bài nào tự đăng khi chưa duyệt. Bài đủ 28 ngày ít người xem thì gợi ý sửa tiêu đề. false = không gọi AI', fallbackSource: { file: ARTICLE_HEALTH, text: "AUTO_DRAFT_KEY = 'articles.auto_draft_enabled'" } },
  { key: 'articles.auto_draft_monthly_budget_usd', value: 5, category: 'articles', description: 'Trần tiền AI mỗi tháng (USD) cho việc tự soạn bài và gợi ý tiêu đề. Sắp vượt trần thì máy ngừng gọi AI tới tháng sau. 0 = không gọi AI.', fallbackSource: { file: ARTICLE_HEALTH, text: 'AUTO_DRAFT_BUDGET_DEFAULT = 5' } },
  // Ngưỡng của bảng Sức khoẻ bài viết (Cẩm nang › Sức khoẻ): nạp bằng mặc định trong mã để admin thấy và chỉnh ở tab Cấu hình.
  { key: 'articles.health_min_impressions', value: 100, category: 'articles', description: 'Sức khoẻ bài viết: từ chừng này lượt hiện trên Google trong kỳ mới xét tỉ lệ bấm.', fallbackSource: { file: ARTICLE_HEALTH, text: 'minImpressions: 100,' } },
  { key: 'articles.health_low_ctr_pct', value: 1, category: 'articles', description: 'Sức khoẻ bài viết: tỉ lệ bấm trên Google dưới mức này (%) thì đề xuất sửa tiêu đề và mô tả. 1 = 1%.', fallbackSource: { file: ARTICLE_HEALTH, text: 'lowCtrPct: 1,' } },
  { key: 'articles.health_min_views', value: 50, category: 'articles', description: 'Sức khoẻ bài viết: từ chừng này lượt xem trong kỳ mà không ai bấm sản phẩm thì đề xuất sửa đoạn dẫn và sản phẩm gắn kèm.', fallbackSource: { file: ARTICLE_HEALTH, text: 'minViews: 50,' } },
  { key: 'articles.health_near_zero_impressions', value: 10, category: 'articles', description: 'Sức khoẻ bài viết: 90 ngày mà lượt hiện trên Google không quá mức này thì đề xuất gộp hoặc ẩn khỏi Google.', fallbackSource: { file: ARTICLE_HEALTH, text: 'nearZeroImpressions: 10,' } },
  // Đặt định kỳ cho gian hàng đối tác: nạp bằng mặc định trong mã (cả hai TẮT) để chủ thấy khoá ở tab Cấu hình và bật khi sẵn sàng.
  {
    key: 'subscribe.partner_programs',
    value: { food: { enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] }, flower: { enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] } },
    category: 'subscribe',
    description: 'Đặt định kỳ cho hàng gian hàng đối tác tự giao: food = Giỏ Thực Phẩm Tươi (Chợ Deli), flower = Hoa Tươi Định Kỳ (La Vie Est Belle). enabled bật/tắt từng chương trình; discountPct là phần giảm từ đơn thứ hai (0.03 đến 0.05 = 3–5%), chốt vào gói lúc khách đăng ký; đơn đầu luôn nguyên giá và tặng Điểm Xanh 5% (giao mỗi tuần, 2 tuần) hoặc 8% (mỗi tháng), cộng khi đơn giao thành công; intervalWeeks là nhịp giao chọn được trong 1 (mỗi tuần), 2, 4 (mỗi tháng). Hàng Tubu vẫn theo subscribe.discount_tiers.',
    fallbackSource: { file: 'src/modules/subscriptions/partner-programs.ts', text: "food: { enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] },\n  flower: { enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] }," },
  },
  // Giá thành viên: mặc định TẮT (khách nào cũng chỉ thấy giá bán lẻ); bật chỉ khi chủ chốt định nghĩa khách cũ và mức giá.
  { key: 'pricing.member_price_enabled', value: false, category: 'pricing', description: 'Bật "Giá thành viên": khách đã đăng nhập thấy giá sau voucher ở sản phẩm và giỏ. Tắt (mặc định) thì mọi khách chỉ thấy giá bán lẻ và route giá thành viên trả 404.', fallbackSource: { file: MEMBER_PRICING, text: 'config.get<boolean>(MEMBER_PRICE_FLAG, false)' } },
  { key: 'pricing.member_price_allowlist', value: [], category: 'pricing', description: 'Chế độ thử Giá thành viên: danh sách userId. Để trống (mặc định) = cờ bật cho mọi khách; có userId thì CHỈ những người này thấy giá khi cờ bật.', fallbackSource: { file: MEMBER_PRICING, text: 'config.get<unknown>(MEMBER_PRICE_ALLOWLIST_KEY, [])' } },
  { key: 'pricing.member_price_label', value: 'AFTER_VOUCHER', category: 'pricing', description: 'Nhãn cạnh giá: "AFTER_VOUCHER" = Giá sau voucher (mặc định, không nói chỉ thành viên), "MEMBER" = Giá thành viên.', fallbackSource: { file: MEMBER_PRICING, text: "config.get<unknown>(MEMBER_PRICE_LABEL_KEY, 'AFTER_VOUCHER')" } },
  // Biển báo "Đơn hàng chuyển dần sang MSS" ở tab Đơn admin (W323): trống mặc định để chủ thấy khoá ở tab Cấu hình và tự nhập đường dẫn https; cờ bật/tắt ở thẻ Bật/tắt tính năng.
  { key: 'admin.mss_orders_url', value: '', category: 'admin', description: 'Đường dẫn https mở màn đơn ở MSS cho dòng báo "Đơn hàng chuyển dần sang MSS" ở tab Đơn của quản trị (nút Mở MSS). Để trống hoặc không phải https thì dòng báo không hiện. Chỉ có tác dụng khi cờ admin.orders_moved_banner_enabled bật.', fallbackSource: { file: 'src/modules/system-config/public-config.ts', text: "config.get<unknown>(ADMIN_MSS_ORDERS_URL_KEY, '')" } },
  // Tra mã đơn ở bàn đóng gói (tubu-w317, TB-25): mặc định TẮT; tắt thì route trả 404.
  { key: 'packing.photos_enabled', value: false, category: 'packing', description: 'Bật cho nhân viên kho quét mã ở bàn đóng gói để xem món, số lượng, chụp ảnh và bấm "Đã đóng gói" cho đơn web (không SĐT, địa chỉ). Tắt thì route tra mã trả 404.', fallbackSource: { file: PACKING_LOOKUP, text: 'config.get<unknown>(PACKING_PHOTOS_ENABLED_KEY, false)' } },
  // Công tắc tắt khẩn cấp nhắc giỏ bỏ dở (tubu-w109-01): mặc định BẬT, đúng hành vi cũ; chủ tắt ở tab Cấu hình khi cần.
  { key: 'remarketing.cart_abandon_enabled', value: true, category: 'remarketing', description: 'Bật nhắc giỏ hàng bỏ dở (công tắc tắt khẩn cấp). Tắt thì cron nhắc giỏ không gửi gì; báo cáo bỏ giỏ vẫn đọc được.', fallbackSource: { file: REMARKETING, text: 'config.get<unknown>(CART_ABANDON_ENABLED_KEY, true)' } },
  // Nhắc giỏ an toàn (cờ remarketing.cart_recovery_safe_enabled tắt mặc định): ba số bằng mặc định trong mã, nạp để admin thấy và chỉnh ở tab Cấu hình.
  { key: 'remarketing.cart_recovery_min_hours', value: 4, category: 'remarketing', description: 'Nhắc giỏ an toàn: giỏ không đổi ít nhất N giờ mới xếp hàng nhắc (1–72). Trần giờ dùng chung remarketing.cart_abandon_max_hours.', fallbackSource: { file: CART_RECOVERY, text: 'export const CART_RECOVERY_DEFAULT_MIN_HOURS = 4;' } },
  { key: 'remarketing.cart_recovery_send_start_hour', value: 9, category: 'remarketing', description: 'Nhắc giỏ an toàn: giờ VN mở khung gửi (0–23). Tin tới hạn ngoài khung được dời tới giờ mở khung hôm sau.', fallbackSource: { file: CART_RECOVERY, text: 'export const CART_RECOVERY_DEFAULT_SEND_START_HOUR = 9;' } },
  { key: 'remarketing.cart_recovery_send_end_hour', value: 20, category: 'remarketing', description: 'Nhắc giỏ an toàn: giờ VN đóng khung gửi, không gửi từ giờ này (phải lớn hơn giờ mở; 20 = gửi tới 19:59).', fallbackSource: { file: CART_RECOVERY, text: 'export const CART_RECOVERY_DEFAULT_SEND_END_HOUR = 20;' } },
  { key: 'coupon.abuse_guard_mode', value: 'report', category: 'coupon', description: 'Chống một người dùng mã "mỗi khách N lần" bằng nhiều tài khoản cùng số điện thoại hoặc địa chỉ giao. "off": tắt. "report" (mặc định): ghi nhận và hiện ở thẻ báo cáo của tab Mã giảm giá, KHÔNG chặn. "block": từ chối đặt đơn kèm lời nhắn bỏ mã (khách vẫn đặt được khi bỏ mã). Bật "block" sau khi xem báo cáo vài ngày để chắc không chặn nhầm người cùng nhà.', fallbackSource: { file: COUPON_ABUSE, text: "export const COUPON_ABUSE_DEFAULT_MODE: CouponAbuseMode = 'report';" } },
  // Xuất dữ liệu cá nhân của khách (tubu-w357, TB-91): mặc định TẮT; tắt thì GET /me/data-export trả 404.
  { key: 'me.data_export_enabled', value: false, category: 'me', description: 'Bật xuất dữ liệu cá nhân của khách (GET /me/data-export): hồ sơ, địa chỉ, đơn hàng, đánh giá, lịch sử điểm và ví của CHÍNH khách, mỗi khách một lần mỗi 24 giờ. Tắt thì API trả 404.', fallbackSource: { file: DATA_EXPORT, text: 'config.get<boolean>(DATA_EXPORT_ENABLED_KEY, false)' } },
  // Trang landing Tết /tet (tubu-w99): mặc định TẮT, chữ mùa chờ chủ duyệt; khoá chưa bật thì /tet trả 404 và không vào sitemap.
  { key: 'campaign.tet_landing_enabled', value: false, category: 'campaign', description: 'Bật trang landing Tết /tet trên web (khối combo Tết, đếm ngược, banner mã giảm giá). Tắt thì /tet trả 404 và không có trong sitemap. Chỉ bật sau khi chủ duyệt chữ mùa.', fallbackSource: { file: TET_LANDING, text: 'config.get<unknown>(TET_LANDING_ENABLED_KEY, false)' } },
  { key: 'campaign.tet_gift_sets_enabled', value: false, category: 'campaign', description: 'Bật bộ quà Tết theo mức tiền và người nhận trên trang /tet (món đang còn hàng, giá thật, không giảm thêm). Bật riêng cờ này là đủ để mở trang. Tắt sau Tết. Chỉ bật sau khi chủ duyệt chữ.', fallbackSource: { file: 'src/modules/bundles/tet-gift-sets.service.ts', text: 'config.get<unknown>(TET_GIFT_SETS_ENABLED_KEY, false)' } },
  { key: 'campaign.tet_landing_countdown_to', value: '2027-02-05T16:59:59.000Z', category: 'campaign', description: 'Mốc đếm ngược trên /tet, dạng ISO (UTC). Mặc định 23:59:59 ngày 05/02/2027 giờ Việt Nam (hết đêm giao thừa): trang ghi "Còn đến Tết". Đặt mốc khác thì trang ghi là hạn ưu đãi. Qua mốc thì khối đếm ngược ẩn.', fallbackSource: { file: TET_LANDING, text: "export const TET_DEFAULT_COUNTDOWN_TO = '2027-02-05T16:59:59.000Z';" } },
  { key: 'campaign.tet_landing_order_by', value: '', category: 'campaign', description: 'Ngày cuối đặt hàng còn kịp nhận trước Tết, hiện trên /tet, dạng "YYYY-MM-DD" (giờ Việt Nam), vd "2027-01-28", không sau 05/02/2027. Để trống = không ghi hạn. Qua ngày này dòng tự ẩn. Đây là lời hứa giao hàng: chỉ đặt khi đã chốt lịch nghỉ Tết với kho và đơn vị giao.', fallbackSource: { file: TET_LANDING, text: "config.get<unknown>(TET_LANDING_ORDER_BY_KEY, '')" } },
  { key: 'campaign.tet_landing_coupon_code', value: '', category: 'campaign', description: 'Mã giảm giá hiện ở banner /tet (để trống = không banner). Chỉ hiện khi mã đang hiệu lực, còn lượt và thuộc loại công khai; mã tắt, hết hạn hay hết lượt tự ẩn.', fallbackSource: { file: TET_LANDING, text: "config.get<unknown>(TET_LANDING_COUPON_KEY, '')" } },
  { key: 'campaign.holiday_landing_enabled', value: false, category: 'campaign', description: 'Bật trang landing mùa lễ /mua-le trên web (vòng quay quà tặng, hoa thông Noel, combo thực phẩm tiệc gia đình). Tắt thì /mua-le trả 404 và không có trong sitemap. Chỉ bật sau khi chủ duyệt chữ mùa.', fallbackSource: { file: HOLIDAY_LANDING, text: 'config.get<unknown>(HOLIDAY_LANDING_ENABLED_KEY, false)' } },
  { key: 'campaign.holiday_landing_countdown_to', value: '2026-12-25T16:59:59.000Z', category: 'campaign', description: 'Mốc đếm ngược trên /mua-le, dạng ISO (UTC). Mặc định 23:59:59 ngày 25/12/2026 giờ Việt Nam. Qua mốc thì khối đếm ngược ẩn.', fallbackSource: { file: HOLIDAY_LANDING, text: "export const HOLIDAY_DEFAULT_COUNTDOWN_TO = '2026-12-25T16:59:59.000Z';" } },
  { key: 'campaign.holiday_landing_coupon_code', value: '', category: 'campaign', description: 'Mã giảm giá hiện ở banner /mua-le (để trống = không banner). Chỉ hiện khi mã đang hiệu lực, còn lượt và thuộc loại công khai; mã tắt, hết hạn hay hết lượt tự ẩn.', fallbackSource: { file: HOLIDAY_LANDING, text: "config.get<unknown>(HOLIDAY_LANDING_COUPON_KEY, '')" } },
  // Khối 12.12 Trang chủ web + Mini (tubu-w140): mặc định TẮT, chữ chờ chủ duyệt; quá hạn tự ẩn.
  { key: 'campaign.sale1212_home_enabled', value: false, category: 'campaign', description: 'Bật khối 12.12 ở Trang chủ web và Mini App (đếm ngược, mã đang chạy, combo nổi bật). Tắt thì Trang chủ không đổi gì và không gọi thêm request. Chỉ bật sau khi chủ duyệt chữ.', fallbackSource: { file: SALE_1212, text: 'config.get<unknown>(SALE_1212_ENABLED_KEY, false)' } },
  { key: 'campaign.sale1212_home_ends_at', value: '2026-12-12T16:59:59.000Z', category: 'campaign', description: 'Hạn của khối 12.12 ở Trang chủ, dạng ISO (UTC). Mặc định 23:59:59 ngày 12/12/2026 giờ Việt Nam. Qua hạn khối tự ẩn, không cần tắt tay.', fallbackSource: { file: SALE_1212, text: 'config.get<unknown>(SALE_1212_ENDS_KEY, SALE_1212_DEFAULT_ENDS_AT)' } },
  { key: 'campaign.sale1212_home_coupon_code', value: '', category: 'campaign', description: 'Mã giảm giá hiện ở khối 12.12 (để trống = không hiện mã). Chỉ hiện khi mã đang hiệu lực, còn lượt và thuộc loại công khai; mã tắt, hết hạn hay hết lượt tự ẩn.', fallbackSource: { file: SALE_1212, text: "config.get<unknown>(SALE_1212_COUPON_KEY, '')" } },
  { key: 'community.rep_post', value: 5, category: 'community', description: 'Điểm uy tín cộng cho người có bài cộng đồng được đăng', fallbackSource: { file: FEED, text: "get<number>('community.rep_post', 5)" } },
  { key: 'community.rep_answer', value: 2, category: 'community', description: 'Điểm uy tín cộng cho người trả lời bài của người khác', fallbackSource: { file: FEED, text: "get<number>('community.rep_answer', 2)" } },
  { key: 'community.rep_best', value: 10, category: 'community', description: 'Điểm uy tín cộng cho câu trả lời được chọn hay nhất (lần chọn đầu)', fallbackSource: { file: FEED, text: "get<number>('community.rep_best', 10)" } },
  { key: 'community.daily_rep_cap', value: 30, category: 'community', description: 'Tổng điểm uy tín tối đa một người được cộng mỗi ngày', fallbackSource: { file: FEED, text: "get<number>('community.daily_rep_cap', 30)" } },
  { key: 'community.rep_thresholds', value: [0, 50, 200, 500], category: 'community', description: 'Mốc điểm uy tín để lên cấp 1 đến 4 (Mầm, Cây non, Cây trưởng thành, Cổ thụ)', fallbackSource: { file: FEED, text: 'const DEFAULT_REP_THRESHOLDS = [0, 50, 200, 500];' } },
  { key: 'dealer.review_hours', value: 24, category: 'dealer', description: 'Số giờ Tubu hẹn xét duyệt hồ sơ đại lý (chỉ để hiện chữ cho người đăng ký, không tự duyệt theo số này)', fallbackSource: { file: PUBLIC_CONFIG, text: "get<unknown>('dealer.review_hours', DEALER_REVIEW_HOURS_DEFAULT)" } },
  { key: 'community.public_preview', value: true, category: 'community', description: 'true = khách chưa đăng nhập được xem trước vài bài cộng đồng đã đăng (chỉ đọc, thích/bình luận/đăng bài vẫn cần đăng nhập); false = phải đăng nhập mới thấy', fallbackSource: { file: FEED, text: 'get<unknown>(PUBLIC_PREVIEW_KEY, PUBLIC_PREVIEW_DEFAULT)' } },
  { key: 'catalog.launch_date', value: '', category: 'catalog', description: 'Ngày mở bán, gõ trong dấu ngoặc kép dạng "YYYY-MM-DD" (giờ Việt Nam), vd "2026-11-01". Sản phẩm tạo trước 00:00 ngày này không gắn nhãn "Mới" (để hàng nạp sẵn lúc dựng kho không cùng mang nhãn Mới); sản phẩm tạo từ ngày này trở đi vẫn gắn Mới trong 30 ngày. Để trống = mọi sản phẩm tạo trong 30 ngày gần nhất đều gắn Mới', fallbackSource: { file: PUBLIC_CONFIG, text: "get<unknown>(CATALOG_LAUNCH_DATE_KEY, '')" } },
  { key: 'affiliate.max_rate_pct', value: 50, category: 'affiliate', description: 'Trần % hoa hồng CTV admin được đặt cho một biến thể (phần trăm, 50 = 50%)', fallbackSource: { file: COMMISSION_RATE, text: 'export const DEFAULT_AFFILIATE_MAX_RATE_PCT = 50;' } },
  { key: 'affiliate.default_rate_pct', value: 8, category: 'affiliate', description: 'Hoa hồng CTV (phần trăm, 8 = 8%) cho biến thể chưa có % riêng; % đặt riêng cho biến thể (kể cả 0) luôn thắng. Hàng gian hàng đối tác chưa đặt % riêng và sản phẩm bị chặn CTV vẫn 0đ', fallbackSource: { file: COMMISSION_DEFAULT_RATE, text: 'export const DEFAULT_AFFILIATE_DEFAULT_RATE_PCT = 8;' } },
  { key: 'affiliate.commission_eligible_roles', value: ['AFFILIATE', 'DEALER'], category: 'affiliate', description: 'Vai trò được ghi công đơn và hưởng hoa hồng CTV (thêm "CUSTOMER" nếu khách thường chia sẻ cũng được hưởng)', fallbackSource: { file: COMMISSION_ROLES, text: 'DEFAULT_COMMISSION_ELIGIBLE_ROLES: readonly UserRole[] = [UserRole.AFFILIATE, UserRole.DEALER];' } },
  { key: 'affiliate.auto_wallet_transfer_enabled', value: true, category: 'affiliate', description: 'true = hoa hồng CTV đã duyệt tự chuyển vào Ví Tubu sau mỗi lượt duyệt (cùng khấu trừ thuế TNCN và sổ Ví như CTV bấm Chuyển vào Ví); false = CTV tự bấm Chuyển vào Ví', fallbackSource: { file: AFFILIATE_AUTO_TRANSFER, text: 'export const DEFAULT_AFFILIATE_AUTO_WALLET_TRANSFER_ENABLED = true;' } },
  { key: 'storefront.require_approval', value: true, category: 'storefront', description: 'Bật thì gian hàng CTV phải được admin duyệt lần đầu mới hiện trên trang công khai (tắt: hiện ngay khi CTV đăng)', fallbackSource: { file: STOREFRONT_CONFIG, text: 'export const DEFAULT_STOREFRONT_REQUIRE_APPROVAL = true;' } },
  { key: 'storefront.subdomain_enabled', value: false, category: 'storefront', description: 'Bật khi DNS wildcard và chứng chỉ đã xong: gian hàng được hiện và chia sẻ link <tên>.tubutree.com (tắt: chỉ link /s/<mã>)', fallbackSource: { file: STOREFRONT_CONFIG, text: 'export const DEFAULT_STOREFRONT_SUBDOMAIN_ENABLED = false;' } },
  { key: 'pancake.total_mismatch_check', value: true, category: 'pancake', description: 'So tổng tiền và COD trên Pancake với đơn Tubu sau khi tạo, sửa đơn và mỗi lần webhook; lệch thì đưa đơn vào "Cần xử lý Pancake" (false = tắt khi báo nhầm hàng loạt)', fallbackSource: { file: PANCAKE_TOTAL, text: 'get<boolean>(PANCAKE_TOTAL_CHECK_KEY, true)' } },
  { key: 'pancake.webhook_reopened_at', value: '', category: 'pancake', description: 'Lúc webhook Pancake nhận lại được, gõ trong dấu ngoặc kép kèm múi giờ, vd "2026-12-25T16:30:00+07:00". Đơn đặt trước lúc này và đã quá 7 ngày thì Pancake báo trạng thái mới cũng không gửi tin cho khách; đơn đặt sau đó luôn báo. Để trống = không gửi tin cho mọi đơn quá 7 ngày', fallbackSource: { file: 'src/modules/orders/late-pancake-silence.ts', text: "PANCAKE_WEBHOOK_REOPENED_AT_DEFAULT = '';" } },
  { key: 'pancake.category_map', value: {}, category: 'pancake', description: 'Gán danh mục tự động cho sản phẩm đồng bộ từ Pancake: { "mã hoặc tên nhóm hàng Pancake": "id danh mục Tubu" } (xem Quản trị, Danh mục sản phẩm). Chỉ áp cho sản phẩm chưa có danh mục; rỗng = không tự gán', fallbackSource: { file: PANCAKE_CATEGORY_MAP, text: 'get<PancakeCategoryMap>(PANCAKE_CATEGORY_MAP_KEY, {})' } },
  { key: 'pancake.external_capture_enabled', value: true, category: 'pancake', description: 'Lưu lại đơn Pancake không đặt trong app (đơn sàn, chat, điện thoại) để xem ở tab "Đơn ngoài app". Chưa cộng điểm. false = bỏ qua như trước', fallbackSource: { file: EXTERNAL_ORDER_CONFIG, text: 'DEFAULT_EXTERNAL_CAPTURE_ENABLED = true;' } },
  { key: 'pancake.order_source_map', value: { marketplaceIds: { '-3': 'shopee', '-4': 'lazada', '-9': 'tiktok' }, chatSources: [] }, category: 'pancake', description: 'Nhận biết nguồn đơn Pancake: marketplaceIds = mã marketplace_id → tên sàn; chatSources = khoá nguồn (order_sources|account|marketplace_id, xem bảng "Nguồn đã thấy") của đơn chat/điện thoại', fallbackSource: { file: EXTERNAL_ORDER_CONFIG, text: "marketplaceIds: { '-3': 'shopee', '-4': 'lazada', '-9': 'tiktok' }," } },
  { key: 'storefront.meta_pixel_id', value: '1689967375869335', category: 'storefront', description: 'ID Meta Pixel "Tubu Tree Web" (15–16 chữ số). Xoá trắng = tắt hẳn. Đổi ở đây có hiệu lực ngay trên web, không cần build lại; gắn cho mọi khách, không hỏi đồng ý', fallbackSource: { file: 'src/modules/system-config/public-config.ts', text: 'config.get<unknown>(META_PIXEL_ID_KEY, META_PIXEL_ID_DEFAULT)' } },
  { key: 'loyalty.marketplace_claim_enabled', value: false, category: 'loyalty', description: 'Bật cho khách nhập mã vận đơn đơn mua trên sàn (Shopee/Lazada/TikTok) để tích Điểm Xanh. Chỉ bật sau khi đã bắt payload thật (xem runbook, Bước 15). false = tắt hẳn: API 404, không cron nào cộng điểm', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'enabled: false,' } },
  { key: 'loyalty.marketplace_claim_guest_enabled', value: true, category: 'loyalty', description: 'Khách CHƯA đăng nhập được gõ SĐT rồi quét/gửi mã đơn sàn (kể cả gửi ảnh đơn). Chỉ có tác dụng khi loyalty.marketplace_claim_enabled bật. false = khách phải đăng nhập mới tích được; khách đã đăng nhập không đổi', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'MARKETPLACE_CLAIM_GUEST_ENABLED_KEY, true)' } },
  { key: 'loyalty.marketplace_claim_guest_masked_photo_enabled', value: false, category: 'loyalty', description: 'Khách CHƯA đăng nhập được gửi ẢNH ĐƠN khi đơn sàn đã về hệ thống nhưng che hết số điện thoại (không còn số nào để so). Luôn chờ nhân viên duyệt, không tự cộng điểm. Chỉ có tác dụng khi loyalty.marketplace_claim_guest_enabled bật. Mặc định TẮT', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'MARKETPLACE_CLAIM_GUEST_MASKED_PHOTO_KEY, false)' } },
  { key: 'loyalty.marketplace_earn_pct', value: 5, category: 'loyalty', description: 'Tỉ lệ tích Điểm Xanh cho đơn mua ngoài app, tính theo phần trăm tiền hàng (5 = 5%) như loyalty.earn_pct, không nhân hệ số hạng', fallbackSource: { file: EARN_RATES, text: 'export const DEFAULT_MARKETPLACE_EARN_PCT = 5;' } },
  { key: 'loyalty.marketplace_claim_daily_attempts', value: 10, category: 'loyalty', description: 'Số lần một khách được nhập mã mỗi ngày (kể cả mã không tìm thấy)', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'dailyAttempts: 10,' } },
  { key: 'loyalty.marketplace_claim_daily_max', value: 3, category: 'loyalty', description: 'Số đơn ngoài app một khách được tích mỗi ngày', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'dailyMax: 3,' } },
  { key: 'loyalty.marketplace_claim_monthly_points_cap', value: 200000, category: 'loyalty', description: 'Trần Điểm Xanh (1 điểm = 1đ) một khách được tích mỗi tháng từ đơn ngoài app', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'monthlyPointsCap: 200_000,' } },
  { key: 'loyalty.marketplace_claim_max_age_days', value: 60, category: 'loyalty', description: 'Đơn đặt quá số ngày này không được tích. Khi chưa đặt loyalty.external_since thì đây là giới hạn duy nhất về tuổi đơn', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'maxAgeDays: 60,' } },
  { key: 'loyalty.marketplace_claim_review_above_vnd', value: 2000000, category: 'loyalty', description: 'Đơn có tiền hàng lớn hơn mức này (đồng) không tự duyệt mà chờ nhân viên kiểm', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'reviewAboveVnd: 2_000_000,' } },
  { key: 'loyalty.external_pending_days', value: 14, category: 'loyalty', description: 'Số ngày sau khi đơn ngoài app giao xong thì điểm mới được cộng (giữ điểm chờ để phòng hoàn hàng)', fallbackSource: { file: EXTERNAL_CLAIM_CONFIG, text: 'pendingDays: 14,' } },
  { key: 'loyalty.chat_order_points_enabled', value: false, category: 'loyalty', description: 'Bật tự cộng Điểm Xanh cho đơn chat/điện thoại do CSKH lên trên Pancake, theo SĐT (khách không cần quét mã). Chỉ bật sau khi đã bắt payload thật và khai báo nguồn đơn chat ở pancake.order_source_map. false = tắt hẳn: không tạo, không liên kết, không cộng claim nào', fallbackSource: { file: EXTERNAL_CHAT_CONFIG, text: 'enabled: false,' } },
  { key: 'loyalty.chat_order_monthly_points_cap', value: 200000, category: 'loyalty', description: 'Trần Điểm Xanh (1 điểm = 1đ) mỗi SĐT được tích mỗi tháng từ đơn chat/điện thoại; vượt thì đơn chờ nhân viên duyệt', fallbackSource: { file: EXTERNAL_CHAT_CONFIG, text: 'monthlyPointsCap: 200_000,' } },
  { key: 'loyalty.chat_order_review_above_vnd', value: 5000000, category: 'loyalty', description: 'Đơn chat/điện thoại có tiền hàng lớn hơn mức này (đồng) không tự duyệt mà chờ nhân viên kiểm', fallbackSource: { file: EXTERNAL_CHAT_CONFIG, text: 'reviewAboveVnd: 5_000_000,' } },
  { key: 'loyalty.chat_order_require_carrier', value: true, category: 'loyalty', description: 'true = chỉ cộng điểm đơn chat khi đơn đã có vận đơn (partner.extend_code) hoặc ở trạng thái 16; chặn nhân viên lên đơn giả để lấy điểm', fallbackSource: { file: EXTERNAL_CHAT_CONFIG, text: 'requireCarrier: true,' } },
  { key: 'loyalty.chat_unclaimed_hold_days', value: 30, category: 'loyalty', description: 'Số ngày giữ điểm đơn chat cho SĐT chưa là thành viên, tính từ lúc điểm đáng lẽ được cộng; quá hạn mà chưa liên kết thì mất', fallbackSource: { file: EXTERNAL_CHAT_CONFIG, text: 'holdDays: 30,' } },
  { key: 'loyalty.chat_phone_verified_max_days', value: 180, category: 'loyalty', description: 'Điểm đơn chat chỉ tự liên kết/gắn thẳng vào thành viên khi SĐT của họ được Zalo xác nhận trong số ngày này; quá hạn (số có thể đã đổi chủ) thì điểm giữ như chưa là thành viên cho tới khi họ đăng nhập lại và Zalo trả lại đúng số', fallbackSource: { file: EXTERNAL_CHAT_CONFIG, text: 'phoneVerifiedMaxDays: 180,' } },
  { key: 'loyalty.chat_order_creator_monthly_points', value: 1000000, category: 'loyalty', description: 'Trần Điểm Xanh tự cộng (không qua nhân viên duyệt) mỗi tháng cho đơn chat do cùng một nhân viên tạo trên Pancake (creator.id); vượt thì đơn kế tiếp chờ duyệt. Chặn nhân viên lên nhiều đơn nhỏ cho mình', fallbackSource: { file: EXTERNAL_CHAT_CONFIG, text: 'creatorMonthlyPoints: 1_000_000,' } },
  { key: 'loyalty.goodwill_oa_enabled', value: true, category: 'loyalty', description: 'Gửi tin Zalo OA báo khách khi CSKH tặng điểm/mã thiện chí (chỉ khi khách nhắn OA trong 48 giờ, không dùng ZNS). Tin trong app vẫn gửi dù tắt. false = không gửi tin OA', fallbackSource: { file: GOODWILL_NOTICE, text: 'GOODWILL_OA_ENABLED_KEY, true)) !== false' } },
  { key: 'pancake.staff_map', value: {}, category: 'pancake', description: 'Ánh xạ id tài khoản Pancake của nhân viên → userId nhân viên trên Tubu Tree, dạng { "pancakeId": "userId" }. Dùng để chặn nhân viên tự duyệt điểm đơn mình tạo và tự nhận điểm đơn mình tạo. Để trống thì chỉ so tên', fallbackSource: { file: EXTERNAL_CHAT_CONFIG, text: 'config.get<unknown>(PANCAKE_STAFF_MAP_KEY, {})' } },
  { key: 'pancake.external_lookup_enabled', value: false, category: 'pancake', description: 'Khi khách nhập mã chưa có trong "Đơn ngoài app", tra Pancake theo mã (tối đa 5 giây, ngắt mạch sau 3 lỗi). Chỉ bật khi đã kiểm Pancake tìm được theo mã vận đơn', fallbackSource: { file: 'src/modules/external-points/external-claim-lookup.service.ts', text: 'EXTERNAL_LOOKUP_ENABLED_KEY, false' } },
  { key: 'staff.grant_invite_ttl_days', value: 7, category: 'staff', description: 'Số ngày lời mời nhân viên theo SĐT (người chưa có tài khoản) còn hiệu lực, từ 1 đến 30; quá hạn thì người đó đăng nhập cũng không được nâng quyền (admin mời lại để gia hạn)', fallbackSource: { file: 'src/modules/staff/rbac/grant-invite-config.ts', text: 'export const DEFAULT_GRANT_INVITE_TTL_DAYS = 7;' } },
  { key: 'game.arcade_enabled', value: true, category: 'game', description: 'true = mini-game Hứng Sương Tinh Khiết và Phân Loại Vỏ Chai Thần Tốc có thưởng 💧 và Điểm Xanh; false = vẫn chơi và ghi kỷ lục nhưng không thưởng', fallbackSource: { file: GAME_ARCADE_CONFIG, text: 'export const ARCADE_ENABLED_DEFAULT = true;' } },
  { key: 'game.arcade_water_base', value: 5, category: 'game', description: '💧 nền thưởng mỗi ván mini-game có thưởng; ván đạt mốc khá được cộng thêm 3, mốc xuất sắc cộng thêm 2 nữa (mặc định mỗi ván được 5, 8 hoặc 10 giọt)', fallbackSource: { file: GAME_ARCADE_CONFIG, text: 'export const ARCADE_WATER_BASE_DEFAULT = 5;' } },
  { key: 'game.arcade_points_per_run', value: 1, category: 'game', description: 'Điểm Xanh (1 điểm = 1đ) cộng cho mỗi ván mini-game có thưởng, cùng lúc với 💧 (0 = không cộng điểm)', fallbackSource: { file: GAME_ARCADE_CONFIG, text: 'export const ARCADE_POINTS_PER_RUN_DEFAULT = 1;' } },
  { key: 'game.home_quiz_seeds', value: 20, category: 'game', description: '💧 thưởng một lần cho mỗi tài khoản khi làm xong thẻ chẩn đoán tổ ấm (0 = không tặng)', fallbackSource: { file: GAME_ARCADE_CONFIG, text: 'export const HOME_QUIZ_SEEDS_DEFAULT = 20;' } },
  { key: 'pancake.external_poll_enabled', value: false, category: 'pancake', description: 'Kéo dự phòng mỗi 10 phút: lấy đơn sàn đã cập nhật trong 2 giờ gần nhất khi webhook sàn rớt. Chỉ bật sau khi đã kiểm tham số startDateTime và order_sources trên Pancake thật', fallbackSource: { file: 'src/modules/external-points/external-claim-poll.service.ts', text: 'EXTERNAL_POLL_ENABLED_KEY, false' } },
  { key: 'pancake.staff_note_enabled', value: false, category: 'pancake', description: 'Đưa ghi chú nội bộ cho kho (CSKH/Admin ghi ở chi tiết đơn) vào ô ghi chú của đơn Pancake, dạng "Ghi chú kho: …", SĐT đã che. Chỉ bật sau khi đã kiểm trên Pancake rằng ô ghi chú không in ra phiếu vận chuyển cho shipper/khách. false = Pancake không nhận ghi chú này', fallbackSource: { file: PANCAKE_STAFF_NOTE, text: 'PANCAKE_STAFF_NOTE_ENABLED_KEY, false)) === true' } },
];

export type ConfigDecision = 'reference' | 'business' | 'excluded' | 'unclassified';

export function classifyConfigKey(key: string): ConfigDecision {
  if (key in EXCLUDED_CONFIG_KEYS) return 'excluded';
  if (Object.keys(EXCLUDED_CONFIG_PREFIXES).some((prefix) => key.startsWith(`${prefix}.`))) return 'excluded';
  if (!REFERENCE_CONFIG_PREFIXES.includes(key.split('.')[0]!)) return 'unclassified';
  return key in BUSINESS_CONFIG_KEYS ? 'business' : 'reference';
}

/** Dòng SystemConfig nạp mặc định: khoá được duyệt của seed.ts cộng các khoá bổ sung (không gồm khoá giá trị kinh doanh). */
export function selectReferenceConfigs(all: readonly ConfigSeed[]): ConfigSeed[] {
  const fromSeed = all.filter((c) => classifyConfigKey(c.key) === 'reference');
  const extras = EXTRA_CONFIGS.map(({ fallbackSource: _src, ...row }) => row);
  return [...fromSeed, ...extras];
}

/** Dòng SystemConfig chỉ nạp khi có `--with-business-defaults`. */
export function selectBusinessConfigs(all: readonly ConfigSeed[]): ConfigSeed[] {
  return all.filter((c) => classifyConfigKey(c.key) === 'business');
}
