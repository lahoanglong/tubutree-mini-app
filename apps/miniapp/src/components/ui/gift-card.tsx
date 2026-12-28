import type { GiftTrialCardView } from '@tubutree/app-core/commerce/gift-trial';
import { Text } from './text';
import { Badge } from './badge';
import { PriceTag } from './price-tag';
import { ProductThumb } from './product-thumb';

export interface GiftCardProps {
  card: GiftTrialCardView;
  state: string;
  busy?: boolean;
  /** Bấm "Đổi quà": nơi gọi mở tấm chọn quà. */
  onChange: () => void;
  /** Quà vòng quay: nút làm việc ngay (Bỏ quà), không mở tấm chọn. */
  event?: boolean;
}

/**
 * Thẻ quà tặng 0đ ở Giỏ, một dòng hàng như món thường: ảnh, nhãn "Quà tặng", tên, giá gốc gạch → 0đ, SL x1 và nút "Đổi quà".
 * Kiểu dáng ở `.tubu-gift-card` (css/checkout-pickup.css).
 */
export function GiftCard({ card, state, busy = false, onChange, event = false }: GiftCardProps) {
  return (
    <div className="tubu-gift-card" data-testid={event ? 'event-gift-row' : 'gift-trial-row'} data-state={state}>
      <div className="tubu-gift-card-main">
        <ProductThumb src={card.thumbnail} alt="" size={64} />
        <div className="tubu-gift-col">
          <Badge tone="promo" size="sm" style={{ alignSelf: 'flex-start' }}>
            {card.badge}
          </Badge>
          <Text variant="body-sm" as="span" className="tubu-gift-trial-label">
            {card.name}
          </Text>
          <div className="tubu-gift-card-price">
            <PriceTag value={0} compareAt={card.listPrice} size="sm" tone="deal" />
            <Text variant="caption" tone="secondary" as="span">
              {card.qty}
            </Text>
          </div>
        </div>
        <button
          type="button"
          className="tubu-press tubu-hit-44 tubu-gift-trial-action"
          data-testid={event ? 'event-gift-drop' : 'gift-trial-change'}
          aria-haspopup={event ? undefined : 'dialog'}
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={onChange}
        >
          {card.action}
        </button>
      </div>
      {card.sub && (
        <Text variant="caption" tone="secondary" as="span" numeric>
          {card.sub}
        </Text>
      )}
    </div>
  );
}
