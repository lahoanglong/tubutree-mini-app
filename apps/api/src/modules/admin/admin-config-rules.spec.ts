import { BadRequestException } from '@nestjs/common';
import { configPartnerKeys, hasAdminConfigRule, validateAdminConfigValue } from './admin-config-rules';

const ok = (key: string, value: unknown) => expect(() => validateAdminConfigValue(key, value)).not.toThrow();
const bad = (key: string, value: unknown) => expect(() => validateAdminConfigValue(key, value)).toThrow(BadRequestException);
/** Cặp min/max: `partner` là giá trị đang lưu của khoá đối ứng trong cặp; undefined = khoá đó chưa có dòng. */
const pairCheck = (min: string, max: string) => (k: string, n: unknown, partner?: unknown) => () =>
  validateAdminConfigValue(k, n, partner === undefined ? undefined : { [k === min ? max : min]: partner });

/**
 * Các form cấu hình mới (Gomdon, tích điểm) ghi qua PUT /admin/config chung. SystemConfigService.set chỉ
 * giữ KIỂU dữ liệu; phía đọc thì lặng lẽ quay về mặc định khi giá trị sai (loyalty.getCheckInPointsTable,
 * positiveConfig) — admin bấm Lưu thấy "đã lưu" mà hệ thống vẫn chạy số cũ. Chặn ngay lúc ghi, báo rõ.
 */
describe('validateAdminConfigValue', () => {
  // C-054 (A1-032): admin tưởng đã tắt COD / đặt trần COD mà không code nào đọc khoá → chặn ghi và nói rõ.
  it.each(['payment.cod_max_amount', 'payment.enabled_methods', 'loyalty.welcome_voucher_amount', 'rbac.admin_phones'])(
    'khoá chết %s: từ chối ghi, thông báo nêu rõ không có tác dụng',
    (key) => {
      expect(() => validateAdminConfigValue(key, 1)).toThrow(BadRequestException);
      expect(() => validateAdminConfigValue(key, 1)).toThrow(/không còn được hệ thống đọc/);
    },
  );

  it('theme.seasonal (w57-01): chỉ "none", "christmas", "tet"; sai chữ hoa, kiểu hay giá trị lạ bị chặn', () => {
    for (const v of ['none', 'christmas', 'tet']) ok('theme.seasonal', v);
    for (const v of ['Christmas', 'halloween', '', true, 1, null, ['christmas']]) bad('theme.seasonal', v);
    expect(() => validateAdminConfigValue('theme.seasonal', 'xmas')).toThrow(/"none", "christmas", "tet"/);
  });

  it('khoá thay thế đang sống vẫn ghi được (voucher.welcome_amount)', () => {
    ok('voucher.welcome_amount', 50000);
  });

  it('loyalty.checkin_points: đúng 7 số nguyên 0..100.000', () => {
    ok('loyalty.checkin_points', [1000, 1000, 1000, 1000, 1000, 1000, 2000]);
    ok('loyalty.checkin_points', [0, 0, 0, 0, 0, 0, 100_000]);
    bad('loyalty.checkin_points', [1, 1, 1, 1, 1, 1]);
    bad('loyalty.checkin_points', [1, 1, 1, 1, 1, 1, 1, 1]);
    bad('loyalty.checkin_points', [1, 1, 1, 1, 1, 1, 100_001]);
    bad('loyalty.checkin_points', [1, 1, 1, 1, 1, 1, -1]);
    bad('loyalty.checkin_points', [1, 1, 1, 1, 1, 1, 1.5]);
    bad('loyalty.checkin_points', '1,1,1,1,1,1,2');
  });

  it('cổng đồng ý tin khuyến mãi (TB-07): chỉ nhận boolean (máy chủ đọc đúng true, "true"/1 sẽ lặng lẽ thành tắt)', () => {
    ok('notify.review_notice_enabled', true);
    bad('notify.review_notice_enabled', 'true');
    ok('notify.cards_enabled', true);
    ok('notify.cards_enabled', false);
    bad('notify.cards_enabled', 'true');
    ok('notify.promo_require_confirmed_enabled', true);
    ok('notify.promo_require_confirmed_enabled', false);
    bad('notify.promo_require_confirmed_enabled', 'true');
    bad('notify.promo_require_confirmed_enabled', 1);
  });

  it('công tắc boolean: shipping.gomdon.recycling_enabled, loyalty.pos_credit_enabled', () => {
    ok('shipping.gomdon.recycling_enabled', true);
    ok('loyalty.pos_credit_enabled', false);
    bad('shipping.gomdon.recycling_enabled', 'true');
    bad('loyalty.pos_credit_enabled', 1);
  });

  it('cờ web.guest_cart_enabled và web.guest_checkout_enabled: chỉ nhận boolean (máy chủ đọc đúng true, chuỗi "true" sẽ lặng lẽ thành tắt)', () => {
    for (const key of ['web.guest_cart_enabled', 'web.guest_cart_reminder_enabled', 'web.guest_reorder_enabled', 'web.guest_order_cancel_enabled', 'web.guest_checkout_enabled', 'web.nav_unified_back_enabled']) {
      expect(hasAdminConfigRule(key)).toBe(true);
      ok(key, true);
      ok(key, false);
      bad(key, 'true');
      bad(key, 1);
      bad(key, null);
    }
  });

  it('cờ checkout.bank_transfer_paused: ghi được khi chưa có dòng DB, chỉ nhận boolean', () => {
    expect(hasAdminConfigRule('checkout.bank_transfer_paused')).toBe(true);
    ok('checkout.bank_transfer_paused', true);
    ok('checkout.bank_transfer_paused', false);
    bad('checkout.bank_transfer_paused', 'true');
    bad('checkout.bank_transfer_paused', 1);
    bad('checkout.bank_transfer_paused', null);
  });

  it('cờ auth.login_zalo_first (w299): ghi được khi chưa có dòng DB, chỉ nhận boolean (web đọc đúng true)', () => {
    expect(hasAdminConfigRule('auth.login_zalo_first')).toBe(true);
    ok('auth.login_zalo_first', true);
    ok('auth.login_zalo_first', false);
    bad('auth.login_zalo_first', 'true');
    bad('auth.login_zalo_first', 1);
    bad('auth.login_zalo_first', null);
  });

  it('cờ auth.zalo_link_public (w80-01): ghi được khi chưa có dòng DB, chỉ nhận boolean (web đọc đúng true)', () => {
    expect(hasAdminConfigRule('auth.zalo_link_public')).toBe(true);
    ok('auth.zalo_link_public', true);
    ok('auth.zalo_link_public', false);
    bad('auth.zalo_link_public', 'true');
    bad('auth.zalo_link_public', 1);
    bad('auth.zalo_link_public', null);
  });

  it('auth.zalo_link_tester_ids (w81-03): ghi được khi chưa có dòng DB; danh sách mã tài khoản (chữ, số, _ -), tối đa 50, không trùng', () => {
    expect(hasAdminConfigRule('auth.zalo_link_tester_ids')).toBe(true);
    ok('auth.zalo_link_tester_ids', []);
    ok('auth.zalo_link_tester_ids', ['cmh8x2k9p0001qz7l3v5a1b2c', 'u-mail_2']);
    for (const v of ['cmh8x2k9p0001', null, true, {}, [1], [''], [' cmh8x2k9p0001'], ['a b'], ['a,b'], ['u1', 'u1'], ['x'.repeat(65)]]) {
      bad('auth.zalo_link_tester_ids', v);
    }
    bad('auth.zalo_link_tester_ids', Array.from({ length: 51 }, (_, i) => `u${i}`));
  });

  it('brands.follow_voucher_codes (W193): bảng { slug nhãn: mã }, ghi được khi chưa có dòng DB, sai dạng bị chặn', () => {
    expect(hasAdminConfigRule('brands.follow_voucher_codes')).toBe(true);
    ok('brands.follow_voucher_codes', {});
    ok('brands.follow_voucher_codes', { visante: 'VISANTE10', 'thuong-hieu-2': 'TH_2-A' });
    for (const v of [null, [], 'VISANTE10', 5, { Visante: 'VISANTE10' }, { 'a b': 'ABC' }, { visante: 5 }, { visante: 'ab' }, { visante: 'có dấu' }, { visante: 'x'.repeat(41) }, { visante: ' ABC' }]) {
      bad('brands.follow_voucher_codes', v);
    }
    bad('brands.follow_voucher_codes', Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`n${i}`, 'ABC'])));
  });

  it('cờ loyalty.goodwill_oa_enabled (w81-06): ghi được khi chưa có dòng DB, chỉ nhận boolean', () => {
    expect(hasAdminConfigRule('loyalty.goodwill_oa_enabled')).toBe(true);
    ok('loyalty.goodwill_oa_enabled', true);
    ok('loyalty.goodwill_oa_enabled', false);
    bad('loyalty.goodwill_oa_enabled', 'false');
    bad('loyalty.goodwill_oa_enabled', 0);
    bad('loyalty.goodwill_oa_enabled', null);
  });

  it('cờ loyalty.marketplace_claim_guest_enabled (R62b): ghi được khi chưa có dòng DB, chỉ nhận boolean', () => {
    expect(hasAdminConfigRule('loyalty.marketplace_claim_guest_enabled')).toBe(true);
    ok('loyalty.marketplace_claim_guest_enabled', true);
    ok('loyalty.marketplace_claim_guest_enabled', false);
    bad('loyalty.marketplace_claim_guest_enabled', 'false');
    bad('loyalty.marketplace_claim_guest_enabled', null);
  });

  it('cờ loyalty.marketplace_claim_guest_masked_photo_enabled (R66): ghi được khi chưa có dòng DB, chỉ nhận boolean', () => {
    expect(hasAdminConfigRule('loyalty.marketplace_claim_guest_masked_photo_enabled')).toBe(true);
    ok('loyalty.marketplace_claim_guest_masked_photo_enabled', true);
    ok('loyalty.marketplace_claim_guest_masked_photo_enabled', false);
    bad('loyalty.marketplace_claim_guest_masked_photo_enabled', 'true');
    bad('loyalty.marketplace_claim_guest_masked_photo_enabled', null);
  });

  it('trần POS: số nguyên dương trong biên', () => {
    ok('loyalty.pos_max_order_total', 5_000_000);
    bad('loyalty.pos_max_order_total', 0);
    bad('loyalty.pos_max_order_total', 999);
    bad('loyalty.pos_max_order_total', 2_000_000_000);
    ok('loyalty.pos_staff_daily_points_cap', 3_000_000);
    bad('loyalty.pos_staff_daily_points_cap', 0);
    bad('loyalty.pos_member_daily_points_cap', 10.5);
    ok('loyalty.pos_member_daily_points_cap', 1_000_000);
    ok('loyalty.pos_staff_daily_points_cap', 1_000_000_000);
    bad('loyalty.pos_staff_daily_points_cap', 1_000_000_001);
  });

  // Cron huỷ đơn quá hạn thanh toán kẹp giá trị ngoài biên về 1/720 hoặc 24 — chặn lúc ghi để admin không thấy
  // "đã lưu" một con số mà cron không chạy theo.
  it('orders.pending_payment_ttl_hours: số nguyên 1..720 giờ', () => {
    ok('orders.pending_payment_ttl_hours', 24);
    ok('orders.pending_payment_ttl_hours', 1);
    ok('orders.pending_payment_ttl_hours', 720);
    bad('orders.pending_payment_ttl_hours', 0);
    bad('orders.pending_payment_ttl_hours', 721);
    bad('orders.pending_payment_ttl_hours', 1.5);
    bad('orders.pending_payment_ttl_hours', '24');
  });

  it('shipping.gomdon.config: kho + cân nặng mặc định hợp lệ', () => {
    ok('shipping.gomdon.config', {
      defaultWarehouse: { name: 'Kho', phone: '0900000000', address: '1 A', ward: 'P1', district: '', province: 'HCM' },
      defaultWeightFallback: 500,
    });
    bad('shipping.gomdon.config', { defaultWeightFallback: 0 });
    bad('shipping.gomdon.config', { defaultWeightFallback: 500.5 });
    bad('shipping.gomdon.config', { defaultWeightFallback: 200_000 });
    bad('shipping.gomdon.config', { defaultWarehouse: { name: '', phone: '0900000000', address: 'a', ward: 'w', province: 'p' } });
    bad('shipping.gomdon.config', { defaultWarehouse: { name: 'Kho', phone: 'abc', address: 'a', ward: 'w', province: 'p' } });
    bad('shipping.gomdon.config', 'x');
  });

  it('voucher.* dạng số phải là số nguyên (đồng/ngày); khoảng do SystemConfigService kiểm', () => {
    for (const k of ['voucher.welcome_amount', 'voucher.welcome_min_order', 'voucher.birthday_amount', 'voucher.winback_amount', 'voucher.winback_days']) {
      ok(k, 30000);
      bad(k, 30000.5);
      bad(k, '30000');
    }
  });

  it('voucher.milestones: mảng mốc {spend>0, reward>0} số nguyên, không trùng spend, ≤ 10 mốc', () => {
    ok('voucher.milestones', [{ spend: 1_000_000, reward: 30_000 }, { spend: 3_000_000, reward: 100_000 }]);
    ok('voucher.milestones', []);
    bad('voucher.milestones', { spend: 1, reward: 1 });
    bad('voucher.milestones', [{ spend: 0, reward: 30_000 }]);
    bad('voucher.milestones', [{ spend: 1_000_000, reward: 0 }]);
    bad('voucher.milestones', [{ spend: 1_000_000, reward: -5 }]);
    bad('voucher.milestones', [{ spend: 1_000_000.5, reward: 30_000 }]);
    bad('voucher.milestones', [{ spend: '1000000', reward: 30_000 }]);
    bad('voucher.milestones', [{ spend: 1_000_000 }]);
    bad('voucher.milestones', [{ spend: 1_000_000, reward: 1 }, { spend: 1_000_000, reward: 2 }]);
    bad('voucher.milestones', Array.from({ length: 11 }, (_, i) => ({ spend: (i + 1) * 1000, reward: 1000 })));
    // Thưởng vượt mốc chi tiêu = lỗ mỗi lần cấp → nhiều khả năng nhầm cột.
    bad('voucher.milestones', [{ spend: 30_000, reward: 1_000_000 }]);
  });

  // toShippingEta âm thầm ẩn dòng giao dự kiến khi max < min nên admin thấy "đã lưu" mà app không hiện gì.
  it('ETA giao hàng: max không nhỏ hơn min hiện có; khoá đối ứng chưa đặt (null) thì bỏ qua', () => {
    const v = pairCheck('shipping.eta_min_days', 'shipping.eta_max_days');
    expect(v('shipping.eta_max_days', 4, 2)).not.toThrow();
    expect(v('shipping.eta_max_days', 2, 2)).not.toThrow();
    expect(v('shipping.eta_max_days', 1, 2)).toThrow(BadRequestException);
    expect(v('shipping.eta_max_days', 1, null)).not.toThrow();
    expect(v('shipping.eta_max_days', 1, undefined)).not.toThrow();
    expect(v('shipping.eta_min_days', 2, 4)).not.toThrow();
    expect(v('shipping.eta_min_days', 5, 4)).toThrow(BadRequestException);
    expect(v('shipping.eta_min_days', 5, 4)).toThrow(/shipping\.eta_max_days/);
    expect(v('shipping.eta_min_days', 3.5, null)).toThrow(BadRequestException);
    expect(v('shipping.eta_min_days', null, 4)).not.toThrow();
    expect(v('shipping.eta_max_days', null, 2)).not.toThrow();
  });

  // R4-ADMIN-8: cron nhắc giỏ bỏ quên lấy giỏ có updatedAt trong [now − max, now − min] mỗi giờ — min ≥ max là khoảng rỗng,
  // không giỏ nào được nhắc mà admin vẫn thấy "đã lưu". Khoá đối ứng chưa có dòng thì so với mặc định cron đang dùng (6/72).
  it('nhắc giỏ bỏ quên: max phải lớn hơn min hiện có (ít nhất 1 giờ); chưa có dòng thì so với mặc định 6/72', () => {
    const MIN = 'remarketing.cart_abandon_min_hours';
    const MAX = 'remarketing.cart_abandon_max_hours';
    const v = pairCheck(MIN, MAX);
    expect(configPartnerKeys(MIN)).toEqual([MAX]);
    expect(configPartnerKeys(MAX)).toContain(MIN);
    expect(v(MAX, 72, 6)).not.toThrow();
    expect(v(MAX, 7, 6)).not.toThrow();
    expect(v(MAX, 6, 6)).toThrow(BadRequestException);
    expect(v(MAX, 6, 72)).toThrow(/remarketing\.cart_abandon_min_hours/);
    expect(v(MIN, 72, 72)).toThrow(BadRequestException);
    expect(v(MIN, 72, 6)).toThrow(/remarketing\.cart_abandon_max_hours/);
    expect(v(MIN, 12, 72)).not.toThrow();
    expect(v(MIN, 72, undefined)).toThrow(/72/);
    expect(v(MIN, 71, undefined)).not.toThrow();
    expect(v(MAX, 6, null)).toThrow(BadRequestException);
    expect(v(MAX, 7, undefined)).not.toThrow();
    expect(v(MIN, 1.5, 72)).toThrow(BadRequestException);
  });

  // Hàng đợi nhắc giỏ an toàn chỉ gửi giỏ không đổi trong [min_hours, cart_abandon_max_hours]: min ≥ max là khoảng rỗng, hàng đợi im lặng.
  it('nhắc giỏ an toàn: cart_recovery_min_hours phải nhỏ hơn cart_abandon_max_hours (hiện có hoặc mặc định 72), max kiểm cả hai khoá min', () => {
    const REC_MIN = 'remarketing.cart_recovery_min_hours';
    const OLD_MIN = 'remarketing.cart_abandon_min_hours';
    const MAX = 'remarketing.cart_abandon_max_hours';
    const v = (k: string, n: unknown, partners?: Record<string, unknown>) => () => validateAdminConfigValue(k, n, partners);
    expect(configPartnerKeys(REC_MIN)).toEqual([MAX]);
    expect(configPartnerKeys(MAX).sort()).toEqual([OLD_MIN, REC_MIN].sort());
    expect(v(REC_MIN, 4, { [MAX]: 72 })).not.toThrow();
    expect(v(REC_MIN, 24, { [MAX]: 24 })).toThrow(/remarketing\.cart_abandon_max_hours/);
    expect(v(REC_MIN, 30, { [MAX]: 24 })).toThrow(BadRequestException);
    expect(v(REC_MIN, 72, {})).toThrow(/72/);
    expect(v(REC_MIN, 71)).not.toThrow();
    expect(v(REC_MIN, 2.5, { [MAX]: 72 })).toThrow(BadRequestException);
    expect(v(MAX, 12, { [OLD_MIN]: 6, [REC_MIN]: 4 })).not.toThrow();
    expect(v(MAX, 4, { [OLD_MIN]: 2, [REC_MIN]: 4 })).toThrow(/remarketing\.cart_recovery_min_hours/);
    expect(v(MAX, 3, { [OLD_MIN]: 2 })).toThrow(/remarketing\.cart_recovery_min_hours/);
    expect(v(MAX, 5, { [OLD_MIN]: 6, [REC_MIN]: 1 })).toThrow(/remarketing\.cart_abandon_min_hours/);
  });

  // R4-ADMIN-11: giá flash phải giảm ít nhất min% và không quá max% — min > max thì không thêm được món nào.
  it('flash sale: max_discount_pct không nhỏ hơn min_discount_pct (phân số); chưa có dòng thì so với mặc định 0/0,9', () => {
    const MIN = 'flashsale.min_discount_pct';
    const MAX = 'flashsale.max_discount_pct';
    const v = pairCheck(MIN, MAX);
    expect(configPartnerKeys(MAX)).toEqual([MIN]);
    expect(v(MAX, 0.9, 0)).not.toThrow();
    expect(v(MAX, 0.5, 0.5)).not.toThrow();
    expect(v(MAX, 0.3, 0.5)).toThrow(/flashsale\.min_discount_pct/);
    expect(v(MIN, 0.95, 0.9)).toThrow(/flashsale\.max_discount_pct/);
    expect(v(MIN, 0.95, undefined)).toThrow(BadRequestException);
    expect(v(MIN, 0.2, undefined)).not.toThrow();
    expect(v(MAX, 0.95, undefined)).not.toThrow();
  });

  it('trần mã nhân viên tạo: % là số nguyên 1–100, số tiền là số nguyên ≥ 1.000đ', () => {
    const v = (k: string, n: unknown) => () => validateAdminConfigValue(k, n);
    expect(v('coupon.staff_max_percent', 50)).not.toThrow();
    expect(v('coupon.staff_max_percent', 0)).toThrow(/coupon\.staff_max_percent/);
    expect(v('coupon.staff_max_percent', 101)).toThrow(BadRequestException);
    expect(v('coupon.staff_max_percent', 0.5)).toThrow(BadRequestException);
    expect(v('coupon.staff_max_amount_vnd', 200_000)).not.toThrow();
    expect(v('coupon.staff_max_amount_vnd', 500)).toThrow(/coupon\.staff_max_amount_vnd/);
    expect(v('coupon.staff_max_amount_vnd', '200000')).toThrow(BadRequestException);
    expect(v('coupon.staff_daily_budget_vnd', 30_000_000)).not.toThrow();
    expect(v('coupon.staff_daily_budget_vnd', 0)).not.toThrow();
    expect(v('coupon.staff_daily_budget_vnd', 1_000_000_001)).toThrow(/coupon\.staff_daily_budget_vnd/);
    expect(v('coupon.staff_daily_budget_vnd', -1)).toThrow(BadRequestException);
    expect(v('coupon.staff_max_usage', 1000)).not.toThrow();
    expect(v('coupon.staff_max_usage', 0)).toThrow(/coupon\.staff_max_usage/);
    expect(v('coupon.staff_max_usage', 1.5)).toThrow(BadRequestException);
  });

  it('khoá khác: không can thiệp (SystemConfigService tự giữ kiểu/khoảng)', () => {
    ok('shipping.free_threshold', 200000);
    ok('misc.anything', { a: 1 });
  });

  it('cờ packing.photos_enabled (TB-25): chỉ nhận boolean', () => {
    expect(hasAdminConfigRule('packing.photos_enabled')).toBe(true);
    ok('packing.photos_enabled', true);
    ok('packing.photos_enabled', false);
    bad('packing.photos_enabled', 'true');
    bad('packing.photos_enabled', 1);
  });
});

describe('chống tự mời ở thưởng đơn thứ hai (referral.order2_*)', () => {
  it('cờ chỉ nhận boolean (chuỗi "true" sẽ lặng lẽ thành tắt)', () => {
    for (const v of [true, false]) ok('referral.guest_invite_enabled', v);
    for (const v of ['true', 1, null]) bad('referral.guest_invite_enabled', v);
    for (const v of [true, false]) ok('referral.order2_guard_enabled', v);
    for (const v of ['true', 1, null]) bad('referral.order2_guard_enabled', v);
  });

  it('trần tháng là số nguyên 0..1.000 (0 = không giới hạn)', () => {
    for (const v of [0, 1, 1_000]) ok('referral.order2_monthly_cap', v);
    for (const v of [-1, 1.5, 1_001, '5', null]) bad('referral.order2_monthly_cap', v);
  });
});

describe('growth.referral_voucher_code (voucher giới thiệu vào ví cả hai bên)', () => {
  const KEY = 'growth.referral_voucher_code';

  it('có luật lưu', () => {
    expect(hasAdminConfigRule(KEY)).toBe(true);
  });

  it('rỗng (tắt), khoảng trắng và mã 3–40 ký tự chữ, số, _ - được lưu', () => {
    for (const v of ['', '   ', 'BANBE', 'ban-be_12', 'abc', 'a'.repeat(40)]) expect(() => validateAdminConfigValue(KEY, v)).not.toThrow();
  });

  it('mã sai khuôn hoặc không phải chuỗi bị chặn lúc lưu (không để "đã lưu" mà thưởng lặng lẽ bỏ voucher)', () => {
    for (const v of ['ab', 'a'.repeat(41), 'BAN BE', 'MÃ-BẠN', 'a/b', 5, true, null, {}, ['BANBE']]) {
      expect(() => validateAdminConfigValue(KEY, v)).toThrow(BadRequestException);
    }
  });
});
