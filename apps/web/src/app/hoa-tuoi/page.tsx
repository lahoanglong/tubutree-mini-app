import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchProducts } from '@tubutree/app-core/api/catalog';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { FLOWER_BADGE_TEXT, FLOWER_OCCASIONS, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH, type FlowerOccasionKey } from '@tubutree/app-core/flower-zone';
import { collectionPageJsonLd, flowerFilterLabel, flowerFilterQuery, isFiltered, parseFlowerFilter, type SearchParamsLike } from '@tubutree/app-core/zone-filters';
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
  const [page, availableOccasions] = await Promise.all([
    fetchProducts(http, { storefront: FLOWER_STOREFRONT_SLUG, limit: 24, ...flowerFilterQuery(filter) }).catch(() => undefined),
    // Mỗi dịp hỏi riêng "còn món đang bán gắn thẻ này không" (inStock do máy chủ lọc, chỉ cần 1 món), chạy song song với danh sách chính.
    Promise.all(
      FLOWER_OCCASIONS.map(async (o) => {
        const r = await fetchProducts(http, { storefront: FLOWER_STOREFRONT_SLUG, limit: 1, inStock: 'true', q: o.tag }).catch(() => undefined);
        return r && r.data.length > 0 ? o.key : null;
      }),
    ).then((keys) => keys.filter((k): k is FlowerOccasionKey => k !== null)),
  ]);
  const products = page?.data ?? [];
  const ld = isFiltered(filter) ? null : collectionPageJsonLd({ siteUrl: SITE_URL, path: SEO.path, name: SEO.title, description: SEO.description, products });
  return (
    <>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />}
      <FlowerZoneView products={products} zoneTabs={zoneTabsOf(config)} filter={filter} availableOccasions={availableOccasions} />
    </>
  );
}
