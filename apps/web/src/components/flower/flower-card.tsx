import Link from 'next/link';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { cardMetaLine } from '@tubutree/app-core/commerce/card-meta';
import { FlowerThumb } from '@/app/hoa-tuoi/flower-thumb';
import { FlowerPartnerBadge } from '@/components/flower/flower-partner-badge';
import { formatVnd } from '@/lib/format-vnd';
import './flower-zone.css';

/** Thẻ hoa trong lưới `.fz-grid` của trang khu hoa (bộ sưu tập và kết quả tìm trong khu). */
export function FlowerCard({ product: p }: { product: ProductCard }) {
  const meta = cardMetaLine(p);
  return (
    <Link className="fz-card" href={`/san-pham/${p.slug}`}>
      <div className="fz-frame">{p.thumbnail && <FlowerThumb src={p.thumbnail} alt={p.name} />}</div>
      <h3 className="fz-name">{p.name}</h3>
      <span className="fz-price">{formatVnd(p.salePrice ?? p.basePrice)}</span>
      {meta && <span className="fz-meta">{meta}</span>}
      <FlowerPartnerBadge />
    </Link>
  );
}
