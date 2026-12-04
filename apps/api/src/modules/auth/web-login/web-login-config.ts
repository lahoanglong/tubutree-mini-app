import { resolveOtpMailPlan } from './email-otp.providers';
import { ZnsPhoneOtpSender, phoneOtpSenderFor } from './phone-otp.sender';

export { turnstileSiteKey } from './turnstile';

type EnvLike = Record<string, string | undefined>;

/** Nút "Đăng nhập với Google" chỉ hiện khi máy chủ có đủ cả hai khoá; thiếu một là tắt hẳn (/auth/google/* trả lỗi). */
export function googleLoginConfigured(env: EnvLike = process.env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

/** Đăng nhập bằng mã email cần ít nhất một nhà gửi thư sẵn sàng: SMTP (chung SMTP_* với email báo động vận hành) hoặc Resend. */
export function emailLoginConfigured(env: EnvLike = process.env): boolean {
  return resolveOtpMailPlan(env).order.length > 0;
}

/** Đăng nhập bằng mã gửi tới SĐT: cờ PHONE_OTP_ENABLED bật VÀ có nhà gửi gửi được thật (ZNS nháp chưa gửi được nên không tính). */
export function phoneLoginConfigured(env: EnvLike = process.env): boolean {
  const v = (env.PHONE_OTP_ENABLED ?? '').trim().toLowerCase();
  if (v !== 'true' && v !== '1') return false;
  return !(phoneOtpSenderFor(env) instanceof ZnsPhoneOtpSender);
}
