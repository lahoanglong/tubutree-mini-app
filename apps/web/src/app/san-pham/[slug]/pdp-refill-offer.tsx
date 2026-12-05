'use client';

import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { inCartQuantity } from '@tubutree/app-core/commerce/flash-line';
import { refillCardView, refillFlashLine, type PdpRefillOfferView } from '@tubutree/app-core/refill/refill-saving';
import { useAuthPhase } from '@/lib/auth-phase';
import { useCartKey } from '@/lib/cart-key';
import { useGuestCartFlag } from '@/lib/guest-cart/flag';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { getCart } from '@/lib/shop-client';
import { useFlashAllowance, useFlashAllowanceKnown } from '@/lib/use-flash-allowance';
import { useRunningFlash } from '@/lib/use-flash-sales';
import { PdpRefillOffer } from '@/components/mini/pdp-refill-offer';
import { useRefillOfferAdd } from '@/components/refill/use-refill-offer-add';

const addButton = () => document.querySelector('[data-testid="pdp-refill-add"]');

/**
 * Thẻ gói Refill của trang chi tiết web (trang dựng `view` ở máy chủ từ cặp công khai) kèm đường thêm giỏ dùng chung `useRefillOfferAdd` (nguồn ghi nhận `pdp`).
 * Thất bại: thẻ dựng ở máy chủ, không có truy vấn ở trình duyệt để tải lại, nên làm mới trang (gói vừa hết hàng hay đổi giá thì thẻ đổi theo).
 */
export function PdpRefillOfferBlock({ view: serverView, blocked = false, trackShown = true }: { view: PdpRefillOfferView; blocked?: boolean; trackShown?: boolean }) {
  const router = useRouter();
  // Giá Giờ vàng chỉ khi thêm 1 gói nữa còn vừa suất (cùng đường với chip và nút mua); không thì thẻ ghi giá thường như dòng giỏ sẽ tính.
  const phase = useAuthPhase();
  const cartQuery = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: phase === 'authenticated' });
  const cartLines = cartQuery.data?.items;
  const guestFlag = useGuestCartFlag();
  const guestLines = useGuestCartLines();
  const { flash } = useRunningFlash();
  const flashWithAllowance = useFlashAllowance(flash, [serverView.variationId]);
  const lines = phase === 'guest' && guestFlag.enabled ? guestLines : cartLines;
  // Giá Giờ vàng chỉ khi biết cả giỏ và suất của khách (đang tải, lỗi hoặc phiên chưa rõ = chưa biết). Giỏ đã biết mà suất chưa: ghi trường hợp xấu nhất khi giỏ đã có gói (cả dòng về giá thường).
  // Giỏ chưa biết (đang tải hoặc lỗi): thẻ ghi giá thường, có thể thấp hơn số tiền thật nếu giỏ đã có gói; chỉ xảy ra khi truy vấn giỏ lỗi hoặc chưa về.
  const cartKnown = (phase === 'guest' && !guestFlag.pending) || (phase === 'authenticated' && cartQuery.isSuccess);
  const allowanceKnown = useFlashAllowanceKnown(flash, [serverView.variationId]) && phase !== 'loading' && phase !== 'unavailable';
  const line = cartKnown ? refillFlashLine(serverView, flashWithAllowance, inCartQuantity(lines, serverView.variationId), allowanceKnown) : null;
  const view = refillCardView(serverView, allowanceKnown ? (line?.price ?? null) : null, line?.over ?? null);
  const refill = useRefillOfferAdd('pdp', ['refill-pairs', 'public', view.productId], { onRejected: () => router.refresh() });
  const onAdd = () => {
    if (blocked) return;
    refill.add(view, addButton());
  };
  return (
    <>
      <PdpRefillOffer view={view} busy={refill.busyVariationId === view.variationId} blocked={blocked} onAdd={onAdd} trackShown={trackShown} />
      {refill.feedback}
    </>
  );
}
