/**
 * Hợp đồng đăng nhập bằng mã gửi tới số điện thoại (W300). Số là dạng 0 + 9 chữ số (khớp User.phone), không phải E.164.
 * Máy chủ nhận số khách gõ (+84/84/0 đều được) rồi chuẩn hoá. Form web và Mini App dùng chung các kiểu này.
 */

/** POST /auth/phone-otp/request */
export interface PhoneOtpRequestBody {
  phone: string;
  /** Token Turnstile khi máy chủ bật. */
  captchaToken?: string;
}

/** Giống hệt nhau cho mọi số hợp lệ, dù số có nhận được tin hay không. Không chứa mã. */
export interface PhoneOtpRequestResponse {
  /** Số đã chuẩn hoá 0xxxxxxxxx. */
  phone: string;
  resendAfterSec: number;
  expiresInSec: number;
  /** Chỉ kênh MSS mới có (tin thường / lời mời kết bạn / cả hai); thiếu thì coi như tin thường đã gửi. */
  zaloDelivery?: PhoneOtpZaloDelivery;
}

export type PhoneOtpZaloDelivery = 'message' | 'invite' | 'invite_and_message';

/** POST /auth/phone-otp/verify (cùng dạng phiên trả về như /auth/email-otp/verify) */
export interface PhoneOtpVerifyBody {
  phone: string;
  /** Đúng 6 chữ số. */
  code: string;
  referralCode?: string;
}

export type PhoneOtpErrorCode =
  | 'PHONE_INVALID'
  | 'PHONE_OTP_WEB_ONLY'
  | 'PHONE_OTP_COOLDOWN'
  | 'PHONE_OTP_RATE_LIMITED'
  | 'PHONE_OTP_WRONG'
  | 'PHONE_OTP_LOCKED'
  | 'PHONE_OTP_EXPIRED'
  | 'PHONE_OTP_OTHER_BROWSER'
  | 'PHONE_LOGIN_UNAVAILABLE'
  | 'PHONE_OTP_USE_EMAIL'
  | 'PHONE_LOGIN_NOT_ALLOWED'
  | 'PHONE_IN_USE_UNVERIFIED';

/** POST /auth/phone-link/request (tubu-r60): cần đăng nhập, cùng thân và phản hồi như xin mã đăng nhập. */
export type PhoneLinkRequestBody = PhoneOtpRequestBody;

/** POST /auth/phone-link/verify: gắn số vào tài khoản đang đăng nhập. */
export interface PhoneLinkVerifyBody {
  phone: string;
  /** Đúng 6 chữ số. */
  code: string;
}

/** LINKED: vừa gắn. ALREADY_LINKED: tài khoản đã mang đúng số này (bấm lại, hai tab). */
export type PhoneLinkOutcome = 'LINKED' | 'ALREADY_LINKED';

export type PhoneLinkErrorCode =
  | 'PHONE_LINK_OFF'
  | 'PHONE_LINK_WEB_ONLY'
  | 'PHONE_LINK_UNAVAILABLE'
  | 'PHONE_LINKED_ELSEWHERE'
  | 'PHONE_LINK_HAS_OTHER_PHONE'
  | 'PHONE_LINK_NOT_ALLOWED'
  | 'PHONE_LINK_RETRY'
  | 'PHONE_ALREADY_LINKED';
