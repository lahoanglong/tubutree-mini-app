import { MIN_WEBHOOK_SECRET_LENGTH } from '../../../config/webhook-secrets';

/** Giá trị bật của cờ môi trường dạng chuỗi ('true', '1', 'on', 'yes'); còn lại, kể cả trống, là tắt. */
export function envFlagOn(value: unknown): boolean {
  return ['true', '1', 'on', 'yes'].includes(String(value ?? '').trim().toLowerCase());
}

/** Khoá lấy từ `Authorization: Bearer <khoá>`; header khác dạng đó thì không có khoá. */
export function bearerToken(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(raw ?? '');
  return m?.[1];
}

/**
 * Khoá ký X-Gomdon-Signature ngắn hơn 32 ký tự thì trả câu báo lỗi (tên biến + độ dài, không có khoá); đủ dài hoặc chưa đặt thì null.
 * Khoá ký là GOMDON_WEBHOOK_HMAC_SECRET, không đặt thì GOMDON_WEBHOOK_SECRET (như GomdonWebhookController).
 */
export function gomdonHmacKeyProblem(hmacSecret: string, sharedSecret: string): string | null {
  const name = hmacSecret ? 'GOMDON_WEBHOOK_HMAC_SECRET' : 'GOMDON_WEBHOOK_SECRET';
  const key = hmacSecret || sharedSecret;
  if (!key || key.length >= MIN_WEBHOOK_SECRET_LENGTH) return null;
  return `${name} dùng làm khoá ký X-Gomdon-Signature chỉ dài ${key.length} ký tự, cần từ ${MIN_WEBHOOK_SECRET_LENGTH} ký tự.`;
}
