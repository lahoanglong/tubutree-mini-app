import { DISCOVER_TITLE_KEY, discoverSeeAll, type DiscoverRails as DiscoverRailsData } from '@tubutree/app-core/browse/discover';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ProductRail } from '../ui/product-rail';
import { Section } from '../ui/section';
import { SectionHeader } from '../ui/section-header';

/**
 * Kệ liên khu trên lưới kết quả tìm (Hoa tươi, Thực phẩm Chợ Deli, Hộp quà xanh): mỗi khu một hàng tiêu đề + kệ ngang thẻ nhỏ, không chữ phụ.
 * Trang Browse tải dữ liệu (`discoverQuery`) và chỉ vẽ khi có kệ; `q` là từ khoá mang sang trang khu. Cùng tên và props với bản web.
 */
export function DiscoverRails({ data, q }: { data: DiscoverRailsData; q: string }) {
  return (
    <>
      {data.rails.map((rail) => {
        const title = fillCopy(DISCOVER_TITLE_KEY[rail.zone]);
        const to = discoverSeeAll(rail, 'miniapp', undefined, q);
        return (
          <Section key={rail.zone} id={`browse-discover-${rail.zone}`}>
            <div style={{ padding: '0 var(--space-inset-page)' }}>
              <SectionHeader title={title} action={to ? { to } : undefined} />
            </div>
            <ProductRail items={rail.items} variant="rail-sm" label={title} listSource={`search_discover_${rail.zone}`} />
          </Section>
        );
      })}
    </>
  );
}
