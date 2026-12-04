'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getReviewFunnel, type ReviewFunnelStep } from '@/lib/admin-reports-client';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { BTN_SECONDARY, Notice } from './ui';

const WEEK_CHOICES = [4, 8, 12, 26] as const;
const nf = (n: number) => formatVnNumber(n);
const pct = (v: number | null) => (v === null ? '–' : `${String(v).replace('.', ',')}%`);

/** "2026-11-30" → "30/11". */
export function weekLabel(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${Number(d)}/${Number(m)}`;
}

function Row({ label, s }: { label: string; s: ReviewFunnelStep }) {
  return (
    <tr className="border-t border-stone-200">
      <th scope="row" className="py-1 pr-2 text-left font-medium text-stone-900">
        {label}
      </th>
      <td className="px-2 text-right">{nf(s.delivered)}</td>
      <td className="px-2 text-right">{nf(s.invited)}</td>
      <td className="px-2 text-right">{nf(s.reviewed)}</td>
      <td className="px-2 text-right">{nf(s.withMedia)}</td>
      <td className="pl-2 text-right font-medium">{pct(s.reviewedPct)}</td>
    </tr>
  );
}

/**
 * Phễu đánh giá cho admin (chỉ đọc), cờ `admin.review_funnel_enabled` (mặc định tắt: không có thẻ). Theo tuần giao: đơn giao xong → đã mời →
 * đã đánh giá → có ảnh; và món bán nhiều mà ít đơn được đánh giá. Chỉ số đếm, không có dữ liệu khách.
 */
export function ReviewFunnelCard() {
  const [weeks, setWeeks] = useState<number>(8);
  const q = useQuery({ queryKey: ['admin-review-funnel', weeks], queryFn: () => getReviewFunnel(weeks), retry: false });
  if (!q.data || !q.data.enabled) return null;
  const d = q.data;
  return (
    <details data-testid="review-funnel" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <summary className="min-h-[44px] cursor-pointer text-sm font-medium text-stone-900 sm:min-h-[32px]">
        Phễu đánh giá: {pct(d.total.reviewedPct)} đơn đã giao có đánh giá ({d.windowWeeks} tuần)
      </summary>
      <div className="mt-2 space-y-3">
        <Notice>
          Đếm theo tuần giao. &quot;Đã mời&quot; là tin mời đánh giá đã gửi (tài khoản đã đăng nhập). Thẻ nhắc trong app tính khi khách mở nên không có số lần hiện.
          Đánh giá nhập từ sàn không tính.
        </Notice>
        <div role="group" aria-label="Số tuần xem" className="flex flex-wrap gap-2">
          {WEEK_CHOICES.map((w) => (
            <button key={w} type="button" aria-pressed={weeks === w} onClick={() => setWeeks(w)} className={`${BTN_SECONDARY} ${weeks === w ? 'border-forest-600 text-forest-700' : ''}`}>
              {w} tuần
            </button>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-xs text-stone-800">
            <thead>
              <tr className="text-stone-600">
                <th scope="col" className="py-1 pr-2 text-left font-normal">Tuần giao</th>
                <th scope="col" className="px-2 text-right font-normal">Đã giao</th>
                <th scope="col" className="px-2 text-right font-normal">Đã mời</th>
                <th scope="col" className="px-2 text-right font-normal">Có đánh giá</th>
                <th scope="col" className="px-2 text-right font-normal">Có ảnh</th>
                <th scope="col" className="pl-2 text-right font-normal">Tỉ lệ</th>
              </tr>
            </thead>
            <tbody>
              {d.weeks.map((w) => (
                <Row key={w.week} label={weekLabel(w.week)} s={w} />
              ))}
              <Row label="Tổng" s={d.total} />
            </tbody>
          </table>
        </div>
        <div>
          <h4 className="text-sm font-medium text-stone-900">Món nên nhắc đánh giá trước</h4>
          {d.products.length === 0 ? (
            <p className="mt-1 text-xs text-stone-600">Chưa có món nào đủ số đơn để so sánh.</p>
          ) : (
            <ul data-testid="review-funnel-products" className="mt-1 space-y-1 text-xs text-stone-800">
              {d.products.map((p) => (
                <li key={p.productId} className="flex flex-wrap justify-between gap-x-2">
                  <span className="min-w-0 flex-1 font-medium text-stone-900">{p.name}</span>
                  <span>
                    {nf(p.lines)} đơn · {nf(p.reviewed)} có đánh giá ({pct(p.reviewedPct)}) · thiếu {nf(p.missing)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </details>
  );
}
