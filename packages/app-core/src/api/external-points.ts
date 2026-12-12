import type { ExternalClaimRejectCode, ExternalPhotoChannel, MyExternalClaimsResponse, SubmitExternalClaimResponse, SubmitExternalPhotoClaimResponse } from '@tubutree/shared-types';
import type { HttpClient } from '../http';

/**
 * `via`: mã do khách quét nhãn hay gõ tay (chỉ để đo phễu); bỏ trống thì gửi đúng `{ code }` như cũ. `recipientPhoneLast4` (W46): 4 số cuối SĐT
 * người nhận, chỉ gửi sau khi API trả PHONE_CONFIRM_REQUIRED cho đúng mã đó.
 */
export const submitExternalClaim = (http: HttpClient, code: string, via?: 'scan' | 'typed', recipientPhoneLast4?: string) =>
  http.post<SubmitExternalClaimResponse>('/me/external-points/claims', {
    code,
    ...(via ? { via } : {}),
    ...recipientField(recipientPhoneLast4),
  });

/**
 * R52: khách nhập đủ 10 số SĐT người nhận (web) thì gửi `recipientPhone`; 4 số cuối (Mini App) vẫn là `recipientPhoneLast4`. Một tham số cho cả hai
 * để nơi gọi không phải biết máy chủ đổi luồng.
 */
function recipientField(entered: string | undefined): { recipientPhone: string } | { recipientPhoneLast4: string } | Record<string, never> {
  if (!entered) return {};
  return /^0\d{9}$/.test(entered) ? { recipientPhone: entered } : { recipientPhoneLast4: entered };
}

/**
 * r49: khách chưa đăng nhập gửi mã kèm SĐT (`POST /external-points/guest-claims`, không cần token). `last4`: 4 số cuối SĐT người nhận khi API trả
 * PHONE_CONFIRM_REQUIRED. Lỗi từ chối cùng dạng `submitExternalClaim`.
 */
export const submitGuestExternalClaim = (http: HttpClient, v: { code: string; phone: string; via?: 'scan' | 'typed'; last4?: string }) =>
  http.post<SubmitExternalClaimResponse>('/external-points/guest-claims', {
    code: v.code,
    phone: v.phone,
    ...(v.via ? { via: v.via } : {}),
    ...recipientField(v.last4),
  });

/** W59: dòng lịch sử để nhập lại 4 số cuối: claim REVIEW có `phoneRetry`, hoặc lượt quét trong `needsPhone`. */
export type PhoneRetryTarget = { claimId: string } | { attemptId: string };

/** W59: nhập 4 số cuối SĐT người nhận từ dòng lịch sử, không quét lại. Lỗi PHONE_CONFIRM_* giống `submitExternalClaim`. */
export const retryExternalClaimPhone = (http: HttpClient, target: PhoneRetryTarget, recipientPhoneLast4: string) =>
  http.post<SubmitExternalClaimResponse>('/me/external-points/claims/phone-retry', { ...target, recipientPhoneLast4 });

export const getMyExternalClaims = (http: HttpClient, page = 1, limit = 10) =>
  http.get<MyExternalClaimsResponse>('/me/external-points/claims', { query: { page, limit } });

export const EXTERNAL_CLAIM_REJECT_CODES: readonly ExternalClaimRejectCode[] = [
  'DISABLED', 'NOT_ELIGIBLE_USER', 'INVALID_CODE', 'LOCKED', 'DAILY_ATTEMPTS', 'APP_ORDER', 'CHAT_ORDER', 'TOO_OLD',
  'BEFORE_SINCE', 'CLOSED', 'ALREADY_CLAIMED', 'DAILY_MAX', 'MONTHLY_CAP', 'ZERO_POINTS', 'PHONE_MISMATCH',
  'PHONE_CONFIRM_REQUIRED', 'PHONE_CONFIRM_WRONG', 'PHONE_CONFIRM_LOCKED',
];

/** `code` ổn định mà API gắn vào lỗi từ chối; undefined khi không phải từ chối nghiệp vụ (mạng, 5xx, API cũ). Hàm thuần: nơi gọi tự lấy `code` từ lỗi của mình. */
export function externalClaimRejectCode(code: string | null | undefined): ExternalClaimRejectCode | undefined {
  return EXTERNAL_CLAIM_REJECT_CODES.find((c) => c === code);
}

export type PhoneConfirmCode = 'PHONE_CONFIRM_REQUIRED' | 'PHONE_CONFIRM_WRONG' | 'PHONE_CONFIRM_LOCKED';

/** Lỗi gửi mã cần khách xác nhận 4 số cuối SĐT người nhận (W46): mã lỗi, sàn của đơn, lượt nhập sai còn lại (null khi API không gửi). */
export interface PhoneConfirmPrompt {
  code: PhoneConfirmCode;
  channel: string | null;
  remainingAttempts: number | null;
  /** R52: số chữ số máy chủ đòi (10 = đủ SĐT người nhận); vắng khi máy chủ cũ. */
  requiredDigits?: 4 | 10;
  /** R52: gợi ý SĐT người nhận đã che (`09•• ••• •12`); chỉ nhận đúng dạng 10 ô chữ số hoặc chấm. */
  phoneHint?: string;
}

const PHONE_CONFIRM_CODES: readonly string[] = ['PHONE_CONFIRM_REQUIRED', 'PHONE_CONFIRM_WRONG', 'PHONE_CONFIRM_LOCKED'];

/**
 * Đọc thân lỗi của `POST /me/external-points/claims`: PHONE_CONFIRM_* thì trả thông tin cho màn xác nhận, còn lại null. Hàm thuần: nơi gọi tự lấy
 * thân lỗi của client mình (web `ApiError.body`, Mini `error.response.data`). Giá trị lạ (sàn không phải chuỗi ngắn, lượt âm) bị bỏ, không đoán.
 */
export function phoneConfirmPrompt(body: unknown): PhoneConfirmPrompt | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { code?: unknown; channel?: unknown; remainingAttempts?: unknown; requiredDigits?: unknown; phoneHint?: unknown };
  if (typeof b.code !== 'string' || !PHONE_CONFIRM_CODES.includes(b.code)) return null;
  const channel = typeof b.channel === 'string' && /^[a-z][a-z0-9_]{0,19}$/.test(b.channel) ? b.channel : null;
  const n = b.remainingAttempts;
  const remainingAttempts = typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 9 ? n : null;
  const requiredDigits = b.requiredDigits === 10 || b.requiredDigits === 4 ? b.requiredDigits : undefined;
  const phoneHint = typeof b.phoneHint === 'string' && /^[0-9•]{4} [0-9•]{3} [0-9•]{3}$/.test(b.phoneHint) ? b.phoneHint : undefined;
  return { code: b.code as PhoneConfirmCode, channel, remainingAttempts, ...(requiredDigits ? { requiredDigits } : {}), ...(phoneHint ? { phoneHint } : {}) };
}

/**
 * R52: mã không có trên hệ thống (sàn chưa nối Pancake): gửi kèm 1–3 ảnh đơn để nhân viên kiểm tra và cộng điểm. Có `phone` = khách chưa đăng nhập
 * (`POST /external-points/guest-photo-claims`, không cần token); không có = khách đã đăng nhập.
 */
export const submitExternalPhotoClaim = (http: HttpClient, v: { code: string; channel: ExternalPhotoChannel; photos: string[]; phone?: string; captchaToken?: string | null }) =>
  v.phone
    ? http.post<SubmitExternalPhotoClaimResponse>('/external-points/guest-photo-claims', {
        code: v.code,
        channel: v.channel,
        photos: v.photos,
        phone: v.phone,
        ...(v.captchaToken ? { captchaToken: v.captchaToken } : {}),
      })
    : http.post<SubmitExternalPhotoClaimResponse>('/me/external-points/photo-claims', { code: v.code, channel: v.channel, photos: v.photos });
