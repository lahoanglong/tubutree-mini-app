import type { ConfigReader } from './viral-config';

/**
 * Cấu hình chống tự mời của thưởng ĐƠN THỨ HAI. Chỉ import kiểu, để admin-config-rules và luồng thưởng dùng chung mà không thành vòng import.
 */
export const REFERRAL_ORDER2_GUARD_ENABLED_KEY = 'referral.order2_guard_enabled';
/**
 * Số bạn tối đa mỗi người mời được thưởng đơn thứ hai trong một tháng (giờ Việt Nam), chỉ có tác dụng khi cờ trên bật.
 * 0 = KHÔNG giới hạn, khác growth.referral_monthly_cap (0 = không thưởng): tắt thưởng đơn thứ hai đã có referral.referrer_reward_points = 0.
 */
export const REFERRAL_ORDER2_MONTHLY_CAP_KEY = 'referral.order2_monthly_cap';
export const REFERRAL_ORDER2_MONTHLY_CAP_MAX = 1_000;

export interface Order2GuardRules {
  enabled: boolean;
  /** null = không giới hạn. */
  monthlyCap: number | null;
}

/** Chỉ boolean true thật mới bật; trần hỏng hay ngoài biên (admin-config-rules đã chặn lúc lưu) thì coi như chưa đặt trần. */
export async function readOrder2GuardRules(config: ConfigReader): Promise<Order2GuardRules> {
  const [enabled, cap] = await Promise.all([
    config.get<unknown>(REFERRAL_ORDER2_GUARD_ENABLED_KEY, false),
    config.get<unknown>(REFERRAL_ORDER2_MONTHLY_CAP_KEY, 0),
  ]);
  const capSet = typeof cap === 'number' && Number.isInteger(cap) && cap > 0 && cap <= REFERRAL_ORDER2_MONTHLY_CAP_MAX;
  return { enabled: enabled === true, monthlyCap: capSet ? cap : null };
}
