'use client';

import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { inCartQuantity } from '@tubutree/app-core/commerce/flash-line';
import { refillCardView, refillFlashPrice, type PdpRefillOfferView } from '@tubutree/app-core/refill/refill-saving';
import { useAuthPhase } from '@/lib/auth-phase';
import { useCartKey } from '@/lib/cart-key';
import { useGuestCartFlag } from '@/lib/guest-cart/flag';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { getCart } from '@/lib/shop-client';
import { useFlashAllowance } from '@/lib/use-flash-allowance';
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
  const cartLines = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: phase === 'authenticated' }).data?.items;
  const guestFlag = useGuestCartFlag();
  const guestLines = useGuestCartLines();
  const { flash } = useRunningFlash();
  const flashWithAllowance = useFlashAllowance(flash, [serverView.variationId]);
  const lines = phase === 'guest' && guestFlag.enabled ? guestLines : cartLines;
  const view = refillCardView(serverView, refillFlashPrice(serverView, flashWithAllowance, inCartQuantity(lines, serverView.variationId)));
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
