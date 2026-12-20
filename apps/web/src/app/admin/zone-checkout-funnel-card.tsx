'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ZONE_FUNNEL_STEPS,
  type LaunchWatchWindow,
  type ShopZone,
  type ZoneCheckoutFunnelDTO,
  type ZoneFunnelRowDTO,
  type ZoneFunnelStep,
} from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';
import { chipClass, ListSkeleton, LoadError, ScrollRegion } from '@/components/admin/ui';
import {
  WINDOW_OPTIONS,
  formatCount,
  formatPct,
  ratioPct,
} from '@/components/admin/launch-watch-format';

export const ZONE_LABEL: Record<ShopZone, string> = {
  household: 'Tubu Tree',
  food: 'Thực phẩm',
  flower: 'Hoa',
};
export const STEP_LABEL: Record<ZoneFunnelStep, string> = {
  pdp_view: 'Xem SP',
  add_to_cart: 'Thêm giỏ',
  address_ok: 'Chọn địa chỉ',
  order_placed: 'Đặt xong',
};

export const getZoneCheckoutFunnel = (win: LaunchWatchWindow) =>
  // wave-preflight-ignore mock-api-fallback: màn quản trị (ADMIN), không có trong Mini App và không nằm trong bộ e2e khách
  apiFetch<ZoneCheckoutFunnelDTO>(`/admin/analytics/zone-funnel?window=${win}`);

export interface ZoneFunnelView {
  /** Mỗi bước: số phiên và % đi tiếp từ bước trước (bước đầu: null). */
  cells: { step: ZoneFunnelStep; count: number; pctOfPrev: number | null }[];
  /** % phiên xem sản phẩm của khu đặt xong đơn; null khi chưa có phiên. */
  conversionPct: number | null;
  /** Bước rơi nhiều nhất (tỉ lệ đi tiếp thấp nhất); null khi chưa có phiên. */
  weakest: ZoneFunnelStep | null;
}

export function zoneFunnelView(row: ZoneFunnelRowDTO): ZoneFunnelView {
  const cells = ZONE_FUNNEL_STEPS.map((step, i) => ({
    step,
    count: row.steps[step],
    pctOfPrev: i === 0 ? null : ratioPct(row.steps[step], row.steps[ZONE_FUNNEL_STEPS[i - 1]!]),
  }));
  let weakest: ZoneFunnelView['weakest'] = null;
  let low = Infinity;
  for (const c of cells) {
    if (c.pctOfPrev != null && c.pctOfPrev < low) {
      low = c.pctOfPrev;
      weakest = c.step;
    }
  }
  return { cells, conversionPct: ratioPct(row.steps.order_placed, row.steps.pdp_view), weakest };
}

function ZoneRow({ row }: { row: ZoneFunnelRowDTO }) {
  const v = zoneFunnelView(row);
  return (
    <tr data-zone={row.zone} className="border-t border-stone-200">
      <th scope="row" className="py-2 pr-2 text-left font-medium text-stone-900">
        {ZONE_LABEL[row.zone]}
      </th>
      {v.cells.map((c) => (
        <td key={c.step} data-step={c.step} className="px-2 py-2 text-right align-top">
          <span className="block font-medium text-stone-900">{formatCount(c.count)}</span>
          {c.pctOfPrev != null && (
            <span
              className={`block text-xs ${c.step === v.weakest ? 'font-semibold text-danger-700' : 'text-stone-500'}`}
            >
              {formatPct(c.pctOfPrev)}
              {c.step === v.weakest && <span className="sr-only"> (rơi nhiều nhất)</span>}
            </span>
          )}
        </td>
      ))}
      <td className="py-2 pl-2 text-right align-top font-semibold text-forest-700">
        {formatPct(v.conversionPct)}
      </td>
    </tr>
  );
}

/**
 * Thẻ "Phễu mua theo khu" ở Tổng quan: số phiên tới từng bước (xem sản phẩm, thêm giỏ, chọn địa chỉ, đặt xong) của ba khu, kèm % đi tiếp từ
 * bước trước; bước rơi nhiều nhất của mỗi khu tô đỏ. Chỉ đọc, chỉ số đếm.
 */
export function ZoneCheckoutFunnelCard() {
  const [win, setWin] = useState<LaunchWatchWindow>('d7');
  const q = useQuery({
    queryKey: ['admin-zone-funnel', win],
    queryFn: () => getZoneCheckoutFunnel(win),
    staleTime: 60_000,
  });
  const rows = q.data?.rows ?? [];
  const empty = rows.every((r) => r.steps.pdp_view === 0);
  return (
    <section
      aria-labelledby="zone-funnel-title"
      aria-busy={q.isFetching || undefined}
      className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="zone-funnel-title"
          className="m-0 font-display text-lg font-semibold text-stone-900"
        >
          Phễu mua theo khu
        </h2>
        <div role="group" aria-label="Khoảng thời gian" className="flex gap-1.5">
          {WINDOW_OPTIONS.map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={win === o.key}
              onClick={() => setWin(o.key)}
              className={chipClass(win === o.key)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <p className="m-0 mt-1 text-xs text-stone-500">
        Số phiên tới từng bước, % là tỉ lệ đi tiếp.
        {q.data?.hcmOnly === false ? '' : ' Thực phẩm, Hoa chỉ tính địa chỉ TP.HCM.'} Chưa gồm đơn khách
        không đăng nhập.
      </p>
      <div className="mt-2">
        {q.isLoading ? (
          <ListSkeleton label="Đang tải phễu theo khu" rows={3} className="h-12" />
        ) : q.isError || !q.data ? (
          <LoadError
            message="Không tải được phễu theo khu."
            onRetry={() => q.refetch()}
            retrying={q.isFetching}
          />
        ) : empty ? (
          <p className="m-0 text-sm text-stone-700">Chưa có phiên mua nào trong khoảng này.</p>
        ) : (
          <ScrollRegion label="Phễu mua theo khu">
            <table className="w-full min-w-[480px] text-sm tabular-nums">
              <thead>
                <tr className="text-left text-stone-500">
                  <th scope="col" className="py-1 pr-2 font-medium">
                    Khu
                  </th>
                  {ZONE_FUNNEL_STEPS.map((s) => (
                    <th key={s} scope="col" className="px-2 text-right font-medium">
                      {STEP_LABEL[s]}
                    </th>
                  ))}
                  <th scope="col" className="pl-2 text-right font-medium">
                    Chốt đơn
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <ZoneRow key={r.zone} row={r} />
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </div>
    </section>
  );
}
