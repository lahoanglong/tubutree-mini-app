'use client';

import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getRetentionDaily } from '@/lib/admin-client';
import { Ns1Card } from '@/components/admin/ns1-card';
import { CohortRepeatCard, FunnelDailyCard } from '@/components/admin/analytics-snapshot-cards';
import { LoadError, ScrollRegion } from '@/components/admin/ui';
import { formatDate } from '@/lib/format-date';

/** Số giữ chân khách chốt mỗi đêm, trong tab "Khách quay lại" của Báo cáo. `periodCard` chen trên bảng dài để dòng số đầu vẫn là số 30 ngày. */
export function AnalyticsTab({ periodCard }: { periodCard?: ReactNode }) {
  const q = useQuery({ queryKey: ['admin-analytics-retention'], queryFn: () => getRetentionDaily(30) });

  const rows = q.data ?? [];
  const notice = q.isLoading ? (
    <p className="text-sm text-stone-500">Đang tải…</p>
  ) : q.isError ? (
    <LoadError message="Không tải được số liệu giữ chân khách." onRetry={() => void q.refetch()} retrying={q.isFetching} />
  ) : rows.length === 0 ? (
    <p className="text-sm text-stone-500">Chưa có số liệu theo ngày. Tính mỗi đêm sau 3 giờ sáng.</p>
  ) : null;
  if (notice) {
    return (
      <>
        {notice}
        {periodCard}
      </>
    );
  }
  const latest = rows[rows.length - 1]!;

  return (
    <div>
      <Ns1Card rows={rows} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Khách mới hôm qua" value={latest.newBuyers} />
        <StatCard label="Khách hoạt động hôm qua" value={latest.activeBuyers} />
        <StatCard label="Đơn hôm qua" value={latest.ordersCount} />
        <StatCard label="Đơn/khách/tháng (luỹ kế)" value={latest.ordersPerBuyerMtd.toFixed(2)} />
      </div>
      {periodCard && <div className="mt-4">{periodCard}</div>}
      <h3 className="m-0 mt-4 text-sm font-semibold text-stone-800">Theo ngày, 30 ngày gần nhất</h3>
      <ScrollRegion label="Số liệu giữ chân khách 30 ngày" className="mt-2">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-stone-500">
              <th className="py-1">Ngày</th>
              <th>Khách mới</th>
              <th>Đơn</th>
              <th>Khách hoạt động (ước tính)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-t border-stone-200">
                <td className="py-1">{formatDate(r.date)}</td>
                <td>{r.newBuyers}</td>
                <td>{r.ordersCount}</td>
                <td>{r.dauProxyRefreshToken}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      <CohortRepeatCard />
      <FunnelDailyCard />
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: number | string }) {
  return (
    <div role="group" aria-label={label} className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <div className="text-xs text-stone-500">{label}</div>
      <div className="text-lg font-semibold">{value}</div>
    </div>
  );
}
