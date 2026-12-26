import '@/components/flower/flower-zone.css';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { FlowerCard } from '@/components/flower/flower-card';

/** Lưới thẻ hoa, dùng chung cho /hoa-tuoi và các trang theo dịp. */
export function FlowerGrid({ products }: { products: readonly ProductCard[] }) {
  return (
    <ul className="fz-grid">
      {products.map((p) => (
        <li key={p.id}>
          <FlowerCard product={p} />
        </li>
      ))}
    </ul>
  );
}
