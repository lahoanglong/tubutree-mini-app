'use client';

import { useQuery } from '@tanstack/react-query';
import type { LaunchWatchWindow, WebToMiniFunnelDTO, WebToMiniVia } from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';
import { ListSkeleton, LoadError, ScrollRegion } from '@/components/admin/ui';
import { formatCount, formatPct, ratioPct } from '@/components/admin/launch-watch-format';

const VIA_LABELS: Record<WebToMiniVia, string> = { button: 'Nút "Mở trong Zalo"', bar: 'Dải mời ở đầu trang', auto: 'Web tự mở' };

const getWebToMini = (win: LaunchWatchWindow) =>
  // wave-preflight-ignore mock-api-fallback: màn quản trị (ADMIN), không có trong Mini App và không nằm trong bộ e2e khách
  apiFetch<WebToMiniFunnelDTO>(`/admin/analytics/web-to-mini?window=${win}`);

/** Khách đi từ web điện thoại sang Mini App: bấm mở, mở được, đặt được đơn, theo từng cách mở. Chỉ đọc, chỉ số đếm. */
export function WebToMiniBlock({ win }: { win: LaunchWatchWindow }) {
  const q = useQuery({ queryKey: ['admin-web-to-mini', win], queryFn: () => getWebToMini(win) });
  const d = q.data;
  return (
    <section aria-label="Từ web sang Mini App">
      <h3 className="text-base font-semibold text-stone-900">Từ web sang Mini App</h3>
      <p className="mt-0.5 text-xs text-stone-500">Đếm theo phiên. Có đơn gồm cả đơn chưa trả tiền.</p>
      <div className="mt-2">
        {q.isLoading ? (
          <ListSkeleton label="Đang tải số liệu web sang Mini App" rows={3} className="h-12" />
        ) : q.isError || !d ? (
          <LoadError message="Không tải được số liệu web sang Mini App." onRetry={() => q.refetch()} retrying={q.isFetching} />
        ) : (
          <ScrollRegion label="Từ web sang Mini App">
            <table className="w-full min-w-[520px] text-sm tabular-nums">
              <thead>
                <tr className="text-left text-stone-500">
                  <th scope="col" className="py-1 pr-2 font-medium">Cách mở</th>
                  <th scope="col" className="px-2 text-right font-medium">Bấm</th>
                  <th scope="col" className="px-2 text-right font-medium">Mở được</th>
                  <th scope="col" className="px-2 text-right font-medium">Mở / bấm</th>
                  <th scope="col" className="px-2 text-right font-medium">Có đơn</th>
                  <th scope="col" className="pl-2 text-right font-medium">Đơn / mở</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.via} className="border-t border-stone-200">
                    <th scope="row" className="py-2 pr-2 text-left font-normal text-stone-900">{VIA_LABELS[r.via]}</th>
                    <td className="px-2 text-right">{formatCount(r.clicked)}</td>
                    <td className="px-2 text-right">{formatCount(r.opened)}</td>
                    <td className="px-2 text-right text-stone-700">{formatPct(ratioPct(r.opened, r.clicked))}</td>
                    <td className="px-2 text-right">{formatCount(r.ordered)}</td>
                    <td className="pl-2 text-right text-stone-700">{formatPct(ratioPct(r.ordered, r.opened))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </div>
    </section>
  );
}
