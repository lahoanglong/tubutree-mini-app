import type { ReactNode } from 'react';
import { FoodCutoffCountdown } from '@/components/zone/food-cutoff-countdown';
import { ZoneDeliveryNotes } from '@/components/zone/zone-delivery-notes';
import type { FoodZonePage } from '@tubutree/app-core/food-zone';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { isChodeliProduct } from '@tubutree/app-core/food-zone';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { ProductCard } from '@/components/mini/product-card';
import { PRIORITY_CARDS } from '@/components/mini/priority-cards';
import { HomeQuickAddProvider } from '@/components/home/home-quick-add';
import { ZoneSearch } from '@/components/zone/zone-search';
import { ZoneSearchResults } from '@/components/zone/zone-search-results';
import { MealKitSection } from './meal-kit-section';
import { PAGE_WIDE } from '@/lib/page-frame';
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

/** Trang khu mở bằng `?q=`: chỉ ô tìm và kết quả trong khu, bỏ phần giới thiệu, thực đơn và bộ lọc để món khớp hiện ngay màn đầu. */
export function FoodZoneSearchView({ zone, q, now }: { zone: FoodZonePage; q: string; now: Date }) {
  return (
    <div data-zone-theme="fresh-market" className="bg-[var(--fm-cream)] pb-6">
      <div className={`${PAGE_WIDE} pt-4`}>
        <h1 className="mb-2 text-lg font-bold text-[var(--fm-leaf)]">{fillCopy('zone.freshTitle')}</h1>
        <ZoneDeliveryNotes lines={[{ foodLine: true }]} labelOnly className="mb-3" />
        <FoodCutoffCountdown cutoff={zone.cutoff} daysOff={zone.daysOff} serverNow={now.toISOString()} />
        <ZoneSearchResults zone="food" storefront={zone.slug} base="/thuc-pham" q={q} badge={zone.badge} />
      </div>
    </div>
  );
}

/**
 * Trang khu Thực phẩm B2C trên web: cùng giao diện chợ tươi, cùng chữ và nhãn "Giao bởi Chợ Deli" như Mini App (fresh-market.css ↔ globals.css `[data-zone-theme]`).
 * Server component: khung trang không hook; thẻ món là `ProductCard` dùng chung (nhãn đối tác đi qua `note`). `now` do trang truyền để dải giờ chốt kiểm thử được; trang dựng lại mỗi 5 phút nên dải có thể lệch tới chừng đó.
 */
export function FoodZoneView({ zone, products, now, filterBar, concierge, emptyText }: { zone: FoodZonePage; products: readonly Product[]; now: Date; filterBar?: ReactNode; concierge?: ReactNode; emptyText?: string }) {
  return (
    <div data-zone-theme="fresh-market" className="bg-[var(--fm-cream)] pb-6">
      <header data-fresh-market-hero="" className="border-b-2 border-dashed border-[var(--fm-leaf-soft)] bg-[radial-gradient(circle_at_92%_-20%,var(--fm-leaf-soft)_0_42%,transparent_43%)] py-6 text-[var(--fm-leaf)]">
        <div className={PAGE_WIDE}>
          <h1 className="text-2xl font-extrabold md:text-3xl">{fillCopy('zone.freshTitle')}</h1>
          <p className="mt-1 text-sm md:text-base">{fillCopy('zone.freshSub')}</p>
          <ul className="mt-3 flex flex-wrap gap-1.5" role="list">
            <li className="rounded-pill bg-[var(--fm-leaf-soft)] px-2.5 py-1 text-xs font-semibold">{fillCopy('zone.freshChip1')}</li>
            <li className="rounded-pill bg-[var(--fm-leaf-soft)] px-2.5 py-1 text-xs font-semibold">{fillCopy('zone.freshChip2')}</li>
          </ul>
          <span data-partner-badge="" className="mt-3 inline-block rounded-md bg-[var(--fm-carrot)] px-2.5 py-1 text-xs font-bold text-white">
            {zone.badge}
          </span>
        </div>
      </header>
      <div className={`${PAGE_WIDE} pt-4`}>
        <ZoneDeliveryNotes lines={[{ foodLine: true }]} labelOnly className="mb-3" />
        <FoodCutoffCountdown cutoff={zone.cutoff} daysOff={zone.daysOff} serverNow={now.toISOString()} />
        {concierge}
        <ZoneSearch storefront={zone.slug} zone="food" />
        <MealKitSection />
        {filterBar}
        {products.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--fm-leaf)]">{emptyText ?? fillWebCopy('foodZone.empty')}</p>
        ) : (
          <HomeQuickAddProvider>
          <ul data-zone-market="" role="list" className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-4">
            {products.map((p, i) => (
              <li key={p.id} className="min-w-0">
                <ProductCard product={toCard(p)} variant="grid" note={isChodeliProduct(p) ? zone.badge : undefined} showWishlist={false} priority={i < PRIORITY_CARDS} shelf="foodZone" position={i + 1} />
              </li>
            ))}
          </ul>
          </HomeQuickAddProvider>
        )}
      </div>
    </div>
  );
}
