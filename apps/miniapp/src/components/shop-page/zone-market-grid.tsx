import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'zmp-ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { softBreakLongWords } from '@tubutree/app-core/browse/soft-break';
import { zoneSearchHref, zoneSearchTerm } from '@tubutree/app-core/browse/discover';
import { SHOP_PAGE_SIZE } from '@tubutree/app-core/commerce/shop-page';
import { fetchProducts } from '../../services/shop-api';
import { getLoadErrorMessage } from '../../services/api';
import { viStorefront } from '../../i18n/vi-storefront';
import { Button } from '../ui/button';
import { EmptyState, ErrorState } from '../ui/empty-state';
import { SearchField } from '../ui/search-field';
import { Skeleton } from '../ui/skeleton';
import { isChodeliProduct } from '@tubutree/app-core/food-zone';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { cutoffState } from '@tubutree/app-core/zone-market';
import { foodShiftedDay, type DaysOff } from '@tubutree/shared-types';
import { ZoneMarketCard } from '../ui/zone-market-card';

const COLUMNS = 2;
const GRID = { display: 'grid', gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))`, gap: 'var(--space-inset-card)', listStyle: 'none', margin: 0, padding: '0 var(--space-inset-page)' } as const;

/** Chữ giờ chốt nằm trong dòng giao hàng, theo giờ Việt Nam, cập nhật mỗi phút; không có giờ chốt (API chưa trả hoặc trống) thì không vẽ gì, kể cả dấu ngăn `before`. */
export function ZoneCutoffStrip({ cutoff, daysOff, before }: { cutoff: string | null | undefined; daysOff?: DaysOff; before?: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const s = cutoffState(cutoff, now);
  if (!s) return null;
  const shifted = foodShiftedDay(now, cutoff, daysOff);
  return (
    <>
      {before}
      <span role="status" data-zone-cutoff={s.open ? 'open' : 'closed'}>
        {shifted ? fillCopy('zone.cutoffDayOff', { date: shifted }) : fillCopy(s.open ? 'zone.cutoffOpen' : 'zone.cutoffClosed', { time: s.time })}
      </span>
    </>
  );
}

/**
 * Tìm trong gian khu theo `?q=` (nút "Xem tất cả" của kệ ở trang tìm). `open` = URL có `q`, kể cả rỗng sau khi khách xoá ô; `term` null = cả gian.
 * Từ khoá nằm ở URL và ghi bằng `replace`, nên mở món rồi lùi về vẫn đúng kết quả, lùi thêm một lần là về trang tìm.
 */
export function useZoneSearch(): { open: boolean; raw: string; term: string | null; search: (text: string) => void } {
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  const params = new URLSearchParams(search);
  const raw = params.get('q') ?? '';
  return {
    open: params.has('q'),
    raw,
    term: zoneSearchTerm(raw),
    search: (text) => {
      const next = zoneSearchTerm(text) ?? '';
      if (next === '' && text.trim() !== '') return;
      params.delete('q');
      const rest = params.toString();
      navigate(`${zoneSearchHref(pathname, next)}${rest ? `&${rest}` : ''}`, { replace: true, state });
    },
  };
}

export function ZoneSearchBox({ initial, onSearch }: { initial: string; onSearch: (text: string) => void }) {
  const [draft, setDraft] = useState(initial);
  const [seen, setSeen] = useState(initial);
  if (initial !== seen) {
    setSeen(initial);
    setDraft(initial);
  }
  return (
    <div style={{ padding: '0 var(--space-inset-page) var(--space-inset-card)' }}>
      <SearchField
        value={draft}
        onChange={setDraft}
        onSubmit={onSearch}
        onClear={() => {
          setDraft('');
          onSearch('');
        }}
        label={fillCopy('zone.searchLabel')}
        clearLabel={fillCopy('zone.searchClear')}
        placeholder={fillCopy('zone.searchHint')}
        maxLength={100}
      />
    </div>
  );
}

/** Lưới 2 cột kiểu chợ cho gian hàng khu; nhãn đối tác chỉ trên món của Chợ Deli (thương hiệu Chodeli hoặc SKU CDL-), không phải mọi món trong khu.
 *  ảnh vuông 1:1 hiện trọn, giá kèm đơn vị (khi tên có). `insert` là khối chen ngay sau hàng món đầu, rộng cả lưới. */
export function ZoneMarketGrid({ products, badge, insert }: { products: readonly ProductCard[]; badge?: string | null; insert?: ReactNode }) {
  const card = (p: ProductCard) => <ZoneMarketCard key={p.id} product={p} badge={isChodeliProduct(p) ? badge : null} />;
  return (
    <ul data-zone-market="" style={GRID}>
      {products.slice(0, COLUMNS).map(card)}
      {insert && (
        <li data-zone-insert="" style={{ gridColumn: '1 / -1', minWidth: 0 }}>
          {insert}
        </li>
      )}
      {products.slice(COLUMNS).map(card)}
    </ul>
  );
}

/**
 * Món của gian hàng khu, cùng nguồn với web `/thuc-pham` (`/products?storefront=<slug>&inStock=true`): mọi món bộ đồng bộ đã gắn vào gian
 * (Thực phẩm Chợ Deli, Mua hộ), không chỉ món người xếp tay vào bộ sưu tập. Mỗi lần một trang, "Xem thêm" tải trang sau. `slug` null = không tải.
 * Có `term` thì tìm trong gian, kể cả món hết hàng: kệ ở trang tìm cũng nhận món hết hàng, bỏ ở đây thì "Xem tất cả" có thể mở ra lưới rỗng.
 */
export function useZoneCatalog(slug: string | null, term: string | null = null) {
  return useInfiniteQuery({
    queryKey: ['zone-catalog', slug, term],
    enabled: slug !== null,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => fetchProducts({ storefront: slug ?? '', ...(term ? { q: term } : { inStock: 'true' }), page: pageParam, limit: SHOP_PAGE_SIZE }),
    getNextPageParam: (last, all) => (all.length * SHOP_PAGE_SIZE < (last.meta?.total ?? 0) ? all.length + 1 : undefined),
    staleTime: 60_000,
  });
}

export function ZoneCatalog({ q, badge, term = null, insert }: { q: ReturnType<typeof useZoneCatalog>; badge?: string | null; term?: string | null; insert?: ReactNode }) {
  // Danh mục có thể đổi giữa hai lần "Xem thêm" (lượt đồng bộ 19:40, món hết hàng): bỏ món trùng khi gộp trang.
  const items = useMemo(() => {
    const seen = new Set<string>();
    return (q.data?.pages.flatMap((p) => p.data) ?? []).filter((p) => !seen.has(p.id) && Boolean(seen.add(p.id)));
  }, [q.data]);
  if (items.length === 0)
    return (
      <>
        {q.isPending ? (
          <div data-zone-loading="" style={{ padding: '0 var(--space-inset-page)' }}>
            <Skeleton style={{ aspectRatio: '3 / 2', minHeight: '12rem', borderRadius: 'var(--radius-control)' }} />
          </div>
        ) : q.isError ? (
          <ErrorState variant="inline" message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
        ) : term ? (
          <EmptyState variant="inline" art="search" heading={fillCopy('zone.searchEmpty', { q: softBreakLongWords(term) })} />
        ) : (
          <EmptyState variant="inline" art="basket" heading={viStorefront.emptyHeading} body={viStorefront.emptyBody} />
        )}
        {insert}
      </>
    );
  return (
    <>
      <ZoneMarketGrid products={items} badge={badge} insert={insert} />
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
