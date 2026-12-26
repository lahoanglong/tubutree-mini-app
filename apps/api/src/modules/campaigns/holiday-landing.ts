import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { findBannerCoupon, TET_COUPON_CODE, tetCountdownOf, type TetLandingDTO } from './tet-landing';

/**
 * Trang landing mùa lễ (web `/mua-le`, r73): vòng quay quà tặng, hoa thông Noel, combo thực phẩm tiệc gia đình. Mặc định TẮT: khoá chưa có dòng DB
 * thì trang trả 404 và không vào sitemap. Cùng dạng ba khoá với landing Tết (cờ, mốc đếm ngược, mã lên banner) và dùng chung bộ kiểm mã banner.
 */
export const HOLIDAY_LANDING_ENABLED_KEY = 'campaign.holiday_landing_enabled';
export const HOLIDAY_LANDING_COUNTDOWN_KEY = 'campaign.holiday_landing_countdown_to';
export const HOLIDAY_LANDING_COUPON_KEY = 'campaign.holiday_landing_coupon_code';

/** 25/12/2026 23:59:59 giờ Việt Nam (UTC+7), mốc đếm ngược khi admin chưa đặt. */
export const HOLIDAY_DEFAULT_COUNTDOWN_TO = '2026-12-25T16:59:59.000Z';

/** Cờ Vòng Quay Mùa Lễ (cùng khoá với module event-wheel). Trang chỉ nhắc và mời quay quà khi cờ này đúng boolean true; chưa có khoá thì coi là tắt. */
export const HOLIDAY_WHEEL_FLAG_KEY = 'event_wheel.enabled';

export type HolidayLandingDTO = Omit<TetLandingDTO, 'orderBy'> & { wheelEnabled: boolean };

const OFF: HolidayLandingDTO = { enabled: false, countdownTo: null, coupon: null, wheelEnabled: false };

export async function readHolidayLanding(config: Pick<SystemConfigService, 'get'>, prisma: Pick<PrismaService, 'coupon'>, now: Date = new Date()): Promise<HolidayLandingDTO> {
  // Đúng boolean true: chuỗi "true" hay số 1 lặng lẽ thành tắt (cùng quy ước các cờ web khác), admin-config-rules chặn lưu sai kiểu.
  if ((await config.get<unknown>(HOLIDAY_LANDING_ENABLED_KEY, false)) !== true) return OFF;
  const raw = await config.get<unknown>(HOLIDAY_LANDING_COUNTDOWN_KEY, null);
  const countdownTo = typeof raw === 'string' && raw.trim() !== '' ? (Number.isNaN(Date.parse(raw)) ? HOLIDAY_DEFAULT_COUNTDOWN_TO : tetCountdownOf(raw)) : HOLIDAY_DEFAULT_COUNTDOWN_TO;
  const coupon = await findBannerCoupon(prisma, await config.get<unknown>(HOLIDAY_LANDING_COUPON_KEY, ''), now);
  const wheelEnabled = (await config.get<unknown>(HOLIDAY_WHEEL_FLAG_KEY, false)) === true;
  return { enabled: true, countdownTo, coupon, wheelEnabled };
}

/** Luật ghi của ba khoá (SystemConfigService.JSON_RULES), cùng luật với landing Tết. */
export const HOLIDAY_LANDING_RULES: Record<string, (value: unknown) => string | null> = {
  [HOLIDAY_LANDING_ENABLED_KEY]: (v) => (typeof v === 'boolean' ? null : 'phải là true/false (chuỗi "true" sẽ lặng lẽ thành tắt)'),
  [HOLIDAY_LANDING_COUNTDOWN_KEY]: (v) =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? null : 'phải là ngày giờ dạng ISO, vd 2026-12-25T16:59:59Z (23:59:59 ngày 25/12 giờ Việt Nam)',
  [HOLIDAY_LANDING_COUPON_KEY]: (v) =>
    typeof v === 'string' && (v.trim() === '' || TET_COUPON_CODE.test(v.trim().toUpperCase())) ? null : 'phải là mã giảm giá (chữ, số, gạch, 3–32 ký tự) hoặc để trống',
};
