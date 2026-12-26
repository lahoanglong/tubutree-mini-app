'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { B2B_INQUIRY_STATUSES, type B2bInquiryStatus } from '@tubutree/shared-types';
import { B2B_INQUIRY_PAGE_SIZE, B2B_KIND_LABEL, B2B_STATUS_LABEL, listB2bInquiries, setB2bInquiryStatus } from '@/lib/admin-b2b-inquiries';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import { BTN_XS_SECONDARY, LoadError, Notice, chipClass } from './ui';

const KEY = ['admin', 'b2b-inquiries'] as const;
const FILTERS: (B2bInquiryStatus | null)[] = [null, ...B2B_INQUIRY_STATUSES];
const QTY = new Intl.NumberFormat('vi-VN');

/**
 * Yêu cầu báo giá quà doanh nghiệp (trang /qua-tang-doanh-nghiep và Mini /corporate-gifts): mới nhất trước, lọc theo trạng thái, 30 dòng một trang.
 * Nhân viên gọi số trên dòng rồi đổi trạng thái; mức giảm là mức theo bảng bậc lúc khách gửi.
 */
export function B2bInquiriesTab() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<B2bInquiryStatus | null>('NEW');
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const q = useQuery({ queryKey: [...KEY, status, page], queryFn: () => listB2bInquiries(status, page), placeholderData: keepPreviousData });
  const update = useMutation({
    mutationFn: (v: { id: string; status: B2bInquiryStatus }) => setB2bInquiryStatus(v.id, v.status),
    onSuccess: (row) => {
      setMsg({ tone: 'success', text: `Đã chuyển ${row.companyName} sang "${B2B_STATUS_LABEL[row.status]}".` });
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => setMsg({ tone: 'danger', text: actionErrorText(err) }),
  });

  const rows = q.data?.data ?? [];
  const total = q.data?.meta.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / B2B_INQUIRY_PAGE_SIZE));
  const beyondLast = q.isSuccess && !q.isPlaceholderData && page > lastPage;
  useEffect(() => {
    if (beyondLast) setPage(lastPage);
  }, [beyondLast, lastPage]);

  return (
    <section aria-label="Quà doanh nghiệp" className="space-y-3 rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <p className="text-sm text-stone-700">Người gọi lại khách: Thư</p>
      <div role="group" aria-label="Lọc theo trạng thái" className="flex flex-wrap gap-2">
        {FILTERS.map((s) => (
          <button
            key={s ?? 'all'}
            type="button"
            aria-pressed={status === s}
            className={chipClass(status === s)}
            onClick={() => {
              setStatus(s);
              setPage(1);
            }}
          >
            {s ? B2B_STATUS_LABEL[s] : 'Tất cả'}
          </button>
        ))}
      </div>
      {msg && (
        <Notice tone={msg.tone} role={msg.tone === 'danger' ? 'alert' : 'status'}>
          {msg.text}
        </Notice>
      )}
      {q.isError ? (
        <LoadError message={actionErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
      ) : q.isPending ? (
        <p className="text-sm text-stone-600">Đang tải…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-stone-600">Chưa có yêu cầu nào.</p>
      ) : (
        <ul className="divide-y divide-stone-200">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold text-stone-900">{r.companyName}</p>
                <p className="text-xs text-stone-600">
                  {QTY.format(r.quantity)} phần · giảm {r.discountPct}%{r.kind ? ` · ${B2B_KIND_LABEL[r.kind]}` : ''} · {r.source === 'miniapp' ? 'Mini App' : 'Web'} ·{' '}
                  {formatDateTime(r.createdAt)}
                </p>
                <a href={`tel:${r.phone}`} className="inline-flex min-h-11 items-center text-sm font-medium text-forest-700 underline tabular-nums">
                  {r.phone}
                </a>
              </div>
              <label className="text-xs text-stone-700">
                <span className="sr-only">Trạng thái của {r.companyName}</span>
                <select
                  value={r.status}
                  disabled={update.isPending}
                  onChange={(e) => update.mutate({ id: r.id, status: e.target.value as B2bInquiryStatus })}
                  className="min-h-11 rounded-control border border-stone-450 bg-stone-0 px-2 text-sm"
                >
                  {B2B_INQUIRY_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {B2B_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </label>
            </li>
          ))}
        </ul>
      )}
      {lastPage > 1 && (
        <div className="flex items-center justify-between text-xs text-stone-600">
          <button type="button" className={BTN_XS_SECONDARY} disabled={page <= 1 || q.isFetching} onClick={() => setPage((p) => p - 1)}>
            Trang trước
          </button>
          <span>
            Trang {page}/{lastPage} · {total} yêu cầu
          </span>
          <button type="button" className={BTN_XS_SECONDARY} disabled={page >= lastPage || q.isFetching} onClick={() => setPage((p) => p + 1)}>
            Trang sau
          </button>
        </div>
      )}
    </section>
  );
}
