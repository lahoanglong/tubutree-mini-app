import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { SHOP_PAGE_SIZE } from '@tubutree/app-core/commerce/shop-page';
import { fetchProducts } from '../../services/shop-api';
import { getLoadErrorMessage } from '../../services/api';
import { viStorefront } from '../../i18n/vi-storefront';
import { Button } from '../ui/button';
import { EmptyState, ErrorState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { isChodeliProduct } from '@tubutree/app-core/food-zone';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { cutoffState } from '@tubutree/app-core/zone-market';
import { foodShiftedDay, type DaysOff } from '@tubutree/shared-types';
import { ZoneMarketCard } from '../ui/zone-market-card';
import { Text } from '../ui/text';

const GRID = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 'var(--space-inset-card)', listStyle: 'none', margin: 0, padding: '0 var(--space-inset-page)' } as const;

/** Dải giờ chốt: chữ nhắc theo giờ Việt Nam, cập nhật mỗi phút; không có giờ chốt (API chưa trả hoặc trống) thì không vẽ gì. */
export function ZoneCutoffStrip({ cutoff, daysOff }: { cutoff: string | null | undefined; daysOff?: DaysOff }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const s = cutoffState(cutoff, now);
  if (!s) return null;
  const shifted = foodShiftedDay(now, cutoff, daysOff);
  return (
    <div role="status" data-zone-cutoff={s.open ? 'open' : 'closed'} style={{ margin: '0 var(--space-inset-page) var(--space-inset-card)', padding: 'var(--space-stack-sm) var(--space-inset-card)', borderRadius: 'var(--radius-control)', background: 'var(--color-bg-media)' }}>
      <Text variant="caption" tone={s.open ? undefined : 'tertiary'}>{shifted ? fillCopy('zone.cutoffDayOff', { date: shifted }) : fillCopy(s.open ? 'zone.cutoffOpen' : 'zone.cutoffClosed', { time: s.time })}</Text>
    </div>
  );
}

/** Lưới 2 cột kiểu chợ cho gian hàng khu; nhãn đối tác chỉ trên món của Chợ Deli (thương hiệu Chodeli hoặc SKU CDL-), không phải mọi món trong khu.
 *  ảnh vuông 1:1 hiện trọn, giá kèm đơn vị (khi tên có). */
export function ZoneMarketGrid({ products, badge }: { products: readonly ProductCard[]; badge?: string | null }) {
  return (
    <ul data-zone-market="" style={GRID}>
      {products.map((p) => (
        <ZoneMarketCard key={p.id} product={p} badge={isChodeliProduct(p) ? badge : null} />
      ))}
    </ul>
  );
}

/**
 * Món của gian hàng khu, cùng nguồn với web `/thuc-pham` (`/products?storefront=<slug>&inStock=true`): mọi món bộ đồng bộ đã gắn vào gian
 * (Thực phẩm Chợ Deli, Mua hộ), không chỉ món người xếp tay vào bộ sưu tập. Mỗi lần một trang, "Xem thêm" tải trang sau. `slug` null = không tải.
 */
export function useZoneCatalog(slug: string | null) {
  return useInfiniteQuery({
    queryKey: ['zone-catalog', slug],
    enabled: slug !== null,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => fetchProducts({ storefront: slug ?? '', inStock: 'true', page: pageParam, limit: SHOP_PAGE_SIZE }),
    getNextPageParam: (last, all) => (all.length * SHOP_PAGE_SIZE < (last.meta?.total ?? 0) ? all.length + 1 : undefined),
    staleTime: 60_000,
  });
}

export function ZoneCatalog({ q, badge }: { q: ReturnType<typeof useZoneCatalog>; badge?: string | null }) {
  // Danh mục có thể đổi giữa hai lần "Xem thêm" (lượt đồng bộ 19:40, món hết hàng): bỏ món trùng khi gộp trang.
  const items = useMemo(() => {
    const seen = new Set<string>();
    return (q.data?.pages.flatMap((p) => p.data) ?? []).filter((p) => !seen.has(p.id) && Boolean(seen.add(p.id)));
  }, [q.data]);
  if (q.isPending)
    return (
      <div data-zone-loading="" style={{ padding: '0 var(--space-inset-page)' }}>
        <Skeleton style={{ aspectRatio: '3 / 2', minHeight: '12rem', borderRadius: 'var(--radius-control)' }} />
      </div>
    );
  if (q.isError && items.length === 0) return <ErrorState variant="inline" message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />;
  if (items.length === 0) return <EmptyState variant="inline" art="basket" heading={viStorefront.emptyHeading} body={viStorefront.emptyBody} />;
  return (
    <>
      <ZoneMarketGrid products={items} badge={badge} />
      <div style={{ padding: 'var(--space-inset-card) var(--space-inset-page) 0' }}>
        {q.isFetchNextPageError && <ErrorState variant="inline" message={getLoadErrorMessage(q.error)} onRetry={() => q.fetchNextPage()} retrying={q.isFetchingNextPage} />}
        {q.hasNextPage && !q.isFetchNextPageError && (
          <Button variant="secondary" fullWidth loading={q.isFetchingNextPage} onPress={() => q.fetchNextPage()}>
            {fillCopy('shop.loadMore')}
          </Button>
        )}
      </div>
    </>
  );
}
