import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SYSTEM_CONFIGS, TIERS } from '../../../prisma/seed';
import { SystemConfigService } from './system-config.service';
import { DealerService } from '../dealer/dealer.service';
import { adminConfigRuleKeys } from '../admin/admin-config-rules';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  BUSINESS_CONFIG_KEYS,
  EXCLUDED_CONFIG_KEYS,
  EXCLUDED_CONFIG_PREFIXES,
  EXTRA_CONFIGS,
  REFERENCE_CONFIG_PREFIXES,
  classifyConfigKey,
  selectBusinessConfigs,
  selectReferenceConfigs,
} from '../../../prisma/reference-data/config-selection';

const API_ROOT = join(__dirname, '../../..');
const keysOf = (rows: readonly { key: string }[]) => rows.map((r) => r.key);

const APPROVED_LOADED_KEYS = [
    'admin.mss_orders_url', // W323: trống (đường dẫn MSS cho biển báo tab Đơn), không nhạy cảm
    'affiliate.attribution_days',
    'affiliate.auto_wallet_transfer_enabled',
    'affiliate.commission_eligible_roles',
    'affiliate.default_rate_pct',
    'affiliate.hold_days',
    'affiliate.max_rate_pct',
    'affiliate.pit_withhold_pct',
    'affiliate.pit_withhold_threshold',
    'articles.auto_draft_enabled',
    'articles.auto_draft_monthly_budget_usd',
    'articles.health_low_ctr_pct',
    'articles.health_min_impressions',
    'articles.health_min_views',
    'articles.health_near_zero_impressions',
    'articles.quality_gate_enabled',
    'attendance.cancel_notice_days',
    'attendance.checkin_early_min',
    'attendance.emergency_cap_month',
    'attendance.enforce_ip',
    'attendance.heartbeat_stale_min',
    'attendance.late_fine',
    'attendance.late_grace_min',
    'attendance.office_ips',
    'attendance.out_of_range_max_count',
    'attendance.out_of_range_max_min',
    'attendance.radius_m',
    'campaign.holiday_landing_countdown_to',
    'campaign.holiday_landing_coupon_code',
    'campaign.holiday_landing_enabled',
    'campaign.sale1212_home_coupon_code',
    'campaign.sale1212_home_enabled',
    'campaign.sale1212_home_ends_at',
    'campaign.tet_gift_sets_enabled',
    'campaign.tet_landing_countdown_to',
    'campaign.tet_landing_coupon_code',
    'campaign.tet_landing_enabled',
    'campaign.tet_landing_order_by',
    'cashback.click_rate_limit_seconds',
    'cashback.hold_days',
    'cashback.merchant_user_share',
    'cashback.reconcile_lookback_days',
    'catalog.eco_home_quiz_enabled',
    'catalog.green_starter_quiz_enabled',
    'catalog.hygiene_scan_enabled',
    'catalog.launch_date',
    'catalog.loved_min_rating',
    'catalog.loved_min_reviews',
    'catalog.loved_min_sold',
    'catalog.merchant_feed_enabled',
    'catalog.pancake_ignore_zero_stock',
    'catalog.partner_sync.enabled',
    'catalog.partner_sync.full_enabled',
    'catalog.partner_sync.stock_level',
    'catalog.pdp_eco_swap_enabled',
    'catalog.pdp_nature_compare_enabled',
    'catalog.sold_by_size_enabled',
    'catalog.unit_price_enabled',
    'chat.enabled',
    'chat.hours',
    'chat.off_hours_text',
    'chat.zalo_group_id',
    'community.answer_reward_points',
    'community.author_notify_interval_minutes',
    'community.banned_keywords',
    'community.best_answer_reward_points',
    'community.daily_answer_reward_cap',
    'community.daily_best_answer_cap',
    'community.daily_post_reward_cap',
    'community.daily_rep_cap',
    'community.facebook_url',
    'community.post_reward_points',
    'community.public_preview',
    'community.rep_answer',
    'community.rep_best',
    'community.rep_post',
    'community.rep_thresholds',
    'community.tiktok_url',
    'community.unanswered_alert_hours',
    'community.zalo_group_url',
    'company.address',
    'company.bct_badge_image_url',
    'company.bct_notice_label',
    'company.bct_notice_url',
    'company.business_registration_date',
    'company.business_registration_number',
    'company.business_registration_place',
    'company.legal_name',
    'company.representative',
    'company.tax_code',
    'coupon.abuse_guard_mode',
    'coupon.staff_daily_budget_vnd',
    'coupon.staff_max_amount_vnd',
    'coupon.staff_max_percent',
    'coupon.staff_max_usage',
    'dealer.block_credit_when_overdue',
    'dealer.bonus_topup_window_days',
    'dealer.free_ship_threshold_vnd',
    'dealer.max_discount_pct',
    'dealer.min_order_value_vnd',
    'dealer.quarterly_bonus_tiers',
    'dealer.review_hours',
    'dealer.reward_claim_grace_days',
    'dealer.shipping_fee_below_threshold_vnd',
    'flashsale.admission_enabled',
    'flashsale.admission_inflight_cap',
    'flashsale.default_per_user_limit',
    'flashsale.green_hour_enabled',
    'flashsale.max_discount_pct',
    'flashsale.max_duration_days',
    'flashsale.min_discount_pct',
    'flashsale.slots',
    'game.album_enabled',
    'game.arcade_enabled',
    'game.arcade_points_per_run',
    'game.arcade_water_base',
    'game.comeback_gap_days',
    'game.comeback_seeds',
    'game.dew_seeds',
    'game.first_checkin_bonus',
    'game.first_harvest_points',
    'game.harvest_coupon_min_order',
    'game.harvest_coupon_monthly_cap',
    'game.home_quiz_seeds',
    'game.matcher_enabled',
    'game.max_plots',
    'game.mini.accounts_per_device_per_day',
    'game.mini.basket.enabled',
    'game.mini.daily_quiz.enabled',
    'game.mini.eco_merge.enabled',
    'game.mini.enabled',
    'game.mini.global_points_daily_budget',
    'game.mini.green_conveyor.enabled',
    'game.mini.kitchen_swap.enabled',
    'game.mini.match.enabled',
    'game.mini.min_account_age_hours',
    'game.mini.origin.enabled',
    'game.mini.points_daily_cap',
    'game.mini.rounds_per_game_per_day',
    'game.mini.sort.enabled',
    'game.mini.water_daily_cap',
    'game.order_seeds',
    'game.order_seeds_pending_days',
    'game.order_seeds_weekly_cap',
    'game.plot_target',
    'game.plot_unlock_seed_base',
    'game.quiz_daily_count',
    'game.quiz_wrong_seeds',
    'game.spin_buy_cost_points',
    'game.spin_buy_daily_limit',
    'game.spin_voucher_min_order_multiplier',
    'game.streak_repair_cooldown_days',
    'game.streak_repair_window_hours',
    'game.tree_points_price',
    'game.tree_target_ladder',
    'groupbuy.discount_pct',
    'groupbuy.max_open_per_user',
    'groupbuy.target_size',
    'groupbuy.window_hours',
    'legal.bao-mat',
    'legal.bct_badge_image_enabled',
    'legal.dieu-khoan',
    'legal.dieu-kien-cung-cap',
    'legal.doi-tra',
    'legal.gia',
    'legal.khieu-nai',
    'legal.thanh-toan',
    'legal.van-chuyen',
    'loyalty.chat_order_creator_monthly_points',
    'loyalty.chat_order_monthly_points_cap',
    'loyalty.chat_order_points_enabled',
    'loyalty.chat_order_require_carrier',
    'loyalty.chat_order_review_above_vnd',
    'loyalty.chat_phone_verified_max_days',
    'loyalty.chat_unclaimed_hold_days',
    'loyalty.checkin_points',
    'loyalty.earn_pct',
    'loyalty.external_pending_days',
    'loyalty.goodwill_oa_enabled',
    'loyalty.marketplace_claim_daily_attempts',
    'loyalty.marketplace_claim_daily_max',
    'loyalty.marketplace_claim_enabled',
    'loyalty.marketplace_claim_guest_enabled',
    'loyalty.marketplace_claim_guest_masked_photo_enabled',
    'loyalty.marketplace_claim_max_age_days',
    'loyalty.marketplace_claim_monthly_points_cap',
    'loyalty.marketplace_claim_review_above_vnd',
    'loyalty.marketplace_earn_pct',
    'loyalty.max_redeem_pct',
    'loyalty.point_expire_months',
    'loyalty.point_expiry_reminder_days',
    'loyalty.pos_credit_enabled',
    'loyalty.pos_max_order_total',
    'loyalty.pos_member_daily_points_cap',
    'loyalty.pos_staff_daily_points_cap',
    'loyalty.tier_drop_notice_days',
    'loyalty.tier_drop_zns_template_id',
    'loyalty.tier_grace_days',
    'loyalty.tier_upgrade_gifts',
    'loyalty.vip_perks_enabled',
    'loyalty.vnd_per_point_redeem',
    'me.data_export_enabled',
    'merchant.commission_pct',
    'merchant.confirm_sla_hours',
    'merchant.default_shipping_fee',
    'merchant.deliver_sla_days',
    'merchant.negative_payout_due_days',
    'merchant.settlement_hold_days',
    'merchant.ship_sla_hours',
    'notifications.zns_promo_monthly_cap',
    'notifications.zns_quiet_end_hour',
    'notifications.zns_quiet_end_minute',
    'notifications.zns_quiet_start_hour',
    'notifications.zns_quiet_start_minute',
    'ops.alert_gomdon_backlog_minutes',
    'ops.alert_queue_failed_1h',
    'ops.alert_repeat_hours',
    'ops.alert_stuck_orders',
    'ops.alert_unsynced_minutes',
    'ops.alert_webhook_failed',
    'ops.webhook_reject_alert_per_hour',
    'orders.admin_delete_enabled',
    'orders.customer_self_edit_enabled',
    'orders.dealer_pending_payment_ttl_hours',
    'orders.flash_hold_minutes',
    'orders.pending_payment_ttl_hours',
    'orders.stuck_days',
    'orders.waybill_reminder_hours',
    'packing.photos_enabled',
    'pancake.category_map',
    'pancake.external_capture_enabled',
    'pancake.external_lookup_enabled',
    'pancake.external_poll_enabled',
    'pancake.order_source_map',
    'pancake.staff_map',
    'pancake.staff_note_enabled',
    'pancake.total_mismatch_check',
    'pancake.webhook_reopened_at',
    'pricing.member_price_allowlist',
  'pricing.member_price_enabled',
    'pricing.member_price_label',
    'referral.min_order_amount',
    'referral.referrer_reward_points',
    'referral.window_days',
    'remarketing.cart_abandon_enabled',
    'remarketing.cart_abandon_max_hours',
    'remarketing.cart_abandon_min_hours',
    'remarketing.cart_recovery_min_hours',
    'remarketing.cart_recovery_send_end_hour',
    'remarketing.cart_recovery_send_start_hour',
    'remarketing.voucher_expiry_days',
    'reorder.default_cycle_days',
    'reorder.remind_ratio',
    'retention.analytics_events_days',
    'retention.cashback_clicks_days',
    'retention.notification_logs_days',
    'retention.refresh_sessions_days',
    'retention.support_chat_days',
    'retention.webhook_events_days',
    'returns.window_days',
    'seasonpass.checkin_xp',
    'shipping.eta_max_days',
    'shipping.eta_min_days',
    'shipping.pdp_eta_enabled',
    'shipping.warehouse_schedule',
    'shipping.zone_days_off',
    'staff.grant_invite_ttl_days',
    'storefront.identifier_cooldown_days',
    'storefront.meta_pixel_id',
    'storefront.require_approval',
    'storefront.subdomain_enabled',
    'subscribe.discount_pct',
    'subscribe.partner_programs',
    'subscribe.stock_retry_days',
    'support.email',
    'support.hotline',
    'support.zalo_oa_name',
    'voucher.birthday_amount',
    'voucher.milestones',
    'voucher.welcome_amount',
    'voucher.welcome_min_order',
    'voucher.winback_amount',
    'voucher.winback_days',
    'wishlist.price_drop_cooldown_days',
    'wishlist.price_drop_min_pct',
];

const APPROVED_BUSINESS_KEYS = [
    'game.daily_login_seeds',
    'game.harvest_coupon_daily_cap',
    'game.spin_prizes',
    'game.streak_7_bonus',
    'game.streak_freeze_cost',
    'game.streak_repair_cost',
    'game.tank_capacity',
    'referral.milestones_points',
    'seasonpass.tiers',
    'shipping.tier_freeship_overrides',
    'subscribe.discount_tiers',
];

describe('khoá SystemConfig nạp lên DB thật (seed-reference)', () => {
  it('mọi khoá của seed.ts đã được phân loại: nạp hoặc loại có lý do (khoá/tiền tố mới phải được chọn, không tự lọt lên prod)', () => {
    const unclassified = SYSTEM_CONFIGS.filter((c) => classifyConfigKey(c.key) === 'unclassified').map((c) => c.key);
    expect(unclassified).toEqual([]);
  });

  it('danh sách loại không có dòng thừa: mọi khoá/tiền tố loại đều còn khoá tương ứng trong seed.ts (khoá không có trong seed.ts thì phải còn luật ghi)', () => {
    const seeded = keysOf(SYSTEM_CONFIGS);
    const ruled = new Set([...SystemConfigService.writeRuleKeys(), ...adminConfigRuleKeys()]);
    for (const key of Object.keys(EXCLUDED_CONFIG_KEYS)) expect(seeded.includes(key) || ruled.has(key)).toBe(true);
    for (const prefix of Object.keys(EXCLUDED_CONFIG_PREFIXES)) expect(seeded.some((k) => k.startsWith(`${prefix}.`))).toBe(true);
  });

  it('tiền tố vừa được nạp vừa bị loại thì không có', () => {
    const overlap = REFERENCE_CONFIG_PREFIXES.filter((p) => p in EXCLUDED_CONFIG_PREFIXES);
    expect(overlap).toEqual([]);
  });

  it('không nạp tài khoản ngân hàng, họ khoá Gomdon (kể cả khoá thêm sau) và khoá đổi vỏ (không đụng cấu hình thanh toán hay phần đổi rác)', () => {
    const loaded = keysOf(selectReferenceConfigs(SYSTEM_CONFIGS));
    expect(loaded.filter((k) => /^(payment|refill)\./.test(k))).toEqual([]);
    expect(loaded.filter((k) => k.startsWith('shipping.gomdon.'))).toEqual([]);
    expect(classifyConfigKey('shipping.gomdon.mot_khoa_moi')).toBe('excluded');
    expect(classifyConfigKey('shipping.eta_min_days')).toBe('reference');
  });

  it('không nạp phí ship: để trống thì go-live:check WARN (db.shipping_rates) buộc chủ shop xác nhận', () => {
    const loaded = keysOf(selectReferenceConfigs(SYSTEM_CONFIGS));
    expect(loaded).not.toContain('shipping.free_threshold');
    expect(loaded).not.toContain('shipping.flat_fee_below_threshold');
  });

  // Danh sách chốt: khoá mới của seed.ts (hay khoá bổ sung) làm test này đỏ để người thêm phải quyết định nạp hay loại,
  // rồi sửa danh sách ở đây cùng commit. Đừng cập nhật danh sách mà không xem khoá mới có nhạy cảm không.
  it('danh sách khoá nạp mặc định lên DB thật khớp danh sách đã duyệt', () => {
    expect(keysOf(selectReferenceConfigs(SYSTEM_CONFIGS)).sort()).toEqual(APPROVED_LOADED_KEYS);
  });

  it('khoá có luật ghi mà không được nạp thì vô hình ở tab Cấu hình: mỗi khoá phải được nạp hoặc bị loại có lý do', () => {
    const loaded = new Set(keysOf(selectReferenceConfigs(SYSTEM_CONFIGS)));
    const business = new Set(keysOf(selectBusinessConfigs(SYSTEM_CONFIGS)));
    const ruled = [...new Set([...SystemConfigService.writeRuleKeys(), ...adminConfigRuleKeys()])];
    const invisible = ruled.filter((k) => !loaded.has(k) && !business.has(k) && classifyConfigKey(k) !== 'excluded');
    const message = invisible.length
      ? `Khoá có luật ghi nhưng không được nạp lên DB thật nên chủ shop không thấy ở tab Cấu hình: ${invisible.join(', ')}. Sửa: thêm vào EXTRA_CONFIGS (config-selection.ts) với giá trị mặc định trong mã, hoặc EXCLUDED_CONFIG_KEYS kèm lý do.`
      : '';
    expect({ message, invisible }).toEqual({ message: '', invisible: [] });
  });

  it('tám khoá legal.* được nạp với giá trị rỗng, bằng mặc định trong mã (LegalConfigController trả null thì web dùng bản nháp), để admin có chỗ dán nội dung đã duyệt', () => {
    const legal = selectReferenceConfigs(SYSTEM_CONFIGS).filter((c) => c.key.startsWith('legal.') && c.key !== 'legal.bct_badge_image_enabled');
    expect(legal.map((c) => c.key).sort()).toEqual(['legal.bao-mat', 'legal.dieu-khoan', 'legal.dieu-kien-cung-cap', 'legal.doi-tra', 'legal.gia', 'legal.khieu-nai', 'legal.thanh-toan', 'legal.van-chuyen']);
    for (const c of legal) expect(c.value).toBe('');
  });

  it('cờ legal.bct_badge_image_enabled được nạp mặc định TẮT', () => {
    expect(selectReferenceConfigs(SYSTEM_CONFIGS).find((c) => c.key === 'legal.bct_badge_image_enabled')?.value).toBe(false);
  });

  it('danh sách khoá giá trị kinh doanh (chỉ nạp có cờ) khớp danh sách đã duyệt, và không lẫn vào phần nạp mặc định', () => {
    expect(keysOf(selectBusinessConfigs(SYSTEM_CONFIGS)).sort()).toEqual(APPROVED_BUSINESS_KEYS);
    const loaded = new Set(keysOf(selectReferenceConfigs(SYSTEM_CONFIGS)));
    expect(APPROVED_BUSINESS_KEYS.filter((k) => loaded.has(k))).toEqual([]);
  });

  it('mọi khoá giá trị kinh doanh còn trong seed.ts và có lý do ghi kèm hai giá trị so sánh', () => {
    const seeded = keysOf(SYSTEM_CONFIGS);
    for (const [key, reason] of Object.entries(BUSINESS_CONFIG_KEYS)) {
      expect(seeded).toContain(key);
      expect(reason).toMatch(/mã mặc định .*seed /);
    }
  });

  it('freeship theo hạng: mọi hạng trong shipping.tier_freeship_overrides là hạng có thật trong TIERS, và khoá này đi cùng TIERS ở nhóm chỉ nạp có cờ', () => {
    const overrides = SYSTEM_CONFIGS.find((c) => c.key === 'shipping.tier_freeship_overrides')!.value as Record<string, number>;
    const tierIds = TIERS.map((t) => t.id);
    expect(Object.keys(overrides).filter((tier) => !tierIds.includes(tier))).toEqual([]);
    expect(keysOf(selectBusinessConfigs(SYSTEM_CONFIGS))).toContain('shipping.tier_freeship_overrides');
    expect(keysOf(selectReferenceConfigs(SYSTEM_CONFIGS))).not.toContain('shipping.tier_freeship_overrides');
  });

  it('khoá bổ sung không trùng khoá của seed.ts và không có hai dòng cùng khoá', () => {
    const seeded = new Set(keysOf(SYSTEM_CONFIGS));
    const extras = keysOf(EXTRA_CONFIGS);
    expect(extras.filter((k) => seeded.has(k))).toEqual([]);
    expect(new Set(extras).size).toBe(extras.length);
    for (const key of extras) expect(classifyConfigKey(key)).toBe('reference');
  });

  it.each(EXTRA_CONFIGS.map((c) => [c.key, c] as const))('%s: giá trị nạp bằng mặc định đang nằm trong mã', (_key, extra) => {
    const source = readFileSync(join(API_ROOT, extra.fallbackSource.file), 'utf-8');
    expect(source).toContain(extra.fallbackSource.text);
  });

  it('dòng nạp không còn cờ createOnly lẫn chú thích nguồn (cột SystemConfig không có hai trường này)', () => {
    for (const row of selectReferenceConfigs(SYSTEM_CONFIGS).filter((r) => EXTRA_CONFIGS.some((e) => e.key === r.key))) {
      expect(row).not.toHaveProperty('fallbackSource');
    }
  });

  // Dòng nạp lên DB thật là dòng admin sửa tiếp: khoá có JSON/mảng/số tiền mà chưa có luật ghi thì gõ nhầm đơn vị là "đã lưu", hệ thống chạy sai.
  it('mọi khoá bổ sung và khoá giá trị kinh doanh đều có luật ghi, và giá trị nạp tự nó hợp lệ với luật đó', async () => {
    const tx = {
      systemConfig: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const prisma = { systemConfig: tx.systemConfig, $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(tx)) } as unknown as PrismaService;
    const service = new SystemConfigService(prisma);
    const rows = [...selectBusinessConfigs(SYSTEM_CONFIGS), ...selectReferenceConfigs(SYSTEM_CONFIGS).filter((r) => EXTRA_CONFIGS.some((e) => e.key === r.key))];
    expect(rows.map((r) => r.key).filter((k) => !SystemConfigService.hasWriteRule(k))).toEqual([]);
    for (const row of rows) await expect(service.set(row.key, row.value as object, 'admin-it')).resolves.toBeUndefined();
  });

  // U3-B03: admin đổi bậc thưởng quý qua tab Cấu hình, nên dòng phải có sẵn với đúng bảng mặc định đang cứng trong DealerService.
  describe('dealer.quarterly_bonus_tiers (U3-B03)', () => {
    const KEY = 'dealer.quarterly_bonus_tiers';
    const row = () => SYSTEM_CONFIGS.find((c) => c.key === KEY)!;

    it('được nạp mặc định, không ghi đè giá trị admin đã đổi (createOnly), mô tả nói rõ phạm vi hiệu lực', () => {
      expect(classifyConfigKey(KEY)).toBe('reference');
      expect(keysOf(selectReferenceConfigs(SYSTEM_CONFIGS))).toContain(KEY);
      expect(row().createOnly).toBe(true);
      expect(row().description).toMatch(/CHƯA trả thưởng/);
      expect(row().description).toMatch(/dealer_quarter_bonus_tiers/);
    });

    it('giá trị nạp bằng bảng mặc định DealerService dùng khi DB chưa có dòng, và qua luật ghi', async () => {
      const prisma = {} as PrismaService;
      const dealer = new DealerService(prisma, { get: async <T>(_k: string, fb?: T) => fb as T } as unknown as SystemConfigService);
      const fallback = await (dealer as unknown as { bonusTiers(): Promise<unknown> }).bonusTiers();
      expect(row().value).toEqual(fallback);
      const tx = {
        systemConfig: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
        systemConfigHistory: { create: jest.fn().mockResolvedValue({}) },
        $queryRaw: jest.fn().mockResolvedValue([]),
      };
      const service = new SystemConfigService({ $transaction: jest.fn().mockImplementation((cb: (t: unknown) => unknown) => cb(tx)) } as unknown as PrismaService);
      await expect(service.set(KEY, row().value as object, 'admin-it')).resolves.toBeUndefined();
    });
  });
});
