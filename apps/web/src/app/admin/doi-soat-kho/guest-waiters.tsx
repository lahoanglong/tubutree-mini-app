'use client';

import { useId, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import type { RestockGuestWaiter } from '@tubutree/shared-types';
import { BTN_LINK, LoadError } from '@/components/admin/ui';
import { actionErrorText } from '@/lib/admin-error-text';
import { formatDate } from '@/lib/format-date';
import { variationLabel } from '@/lib/variation-label';
import { getGuestReady, getGuestWaiters, markGuestContacted, revealGuestPhone, undoGuestContacted } from './restock-plan-api';

/** Nút "Đã báo khách" đổi thành "Hoàn tác" ngay tại chỗ: bỏ cú bấm thứ hai của một lần bấm đúp, không thì nó hoàn tác luôn. */
const DOUBLE_TAP_MS = 600;

/**
 * Một khách chờ: số che cho tới khi bấm "Xem số". Đã báo thì dòng đứng yên tại chỗ cùng nút Hoàn tác tới lần mở trang sau. Máy chủ không trả lại dòng
 * đã báo, nên cả hai thao tác khai `skipAdminInvalidate`: QueryClient của web tải lại mọi khoá admin sau mỗi mutation và sẽ gỡ luôn nút Hoàn tác.
 */
function GuestWaiterRow({ waiter, canMark }: { waiter: RestockGuestWaiter; canMark: boolean }) {
  const [done, setDone] = useState<'me' | 'other' | null>(null);
  const changedAt = useRef(0);
  const reveal = useMutation({ mutationFn: () => revealGuestPhone(waiter.id), meta: { skipAdminInvalidate: true } });
  const contact = useMutation({
    mutationFn: async () => {
      if (done !== 'me') return (await markGuestContacted(waiter.id)).contactedBy;
      await undoGuestContacted(waiter.id);
      return null;
    },
    onSuccess: (next) => {
      changedAt.current = Date.now();
      setDone(next);
    },
    meta: { skipAdminInvalidate: true },
  });
  const phone = reveal.data?.phone;
  const failed = contact.error ?? reveal.error;
  const busy = reveal.isPending || contact.isPending;
  const pressReveal = () => {
    if (busy) return;
    contact.reset();
    reveal.mutate();
  };
  const pressContact = () => {
    if (busy || Date.now() - changedAt.current < DOUBLE_TAP_MS) return;
    // Giữ số đã xem, chỉ bỏ lời lỗi cũ.
    if (reveal.isError) reveal.reset();
    contact.mutate();
  };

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
          <button type="button" className={`${BTN_LINK} aria-disabled:opacity-50`} aria-disabled={busy || undefined} onClick={pressReveal}>
            Xem số
          </button>
        )}
        {canMark && done !== 'other' && (
          <button type="button" className={`${BTN_LINK} aria-disabled:opacity-50`} aria-disabled={busy || undefined} onClick={pressContact}>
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

/**
 * Khách chưa đăng nhập để lại số chờ một biến thể: máy chủ chỉ trả số đã che, và chỉ tải khi mở. `canMark` chỉ bật khi hàng đã về: đánh dấu sớm thì
 * lúc hàng về khách không còn trong danh sách cần báo. Đóng lại chỉ ẩn đi, để dòng vừa đánh dấu còn nút Hoàn tác khi mở lại.
 */
export function GuestWaiters({ variationId, count, canMark = false }: { variationId: string; count: number; canMark?: boolean }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const listId = useId();
  const q = useInfiniteQuery({
    queryKey: ['admin-restock-guest-waiters', variationId],
    queryFn: ({ pageParam }) => getGuestWaiters(variationId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: opened,
    // Rớt mạng rồi có lại (hay gặp khi đang gọi điện) mà tự tải lại thì mất nút Hoàn tác.
    refetchOnReconnect: false,
  });
  const toggle = () => {
    setOpen((v) => !v);
    setOpened(true);
  };
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div data-guest-waiters className="text-xs text-stone-700">
      <button type="button" className={BTN_LINK} aria-expanded={open} aria-controls={open ? listId : undefined} onClick={toggle}>
        {count} khách để lại số
      </button>
      {opened && (
        <div id={listId} hidden={!open}>
          {q.isLoading && <p role="status">Đang tải…</p>}
          {q.isError && <LoadError message={actionErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />}
          {q.isSuccess && rows.length === 0 && <p>Không còn khách nào cần báo.</p>}
          {rows.length > 0 && (
            <ul className="divide-y divide-stone-100">
              {rows.map((r) => (
                <GuestWaiterRow key={r.id} waiter={r} canMark={canMark} />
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
  const q = useQuery({ queryKey: ['admin-restock-guest-ready'], queryFn: getGuestReady, refetchOnReconnect: false });
  if (q.isError && !q.data) return <LoadError message={actionErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />;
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
              {variationLabel(r.variationName, 1, r.productName) ? <span className="font-normal text-stone-600"> · {variationLabel(r.variationName, 1, r.productName)}</span> : null}
            </p>
            <p className="break-words text-xs text-stone-500">SKU {r.sku}</p>
            <GuestWaiters variationId={r.variationId} count={r.count} canMark />
          </li>
        ))}
      </ul>
    </section>
  );
}
