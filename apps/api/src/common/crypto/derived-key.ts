import { hkdfSync } from 'node:crypto';

/**
 * Khoá riêng cho từng mục đích, dẫn xuất bằng HKDF-SHA256 từ một bí mật gốc có sẵn (không cần biến môi trường mới). Mỗi `purpose` ra một khoá
 * khác hẳn nhau và không suy ngược về bí mật gốc, nên một khoá phụ bị lộ (hay bị dùng nhầm chỗ) không giúp ký lại JWT hay giả khoá của mục đích khác.
 * Cùng (bí mật, mục đích) luôn ra cùng khoá: đổi bí mật gốc thì mọi khoá dẫn xuất đổi theo, đúng như khoá gốc.
 */
const SALT = 'tubutree:hkdf:v1';

export function deriveKey(secret: string, purpose: string, length = 32): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, SALT, purpose, length));
}

export const deriveKeyHex = (secret: string, purpose: string, length = 32): string => deriveKey(secret, purpose, length).toString('hex');
