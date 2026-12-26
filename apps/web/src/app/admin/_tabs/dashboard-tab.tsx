'use client';

import dynamic from 'next/dynamic';
import { AlertTriangle, Banknote, Recycle, TreePine, Trophy } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { formatVnd } from '@/lib/shop-client';
import { getDashboardStats, countRecyclingAttention, countPancakeAttention, listDealerRewardClaims, listPayouts } from '@/lib/admin-client';
import { seedPayoutFilter } from '@/components/admin/inbox-filter-seeds';
import { PANCAKE_ATTENTION_COUNT_KEY } from '@/components/admin/pancake-attention';
import { LoadError, StatCardsSkeleton, ScrollRegion } from '@/components/admin/ui';
import { PAYMENT_METHOD_LABELS } from '@/lib/export-csv';
import { formatDateTime } from '@/lib/format-date';
import { type Tab } from '../admin-tabs';
import { statusChipText, OrderStatusBadge } from './order-status';

const CampaignReadinessCard = dynamic(() => import('../campaign-readiness-card').then((m) => m.CampaignReadinessCard));
const CustomerRetentionCard = dynamic(() => import('../customer-retention-card').then((m) => m.CustomerRetentionCard));
const ZonesReadinessCard = dynamic(() => import('../zones-readiness-card').then((m) => m.ZonesReadinessCard));
const ZoneCheckoutFunnelCard = dynamic(() => import('../zone-checkout-funnel-card').then((m) => m.ZoneCheckoutFunnelCard));

export function DashboardTab({
  onSelectTab,
  onOpenRecyclingQueue,
  onOpenPancakeQueue,
  onOpenOrder,
}: {
  onSelectTab: (tab: Tab) => void;
  onOpenRecyclingQueue: () => void;
  onOpenPancakeQueue: () => void;
  onOpenOrder: (code: string) => void;
}) {
  const q = useQuery({ queryKey: ['admin-dashboard-stats'], queryFn: getDashboardStats });
  const recyclingQ = useQuery({ queryKey: ['admin-recycling-count'], queryFn: countRecyclingAttention });
  const pancakeQ = useQuery({ queryKey: PANCAKE_ATTENTION_COUNT_KEY, queryFn: countPancakeAttention });
  const pendingClaimsQ = useQuery({
    queryKey: ['admin-dealer-claims', 'PENDING', 'count'],
    queryFn: () => listDealerRewardClaims('PENDING', 1, 1).then((r) => r.meta.total),
  });
  // P0 A5-08=A6-05: trước đây Payout REQUESTED không hiện ở đâu cả — tiền "biến mất" khỏi mọi
  // hàng đợi xử lý được. Badge này là lối vào chính để admin biết có lệnh rút đang chờ.
  const pendingPayoutsQ = useQuery({
    queryKey: ['admin-payouts', 'REQUESTED', 'count'],
    queryFn: () => listPayouts('REQUESTED', 1, 1).then((r) => r.meta.total),
  });

  if (q.isLoading) return <StatCardsSkeleton label="Đang tải số liệu tổng quan" />;
  if (q.isError || !q.data) return <LoadError message="Không tải được các chỉ số tổng quan." onRetry={() => q.refetch()} />;

  const stats = q.data;

  return (
    <div className="space-y-6">
      {(pancakeQ.data ?? 0) > 0 && (
        <button
          type="button"
          onClick={onOpenPancakeQueue}
          className="flex w-full items-center justify-between gap-3 rounded-card border border-danger-fg bg-danger-bg px-4 py-3 text-left text-sm text-danger-fg hover:brightness-95"
        >
          <span>
            <AlertTriangle aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
            <b>{pancakeQ.data}</b> đơn cần xử lý theo báo cáo Pancake (đơn bị xoá / đang hoàn / đã nhận tiền khi đơn đã huỷ…)
          </span>
          <span className="shrink-0 font-semibold">Xử lý ngay →</span>
        </button>
      )}
      {(recyclingQ.data ?? 0) > 0 && (
        <button
          type="button"
          onClick={onOpenRecyclingQueue}
          className="flex w-full items-center justify-between gap-3 rounded-card border border-danger-fg bg-danger-bg px-4 py-3 text-left text-sm text-danger-fg hover:brightness-95"
        >
          <span>
            <Recycle aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
            <b>{recyclingQ.data}</b> đơn thu kèm Gomdon cần xử lý (vận đơn Gomdon lỗi / hoàn / huỷ không được)
          </span>
          <span className="shrink-0 font-semibold">Xử lý ngay →</span>
        </button>
      )}
      {(pendingClaimsQ.data ?? 0) > 0 && (
        <button
          type="button"
          onClick={() => onSelectTab('dealerClaims')}
          className="flex w-full items-center justify-between gap-3 rounded-card border border-warning-fg bg-warning-bg px-4 py-3 text-left text-sm text-warning-fg hover:brightness-95"
        >
          <span>
            <Trophy aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
            <b>{pendingClaimsQ.data}</b> yêu cầu nhận thưởng đại lý đang chờ duyệt
          </span>
          <span className="shrink-0 font-semibold">Xem →</span>
        </button>
      )}
      {(pendingPayoutsQ.data ?? 0) > 0 && (
        <button
          type="button"
          onClick={() => {
            seedPayoutFilter('REQUESTED');
            onSelectTab('payouts');
          }}
          className="flex w-full items-center justify-between gap-3 rounded-card border border-warning-fg bg-warning-bg px-4 py-3 text-left text-sm text-warning-fg hover:brightness-95"
        >
          <span>
            <Banknote aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
            <b>{pendingPayoutsQ.data}</b> lệnh rút ngân hàng cũ đang chờ duyệt
          </span>
          <span className="shrink-0 font-semibold">Xem →</span>
        </button>
      )}
      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Doanh thu */}
        <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">Doanh thu đã thu</div>
          <div className="mt-2 text-2xl font-bold text-forest-700">{formatVnd(stats.totalRevenue)}</div>
          <div className="mt-1 text-xs text-stone-500">Đã thanh toán hoặc COD Tubu đã thu; trừ đơn huỷ/trả, tiền hoàn, đơn ghi công nợ và COD gian hàng tự giao</div>
          {stats.gmv !== undefined && (
            <dl className="mt-2 space-y-0.5 text-xs text-stone-600" data-kpi-revenue-breakdown>
              <div className="flex justify-between gap-2">
                <dt>Giá trị đơn đã xác nhận, đang giao và đã giao</dt>
                <dd className="font-medium text-stone-900">{formatVnd(stats.gmv)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>COD chưa thu</dt>
                <dd className="font-medium text-warning-fg">{formatVnd(stats.codPendingValue ?? 0)}</dd>
              </div>
              {(stats.dealerDebtOutstanding ?? 0) > 0 && (
                <div className="flex justify-between gap-2">
                  <dt>Công nợ đại lý chưa thu</dt>
                  <dd className="font-medium text-warning-fg">{formatVnd(stats.dealerDebtOutstanding ?? 0)}</dd>
                </div>
              )}
            </dl>
          )}
        </div>

        {/* Đơn hàng */}
        <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">Tổng đơn hàng</div>
          <div className="mt-2 text-2xl font-bold text-stone-900">{stats.totalOrders}</div>
          <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
            <span className="rounded bg-warning-bg px-1.5 py-0.5 font-medium text-warning-fg">{stats.pendingOrders} {statusChipText('PENDING_PAYMENT')} / {statusChipText('CONFIRMED')}</span>
            <span className="rounded bg-info-bg px-1.5 py-0.5 font-medium text-info-fg">{stats.shippingOrders} {statusChipText('PACKED')} / {statusChipText('SHIPPING')}</span>
            <span className="rounded bg-success-bg px-1.5 py-0.5 font-medium text-success-fg">{stats.deliveredOrders} {statusChipText('DELIVERED')}</span>
            {stats.cancelledOrders > 0 && (
              <span className="rounded bg-danger-bg px-1.5 py-0.5 font-medium text-danger-fg">{stats.cancelledOrders} {statusChipText('CANCELLED')}</span>
            )}
            {(stats.returnedOrders ?? 0) > 0 && (
              <span className="rounded bg-promo-bg px-1.5 py-0.5 font-medium text-promo-fg">{stats.returnedOrders} {statusChipText('RETURNED')}</span>
            )}
          </div>
          {stats.returnRefundTotal !== undefined && (
            <button
              type="button"
              onClick={() => onSelectTab('returns')}
              className="mt-2 min-h-[44px] text-left text-xs text-stone-600 underline-offset-2 hover:underline sm:min-h-0"
            >
              Đã hoàn khi trả hàng: <b className="text-stone-900">{formatVnd(stats.returnRefundTotal)}</b>
              {(stats.pendingReturns ?? 0) > 0 && <> · <b className="text-warning-fg">{stats.pendingReturns}</b> yêu cầu chờ duyệt</>}
            </button>
          )}
        </div>

        {/* Khách hàng & Đối tác */}
        <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">Cộng đồng & Đối tác</div>
          <div className="mt-2 text-2xl font-bold text-stone-900">{stats.totalUsers} <span className="text-xs font-normal text-stone-500">người dùng</span></div>
          <div className="mt-1 text-xs text-stone-600">
            Trong đó: <span className="font-semibold text-forest-700">{stats.totalAffiliates}</span> cộng tác viên (CTV)
          </div>
          {stats.guestUsers !== undefined && <div className="mt-0.5 text-xs text-stone-500">Chưa tính {stats.guestUsers} lượt khách vãng lai (chưa đăng nhập)</div>}
        </div>

        {/* Sản phẩm & Quỹ trồng cây */}
        <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">Sản phẩm & Quỹ trồng cây</div>
          <div className="mt-2 text-2xl font-bold text-stone-900">{stats.totalProducts} <span className="text-xs font-normal text-stone-500">sản phẩm</span></div>
          <div className="mt-1 flex items-center gap-1 text-xs font-medium text-forest-700">
            <TreePine aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            {stats.plantedTreesCount} cây góp quỹ trồng cây
          </div>
        </div>
      </div>

      <CampaignReadinessCard onOpen={onSelectTab} />
      <ZonesReadinessCard />
      <ZoneCheckoutFunnelCard />
      <CustomerRetentionCard onOpen={onSelectTab} />

      {/* Recent Orders Section */}
      <div className="rounded-card border border-stone-200 bg-stone-0 p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3">
          <div>
            <h2 className="font-display font-semibold text-stone-900">Đơn hàng mới nhất</h2>
            <p className="text-xs text-stone-500">Theo dõi các đơn hàng phát sinh gần nhất trong hệ thống</p>
          </div>
          <button
            onClick={() => onSelectTab('orders')}
            className="min-h-[44px] rounded-control bg-stone-100 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-200 sm:min-h-[36px]"
          >
            Quản lý tất cả đơn hàng →
          </button>
        </div>

        {/* Điện thoại: bảng 6 cột phải vuốt ngang mới thấy tổng tiền và trạng thái, nên mỗi đơn là một thẻ hai dòng. */}
        <ul data-recent-orders-cards className="mt-3 divide-y divide-stone-100 sm:hidden">
          {stats.recentOrders.length === 0 ? (
            <li className="py-6 text-center text-xs text-stone-500">Chưa có đơn hàng nào.</li>
          ) : (
            stats.recentOrders.map((o) => (
              <li key={o.id} className="py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <button type="button" onClick={() => onOpenOrder(o.code)} className="min-h-[44px] min-w-0 break-words text-left font-semibold text-forest-700 underline-offset-2 hover:underline">{o.code}</button>
                  <span className="shrink-0 font-semibold text-forest-700">{formatVnd(o.total)}</span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-stone-500">
                  <span className="min-w-0 break-words">
                    {o.user?.fullName ?? 'Khách lẻ'} · {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod} · {formatDateTime(o.createdAt)}
                  </span>
                  <OrderStatusBadge status={o.status} />
                </div>
              </li>
            ))
          )}
        </ul>

        <ScrollRegion label="Đơn hàng gần đây" className="mt-3 hidden sm:block">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-stone-50 text-xs text-stone-500">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Mã đơn</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Khách hàng</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Thanh toán</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Tổng tiền</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Trạng thái</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Thời gian</th>
              </tr>
            </thead>
            <tbody>
              {stats.recentOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-xs text-stone-500">Chưa có đơn hàng nào.</td>
                </tr>
              ) : (
                stats.recentOrders.map((o) => (
                  <tr key={o.id} className="border-t border-stone-100 hover:bg-stone-50">
                    <td className="px-3 py-2.5 font-semibold text-stone-800">
                      <button type="button" onClick={() => onOpenOrder(o.code)} className="min-h-[44px] whitespace-nowrap text-left font-semibold text-forest-700 underline-offset-2 hover:underline sm:min-h-0">{o.code}</button>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-stone-900">{o.user?.fullName ?? 'Khách lẻ'}</div>
                      {o.user?.phone && <div className="text-xs text-stone-500">{o.user.phone}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-stone-600">
                      {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-forest-700">{formatVnd(o.total)}</td>
                    <td className="px-3 py-2.5">
                      <OrderStatusBadge status={o.status} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-stone-500">
                      {formatDateTime(o.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </ScrollRegion>
      </div>
    </div>
  );
}
