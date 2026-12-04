import type { NotificationCardLines } from '@tubutree/app-core/notification-card';
import { Card } from '../ui/card';
import { Text } from '../ui/text';

/**
 * Thẻ trong dòng thông báo (TB-54, cờ `notify.cards_enabled` bật ở API; tắt thì tin không có `payload.card` và dòng giữ DOM cũ).
 * Chỉ chữ và token thiết kế, không ảnh, không gọi mạng. Cùng dữ liệu và chữ với bản web (`components/account/notification-card-view.tsx`).
 */
export function NotificationCardView({ card }: { card: NotificationCardLines }) {
  return (
    <Card variant="flat" padding={8} style={{ marginTop: 'var(--space-stack-xs)' }}>
      <div data-testid="notification-card" data-card-kind={card.kind} data-card-state={card.state}>
        <Text variant="body-md" as="div" numeric style={{ fontWeight: 600 }}>
          {card.figure}
        </Text>
        {card.detail && (
          <Text variant="caption" tone="secondary" as="div" style={{ marginTop: 'var(--space-stack-xs)' }}>
            {card.detail}
          </Text>
        )}
      </div>
    </Card>
  );
}
