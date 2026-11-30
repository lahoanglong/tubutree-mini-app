import { resolveOtpMailPlan } from './email-otp.providers';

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
