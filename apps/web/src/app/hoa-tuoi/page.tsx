import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchProducts } from '@tubutree/app-core/api/catalog';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { zoneTabsOf } from '@tubutree/app-core/zone-switcher';
import { FLOWER_BADGE_TEXT, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH } from '@tubutree/app-core/flower-zone';
import { createServerHttp } from '@/lib/core-http-server';
import { staticPageMetadata } from '@/lib/page-seo';
import { FlowerZoneView } from './flower-zone-view';

export const revalidate = 300;

const SEO = {
  path: FLOWER_ZONE_PATH,
  title: 'Hoa & Quà tặng',
  description: `Đặt hoa tươi, viết lời chúc in thiệp, hẹn giờ giao trên Tubu Tree. ${FLOWER_BADGE_TEXT}.`,
};

export const metadata: Metadata = staticPageMetadata(SEO);

/** Khu hoa chỉ mở khi cờ `zones.flower_enabled` bật. Cờ tắt hoặc không đọc được cấu hình: 404, không lộ trang chưa duyệt. */
export default async function FlowerZonePage() {
  const http = createServerHttp({ revalidate });
  const config = await getPublicConfig(http).catch(() => undefined);
  if (config?.flowerZoneEnabled !== true) notFound();
  const page = await fetchProducts(http, { storefront: FLOWER_STOREFRONT_SLUG, limit: 24 }).catch(() => undefined);
  return <FlowerZoneView products={page?.data ?? []} zoneTabs={zoneTabsOf(config)} />;
}
