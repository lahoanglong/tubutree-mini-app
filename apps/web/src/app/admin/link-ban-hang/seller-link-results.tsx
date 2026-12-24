'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LaunchWatchWindow, PurchaseFunnelSourceRowDTO } from '@tubutree/shared-types';
import { formatCount } from '@/components/admin/launch-watch-format';
import { getFunnelBySource } from '@/components/admin/purchase-funnel-source-block';
import { ListSkeleton, LoadError, chipClass } from '@/components/admin/ui';
import { sellerLinkLabel } from './seller-link-kit';

const WINDOWS: readonly (readonly [LaunchWatchWindow, string])[] = [
  ['h72', '72 giờ'],
  ['d7', '7 ngày'],
  ['d30', '30 ngày'],
];
const COLUMNS: readonly (readonly [string, (r: PurchaseFunnelSourceRowDTO) => number])[] = [
  ['Lượt vào', (r) => r.sessions],
  ['Thêm giỏ', (r) => r.steps.add_or_buy],
  ['Đặt', (r) => r.steps.order_placed],
  ['Đã trả', (r) => r.paid ?? 0],
];

/** Kết quả theo từng link gửi tay, từ cùng endpoint với "Phễu mua theo kênh vào" (`by=link`). */
export function SellerLinkResults() {
  const [win, setWin] = useState<LaunchWatchWindow>('d7');
  const q = useQuery({ queryKey: ['admin-funnel-by-source', win, 'link'], queryFn: () => getFunnelBySource(win, 'link') });
  const rows = q.data ? [...q.data.rows, ...(q.data.other ? [q.data.other] : [])] : [];
  return (
    <section data-seller-results aria-labelledby="seller-results-title">
      <h2 id="seller-results-title" className="text-base font-semibold">
        Kết quả theo link
      </h2>
      <div role="group" aria-label="Khoảng thời gian" className="mt-2 flex gap-2">
        {WINDOWS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={win === k} onClick={() => setWin(k)} className={chipClass(win === k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="mt-2">
        {q.isLoading ? (
          <ListSkeleton label="Đang tải kết quả theo link" rows={3} className="h-12" />
        ) : // API bản cũ không biết `by=link` và trả số theo nguồn.
        q.isError || q.data?.dimension !== 'link' ? (
          <LoadError message="Không tải được kết quả theo link." onRetry={() => q.refetch()} retrying={q.isFetching} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-stone-700">Chưa có ai mở link trong khoảng này.</p>
        ) : (
          <table className="w-full table-fixed text-sm tabular-nums">
            <thead>
              <tr className="text-xs text-stone-600">
                <th scope="col" className="w-[36%] py-1 text-left font-medium">
                  Link
                </th>
                {COLUMNS.map(([label]) => (
                  <th key={label} scope="col" className="pl-1 text-right font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const { channel, name } = sellerLinkLabel(r.key);
                return (
                  <tr key={r.key} className="border-t border-stone-200">
                    <th scope="row" className="py-2 text-left font-normal">
                      <span className="block break-words font-medium">{name}</span>
                      {channel && <span className="block text-xs text-stone-600">{channel}</span>}
                    </th>
                    {COLUMNS.map(([label, get]) => (
                      <td key={label} className="pl-1 text-right">
                        {formatCount(get(r))}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-stone-300 font-semibold">
                <th scope="row" className="py-2 text-left">
                  Tổng
                </th>
                {COLUMNS.map(([label, get]) => (
                  <td key={label} className="pl-1 text-right">
                    {formatCount(rows.reduce((sum, r) => sum + get(r), 0))}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        )}
      </div>
      <p className="mt-2 text-xs text-stone-600">Tính cho link khách mở gần nhất trong 7 ngày, chỉ trên web. Thêm giỏ chưa gồm nút thêm cả bộ quà. Đặt gồm cả đơn đã huỷ. Đơn COD vào cột Đã trả khi đã giao xong.</p>
    </section>
  );
}
