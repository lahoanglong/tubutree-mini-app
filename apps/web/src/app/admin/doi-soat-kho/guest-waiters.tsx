'use client';

import { useId, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { BTN_LINK, LoadError } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatDate } from '@/lib/format-date';
import { getGuestWaiters } from './restock-plan-api';

/** Khách chưa đăng nhập để lại số chờ một biến thể: máy chủ chỉ trả số đã che, và chỉ tải khi mở. */
export function GuestWaiters({ variationId, count }: { variationId: string; count: number }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const q = useInfiniteQuery({
    queryKey: ['admin-restock-guest-waiters', variationId],
    queryFn: ({ pageParam }) => getGuestWaiters(variationId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: open,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div data-guest-waiters className="text-xs text-stone-700">
      <button type="button" className={BTN_LINK} aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen((v) => !v)}>
        {count} khách để lại số
      </button>
      {open && (
        <div id={listId}>
          {q.isLoading && <p role="status">Đang tải…</p>}
          {q.isError && <LoadError message={actionErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />}
          {rows.length > 0 && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {rows.map((r, i) => (
                <li key={i}>
                  {r.phoneMasked} · {formatDate(r.createdAt)}
                </li>
              ))}
            </ul>
          )}
          {q.hasNextPage && (
            <button type="button" className={BTN_LINK} onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
              Xem thêm
            </button>
          )}
        </div>
      )}
    </div>
  );
}
