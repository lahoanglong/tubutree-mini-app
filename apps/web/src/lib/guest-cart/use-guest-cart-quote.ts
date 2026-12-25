'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GuestCartQuote, GuestLineInput } from '@/lib/guest-checkout/api';
import { useFlashSalesReady } from '@/lib/use-flash-sales';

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

export interface GuestCartQuoteState {
  /**
   * Số tiền máy chủ tính cho đúng các dòng hiện tại. Lúc đang chờ, lỗi hay máy chủ trả số hỏng thì `null` để giỏ giữ cách tính trên máy như trước,
   * không hiện số của giỏ cũ.
   */
  quote: GuestCartQuote | null;
  /**
   * Phường, tỉnh của địa chỉ tính phí theo lần báo giá xong gần nhất (dòng "Giao tới …", tubu-w75-03). Giữ qua các lần đổi số lượng (địa chỉ không đổi
   * theo số lượng) để dòng không nháy về khung chờ; `undefined` = chưa có lần nào xong; lần đầu lỗi = `null` (mời chọn địa chỉ).
   */
  shipTo: GuestCartQuote['shipTo'];
  /** Lần hỏi cho đúng các dòng hiện tại đã xong mà không có số dùng được (lỗi, số hỏng); false khi còn đang chờ. */
  failed: boolean;
}

/**
 * Báo giá của giỏ khách (`POST /checkout/guest/quote` không kèm địa chỉ) cho đúng các dòng đang có.
 * `offers`: các suất Giờ vàng máy đang thấy. Suất của món trong giỏ là một phần của khoá đệm, nên báo giá hỏi trước khi suất mở (đã nhớ hay đang bay)
 * không được dùng cho giỏ có suất đó: dòng và tổng cùng một bảng giá, và giá thường của báo giá cũ không bị hiểu là máy chủ từ chối suất.
 */
export function useGuestCartQuote(
  lines: readonly GuestLineInput[],
  enabled: boolean,
  offers: readonly { itemId: string; variationId: string }[],
): GuestCartQuoteState {
  const seenKey = offers
    .filter((o) => lines.some((l) => l.variationId === o.variationId))
    .map((o) => o.itemId)
    .sort()
    .join(',');
  // Danh sách rỗng vì tải lỗi không có nghĩa là suất đã hết: giữ khoá cũ, nếu không một nhịp lỗi mạng làm mất báo giá đang đúng.
  const known = useFlashSalesReady() || offers.length > 0;
  const [heldKey, setHeldKey] = useState(seenKey);
  if (known && heldKey !== seenKey) setHeldKey(seenKey);
  const offerKey = known ? seenKey : heldKey;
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
    queryKey: [...GUEST_CART_QUOTE_KEY, settled.key, offerKey],
    // Tải lười: lần hỏi đầu đã cách lúc mở giỏ ít nhất một nhịp chờ, nên mã gọi API thanh toán khách không cần nằm trong gói đầu của /gio-hang.
    queryFn: async () => (await import('@/lib/guest-checkout/api')).guestCartQuote(settled.lines),
    enabled: current,
    staleTime: 30_000,
    retry: false,
  });
  const quote = current && sane(q.data) ? q.data : null;
  const [shipTo, setShipTo] = useState<GuestCartQuote['shipTo']>(undefined);
  useEffect(() => {
    if (quote) setShipTo(quote.shipTo ?? null);
    else if (current && (q.isError || q.isSuccess)) setShipTo((prev) => (prev === undefined ? null : prev));
  }, [quote, current, q.isError, q.isSuccess]);
  return { quote, shipTo, failed: current && !quote && (q.isError || q.isSuccess) };
}
