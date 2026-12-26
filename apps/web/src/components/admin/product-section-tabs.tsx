'use client';

import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { useSection } from './section-hash';

/** Tab con của mục Sản phẩm: id cũng là phần sau dấu # (`/admin?tab=productCategories#danh-muc`). */
export const PRODUCT_SECTIONS = ['mon', 'danh-muc'] as const;
type ProductSection = (typeof PRODUCT_SECTIONS)[number];

const REFILL = 'refill';
const ITEMS = [
  { key: 'mon', label: 'Món' },
  { key: 'danh-muc', label: 'Danh mục' },
  { key: REFILL, label: 'Cặp Refill' },
];

/** Hàng tab chung của Sản phẩm. Cặp Refill là tab riêng của trang quản trị (link cũ `?tab=refillPairs`, quyền riêng) nên đi qua `onOpen`. */
export function ProductSectionTabs({ tab, onOpen }: { tab: string; onOpen: (tab: 'refillPairs' | 'productCategories', section: string | null) => void }) {
  const [section, setSection] = useSection(PRODUCT_SECTIONS);
  const refill = tab === 'refillPairs';
  const change = (key: string) => {
    if (key === REFILL) return refill ? undefined : onOpen('refillPairs', null);
    const next: ProductSection = key === 'danh-muc' ? 'danh-muc' : 'mon';
    return refill ? onOpen('productCategories', next === 'mon' ? null : next) : setSection(next);
  };
  return (
    <div className="mb-2">
      <SegmentedTabs items={ITEMS} value={refill ? REFILL : section} label="Mục Sản phẩm" onChange={change} />
    </div>
  );
}
