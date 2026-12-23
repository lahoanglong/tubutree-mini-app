import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchProducts } from '@tubutree/app-core/api/catalog';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { FLOWER_BADGE_TEXT, FLOWER_OCCASIONS, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH, type FlowerOccasionKey } from '@tubutree/app-core/flower-zone';
import { collectionPageJsonLd, flowerFilterLabel, flowerFilterQuery, isFiltered, parseFlowerFilter, type SearchParamsLike } from '@tubutree/app-core/zone-filters';
import { countFlowerSubs, filterByFlowerSub } from '@tubutree/app-core/zone-subcategories';
import { createServerHttp } from '@/lib/core-http-server';
import { staticPageMetadata } from '@/lib/page-seo';
import { jsonLdScript } from '@/lib/product-seo';
import { SITE_URL } from '@/lib/site';
import { API_MAX_PAGE, FLOWER_PAGE_SIZE, parsePage } from '@/lib/zone-paging';
import { fetchWholeZoneCatalog, sliceZonePage } from '@/lib/zone-catalog';
import { zoneSearchTerm } from '@tubutree/app-core/browse/discover';
import { FlowerZoneSearchView, FlowerZoneView } from './flower-zone-view';

export const revalidate = 300;

const SEO = {
  path: FLOWER_ZONE_PATH,
  title: 'Hoa & Quà tặng',
  description: `Đặt hoa tươi, viết lời chúc in thiệp, hẹn giờ giao trên Tubu Tree. ${FLOWER_BADGE_TEXT}.`,
};

type Props = { searchParams?: Promise<SearchParamsLike> };

/**
 * Trang gốc được lập chỉ mục. Trang đã lọc (`?dip=…&gia=…`) là tổ hợp vô hạn của cùng một danh sách: noindex, giữ follow, canonical về trang gốc
 * để không loãng tín hiệu. Trang tìm trong khu (`?q=`) cũng vậy.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const sp = await searchParams;
  if (zoneSearchTerm(sp?.q)) return { ...staticPageMetadata(SEO), robots: { index: false, follow: true } };
  const filter = parseFlowerFilter(sp);
  if (!isFiltered(filter)) {
    const page = parsePage(sp?.trang);
    return page > 1 ? { ...staticPageMetadata(SEO), alternates: { canonical: `${FLOWER_ZONE_PATH}?trang=${page}` } } : staticPageMetadata(SEO);
  }
  return { ...staticPageMetadata({ ...SEO, title: `${SEO.title}: ${flowerFilterLabel(filter)}` }), robots: { index: false, follow: true } };
}

/** Khu hoa chỉ mở khi cờ `zones.flower_enabled` bật. Cờ tắt hoặc không đọc được cấu hình: 404, không lộ trang chưa duyệt. */
export default async function FlowerZonePage({ searchParams }: Props) {
  const sp = await searchParams;
  const filter = parseFlowerFilter(sp);
  const wanted = Math.min(parsePage(sp?.trang), API_MAX_PAGE);
  const http = createServerHttp({ revalidate });
  const config = await getPublicConfig(http).catch(() => undefined);
  if (config?.flowerZoneEnabled !== true) notFound();
  const term = zoneSearchTerm(sp?.q);
  if (term) return <FlowerZoneSearchView q={term} />;
  const [base, availableOccasions] = await Promise.all([
    fetchWholeZoneCatalog(http, { storefront: FLOWER_STOREFRONT_SLUG, ...flowerFilterQuery(filter) }),
    // Mỗi dịp hỏi riêng "còn món đang bán gắn thẻ này không" (inStock do máy chủ lọc, chỉ cần 1 món), chạy song song với danh sách chính.
    Promise.all(
      FLOWER_OCCASIONS.map(async (o) => {
        const r = await fetchProducts(http, { storefront: FLOWER_STOREFRONT_SLUG, limit: 1, inStock: 'true', ...flowerFilterQuery({ occasion: o.key, band: null, kind: null }) }).catch(() => undefined);
        return r && r.data.length > 0 ? o.key : null;
      }),
    ).then((keys) => keys.filter((k): k is FlowerOccasionKey => k !== null)),
  ]);
  const counts = countFlowerSubs(base);
  const matched = filterByFlowerSub(base, filter.kind);
  const { slice: products, page: pageNo, pages } = sliceZonePage(matched, wanted, FLOWER_PAGE_SIZE);
  const total = matched.length;
  const ld = isFiltered(filter) || pageNo > 1 ? null : collectionPageJsonLd({ siteUrl: SITE_URL, path: SEO.path, name: SEO.title, description: SEO.description, products });
  return (
    <>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <FlowerZoneView products={products} zoneTabs={zoneTabsOf(config)} filter={filter} total={total} page={pageNo} pages={pages} counts={counts} availableOccasions={availableOccasions} concierge={config.aiConciergeEnabled === true} />
    </>
  );
}
