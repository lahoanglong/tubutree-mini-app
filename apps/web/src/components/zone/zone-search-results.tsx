'use client';

import { useRouter } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { fetchProducts } from '@tubutree/app-core/api/catalog';
import { zoneSearchHref } from '@tubutree/app-core/browse/discover';
import { isChodeliProduct } from '@tubutree/app-core/food-zone';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { uniqueById } from '@tubutree/app-core/unique-by-id';
import { FlowerCard } from '@/components/flower/flower-card';
import { HomeQuickAddProvider } from '@/components/home/home-quick-add';
import { PRIORITY_CARDS } from '@/components/mini/priority-cards';
import { ProductCard } from '@/components/mini/product-card';
import { ErrorState } from '@/components/ui/error-state';
import { ProductGridSkeleton } from '@/components/ui/skeleton';
import { coreHttp } from '@/lib/core-http';
import { loadErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { ZoneSearch } from './zone-search';

const PAGE_SIZE = 24;
const FOOD_GRID = 'grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-4';

/**
 * Trang khu mở bằng `?q=` (nút "Xem tất cả" của kệ ở trang tìm): ô tìm điền sẵn và lưới đủ kết quả trong khu, kể cả món hết hàng như kệ. Tải ở trình duyệt để
 * mỗi từ khoá khách gõ không thành một mục trong Data Cache của máy chủ. `base` là đường dẫn trang khu.
 */
export function ZoneSearchResults({ zone, storefront, base, q, badge }: { zone: 'food' | 'flower'; storefront: string; base: string; q: string; badge?: string }) {
  const router = useRouter();
  const found = useInfiniteQuery({
    queryKey: ['zone-search', storefront, q],
    queryFn: ({ pageParam }) => fetchProducts(coreHttp, { storefront, q, page: pageParam, limit: PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (last, all) => (all.length * PAGE_SIZE < (last.meta?.total ?? 0) ? all.length + 1 : undefined),
    staleTime: 60_000,
  });
  const items = uniqueById(found.data?.pages.flatMap((p) => p.data) ?? []);
  const more = () => {
    if (!found.isFetchingNextPage) void found.fetchNextPage();
  };
  return (
    <>
      <ZoneSearch key={q} storefront={storefront} zone={zone} initialQuery={q} onSearch={(term) => router.push(term ? zoneSearchHref(base, term) : base)} />
      {found.isPending ? (
        <ProductGridSkeleton count={8} className={FOOD_GRID} />
      ) : found.isError && items.length === 0 ? (
        <ErrorState variant="inline" message={loadErrorText(found.error)} onRetry={() => found.refetch()} />
      ) : items.length === 0 ? (
        <p role="status" className="break-words py-10 text-center text-sm text-[color:var(--color-text-secondary)]">
          {fillCopy('zone.searchEmpty', { q })}
        </p>
      ) : zone === 'flower' ? (
        <ul className="fz-grid">
          {items.map((p) => (
            <li key={p.id}>
              <FlowerCard product={p} />
            </li>
          ))}
        </ul>
      ) : (
        <HomeQuickAddProvider>
          <ul data-zone-market="" role="list" className={FOOD_GRID}>
            {items.map((p, i) => (
              <li key={p.id} className="min-w-0">
                <ProductCard product={p} variant="grid" note={isChodeliProduct(p) ? badge : undefined} showWishlist={false} priority={i < PRIORITY_CARDS} shelf="foodZone" position={i + 1} />
              </li>
            ))}
          </ul>
        </HomeQuickAddProvider>
      )}
      {found.isFetchNextPageError && <ErrorState variant="inline" message={loadErrorText(found.error)} onRetry={() => found.fetchNextPage()} />}
      {found.hasNextPage && !found.isFetchNextPageError && (
        <div className="flex justify-center py-4">
          <button type="button" aria-busy={found.isFetchingNextPage || undefined} aria-disabled={found.isFetchingNextPage || undefined} onClick={more} className={`${ui.btnSecondary} min-w-40 aria-disabled:opacity-60`}>
            {fillCopy('shop.loadMore')}
          </button>
        </div>
      )}
    </>
  );
}
