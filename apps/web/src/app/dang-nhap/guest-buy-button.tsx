'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { ConsultButton } from '@/components/ordering-pause';
import { useAuthPhase } from '@/lib/auth-phase';
import { rememberGuestSelection } from '@/lib/checkout-selection';
import { guestCartOn } from '@/lib/guest-cart/flag';
import { addGuestLine, buyNowGuestLine, GUEST_CART_MAX_LINES, readGuestCart } from '@/lib/guest-cart/store';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { guestCheckoutOn } from '@/lib/guest-checkout/flag';
import { ui } from '@/lib/guest-ui';
import { clearPendingAdd, peekPendingAdd } from '@/lib/return-to';

/** Slug khi khách tới từ nút mua ở trang món. Nơi quay lại có tham số (vd. `?tiep=dinh-ky`) là đăng nhập để làm việc khác. */
function productSlugOf(returnTo: string | null): string | null {
  const m = /^\/san-pham\/([^/?#]+)$/.exec(returnTo ?? '');
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
}

/**
 * Lối đi tiếp cho khách đang mua dở mà bị đưa tới trang đăng nhập. Chỉ hiện khi cả giỏ khách lẫn đặt hàng không đăng nhập đang bật và thật sự có món để mua:
 * tới từ giỏ hay thanh toán thì giỏ khách còn món, tới từ trang món thì món vừa bấm mua còn nhớ. Khách tự mở trang đăng nhập không thấy gì.
 */
export function GuestBuyButton({ returnTo, config }: { returnTo: string | null; config: Pick<PublicConfig, 'webGuestCheckoutEnabled' | 'webGuestCartEnabled' | 'orderingPaused'> | undefined }) {
  const router = useRouter();
  const phase = useAuthPhase();
  const lines = useGuestCartLines();
  const [error, setError] = useState<string | null>(null);
  const slug = productSlugOf(returnTo);
  const isGuest = phase === 'guest';
  // Giữ kết quả lúc mở trang: bấm xong món chờ bị xoá nhưng nút không được biến mất trước khi trang thanh toán hiện ra.
  const hasPending = useMemo(() => isGuest && slug !== null && peekPendingAdd(slug) !== null, [isGuest, slug]);
  // Đúng đường dẫn trần: `/thanh-toan?can-dang-nhap=1` là đơn bắt buộc đăng nhập.
  const fromCart = returnTo === '/gio-hang' || returnTo === '/thanh-toan';

  if (!isGuest || !guestCheckoutOn(config) || !guestCartOn(config)) return null;
  if (!(fromCart ? lines.length > 0 : hasPending)) return null;
  if (config?.orderingPaused) {
    return (
      <div className="mt-5 w-full">
        <ConsultButton fullWidth />
      </div>
    );
  }

  const onBuy = () => {
    setError(null);
    const pending = slug === null ? null : peekPendingAdd(slug);
    if (slug !== null && pending) {
      // Cùng luật với nút ở trang món: Mua ngay bấm lại thì thay phần của lần trước, không cộng đôi.
      const res = (pending.buyNow ? buyNowGuestLine : addGuestLine)({ variationId: pending.variationId, slug, quantity: pending.quantity, maxQty: pending.maxQty });
      // Giỏ đã có đủ số còn hàng của món (`max`) thì món vẫn nằm trong giỏ: đi tiếp.
      if (!res.ok && !readGuestCart().some((l) => l.variationId === pending.variationId)) {
        setError(res.reason === 'full' ? fillWebCopy('guestCart.full', { n: GUEST_CART_MAX_LINES }) : guestCopy('reorderFailed'));
        return;
      }
      clearPendingAdd();
      rememberGuestSelection(pending.buyNow ? [pending.variationId] : null);
    } else if (returnTo === '/gio-hang') rememberGuestSelection(null);
    // Món chờ quá hạn trong lúc trang mở: về trang món thay vì mở thanh toán thiếu món.
    const ready = readGuestCart().some((l) => slug === null || l.slug === slug);
    router.replace(ready ? '/thanh-toan' : (returnTo ?? '/gio-hang'));
  };

  return (
    <div className="mt-5 w-full">
      <button type="button" data-testid="login-guest-buy" onClick={onBuy} className={`${ui.btnSecondary} w-full`}>
        {guestCopy('loginGuestBuy')}
      </button>
      {error && (
        <p role="alert" className={`mt-2 ${ui.error}`}>
          {error}
        </p>
      )}
    </div>
  );
}
