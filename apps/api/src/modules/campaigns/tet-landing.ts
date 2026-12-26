import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

/**
 * Trang landing Tết (web `/tet`, tubu-w99). Mặc định TẮT: khoá chưa có dòng DB thì trang trả 404 và không vào sitemap. Admin bật ở tab Cấu hình
 * sau khi chủ duyệt chữ mùa. Bốn khoá, đều đọc ở máy chủ: cờ bật, mốc đếm ngược, mã giảm giá lên banner, hạn đặt để kịp nhận trước Tết.
 */
export const TET_LANDING_ENABLED_KEY = 'campaign.tet_landing_enabled';
export const TET_LANDING_COUNTDOWN_KEY = 'campaign.tet_landing_countdown_to';
export const TET_LANDING_COUPON_KEY = 'campaign.tet_landing_coupon_code';
export const TET_LANDING_ORDER_BY_KEY = 'campaign.tet_landing_order_by';
/** Bộ quà Tết theo mức tiền và người nhận trên `/tet` (`GET /bundles/tet-gift-sets`). Bật riêng cờ này là đủ để mở trang. */
export const TET_GIFT_SETS_ENABLED_KEY = 'campaign.tet_gift_sets_enabled';

/** Hết đêm giao thừa Đinh Mùi, 05/02/2027 23:59:59 giờ Việt Nam (UTC+7): mốc đếm ngược khi admin chưa đặt. Web giữ bản sao ở `TET_EVE` (tet-landing-copy.ts). */
export const TET_DEFAULT_COUNTDOWN_TO = '2027-02-05T16:59:59.000Z';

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
  /** Giây cuối của ngày đặt hàng cuối cùng còn kịp nhận trước Tết (ISO). null khi chưa đặt, đặt hỏng hoặc đã qua: trang không ghi hạn. */
  orderBy: string | null;
  /** Chỉ có khi cờ bộ quà bật: trang vẽ bộ quà theo mức tiền và người nhận thay cho khối combo. */
  giftSets?: true;
}

const OFF: TetLandingDTO = { enabled: false, countdownTo: null, coupon: null, orderBy: null };

/** Mốc đếm ngược hợp lệ (chuỗi ngày đọc được) giữ nguyên dạng ISO; thiếu hoặc hỏng thì dùng `fallback`. */
export function tetCountdownOf(raw: unknown, fallback: string = TET_DEFAULT_COUNTDOWN_TO): string {
  if (typeof raw !== 'string' || raw.trim() === '') return fallback;
  const t = Date.parse(raw);
  return Number.isNaN(t) ? fallback : new Date(t).toISOString();
}

/** "2027-01-28" → 23:59:59 ngày đó giờ Việt Nam (ISO); không đúng dạng hay không phải ngày có thật thì null. */
export function endOfVnDay(raw: unknown): string | null {
  const day = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const end = new Date(`${day}T16:59:59.000Z`);
  // Date nhận "2027-02-30" rồi dời sang tháng 3: phải đọc lại ra đúng ngày đã gõ.
  return !Number.isNaN(end.getTime()) && end.toISOString().startsWith(day) ? end.toISOString() : null;
}

/** Hạn đặt hợp lệ: ngày có thật và không sau giao thừa, vì trang ghi "kịp nhận trước Tết". */
function tetOrderByOf(raw: unknown): string | null {
  const end = endOfVnDay(raw);
  return end && Date.parse(end) <= Date.parse(TET_DEFAULT_COUNTDOWN_TO) ? end : null;
}

export async function readTetLanding(config: Pick<SystemConfigService, 'get'>, prisma: Pick<PrismaService, 'coupon'>, now: Date = new Date()): Promise<TetLandingDTO> {
  // Đúng boolean true: chuỗi "true" hay số 1 lặng lẽ thành tắt (cùng quy ước các cờ web khác), admin-config-rules chặn lưu sai kiểu.
  const giftSets = (await config.get<unknown>(TET_GIFT_SETS_ENABLED_KEY, false)) === true ? ({ giftSets: true } as const) : {};
  if ((await config.get<unknown>(TET_LANDING_ENABLED_KEY, false)) !== true) return giftSets.giftSets ? { ...OFF, enabled: true, ...giftSets } : OFF;
  const countdownTo = tetCountdownOf(await config.get<unknown>(TET_LANDING_COUNTDOWN_KEY, null));
  const coupon = await findBannerCoupon(prisma, await config.get<unknown>(TET_LANDING_COUPON_KEY, ''), now);
  const orderBy = tetOrderByOf(await config.get<unknown>(TET_LANDING_ORDER_BY_KEY, ''));
  return { enabled: true, countdownTo, coupon, orderBy: orderBy && Date.parse(orderBy) > now.getTime() ? orderBy : null, ...giftSets };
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

/** Luật ghi của các khoá trang Tết (SystemConfigService.JSON_RULES): máy chủ đọc đúng boolean true, mốc phải là ngày đọc được, mã rỗng = không banner, hạn đặt rỗng = không ghi hạn. */
export const TET_LANDING_RULES: Record<string, (value: unknown) => string | null> = {
  [TET_LANDING_ENABLED_KEY]: booleanRule,
  [TET_GIFT_SETS_ENABLED_KEY]: booleanRule,
  [TET_LANDING_COUNTDOWN_KEY]: (v) =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? null : 'phải là ngày giờ dạng ISO, vd 2027-02-05T16:59:59Z (23:59:59 ngày 05/02 giờ Việt Nam)',
  [TET_LANDING_ORDER_BY_KEY]: (v) =>
    typeof v === 'string' && (v.trim() === '' || tetOrderByOf(v) !== null) ? null : 'phải là một ngày có thật dạng YYYY-MM-DD, không sau giao thừa 2027-02-05, vd 2027-01-28, hoặc để trống (không ghi hạn đặt)',
  [TET_LANDING_COUPON_KEY]: (v) =>
    typeof v === 'string' && (v.trim() === '' || TET_COUPON_CODE.test(v.trim().toUpperCase())) ? null : 'phải là mã giảm giá (chữ, số, gạch, 3–32 ký tự) hoặc để trống',
};
