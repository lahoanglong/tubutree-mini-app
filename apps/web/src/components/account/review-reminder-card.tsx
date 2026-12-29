'use client';

import Link from 'next/link';
import { Star } from 'lucide-react';
import type { ReviewReminderCard } from '@tubutree/shared-types';
import { REVIEW_REMINDER_COPY, reviewReminderTotal } from '@tubutree/app-core/review-reminder';
import { reviewHref } from '@/lib/reviews-client';
import { variationLabel } from '@/lib/variation-label';

/**
 * Thẻ "Đánh giá món đã mua" ở đầu hộp thông báo (cờ `reviews.reminder_card_enabled`, cùng thẻ với Mini App `components/notifications/review-reminder-card.tsx`).
 * Mỗi món là một chạm vào đúng form đánh giá của món đó (cùng đường `reviewHref` với chi tiết đơn); phần món còn lại dẫn tới chi tiết đơn, nơi
 * "Viết đánh giá" từng món. Không có nút "Để sau": thẻ tự hết khi khách đánh giá xong hoặc đơn quá 14 ngày.
 */
export function ReviewReminderCardView({ card }: { card: ReviewReminderCard }) {
  return (
    <section aria-label={REVIEW_REMINDER_COPY.title} data-testid="review-reminder" className="mt-4 rounded-card border border-[color:var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)] p-3 shadow-card">
      <h2 className="text-sm font-semibold text-[color:var(--color-text-primary)]">{REVIEW_REMINDER_COPY.title}</h2>
      <p className="mt-0.5 text-sm text-[color:var(--color-text-secondary)]">{REVIEW_REMINDER_COPY.sub(reviewReminderTotal(card), card.orderCode)}</p>
      <ul className="mt-1 grid">
        {card.items.map((it) => (
          <li key={it.productId}>
            <Link
              href={reviewHref(it.slug, card.orderId)}
              aria-label={REVIEW_REMINDER_COPY.cta(it.name, it.variationName)}
              data-review-item={it.productId}
              className="flex min-h-11 items-center gap-2 text-sm font-semibold text-[color:var(--color-text-brand)]"
            >
              <Star className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="line-clamp-2 min-w-0 flex-1 break-words">
                {it.name}
                {variationLabel(it.variationName, 1, it.name) ? <span className="font-normal text-[color:var(--color-text-secondary)]"> · {variationLabel(it.variationName, 1, it.name)}</span> : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {card.more > 0 && (
        <Link
          href={`/tai-khoan/don-hang/${encodeURIComponent(card.orderCode)}?review=1`}
          data-review-more
          className="flex min-h-11 items-center text-sm text-[color:var(--color-text-brand)]"
        >
          {REVIEW_REMINDER_COPY.more(card.more)}
        </Link>
      )}
    </section>
  );
}
