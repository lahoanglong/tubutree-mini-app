'use client';

import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { STAFF_ACTIONS_ID } from './staff-list';
import { useOpsInbox } from './use-ops-inbox';

const ITEMS = [
  { key: 'staffRoster', label: 'Người' },
  { key: 'shiftApproval', label: 'Duyệt ca' },
  { key: 'attendance', label: 'Đang trong ca' },
  { key: 'payroll', label: 'Lương' },
] as const;
type StaffTab = (typeof ITEMS)[number]['key'];

/** Hàng tab chung của mục Nhân sự; mỗi tab vẫn là một khoá `?tab=` riêng của trang quản trị nên link cũ mở đúng chỗ. Ô bên phải nhận nút của tab đang mở (`StaffActions`). */
export function StaffSectionTabs({ tab, onOpen }: { tab: string; onOpen: (tab: StaffTab) => void }) {
  const inbox = useOpsInbox();
  const waiting = inbox.data?.items.find((i) => i.key === 'shiftsPending')?.count ?? 0;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {/* Dưới lg nút "Đổi mục" ngay phía trên đã ghi tên mục. */}
      <h2 className="mr-2 hidden font-display text-lg font-semibold text-stone-900 lg:block">Nhân sự</h2>
      {/* Ô rộng theo chữ: chia đều thì "Đang trong ca" tràn sang ô bên cạnh. */}
      <div className="w-full [&_[role=tab]]:flex-auto max-sm:[&_[role=tab]]:px-1.5 max-[379px]:[&_[role=tab]]:px-0.5 max-[379px]:[&_[role=tab]]:text-xs sm:mr-auto sm:w-auto">
        <SegmentedTabs
          items={ITEMS.map((i) => (i.key === 'shiftApproval' && waiting > 0 ? { ...i, count: waiting } : i))}
          value={tab}
          label="Mục Nhân sự"
          onChange={(key) => {
            const next = ITEMS.find((i) => i.key === key);
            if (next && next.key !== tab) onOpen(next.key);
          }}
        />
      </div>
      <div id={STAFF_ACTIONS_ID} className="contents" />
    </div>
  );
}
