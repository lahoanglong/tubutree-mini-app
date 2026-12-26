import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { findBannerCoupon, tetCountdownOf, TET_COUPON_CODE, type TetLandingCoupon } from './tet-landing';

/**
 * Khối 12.12 ở Trang chủ web + Mini App (tubu-w140). Mặc định TẮT. Ba khoá: cờ bật, hạn (khối tự ẩn sau mốc này, cả ở máy chủ lẫn máy khách), mã giảm giá lên khối.
 * Cờ cũng đi trong `/config/public` (`sale1212Enabled`) để Trang chủ chỉ gọi `GET /campaigns/sale-1212` khi cờ bật: tắt thì không thêm request nào.
 */
export const SALE_1212_ENABLED_KEY = 'campaign.sale1212_home_enabled';
export const SALE_1212_ENDS_KEY = 'campaign.sale1212_home_ends_at';
export const SALE_1212_COUPON_KEY = 'campaign.sale1212_home_coupon_code';

/** 12/12/2026 23:59:59 giờ Việt Nam (UTC+7): hạn khi admin chưa đặt hay đặt hỏng. Riêng của đợt 12.12, không đi theo mốc của trang Tết. */
export const SALE_1212_DEFAULT_ENDS_AT = '2026-12-12T16:59:59.000Z';

export interface Sale1212DTO {
  enabled: boolean;
  /** Hạn của khối (ISO). null khi tắt hoặc đã quá hạn. */
  endsAt: string | null;
  coupon: TetLandingCoupon | null;
}

const OFF: Sale1212DTO = { enabled: false, endsAt: null, coupon: null };

export async function readSale1212(config: Pick<SystemConfigService, 'get'>, prisma: Pick<PrismaService, 'coupon'>, now: Date = new Date()): Promise<Sale1212DTO> {
  // Đúng boolean true: chuỗi "true" hay số 1 lặng lẽ thành tắt (quy ước chung các cờ web).
  if ((await config.get<unknown>(SALE_1212_ENABLED_KEY, false)) !== true) return OFF;
  const endsAt = tetCountdownOf(await config.get<unknown>(SALE_1212_ENDS_KEY, SALE_1212_DEFAULT_ENDS_AT), SALE_1212_DEFAULT_ENDS_AT);
  // Quá hạn: tự ẩn, không cần admin tắt tay sau ngày 12.12.
  if (Date.parse(endsAt) <= now.getTime()) return OFF;
  const coupon = await findBannerCoupon(prisma, await config.get<unknown>(SALE_1212_COUPON_KEY, ''), now);
  return { enabled: true, endsAt, coupon };
}

export const SALE_1212_RULES: Record<string, (value: unknown) => string | null> = {
  [SALE_1212_ENABLED_KEY]: (v) => (typeof v === 'boolean' ? null : 'phải là true/false (chuỗi "true" sẽ lặng lẽ thành tắt)'),
  [SALE_1212_ENDS_KEY]: (v) =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? null : 'phải là ngày giờ dạng ISO, vd 2026-12-12T16:59:59Z (23:59:59 ngày 12/12 giờ Việt Nam)',
  [SALE_1212_COUPON_KEY]: (v) =>
    typeof v === 'string' && (v.trim() === '' || TET_COUPON_CODE.test(v.trim().toUpperCase())) ? null : 'phải là mã giảm giá (chữ, số, gạch, 3–32 ký tự) hoặc để trống',
};
