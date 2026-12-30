import Link from 'next/link';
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
  /** Trang món của quà: có thì ảnh và tên là liên kết. */
  href?: string;
}

/**
 * Thẻ quà tặng 0đ ở Giỏ, cùng chữ và cùng số đo với `GiftCard` của Mini App: ảnh 64, nhãn "Quà tặng", tên, giá gốc gạch → 0đ, SL x1, nút "Đổi quà".
 */
export function GiftCard({ card, state, busy = false, onChange, event = false, href }: GiftCardProps) {
  const item = (
    <>
      <ProductThumb src={card.thumbnail} alt="" size={64} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 break-words">
        <Badge tone="promo" size="sm" className="self-start">
          {card.badge}
        </Badge>
        <Text variant="body-sm" as="span" className="line-clamp-2">
          {card.name}
        </Text>
        <div className="flex items-baseline gap-2">
          <PriceTag value={0} compareAt={card.listPrice} size="sm" tone="deal" />
          <Text variant="caption" tone="secondary" as="span">
            {card.qty}
          </Text>
        </div>
      </div>
    </>
  );
  return (
    <div
      data-testid={event ? 'event-gift-row' : 'gift-trial-row'}
      data-state={state}
      className="tubu-gift-card mt-2 flex flex-col gap-1 rounded-card border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-2 tabular-nums"
    >
      <div className="flex items-center gap-2">
        {href ? (
          <Link href={href} className="flex min-w-0 flex-1 items-center gap-2 active:opacity-70">
            {item}
          </Link>
        ) : (
          item
        )}
        <button
          type="button"
          data-testid={event ? 'event-gift-drop' : 'gift-trial-change'}
          aria-haspopup={event ? undefined : 'dialog'}
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={onChange}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-end text-[length:var(--type-body-sm-size)] font-semibold text-[color:var(--color-text-brand)] active:opacity-70 disabled:text-[color:var(--color-text-tertiary)]"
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
