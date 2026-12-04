import { createHmac } from 'node:crypto';
import { hmacPhone } from '../../../common/crypto/phone-hmac';
import { parseTypedVnPhone } from '../../../common/phone';
import type { OtpStoreLimits } from './email-otp.store';

/**
 * Luật mã đăng nhập bằng số điện thoại (W300, LOGIN-2). Dùng lại luật email-otp: mã 6 số, sống 10 phút, sai 5 lần huỷ, giãn cách gửi lại dài dần
 * (recipientCooldownMs), lượt sai theo trình duyệt, cookie gắn mã (`tubu_eotp`). Chỉ khác danh tính (số điện thoại) và trần gửi: mỗi tin Zalo tốn phí
 * nên trần chặt hơn email.
 */

/** Trần gửi trong Redis, tính cả tin không tới được người nhận (khách vẫn bị tính một lần gửi). Tổng ngày 200 tin theo spec; chủ chỉnh sau. */
export const PHONE_OTP_LIMITS: OtpStoreLimits = {
  hourlyPerId: 5,
  hourlyPerIp: 10,
  dailyPerIp: 20,
  dailyTotal: 200,
};

/**
 * Số di động Việt Nam về dạng nội địa 0xxxxxxxxx (cùng dạng User.phone luôn lưu): nhận 0…, 84…, +84… (cho phép khoảng trắng, chấm, gạch, ngoặc).
 * Chỉ nhận đầu số di động hiện hành (03, 05, 07, 08, 09): số bàn hay số lạ không nhận được tin Zalo nên không tốn một lượt gửi.
 */
export function normalizePhoneVn(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 32) return null;
  const local = parseTypedVnPhone(raw);
  return local && /^0[35789]\d{8}$/.test(local) ? local : null;
}

/** Dạng quốc tế +84… cho nhà gửi tin (ZNS nhận 84xxxxxxxxx). */
export function phoneE164(local: string): string {
  return `+84${local.slice(1)}`;
}

/**
 * Khoá băm của số: dùng cho khoá Redis, khoá băm mã và log, để Redis/log không chứa số thô. Dùng `hmacPhone` (HMAC có khoá) chứ không sha256 trần:
 * số di động Việt Nam chỉ khoảng 1 tỷ giá trị nên sha256 trần vét cạn ngược được. Mã này cùng dạng với mọi nơi khác băm SĐT; khoá kho mã SĐT khác khoá email
 * vì có tiền tố `p:` ở phoneStoreIp/phoneStoreDay và kho mã tách theo danh tính.
 */
export function phoneIdentityHash(local: string): string {
  const h = hmacPhone(local);
  if (!h) throw new Error('phoneIdentityHash: số không hợp lệ');
  return h;
}

/** Băm mã trước khi cất: HMAC-SHA256 khoá bằng bí mật máy chủ, gắn với số (cùng cách hashEmailOtp). */
export function hashPhoneOtp(secret: string, local: string, code: string): string {
  return createHmac('sha256', secret).update(`phone-otp:v1:${phoneIdentityHash(local)}:${code}`).digest('hex');
}

/** Che số khi ghi log: `090****567`. */
export function maskPhone(local: string): string {
  return local.length < 7 ? '***' : `${local.slice(0, 3)}****${local.slice(-3)}`;
}

/** Khoá ngày và khoá IP của kho mã SĐT tách riêng khỏi email (cùng kho Redis, khác khoá). */
export const phoneStoreDay = (day: string): string => `p:${day}`;
export const phoneStoreIp = (ip: string): string => `p:${ip}`;
