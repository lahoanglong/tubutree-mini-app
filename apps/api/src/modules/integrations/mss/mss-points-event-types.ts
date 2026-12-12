/**
 * Cầu tin tích điểm đơn sàn sang MSS (MSS nhắn Zalo cho khách). File chỉ có hằng và kiểu, không import service: NotificationsService
 * import token từ đây, import service MSS vào notifications sẽ thành vòng.
 */

/** Mẫu tin trong app được chuyển tiếp, và loại sự kiện tương ứng trong thân `POST /points-events`. */
export const MSS_POINTS_EVENT_TYPES = {
  EXTERNAL_POINTS_PENDING: 'points.pending',
  EXTERNAL_POINTS_CREDITED: 'points.credited',
  EXTERNAL_POINTS_REVIEW: 'points.review',
  EXTERNAL_POINTS_VOIDED: 'points.voided',
} as const;

export type MssPointsTemplate = keyof typeof MSS_POINTS_EVENT_TYPES;
export type MssPointsEventType = (typeof MSS_POINTS_EVENT_TYPES)[MssPointsTemplate];

export function isMssPointsTemplate(code: string): code is MssPointsTemplate {
  return Object.prototype.hasOwnProperty.call(MSS_POINTS_EVENT_TYPES, code);
}

export const MSS_POINTS_EVENT_BRIDGE = Symbol('MSS_POINTS_EVENT_BRIDGE');

export interface MssPointsEventInput {
  /** Vắng với tin gửi theo SĐT cho khách chưa có tài khoản (tích điểm không đăng nhập, r49). */
  userId?: string | null;
  /** SĐT tài khoản (đã đọc trong notify). Không có thì không gửi. */
  phone: string | null | undefined;
  /** `users.phoneVerifiedAt` có giá trị: số đã xác minh (Zalo/OTP). Không thì là số khách tự gõ trên web, gửi `checkout_contact`. */
  phoneVerified?: boolean;
  /** Đang trong giờ yên tĩnh của ZNS: không gửi (tin trong app đã lưu). */
  quiet?: boolean;
  templateCode: MssPointsTemplate;
  /** Biến của tin trong app: `points` (chuỗi đã định dạng), `code` (mã đã che), `detail`. */
  data: Record<string, string>;
  /** Khoá chống trùng của tin trong app: cũng là Idempotency-Key gửi MSS. */
  dedupeKey: string;
  expectedDate?: Date | string | null;
}

export interface MssPointsEventPort {
  /** Không bao giờ ném: lỗi MSS chỉ ghi log, luồng cộng điểm không bị ảnh hưởng. */
  forward(input: MssPointsEventInput): Promise<MssPointsForwardResult>;
}

export type MssPointsForwardResult = 'sent' | 'flag_off' | 'not_configured' | 'no_phone' | 'quiet_hours' | 'not_marketplace' | 'busy' | 'invalid' | 'failed';
