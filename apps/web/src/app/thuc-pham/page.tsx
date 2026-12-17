import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fetchProducts } from '@tubutree/app-core/api/catalog';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { foodFilterHref, foodFilterLabel, foodFilterQuery, isFiltered, parseFoodFilter, type FoodFilter, type SearchParamsLike } from '@tubutree/app-core/zone-filters';
import { createServerHttp } from '@/lib/core-http-server';
import { API_MAX_PAGE, FOOD_PAGE_SIZE, parsePage } from '@/lib/zone-paging';
import { FoodFilterBar } from '@/components/food-zone/food-filter-bar';
import { FoodZoneView } from '@/components/food-zone/food-zone-view';
import { getFoodZonePage, type StorefrontItem } from '@/lib/api';

export const revalidate = 300;

type Props = { searchParams?: Promise<SearchParamsLike> };

const pageHref = (n: number, filter: FoodFilter) => {
  const base = foodFilterHref('/thuc-pham', filter);
  return n <= 1 ? base : `${base}${base.includes('?') ? '&' : '?'}trang=${n}`;
};

/** Trang chỉ có khi cờ zones.food_enabled bật: cờ tắt thì không title, không index (trang 404). */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  if (!(await getFoodZonePage())) return { robots: { index: false, follow: false } };
  const sp = await searchParams;
  const filter = parseFoodFilter(sp);
  const page = parsePage(sp?.trang);
  if (isFiltered(filter)) return { title: `${fillWebCopy('foodZone.metaTitle')}: ${foodFilterLabel(filter)}`, description: fillWebCopy('foodZone.metaDescription'), alternates: { canonical: '/thuc-pham' }, robots: { index: false, follow: true } };
  return { title: fillWebCopy('foodZone.metaTitle'), description: fillWebCopy('foodZone.metaDescription'), alternates: { canonical: pageHref(page, filter) } };
}

type Product = StorefrontItem['product'];

/**
 * Một trang món của gian hàng khu, lọc nhóm nếu có: API lọc theo thẻ, còn hàng, phân trang (không kéo cả gian hàng 800 món về, không phụ thuộc bộ sưu tập).
 * Trang vượt số trang thật được kẹp về trang cuối.
 */
async function pageOf(slug: string, filter: FoodFilter, wanted: number): Promise<{ products: Product[]; page: number; pages: number }> {
  const http = createServerHttp({ revalidate });
  const get = (page: number) => fetchProducts(http, { storefront: slug, limit: FOOD_PAGE_SIZE, page, inStock: 'true', ...foodFilterQuery(filter) }).catch(() => undefined);
  let res = await get(wanted);
  const pages = Math.max(1, Math.ceil((res?.meta?.total ?? 0) / FOOD_PAGE_SIZE));
  const page = Math.min(wanted, pages);
  if (page !== wanted) res = await get(page);
  return { products: (res?.data ?? []) as unknown as Product[], page, pages };
}

export default async function FoodZonePage({ searchParams }: Props) {
  const zone = await getFoodZonePage();
  if (!zone) notFound();
  const sp = await searchParams;
  const filter = parseFoodFilter(sp);
  const { products, page, pages } = await pageOf(zone.slug, filter, Math.min(parsePage(sp?.trang), API_MAX_PAGE));
  return (
    <main>
      <FoodZoneView zone={zone} products={products} now={new Date()} filterBar={<FoodFilterBar base="/thuc-pham" filter={filter} />} emptyText={isFiltered(filter) ? fillWebCopy('foodZone.emptyFiltered') : undefined} />
      {pages > 1 && (
        <nav aria-label="Phân trang" data-zone-pager="" className="flex items-center justify-center gap-4 bg-[var(--fm-cream)] pb-8 text-sm font-semibold text-[var(--fm-leaf)]">
          {page > 1 ? <Link href={pageHref(page - 1, filter)} rel="prev">← Trang trước</Link> : <span aria-hidden className="opacity-40">← Trang trước</span>}
          <span>Trang {page}/{pages}</span>
          {page < pages ? <Link href={pageHref(page + 1, filter)} rel="next">Trang sau →</Link> : <span aria-hidden className="opacity-40">Trang sau →</span>}
        </nav>
      )}
    </main>
  );
}
