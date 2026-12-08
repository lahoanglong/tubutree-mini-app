'use client';

import { useQuery } from '@tanstack/react-query';
import { getVerticalFunnel, type ReportRange, type VerticalId } from '@/lib/admin-reports-client';
import { VERTICAL_FUNNEL_MAX_DAYS, rangeError } from '@/lib/admin-reports';
import { formatVnd } from '@/lib/shop-client';
import { LoadError, Notice, ScrollRegion } from './ui';

const LABEL: Record<VerticalId, string> = { household: 'Gia dụng', food: 'Thực phẩm', flower: 'Hoa', mixed: 'Đơn lẫn' };
const pct = (n: number | null) => (n === null ? '—' : `${n}%`);

/**
 * Phễu đơn theo ba mảng: đặt, xác nhận, giao xong, huỷ hoặc trả, GMV. Mảng suy từ hàng trong đơn nên đơn có hàng của hai mảng vào "Đơn lẫn". Chỉ đọc, chỉ số đếm.
 * Các bước "xem sản phẩm" và "thêm giỏ" chưa tách theo mảng vì sự kiện phía khách chưa mang mảng hàng.
 */
export function ReportsVerticalSection({ range }: { range: ReportRange }) {
  const error = rangeError(range.from, range.to, VERTICAL_FUNNEL_MAX_DAYS);
  const q = useQuery({ queryKey: ['admin-report-vertical', range.from, range.to], queryFn: () => getVerticalFunnel(range), enabled: !error });

  return (
    <section className="space-y-3" aria-labelledby="reports-vertical-title">
      <h3 id="reports-vertical-title" className="text-base font-semibold text-stone-900">
        Phễu đơn theo mảng hàng
      </h3>
      {error && (
        <Notice tone="warning" role="alert">
          {error} Phễu theo mảng đọc từng đơn nên giới hạn {VERTICAL_FUNNEL_MAX_DAYS} ngày.
        </Notice>
      )}
      {!error && q.isLoading && <p className="text-sm text-stone-500">Đang tải phễu theo mảng…</p>}
      {!error && q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được phễu theo mảng hàng.</LoadError>}
      {q.data && !error && (
        <>
          <Notice>
            Đặt = mọi đơn đặt trong khoảng ngày. Xác nhận = từ xác nhận trở đi (không tính chờ thanh toán, huỷ, trả). GMV chỉ cộng đơn còn hiệu lực. Mảng của đơn suy từ hàng trong đơn; đơn có hàng của nhiều mảng vào Đơn lẫn. Bước xem sản phẩm và thêm giỏ chưa tách theo mảng.
          </Notice>
          <ScrollRegion label="Phễu đơn theo mảng hàng">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead>
                <tr className="text-xs text-stone-600">
                  <th className="py-1 pr-2 font-medium">Mảng</th>
                  <th className="py-1 pr-2 text-right font-medium">Đặt</th>
                  <th className="py-1 pr-2 text-right font-medium">Xác nhận</th>
                  <th className="py-1 pr-2 text-right font-medium">Giao xong</th>
                  <th className="py-1 pr-2 text-right font-medium">Huỷ/trả</th>
                  <th className="py-1 text-right font-medium">GMV</th>
                </tr>
              </thead>
              <tbody>
                {q.data.verticals.map((v) => (
                  <tr key={v.vertical} className="border-t border-stone-100">
                    <td className="py-1 pr-2 font-medium">{LABEL[v.vertical]}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{v.placed}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      {v.confirmed} <span className="text-xs text-stone-600">{pct(v.confirmRatePct)}</span>
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      {v.delivered} <span className="text-xs text-stone-600">{pct(v.deliverRatePct)}</span>
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">{v.cancelledOrReturned}</td>
                    <td className="py-1 text-right tabular-nums">{formatVnd(v.gmv)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        </>
      )}
    </section>
  );
}
