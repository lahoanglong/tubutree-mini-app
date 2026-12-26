'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getNotificationPreview, type NotificationPreviewItem } from '@/lib/admin-client';
import { templateName } from './notification-template-names';
import { Notice, ToneBadge, LoadError, ListSkeleton, chipClass } from './ui';

/** Lọc danh sách xem trước: chỉ tin có vấn đề hoặc tất cả. Tin có vấn đề luôn lên đầu. */
export function sortPreview(items: readonly NotificationPreviewItem[], onlyProblems: boolean): NotificationPreviewItem[] {
  const list = onlyProblems ? items.filter((i) => i.problems.length > 0) : [...items];
  return list.sort((a, b) => Number(b.problems.length > 0) - Number(a.problems.length > 0) || a.code.localeCompare(b.code));
}

/**
 * Xem trước MỌI tin gửi khách (Zalo, trong app, email) bằng dữ liệu giả, kèm vấn đề tìm thấy (biến không điền, chữ lỗi, dấu câu, thiếu dấu, quá dài).
 * Chỉ đọc: không gửi gì, không dùng dữ liệu khách. Chỉ tải khi quản trị viên bấm mở; `defaultOpen` (nhân viên) thì mở sẵn, không có nút ẩn.
 */
export function NotificationPreviewPanel({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [onlyProblems, setOnlyProblems] = useState(true);
  const q = useQuery({ queryKey: ['admin-notification-preview'], queryFn: getNotificationPreview, enabled: open, staleTime: 60_000 });
  const rows = q.data ? sortPreview(q.data.items, onlyProblems) : undefined;
  const filters = (
    <div role="group" aria-label="Lọc xem trước" className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={onlyProblems} onClick={() => setOnlyProblems(true)} className={chipClass(onlyProblems)}>
        Chỉ tin có vấn đề
      </button>
      <button type="button" aria-pressed={!onlyProblems} onClick={() => setOnlyProblems(false)} className={chipClass(!onlyProblems)}>
        Tất cả
      </button>
    </div>
  );
  return (
    <section aria-label="Xem trước tin gửi khách" className={open && !defaultOpen ? 'rounded-card border border-stone-200 bg-stone-0 p-3' : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        {defaultOpen ? (
          filters
        ) : (
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-[44px] text-sm font-semibold text-forest-700 underline sm:min-h-[32px]">
            {open ? 'Ẩn xem trước tin gửi khách' : 'Xem trước & kiểm tra mọi tin gửi khách'}
          </button>
        )}
        {q.data && (
          <span className="text-xs text-stone-600">
            {q.data.summary.withProblems === 0 ? `${q.data.summary.total} tin, không thấy vấn đề` : `${q.data.summary.withProblems} / ${q.data.summary.total} tin có vấn đề`}
          </span>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          {!defaultOpen && filters}
          {q.isLoading && <ListSkeleton label="Đang dựng bản xem trước" rows={3} className="h-16" />}
          {q.isError && (
            <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
              Không tải được bản xem trước.
            </LoadError>
          )}
          {rows && rows.length === 0 && <p className="text-sm text-stone-600">Không có tin nào có vấn đề.</p>}
          <ul className="space-y-2">
            {rows?.map((i) => (
              <li key={`${i.kind}:${i.code}`} data-preview-code={i.code} className="rounded-control border border-stone-200 p-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span data-name className="font-medium text-stone-900">{templateName(i.code)}</span>
                  <ToneBadge tone="neutral">{i.kind === 'email' ? 'Email' : i.channel === 'ZNS' ? 'Zalo + trong app' : 'Trong app'}</ToneBadge>
                  {i.problems.length > 0 ? <ToneBadge tone="warning">{i.problems.length} vấn đề</ToneBadge> : <ToneBadge tone="success">Ổn</ToneBadge>}
                </div>
                {i.subject && <p className="mt-1 text-xs text-stone-600">Tiêu đề: {i.subject}</p>}
                <p className="mt-1 whitespace-pre-wrap break-words text-stone-800">{i.text}</p>
                {i.textWithoutNotes && i.textWithoutNotes !== i.text && (
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs text-stone-600">Khi câu ghi chú để trống: {i.textWithoutNotes}</p>
                )}
                {i.problems.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs text-warning-fg">
                    {i.problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <Notice tone="info">Giá trị trong bản xem trước là dữ liệu giả (mã đơn, số tiền, tên...), không gửi tin nào và không đụng dữ liệu khách.</Notice>
        </div>
      )}
    </section>
  );
}
