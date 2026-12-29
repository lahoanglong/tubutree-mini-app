'use client';

import { useQuery } from '@tanstack/react-query';
import { getCouponAbuseReport } from '@/lib/admin-client';
import { isForbidden } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { LoadError } from './ui';

const MATCH_LABEL: Record<string, string> = { phone: 'cùng SĐT', address: 'cùng địa chỉ', both: 'cùng SĐT và địa chỉ' };

/**
 * Cảnh báo mã giảm giá bị một người dùng bằng nhiều tài khoản (tubu-w125). Chỉ hiện khi có ca nghi ngờ trong 14 ngày; không có ca thì không chiếm chỗ.
 * Lỗi tải thì nói một dòng kèm Thử lại, để không trông như không có ca nghi. Nhân viên không có quyền xem báo cáo (403) thì không vẽ gì.
 */
export function CouponAbuseCard() {
  const q = useQuery({ queryKey: ['admin', 'coupon-abuse', 14], queryFn: () => getCouponAbuseReport(14), staleTime: 60_000 });
  const r = q.data;
  if (!r && q.isError && !isForbidden(q.error)) {
    return <LoadError message="Không tải được cảnh báo dùng mã bằng nhiều tài khoản." onRetry={() => q.refetch()} retrying={q.isFetching} />;
  }
  if (!r || r.total === 0) return null;
  return (
    <details className="rounded-card border border-warning-fg bg-warning-bg p-3 text-sm" data-testid="coupon-abuse-card">
      <summary className="min-h-11 cursor-pointer font-medium text-warning-fg">
        {r.truncated ? 'Hơn ' : ''}{r.total} lượt nghi dùng mã bằng nhiều tài khoản trong {r.days} ngày
        {r.blocked > 0 ? `, đã chặn ${r.blocked}` : ''}
      </summary>
      <p className="mt-2 text-xs text-stone-600">
        Cùng SĐT hoặc cùng địa chỉ giao với tài khoản khác đã dùng mã. Có thể là người trong một nhà. Chỉ trùng SĐT mới bị chặn (khi bật chặn), trùng địa chỉ một mình chỉ cảnh báo.
        {r.truncated ? ' Số liệu đã chạm trần đọc nên thấp hơn thực tế.' : ''}
      </p>
      <ul className="mt-2 space-y-1">
        {r.byCoupon.map((c) => (
          <li key={c.couponCode} className="flex justify-between gap-2">
            <span className="font-medium [overflow-wrap:anywhere]">{c.couponCode}</span>
            <span className="tabular-nums">{c.flags} lượt{c.blocked > 0 ? `, chặn ${c.blocked}` : ''}</span>
          </li>
        ))}
      </ul>
      <ul className="mt-2 space-y-1 border-t border-warning-fg pt-2 text-xs text-stone-700">
        {r.recent.slice(0, 10).map((e, i) => (
          <li key={`${e.at}-${i}`} className="[overflow-wrap:anywhere]">
            {formatDateTime(e.at)} · {e.couponCode} · {MATCH_LABEL[e.matchedOn] ?? e.matchedOn} với {e.otherAccounts} tài khoản khác{e.blocked ? ' · đã chặn' : ''}
            {e.userId ? ` · khách ${e.userId}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}
