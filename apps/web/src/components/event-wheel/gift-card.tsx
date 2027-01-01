'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CART_EVENT_GIFT_KEY, fetchCartEventGift, setWheelGiftInCart } from '@tubutree/app-core/api/event-wheel';
import { giftShipLine } from '@tubutree/app-core/commerce/event-wheel';
import { wheelTaskCopy } from '@tubutree/app-core/commerce/wheel-tasks';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { Button, GiftCard } from '@/components/mini';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { addToCart, formatVnd } from '@/lib/shop-client';

const row = 'mt-3 flex items-center gap-3';
const sub = 'block text-caption text-[color:var(--color-text-secondary)]';

type Props = {
  subtotal: number;
  /** Phí giao đã 0đ vì lý do khác (hạng, đơn đầu, mã freeship): không mời mua thêm. */
  free?: boolean;
  /** Giỏ: kèm gợi ý mua thêm. Nút Bỏ quà có ở cả thanh toán: số nhận hàng đã nhận quà thì khách phải gỡ được quà ngay đó để đặt đơn. */
  cart?: boolean;
  empty?: boolean;
  /** Nằm trong nhóm hàng Tubu Tree của giỏ, như một dòng hàng. */
  inGroup?: boolean;
  /** Đơn không có món mua nào ngoài quà; `shippingFee` là phí theo báo giá, giỏ chưa có báo giá thì lấy phí phẳng của máy chủ. */
  giftOnly?: boolean;
  shippingFee?: number;
  /** Ngưỡng miễn phí giao của chính khách này, máy chủ trả trong giỏ. */
  minFreeship?: number;
};

export default function EventGiftCard({ subtotal, free, cart, empty, inGroup, giftOnly = empty, shippingFee, minFreeship }: Props) {
  if (free) subtotal = Infinity;
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const { data } = useQuery({ queryKey: CART_EVENT_GIFT_KEY, queryFn: () => fetchCartEventGift(coreHttp) });
  // Máy chủ miễn phí giao khi đạt bất kỳ ngưỡng nào: ngưỡng của khách (hạng, đơn đầu) có thể thấp hơn ngưỡng sự kiện.
  const gift = data?.gift && { ...data.gift, freeshipThresholdVnd: Math.min(data.gift.freeshipThresholdVnd, minFreeship ?? Infinity) };
  const paused = useOrderingPaused();
  if (!gift)
    return data?.outOfStock ? (
      <section aria-label="Quà tặng sự kiện" className="my-3 rounded-2xl bg-[var(--color-bg-surface)] p-3 mx-4 md:mx-0">
        {data.outOfStock.label}
        <small role="status" className={sub}>{data.outOfStock.line}</small>
      </section>
    ) : null;
  const run = (p: Promise<unknown>) => {
    setError('');
    void p.then(
      () => qc.invalidateQueries(),
      (e: unknown) => setError(actionErrorText(e)),
    );
  };
  return (
    <section aria-label="Quà tặng sự kiện" className={inGroup ? 'md:pb-3' : 'my-3 mx-4 md:mx-0'}>
      <GiftCard
        event
        state="event"
        card={{
          name: gift.productName,
          thumbnail: gift.imageUrl,
          listPrice: gift.listPrice ?? null,
          badge: wheelTaskCopy.giftBadge,
          qty: fillCopy('giftTrial.qty'),
          action: wheelTaskCopy.dropGift,
          sub: wheelTaskCopy.giftWithOrder,
        }}
        href={cart && gift.slug ? `/san-pham/${encodeURIComponent(gift.slug)}` : undefined}
        onChange={() => run(setWheelGiftInCart(coreHttp, gift.claimId, false))}
      />
      <div className={inGroup ? 'px-3' : undefined}>
        <p role="status" className="mt-2 text-sm text-[color:var(--color-text-primary)]">{giftOnly && !free && subtotal < gift.freeshipThresholdVnd ?fillCopy('gift.onlyShip', { fee: formatVnd(shippingFee ?? gift.flatFee), amount: formatVnd(gift.freeshipThresholdVnd) }) : giftShipLine(subtotal, gift, formatVnd)}</p>
        {cart &&
          subtotal < gift.freeshipThresholdVnd &&
          data.suggestions.map((s) => (
            <div key={s.variationId} className={row}>
              <span className="min-w-0 flex-1">
                {s.name}
                <small className={sub}>{formatVnd(s.price)}</small>
              </span>
              {paused ? <ConsultButton variant="icon" /> : (
              <Button variant="secondary" onPress={() => run(addToCart(s.variationId, 1))}>
                Thêm
              </Button>
              )}
            </div>
          ))}
        {error && <p role="alert" className="mt-2 text-caption text-danger-fg">{error}</p>}
        {cart && empty && paused && <ConsultButton fullWidth className="mt-3" />}
        {cart && empty && !paused && (
          <Link href="/thanh-toan" className={`${ui.btnPrimary} mt-3 flex w-full justify-center`}>
            Đặt đơn nhận quà
          </Link>
        )}
      </div>
    </section>
  );
}
