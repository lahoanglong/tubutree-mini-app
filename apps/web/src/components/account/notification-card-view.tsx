import type { NotificationCardLines } from '@tubutree/app-core/notification-card';

/**
 * Thẻ trong dòng thông báo (TB-54, cờ `notify.cards_enabled` bật ở API; tắt thì tin không có `payload.card` và dòng giữ DOM cũ).
 * Chỉ chữ và token thiết kế, không ảnh, không gọi mạng. Cùng dữ liệu và chữ với bản Mini (`components/notifications/notification-card-view.tsx`).
 */
export function NotificationCardView({ card }: { card: NotificationCardLines }) {
  return (
    <span data-testid="notification-card" data-card-kind={card.kind} data-card-state={card.state} className="mt-1 block rounded-card bg-[var(--color-bg-subtle)] p-2 tabular-nums">
      <span className="block text-base font-semibold text-[color:var(--color-text-primary)]">{card.figure}</span>
      {card.detail && <span className="mt-0.5 block text-xs text-[color:var(--color-text-secondary)]">{card.detail}</span>}
    </span>
  );
}
