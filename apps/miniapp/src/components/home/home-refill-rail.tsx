import { useMemo, type ComponentProps } from 'react';
import { useQuery } from '@tanstack/react-query';
import { seeAllHref } from '@tubutree/app-core/merch/home-shelves';
import { perLitreNote, REFILL_SHELF_SEARCH, refillShelfItems, refillShelfQuery } from '@tubutree/app-core/merch/refill-shelf';
import { fillBootCopy } from '@tubutree/app-core/shop-copy-boot';
import { coreHttp } from '../../services/core-http';
import { ProductCard } from '../ui/product-card';
import { RailCell, RailShell } from '../ui/product-rail';
import { SectionHeader } from '../ui/section-header';
import { SuggestFeed } from './suggest-feed';

function useRefillItems() {
  const { data } = useQuery({ ...refillShelfQuery(coreHttp), staleTime: 60_000 });
  return useMemo(() => refillShelfItems(data), [data]);
}

/** Kệ can 10L và Refill ngay dưới Bán chạy nhất: thẻ cùng cỡ kệ hạng, thêm giá mỗi lít. Chưa về, lỗi hay ít món thì không vẽ gì. */
export function RefillRail() {
  const items = useRefillItems();
  if (items.length === 0) return null;
  const title = fillBootCopy('shelf.refillTitle');
  return (
    <section aria-label={title} data-testid="home-refill-rail" style={{ marginTop: 'var(--space-block)' }}>
      <div style={{ paddingInline: 'var(--space-inset-page)' }}>
        <SectionHeader title={title} action={{ to: `${seeAllHref('home.refill')}?q=${REFILL_SHELF_SEARCH}` }} />
      </div>
      <RailShell label={`${title}, vuốt ngang để xem thêm`}>
        {items.map((p, i) => (
          <RailCell key={p.id} variant="rank">
            <ProductCard product={p} variant="rank" noteOfPrice={(price) => perLitreNote(p.name, price)} listSource="home_refill" position={i + 1} />
          </RailCell>
        ))}
      </RailShell>
    </section>
  );
}

/** Lưới Gợi ý không lặp món đã đứng ở kệ Refill. */
export function SuggestFeedBelowRefill({ exclude, ...rest }: ComponentProps<typeof SuggestFeed>) {
  const refill = useRefillItems();
  const all = useMemo(() => new Set([...exclude, ...refill.map((p) => p.slug)]), [exclude, refill]);
  return <SuggestFeed {...rest} exclude={all} />;
}
