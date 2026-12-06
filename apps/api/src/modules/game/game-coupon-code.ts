import { randomBytes } from 'crypto';

/** Bảng ký tự dễ đọc (không O, I, 0, 1), cùng bảng với mã đổi quà của Điểm Xanh (loyalty.service). */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TAIL_LENGTH = 6;

/**
 * Mã giảm giá cấp từ trò chơi (quay thưởng, thu hoạch, vườn): TIỀN TỐ + số tiền + 5 ký tự cuối mã khách + đuôi ngẫu nhiên.
 * Đuôi cũ là 4 chữ số `Math.random` (9.000 giá trị) nên cùng một khách cùng số tiền trùng mã sau vài chục lần cấp, `coupons.code` unique
 * ném P2002 (bộ lọc trả 409 'Dữ liệu trùng', cả lượt quay/thu hoạch bị huỷ; bên trong giao dịch Postgres không thử lại được). Đuôi mật mã 6 ký tự (32^6 ≈ 10^9)
 * làm trùng gần như không xảy ra.
 */
export function gameCouponCode(prefix: string, amount: number, userId: string): string {
  const bytes = randomBytes(TAIL_LENGTH);
  let tail = '';
  for (const b of bytes) tail += ALPHABET[b % ALPHABET.length];
  return `${prefix}${amount}-${userId.slice(-5)}-${tail}`.toUpperCase();
}
