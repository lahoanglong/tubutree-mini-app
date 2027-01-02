import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { FLOWER_BADGE_TEXT, FLOWER_OCCASIONS, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH } from '@tubutree/app-core/flower-zone';
import { collectionPageJsonLd, flowerFilterLabel, flowerFilterQuery, isFiltered, parseFlowerFilter, type SearchParamsLike } from '@tubutree/app-core/zone-filters';
import { countFlowerSubs, filterByFlowerSub } from '@tubutree/app-core/zone-subcategories';
import { createServerHttp } from '@/lib/core-http-server';
import { countFlowerOccasion, hasOccasionPage } from '@/lib/flower-occasions';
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

const PAUSED_DESCRIPTION = 'Khu Hoa & Quà tặng của Tubu Tree cùng La Vie Est Belle: xem mẫu hoa sinh nhật, khai trương, ngày Tết, chia buồn và Noel, kèm giá.';

const seoFor = (paused: boolean) => (paused ? { ...SEO, description: PAUSED_DESCRIPTION } : SEO);

type Props = { searchParams?: Promise<SearchParamsLike> };

/**
 * Trang gốc được lập chỉ mục. Trang đã lọc (`?dip=…&gia=…`) là tổ hợp vô hạn của cùng một danh sách: noindex, giữ follow, canonical về trang gốc
 * để không loãng tín hiệu. Trang tìm trong khu (`?q=`) cũng vậy.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const sp = await searchParams;
  const config = await getPublicConfig(createServerHttp({ revalidate })).catch(() => undefined);
  // Khu tắt thì trang trả 404; thẻ meta của trang 404 vẫn lên đầu HTML nên không được mang tên tiệm hoa hay lời mời mua.
  if (config?.flowerZoneEnabled !== true) return { robots: { index: false, follow: false } };
  const seo = seoFor(config.orderingPaused === true);
  if (zoneSearchTerm(sp?.q)) return { ...staticPageMetadata(seo), robots: { index: false, follow: true } };
  const filter = parseFlowerFilter(sp);
  if (!isFiltered(filter)) {
    const page = parsePage(sp?.trang);
    return page > 1 ? { ...staticPageMetadata(seo), alternates: { canonical: `${FLOWER_ZONE_PATH}?trang=${page}` } } : staticPageMetadata(seo);
  }
  return { ...staticPageMetadata({ ...seo, title: `${seo.title}: ${flowerFilterLabel(filter)}` }), robots: { index: false, follow: true } };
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
  if (term) return <FlowerZoneSearchView q={term} config={config} />;
  const query = flowerFilterQuery(filter);
  const narrowed = Object.keys(query).length > 0;
  const [base, wholeZone, occasionCounts] = await Promise.all([
    fetchWholeZoneCatalog(http, { storefront: FLOWER_STOREFRONT_SLUG, ...query }),
    // Loại hoa mới hiện theo mức phân loại của cả khu, nên khi lọc dịp hay giá cần thêm danh mục đầy đủ (cùng cache với trang gốc).
    narrowed ? fetchWholeZoneCatalog(http, { storefront: FLOWER_STOREFRONT_SLUG }) : undefined,
    // Mỗi dịp hỏi riêng số món đang bán (inStock do máy chủ lọc, chỉ cần 1 món), chạy song song với danh sách chính.
    Promise.all(FLOWER_OCCASIONS.map((o) => countFlowerOccasion(http, o.key).catch(() => 0))),
  ]);
  const occasionsWhere = (ok: (n: number) => boolean) => FLOWER_OCCASIONS.filter((_, i) => ok(occasionCounts[i]!)).map((o) => o.key);
  const availableOccasions = occasionsWhere((n) => n > 0);
  const occasionPages = occasionsWhere(hasOccasionPage);
  const counts = countFlowerSubs(base, wholeZone);
  const matched = filterByFlowerSub(base, filter.kind);
  const { slice: products, page: pageNo, pages } = sliceZonePage(matched, wanted, FLOWER_PAGE_SIZE);
  const total = matched.length;
  const ld = isFiltered(filter) || pageNo > 1 ? null : collectionPageJsonLd({ siteUrl: SITE_URL, path: SEO.path, name: SEO.title, description: seoFor(config.orderingPaused === true).description, products });
  return (
    <>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <FlowerZoneView config={config} products={products} zoneTabs={zoneTabsOf(config)} filter={filter} total={total} page={pageNo} pages={pages} counts={counts} availableOccasions={availableOccasions} occasionPages={occasionPages} concierge={config.aiConciergeEnabled === true} />
    </>
  );
}
