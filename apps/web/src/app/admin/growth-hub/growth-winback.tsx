'use client';

import { useQuery } from '@tanstack/react-query';
import { getWinbackPreview, type WinbackPreview } from '@/lib/admin-client';
import { isForbidden } from '@/lib/admin-error-text';
import { formatVnd } from '@/lib/shop-client';
import { LoadError, Notice } from '@/components/admin/ui';

/** Một dòng đủ đọc: lượt 02:00 tới cấp cho bao nhiêu khách, trần đang đặt, và nói rõ khi bị chặn. */
export function winbackLine(p: WinbackPreview): string {
  const who = `${p.eligible.toLocaleString('vi-VN')} khách chưa có mã tháng này (quá ${p.days} ngày chưa đặt lại)`;
  const cap = p.cap === null ? 'chưa đặt trần' : `trần ${p.cap.toLocaleString('vi-VN')} khách mỗi lượt`;
  return `Lần chạy tới (2 giờ sáng): ~${who}, mã ${formatVnd(p.amount)}, ${cap}.`;
}

/**
 * Thẻ chỉ đọc cho tính năng "Khách lâu không mua nhận mã": số khách đủ điều kiện và trần (voucher.winback_max_per_run). Chỉ hiện khi công tắc đang bật;
 * lỗi tải thì nói trong thẻ kèm Thử lại (ẩn đi thì trông như đang tắt), không kéo cả tab Khách quay lại vào trạng thái lỗi. API chỉ nhận ADMIN:
 * nhân viên (403) không thấy thẻ.
 */
export function GrowthWinback() {
  const q = useQuery({ queryKey: ['admin-winback-preview'], queryFn: getWinbackPreview, refetchInterval: 5 * 60_000 });
  const d = q.data;
  if (!d && q.isError && !isForbidden(q.error)) {
    return (
      <section aria-label="Mã giảm giá cho khách lâu không mua" data-growth-winback className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
        <h2 className="font-display text-base font-semibold text-stone-900">Khách lâu không mua nhận mã</h2>
        <LoadError message="Chưa đọc được số khách sẽ nhận mã." onRetry={() => q.refetch()} retrying={q.isFetching} />
      </section>
    );
  }
  if (!d || !d.enabled) return null;
  return (
    <section aria-label="Mã giảm giá cho khách lâu không mua" data-growth-winback className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <h2 className="font-display text-base font-semibold text-stone-900">Khách lâu không mua nhận mã</h2>
      <p className="mt-1 text-xs leading-relaxed text-stone-600">{winbackLine(d)}</p>
      {d.blockedByCap && (
        <div className="mt-2">
          <Notice tone="warning" role="alert">
            Vượt trần: lượt 2 giờ sáng tới sẽ KHÔNG cấp mã nào. Kiểm tra nguyên nhân rồi nâng trần ở Cấu hình (voucher.winback_max_per_run) nếu đúng.
          </Notice>
        </div>
      )}
    </section>
  );
}
