'use client';

import { ChevronRight } from 'lucide-react';

export type QuickEntryTarget = {
  tab: 'config' | 'externalClaims' | 'posCredits' | 'coupons' | 'staffRoster' | 'notificationTemplates' | 'opsHealth';
  /** Anchor trong tab Cấu hình (xem CONFIG_SECTIONS). */
  anchor?: string;
};

const ENTRIES: ReadonlyArray<{ label: string; target: QuickEntryTarget }> = [
  { label: 'Bật/tắt tính năng', target: { tab: 'config', anchor: 'bat-tat-tinh-nang' } },
  { label: 'Điểm Xanh', target: { tab: 'config', anchor: 'diem-xanh' } },
  { label: 'Tích điểm đơn sàn', target: { tab: 'externalClaims' } },
  { label: 'Tích điểm tại quầy', target: { tab: 'posCredits' } },
  { label: 'Mã giảm giá', target: { tab: 'coupons' } },
  { label: 'Nhân sự & quyền', target: { tab: 'staffRoster' } },
  { label: 'Mẫu thông báo', target: { tab: 'notificationTemplates' } },
  { label: 'Sức khoẻ hệ thống', target: { tab: 'opsHealth' } },
];

/** Thẻ "Lối vào nhanh" của trang Hôm nay cho ADMIN: các màn cài đặt hay phải tìm trong menu. */
export function QuickEntryCard({ onOpen }: { onOpen: (target: QuickEntryTarget) => void }) {
  return (
    <section aria-labelledby="quick-entry-title" data-quick-entry className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
      <h3 id="quick-entry-title" className="text-sm font-semibold text-stone-900">Lối vào nhanh</h3>
      <ul className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1 min-[360px]:grid-cols-2 lg:grid-cols-4">
        {ENTRIES.map((e) => (
          <li key={e.label}>
            <button
              type="button"
              onClick={() => onOpen(e.target)}
              className="flex min-h-[44px] w-full items-center justify-between gap-1 rounded-control px-2 text-left text-sm font-medium text-forest-800 hover:bg-forest-50"
            >
              {e.label}
              <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-stone-500" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
