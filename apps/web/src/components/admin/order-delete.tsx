'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { actionErrorText } from '@/lib/admin-error-text';
import {
  ORDER_DELETIONS_KEY,
  deleteOrders,
  getOrderDeletions,
  restoreOrder,
  retryPancakeDelete,
  type DeletedOrder,
} from '@/lib/admin-order-delete-client';
import { formatDateTime } from '@/lib/format-date';
import { formatVnd } from '@/lib/shop-client';
import { useConfirm } from './confirm-dialog';
import { SideDrawer } from './side-drawer';
import { BTN_SMALL, Notice } from './ui';

export interface OrderPick {
  id: string;
  code: string;
  recentTransfer?: boolean;
}

/** `deleteBlock` vắng (cờ tắt, không phải ADMIN) thì không có nút; chuỗi = lý do không xoá được; null = xoá được. */
export interface Deletable extends OrderPick {
  deleteBlock?: string | null;
}

export function OrderDeleteButton({ order, onDelete, busy }: { order: Deletable; onDelete: (list: OrderPick[]) => void; busy: boolean }) {
  if (order.deleteBlock === undefined) return null;
  const reason = order.deleteBlock;
  return (
    <span className="inline-flex flex-col items-end gap-0.5" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        data-order-delete={order.code}
        disabled={reason !== null || busy}
        aria-label={`Xoá đơn ${order.code}`}
        onClick={() => onDelete([{ id: order.id, code: order.code, recentTransfer: order.recentTransfer }])}
        className={`${BTN_SMALL} min-h-[44px] min-w-[44px] text-danger-fg disabled:text-stone-400`}
      >
        Xoá
      </button>
      {reason !== null && <span className="max-w-[9rem] text-right text-[11px] leading-tight text-stone-500">{reason}</span>}
    </span>
  );
}

const PANCAKE_WAITING = new Set(['PENDING', 'FAILED']);

/**
 * Hộp xác nhận xoá, lượt xoá, và mục "Đã xoá". `onChanged` chạy sau mỗi lần xoá hay khôi phục để danh sách đơn tải lại.
 * `active` = người đang xem là ADMIN; máy chủ vẫn tự kiểm quyền và cờ.
 */
export function useOrderDelete(active: boolean, onChanged: () => void) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const q = useQuery({ queryKey: ORDER_DELETIONS_KEY, queryFn: getOrderDeletions, enabled: active, retry: false });
  const data = q.data?.enabled ? q.data : null;

  const run = async (work: () => Promise<{ tone: 'success' | 'danger'; text: string }>) => {
    setBusy(true);
    setNote(null);
    try {
      setNote(await work());
    } catch (e) {
      setNote({ tone: 'danger', text: actionErrorText(e) });
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ORDER_DELETIONS_KEY });
      onChanged();
    }
  };

  /** `blocked`: số đơn đang chọn không xoá được, chỉ để báo trong hộp xác nhận. */
  const ask = async (list: OrderPick[], blocked = 0) => {
    if (list.length === 0) return;
    const ok = await confirm({
      title: `Xoá ${list.length} đơn?`,
      message: [
        list.map((o) => o.code).join(', '),
        'Xoá cả trên Pancake. Khôi phục được trong 30 ngày ở mục Đã xoá.',
        ...(list.some((o) => o.recentTransfer) ? ['Đơn chuyển khoản mới huỷ, tiền có thể về trễ.'] : []),
        ...(blocked > 0 ? [`${blocked} đơn đang chọn không xoá được.`] : []),
      ].join('\n'),
      confirmLabel: 'Xoá',
      tone: 'danger',
    });
    if (!ok) return;
    await run(async () => {
      const res = await deleteOrders(list.map((o) => o.id));
      const skipped = res.skipped.map((s) => `${s.code ?? 'Đơn'}: ${s.reason}`).join('; ');
      return skipped
        ? { tone: 'danger', text: `Đã xoá ${res.deleted.length} đơn. Chưa xoá ${res.skipped.length}: ${skipped}` }
        : { tone: 'success', text: `Đã xoá ${res.deleted.length} đơn.` };
    });
  };

  const restore = (o: DeletedOrder) =>
    run(async () => {
      const res = await restoreOrder(o.id);
      return { tone: 'success', text: res.pancakeDeleted ? `Đã khôi phục ${res.code}. Kiểm tra lại đơn trên Pancake, có thể đã bị xoá.` : `Đã khôi phục ${res.code}.` };
    });

  const retry = (o: DeletedOrder) =>
    run(async () => {
      const res = await retryPancakeDelete(o.id);
      return { tone: 'success', text: `Đang xoá lại ${res.code} trên Pancake.` };
    });

  const waiting = data?.deleted.filter((o) => PANCAKE_WAITING.has(o.pancakeDeleteStatus ?? '')).length ?? 0;
  const view = (
    <>
      {data && (data.deletable.length > 0 || data.deleted.length > 0) && (
        <div className="flex flex-wrap items-center gap-2" data-order-delete-bar>
          {data.deletable.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void ask(data.deletable)} className={`${BTN_SMALL} min-h-[44px] text-danger-fg`}>
              Xoá đơn đã huỷ ({data.deletable.length})
            </button>
          )}
          {data.deleted.length > 0 && (
            <button type="button" onClick={() => setShowDeleted(true)} className={`${BTN_SMALL} min-h-[44px]`}>
              Đã xoá ({data.deleted.length}){waiting > 0 ? ` · ${waiting} chưa xoá trên Pancake` : ''}
            </button>
          )}
        </div>
      )}
      {note && (
        <Notice tone={note.tone} role={note.tone === 'danger' ? 'alert' : 'status'}>
          {note.text}
        </Notice>
      )}
      {showDeleted && data && (
        <SideDrawer title="Đã xoá" onClose={() => setShowDeleted(false)}>
          {note && (
            <p role="status" className="mb-2 text-sm text-stone-700">
              {note.text}
            </p>
          )}
          <ul className="divide-y divide-stone-100">
            {data.deleted.map((o) => (
              <li key={o.id} data-deleted-order={o.code} className="space-y-1 py-3 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="min-w-0 break-words font-semibold text-stone-900">{o.code}</span>
                  <span className="shrink-0 text-stone-700">{formatVnd(o.total)}</span>
                </div>
                <p className="text-xs text-stone-500">
                  Xoá {formatDateTime(o.deletedAt)}
                  {o.deletedByName ? ` · ${o.deletedByName}` : ''}
                </p>
                {PANCAKE_WAITING.has(o.pancakeDeleteStatus ?? '') && (
                  <p className="break-words text-xs text-danger-fg">
                    Chưa xoá trên Pancake{o.pancakeDeleteError ? `: ${o.pancakeDeleteError}` : ''}
                  </p>
                )}
                {o.pancakeDeleteStatus === 'DELETED' && <p className="text-xs text-stone-500">Đã xoá trên Pancake</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => void restore(o)} className={`${BTN_SMALL} min-h-[44px]`}>
                    Khôi phục
                  </button>
                  {PANCAKE_WAITING.has(o.pancakeDeleteStatus ?? '') && (
                    <button type="button" disabled={busy} onClick={() => void retry(o)} className={`${BTN_SMALL} min-h-[44px]`}>
                      Thử lại
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </SideDrawer>
      )}
      {dialog}
    </>
  );

  return { view, ask, busy, enabled: data !== null };
}
