'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  FUNNEL_SOURCE_DIMENSIONS,
  type FunnelSourceDimension,
  type PurchaseFunnelBySourceDTO,
  type PurchaseFunnelSourceRowDTO,
  type LaunchWatchWindow,
} from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';
import { chipClass, ListSkeleton, LoadError, ScrollRegion } from '@/components/admin/ui';
import { formatCount, formatPct, ratioPct } from '@/components/admin/launch-watch-format';

const DIMENSION_LABELS: Record<FunnelSourceDimension, string> = { source: 'Theo nguồn vào', campaign: 'Theo chiến dịch' };

/** Tên dễ đọc cho vài nguồn hay gặp; nguồn lạ hiện nguyên mã (không đoán nghĩa). */
const SOURCE_LABELS: Record<string, string> = {
  ctv: 'CTV giới thiệu',
  zalo_oa: 'Zalo OA',
  zalo: 'Zalo',
  'zalo-nhom': 'Nhóm Zalo khách quen',
  'the-hop-hang': 'Thẻ in từ trang Link bán hàng',
  'the-don-web': 'Thẻ trong đơn web',
  'the-quay': 'Thẻ bán tại quầy',
  'the-hoi-cho': 'Thẻ hội chợ',
  google: 'Google',
  coccoc: 'Cốc Cốc',
  bing: 'Bing',
  facebook: 'Facebook',
  fb: 'Facebook (link gắn mã fb)',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  chatgpt: 'ChatGPT',
  perplexity: 'Perplexity',
  blog: 'Blog Tubu Tree',
  'web-khac': 'Trang web khác',
  organic: 'Tự nhiên',
  direct: 'Vào thẳng',
  '(không rõ)': 'Không rõ nguồn',
  '(nguồn khác)': 'Các nguồn còn lại',
};
export const sourceLabel = (key: string): string => SOURCE_LABELS[key] ?? key;

export const getFunnelBySource = (win: LaunchWatchWindow, by: FunnelSourceDimension | 'link') =>
  // wave-preflight-ignore mock-api-fallback: màn quản trị (ADMIN), không có trong Mini App và không nằm trong bộ e2e khách
  apiFetch<PurchaseFunnelBySourceDTO>(`/admin/analytics/funnel-by-source?window=${win}&by=${by}`);

/** % phiên có đơn trên tổng phiên của kênh; null khi kênh chưa có phiên. */
export const orderRatePct = (r: PurchaseFunnelSourceRowDTO): number | null => ratioPct(r.steps.order_placed, r.sessions);

/**
 * Phễu mua chia theo kênh vào (nguồn chạm đầu hoặc chiến dịch) cho cửa sổ đang chọn ở Theo dõi launch. Chỉ đọc, chỉ số đếm, dùng dữ liệu sự kiện sẵn có
 * (không thêm theo dõi mới). Cùng định nghĩa phiên và bước với bảng "Phễu mua" ngay phía trên, nên tổng phiên các dòng bằng tổng phiên của bảng đó.
 */
export function PurchaseFunnelSourceBlock({ win }: { win: LaunchWatchWindow }) {
  const [by, setBy] = useState<FunnelSourceDimension>('source');
  const q = useQuery({ queryKey: ['admin-funnel-by-source', win, by], queryFn: () => getFunnelBySource(win, by) });
  const d = q.data;
  const rows = d ? [...d.rows, ...(d.other ? [d.other] : [])] : [];
  return (
    <section aria-label="Phễu mua theo kênh" className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
      <h2 className="text-base font-semibold text-stone-900">Phễu mua theo kênh vào</h2>
      <p className="mt-0.5 text-xs text-stone-500">
        Nguồn của một phiên là nguồn đầu tiên ghi được trong phiên (khách bấm link CTV, Zalo OA, thông báo…). Phiên không ghi nguồn vào &ldquo;Không rõ nguồn&rdquo;.
        Cột cuối là số phiên có đơn trên số phiên của kênh.
      </p>
      <div role="group" aria-label="Cách chia kênh" className="mt-2 flex gap-2">
        {FUNNEL_SOURCE_DIMENSIONS.map((k) => (
          <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)} className={chipClass(by === k)}>
            {DIMENSION_LABELS[k]}
          </button>
        ))}
      </div>
      <div className="mt-2">
        {q.isLoading ? (
          <ListSkeleton label="Đang tải phễu theo kênh" rows={3} className="h-16" />
        ) : q.isError || !d ? (
          <LoadError message="Không tải được phễu theo kênh." onRetry={() => q.refetch()} retrying={q.isFetching} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-stone-700">Chưa có phiên nào trong khoảng này.</p>
        ) : (
          <ScrollRegion label="Phễu mua theo kênh vào">
            <table className="w-full min-w-[560px] text-sm tabular-nums">
              <thead>
                <tr className="text-left text-stone-500">
                  <th scope="col" className="py-1 pr-2 font-medium">{by === 'source' ? 'Nguồn' : 'Chiến dịch'}</th>
                  <th scope="col" className="px-2 text-right font-medium">Phiên</th>
                  <th scope="col" className="px-2 text-right font-medium">Xem SP</th>
                  <th scope="col" className="px-2 text-right font-medium">Thêm giỏ</th>
                  <th scope="col" className="px-2 text-right font-medium">Vào TT</th>
                  <th scope="col" className="px-2 text-right font-medium">Có đơn</th>
                  <th scope="col" className="pl-2 text-right font-medium">Đơn / phiên</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-stone-200">
                    <th scope="row" className="py-2 pr-2 text-left font-normal text-stone-900">{sourceLabel(r.key)}</th>
                    <td className="px-2 text-right font-medium">{formatCount(r.sessions)}</td>
                    <td className="px-2 text-right">{formatCount(r.steps.product_viewed)}</td>
                    <td className="px-2 text-right">{formatCount(r.steps.add_or_buy)}</td>
                    <td className="px-2 text-right">{formatCount(r.steps.checkout_started)}</td>
                    <td className="px-2 text-right">{formatCount(r.steps.order_placed)}</td>
                    <td className="pl-2 text-right text-stone-700">{formatPct(orderRatePct(r))}</td>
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
