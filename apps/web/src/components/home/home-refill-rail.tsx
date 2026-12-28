'use client';

import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { seeAllHref } from '@tubutree/app-core/merch/home-shelves';
import { perLitreNote, REFILL_SHELF_SEARCH } from '@tubutree/app-core/merch/refill-shelf';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { BRAND_RAIL_IMAGE_SIZES } from '@/lib/image-sizes';
import { ProductCard, ScrollRow, SectionHeader } from '@/components/mini';

const SCROLL = 'tubu-bleed-rail p-[var(--rail-pad-block)] lg:mx-0 lg:overflow-visible lg:px-0 lg:pb-0 lg:pt-2';
const TRACK = 'm-0 flex w-max min-w-full list-none items-stretch gap-3 p-0 lg:grid lg:w-full lg:grid-cols-6 lg:gap-4';
const CELL = 'flex w-[var(--tile-w-sm)] flex-none lg:w-auto lg:min-w-0';

/** Kệ can 10L và Refill: cùng khuôn với dải thương hiệu, thêm giá mỗi lít dưới giá. `items` đã qua `refillShelfItems`, rỗng thì không vẽ. */
export function HomeRefillRail({ items }: { items: readonly ProductCardData[] }) {
  if (items.length === 0) return null;
  const title = fillCopy('shelf.refillTitle');
  return (
    <section aria-label={title} data-testid="home-refill-rail" className="min-w-0">
      <SectionHeader title={title} action={{ to: `${seeAllHref('home.refill', 'web')}?q=${REFILL_SHELF_SEARCH}` }} />
      <ScrollRow label={`${title}, vuốt ngang để xem thêm`} arrows className={SCROLL}>
        <ul role="list" className={TRACK}>
          {items.map((p, i) => (
            <li key={p.id} className={CELL}>
              <div className="min-w-0 flex-1">
                <ProductCard product={p} variant="rank" noteOfPrice={(price) => perLitreNote(p.name, price)} imageSizes={BRAND_RAIL_IMAGE_SIZES} shelf="home_refill" position={i + 1} />
              </div>
            </li>
          ))}
        </ul>
      </ScrollRow>
    </section>
  );
}
