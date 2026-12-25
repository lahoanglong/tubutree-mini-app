import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'zmp-ui';
import type { CartEventGift } from '@tubutree/app-core/api/event-wheel';
import { giftShipLine } from '@tubutree/app-core/commerce/event-wheel';
import { coreHttp } from '../../services/core-http';
import { getErrorMessage } from '../../services/api';
import { addToCart } from '../../services/shop-api';
import { useNotify } from '../../hooks/use-notify';
import { formatVnd } from '../../utils/format';
import { Button } from '../ui/button';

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
};

export default function EventGiftCard({ subtotal, free, cart, empty }: Props) {
  if (free) subtotal = 1 / 0;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { notify } = useNotify();
  const { data } = useQuery<CartEventGift>({ queryKey: ['event-wheel', 'cart-gift'], queryFn: () => coreHttp.get<CartEventGift>('/event-wheel/cart-gift') });
  const gift = data?.gift;
  if (!gift)
    return data?.outOfStock ? (
      <section aria-label="Quà tặng sự kiện" className="p-3" style={box}>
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
    <section aria-label="Quà tặng sự kiện" className="p-3" style={box}>
      <div className={row}>
        <span style={text}>
          {gift.productName}
          <small style={sub}>Quà tặng sự kiện · 0đ · số lượng 1</small>
        </span>
        <Button variant="ghost" onPress={() => run(coreHttp.post(`/event-wheel/gifts/${gift.claimId}/cart`, { on: false }))}>Bỏ quà</Button>
      </div>
      <p role="status" style={{ marginTop: '.5rem' }}>{giftShipLine(subtotal, gift, formatVnd)}</p>
      {cart &&
        subtotal < gift.freeshipThresholdVnd &&
        data.suggestions.map((s) => (
          <div key={s.variationId} className={row} style={top3}>
            <span style={text}>
              {s.name}
              <small style={sub}>{formatVnd(s.price)}</small>
            </span>
            <Button variant="secondary" onPress={() => run(addToCart(s.variationId, 1))}>Thêm</Button>
          </div>
        ))}
      {cart && empty && (
        <Button fullWidth style={top3} onPress={() => navigate('/checkout')}>
          Đặt đơn nhận quà
        </Button>
      )}
    </section>
  );
}
