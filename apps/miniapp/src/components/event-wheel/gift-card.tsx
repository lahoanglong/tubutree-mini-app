import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'zmp-ui';
import type { CartEventGift } from '@tubutree/app-core/api/event-wheel';
import { giftShipLine } from '@tubutree/app-core/commerce/event-wheel';
import { wheelTaskCopy } from '@tubutree/app-core/commerce/wheel-tasks';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../../services/core-http';
import { getErrorMessage } from '../../services/api';
import { addToCart } from '../../services/shop-api';
import { useNotify } from '../../hooks/use-notify';
import { formatVnd } from '../../utils/format';
import { Button } from '../ui/button';
import { ConsultButton } from '../consult/consult-button';
import { useOrderingPaused } from '../consult/ordering-paused';
import { GiftCard } from '../ui/gift-card';
import '../../css/checkout-pickup.css';

const box = { margin: '.75rem 1rem', borderRadius: '1rem', background: 'var(--color-bg-surface)' };
const row = 'flex items-center gap-3';
const top3 = { marginTop: '.75rem' };
const text = { minWidth: 0, flex: 1 };
const sub = { display: 'block', color: 'var(--color-text-secondary)' };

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
  const paused = useOrderingPaused();
  if (free) subtotal = 1 / 0;
  const place = inGroup ? undefined : { margin: box.margin };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { notify } = useNotify();
  const [dropping, setDropping] = useState(false);
  const { data } = useQuery<CartEventGift>({ queryKey: ['event-wheel', 'cart-gift'], queryFn: () => coreHttp.get<CartEventGift>('/event-wheel/cart-gift') });
  // Máy chủ miễn phí giao khi đạt bất kỳ ngưỡng nào: ngưỡng của khách (hạng, đơn đầu) có thể thấp hơn ngưỡng sự kiện.
  const gift = data?.gift && { ...data.gift, freeshipThresholdVnd: Math.min(data.gift.freeshipThresholdVnd, minFreeship ?? Infinity) };
  if (!gift)
    return data?.outOfStock ? (
      <section aria-label="Quà tặng sự kiện" className="p-3" style={{ ...box, ...(inGroup && { margin: 0 }) }}>
        {data.outOfStock.label}
        <small role="status" style={sub}>{data.outOfStock.line}</small>
      </section>
    ) : null;
  const run = (p: Promise<unknown>) =>
    p.then(
      () => qc.invalidateQueries(),
      (e: unknown) => notify({ text: getErrorMessage(e), type: 'error' }),
    );
  return (
    <section aria-label="Quà tặng sự kiện" style={place}>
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
        onOpen={cart && gift.slug ? () => navigate(`/product/${gift.slug}`) : undefined}
        busy={dropping}
        onChange={() => {
          setDropping(true);
          void run(coreHttp.post(`/event-wheel/gifts/${gift.claimId}/cart`, { on: false })).finally(() => setDropping(false));
        }}
      />
      <p role="status" style={{ marginTop: '.5rem', padding: inGroup ? '0 .75rem' : 0, fontSize: 'var(--type-body-sm-size)' }}>{giftOnly && !free && subtotal < gift.freeshipThresholdVnd ?fillCopy('gift.onlyShip', { fee: formatVnd(shippingFee ?? gift.flatFee), amount: formatVnd(gift.freeshipThresholdVnd) }) : giftShipLine(subtotal, gift, formatVnd)}</p>
      {cart &&
        !paused &&
        subtotal < gift.freeshipThresholdVnd &&
        data.suggestions.map((s) => (
          <div key={s.variationId} className={row} style={{ ...top3, padding: inGroup ? '0 .75rem' : 0 }}>
            <span style={text}>
              {s.name}
              <small style={sub}>{formatVnd(s.price)}</small>
            </span>
            <Button variant="secondary" onPress={() => run(addToCart(s.variationId, 1))}>Thêm</Button>
          </div>
        ))}
      {cart && empty &&
        (paused ? (
          <ConsultButton fullWidth style={top3} />
        ) : (
          <Button fullWidth style={top3} onPress={() => navigate('/checkout')}>
            Đặt đơn nhận quà
          </Button>
        ))}
    </section>
  );
}
