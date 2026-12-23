'use client';

import { DISCOVER_TITLE_KEY, discoverSeeAll, type DiscoverRails as DiscoverRailsData } from '@tubutree/app-core/browse/discover';
import { foodZonePageOf } from '@tubutree/app-core/food-zone';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { usePublicConfig } from '@/lib/use-public-config';
import { ProductRail } from '@/components/mini/product-rail';
import { Section } from '@/components/mini/section';
import { SectionHeader } from '@/components/mini/section-header';

/**
 * Kệ liên khu trên lưới kết quả tìm (Hoa tươi, Thực phẩm Chợ Deli, Hộp quà xanh): mỗi khu một hàng tiêu đề + kệ ngang thẻ nhỏ, không chữ phụ.
 * Trang /san-pham tải dữ liệu (`discoverQuery`) và chỉ vẽ khi có kệ; `q` là từ khoá mang sang trang khu. Cùng tên và props với bản Mini App.
 */
export function DiscoverRails({ data, q }: { data: DiscoverRailsData; q: string }) {
  const cfg = usePublicConfig();
  // Cùng điều kiện mở trang với /thuc-pham và /hoa-tuoi: trang khu đang 404 thì kệ không có nút "Xem tất cả".
  const zonePages = { food: foodZonePageOf(cfg) !== null, flower: cfg.flowerZoneEnabled === true };
  return (
    <>
      {data.rails.map((rail) => {
        const title = fillCopy(DISCOVER_TITLE_KEY[rail.zone]);
        const to = discoverSeeAll(rail, 'web', zonePages, q);
        return (
          <Section key={rail.zone} id={`browse-discover-${rail.zone}`} label={title}>
            <SectionHeader title={title} action={to ? { to } : undefined} />
            <ProductRail items={rail.items} variant="rail-sm" label={title} shelf={`search_discover_${rail.zone}`} />
          </Section>
        );
      })}
    </>
  );
}
