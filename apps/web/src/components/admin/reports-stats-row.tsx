'use client';

import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TreePine } from 'lucide-react';
import { formatVnd } from '@/lib/shop-client';
import { getDashboardStats } from '@/lib/admin-client';
import { LoadError, StatCardsSkeleton } from './ui';
import { statusChipText } from '@/app/admin/_tabs/order-status';

function Stat({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <div data-stat={label} className="min-w-0 rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
      <div className="text-xs text-stone-500">{label}</div>
      <div className="break-words text-lg font-bold tabular-nums text-stone-900">{value}</div>
      <div className="break-words text-xs text-stone-600">{children}</div>
    </div>
  );
}

/** Bốn số cộng dồn từ trước tới nay (không theo kỳ xem). */
export function ReportsStatsRow({ onOpen }: { onOpen: (target: 'orders' | 'returns') => void }) {
  const q = useQuery({ queryKey: ['admin-dashboard-stats'], queryFn: getDashboardStats });
  if (q.isLoading) return <StatCardsSkeleton label="Đang tải số liệu tổng quan" />;
  if (q.isError || !q.data) return <LoadError message="Không tải được các chỉ số tổng quan." onRetry={() => q.refetch()} />;
  const s = q.data;
  const statuses = [
    [s.pendingOrders, `${statusChipText('PENDING_PAYMENT')} / ${statusChipText('CONFIRMED')}`],
    [s.shippingOrders, `${statusChipText('PACKED')} / ${statusChipText('SHIPPING')}`],
    [s.deliveredOrders, statusChipText('DELIVERED')],
    [s.cancelledOrders, statusChipText('CANCELLED')],
    [s.returnedOrders ?? 0, statusChipText('RETURNED')],
  ] as const;

  return (
    <section aria-label="Số liệu từ trước tới nay">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Doanh thu đã thu" value={formatVnd(s.totalRevenue)}>
          {s.gmv !== undefined && (
            <dl className="m-0" data-kpi-revenue-breakdown>
              <div>
                <dt className="inline">Giá trị đơn đã xác nhận, đang giao và đã giao </dt>
                <dd className="m-0 inline font-medium text-stone-900">{formatVnd(s.gmv)}</dd>
              </div>
              <div>
                <dt className="inline">COD chưa thu </dt>
                <dd className="m-0 inline font-medium text-warning-fg">{formatVnd(s.codPendingValue ?? 0)}</dd>
              </div>
              {(s.dealerDebtOutstanding ?? 0) > 0 && (
                <div>
                  <dt className="inline">Công nợ đại lý chưa thu </dt>
                  <dd className="m-0 inline font-medium text-warning-fg">{formatVnd(s.dealerDebtOutstanding ?? 0)}</dd>
                </div>
              )}
            </dl>
          )}
        </Stat>
        <Stat label="Tổng đơn hàng" value={s.totalOrders}>
          {statuses
            .filter(([n], i) => i < 3 || n > 0)
            .map(([n, text]) => `${n} ${text}`)
            .join(' · ')}
          {s.returnRefundTotal !== undefined && (
            <button type="button" onClick={() => onOpen('returns')} className="block min-h-11 text-left underline-offset-2 hover:underline sm:min-h-0">
              Đã hoàn khi trả hàng: <b className="text-stone-900">{formatVnd(s.returnRefundTotal)}</b>
              {(s.pendingReturns ?? 0) > 0 && (
                <>
                  {' '}
                  · <b className="text-warning-fg">{s.pendingReturns}</b> yêu cầu chờ duyệt
                </>
              )}
            </button>
          )}
        </Stat>
        <Stat label="Người dùng" value={s.totalUsers}>
          <span className="font-semibold text-forest-700">{s.totalAffiliates}</span> cộng tác viên (CTV)
          {s.guestUsers !== undefined && <span className="block text-stone-500">Chưa tính {s.guestUsers} lượt khách vãng lai (chưa đăng nhập)</span>}
        </Stat>
        <Stat label="Sản phẩm" value={s.totalProducts}>
          <TreePine aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 align-text-bottom" />
          {s.plantedTreesCount} cây góp quỹ trồng cây
        </Stat>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
        <span className="min-w-0 basis-full">Bốn số trên tính từ trước tới nay. Doanh thu đã thu: Đã thanh toán hoặc COD Tubu đã thu; trừ đơn huỷ/trả, tiền hoàn, đơn ghi công nợ và COD gian hàng tự giao.</span>
        <button type="button" onClick={() => onOpen('orders')} className="min-h-11 font-semibold text-forest-700 underline-offset-2 hover:underline">
          Đơn hàng mới nhất →
        </button>
      </div>
    </section>
  );
}
