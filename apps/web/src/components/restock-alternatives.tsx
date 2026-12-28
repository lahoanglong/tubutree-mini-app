'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchRestockAlternatives } from '@tubutree/app-core/api/restock-guest';
import { rankRestockAlternatives } from '@tubutree/app-core/commerce/restock-alternatives';
import { fillLazyCopy } from '@tubutree/app-core/commerce/web-lazy-copy';
import { applyShelfDedupe } from '@tubutree/app-core/merch/shelves';
import { ProductRail } from '@/components/mini/product-rail';
import { coreHttp } from '@/lib/core-http';
import { ui } from '@/lib/guest-ui';
import { phoneBand } from '@/lib/phone-ui';

/** Món cùng nhóm còn hàng khi phân loại đang chọn đã hết. Đang tải, lỗi hay rỗng thì không dựng gì. */
export function RestockAlternatives({ productId, categoryId, name, brand }: { productId: string; categoryId: string; name: string; brand: string }) {
  const q = useQuery({
    queryKey: ['restock-alternatives', categoryId],
    queryFn: () => fetchRestockAlternatives(coreHttp, categoryId),
    staleTime: 60_000,
    retry: false,
  });
  const others = (q.data ?? []).filter((p) => p.id !== productId);
  const items = applyShelfDedupe([{ id: 'pdp.restockAlternatives', items: rankRestockAlternatives(others, { name, brand }) }])[0]!.items;
  if (items.length === 0) return null;
  const title = fillLazyCopy('restock.guest.similar');
  return (
    <section data-testid="restock-alternatives" className={`mt-4 tubu-pdp-order-6 ${phoneBand}`}>
      <h2 className={ui.blockTitle}>{title}</h2>
      <div className="mt-3">
        <ProductRail items={items} variant="rail-md" label={title} shelf="restock_alternatives" />
      </div>
    </section>
  );
}
