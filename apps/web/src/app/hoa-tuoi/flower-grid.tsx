import Link from 'next/link';
import '@/components/flower/flower-zone.css';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { cardMetaLine } from '@tubutree/app-core/commerce/card-meta';
import { FlowerPartnerBadge } from '@/components/flower/flower-partner-badge';
import { formatVnd } from '@/lib/format-vnd';
import { FlowerThumb } from './flower-thumb';

/** Lưới thẻ hoa, dùng chung cho /hoa-tuoi và các trang theo dịp. */
export function FlowerGrid({ products }: { products: readonly ProductCard[] }) {
  return (
    <ul className="fz-grid">
      {products.map((p) => (
        <li key={p.id}>
          <Link className="fz-card" href={`/san-pham/${p.slug}`}>
            <div className="fz-frame">
              {p.thumbnail && <FlowerThumb src={p.thumbnail} alt={p.name} />}
            </div>
            <h3 className="fz-name">{p.name}</h3>
            <span className="fz-price">{formatVnd(p.salePrice ?? p.basePrice)}</span>
            {cardMetaLine(p) && <span className="fz-meta">{cardMetaLine(p)}</span>}
            <FlowerPartnerBadge />
          </Link>
        </li>
      ))}
    </ul>
  );
}
