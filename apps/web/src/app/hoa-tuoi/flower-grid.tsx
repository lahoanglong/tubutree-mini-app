import '@/components/flower/flower-zone.css';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { PRIORITY_CARDS } from '@/components/mini/priority-cards';
import { ProductGrid } from '@/components/mini/product-grid';
import { GRID_PRODUCTS } from '@/lib/product-grid';

/** Lưới thẻ hoa, dùng chung cho /hoa-tuoi, các trang theo dịp và kết quả tìm trong khu. */
export function FlowerGrid({ products, className = 'mt-3 pb-16' }: { products: readonly ProductCard[]; className?: string }) {
  return (
    <div className={className}>
      <ProductGrid items={products} variant="grid" className={`fz-grid ${GRID_PRODUCTS}`} zoneCard priorityCount={PRIORITY_CARDS} />
    </div>
  );
}
