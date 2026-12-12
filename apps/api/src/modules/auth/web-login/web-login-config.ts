import { resolveOtpMailPlan } from './email-otp.providers';
import { isMssConfigured, readMssEnv } from '../../integrations/mss/mss-config';
import { phoneOtpChannelOf, phoneOtpFakeRequested } from './phone-otp.sender';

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

/** Kênh gửi mã SĐT đã dùng được thật chưa: fake chỉ khi bật rõ và ngoài production; mss cần đủ biến MSS; zns cần mã mẫu OTP (khớp điều kiện chọn nhà gửi trong phoneOtpSenderFor). */
export function phoneOtpChannelReady(env: EnvLike = process.env): boolean {
  const channel = phoneOtpChannelOf(env);
  if (channel === 'mss') return isMssConfigured(readMssEnv(env as NodeJS.ProcessEnv));
  if (channel === 'zns') return /^\d{1,20}$/.test((env.PHONE_OTP_ZNS_TEMPLATE_ID ?? '').trim());
  return phoneOtpFakeRequested(env) && env.NODE_ENV !== 'production';
}

/** Đăng nhập bằng mã gửi tới SĐT: cờ PHONE_OTP_ENABLED bật VÀ kênh gửi dùng được thật (ZNS nháp chưa gửi được nên không tính). */
export function phoneLoginConfigured(env: EnvLike = process.env): boolean {
  const v = (env.PHONE_OTP_ENABLED ?? '').trim().toLowerCase();
  if (v !== 'true' && v !== '1') return false;
  return phoneOtpChannelReady(env);
}

/** Gắn SĐT bằng mã (tubu-r60): cờ DB `auth.phone_link_enabled` đúng boolean true VÀ kênh gửi mã dùng được thật. Không xét PHONE_OTP_ENABLED. */
export function phoneLinkConfigured(flag: unknown, env: EnvLike = process.env): boolean {
  return flag === true && phoneOtpChannelReady(env);
}
