'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { loadErrorText } from '@/lib/admin-error-text';
import { formatVnd } from '@/lib/format-vnd';
import { chipClass, ListSkeleton, LoadError, ToneBadge } from '@/components/admin/ui';
import { fetchContentStats, STATS_RANGES, statsRangeFor, type ContentStatRow, type ContentStats } from './content-stats-api';


const dateText = (iso: string) => iso.split('-').reverse().join('/');

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-stone-600">{label}</dt>
      <dd className="text-sm font-semibold text-stone-900">{value}</dd>
    </div>
  );
}

function StatGrid({ viewsLabel, row }: { viewsLabel: string; row: Pick<ContentStatRow, 'views' | 'completes' | 'productTaps' | 'addToCarts' | 'orders' | 'revenue'> }) {
  return (
    <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-2 sm:grid-cols-6">
      <Stat label={viewsLabel} value={formatVnNumber(row.views)} />
      <Stat label="Xem hết" value={formatVnNumber(row.completes)} />
      <Stat label="Bấm sản phẩm" value={formatVnNumber(row.productTaps)} />
      <Stat label="Thêm giỏ" value={formatVnNumber(row.addToCarts)} />
      <Stat label="Đơn" value={formatVnNumber(row.orders)} />
      <Stat label="Doanh thu" value={formatVnd(row.revenue)} />
    </dl>
  );
}

/**
 * Thẻ "Hiệu quả" của Cẩm nang: mỗi bài và video khách đã xem, bấm sản phẩm, thêm giỏ và đặt trong khoảng ngày chọn.
 * Đơn và doanh thu tính từ nguồn đã ghi lúc khách đặt (bài hay video chạm gần nhất trong 7 ngày), theo cùng luật với báo cáo Doanh thu.
 */
export function ContentStatsCard() {
  const [days, setDays] = useState<number>(30);
  const { from, to } = statsRangeFor(days);
  const q = useQuery({ queryKey: ['admin', 'content-stats', from, to], queryFn: () => fetchContentStats(from, to), staleTime: 60_000 });

  return (
    <section aria-label="Hiệu quả bài viết và video" className="flex flex-col gap-4 rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">Hiệu quả</h2>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Khoảng ngày">
          {STATS_RANGES.map((r) => (
            <button key={r.days} type="button" aria-pressed={days === r.days} className={chipClass(days === r.days)} onClick={() => setDays(r.days)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-stone-600">
        Đơn và doanh thu tính cho bài hoặc video khách xem gần nhất trong 7 ngày trước khi đặt, như báo cáo Doanh thu: chỉ đơn đã thu tiền (đơn huỷ, trả, hoàn tiền hay chưa thanh toán không tính), trừ phần đã hoàn một phần; một lần thanh toán tách nhiều đơn giao tính là 1 đơn. Với video, “Lượt xem” là xem đủ 3 giây.
      </p>
      {q.isPending ? (
        <ListSkeleton label="Đang tải số liệu" />
      ) : q.isError ? (
        <LoadError message={loadErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
      ) : (
        <StatsBody stats={q.data} />
      )}
    </section>
  );
}

function StatsBody({ stats }: { stats: ContentStats }) {
  if (stats.items.length === 0) {
    return <p className="text-sm text-stone-600">Chưa có lượt xem hay đơn nào từ bài viết và video trong khoảng {dateText(stats.from)} đến {dateText(stats.to)}.</p>;
  }
  return (
    <>
      <div className="rounded-control bg-stone-50 p-3" data-testid="content-stats-totals">
        <p className="text-xs font-medium text-stone-700">
          Tổng {dateText(stats.from)} đến {dateText(stats.to)}
        </p>
        <StatGrid viewsLabel="Lượt xem" row={stats.totals} />
      </div>
      <ul className="divide-y divide-stone-100" data-testid="content-stats-list">
        {stats.items.map((r) => (
          <li key={`${r.contentType}:${r.contentId}`} className="py-3">
            <div className="flex min-w-0 items-start gap-2">
              <ToneBadge tone={r.contentType === 'VIDEO' ? 'info' : 'neutral'}>{r.contentType === 'VIDEO' ? 'Video' : 'Bài'}</ToneBadge>
              <p className="min-w-0 break-words text-sm font-medium text-stone-900">{r.title}</p>
            </div>
            <StatGrid viewsLabel={r.contentType === 'VIDEO' ? 'Xem 3 giây' : 'Lượt xem'} row={r} />
          </li>
        ))}
      </ul>
    </>
  );
}
