'use client';

import { useContext } from 'react';
import { AuthContext } from './auth-context-ref';

/**
 * Giá gạch + nhãn "-x%" của giá bán thường trực chỉ hiện cho người đã đăng nhập (chủ chốt 07/12, UX-01): khách chưa đăng nhập chỉ thấy một giá
 * bán lẻ rõ ràng, giá khách trả không đổi. Giá gạch của Giờ vàng và giá tham chiếu (combo, gói mua kèm, phí ship) KHÔNG đi qua đây. Không có AuthProvider
 * (thành phần dựng riêng) thì giữ nguyên. Lượt render đầu và lúc phiên chưa khôi phục là "chưa đăng nhập" nên không bao giờ lộ giá gạch rồi giấu đi.
 */
export function useShowStrikePrice(): boolean {
  const auth = useContext(AuthContext);
  return auth === null ? true : auth.user !== null;
}
