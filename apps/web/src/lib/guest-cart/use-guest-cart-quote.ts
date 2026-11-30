'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GuestCartQuote, GuestLineInput } from '@/lib/guest-checkout/api';

/** Khoá đệm báo giá của giỏ: trang thanh toán xoá nó mỗi khi báo giá theo địa chỉ, vì địa chỉ gần nhất (phí giao, tổng của giỏ) có thể vừa đổi. */
export const GUEST_CART_QUOTE_KEY = ['guest-cart-quote'] as const;

/** Cùng nhịp chờ với báo giá của trang thanh toán khách: bấm +/- liên tục chỉ gửi một lần khi giỏ đứng yên. */
export const GUEST_CART_QUOTE_DEBOUNCE_MS = 600;

const keyOf = (lines: readonly GuestLineInput[]) => lines.map((l) => `${l.variationId}:${l.quantity}`).join(',');

const sane = (q: GuestCartQuote | undefined): q is GuestCartQuote =>
  !!q &&
  [q.subtotal, q.comboDiscount].every((n) => Number.isFinite(n) && n >= 0) &&
  (q.shippingFee === null || Number.isFinite(q.shippingFee)) &&
  (q.total === null || Number.isFinite(q.total));

/**
 * Số tiền máy chủ tính cho đúng các dòng giỏ khách đang có (`POST /checkout/guest/quote` không kèm địa chỉ). Chỉ trả về khi báo giá khớp đúng
 * các dòng hiện tại: lúc đang chờ, lỗi hay máy chủ trả số hỏng thì `null` để giỏ giữ cách tính trên máy như trước, không hiện số của giỏ cũ.
 */
export function useGuestCartQuote(lines: readonly GuestLineInput[], enabled: boolean): GuestCartQuote | null {
  const key = enabled && lines.length > 0 ? keyOf(lines) : '';
  const [settled, setSettled] = useState<{ key: string; lines: readonly GuestLineInput[] }>({ key: '', lines: [] });
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(() => setSettled({ key, lines }), GUEST_CART_QUOTE_DEBOUNCE_MS);
    return () => clearTimeout(t);
    // `lines` đổi mảng mỗi lượt vẽ; `key` đã mang đủ nội dung của nó.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = key !== '' && settled.key === key;
  const q = useQuery({
    queryKey: [...GUEST_CART_QUOTE_KEY, settled.key],
    // Tải lười: lần hỏi đầu đã cách lúc mở giỏ ít nhất một nhịp chờ, nên mã gọi API thanh toán khách không cần nằm trong gói đầu của /gio-hang.
    queryFn: async () => (await import('@/lib/guest-checkout/api')).guestCartQuote(settled.lines),
    enabled: current,
    staleTime: 30_000,
    retry: false,
  });
  return current && sane(q.data) ? q.data : null;
}
