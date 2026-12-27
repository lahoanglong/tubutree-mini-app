'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { ADMIN_SCREENS } from '@/app/admin/admin-tabs';
import { apiFetch } from '@/lib/client-api';
import { formatDate } from '@/lib/format-date';
import { BTN_XS_SECONDARY, ScrollRegion } from './ui';

/** `GET /admin/screen-views` (ScreenViewsReport ở apps/api/src/modules/admin/screen-views/screen-views.service.ts). */
interface ScreenViewsReport {
  days: number;
  from: string;
  /** Ngày đầu tiên có số trong khoảng này; null = chưa có lượt nào. */
  since: string | null;
  screens: { screen: string; views: number; lastDay: string; roles: { role: string; views: number }[] }[];
}

/** Trang đã gộp vào màn khác: lượt mở cũ còn trong số 30 ngày, vẫn gọi bằng tên cũ thay vì đoạn đường dẫn. */
const RETIRED_SCREENS: readonly (readonly [string, string])[] = [
  ['link-ngan', 'Link rút gọn'],
  ['xem-truoc-tin-nhac', 'Xem trước tin nhắc'],
  ['chien-dich-vong-quay', 'Chiến dịch vòng quay'],
  ['hieu-qua-khuyen-mai', 'Hiệu quả khuyến mãi'],
  ['catalog-wp-images', 'Bổ sung ảnh hàng loạt'],
  ['dashboard', 'Tổng quan chỉ số'],
  ['launchWatch', 'Theo dõi 72h sau launch'],
  ['bao-cao-tuan', 'Báo cáo tuần'],
  ['theo-doi-1212', 'Theo dõi 12.12'],
];
const LABELS = new Map<string, string>([...RETIRED_SCREENS, ...ADMIN_SCREENS.map((s) => [s.key, s.label] as const)]);
const roleLabel = (role: string) => (role === 'ADMIN' ? 'Quản trị viên' : role === 'STAFF' ? 'Nhân viên' : role.replaceAll('_', ' ').replaceAll('+', ' + '));

/** Màn quản trị nào được dùng, màn nào không: số lượt mở gộp theo vai, không có tên người. */
export function ScreenViewsCard() {
  const [days, setDays] = useState<7 | 30>(30);
  const q = useQuery({ queryKey: ['admin', 'screen-views', days], queryFn: () => apiFetch<ScreenViewsReport>(`/admin/screen-views?days=${days}`), staleTime: 5 * 60_000 });
  const screens = q.data?.screens ?? [];
  const opened = new Set(screens.map((s) => s.screen));
  const unused = ADMIN_SCREENS.filter((s) => !opened.has(s.key));
  return (
    <section aria-label="Lượt mở màn quản trị" className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-stone-900">Lượt mở màn quản trị</h3>
        <div role="group" aria-label="Khoảng thời gian đếm lượt mở" className="inline-flex gap-1">
          {([7, 30] as const).map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={`${BTN_XS_SECONDARY} ${days === d ? 'border-stone-900 font-semibold text-stone-900' : ''}`}>
              {d} ngày
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-stone-500">Đếm theo màn và vai, không lưu tên người.{q.data?.since ? ` Đếm từ ${formatDate(q.data.since)}.` : ''}</p>
      {q.isLoading && <p className="mt-2 text-sm text-stone-500">Đang tải số lượt mở…</p>}
      {q.isError && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-600">
          Không tải được số lượt mở.
          <button type="button" disabled={q.isFetching} onClick={() => void q.refetch()} className={BTN_XS_SECONDARY}>
            Thử lại
          </button>
        </p>
      )}
      {q.data && screens.length === 0 && <p className="mt-2 text-sm text-stone-600">Chưa có lượt mở nào trong {days} ngày qua.</p>}
      {screens.length > 0 && (
        <>
          <ScrollRegion label="Bảng lượt mở màn quản trị" stickyHead className="mt-2">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-stone-50 text-xs text-stone-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Màn</th>
                  <th className="px-3 py-2 text-right font-medium">Lượt mở</th>
                </tr>
              </thead>
              <tbody>
                {screens.map((s) => (
                  <tr key={s.screen} className="border-t border-stone-100">
                    <td className="px-3 py-2">
                      <span className="block font-medium text-stone-900">{LABELS.get(s.screen) ?? s.screen}</span>
                      <span className="block text-xs text-stone-500">
                        {s.roles.map((r) => `${roleLabel(r.role)} ${formatVnNumber(r.views)}`).join(' · ')} · gần nhất {formatDate(s.lastDay)}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right align-top font-semibold tabular-nums text-stone-900">{formatVnNumber(s.views)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
          {unused.length > 0 && (
            <details className="mt-2 text-sm text-stone-700">
              <summary className="flex min-h-[44px] cursor-pointer items-center font-medium">{unused.length} màn chưa ai mở</summary>
              <p className="text-xs text-stone-600">{unused.map((s) => s.label).join(' · ')}</p>
            </details>
          )}
        </>
      )}
    </section>
  );
}
