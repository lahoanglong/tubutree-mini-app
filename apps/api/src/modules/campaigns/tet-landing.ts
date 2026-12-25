import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

/**
 * Trang landing Tết (web `/tet`, tubu-w99). Mặc định TẮT: khoá chưa có dòng DB thì trang trả 404 và không vào sitemap. Admin bật ở tab Cấu hình
 * sau khi chủ duyệt chữ mùa. Ba khoá, đều đọc ở máy chủ: cờ bật, mốc đếm ngược, mã giảm giá lên banner.
 */
export const TET_LANDING_ENABLED_KEY = 'campaign.tet_landing_enabled';
export const TET_LANDING_COUNTDOWN_KEY = 'campaign.tet_landing_countdown_to';
export const TET_LANDING_COUPON_KEY = 'campaign.tet_landing_coupon_code';
/** Bộ quà Tết theo mức tiền và người nhận trên `/tet` (`GET /bundles/tet-gift-sets`). Bật riêng cờ này là đủ để mở trang. */
export const TET_GIFT_SETS_ENABLED_KEY = 'campaign.tet_gift_sets_enabled';

/** 12/12/2026 23:59:59 giờ Việt Nam (UTC+7), mốc đếm ngược khi admin chưa đặt. */
export const TET_DEFAULT_COUNTDOWN_TO = '2026-12-12T16:59:59.000Z';

/** Dạng mã giảm giá công khai: chữ hoa, số, gạch; chặn chuỗi lạ trước khi tra DB. */
export const TET_COUPON_CODE = /^[A-Z0-9_-]{3,32}$/;

export interface TetLandingCoupon {
  code: string;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  maxDiscount: number | null;
  minOrder: number | null;
  endAt: string;
}

export interface TetLandingDTO {
  enabled: boolean;
  countdownTo: string | null;
  coupon: TetLandingCoupon | null;
  /** Chỉ có khi cờ bộ quà bật: trang vẽ bộ quà theo mức tiền và người nhận thay cho khối combo. */
  giftSets?: true;
}

const OFF: TetLandingDTO = { enabled: false, countdownTo: null, coupon: null };

/** Mốc đếm ngược hợp lệ (chuỗi ngày đọc được) giữ nguyên dạng ISO; thiếu hoặc hỏng thì dùng mốc mặc định. */
export function tetCountdownOf(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') return TET_DEFAULT_COUNTDOWN_TO;
  const t = Date.parse(raw);
  return Number.isNaN(t) ? TET_DEFAULT_COUNTDOWN_TO : new Date(t).toISOString();
}

export async function readTetLanding(config: Pick<SystemConfigService, 'get'>, prisma: Pick<PrismaService, 'coupon'>, now: Date = new Date()): Promise<TetLandingDTO> {
  // Đúng boolean true: chuỗi "true" hay số 1 lặng lẽ thành tắt (cùng quy ước các cờ web khác), admin-config-rules chặn lưu sai kiểu.
  const giftSets = (await config.get<unknown>(TET_GIFT_SETS_ENABLED_KEY, false)) === true ? ({ giftSets: true } as const) : {};
  if ((await config.get<unknown>(TET_LANDING_ENABLED_KEY, false)) !== true) return giftSets.giftSets ? { ...OFF, enabled: true, ...giftSets } : OFF;
  const countdownTo = tetCountdownOf(await config.get<unknown>(TET_LANDING_COUNTDOWN_KEY, null));
  const coupon = await findBannerCoupon(prisma, await config.get<unknown>(TET_LANDING_COUPON_KEY, ''), now);
  return { enabled: true, countdownTo, coupon, ...giftSets };
}

/**
 * Mã giảm giá được phép lên banner toàn trang (dùng chung /tet và khối 12.12 Trang chủ). Mã sai dạng, không tồn tại hay không đủ điều kiện hiện là null
 * (không banner): banner không được hứa nhiều hơn mã cho.
 */
export async function findBannerCoupon(prisma: Pick<PrismaService, 'coupon'>, rawCode: unknown, now: Date): Promise<TetLandingCoupon | null> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!TET_COUPON_CODE.test(code)) return null;
  const c = await prisma.coupon.findUnique({
    where: { code },
    select: { code: true, type: true, value: true, maxDiscount: true, minOrder: true, startAt: true, endAt: true, usageLimit: true, usedCount: true, isActive: true, scope: true, newCustomerOnly: true, batch: true, applyTo: true },
  });
  const showable =
    !!c &&
    c.isActive &&
    c.scope === 'PUBLIC' &&
    !c.newCustomerOnly &&
    // Mã in thẻ (lô) và mã chỉ áp cho vài sản phẩm không lên banner toàn trang: banner sẽ hứa nhiều hơn mã cho.
    c.batch == null &&
    c.applyTo == null &&
    c.startAt <= now &&
    c.endAt >= now &&
    (c.usageLimit === null || c.usedCount < c.usageLimit);
  if (!c || !showable) return null;
  return { code: c.code, type: c.type, value: c.value, maxDiscount: c.maxDiscount, minOrder: c.minOrder, endAt: c.endAt.toISOString() };
}

const booleanRule = (v: unknown) => (typeof v === 'boolean' ? null : 'phải là true/false (chuỗi "true" sẽ lặng lẽ thành tắt)');

/** Luật ghi của các khoá trang Tết (SystemConfigService.JSON_RULES): máy chủ đọc đúng boolean true, mốc phải là ngày đọc được, mã rỗng = không banner. */
export const TET_LANDING_RULES: Record<string, (value: unknown) => string | null> = {
  [TET_LANDING_ENABLED_KEY]: booleanRule,
  [TET_GIFT_SETS_ENABLED_KEY]: booleanRule,
  [TET_LANDING_COUNTDOWN_KEY]: (v) =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? null : 'phải là ngày giờ dạng ISO, vd 2026-12-12T16:59:59Z (23:59:59 ngày 12/12 giờ Việt Nam)',
  [TET_LANDING_COUPON_KEY]: (v) =>
    typeof v === 'string' && (v.trim() === '' || TET_COUPON_CODE.test(v.trim().toUpperCase())) ? null : 'phải là mã giảm giá (chữ, số, gạch, 3–32 ký tự) hoặc để trống',
};
