import { BadRequestException } from '@nestjs/common';
import { PACKING_PHOTOS_ENABLED_KEY } from '../system-config/packing-photos';
import { MAX_TTL_HOURS, MIN_TTL_HOURS, PENDING_PAYMENT_TTL_KEY } from '../orders/pending-payment-expiry.cron';
import { FLASH_HOLD_MINUTES_KEY, MAX_FLASH_HOLD_MINUTES, MIN_FLASH_HOLD_MINUTES } from '../orders/pending-payment-ttl';
import { FLASH_ADMISSION_CAP_KEY, FLASH_ADMISSION_ENABLED_KEY, MAX_FLASH_ADMISSION_CAP } from '../flash-sale/flash-admission';
import { PARTNER_TRANSFER_ENABLED_KEY, PARTNER_TRANSFER_SLUGS_KEY, PARTNER_TRANSFER_SUPPORTED_SLUGS } from '../checkout/partner-transfer';
import { BANK_TRANSFER_PAUSED_KEY } from '../checkout/bank-transfer-pause';
import { ORDERING_PAUSED_KEY } from '../checkout/ordering-pause';
import { linkError } from '../catalog/marketplace-links/marketplace-links.core';
import { STAFF_PERMISSIONS } from '../../common/staff-permissions';
import { QA_CUSTOMER_ANSWERS_KEY, QA_EXPERT_GROUPS_KEY } from '../feed/product-questions.service';
import { deadConfigKeyReason } from '../system-config/dead-config-keys';
import {
  CART_ABANDON_DEFAULT_MAX_HOURS,
  CART_ABANDON_DEFAULT_MIN_HOURS,
  CART_ABANDON_MAX_HOURS_KEY,
  CART_ABANDON_MIN_HOURS_KEY,
} from '../lifecycle/remarketing.service';
import {
  CART_RECOVERY_DEFAULT_MIN_HOURS,
  CART_RECOVERY_DEFAULT_SEND_END_HOUR,
  CART_RECOVERY_DEFAULT_SEND_START_HOUR,
  CART_RECOVERY_MIN_HOURS_KEY,
  CART_RECOVERY_SAFE_ENABLED_KEY,
  CART_RECOVERY_SEND_END_HOUR_KEY,
  CART_RECOVERY_SEND_START_HOUR_KEY,
} from '../lifecycle/cart-recovery-window';
import { FLASH_MAX_DISCOUNT_DEFAULT, FLASH_MAX_DISCOUNT_KEY } from '../flash-sale/flash-sale.service';
import {
  STAFF_COUPON_DAILY_BUDGET_KEY,
  STAFF_COUPON_MAX_AMOUNT_KEY,
  STAFF_COUPON_MAX_PERCENT_KEY,
  STAFF_COUPON_MAX_USAGE_KEY,
} from './coupon-input-rules';
import { MINI_ENABLED_KEY, MINI_NUMERIC_SETTINGS, miniGameFlagKey } from '../game/mini/game-mini.settings';
import { MINI_GAME_IDS, b2bGiftingTiersProblem, quantityTiersProblem } from '@tubutree/shared-types';
import { B2B_GIFTING_ENABLED_KEY, B2B_GIFTING_TIERS_KEY } from '../b2b-gifting/b2b-gifting-config';
import { DEFAULT_QUANTITY_TIERS_KEY } from '../pricing/quantity-tiers';
import { POPULAR_FALLBACK_MAX, SEARCH_POPULAR_FLAG, SEARCH_POPULAR_TERMS_KEY, isPopularCandidate } from '../catalog/search-popular.service';
import { SEARCH_FUZZY_FLAG } from '../catalog/search-fuzzy';
import { REFILL_REMINDER_ENABLED_KEY, REFILL_REMINDER_ZNS_KEY } from '../notifications/refill-reminder.rules';
import { PROMO_REQUIRE_CONFIRMED_KEY } from '../notifications/notification-categories';
import { SMART_REORDER_CYCLE_ENABLED_KEY } from '../notifications/refill-cycle';
import {
  REORDER_CYCLE_DAYS_MAX,
  REORDER_CYCLE_DAYS_MIN,
  REORDER_CYCLE_DISH_DAYS_KEY,
  REORDER_CYCLE_ENABLED_KEY,
  REORDER_CYCLE_FOOD_DAYS_KEY,
  REORDER_CYCLE_LAUNDRY_DAYS_KEY,
  REORDER_CYCLE_ZNS_KEY,
} from '../lifecycle/reorder-cycle.rules';
import { REFILL_SWAP_MAX_POINTS, REFILL_SWAP_POINTS_ENABLED_KEY, REFILL_SWAP_POINTS_KEY } from '../loyalty/refill-swap-reward.rules';
import { REPURCHASE_DUE_CARD_ENABLED_KEY, REPURCHASE_DUE_REPEAT_ONLY_KEY } from '../orders/repurchase-due.rules';
import { MOBILE_MINIAPP_REDIRECT_KEY } from '../system-config/mobile-miniapp-redirect';
import { LOGIN_ZALO_FIRST_KEY } from '../system-config/login-zalo-first';
import { MINIAPP_LIVE_KEY } from '../system-config/miniapp-live';
import { CHECKOUT_TRUST_STRIP_KEY } from '../system-config/checkout-trust-strip';
import { META_PIXEL_ID_KEY, META_PIXEL_ID_RE } from '../system-config/meta-pixel';
import { PHONE_LINK_ENABLED_KEY } from '../system-config/phone-link-enabled';
import { HOME_PERSONAL_FEED_ENABLED_KEY } from '../catalog/viewed-picks';
import { EVENT_WHEEL_ENTRY_KEY } from '../event-wheel/event-wheel.rules';
import { ZALO_LINK_PUBLIC_KEY, ZALO_LINK_TESTER_ID, ZALO_LINK_TESTER_IDS_KEY, ZALO_LINK_TESTER_IDS_MAX } from '../system-config/zalo-link-public';
import { CONFIG_CROSS_INVALIDATE_KEY } from '../system-config/config-invalidation-bus';
import { PAGE_FREEZE_ALERT_ENABLED_KEY } from '../analytics/vitals/page-freeze';
import {
  CAMPAIGN_ALERT_ENABLED_KEY,
  CAMPAIGN_ALERT_ORDER_DROP_PCT_KEY,
  CAMPAIGN_ALERT_ORDER_MIN_BASELINE_KEY,
  CAMPAIGN_ALERT_PAY_FAIL_PCT_KEY,
  CAMPAIGN_ALERT_PAY_MIN_SAMPLE_KEY,
  CAMPAIGN_ALERT_SERVER_ERRORS_KEY,
} from './campaign-alert';
import { GOODWILL_OA_ENABLED_KEY } from '../loyalty/goodwill-oa-switch';
import { MARKETPLACE_CLAIM_GUEST_ENABLED_KEY, MARKETPLACE_CLAIM_GUEST_MASKED_PHOTO_KEY } from '../external-points/external-claim.config';
import { SEASONAL_THEME_KEY, SEASONAL_THEMES } from '../system-config/seasonal-theme';
import {
  REFERRAL_FIRST_ORDER_MIN_KEY,
  REFERRAL_FIRST_ORDER_MIN_MAX,
  REFERRAL_FIRST_ORDER_POINTS_KEY,
  REFERRAL_FIRST_ORDER_POINTS_MAX,
  REFERRAL_MONTHLY_CAP_KEY,
  REFERRAL_SPINS_KEY,
  REFERRAL_SPINS_MAX,
  REFERRAL_VOUCHER_CODE_KEY,
  REFERRAL_VOUCHER_CODE_RE,
  REFERRAL_MONTHLY_CAP_MAX,
  REFERRAL_VIRAL_ENABLED_KEY,
  GUEST_INVITE_ENABLED_KEY,
} from '../referral/viral-config';
import { REFERRAL_ORDER2_GUARD_ENABLED_KEY, REFERRAL_ORDER2_MONTHLY_CAP_KEY, REFERRAL_ORDER2_MONTHLY_CAP_MAX } from '../referral/order2-config';

/**
 * Luật ghi cho những khoá có FORM riêng trong web admin (Gomdon, tích điểm). SystemConfigService.set
 * chỉ giữ đúng KIỂU dữ liệu cũ; phía đọc thì lặng lẽ quay về mặc định khi giá trị sai
 * (LoyaltyService.getCheckInPointsTable / positiveConfig, loadGomdonConfig) — admin thấy "đã lưu"
 * mà hệ thống vẫn chạy số cũ, không ai biết. Chặn ngay lúc ghi và nói rõ sai ở đâu.
 */

/** Trần 1 ô điểm danh — trùng CHECKIN_MAX_POINTS_PER_DAY ở loyalty.service.ts. */
const CHECKIN_MAX_POINTS = 100_000;
/** Trùng POS_ORDER_TOTAL_HARD_MAX (dto/loyalty-staff.dto.ts) và @Min(1000) của orderTotal. */
const POS_ORDER_TOTAL_MIN = 1000;
const POS_ORDER_TOTAL_MAX = 1_000_000_000;
// Giữ dưới INT4 (cột points là INTEGER): 1 tỷ điểm ≈ 50 tỷ đồng doanh thu quầy mỗi ngày, đã là không giới hạn thực tế.
const POS_POINTS_CAP_MAX = 1_000_000_000;
/** Cân nặng mặc định mỗi sản phẩm (gram) cho vận đơn Gomdon — 1g..50kg. */
const GOMDON_WEIGHT_MAX = 50_000;
const VN_PHONE = /^(0|\+84)\d{9,10}$/;

const fail = (key: string, msg: string) => new BadRequestException(`"${key}": ${msg}`);

/** Giá trị lạ được máy chủ đọc thành 'none' (public-config.ts): chặn lúc lưu để admin không thấy "đã lưu" mà Trang chủ vẫn như thường. */
function assertSeasonalTheme(key: string, v: unknown) {
  if (typeof v !== 'string' || !(SEASONAL_THEMES as readonly string[]).includes(v)) throw fail(key, `phải là một trong ${SEASONAL_THEMES.map((t) => `"${t}"`).join(', ')}.`);
}

function assertTiktokShopUrl(key: string, v: unknown) {
  if (v !== '' && (typeof v !== 'string' || linkError('tiktokshop', v))) throw fail(key, 'phải là link https của tiktok.com, hoặc để trống.');
}

function assertBoolean(key: string, v: unknown) {
  if (typeof v !== 'boolean') throw fail(key, 'phải là true/false.');
}

/** Nhóm việc STAFF được nhãn "Chuyên gia" ở Hỏi đáp: sai tên nhóm thì không ai được nhãn mà admin vẫn thấy "đã lưu". */
function assertQaExpertGroups(key: string, v: unknown) {
  if (!Array.isArray(v) || v.length > STAFF_PERMISSIONS.length) throw fail(key, `phải là danh sách tối đa ${STAFF_PERMISSIONS.length} nhóm.`);
  if (v.some((g) => typeof g !== 'string' || !(STAFF_PERMISSIONS as readonly string[]).includes(g))) throw fail(key, `mỗi nhóm phải là một trong ${STAFF_PERMISSIONS.join(', ')}.`);
  if (new Set(v).size !== v.length) throw fail(key, 'có nhóm bị lặp.');
}

/** Mã cho người theo dõi nhãn: `{ "<slug nhãn>": "<mã>" }`. Sai dạng thì bản tin lặng lẽ bỏ mã mà admin vẫn thấy "đã lưu": chặn lúc lưu. */
const FOLLOW_VOUCHER_MAX = 50;
function assertFollowVoucherCodes(key: string, v: unknown) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail(key, 'phải là bảng { "slug-nhãn": "MÃ" }.');
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length > FOLLOW_VOUCHER_MAX) throw fail(key, `tối đa ${FOLLOW_VOUCHER_MAX} nhãn.`);
  for (const [slug, code] of entries) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw fail(key, `slug nhãn "${slug}" không hợp lệ (chữ thường, số, gạch ngang).`);
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{3,40}$/.test(code)) throw fail(key, `mã của "${slug}" dài 3–40 ký tự, chỉ gồm chữ, số, _ và -.`);
  }
}

/** Từ khoá dự phòng của "Tìm phổ biến": cùng luật với lúc đọc (`isPopularCandidate`), để admin không lưu cụm mà máy chủ sẽ lặng lẽ bỏ. */
function assertPopularTerms(key: string, v: unknown) {
  if (!Array.isArray(v) || v.length > POPULAR_FALLBACK_MAX) throw fail(key, `phải là danh sách tối đa ${POPULAR_FALLBACK_MAX} cụm.`);
  for (const t of v) {
    if (typeof t !== 'string' || !isPopularCandidate(t.trim())) {
      throw fail(key, 'mỗi cụm 2–40 ký tự, không có @ hay dãy từ 6 chữ số.');
    }
  }
}

/** Mã sai dạng thì máy chủ không mở nút Zalo cho ai mà admin vẫn thấy "đã lưu": chặn lúc lưu. */
function assertZaloTesterIds(key: string, v: unknown) {
  if (!Array.isArray(v) || v.length > ZALO_LINK_TESTER_IDS_MAX) throw fail(key, `phải là danh sách tối đa ${ZALO_LINK_TESTER_IDS_MAX} mã tài khoản.`);
  if (v.some((id) => typeof id !== 'string' || !ZALO_LINK_TESTER_ID.test(id))) throw fail(key, 'mỗi mã tài khoản dài 1–64 ký tự, chỉ gồm chữ, số, _ và -.');
  if (new Set(v).size !== v.length) throw fail(key, 'có mã tài khoản bị lặp.');
}

/** Gian hàng máy chủ chưa tính được hạn trả tiền theo giờ giao sẽ bị bỏ qua lúc đọc: chặn lúc lưu để admin không thấy "đã lưu" mà khách vẫn bị chặn. */
function assertPartnerTransferSlugs(key: string, v: unknown) {
  if (!Array.isArray(v)) throw fail(key, 'phải là danh sách slug gian hàng.');
  if (v.some((s) => typeof s !== 'string' || !PARTNER_TRANSFER_SUPPORTED_SLUGS.includes(s))) {
    throw fail(key, `mỗi gian hàng phải là một trong ${PARTNER_TRANSFER_SUPPORTED_SLUGS.join(', ')}.`);
  }
  if (new Set(v).size !== v.length) throw fail(key, 'có gian hàng bị lặp.');
}

function assertIntInRange(key: string, v: unknown, min: number, max: number, unit: string) {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw fail(key, `phải là số nguyên ${min.toLocaleString('vi-VN')}–${max.toLocaleString('vi-VN')} ${unit}.`);
  }
}

function assertCheckinPoints(key: string, v: unknown) {
  const valid =
    Array.isArray(v) &&
    v.length === 7 &&
    v.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= CHECKIN_MAX_POINTS);
  if (!valid) throw fail(key, `cần đúng 7 số nguyên 0–${CHECKIN_MAX_POINTS} (điểm ngày 1 → ngày 7).`);
}

const WAREHOUSE_REQUIRED = ['name', 'phone', 'address', 'ward', 'province'] as const;

function assertGomdonConfig(key: string, v: unknown) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail(key, 'phải là object.');
  const cfg = v as { defaultWarehouse?: unknown; defaultWeightFallback?: unknown };
  if (cfg.defaultWeightFallback !== undefined) {
    assertIntInRange(`${key}.defaultWeightFallback`, cfg.defaultWeightFallback, 1, GOMDON_WEIGHT_MAX, 'gram');
  }
  if (cfg.defaultWarehouse !== undefined) {
    const wh = cfg.defaultWarehouse as Record<string, unknown> | null;
    if (!wh || typeof wh !== 'object' || Array.isArray(wh)) throw fail(`${key}.defaultWarehouse`, 'phải là object.');
    for (const f of WAREHOUSE_REQUIRED) {
      const s = wh[f];
      if (typeof s !== 'string' || !s.trim()) throw fail(`${key}.defaultWarehouse.${f}`, 'không được để trống.');
      if (s.length > 255) throw fail(`${key}.defaultWarehouse.${f}`, 'tối đa 255 ký tự.');
    }
    if (wh.district !== undefined && typeof wh.district !== 'string') {
      throw fail(`${key}.defaultWarehouse.district`, 'phải là chuỗi.');
    }
    if (!VN_PHONE.test(String(wh.phone).replace(/\s/g, ''))) {
      throw fail(`${key}.defaultWarehouse.phone`, 'SĐT kho không hợp lệ.');
    }
  }
}

const MILESTONES_MAX_COUNT = 10;
const MILESTONE_SPEND_MAX = 1_000_000_000;
const MILESTONE_REWARD_MAX = 10_000_000;

/** Khoảng của từng khoá voucher.* do SystemConfigService.RANGES giữ; ở đây chỉ chặn số lẻ (đồng/ngày là số nguyên). */
function assertInteger(key: string, v: unknown) {
  if (typeof v !== 'number' || !Number.isInteger(v)) throw fail(key, 'phải là số nguyên.');
}

/**
 * Cron milestoneVouchers chọn mốc CAO NHẤT đạt được: spend trùng nhau làm mốc nào thắng phụ thuộc thứ tự sort,
 * reward 0 vẫn tạo mã 0đ + thông báo, mảng sai cấu trúc thì cron ném lỗi và bị nuốt (cả đợt không cấp mã nào).
 */
function assertMilestones(key: string, v: unknown) {
  if (!Array.isArray(v)) throw fail(key, 'phải là mảng các mốc {"spend": đồng chi tiêu, "reward": đồng thưởng}.');
  if (v.length > MILESTONES_MAX_COUNT) throw fail(key, `tối đa ${MILESTONES_MAX_COUNT} mốc.`);
  const seen = new Set<number>();
  v.forEach((m, i) => {
    const at = `${key}[${i}]`;
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw fail(at, 'phải là object {"spend", "reward"}.');
    const { spend, reward } = m as { spend?: unknown; reward?: unknown };
    assertIntInRange(`${at}.spend`, spend, 1, MILESTONE_SPEND_MAX, 'đ');
    assertIntInRange(`${at}.reward`, reward, 1, MILESTONE_REWARD_MAX, 'đ');
    if ((reward as number) > (spend as number)) throw fail(at, 'thưởng không được lớn hơn mốc chi tiêu.');
    if (seen.has(spend as number)) throw fail(`${at}.spend`, 'trùng với một mốc khác.');
    seen.add(spend as number);
  });
}

/**
 * Cặp khoá min/max mà phía đọc lặng lẽ bỏ qua khi khoảng rỗng, nên admin thấy "đã lưu" mà hệ thống không chạy:
 * - ETA giao hàng: toShippingEta ẩn dòng "Giao dự kiến" khi max < min. Khoá đối ứng chưa đặt (null) thì chưa có gì để so.
 * - Nhắc giỏ bỏ quên: cron mỗi giờ lấy giỏ có updatedAt trong [now − max, now − min]; min ≥ max là khoảng rỗng, không giỏ
 *   nào được nhắc. Khoá đối ứng chưa có dòng thì cron đang chạy theo mặc định của nó, nên so với mặc định đó.
 */
const ETA_MIN_KEY = 'shipping.eta_min_days';
const ETA_MAX_KEY = 'shipping.eta_max_days';

type RangePair = {
  min: string;
  max: string;
  /** Đơn vị trong thông báo lỗi. */
  unit: string;
  /** Phân số (0–1): không bắt số nguyên, khoảng do SystemConfigService.RANGES giữ. */
  fraction?: boolean;
  /** max phải lớn hơn hẳn min (khoảng [min, max] không được chỉ là một điểm). */
  strict: boolean;
  /** null = "chưa đặt" là giá trị hợp lệ của khoá. */
  nullable: boolean;
  /** Giá trị phía đọc dùng khi khoá đối ứng chưa có dòng; không có = khi đó không so. */
  defaults?: { min: number; max: number };
};

const RANGE_PAIRS: RangePair[] = [
  { min: ETA_MIN_KEY, max: ETA_MAX_KEY, unit: 'số ngày', strict: false, nullable: true },
  {
    min: CART_ABANDON_MIN_HOURS_KEY,
    max: CART_ABANDON_MAX_HOURS_KEY,
    unit: 'số giờ',
    strict: true,
    nullable: false,
    defaults: { min: CART_ABANDON_DEFAULT_MIN_HOURS, max: CART_ABANDON_DEFAULT_MAX_HOURS },
  },
  // Hàng đợi nhắc giỏ an toàn chỉ nhận giỏ không đổi trong [min_hours, cart_abandon_max_hours]: min ≥ max thì hàng đợi rỗng.
  {
    min: CART_RECOVERY_MIN_HOURS_KEY,
    max: CART_ABANDON_MAX_HOURS_KEY,
    unit: 'số giờ',
    strict: true,
    nullable: false,
    defaults: { min: CART_RECOVERY_DEFAULT_MIN_HOURS, max: CART_ABANDON_DEFAULT_MAX_HOURS },
  },
  // Khung giờ gửi nhắc giỏ an toàn: giờ mở phải nhỏ hơn hẳn giờ đóng (không qua nửa đêm), không thì hàng đợi dừng gửi.
  {
    min: CART_RECOVERY_SEND_START_HOUR_KEY,
    max: CART_RECOVERY_SEND_END_HOUR_KEY,
    unit: 'giờ',
    strict: true,
    nullable: false,
    defaults: { min: CART_RECOVERY_DEFAULT_SEND_START_HOUR, max: CART_RECOVERY_DEFAULT_SEND_END_HOUR },
  },
  // Giá flash phải giảm ít nhất min và không quá max so với giá đang bán: min > max thì không thêm được món nào.
  {
    min: 'flashsale.min_discount_pct',
    max: FLASH_MAX_DISCOUNT_KEY,
    unit: 'mức giảm',
    fraction: true,
    strict: false,
    nullable: false,
    defaults: { min: 0, max: FLASH_MAX_DISCOUNT_DEFAULT },
  },
];

// Một khoá có thể nằm trong nhiều cặp (cart_abandon_max_hours là trần chung của đường nhắc cũ và hàng đợi an toàn).
const PAIR_OF: Record<string, RangePair[]> = {};
for (const p of RANGE_PAIRS) for (const k of [p.min, p.max]) (PAIR_OF[k] ??= []).push(p);

/** Khoá mà luật ghi cần đọc thêm giá trị hiện có (xem validateAdminConfigValue). */
export function configPartnerKeys(key: string): string[] {
  return (PAIR_OF[key] ?? []).map((p) => (key === p.min ? p.max : p.min));
}

function assertAgainstPartner(pair: RangePair, key: string, v: unknown, stored: unknown) {
  if (v === null && pair.nullable) return; // đặt lại "chưa đặt" = ẩn dòng giao dự kiến
  if (pair.fraction) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw fail(key, 'phải là số (phân số 0–1).');
  } else {
    assertInteger(key, v);
  }
  const isMax = key === pair.max;
  const partner = typeof stored === 'number' ? stored : isMax ? pair.defaults?.min : pair.defaults?.max;
  if (typeof partner !== 'number') return;
  const value = v as number;
  const now = typeof stored === 'number' ? 'hiện tại' : 'mặc định';
  if (isMax && (pair.strict ? value <= partner : value < partner)) {
    throw fail(
      key,
      `${pair.strict ? 'phải lớn hơn' : 'không được nhỏ hơn'} "${pair.min}" ${now} (${partner}). ` +
        `Hạ "${pair.min}" trước nếu muốn giảm ${pair.unit} tối đa.`,
    );
  }
  if (!isMax && (pair.strict ? value >= partner : value > partner)) {
    throw fail(
      key,
      `${pair.strict ? 'phải nhỏ hơn' : 'không được lớn hơn'} "${pair.max}" ${now} (${partner}). ` +
        `Tăng "${pair.max}" trước nếu muốn tăng ${pair.unit} tối thiểu.`,
    );
  }
}

const RULES: Record<string, (key: string, v: unknown) => void> = {
  'voucher.welcome_amount': assertInteger,
  'voucher.welcome_min_order': assertInteger,
  'voucher.birthday_amount': assertInteger,
  'vouchers.winback_enabled': assertBoolean,
  'voucher.winback_amount': assertInteger,
  'voucher.winback_days': assertInteger,
  'voucher.winback_max_per_run': assertInteger,
  'voucher.milestones': assertMilestones,
  'shipping.gomdon.recycling_enabled': assertBoolean,
  'shipping.gomdon.config': assertGomdonConfig,
  'loyalty.pos_credit_enabled': assertBoolean,
  'loyalty.checkin_points': assertCheckinPoints,
  'loyalty.pos_max_order_total': (k, v) => assertIntInRange(k, v, POS_ORDER_TOTAL_MIN, POS_ORDER_TOTAL_MAX, 'đ'),
  'loyalty.pos_staff_daily_points_cap': (k, v) => assertIntInRange(k, v, 1, POS_POINTS_CAP_MAX, 'điểm'),
  'loyalty.pos_member_daily_points_cap': (k, v) => assertIntInRange(k, v, 1, POS_POINTS_CAP_MAX, 'điểm'),
  [PENDING_PAYMENT_TTL_KEY]: (k, v) => assertIntInRange(k, v, MIN_TTL_HOURS, MAX_TTL_HOURS, 'giờ'),
  // 0 = tắt (đơn Giờ vàng chờ như đơn thường); khác 0 thì trong [5, 240] phút, khớp readFlashHoldMinutes.
  [FLASH_HOLD_MINUTES_KEY]: (k, v) => (v === 0 ? undefined : assertIntInRange(k, v, MIN_FLASH_HOLD_MINUTES, MAX_FLASH_HOLD_MINUTES, 'phút (hoặc 0 để tắt)')),
  [FLASH_ADMISSION_ENABLED_KEY]: assertBoolean,
  [FLASH_ADMISSION_CAP_KEY]: (k, v) => assertIntInRange(k, v, 0, MAX_FLASH_ADMISSION_CAP, 'lượt (0 = không giới hạn)'),
  [STAFF_COUPON_MAX_PERCENT_KEY]: (k, v) => assertIntInRange(k, v, 1, 100, '%'),
  [STAFF_COUPON_MAX_AMOUNT_KEY]: (k, v) => assertIntInRange(k, v, 1000, 100_000_000, 'đ'),
  [STAFF_COUPON_MAX_USAGE_KEY]: (k, v) => assertIntInRange(k, v, 1, 100_000, 'lượt'),
  [STAFF_COUPON_DAILY_BUDGET_KEY]: (k, v) => assertIntInRange(k, v, 0, 1_000_000_000, 'đ'),
  'subscriptions.box_enabled': assertBoolean,
  'waste.enabled': assertBoolean,
  'waste.lane_dropoff_enabled': assertBoolean,
  'waste.lane_mailin_enabled': assertBoolean,
  'waste.lane_pickup_enabled': assertBoolean,
  'waste.home_pickup_bank_transfer_enabled': assertBoolean,
  'waste.received_credit_enabled': assertBoolean,
  'waste.simple_pick_enabled': assertBoolean,
  'waste.collect_guide_enabled': assertBoolean,
  'web.guest_cart_enabled': assertBoolean,
  'web.guest_cart_reminder_enabled': assertBoolean,
  'web.guest_reorder_enabled': assertBoolean,
  'web.guest_order_cancel_enabled': assertBoolean,
  'cart.share_enabled': assertBoolean,
  'web.nav_unified_back_enabled': assertBoolean,
  // Máy chủ đọc đúng boolean true (guest-checkout.config.ts); chuỗi "true" sẽ lặng lẽ thành tắt nên chặn ngay lúc lưu.
  'web.guest_checkout_enabled': assertBoolean,
  [BANK_TRANSFER_PAUSED_KEY]: assertBoolean,
  [ORDERING_PAUSED_KEY]: assertBoolean,
  [PARTNER_TRANSFER_ENABLED_KEY]: assertBoolean,
  [PARTNER_TRANSFER_SLUGS_KEY]: assertPartnerTransferSlugs,
  'catalog.pdp_compare_enabled': assertBoolean,
  'catalog.pdp_nature_compare_enabled': assertBoolean,
  'catalog.pdp_eco_swap_enabled': assertBoolean,
  'catalog.green_starter_quiz_enabled': assertBoolean,
  'catalog.eco_home_quiz_enabled': assertBoolean,
  'catalog.merchant_feed_enabled': assertBoolean,
  'web.client_error_report_enabled': assertBoolean,
  'loyalty.scan_funnel_events_enabled': assertBoolean,
  'loyalty.scan_shop_shelf_enabled': assertBoolean,
  'web.nav_labels_v2_enabled': assertBoolean,
  'cart.waiting_card_enabled': assertBoolean,
  'wishlist.saved_price_enabled': assertBoolean,
  'coupons.claim_expiry_notice_enabled': assertBoolean,
  'brands.follow_digest_enabled': assertBoolean,
  'brands.follow_voucher_codes': assertFollowVoucherCodes,
  'catalog.viewed_price_notice_enabled': assertBoolean,
  'notify.flash_starting_group_enabled': assertBoolean,
  'remarketing.cart_abandon_daily_cap_enabled': assertBoolean,
  'remarketing.cart_abandon_low_stock_wording_enabled': assertBoolean,
  'remarketing.cart_abandon_low_stock_threshold': (k, v) => assertIntInRange(k, v, 1, 1000, 'cái'),
  [CART_RECOVERY_SAFE_ENABLED_KEY]: assertBoolean,
  'checkout.gift_wrap_enabled': assertBoolean,
  'checkout.tiktokshop_url_tubu': assertTiktokShopUrl,
  'checkout.tiktokshop_url_fuwa3e': assertTiktokShopUrl,
  'reviews.reminder_card_enabled': assertBoolean,
  'reviews.post_delivery_loop_enabled': assertBoolean,
  'reviews.guest_order_enabled': assertBoolean,
  'reviews.helpful_enabled': assertBoolean,
  'reviews.ai_summary_enabled': assertBoolean,
  'reviews.ai_summary_daily_budget_usd': (k, v) => assertIntInRange(k, v, 0, 50, 'USD'),
  'articles.places_enabled': assertBoolean,
  'articles.comments_enabled': assertBoolean,
  'articles.comments_premoderate': assertBoolean,
  'articles.comments_purchase_badge': assertBoolean,
  'reviews.image_shrink_enabled': assertBoolean,
  'reviews.shop_reply_enabled': assertBoolean,
  'reviews.upload_signed_enabled': assertBoolean,
  'reviews.upload_signed_required': assertBoolean,
  'legal.bct_badge_image_enabled': assertBoolean,
  'me.data_export_enabled': assertBoolean,
  'admin.review_funnel_enabled': assertBoolean,
  'reviews.shop_reply_bulk_enabled': assertBoolean,
  'admin.campaign_watch_enabled': assertBoolean,
  'admin.orders_flash_filter_enabled': assertBoolean,
  'orders.admin_delete_enabled': assertBoolean,
  'seo.hide_genuine_claim': assertBoolean,
  // Chưa có dòng seed: API mặc định bật (ẩn) khi khoá chưa có; công tắc ở tab Cấu hình tạo dòng ở lần lưu đầu.
  'miniapp.hide_restricted_products': assertBoolean,
  // Chưa có dòng seed: mặc định TẮT khi khoá chưa có; công tắc ở tab Cấu hình tạo dòng ở lần lưu đầu.
  'pricing.member_price_enabled': assertBoolean,
  'pricing.member_price_allowlist': (key, v) => {
    if (!Array.isArray(v) || v.length > 200 || v.some((x) => typeof x !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(x))) throw fail(key, 'phải là danh sách userId (tối đa 200).');
  },
  'pricing.member_price_label': (key, v) => {
    if (v !== 'AFTER_VOUCHER' && v !== 'MEMBER') throw fail(key, 'phải là "AFTER_VOUCHER" (Giá sau voucher) hoặc "MEMBER" (Giá thành viên).');
  },
  'perf.rum_enabled': assertBoolean,
  'perf.rum_sample_pct': (k, v) => assertIntInRange(k, v, 0, 100, '%'),
  'orders.timeline_v2_enabled': assertBoolean,
  'orders.tracking_stale_hours': (k, v) => assertIntInRange(k, v, 1, 720, 'giờ'),
  'orders.customer_self_edit_enabled': assertBoolean,
  'referral.share_card_enabled': assertBoolean,
  // Cùng biên với lúc đọc (referral/viral-config.ts): admin không lưu được số mà máy chủ sẽ lặng lẽ đổi về mặc định.
  [REFERRAL_VIRAL_ENABLED_KEY]: assertBoolean,
  [GUEST_INVITE_ENABLED_KEY]: assertBoolean,
  // Web đọc đúng boolean true (public-config.ts); chuỗi "true" sẽ lặng lẽ thành tắt nên chặn ngay lúc lưu.
  [MOBILE_MINIAPP_REDIRECT_KEY]: assertBoolean,
  // Web đọc đúng boolean true (public-config.ts). Chưa có dòng DB (mặc định trong mã là tắt): luật ở đây cho admin bật được khi Zalo đã duyệt.
  [ZALO_LINK_PUBLIC_KEY]: assertBoolean,
  [MINIAPP_LIVE_KEY]: assertBoolean,
  [META_PIXEL_ID_KEY]: (key, v) => {
    if (typeof v !== 'string' || (v.trim() !== '' && !META_PIXEL_ID_RE.test(v.trim()))) throw fail(key, 'phải là ID pixel gồm 15–16 chữ số, hoặc để trống để tắt.');
  },
  [PHONE_LINK_ENABLED_KEY]: assertBoolean,
  // Chưa có dòng DB (mặc định trong mã là tắt): luật ở đây cho admin bật ở thẻ Bật/tắt tính năng.
  [HOME_PERSONAL_FEED_ENABLED_KEY]: assertBoolean,
  // App đọc đúng boolean true (public-config.ts); chuỗi "true" sẽ lặng lẽ thành tắt nên chặn ngay lúc lưu.
  [EVENT_WHEEL_ENTRY_KEY]: assertBoolean,
  // Web đọc đúng boolean true (public-config.ts); chưa có dòng DB (mặc định trong mã là tắt): luật ở đây cho admin bật khi Zalo đã duyệt đăng nhập web.
  [LOGIN_ZALO_FIRST_KEY]: assertBoolean,
  [CHECKOUT_TRUST_STRIP_KEY]: assertBoolean,
  // Chưa có dòng DB (mặc định trong mã là []): luật ở đây cho admin thêm tài khoản thử nghiệm khi cờ trên còn tắt.
  [ZALO_LINK_TESTER_IDS_KEY]: assertZaloTesterIds,
  // Công tắc tin Zalo OA báo tặng thiện chí: chưa có dòng DB (mặc định trong mã là bật); API chỉ coi đúng false là tắt nên chặn chuỗi "false" lúc lưu.
  [GOODWILL_OA_ENABLED_KEY]: assertBoolean,
  // Lối quét mã của khách chưa đăng nhập: chưa có dòng DB (mặc định trong mã là bật); chỉ đúng false mới tắt nên chặn chuỗi "false" lúc lưu.
  [MARKETPLACE_CLAIM_GUEST_ENABLED_KEY]: assertBoolean,
  // R66: ảnh đơn cho khách vãng lai có đơn che hết SĐT; chỉ đúng true mới bật nên chặn chuỗi "true" lúc lưu.
  [MARKETPLACE_CLAIM_GUEST_MASKED_PHOTO_KEY]: assertBoolean,
  [SEASONAL_THEME_KEY]: assertSeasonalTheme,
  [REFERRAL_FIRST_ORDER_POINTS_KEY]: (k, v) => assertIntInRange(k, v, 0, REFERRAL_FIRST_ORDER_POINTS_MAX, 'Điểm Xanh'),
  [REFERRAL_FIRST_ORDER_MIN_KEY]: (k, v) => assertIntInRange(k, v, 0, REFERRAL_FIRST_ORDER_MIN_MAX, 'đ'),
  [REFERRAL_MONTHLY_CAP_KEY]: (k, v) => assertIntInRange(k, v, 0, REFERRAL_MONTHLY_CAP_MAX, 'lần/tháng'),
  [REFERRAL_ORDER2_GUARD_ENABLED_KEY]: assertBoolean,
  [REFERRAL_ORDER2_MONTHLY_CAP_KEY]: (k, v) => assertIntInRange(k, v, 0, REFERRAL_ORDER2_MONTHLY_CAP_MAX, 'bạn/tháng'),
  [REFERRAL_SPINS_KEY]: (k, v) => assertIntInRange(k, v, 0, REFERRAL_SPINS_MAX, 'lượt quay mỗi bên'),
  // Rỗng = tắt. Mã sai khuôn thì thưởng lặng lẽ bỏ voucher mà admin vẫn thấy "đã lưu": chặn lúc lưu (cùng khuôn mã của brands.follow_voucher_codes).
  [REFERRAL_VOUCHER_CODE_KEY]: (k, v) => {
    if (typeof v !== 'string' || (v.trim() !== '' && !REFERRAL_VOUCHER_CODE_RE.test(v.trim()))) throw fail(k, 'để trống (tắt) hoặc mã 3–40 ký tự, chỉ gồm chữ, số, _ và -.');
  },
  [MINI_ENABLED_KEY]: assertBoolean,
  ...Object.fromEntries(MINI_GAME_IDS.map((g) => [miniGameFlagKey(g), assertBoolean])),
  // Cùng biên máy chủ kẹp khi đọc (game-mini.settings.ts): admin không lưu được giá trị mà máy chủ sẽ lặng lẽ đổi.
  [MINI_NUMERIC_SETTINGS.roundsPerGame.key]: (k, v) => assertIntInRange(k, v, MINI_NUMERIC_SETTINGS.roundsPerGame.min, MINI_NUMERIC_SETTINGS.roundsPerGame.max, 'ván/game/ngày'),
  [MINI_NUMERIC_SETTINGS.waterCap.key]: (k, v) => assertIntInRange(k, v, MINI_NUMERIC_SETTINGS.waterCap.min, MINI_NUMERIC_SETTINGS.waterCap.max, '💧/ngày'),
  [MINI_NUMERIC_SETTINGS.pointsCap.key]: (k, v) => assertIntInRange(k, v, MINI_NUMERIC_SETTINGS.pointsCap.min, MINI_NUMERIC_SETTINGS.pointsCap.max, 'Điểm Xanh/ngày'),
  [MINI_NUMERIC_SETTINGS.accountsPerDevice.key]: (k, v) => assertIntInRange(k, v, MINI_NUMERIC_SETTINGS.accountsPerDevice.min, MINI_NUMERIC_SETTINGS.accountsPerDevice.max, 'tài khoản/thiết bị/ngày'),
  [MINI_NUMERIC_SETTINGS.globalBudget.key]: (k, v) => assertIntInRange(k, v, MINI_NUMERIC_SETTINGS.globalBudget.min, MINI_NUMERIC_SETTINGS.globalBudget.max, 'Điểm Xanh/ngày'),
  [MINI_NUMERIC_SETTINGS.minAccountAgeHours.key]: (k, v) => assertIntInRange(k, v, MINI_NUMERIC_SETTINGS.minAccountAgeHours.min, MINI_NUMERIC_SETTINGS.minAccountAgeHours.max, 'giờ'),
  'notify.proactive_cap_enabled': assertBoolean,
  'notify.cards_enabled': assertBoolean,
  'notify.review_notice_enabled': assertBoolean,
  'notify.proactive_per_day': (k, v) => assertIntInRange(k, v, 1, 10, 'tin'),
  'notify.proactive_per_week': (k, v) => assertIntInRange(k, v, 1, 50, 'tin'),
  'notify.order_email_fallback_enabled': assertBoolean,
  'catalog.restock_alert_enabled': assertBoolean,
  'catalog.restock_guest_enabled': assertBoolean,
  'catalog.qa_enabled': assertBoolean,
  [CONFIG_CROSS_INVALIDATE_KEY]: assertBoolean,
  // Chỉ nhận "memory" hoặc "redis": giá trị lạ trên máy chủ lặng lẽ thành memory (parseServerErrorStore), nên chặn ngay lúc lưu.
  'ops.server_error_store': (k, v) => {
    if (v !== 'memory' && v !== 'redis') throw fail(k, 'phải là "memory" hoặc "redis".');
  },
  [PAGE_FREEZE_ALERT_ENABLED_KEY]: assertBoolean,
  [CAMPAIGN_ALERT_ENABLED_KEY]: assertBoolean,
  [CAMPAIGN_ALERT_PAY_FAIL_PCT_KEY]: (k, v) => assertIntInRange(k, v, 1, 100, '% đơn cổng thanh toán lỗi'),
  [CAMPAIGN_ALERT_PAY_MIN_SAMPLE_KEY]: (k, v) => assertIntInRange(k, v, 1, 10_000, 'đơn'),
  [CAMPAIGN_ALERT_SERVER_ERRORS_KEY]: (k, v) => assertIntInRange(k, v, 1, 100_000, 'phản hồi lỗi/5 phút'),
  [CAMPAIGN_ALERT_ORDER_DROP_PCT_KEY]: (k, v) => assertIntInRange(k, v, 1, 100, '% đơn tụt'),
  [CAMPAIGN_ALERT_ORDER_MIN_BASELINE_KEY]: (k, v) => assertIntInRange(k, v, 1, 100_000, 'đơn'),
  [QA_CUSTOMER_ANSWERS_KEY]: assertBoolean,
  [QA_EXPERT_GROUPS_KEY]: assertQaExpertGroups,
  'catalog.refill_variant_ui_enabled': assertBoolean,
  'catalog.pancake_ignore_zero_stock': assertBoolean,
  [PACKING_PHOTOS_ENABLED_KEY]: assertBoolean,
  [SEARCH_FUZZY_FLAG]: assertBoolean,
  [SEARCH_POPULAR_FLAG]: assertBoolean,
  [SEARCH_POPULAR_TERMS_KEY]: assertPopularTerms,
  [REFILL_REMINDER_ENABLED_KEY]: assertBoolean,
  [REPURCHASE_DUE_CARD_ENABLED_KEY]: assertBoolean,
  [REPURCHASE_DUE_REPEAT_ONLY_KEY]: assertBoolean,
  [REFILL_REMINDER_ZNS_KEY]: assertBoolean,
  [PROMO_REQUIRE_CONFIRMED_KEY]: assertBoolean,
  [SMART_REORDER_CYCLE_ENABLED_KEY]: assertBoolean,
  [REORDER_CYCLE_ENABLED_KEY]: assertBoolean,
  [REORDER_CYCLE_ZNS_KEY]: assertBoolean,
  [REORDER_CYCLE_FOOD_DAYS_KEY]: (k, v) => assertIntInRange(k, v, REORDER_CYCLE_DAYS_MIN, REORDER_CYCLE_DAYS_MAX, 'ngày'),
  [REORDER_CYCLE_DISH_DAYS_KEY]: (k, v) => assertIntInRange(k, v, REORDER_CYCLE_DAYS_MIN, REORDER_CYCLE_DAYS_MAX, 'ngày'),
  [REORDER_CYCLE_LAUNDRY_DAYS_KEY]: (k, v) => assertIntInRange(k, v, REORDER_CYCLE_DAYS_MIN, REORDER_CYCLE_DAYS_MAX, 'ngày'),
  [REFILL_SWAP_POINTS_ENABLED_KEY]: assertBoolean,
  [REFILL_SWAP_POINTS_KEY]: (k, v) => assertIntInRange(k, v, 0, REFILL_SWAP_MAX_POINTS, 'Điểm Xanh'),
  [DEFAULT_QUANTITY_TIERS_KEY]: (k, v) => {
    const err = quantityTiersProblem(v);
    if (err) throw fail(k, err);
  },
  [B2B_GIFTING_ENABLED_KEY]: assertBoolean,
  [B2B_GIFTING_TIERS_KEY]: (k, v) => {
    const err = b2bGiftingTiersProblem(v);
    if (err) throw fail(k, err);
  },
};

/** Khoá có luật ghi ở đây (form riêng trong web admin): được ghi kể cả khi DB chưa có dòng. */
export function hasAdminConfigRule(key: string): boolean {
  return key in RULES || key in PAIR_OF;
}

export function adminConfigRuleKeys(): string[] {
  return [...Object.keys(RULES), ...Object.keys(PAIR_OF)];
}

/**
 * Ném BadRequest nếu `value` sai luật của khoá; khoá không có luật riêng → bỏ qua. `partnerValues` là giá trị hiện lưu
 * của các khoá đối ứng (configPartnerKeys) theo tên khoá, cho luật so chéo; khoá vắng hoặc null = so với mặc định của cặp.
 */
export function validateAdminConfigValue(key: string, value: unknown, partnerValues?: Readonly<Record<string, unknown>>): void {
  const deadReason = deadConfigKeyReason(key);
  if (deadReason) {
    throw fail(key, `khoá này không còn được hệ thống đọc nên sửa sẽ không có tác dụng. ${deadReason}`);
  }
  const pairs = PAIR_OF[key];
  if (pairs) for (const p of pairs) assertAgainstPartner(p, key, value, partnerValues?.[key === p.min ? p.max : p.min]);
  else RULES[key]?.(key, value);
}
