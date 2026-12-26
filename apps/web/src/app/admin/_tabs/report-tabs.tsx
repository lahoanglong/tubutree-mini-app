'use client';

import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { isReportTab, reportTabsFor, type Tab } from '../admin-tabs';

/** Hàng tab của mục "Báo cáo", chỉ gồm tab người xem mở được; ẩn khi đang ở mục khác hoặc chỉ mở được một tab (kế toán). Đặt ngoài TabErrorBoundary như các hàng tab khác. */
export function ReportTabs({ active, allowed, onSelect }: { active: Tab; allowed: ReadonlySet<Tab>; onSelect: (t: Tab) => void }) {
  if (!isReportTab(active)) return null;
  const items = reportTabsFor(allowed).map((t) => ({ key: t.k, label: t.label }));
  if (items.length < 2) return null;
  return (
    <div className="mb-2">
      <SegmentedTabs scroll label="Mục Báo cáo" items={items} value={active} onChange={(k) => onSelect(k as Tab)} />
    </div>
  );
}
