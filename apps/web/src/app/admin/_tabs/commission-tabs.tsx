'use client';

import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import type { Tab } from '../admin-tabs';

const ITEMS: { key: Tab; label: string }[] = [
  { key: 'commissionRates', label: 'Mức hoa hồng' },
  { key: 'payouts', label: 'Thuế' },
];

/**
 * Hàng tab của mục "Hoa hồng"; ẩn khi đang ở mục khác hoặc người xem chỉ mở được một trong hai (kế toán chỉ có Thuế).
 * Đặt ngoài TabErrorBoundary (dựng lại theo tab) để đổi tab bằng mũi tên thì tiêu điểm còn ở hàng này.
 */
export function CommissionTabs({ active, allowed, onSelect }: { active: Tab; allowed: ReadonlySet<Tab>; onSelect: (t: Tab) => void }) {
  if (!ITEMS.some((t) => t.key === active) || !ITEMS.every((t) => allowed.has(t.key))) return null;
  return (
    <div className="mb-2 sm:w-80">
      <SegmentedTabs items={ITEMS} value={active} onChange={(k) => onSelect(k as Tab)} label="Mục Hoa hồng" />
    </div>
  );
}
