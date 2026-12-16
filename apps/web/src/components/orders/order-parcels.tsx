'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MessageCircle, Phone } from 'lucide-react';
import { buildParcelCards, type ParcelCard, type ParcelOrderInput } from '@tubutree/app-core/commerce/parcel-timeline';
import { supportContactQuery } from '@tubutree/app-core/queries/config';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { OrderTimelineTracker } from '@/components/orders/order-timeline-tracker';
import { mini } from '@/components/order-mobile/mobile-ui';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { formatVnd } from '@/lib/format-vnd';
import { ui } from '@/lib/guest-ui';
import { orderDetailHref, orderStatusLabel } from '@/lib/order-view';
import { usePublicConfig } from '@/lib/use-public-config';

/** Khớp mặc định của API: lỗi đọc cấu hình thì khách vẫn còn số gọi. */
const DEFAULT_HOTLINE = '0984 606 774';

/** Hỗ trợ một chạm cho một kiện: vào chat kèm mã đơn khi chat bật và đã đăng nhập, không thì gọi hotline. */
function ParcelSupport({ code }: { code: string }) {
  const chatOn = usePublicConfig().chat?.enabled === true;
  const phase = useAuthPhase();
  const supportQ = useQuery({ ...supportContactQuery(coreHttp), staleTime: 10 * 60_000 });
  const hotline = (supportQ.isError ? DEFAULT_HOTLINE : supportQ.data?.hotline) ?? DEFAULT_HOTLINE;
  const aria = fillCopy('parcel.supportAria', { code });
  const cls = `${ui.btnSecondary} w-full gap-2`;
  if (chatOn && phase === 'authenticated') {
    return (
      <Link href={`/ho-tro/chat?order=${encodeURIComponent(code)}`} data-testid="parcel-support" aria-label={aria} className={cls}>
        <MessageCircle size={16} aria-hidden="true" />
        {fillCopy('parcel.support')}
      </Link>
    );
  }
  return (
    <a href={`tel:${hotline.replace(/[^\d+]/g, '')}`} data-testid="parcel-support" aria-label={aria} className={cls}>
      <Phone size={16} aria-hidden="true" />
      {fillCopy('parcel.support')}
    </a>
  );
}

function ParcelItem({ card, now }: { card: ParcelCard; now: number }) {
  return (
    <li data-testid={`parcel-${card.code}`} data-kind={card.kind} aria-current={card.current ? 'true' : undefined} className="rounded-card border border-[var(--color-border-subtle)] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 className="text-sm font-semibold text-stone-900">{card.title}</h3>
        <span className="text-caption text-[color:var(--color-text-secondary)]">{card.scope}</span>
      </div>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-caption text-[color:var(--color-text-secondary)]">
        {card.current ? (
          <span className="font-semibold tabular-nums text-stone-900">
            {card.code} · {fillCopy('parcel.here')}
          </span>
        ) : (
          <Link href={orderDetailHref(card.code)} aria-label={fillCopy('parcel.open', { code: card.code })} className="inline-flex min-h-11 items-center font-semibold tabular-nums text-forest-700 underline">
            {card.code}
          </Link>
        )}
        <span>
          {card.fulfiller ? `${card.fulfiller} giao · ` : ''}
          {orderStatusLabel(card.status)} · <span className="tabular-nums">{formatVnd(card.total)}</span>
        </span>
      </p>
      <div className="mt-2">
        <OrderTimelineTracker steps={card.steps} now={now} />
      </div>
      {card.eta && (
        <p data-testid="parcel-eta" className="mt-2 text-sm font-semibold text-[color:var(--color-text-brand)]">
          {card.eta}
        </p>
      )}
      <div className="mt-2">
        <ParcelSupport code={card.code} />
      </div>
    </li>
  );
}

/**
 * Các kiện của lần đặt tách theo nơi giao (Tubu Tree / Thực phẩm / Hoa): mỗi kiện một thẻ có tiến trình, lịch giao dự kiến và nút hỏi một chạm.
 * Thay khối "Đơn cùng lần đặt" cũ; đơn không bị tách thì không vẽ gì.
 */
export function OrderParcels({ order, now, currentTubuEta, className = '' }: { order: ParcelOrderInput; now: number; currentTubuEta?: string | null; className?: string }) {
  const cards = buildParcelCards(order, { now: new Date(now), currentTubuEta });
  if (cards.length === 0) return null;
  return (
    <section data-testid="order-parcels" aria-labelledby="order-parcels-title" className={`p-4 ${ui.card} ${mini.band} ${className}`}>
      <h2 id="order-parcels-title" className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
        {fillCopy('parcel.title')}
      </h2>
      <p className="mt-1 text-sm text-[color:var(--color-text-secondary)]">{fillCopy('parcel.note', { n: String(cards.length) })}</p>
      <ul className="mt-3 space-y-3">
        {cards.map((c) => (
          <ParcelItem key={c.code} card={c} now={now} />
        ))}
      </ul>
    </section>
  );
}
