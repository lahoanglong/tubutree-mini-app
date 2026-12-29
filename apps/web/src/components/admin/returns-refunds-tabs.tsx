'use client';

import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { CustomerRefundsPendingBadge, useRefundsPending } from './customer-refunds-badge';
import { PendingCount, inboxCount } from './ops-inbox-tab';
import { useOpsInbox } from './use-ops-inbox';

export type ReturnsRefundsTab = 'returns' | 'customerRefunds';

function usePending() {
  const inbox = useOpsInbox();
  return { returns: inboxCount(inbox.data, ['returns']), refunds: useRefundsPending() };
}

/** Hai tab của mục "Đổi trả và hoàn tiền", chỉ dựng khi người xem mở được cả hai. */
export function ReturnsRefundsTabs({ value, onChange }: { value: ReturnsRefundsTab; onChange: (tab: ReturnsRefundsTab) => void }) {
  const n = usePending();
  return (
    <SegmentedTabs
      label="Đổi trả và hoàn tiền"
      value={value}
      onChange={(k) => onChange(k as ReturnsRefundsTab)}
      items={[
        { key: 'returns', label: 'Đổi / Trả', count: n.returns || undefined },
        { key: 'customerRefunds', label: 'Hoàn tiền khách', count: n.refunds === null ? '!' : n.refunds || undefined },
      ]}
    />
  );
}

/** Huy hiệu của mục gộp: việc chờ của cả hai tab. Chưa đếm được khoản hoàn mà cũng không có đổi trả thì hiện "!" thay vì để trống. */
export function ReturnsRefundsBadge() {
  const n = usePending();
  if (n.refunds === null) return n.returns > 0 ? <PendingCount tab="returns" n={n.returns} /> : <CustomerRefundsPendingBadge />;
  return <PendingCount tab="returns" n={n.returns + n.refunds} />;
}
