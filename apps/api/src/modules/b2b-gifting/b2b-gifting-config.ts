import { parseB2bGiftingTiers, type B2bGiftingTier } from '@tubutree/shared-types';
import type { SystemConfigService } from '../system-config/system-config.service';

export const B2B_GIFTING_ENABLED_KEY = 'b2b.gifting_enabled';
export const B2B_GIFTING_TIERS_KEY = 'b2b.gifting_tiers';

/** Thời gian tối thiểu từ lúc mở biểu mẫu tới lúc gửi: máy tự điền gửi ngay, người gõ 3 ô không nhanh hơn mức này. */
export const B2B_MIN_FILL_MS = 1_500;
/** Một SĐT đã có số yêu cầu này trong 24 giờ thì lần gửi mới bị từ chối 429: không tạo dòng mới, không báo admin, không trả biên nhận của dòng khác. */
export const B2B_PHONE_DAILY_CAP = 3;
/**
 * Toàn hệ thống quá số yêu cầu này trong 1 giờ thì yêu cầu vẫn được ghi (xem ở tab Quà doanh nghiệp) nhưng thôi báo admin từng cái:
 * ô bẫy và thời gian điền do máy khách tự gửi nên kịch bản đổi SĐT liên tục vẫn qua được, trần này giữ hộp thông báo admin không bị ngập.
 */
export const B2B_NOTIFY_HOURLY_CAP = 10;

export interface B2bGiftingSettings {
  enabled: boolean;
  tiers: B2bGiftingTier[];
}

/** Đọc cờ và bảng bậc (cache 60 giây của SystemConfigService). Cờ chỉ bật khi đúng boolean true; bảng hỏng thì dùng bảng mặc định. */
export async function readB2bGifting(config: Pick<SystemConfigService, 'get'>): Promise<B2bGiftingSettings> {
  const [enabled, tiers] = await Promise.all([
    config.get<unknown>(B2B_GIFTING_ENABLED_KEY, false).catch(() => false),
    config.get<unknown>(B2B_GIFTING_TIERS_KEY, null).catch(() => null),
  ]);
  return { enabled: enabled === true, tiers: parseB2bGiftingTiers(tiers) };
}
