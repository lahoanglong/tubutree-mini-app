import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchProducts, type ProductCard } from '@tubutree/app-core/api/catalog';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { FLOWER_BADGE_TEXT, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH } from '@tubutree/app-core/flower-zone';
import { collectionPageJsonLd, flowerFilterLabel, flowerFilterQuery, isFiltered, parseFlowerFilter, type SearchParamsLike } from '@tubutree/app-core/zone-filters';
import { filterByFlowerSub } from '@tubutree/app-core/zone-subcategories';
import { createServerHttp } from '@/lib/core-http-server';
import { staticPageMetadata } from '@/lib/page-seo';
import { jsonLdScript } from '@/lib/product-seo';
import { SITE_URL } from '@/lib/site';
import { FlowerZoneView } from './flower-zone-view';

export const revalidate = 300;

const SEO = {
  path: FLOWER_ZONE_PATH,
  title: 'Hoa & Quà tặng',
  description: `Đặt hoa tươi, viết lời chúc in thiệp, hẹn giờ giao trên Tubu Tree. ${FLOWER_BADGE_TEXT}.`,
};

const KIND_PAGE_SIZE = 50;
const KIND_MAX_PAGES = 12;

/** Hình thức hoa đoán từ tên món nên phải thấy cả khu (hơn 500 món): đọc từng trang 50 món, tối đa 12 trang; trang lỗi bỏ qua, không làm sập trang. */
async function fetchAllPages(http: ReturnType<typeof createServerHttp>, query: Record<string, string | number>): Promise<ProductCard[]> {
  const first = await fetchProducts(http, { ...query, limit: KIND_PAGE_SIZE, page: 1 }).catch(() => undefined);
  if (!first) return [];
  const pages = Math.min(KIND_MAX_PAGES, Math.ceil((first.meta?.total ?? first.data.length) / KIND_PAGE_SIZE));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => fetchProducts(http, { ...query, limit: KIND_PAGE_SIZE, page: i + 2 }).then((r) => r.data).catch(() => [] as ProductCard[])));
  return [...first.data, ...rest.flat()];
}

type Props = { searchParams?: Promise<SearchParamsLike> };

/**
 * Trang gốc được lập chỉ mục. Trang đã lọc (`?dip=…&gia=…`) là tổ hợp vô hạn của cùng một danh sách: noindex, giữ follow, canonical về trang gốc
 * để không loãng tín hiệu.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const filter = parseFlowerFilter(await searchParams);
  if (!isFiltered(filter)) return staticPageMetadata(SEO);
  return { ...staticPageMetadata({ ...SEO, title: `${SEO.title}: ${flowerFilterLabel(filter)}` }), robots: { index: false, follow: true } };
}

/** Khu hoa chỉ mở khi cờ `zones.flower_enabled` bật. Cờ tắt hoặc không đọc được cấu hình: 404, không lộ trang chưa duyệt. */
export default async function FlowerZonePage({ searchParams }: Props) {
  const filter = parseFlowerFilter(await searchParams);
  const http = createServerHttp({ revalidate });
  const config = await getPublicConfig(http).catch(() => undefined);
  if (config?.flowerZoneEnabled !== true) notFound();
  const query = { storefront: FLOWER_STOREFRONT_SLUG, ...flowerFilterQuery(filter) };
  const products = filter.kind ? filterByFlowerSub(await fetchAllPages(http, query), filter.kind) : ((await fetchProducts(http, { ...query, limit: 24 }).catch(() => undefined))?.data ?? []);
  const ld = isFiltered(filter) ? null : collectionPageJsonLd({ siteUrl: SITE_URL, path: SEO.path, name: SEO.title, description: SEO.description, products });
  return (
    <>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <FlowerZoneView products={products} zoneTabs={zoneTabsOf(config)} filter={filter} />
    </>
  );
}
