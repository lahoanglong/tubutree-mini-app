import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'zmp-ui';
import { CART_EVENT_GIFT_KEY, fetchCartEventGift, setWheelGiftInCart, type CartEventGift } from '@tubutree/app-core/api/event-wheel';
import { giftShipLine } from '@tubutree/app-core/commerce/event-wheel';
import { coreHttp } from '../../services/core-http';
import { getErrorMessage } from '../../services/api';
import { addToCart } from '../../services/shop-api';
import { useNotify } from '../../hooks/use-notify';
import { formatVnd } from '../../utils/format';
import { Button } from '../ui/button';

const row = 'mt-3 flex items-center gap-3';
const text = 'min-w-0 flex-1';
const sub = 'block text-[color:var(--color-text-secondary)]';

type Props = {
  subtotal: number;
  /** Giỏ: kèm gợi ý mua thêm và nút bỏ quà. Thanh toán: chỉ dòng quà. */
  cart?: boolean;
  empty?: boolean;
};

export default function EventGiftCard({ subtotal, cart, empty }: Props) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { notify } = useNotify();
  const { data } = useQuery<CartEventGift>({ queryKey: CART_EVENT_GIFT_KEY, queryFn: () => fetchCartEventGift(coreHttp) });
  const gift = data?.gift;
  if (!gift) return null;
  const run = (p: Promise<unknown>) =>
    p.then(
      () => qc.invalidateQueries(),
      (e: unknown) => notify({ text: getErrorMessage(e), type: 'error' }),
    );
  return (
    <section aria-label="Quà tặng sự kiện" className="mx-4 my-3 rounded-2xl bg-[var(--color-bg-surface)] p-3">
      <div className="flex items-center gap-3">
        <span className={text}>
          {gift.productName}
          <small className={sub}>Quà tặng sự kiện · 0đ · số lượng 1</small>
        </span>
        {cart && <Button variant="ghost" onPress={() => run(setWheelGiftInCart(coreHttp, gift.claimId, false))}>Bỏ quà</Button>}
      </div>
      <p role="status" className="mt-2">{giftShipLine(subtotal, gift, formatVnd)}</p>
      {cart &&
        subtotal < gift.freeshipThresholdVnd &&
        data.suggestions.map((s) => (
          <div key={s.variationId} className={row}>
            <span className={text}>
              {s.name}
              <small className={sub}>{formatVnd(s.price)}</small>
            </span>
            <Button variant="secondary" onPress={() => run(addToCart(s.variationId, 1))}>Thêm</Button>
          </div>
        ))}
      {cart && empty && (
        <Button fullWidth className="mt-3" onPress={() => navigate('/checkout')}>
          Đặt đơn nhận quà
        </Button>
      )}
    </section>
  );
}
