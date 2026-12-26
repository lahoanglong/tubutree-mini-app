'use client';

import { RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { invalidateInbox } from '@/lib/admin-client';
import { usePressLock } from '@/lib/use-press-lock';
import type { PartnerTab, Tab } from '@/app/admin/admin-tabs';
import { inboxCount } from './ops-inbox-tab';
import { BTN_XS_SECONDARY } from './ui';
import { useOpsInbox } from './use-ops-inbox';

/** Khoá truy vấn của từng tab, để nút "Làm mới" chỉ tải lại dữ liệu đang xem. */
const QUERY_KEYS: Partial<Record<Tab, readonly string[]>> = {
  merchantProducts: ['admin-merchant-products-pending', 'admin-merchant-products-linked'],
  storefronts: ['admin-storefronts'],
  merchantFulfilment: ['admin-merchant-fulfilment', 'admin-merchant-payouts', 'admin-merchant-statement'],
  brands: ['admin-brands', 'admin-dealer-rewards'],
};

/** Đầu mục "Đối tác": hàng tab theo quyền kèm số việc chờ, và nút làm mới. Người chỉ mở được một tab thì thấy tên tab thay cho hàng tab. */
export function PartnerTabs({ tabs, active, onSelect, onRefresh, inboxEnabled }: { tabs: readonly PartnerTab[]; active: Tab; onSelect: (k: Tab) => void; onRefresh?: () => void; inboxEnabled: boolean }) {
  const qc = useQueryClient();
  const inbox = useOpsInbox({ enabled: inboxEnabled }).data;
  const refresh = usePressLock(() => {
    onRefresh?.();
    return Promise.all([invalidateInbox(qc), ...(QUERY_KEYS[active] ?? []).map((k) => qc.invalidateQueries({ queryKey: [k] }))]);
  });
  const many = tabs.length > 1;
  const items = tabs.map((t) => {
    const n = inboxCount(inbox, [t.k]);
    return { key: t.k, label: t.label, count: n > 99 ? '99+' : n > 0 ? n : undefined };
  });
  return (
    <div className="mb-2 flex items-center gap-2" data-partner-tabs>
      <h2 className={many ? 'sr-only' : 'min-w-0 flex-1 text-base font-semibold text-stone-900'}>{tabs.find((t) => t.k === active)?.label}</h2>
      {many && (
        <div className="min-w-0 flex-1">
          <SegmentedTabs
            scroll
            label="Mục Đối tác"
            items={items}
            value={active}
            onChange={(key) => {
              const next = tabs.find((t) => t.k === key);
              if (next) onSelect(next.k);
            }}
          />
        </div>
      )}
      <button
        type="button"
        aria-label="Làm mới"
        title="Làm mới"
        onClick={refresh.press}
        aria-busy={refresh.busy || undefined}
        aria-disabled={refresh.busy || undefined}
        className={`${BTN_XS_SECONDARY} inline-flex min-w-11 shrink-0 items-center justify-center`}
      >
        <RefreshCw aria-hidden="true" className={`h-4 w-4 ${refresh.busy ? 'motion-safe:animate-spin' : ''}`} />
      </button>
    </div>
  );
}
