'use client';

import { useCallback, useEffect, useRef } from 'react';
import { CHECKOUT_STEPS, type CheckoutLastStep, type CheckoutStep } from '@tubutree/shared-types';
import { onPageHide, takeCheckoutEntry, trackPurchase } from '@/lib/analytics';
import { trackMeta, type MetaLine } from '@/lib/meta-track';

const PAYMENT_METHOD_RE = /^[A-Za-z_]{2,32}$/;

interface Funnel {
  started: boolean;
  /** Bước xa nhất đã tới (theo thứ tự CHECKOUT_STEPS): khách quay lại sửa địa chỉ sau khi đã bấm đặt vẫn tính là bỏ dở ở bước đặt. */
  lastStep: CheckoutLastStep;
  /** Bước xảy ra trước `checkout_started` (khách mới chưa có địa chỉ: tạo địa chỉ rồi mới có báo giá): phát ngay sau nó để thứ tự phễu đúng. */
  pending: { step: CheckoutStep; paymentMethod?: string }[];
  ordered: boolean;
  abandoned: boolean;
  mounted: boolean;
}

export interface CheckoutFunnel {
  /** Khách tự làm một bước (lưu địa chỉ mới, đổi cách thanh toán, bấm Đặt hàng). */
  step: (step: CheckoutStep, paymentMethod?: string) => void;
  /** Đơn đã tạo (kể cả chuyển sang trang chuyển khoản): từ đây rời trang không còn là bỏ dở. */
  ordered: (paid?: number) => void;
}

const rank = (s: CheckoutLastStep) => (s === 'started' ? -1 : CHECKOUT_STEPS.indexOf(s));

/**
 * Phễu của màn thanh toán web: `checkout_started` một lần cho báo giá thành công đầu tiên (như Mini App), `checkout_step` cho từng bước,
 * `checkout_abandoned` tối đa một lần khi rời màn (đổi trang hoặc đóng tab) mà chưa đặt được đơn. Chưa có `checkout_started` thì không có gì để bỏ dở.
 * `guest`: khách vãng lai phải điền xong địa chỉ mới có báo giá, phần lớn rời trước đó, nên bước và bỏ dở tính từ lúc màn có hàng. `checkout_started`
 * vẫn chờ báo giá vì phễu theo khu đọc nó là "địa chỉ giao hợp lệ". Màn khách tự gửi Meta Pixel.
 */
export function useCheckoutFunnel({
  quoteReady,
  itemCount,
  addressId,
  lines = [],
  value,
  zones,
  guest = false,
}: {
  guest?: boolean;
  quoteReady: boolean;
  itemCount: number;
  addressId: string | null;
  lines?: readonly MetaLine[];
  value?: number;
  /** Khu có hàng trong lần thanh toán (`checkoutZonesProp`), gửi kèm `checkout_started` cho phễu theo khu của Admin. */
  zones?: string;
}): CheckoutFunnel {
  // Dòng hàng và số tiền đang thanh toán, cho Meta Pixel (InitiateCheckout, Purchase): chỉ SKU, giá, số lượng.
  const meta = useRef({ lines, value });
  meta.current = { lines, value };
  const f = useRef<Funnel>({ started: false, lastStep: 'started', pending: [], ordered: false, abandoned: false, mounted: false });

  const emit = useCallback((step: CheckoutStep, paymentMethod?: string) => {
    const st = f.current;
    if (rank(step) > rank(st.lastStep)) st.lastStep = step;
    trackPurchase('checkout_step', paymentMethod && PAYMENT_METHOD_RE.test(paymentMethod) ? { step, paymentMethod } : { step });
  }, []);

  const step = useCallback(
    (s: CheckoutStep, paymentMethod?: string) => {
      const st = f.current;
      if (st.ordered) return;
      if (!st.started && !guest) st.pending.push({ step: s, ...(paymentMethod ? { paymentMethod } : {}) });
      else emit(s, paymentMethod);
    },
    [emit, guest],
  );

  // Ref giữ nguyên khi giỏ khách vơi đi sau đó: đã mở màn có hàng thì rời đi vẫn là bỏ dở.
  const openedAsGuest = useRef(false);
  if (guest && itemCount > 0) openedAsGuest.current = true;

  useEffect(() => {
    const st = f.current;
    if (!quoteReady || st.started) return;
    st.started = true;
    trackPurchase('checkout_started', { entry: takeCheckoutEntry(), itemCount: Math.min(500, Math.max(0, itemCount)), ...(zones ? { zones } : {}) });
    if (!guest) trackMeta('InitiateCheckout', meta.current.lines, meta.current.value);
    // Địa chỉ mặc định được chọn sẵn trước khi có báo giá: đó là lần "có địa chỉ cho đơn" đầu tiên, trừ khi khách đã tự lưu địa chỉ mới (nằm trong `pending`).
    if (addressId && !st.pending.some((p) => p.step === 'address_saved')) emit('address_saved');
    for (const p of st.pending.splice(0)) emit(p.step, p.paymentMethod);
    // Báo giá đầu tiên là lần đầu khách thấy phí giao.
    emit('shipping_quote_shown');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ theo lần báo giá thành công đầu tiên
  }, [quoteReady]);

  useEffect(() => {
    const st = f.current;
    st.mounted = true;
    const abandon = () => {
      if (!(st.started || openedAsGuest.current) || st.ordered || st.abandoned) return;
      st.abandoned = true;
      trackPurchase('checkout_abandoned', { lastStep: st.lastStep });
    };
    const off = onPageHide(abandon);
    return () => {
      off();
      st.mounted = false;
      // StrictMode gỡ rồi gắn lại effect ngay trong cùng lượt: chờ một nhịp, còn gắn lại thì không phải khách rời màn.
      setTimeout(() => {
        if (!st.mounted) abandon();
      }, 0);
    };
  }, []);

  const ordered = useCallback((paid?: number) => {
    f.current.ordered = true;
    if (!guest) trackMeta('Purchase', meta.current.lines, paid ?? meta.current.value);
  }, [guest]);

  return { step, ordered };
}
