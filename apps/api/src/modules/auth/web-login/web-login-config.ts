import { resolveOtpMailPlan } from './email-otp.providers';
import { isMssConfigured, readMssEnv } from '../../integrations/mss/mss-config';
import { isZnsTemplateId, phoneOtpChannelOf, phoneOtpFakeRequested } from './phone-otp.sender';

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

/**
 * Kênh gửi được mã GẮN SỐ với chữ riêng (tubu-r60): zns cần thêm mẫu PHONE_OTP_ZNS_LINK_TEMPLATE_ID (mẫu OTP đăng nhập nói "mã đăng nhập", không dùng
 * cho việc gắn số); mss gửi chữ do Tubu soạn nên dùng được ngay; fake như cũ.
 */
export function phoneLinkChannelReady(env: EnvLike = process.env): boolean {
  if (!phoneOtpChannelReady(env)) return false;
  return phoneOtpChannelOf(env) !== 'zns' || isZnsTemplateId(env.PHONE_OTP_ZNS_LINK_TEMPLATE_ID);
}

/** Kênh gửi được tin báo về số vừa gắn (R63): fake có; zns cần PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID; mss chưa có route tin thường nên chưa. */
export function phoneLinkNoticeReady(env: EnvLike = process.env): boolean {
  if (!phoneLinkChannelReady(env)) return false;
  const channel = phoneOtpChannelOf(env);
  if (channel === 'zns') return isZnsTemplateId(env.PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID);
  return channel === 'fake';
}

/** Gắn SĐT bằng mã (tubu-r60): cờ DB `auth.phone_link_enabled` đúng boolean true VÀ kênh gửi được mã gắn số thật. Không xét PHONE_OTP_ENABLED. */
export function phoneLinkConfigured(flag: unknown, env: EnvLike = process.env): boolean {
  return flag === true && phoneLinkChannelReady(env);
}
