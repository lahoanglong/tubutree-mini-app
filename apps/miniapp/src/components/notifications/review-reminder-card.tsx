import { Star } from 'lucide-react';
import type { ReviewReminderCard } from '@tubutree/shared-types';
import { REVIEW_REMINDER_COPY, reviewReminderTotal } from '@tubutree/app-core/review-reminder';
import { Card } from '../ui/card';
import { Icon } from '../ui/icon';
import { linkKeyboardProps } from '../ui/row-keyboard';
import { SectionTitle } from '../ui/section-title';
import { Text } from '../ui/text';
import { haptic } from '../../utils/haptic';
import { joinVariationLine, variationLabel } from '../../utils/variation-label';

/**
 * Thẻ "Đánh giá món đã mua" ở đầu hộp thông báo (cờ `reviews.reminder_card_enabled`, cùng thẻ với web `components/account/review-reminder-card.tsx`).
 * Mỗi món là một chạm vào đúng form đánh giá của món đó (cùng đường `navigate('/product/:slug', { state: { reviewOrderId } })` với chi tiết đơn);
 * phần món còn lại dẫn tới chi tiết đơn (`?review=1` cuộn tới món đầu còn viết được). Không có nút "Để sau": thẻ tự hết khi khách đánh giá xong
 * hoặc đơn quá 14 ngày.
 */
export function ReviewReminderCardView({ card, navigate }: { card: ReviewReminderCard; navigate: (to: string, opts?: { state?: unknown }) => void }) {
  return (
    <section aria-label={REVIEW_REMINDER_COPY.title} data-testid="review-reminder">
      <Card variant="outline">
        <SectionTitle>{REVIEW_REMINDER_COPY.title}</SectionTitle>
        <Text variant="body-sm" tone="secondary" as="div">
          {REVIEW_REMINDER_COPY.sub(reviewReminderTotal(card), card.orderCode)}
        </Text>
        {card.items.map((it) => (
          <div
            key={it.productId}
            role="link"
            {...linkKeyboardProps()}
            aria-label={REVIEW_REMINDER_COPY.cta(it.name, it.variationName)}
            data-review-item={it.productId}
            className="tubu-press tubu-review-reminder-row"
            onClick={() => {
              haptic('light');
              navigate(`/product/${it.slug}`, { state: { reviewOrderId: card.orderId } });
            }}
          >
            <Icon icon={Star} size="sm" tone="brand" />
            <Text variant="body-sm" as="span" style={{ fontWeight: 600, color: 'var(--color-text-brand)' }}>
              {it.name}
              {joinVariationLine('', variationLabel(it.variationName, 1, it.name))}
            </Text>
          </div>
        ))}
        {card.more > 0 && (
          <div
            role="link"
            {...linkKeyboardProps()}
            data-review-more
            className="tubu-press tubu-review-reminder-row"
            onClick={() => {
              haptic('light');
              navigate(`/order/${card.orderCode}?review=1`);
            }}
          >
            <Text variant="body-sm" as="span" style={{ color: 'var(--color-text-brand)' }}>
              {REVIEW_REMINDER_COPY.more(card.more)}
            </Text>
          </div>
        )}
      </Card>
    </section>
  );
}
