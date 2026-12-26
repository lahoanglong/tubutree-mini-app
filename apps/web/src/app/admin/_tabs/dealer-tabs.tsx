'use client';

import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { inboxCount } from '@/components/admin/ops-inbox-tab';
import { useOpsInbox } from '@/components/admin/use-ops-inbox';
import { tabsOf, type Tab } from '../admin-tabs';

const LABELS: Partial<Record<Tab, string>> = {
  dealers: 'Hồ sơ',
  dealerAccounts: 'Công nợ',
  dealerClaims: 'Thưởng',
  dealerPrices: 'Lịch sử giá',
};

/**
 * Hàng tab của mục "Đại lý" kèm số việc chờ, chỉ gồm tab người xem mở được (kế toán: Công nợ, Thưởng); ẩn khi đang ở mục khác.
 * Đặt ngoài TabErrorBoundary (dựng lại theo tab) để đổi tab bằng mũi tên thì tiêu điểm còn ở hàng này, và một tab hỏng vẫn sang được tab khác.
 */
export function DealerTabs({ active, allowed, onSelect, inboxEnabled }: { active: Tab; allowed: ReadonlySet<Tab>; onSelect: (t: Tab) => void; inboxEnabled: boolean }) {
  const shown = active in LABELS;
  const inbox = useOpsInbox({ enabled: inboxEnabled && shown }).data;
  if (!shown) return null;
  const items = tabsOf(active, allowed).map((key) => {
    const n = inboxCount(inbox, [key]);
    return { key, label: LABELS[key] ?? '', count: n > 99 ? '99+' : n > 0 ? n : undefined };
  });
  return (
    <div data-dealer-tabs className="mb-2 sm:max-w-lg">
      <SegmentedTabs scroll label="Mục Đại lý" items={items} value={active} onChange={(k) => onSelect(k as Tab)} />
    </div>
  );
}
