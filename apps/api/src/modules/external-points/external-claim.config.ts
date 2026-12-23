import { DEFAULT_MARKETPLACE_EARN_PCT, MARKETPLACE_EARN_PCT_KEY, MAX_MARKETPLACE_EARN_PCT } from '../loyalty/earn-rates';
import type { SystemConfigService } from '../system-config/system-config.service';

/** Khoá cấu hình tích điểm đơn sàn (B6). Mọi đường cộng điểm nằm sau `loyalty.marketplace_claim_enabled` (mặc định tắt). */
export const MARKETPLACE_CLAIM_ENABLED_KEY = 'loyalty.marketplace_claim_enabled';
/** R62b: công tắc riêng cho lối khách chưa đăng nhập (gõ SĐT rồi quét). Mặc định BẬT khi chưa có dòng; chỉ đúng boolean `false` mới tắt. Tắt thì khách đăng nhập vẫn tích như cũ. */
export const MARKETPLACE_CLAIM_GUEST_ENABLED_KEY = 'loyalty.marketplace_claim_guest_enabled';
/** R66: khách chưa đăng nhập gửi ẢNH ĐƠN cho đơn sàn đã về hệ thống nhưng che hết SĐT (không còn số nào để so). Mặc định TẮT; chỉ đúng boolean `true` mới bật. */
export const MARKETPLACE_CLAIM_GUEST_MASKED_PHOTO_KEY = 'loyalty.marketplace_claim_guest_masked_photo_enabled';
/** Web đếm ẩn danh các bước trước lúc gửi mã của /quet-ma (`scan_funnel`). Mặc định TẮT; chỉ đúng boolean `true` mới bật. */
export const SCAN_FUNNEL_EVENTS_ENABLED_KEY = 'loyalty.scan_funnel_events_enabled';
/** Web hiện kệ món Tubu bán chạy dưới kết quả quét cho khách chưa đăng nhập. Mặc định TẮT; chỉ đúng boolean `true` mới bật. */
export const SCAN_SHOP_SHELF_ENABLED_KEY = 'loyalty.scan_shop_shelf_enabled';
export const MARKETPLACE_CLAIM_DAILY_ATTEMPTS_KEY = 'loyalty.marketplace_claim_daily_attempts';
export const MARKETPLACE_CLAIM_DAILY_MAX_KEY = 'loyalty.marketplace_claim_daily_max';
export const MARKETPLACE_CLAIM_MONTHLY_CAP_KEY = 'loyalty.marketplace_claim_monthly_points_cap';
export const MARKETPLACE_CLAIM_MAX_AGE_KEY = 'loyalty.marketplace_claim_max_age_days';
export const MARKETPLACE_CLAIM_REVIEW_ABOVE_KEY = 'loyalty.marketplace_claim_review_above_vnd';
export const EXTERNAL_PENDING_DAYS_KEY = 'loyalty.external_pending_days';
export const EXTERNAL_SINCE_KEY = 'loyalty.external_since';
export const EXTERNAL_LOOKUP_ENABLED_KEY = 'pancake.external_lookup_enabled';
export const EXTERNAL_POLL_ENABLED_KEY = 'pancake.external_poll_enabled';

export interface ClaimConfig {
  enabled: boolean;
  /** Phần trăm (1 = 1%), cùng đơn vị với loyalty.earn_pct. */
  earnPct: number;
  dailyAttempts: number;
  dailyMax: number;
  monthlyPointsCap: number;
  maxAgeDays: number;
  reviewAboveVnd: number;
  pendingDays: number;
  /** Đơn Pancake tạo trước mốc này không được tích. null = chỉ áp maxAgeDays. */
  externalSince: Date | null;
}

export const CLAIM_CONFIG_DEFAULTS: ClaimConfig = {
  enabled: false,
  earnPct: DEFAULT_MARKETPLACE_EARN_PCT,
  dailyAttempts: 10,
  dailyMax: 3,
  monthlyPointsCap: 200_000,
  maxAgeDays: 60,
  reviewAboveVnd: 2_000_000,
  pendingDays: 14,
  externalSince: null,
};

const MAX_AGE_DAYS_CEILING = 365;

/** Số ngày tuổi tối đa của đơn được tích, đã chuẩn hoá như `loadClaimConfig` (dùng cho public config). */
export function normalizeClaimMaxAgeDays(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? Math.min(raw, MAX_AGE_DAYS_CEILING) : CLAIM_CONFIG_DEFAULTS.maxAgeDays;
}

function intIn(raw: unknown, fallback: number, min: number, max: number): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= min ? Math.min(raw, max) : fallback;
}

/** Đọc lỏng: giá trị hỏng rơi về mặc định (không bao giờ ném) để một khoá gõ nhầm không làm hỏng đường claim hay cron. */
export async function loadClaimConfig(config: Pick<SystemConfigService, 'get'>): Promise<ClaimConfig> {
  const d = CLAIM_CONFIG_DEFAULTS;
  const [enabled, earnPct, dailyAttempts, dailyMax, cap, maxAge, reviewAbove, pendingDays, since] = await Promise.all([
    config.get<unknown>(MARKETPLACE_CLAIM_ENABLED_KEY, d.enabled),
    config.get<unknown>(MARKETPLACE_EARN_PCT_KEY, d.earnPct),
    config.get<unknown>(MARKETPLACE_CLAIM_DAILY_ATTEMPTS_KEY, d.dailyAttempts),
    config.get<unknown>(MARKETPLACE_CLAIM_DAILY_MAX_KEY, d.dailyMax),
    config.get<unknown>(MARKETPLACE_CLAIM_MONTHLY_CAP_KEY, d.monthlyPointsCap),
    config.get<unknown>(MARKETPLACE_CLAIM_MAX_AGE_KEY, d.maxAgeDays),
    config.get<unknown>(MARKETPLACE_CLAIM_REVIEW_ABOVE_KEY, d.reviewAboveVnd),
    config.get<unknown>(EXTERNAL_PENDING_DAYS_KEY, d.pendingDays),
    config.get<unknown>(EXTERNAL_SINCE_KEY, null),
  ]);
  // Ngày thuần YYYY-MM-DD là 00:00 giờ Việt Nam, không phải 00:00 UTC (lệch 7 tiếng làm đơn đầu ngày bị loại nhầm).
  const sinceText = typeof since === 'string' ? since.trim() : '';
  const sinceDate = sinceText === '' ? null : new Date(/^\d{4}-\d{2}-\d{2}$/.test(sinceText) ? `${sinceText}T00:00:00+07:00` : sinceText);
  return {
    enabled: enabled === true,
    earnPct: typeof earnPct === 'number' && Number.isFinite(earnPct) && earnPct > 0 ? Math.min(earnPct, MAX_MARKETPLACE_EARN_PCT) : d.earnPct,
    dailyAttempts: intIn(dailyAttempts, d.dailyAttempts, 1, 1000),
    dailyMax: intIn(dailyMax, d.dailyMax, 1, 1000),
    monthlyPointsCap: intIn(cap, d.monthlyPointsCap, 1, 100_000_000),
    maxAgeDays: intIn(maxAge, d.maxAgeDays, 1, MAX_AGE_DAYS_CEILING),
    reviewAboveVnd: intIn(reviewAbove, d.reviewAboveVnd, 1, 2_000_000_000),
    pendingDays: intIn(pendingDays, d.pendingDays, 1, 90),
    externalSince: sinceDate && !Number.isNaN(sinceDate.getTime()) ? sinceDate : null,
  };
}

export const GUEST_CLAIM_OFF_MESSAGE = 'Quét mã không cần đăng nhập đang tạm đóng. Bạn đăng nhập để tích điểm nhé.';

export function guestClaimFlagOn(raw: unknown): boolean {
  return raw !== false;
}

/** Lối khách chưa đăng nhập có mở không (mặc định mở, chỉ `false` thật mới tắt). Đọc lỗi thì giữ mở như mặc định. */
export async function loadGuestClaimEnabled(config: Pick<SystemConfigService, 'get'>): Promise<boolean> {
  return guestClaimFlagOn(await config.get<unknown>(MARKETPLACE_CLAIM_GUEST_ENABLED_KEY, true));
}

export function guestMaskedPhotoFlagOn(raw: unknown): boolean {
  return raw === true;
}

/** Lối ảnh đơn cho khách vãng lai có đơn che hết SĐT có mở không (mặc định tắt). Cần cả lối khách vãng lai đang mở. */
export async function loadGuestMaskedPhotoEnabled(config: Pick<SystemConfigService, 'get'>): Promise<boolean> {
  if (!(await loadGuestClaimEnabled(config))) return false;
  return guestMaskedPhotoFlagOn(await config.get<unknown>(MARKETPLACE_CLAIM_GUEST_MASKED_PHOTO_KEY, false));
}
