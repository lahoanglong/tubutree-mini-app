'use client';

import { useId, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import type { RestockGuestWaiter } from '@tubutree/shared-types';
import { BTN_LINK, LoadError } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatDate } from '@/lib/format-date';
import { getGuestReady, getGuestWaiters, markGuestContacted, revealGuestPhone, undoGuestContacted } from './restock-plan-api';

/**
 * Một khách chờ: số che cho tới khi bấm "Xem số". Đã báo thì dòng đứng yên tại chỗ cùng nút Hoàn tác, lần tải sau mới mất: tải lại ngay sẽ giấu
 * luôn nút Hoàn tác khi nhân viên bấm nhầm.
 */
function GuestWaiterRow({ waiter }: { waiter: RestockGuestWaiter }) {
  const [done, setDone] = useState<'me' | 'other' | null>(null);
  const reveal = useMutation({ mutationFn: () => revealGuestPhone(waiter.id) });
  const contact = useMutation({
    mutationFn: async () => {
      if (done !== 'me') return (await markGuestContacted(waiter.id)).contactedBy;
      await undoGuestContacted(waiter.id);
      return null;
    },
    onSuccess: setDone,
  });
  const phone = reveal.data?.phone;
  const failed = contact.error ?? reveal.error;
  const busy = reveal.isPending || contact.isPending;

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3">
      <span className={done ? 'text-stone-500' : undefined}>
        {phone && !done ? (
          <a href={`tel:${phone}`} className={`${BTN_LINK} font-semibold`}>
            {phone}
          </a>
        ) : (
          waiter.phoneMasked
        )}{' '}
        · {formatDate(waiter.createdAt)}
      </span>
      <span className="flex items-center gap-x-1">
        <span role="status">{done === 'me' ? 'Đã báo' : done === 'other' ? 'Đồng nghiệp đã báo' : ''}</span>
        {!phone && !done && (
          <button type="button" className={`${BTN_LINK} aria-disabled:opacity-50`} aria-disabled={busy || undefined} onClick={() => !busy && reveal.mutate()}>
            Xem số
          </button>
        )}
        {done !== 'other' && (
          <button type="button" className={`${BTN_LINK} aria-disabled:opacity-50`} aria-disabled={busy || undefined} onClick={() => !busy && contact.mutate()}>
            {done === 'me' ? 'Hoàn tác' : 'Đã báo khách'}
          </button>
        )}
      </span>
      {failed && (
        <p role="alert" className="w-full break-words text-danger-fg">
          {actionErrorText(failed)}
        </p>
      )}
    </li>
  );
}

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
          {q.isSuccess && rows.length === 0 && <p>Không còn khách nào cần báo.</p>}
          {rows.length > 0 && (
            <ul className="divide-y divide-stone-100">
              {rows.map((r) => (
                <GuestWaiterRow key={r.id} waiter={r} />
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

/**
 * Hàng đã về mà còn khách chưa được báo. Khối riêng vì món vừa đủ hàng thường không còn dòng nào ở bảng cần nhập. Không có ai cần báo, hoặc cờ
 * catalog.restock_guest_enabled tắt, thì không hiện gì.
 */
export function GuestReady() {
  const q = useQuery({ queryKey: ['admin-restock-guest-ready'], queryFn: getGuestReady });
  if (q.isError) return <LoadError message={actionErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />;
  if (!q.data || q.data.rows.length === 0) return null;
  return (
    <section data-guest-ready aria-labelledby="guest-ready-title" className="rounded-card border border-stone-200 bg-stone-0">
      <h3 id="guest-ready-title" className="px-3 pt-2 text-sm font-semibold text-stone-900">
        Hàng đã về, gọi báo khách
      </h3>
      <ul className="divide-y divide-stone-200">
        {q.data.rows.map((r) => (
          <li key={r.variationId} className="px-3 py-2">
            <p className="break-words text-sm font-medium text-stone-900">
              {r.productName}
              {r.variationName && r.variationName !== r.productName ? <span className="font-normal text-stone-600"> · {r.variationName}</span> : null}
            </p>
            <p className="break-words text-xs text-stone-500">SKU {r.sku}</p>
            <GuestWaiters variationId={r.variationId} count={r.count} />
          </li>
        ))}
      </ul>
    </section>
  );
}
