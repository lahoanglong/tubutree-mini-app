'use client';

// Nguồn: apps/miniapp/src/components/shop-page/shop-products-tab.tsx (thêm phân trang số từ lg)
import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import {
  SHOP_PAGE_SIZE,
  SHOP_SORT_OPTIONS,
  nextShopSort,
  shopSortToCatalog,
  shopSortValue,
  sortShopProducts,
  uniqueShopProducts,
  type ShopSort,
} from '@tubutree/app-core/commerce/shop-page';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { PageResponse } from '@tubutree/app-core/api/catalog';
import type { ProductCard as ProductCardData } from '@/lib/api';
import { loadErrorText } from '@/lib/error-text';
import { fetchBrandProductsPage } from '@/lib/shop-brand-products';
import { fetchStorefrontProductsPage } from '@/lib/shop-storefront-products';
import { useMediaQuery } from '@/lib/use-media-query';
import { Button } from '@/components/mini/button';
import { Chip } from '@/components/mini/chip';
import { EmptyState } from '@/components/mini/empty-state';
import { ProductGrid } from '@/components/mini/product-grid';
import { SortBar } from '@/components/mini/sort-bar';
import { ErrorState } from '@/components/ui/error-state';
import { ShopPager } from './shop-pager';

/** Nguồn phân trang từ API. `firstPage` của gian hàng: 20 món đầu theo thứ tự bày mà trang đã mang sẵn, nên mở tab không phải chờ mạng. */
export type PagedShopSource =
  | { kind: 'brand'; slug: string }
  | { kind: 'storefront'; slug: string; collection: string; firstPage?: { items: ProductCardData[]; total: number; builtAt: number } };
export type ShopProductsSource = { kind: 'local'; products: ProductCardData[] } | PagedShopSource;

export interface ShopProductsTabProps {
  source: ShopProductsSource;
  /** Thương hiệu truyền false: mọi thẻ cùng một thương hiệu. */
  showBrand?: boolean;
  initialSort?: ShopSort;
  /** Đang xem riêng một bộ (từ tab Danh mục): chip tên bộ, bấm để về toàn bộ sản phẩm. */
  scope?: { label: string; onClear: () => void };
}

const WIDE = '(min-width: 1024px)';
const TABLET = '(min-width: 768px)';

function MoreButton({ loading, onPress }: { loading?: boolean; onPress: () => void }) {
  return (
    <div className="mt-4">
      <Button variant="secondary" fullWidth loading={loading} onPress={onPress}>
        {fillCopy('shop.loadMore')}
      </Button>
    </div>
  );
}

/** Gian hàng nhỏ (`STOREFRONT_INLINE_MAX`) có đủ món trong trang: sắp xếp và cắt trang ngay trên danh sách đã tải. `key` theo kiểu sắp xếp nên đổi kiểu thì về trang đầu. */
function LocalList({ products, sort, showBrand, wide, onPage }: { products: ProductCardData[]; sort: ShopSort; showBrand?: boolean; wide: boolean; onPage: () => void }) {
  const [shown, setShown] = useState(SHOP_PAGE_SIZE);
  const [page, setPage] = useState(1);
  const sorted = useMemo(() => sortShopProducts(uniqueShopProducts([{ items: products.map((product) => ({ product })) }]), sort), [products, sort]);
  if (wide) {
    const pages = Math.max(1, Math.ceil(sorted.length / SHOP_PAGE_SIZE));
    const cur = Math.min(page, pages);
    return (
      <>
        <ProductGrid items={sorted.slice((cur - 1) * SHOP_PAGE_SIZE, cur * SHOP_PAGE_SIZE)} variant="grid" showBrand={showBrand} shelf="storefront" />
        <ShopPager page={cur} pages={pages} onChange={(n) => { setPage(n); onPage(); }} />
      </>
    );
  }
  return (
    <>
      <ProductGrid items={sorted.slice(0, shown)} variant="grid" showBrand={showBrand} shelf="storefront" />
      {shown < sorted.length && <MoreButton onPress={() => setShown((n) => n + SHOP_PAGE_SIZE)} />}
    </>
  );
}

/** Khoá truy vấn của nguồn: `list` cho danh sách nối dài, `page` cho từng trang. */
const keysOf = (source: PagedShopSource) =>
  source.kind === 'brand'
    ? { list: ['brand-products', source.slug], page: ['brand-products-page', source.slug] }
    : { list: ['storefront-products', source.slug, source.collection], page: ['storefront-products-page', source.slug, source.collection] };

/** Trang 1 theo thứ tự bày mà trang gian hàng đã mang sẵn, dạng trả lời của API. */
const seededPage = (source: PagedShopSource, sort: ShopSort): PageResponse<ProductCardData> | undefined =>
  source.kind === 'storefront' && source.firstPage && sort === 'popular'
    ? { data: source.firstPage.items, meta: { page: 1, limit: SHOP_PAGE_SIZE, total: source.firstPage.total } }
    : undefined;

/** HTML nằm trong cache nên có thể đã cũ: khai đúng lúc dựng để món vẽ ngay mà trang 1 vẫn được hỏi lại, nếu không món vừa ngừng bán làm trang 2 sót một món. */
const seededAt = (source: PagedShopSource) => (source.kind === 'storefront' ? source.firstPage?.builtAt : undefined);

/**
 * Một trang sản phẩm, một khoá cho cả hai chế độ (nối dài ở điện thoại, phân trang số từ lg): đổi khổ giữa chừng
 * (xoay máy, kéo rộng cửa sổ qua 1024px) thì chế độ mới dùng lại trang đã tải thay vì gọi trang 1 lần nữa.
 */
const pageQuery = (source: PagedShopSource, sort: ShopSort, page: number) => ({
  queryKey: [...keysOf(source).page, sort, page],
  queryFn: async (): Promise<PageResponse<ProductCardData>> => {
    const q = { page, limit: SHOP_PAGE_SIZE, sort: shopSortToCatalog(sort) };
    if (source.kind === 'storefront') return fetchStorefrontProductsPage(source.slug, { ...q, collection: source.collection });
    return (await fetchBrandProductsPage(source.slug, q)) as PageResponse<ProductCardData>;
  },
  staleTime: 60_000,
});

function InfiniteList({ source, sort, showBrand }: { source: PagedShopSource; sort: ShopSort; showBrand?: boolean }) {
  const qc = useQueryClient();
  const seed = seededPage(source, sort);
  const q = useInfiniteQuery({
    queryKey: [...keysOf(source).list, sort],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => qc.fetchQuery(pageQuery(source, sort, pageParam)),
    getNextPageParam: (last, all) => (all.length * SHOP_PAGE_SIZE < last.meta.total ? all.length + 1 : undefined),
    initialData: seed ? { pages: [seed], pageParams: [1] } : undefined,
    initialDataUpdatedAt: seededAt(source),
    staleTime: 60_000,
  });
  // Gian hàng đổi giữa hai lượt tải thì trang sau có thể lặp món của trang trước: mỗi món chỉ hiện một lần.
  const items = useMemo(() => uniqueShopProducts([{ items: (q.data?.pages ?? []).flatMap((p) => p.data).map((product) => ({ product })) }]), [q.data]);
  if (q.isPending) return <ProductGrid items={[]} variant="grid" loading showBrand={showBrand} />;
  if (q.isError && items.length === 0) return <ErrorState variant="inline" message={loadErrorText(q.error)} onRetry={() => q.refetch()} />;
  if (items.length === 0) return <EmptyState variant="inline" art="basket" heading={fillCopy('shop.emptyProducts')} />;
  return (
    <>
      <ProductGrid items={items} variant="grid" showBrand={showBrand} shelf={source.kind} />
      {q.isFetchNextPageError && <ErrorState variant="inline" message={loadErrorText(q.error)} onRetry={() => q.fetchNextPage()} />}
      {q.hasNextPage && !q.isFetchNextPageError && <MoreButton loading={q.isFetchingNextPage} onPress={() => q.fetchNextPage()} />}
    </>
  );
}

function PagedList({ source, sort, showBrand, onPage }: { source: PagedShopSource; sort: ShopSort; showBrand?: boolean; onPage: () => void }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ ...pageQuery(source, sort, page), initialData: page === 1 ? seededPage(source, sort) : undefined, initialDataUpdatedAt: seededAt(source), placeholderData: keepPreviousData });
  if (q.isPending) return <ProductGrid items={[]} variant="grid" loading showBrand={showBrand} />;
  const failed = q.isError && <ErrorState variant="inline" message={loadErrorText(q.error)} onRetry={() => q.refetch()} />;
  if (!q.data) return failed;
  const items = q.data.data;
  if (items.length === 0 && page === 1) return <EmptyState variant="inline" art="basket" heading={fillCopy('shop.emptyProducts')} />;
  return (
    <>
      <ProductGrid items={items} variant="grid" showBrand={showBrand} shelf={source.kind} />
      {failed}
      <ShopPager page={page} pages={Math.ceil(q.data.meta.total / SHOP_PAGE_SIZE)} onChange={(n) => { setPage(n); onPage(); }} />
    </>
  );
}

/**
 * Tab "Sản phẩm" của trang shop: SortBar (Phổ biến, Mới, Bán chạy, Giá tự đảo chiều) trên lưới, mỗi lần 20 thẻ. Điện thoại "Xem thêm" nối
 * dài như Mini App; từ lg phân trang số và đổi trang thì cuộn về đầu lưới. SortBar chỉ dính ở khổ điện thoại (dưới nút lùi cố định); từ md web có thanh đầu trang riêng nên để trôi theo trang.
 */
export function ShopProductsTab({ source, showBrand, initialSort = 'popular', scope }: ShopProductsTabProps) {
  const wide = useMediaQuery(WIDE);
  const tablet = useMediaQuery(TABLET);
  const [sort, setSort] = useState<ShopSort>(initialSort);
  const gridRef = useRef<HTMLDivElement>(null);
  if (source.kind === 'local' && source.products.length === 0) return <EmptyState variant="inline" art="basket" heading={fillCopy('shop.emptyProducts')} />;
  const toTop = () => gridRef.current?.scrollIntoView?.({ block: 'start' });
  return (
    <div>
      <SortBar sticky={!tablet} value={shopSortValue(sort)} options={SHOP_SORT_OPTIONS} onChange={(v) => setSort((cur) => nextShopSort(cur, v))} />
      {scope && (
        <div className="px-4 pt-1 md:px-0">
          <Chip selected size="sm" icon={X} ariaLabel={`${scope.label}, bỏ lọc`} onPress={scope.onClear}>
            {scope.label}
          </Chip>
        </div>
      )}
      <div ref={gridRef} className="px-4 pt-3 md:px-0 lg:scroll-mt-24">
        {source.kind === 'local' ? (
          <LocalList key={sort} products={source.products} sort={sort} showBrand={showBrand} wide={wide} onPage={toTop} />
        ) : wide ? (
          <PagedList key={sort} source={source} sort={sort} showBrand={showBrand} onPage={toTop} />
        ) : (
          <InfiniteList key={sort} source={source} sort={sort} showBrand={showBrand} />
        )}
      </div>
    </div>
  );
}
