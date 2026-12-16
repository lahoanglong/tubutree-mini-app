import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'zmp-ui';
import { MessageCircle, Phone } from 'lucide-react';
import { buildParcelCards, type ParcelCard, type ParcelOrderInput } from '@tubutree/app-core/commerce/parcel-timeline';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Box } from '../ui/box';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Text } from '../ui/text';
import { rowKeyboardProps } from '../ui/row-keyboard';
import { OrderTimelineTracker } from './order-timeline-tracker';
import { once } from '../support-contact';
import { DEFAULT_SUPPORT, fetchSupportContact } from '../../pages/about-data';
import { callPhone } from '../../services/zmp-bridge';
import { useAuthPhase } from '../../hooks/use-auth-phase';
import { usePublicConfig } from '../../hooks/use-public-config';
import { viOrderStatus } from '../../i18n/vi-orders';
import { formatVnd } from '../../utils/format';

/** Hỗ trợ một chạm cho một kiện: vào chat kèm mã đơn khi chat bật và đã đăng nhập, không thì gọi hotline. */
function ParcelSupport({ code }: { code: string }) {
  const navigate = useNavigate();
  const chatOn = usePublicConfig().chat?.enabled === true;
  const loggedIn = useAuthPhase() === 'authenticated';
  const supportQ = useQuery({ queryKey: ['support-contact'], queryFn: fetchSupportContact, staleTime: 10 * 60_000 });
  const callingRef = useRef(false);
  const hotline = supportQ.data?.hotline || DEFAULT_SUPPORT.hotline || '';
  const chat = chatOn && loggedIn;
  return (
    <Box data-testid="parcel-support" data-via={chat ? 'chat' : 'tel'}>
      <Button
        variant="secondary"
        fullWidth
        icon={chat ? MessageCircle : Phone}
        aria-label={fillCopy('parcel.supportAria', { code })}
        onPress={() => (chat ? navigate(`/chat?order=${encodeURIComponent(code)}`) : void once(callingRef, () => callPhone(hotline)))}
      >
        {fillCopy('parcel.support')}
      </Button>
    </Box>
  );
}

function ParcelItem({ card, now, onOpen }: { card: ParcelCard; now: number; onOpen: (code: string) => void }) {
  return (
    <Box data-testid={`parcel-${card.code}`} data-kind={card.kind} aria-current={card.current ? 'true' : undefined}>
      <Card variant="outline">
        <Box flex alignItems="baseline" justifyContent="space-between">
          <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>
            {card.title}
          </Text>
          <Text variant="caption" tone="secondary" as="div">
            {card.scope}
          </Text>
        </Box>
        <Box
          mt={1}
          {...(card.current ? {} : { role: 'link', ...rowKeyboardProps(), 'aria-label': fillCopy('parcel.open', { code: card.code }), onClick: () => onOpen(card.code), className: 'tubu-press', py: 2 })}
          style={card.current ? undefined : { cursor: 'pointer' }}
        >
          <Text variant="caption" tone={card.current ? 'primary' : 'secondary'} as="div" numeric style={{ fontWeight: 600 }}>
            {card.current ? `${card.code} · ${fillCopy('parcel.here')}` : card.code}
          </Text>
          <Text variant="caption" tone="secondary" as="div">
            {card.fulfiller ? `${card.fulfiller} giao · ` : ''}
            {viOrderStatus[card.status] ?? card.status} · {formatVnd(card.total)}
          </Text>
        </Box>
        <Box mt={2}>
          <OrderTimelineTracker steps={card.steps} now={now} />
        </Box>
        {card.eta && (
          <Box data-testid="parcel-eta" mt={2}>
            <Text variant="body-sm" tone="brand" as="div" style={{ fontWeight: 600 }}>
              {card.eta}
            </Text>
          </Box>
        )}
        <Box mt={2}>
          <ParcelSupport code={card.code} />
        </Box>
      </Card>
    </Box>
  );
}

/**
 * Các kiện của lần đặt tách theo nơi giao (Tubu Tree / Thực phẩm / Hoa): mỗi kiện một thẻ có tiến trình, lịch giao dự kiến và nút hỏi một chạm.
 * Thay khối "Đơn cùng lần đặt" cũ; đơn không bị tách thì không vẽ gì. Nguồn song song: apps/web/src/components/orders/order-parcels.tsx.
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
        <Text variant="caption" tone="secondary" as="div">
          {fillCopy('parcel.note', { n: String(cards.length) })}
        </Text>
        <Box mt={3} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-md)' }}>
          {cards.map((c) => (
            <ParcelItem key={c.code} card={c} now={now} onOpen={(code) => navigate(`/order/${code}`)} />
          ))}
        </Box>
      </Box>
    </section>
  );
}
