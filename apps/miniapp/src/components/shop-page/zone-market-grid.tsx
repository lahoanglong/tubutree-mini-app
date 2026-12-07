import { useEffect, useState } from 'react';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { isChodeliProduct } from '@tubutree/app-core/food-zone';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { cutoffState } from '@tubutree/app-core/zone-market';
import { ZoneMarketCard } from '../ui/zone-market-card';
import { Text } from '../ui/text';

const GRID = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 'var(--space-inset-card)', listStyle: 'none', margin: 0, padding: '0 var(--space-inset-page)' } as const;

/** Dải giờ chốt: chữ nhắc theo giờ Việt Nam, cập nhật mỗi phút; không có giờ chốt (API chưa trả hoặc trống) thì không vẽ gì. */
export function ZoneCutoffStrip({ cutoff }: { cutoff: string | null | undefined }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const s = cutoffState(cutoff, now);
  if (!s) return null;
  return (
    <div role="status" data-zone-cutoff={s.open ? 'open' : 'closed'} style={{ margin: '0 var(--space-inset-page) var(--space-inset-card)', padding: 'var(--space-stack-sm) var(--space-inset-card)', borderRadius: 'var(--radius-control)', background: 'var(--color-bg-media)' }}>
      <Text variant="caption" tone={s.open ? undefined : 'tertiary'}>{fillCopy(s.open ? 'zone.cutoffOpen' : 'zone.cutoffClosed', { time: s.time })}</Text>
    </div>
  );
}

/** Lưới 2 cột kiểu chợ cho gian hàng khu; nhãn đối tác chỉ trên món của Chợ Deli (thương hiệu Chodeli hoặc SKU CDL-), không phải mọi món trong khu.
 *  ảnh vuông 1:1 hiện trọn, giá kèm đơn vị (khi tên có). */
export function ZoneMarketGrid({ products, badge }: { products: readonly ProductCard[]; badge?: string | null }) {
  return (
    <ul data-zone-market="" style={GRID}>
      {products.map((p) => (
        <ZoneMarketCard key={p.id} product={p} badge={isChodeliProduct(p) ? badge : null} />
      ))}
    </ul>
  );
}
