'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CART_EVENT_GIFT_KEY, fetchCartEventGift, setWheelGiftInCart } from '@tubutree/app-core/api/event-wheel';
import { giftShipLine } from '@tubutree/app-core/commerce/event-wheel';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { Button } from '@/components/mini';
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
};

export default function EventGiftCard({ subtotal, free, cart, empty }: Props) {
  if (free) subtotal = Infinity;
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const { data } = useQuery({ queryKey: CART_EVENT_GIFT_KEY, queryFn: () => fetchCartEventGift(coreHttp) });
  const gift = data?.gift;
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
    <section aria-label="Quà tặng sự kiện" className="my-3 rounded-2xl bg-[var(--color-bg-surface)] p-3 mx-4 md:mx-0">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          {gift.productName}
          <small className={sub}>Quà tặng sự kiện · 0đ · số lượng 1</small>
        </span>
        <Button variant="ghost" onPress={() => run(setWheelGiftInCart(coreHttp, gift.claimId, false))}>
          Bỏ quà
        </Button>
      </div>
      <p role="status" className="mt-2 text-sm text-[color:var(--color-text-primary)]">{giftShipLine(subtotal, gift, formatVnd)}</p>
      {cart &&
        subtotal < gift.freeshipThresholdVnd &&
        data.suggestions.map((s) => (
          <div key={s.variationId} className={row}>
            <span className="min-w-0 flex-1">
              {s.name}
              <small className={sub}>{formatVnd(s.price)}</small>
            </span>
            <Button variant="secondary" onPress={() => run(addToCart(s.variationId, 1))}>
              Thêm
            </Button>
          </div>
        ))}
      {error && <p role="alert" className="mt-2 text-caption text-danger-fg">{error}</p>}
      {cart && empty && (
        <Link href="/thanh-toan" className={`${ui.btnPrimary} mt-3 flex w-full justify-center`}>
          Đặt đơn nhận quà
        </Link>
      )}
    </section>
  );
}
