import Link from 'next/link';
import { buildParcelCards, type ParcelCard, type ParcelOrderInput } from '@tubutree/app-core/commerce/parcel-timeline';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { mini } from '@/components/order-mobile/mobile-ui';
import { ui } from '@/lib/guest-ui';
import { orderDetailHref, orderStatusLabel } from '@/lib/order-view';

function ParcelRow({ card }: { card: ParcelCard }) {
  const body = (
    <>
      <span className="flex items-baseline justify-between gap-x-2">
        <span data-testid="parcel-title" className="text-sm font-semibold text-[color:var(--color-text-primary)]">
          {card.title}
        </span>
        <span className={`whitespace-nowrap text-caption tabular-nums ${card.current ? 'font-semibold text-[color:var(--color-text-primary)]' : 'text-[color:var(--color-text-secondary)]'}`}>
          {card.current ? `${card.code} · ${fillCopy('parcel.here')}` : card.code}
        </span>
      </span>
      <span className="block text-caption text-[color:var(--color-text-secondary)]">
        {orderStatusLabel(card.status)}
        {card.eta && (
          <>
            {' · '}
            <span data-testid="parcel-eta" className="font-semibold tabular-nums text-[color:var(--color-text-brand)]">
              {card.eta}
            </span>
          </>
        )}
      </span>
    </>
  );
  return (
    <li data-testid={`parcel-${card.code}`} data-kind={card.kind} aria-current={card.current ? 'true' : undefined}>
      {card.current ? (
        <div className="py-2">{body}</div>
      ) : (
        <Link href={orderDetailHref(card.code)} aria-label={fillCopy('parcel.open', { code: card.code })} className="block min-h-11 py-2">
          {body}
        </Link>
      )}
    </li>
  );
}

/**
 * Các kiện của lần đặt tách theo nơi giao (Tubu Tree / Thực phẩm / Hoa): mỗi kiện một dòng (tên kiện, mã, trạng thái, lịch giao); kiện khác dẫn sang đơn đó.
 * Tiến trình và hỗ trợ đã có ở trang nên không lặp. Đơn không bị tách thì không vẽ gì. Nguồn song song: apps/miniapp/src/components/orders/order-parcels.tsx.
 */
export function OrderParcels({ order, now, currentTubuEta, className = '' }: { order: ParcelOrderInput; now: number; currentTubuEta?: string | null; className?: string }) {
  const cards = buildParcelCards(order, { now: new Date(now), currentTubuEta });
  if (cards.length === 0) return null;
  return (
    <section data-testid="order-parcels" aria-labelledby="order-parcels-title" className={`p-4 ${ui.card} ${mini.band} ${className}`}>
      <h2 id="order-parcels-title" className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
        {fillCopy('parcel.title')}
      </h2>
      <ul className="mt-1 divide-y divide-[var(--color-border-subtle)]">
        {cards.map((c) => (
          <ParcelRow key={c.code} card={c} />
        ))}
      </ul>
    </section>
  );
}
