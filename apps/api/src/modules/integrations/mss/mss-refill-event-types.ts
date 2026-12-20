/**
 * Cầu tin nhắc châm Refill sang MSS (MSS nhắn Zalo cho khách). File chỉ có hằng và kiểu, không import service: RefillReminderService
 * import token từ đây, import service MSS vào notifications sẽ thành vòng.
 */

export const MSS_REFILL_EVENT_BRIDGE = Symbol('MSS_REFILL_EVENT_BRIDGE');

export interface MssRefillEventInput {
  /** SĐT tài khoản. Chỉ số đã xác minh (Zalo/OTP) mới được gửi: đây là tin khuyến mãi, gửi nhầm số khách tự gõ là làm phiền người lạ. */
  phone: string | null | undefined;
  phoneVerified: boolean;
  /** Khoá chống trùng của tin trong app (`refill21d:<đơn>`): cũng là gốc Idempotency-Key gửi MSS. */
  dedupeKey: string;
  refillName: string;
  bottleName: string;
  refillSlug: string;
  /** Số ngày của chu kỳ chai (21 khi cờ chu kỳ tắt). */
  cycleDays: number;
  /** Mốc khách đồng ý nhận tin khuyến mãi (`notifyPromoAt`); null khi khách đồng ý từ trước khi có mốc ghi nhận. Cổng đồng ý đã xét ở lượt nhắc. */
  promoConsentAt: Date | null;
}

export type MssRefillForwardResult =
  | 'sent'
  | 'flag_off'
  | 'not_configured'
  | 'no_phone'
  | 'unverified_phone'
  | 'invalid'
  | 'paused'
  | 'failed';

export interface MssRefillEventPort {
  /** Không bao giờ ném: lỗi MSS chỉ ghi log, tin trong app đã gửi trước đó vẫn giữ. */
  forward(input: MssRefillEventInput): Promise<MssRefillForwardResult>;
}
