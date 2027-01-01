import type { ReactNode } from 'react';
import { FoodDeliveryLine } from '@/components/zone/zone-delivery-notes';
import type { FoodZonePage } from '@tubutree/app-core/food-zone';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { ProductCard } from '@/components/mini/product-card';
import { PRIORITY_CARDS } from '@/components/mini/priority-cards';
import { HomeQuickAddProvider } from '@/components/home/home-quick-add';
import { ZoneSearch } from '@/components/zone/zone-search';
import { ZoneSearchResults } from '@/components/zone/zone-search-results';
import { MealKitSection } from './meal-kit-section';
import { ZoneTop } from '@/components/zone/zone-top';
import { PAGE_WIDE } from '@/lib/page-frame';
import { GRID_PRODUCTS } from '@/lib/product-grid';
import type { StorefrontItem } from '@/lib/api';

type Product = StorefrontItem['product'];

/** Sản phẩm của gian hàng → dữ liệu thẻ dùng chung (`ProductCard`): thiếu trường thì giá trị trung tính, không đoán. */
const toCard = (p: Product): ProductCardData => ({
  id: p.id,
  slug: p.slug,
  brand: p.brand ?? '',
  name: p.name,
  thumbnail: p.thumbnail ?? null,
  basePrice: p.basePrice,
  salePrice: p.salePrice ?? null,
  isFeatured: false,
  inStock: p.inStock !== false,
  ...(p.repVariationId && { repVariationId: p.repVariationId }),
  ...(p.pinnedVariationId && { pinnedVariationId: p.pinnedVariationId }),
  ...(p.ratingAvg != null && { ratingAvg: p.ratingAvg }),
  ...(p.reviewCount != null && { reviewCount: p.reviewCount }),
  ...(p.sold != null && { sold: p.sold }),
  ...(p.createdAt && { createdAt: p.createdAt }),
  ...(p.preorder === true && { preorder: true }),
  ...(p.illustrative === true && { illustrative: true }),
});

/** Đầu trang khu: tên, một dòng giao hàng, ô tìm (`search`). Giữ thấp để thẻ món đầu nằm trong 320 px ở điện thoại và máy tính. */
function FoodZoneTop({ zone, now, search, paused }: { zone: FoodZonePage; now: Date; search?: ReactNode; paused?: boolean }) {
  return (
    <ZoneTop
      data-fresh-market-hero=""
      className="pb-3"
      title={fillCopy('zone.freshTitle')}
      delivery={<FoodDeliveryLine badge={zone.badge} cutoff={zone.cutoff} daysOff={zone.daysOff} serverNow={now.toISOString()} paused={paused} />}
      search={search}
    />
  );
}

/** Trang khu mở bằng `?q=`: chỉ ô tìm và kết quả trong khu, bỏ thực đơn và bộ lọc để món khớp hiện ngay màn đầu. */
export function FoodZoneSearchView({ zone, q, now, paused }: { zone: FoodZonePage; q: string; now: Date; paused?: boolean }) {
  return (
    <div data-zone-theme="fresh-market" className="bg-[var(--fm-cream)] pb-6">
      <div className={PAGE_WIDE}>
        <FoodZoneTop zone={zone} now={now} paused={paused} />
        <ZoneSearchResults zone="food" storefront={zone.slug} base="/thuc-pham" q={q} />
      </div>
    </div>
  );
}

/** Số món đứng trước ô bữa cơm. Lưới xếp đặc (`dense`) nên ở máy rộng các món kế tiếp lấp đầy hàng đầu, ô bữa cơm vẫn nằm ngay dưới hàng đó. */
const BEFORE_INSERT = 2;

/**
 * Trang khu Thực phẩm B2C trên web: nền chợ tươi (globals.css `[data-zone-theme]`), nhãn "Giao bởi Chợ Deli" nằm một lần ở đầu trang.
 * Server component: khung trang không hook; thẻ món là `ProductCard` dùng chung. `now` do trang truyền để giờ chốt kiểm thử được; trang dựng lại mỗi 5 phút nên chữ có thể lệch tới chừng đó.
 */
export function FoodZoneView({ zone, products, now, filterBar, concierge, emptyText, paused }: { zone: FoodZonePage; products: readonly Product[]; now: Date; filterBar?: ReactNode; concierge?: ReactNode; emptyText?: string; paused?: boolean }) {
  const meals = (
    <>
      {concierge}
      <MealKitSection />
    </>
  );
  const cell = (p: Product, i: number) => (
    <li key={p.id} className="min-w-0">
      <ProductCard product={toCard(p)} variant="grid" zoneCard priority={i < PRIORITY_CARDS} shelf="foodZone" position={i + 1} />
    </li>
  );
  return (
    <div data-zone-theme="fresh-market" className="bg-[var(--fm-cream)] pb-6">
      <div className={PAGE_WIDE}>
        <FoodZoneTop zone={zone} now={now} paused={paused} search={<ZoneSearch storefront={zone.slug} zone="food" compact />} />
        {filterBar}
        {products.length === 0 ? (
          <>
            <p className="py-10 text-center text-sm text-[var(--fm-leaf)]">{emptyText ?? fillWebCopy('foodZone.empty')}</p>
            <div className="grid gap-3">{meals}</div>
          </>
        ) : (
          <HomeQuickAddProvider>
            <ul data-zone-market="" role="list" className={`grid-flow-row-dense ${GRID_PRODUCTS}`}>
              {products.slice(0, BEFORE_INSERT).map(cell)}
              <li data-zone-insert="" className="col-span-full grid min-w-0 gap-3 empty:hidden">
                {meals}
              </li>
              {products.slice(BEFORE_INSERT).map((p, i) => cell(p, i + BEFORE_INSERT))}
            </ul>
          </HomeQuickAddProvider>
        )}
      </div>
    </div>
  );
}
