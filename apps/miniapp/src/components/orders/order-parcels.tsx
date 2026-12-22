import { useNavigate } from 'zmp-ui';
import { buildParcelCards, type ParcelCard, type ParcelOrderInput } from '@tubutree/app-core/commerce/parcel-timeline';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Box } from '../ui/box';
import { Text } from '../ui/text';
import { rowKeyboardProps } from '../ui/row-keyboard';
import { viOrderStatus } from '../../i18n/vi-orders';

function ParcelRow({ card, onOpen }: { card: ParcelCard; onOpen: (code: string) => void }) {
  const tap = card.current ? {} : { role: 'link', ...rowKeyboardProps(), 'aria-label': fillCopy('parcel.open', { code: card.code }), onClick: () => onOpen(card.code), className: 'tubu-press' };
  return (
    <li data-testid={`parcel-${card.code}`} data-kind={card.kind} aria-current={card.current ? 'true' : undefined}>
      <Box py={2} {...tap} style={card.current ? undefined : { cursor: 'pointer' }}>
        <Box flex alignItems="baseline" justifyContent="space-between" style={{ gap: 'var(--space-inline-sm)' }}>
          <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>
            {card.title}
          </Text>
          <Text variant="caption" tone={card.current ? 'primary' : 'secondary'} as="div" numeric style={{ whiteSpace: 'nowrap' }}>
            {card.current ? `${card.code} · ${fillCopy('parcel.here')}` : card.code}
          </Text>
        </Box>
        <Text variant="caption" tone="secondary" as="div">
          {viOrderStatus[card.status] ?? card.status}
          {card.eta && (
            <>
              {' · '}
              <span data-testid="parcel-eta" style={{ color: 'var(--color-text-brand)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {card.eta}
              </span>
            </>
          )}
        </Text>
      </Box>
    </li>
  );
}

/**
 * Các kiện của lần đặt tách theo nơi giao (Tubu Tree / Thực phẩm / Hoa): mỗi kiện một dòng (tên kiện, mã, trạng thái, lịch giao); chạm kiện khác thì sang đơn đó.
 * Tiến trình và hỗ trợ đã có ở trang nên không lặp. Đơn không bị tách thì không vẽ gì. Nguồn song song: apps/web/src/components/orders/order-parcels.tsx.
 */
export function OrderParcels({ order, now, currentTubuEta }: { order: ParcelOrderInput; now: number; currentTubuEta?: string | null }) {
  const navigate = useNavigate();
  const cards = buildParcelCards(order, { now: new Date(now), currentTubuEta });
  if (cards.length === 0) return null;
  return (
    <section data-testid="order-parcels" aria-label={fillCopy('parcel.title')}>
      <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)' }}>
        <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>
          {fillCopy('parcel.title')}
        </Text>
        <Box mt={1}>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {cards.map((c) => (
              <ParcelRow key={c.code} card={c} onOpen={(code) => navigate(`/order/${code}`)} />
            ))}
          </ul>
        </Box>
      </Box>
    </section>
  );
}
