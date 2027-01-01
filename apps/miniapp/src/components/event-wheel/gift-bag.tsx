import type { WheelGift } from '@tubutree/app-core/api/event-wheel';
import { Button } from '../ui/button';
import { wheelTaskCopy } from '@tubutree/app-core/commerce/wheel-tasks';
import { Heading, Text } from '../ui/text';
import { useOrderingPaused } from '../consult/ordering-paused';
import { bareButton } from './prize-grid';
import { plainList, taskCard } from './task-row';
import { PrizeThumb } from './wheel-face';

const row = { gap: '.75rem', minWidth: 0 };

/** Túi quà của tôi: dùng dưới vòng quay và khi vòng quay đã đóng mà khách còn quà. `slugOf`: đường dẫn món của quà, có thì chạm vào quà mở trang món. */
export function GiftBag({
  gifts,
  note,
  onTake,
  slugOf,
  onOpen,
}: {
  gifts: WheelGift[];
  note?: string;
  onTake: (gift: WheelGift) => void;
  slugOf?: (gift: WheelGift) => string | null | undefined;
  onOpen?: (slug: string) => void;
}) {
  const paused = useOrderingPaused();
  return (
    <section aria-label="Túi quà của tôi" style={taskCard}>
      <Heading variant="title-sm" font="ui">Túi quà của tôi</Heading>
      {note && <p role="status" style={{ marginTop: '.25rem', color: 'var(--color-text-secondary)' }}>{note}</p>}
      <ul style={plainList}>
        {gifts.map((g) => {
          const slug = (g.live ? g.slug : null) ?? slugOf?.(g);
          const item = (
            <span className="flex items-center" style={row}>
              <span style={{ flexShrink: 0, width: '3.5rem', height: '3.5rem', ...(g.live ? undefined : { opacity: 0.5, filter: 'grayscale(1)' }) }}>
                <PrizeThumb url={g.imageUrl} px={56} />
              </span>
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'break-word' }}>
                <Text variant="body-sm" style={{ display: 'block' }}>
                  {g.label}
                </Text>
                <Text variant="caption" tone="secondary" style={{ display: 'block' }}>
                  {g.sub}
                </Text>
                {g.live && (
                  <Text variant="caption" tone="secondary" style={{ display: 'block' }}>
                    {wheelTaskCopy.giftWithOrder}
                  </Text>
                )}
              </span>
            </span>
          );
          return (
            <li key={g.id} className="flex items-center" style={{ ...row, marginTop: '.75rem' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                {slug && onOpen ? (
                  <button type="button" className="tubu-press-card" style={bareButton} onClick={() => onOpen(slug)}>
                    {item}
                  </button>
                ) : (
                  item
                )}
              </div>
              {g.live && !paused && (
                <Button style={{ flexShrink: 0, minWidth: 0, padding: '0 .75rem' }} onPress={() => onTake(g)}>
                  {g.status === 'IN_CART' ? 'Xem giỏ' : 'Nhận quà ngay'}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
