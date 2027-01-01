import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { zoneSearchTerm } from '@tubutree/app-core/browse/discover';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { ZoneSwitcher } from '@/components/zones/zone-switcher';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { countFoodSubs, filterByFoodSub } from '@tubutree/app-core/zone-subcategories';
import { collectionPageJsonLd, foodFilterHref, foodFilterLabel, isFiltered, isFoodZoneLdItem, parseFoodFilter, type FoodFilter, type SearchParamsLike } from '@tubutree/app-core/zone-filters';
import { createServerHttp } from '@/lib/core-http-server';
import { staticPageMetadata } from '@/lib/page-seo';
import { SITE_URL } from '@/lib/site';
import { API_MAX_PAGE, FOOD_PAGE_SIZE, parsePage } from '@/lib/zone-paging';
import { fetchWholeZoneCatalog, sliceZonePage } from '@/lib/zone-catalog';
import { JsonLd } from '@/components/seo/json-ld';
import { ZonePageNumbers } from '@/components/zone/zone-page-numbers';
import { FoodFilterBar } from '@/components/food-zone/food-filter-bar';
import { fetchFoodGuides, FoodGuides } from '@/components/food-zone/food-guides';
import { MealKitConcierge } from '@/components/food-zone/meal-kit-concierge';
import { FoodZoneSearchView, FoodZoneView } from '@/components/food-zone/food-zone-view';
import { getFoodZonePage, type StorefrontItem } from '@/lib/api';
import { serverOrderingPaused } from '@/lib/server-ordering-paused';

export const revalidate = 300;

const SEO = { path: '/thuc-pham', title: fillWebCopy('foodZone.metaTitle'), description: fillWebCopy('foodZone.metaDescription') };

/** Tạm ngưng đặt hàng: chỉ giữ câu tả hàng, bỏ phần hứa đặt, giao, trả tiền. */
const seoFor = (paused: boolean) => (paused ? { ...SEO, description: SEO.description.slice(0, SEO.description.indexOf('.') + 1) } : SEO);

type Props = { searchParams?: Promise<SearchParamsLike> };

const pageHref = (n: number, filter: FoodFilter) => {
  const base = foodFilterHref(SEO.path, filter);
  return n <= 1 ? base : `${base}${base.includes('?') ? '&' : '?'}trang=${n}`;
};

/** Trang chỉ có khi cờ zones.food_enabled bật: cờ tắt thì không title, không index (trang 404). */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  if (!(await getFoodZonePage())) return { robots: { index: false, follow: false } };
  const sp = await searchParams;
  const filter = parseFoodFilter(sp);
  const page = parsePage(sp?.trang);
  const seo = seoFor(await serverOrderingPaused(revalidate));
  if (zoneSearchTerm(sp?.q)) return { ...staticPageMetadata(seo), robots: { index: false, follow: true } };
  if (isFiltered(filter)) return { ...staticPageMetadata({ ...seo, title: `${seo.title}: ${foodFilterLabel(filter)}` }), robots: { index: false, follow: true } };
  return { ...staticPageMetadata(seo), alternates: { canonical: pageHref(page, filter) } };
}

type Product = StorefrontItem['product'];

/**
 * Một trang món của gian hàng khu. Đọc cả danh mục còn hàng (cache 5 phút) để nhóm con (đoán từ tên món) và số món mỗi nhóm đúng trên TOÀN BỘ danh mục,
 * rồi mới cắt 48 món cho trang đang mở: HTML và DOM chỉ có 48 thẻ, nhưng lọc và đếm không bị giới hạn ở trang đó.
 */
async function pageOf(http: ReturnType<typeof createServerHttp>, slug: string, filter: FoodFilter, wanted: number) {
  const all = await fetchWholeZoneCatalog(http, { storefront: slug, inStock: 'true' });
  const { slice, page, pages } = sliceZonePage(filterByFoodSub(all, filter.group), wanted, FOOD_PAGE_SIZE);
  return { products: slice as unknown as Product[], page, pages, counts: countFoodSubs(all) };
}

export default async function FoodZonePage({ searchParams }: Props) {
  const zone = await getFoodZonePage();
  if (!zone) notFound();
  const sp = await searchParams;
  const term = zoneSearchTerm(sp?.q);
  if (term) {
    return (
      <main>
        <FoodZoneSearchView zone={zone} q={term} now={new Date()} paused={await serverOrderingPaused(revalidate)} />
      </main>
    );
  }
  const filter = parseFoodFilter(sp);
  const wanted = Math.min(parsePage(sp?.trang), API_MAX_PAGE);
  const isRoot = !isFiltered(filter) && wanted === 1;
  const http = createServerHttp({ revalidate });
  const [{ products, page, pages, counts }, guides, config] = await Promise.all([pageOf(http, zone.slug, filter, wanted), isRoot ? fetchFoodGuides(http) : [], getPublicConfig(http).catch(() => undefined)]);
  const ld = isRoot
    ? collectionPageJsonLd({
        siteUrl: SITE_URL,
        path: SEO.path,
        name: SEO.title,
        description: seoFor(config?.orderingPaused === true).description,
        products: products.filter((p) => isFoodZoneLdItem(p.name)),
        maxItems: FOOD_PAGE_SIZE,
        crumbs: [{ name: fillWebCopy('browse.crumbHome'), path: '/' }, { name: SEO.title, path: SEO.path }],
      })
    : null;
  return (
    <main>
      {ld && <JsonLd data={ld} />}
      <FoodZoneView zone={zone} paused={config?.orderingPaused === true} products={products} now={new Date()} concierge={zone.aiConcierge ? <MealKitConcierge /> : undefined} filterBar={<FoodFilterBar base="/thuc-pham" filter={filter} counts={counts} />} emptyText={isFiltered(filter) ? fillWebCopy('foodZone.emptyFiltered') : undefined} />
      {pages > 1 && (
        <nav aria-label="Phân trang" data-zone-pager="" className="flex items-center justify-center gap-2 lg:flex-wrap bg-[var(--fm-cream)] pb-5 text-sm font-semibold text-[var(--fm-leaf)]">
          {page > 1 ? <Link href={pageHref(page - 1, filter)} rel="prev" className="inline-flex min-h-11 items-center px-2">← Trang trước</Link> : <span aria-hidden className="opacity-40">← Trang trước</span>}
          <span>Trang {page}/{pages}</span>
          {page < pages ? <Link href={pageHref(page + 1, filter)} rel="next" className="inline-flex min-h-11 items-center px-2">Trang sau →</Link> : <span aria-hidden className="opacity-40">Trang sau →</span>}
          {!isFiltered(filter) && <ZonePageNumbers page={page} pages={pages} hrefFor={(n) => pageHref(n, filter)} />}
        </nav>
      )}
      <FoodGuides items={guides} />
      {/* Đường duy nhất về khu khác: gian Thực phẩm chỉ còn địa chỉ này. */}
      {/* Dưới md `.zs` đã tự chừa lề 16px. */}
      <div className="mx-auto w-full max-w-frame md:px-6">
        <ZoneSwitcher tabs={zoneTabsOf(config)} current="food" />
      </div>
    </main>
  );
}
