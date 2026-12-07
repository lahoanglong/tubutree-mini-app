'use client';

import { useOptionalAuth } from './auth-context';

/**
 * Giá gạch + nhãn "-x%" của giá đang bán thường trực chỉ hiện cho người đã đăng nhập (chủ chốt 07/12, UX-01): khách chưa đăng nhập chỉ thấy một giá
 * bán lẻ rõ ràng, giá khách trả không đổi. Giá gạch của Giờ vàng (đợt có thời hạn) KHÔNG đi qua đây. Không có AuthProvider (thành phần dựng riêng) thì giữ nguyên.
 * Lượt render đầu và lúc phiên chưa khôi phục là "chưa đăng nhập" nên không bao giờ lộ giá gạch rồi giấu đi.
 */
export function useShowStrikePrice(): boolean {
  const auth = useOptionalAuth();
  return auth === null ? true : auth.user !== null;
}
