'use client';

import { useState, type ReactNode } from 'react';
import type { RowMenuItem } from '@/app/merchant/row-menu';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/client-api';
import { deleteShopReply, putShopReply, type AdminReview } from '@/lib/admin-client';
import { useConfirm } from './confirm-dialog';
import { BTN_PRIMARY, BTN_SECONDARY, Notice } from './ui';
import { formatDateTime } from '@/lib/format-date';
import { actionErrorText } from '@/lib/admin-error-text';

const OFF_TEXT = 'Trả lời đánh giá đang tắt. Bật ở Cấu hình > Cờ tính năng ("Trả lời của shop dưới đánh giá").';

/**
 * Trả lời của shop dưới một đánh giá (W208, tab Đánh giá của quản trị). Chỉ đánh giá trong app đang hiện; đánh giá sàn và đánh giá đang ẩn không có nút Trả lời.
 * Câu trả lời hiện công khai dưới tên "Tubu Tree"; khách nhận MỘT tin trong app ở lần trả lời đầu (sửa/xoá không báo thêm).
 * `actions` vẽ các nút khác của dòng cùng hàng với nút Trả lời, nhận "Gỡ trả lời" để đặt vào menu "⋯".
 */
export function ReviewReplyBox({ review: r, onNotice, actions }: { review: AdminReview; onNotice: (text: string | null) => void; actions?: (menuItems: RowMenuItem[]) => ReactNode }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(r.shopReplyText ?? '');
  const [error, setError] = useState<string | null>(null);
  const has = Boolean(r.shopReplyText);
  const done = () => qc.invalidateQueries({ queryKey: ['admin-reviews'] });
  const failed = (err: unknown) => setError(err instanceof ApiError && err.status === 404 && r.isVisible ? OFF_TEXT : actionErrorText(err));
  const save = useMutation({
    mutationFn: () => putShopReply(r.id, text),
    onMutate: () => setError(null),
    onSuccess: () => {
      setOpen(false);
      onNotice(has ? 'Đã sửa câu trả lời.' : 'Đã đăng câu trả lời. Khách nhận một thông báo trong app.');
      return done();
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: () => deleteShopReply(r.id),
    onMutate: () => setError(null),
    onSuccess: () => {
      setOpen(false);
      setText('');
      onNotice('Đã gỡ câu trả lời.');
      return done();
    },
    onError: failed,
  });
  const busy = save.isPending || remove.isPending;
  // Đánh giá sàn không trả lời được: chỉ còn các nút khác của dòng (đặt SAU các hook để thứ tự hook không đổi theo dữ liệu).
  if (r.source && r.source !== 'APP') return actions ? <div className="mt-2 flex flex-wrap items-center gap-2">{actions([])}</div> : null;
  const askRemove = async () => {
    const ok = await confirm({ title: 'Gỡ trả lời', message: 'Gỡ câu trả lời của shop dưới đánh giá này? Khách không nhận thông báo gỡ.', confirmLabel: 'Gỡ trả lời', cancelLabel: 'Giữ lại', tone: 'danger' });
    if (ok && !busy) remove.mutate();
  };

  return (
    <div data-testid="review-reply" className="mt-2">
      {has && !open && (
        <p className="mb-2 whitespace-pre-wrap break-words border-l-2 border-forest-700 pl-2 text-sm text-stone-700">
          <span className="text-xs font-semibold text-stone-800">Tubu Tree{r.shopReplyAt ? ` · ${formatDateTime(r.shopReplyAt)}` : ''}: </span>
          {r.shopReplyText}
        </p>
      )}
      {(!open || actions) && (
        <div className="flex flex-wrap items-center gap-2">
          {!open && r.isVisible && !r.awaitingApproval && (
            <button
              type="button"
              onClick={() => {
                setText(r.shopReplyText ?? '');
                setError(null);
                setOpen(true);
              }}
              className={BTN_SECONDARY}
            >
              {has ? 'Sửa trả lời' : 'Trả lời'}
            </button>
          )}
          {actions?.(has && !open ? [{ label: 'Gỡ trả lời', onSelect: () => void askRemove(), disabled: busy, tone: 'danger' }] : [])}
        </div>
      )}
      {open && (
        <div className="mt-2 space-y-2 rounded-control border border-stone-200 bg-stone-0 p-3">
          <label className="block text-sm font-medium text-stone-800" htmlFor={`reply-${r.id}`}>
            Trả lời đánh giá
          </label>
          <textarea
            id={`reply-${r.id}`}
            value={text}
            maxLength={1000}
            rows={4}
            onChange={(e) => setText(e.target.value)}
            className="min-h-11 w-full rounded-control border border-stone-450 bg-stone-0 p-2 text-sm text-stone-900 focus:border-forest-600"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs tabular-nums text-stone-600">
              {text.length} / 1.000
            </span>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => setOpen(false)} className={BTN_SECONDARY}>
                Huỷ
              </button>
              <button type="button" disabled={busy || text.trim() === ''} onClick={() => save.mutate()} className={BTN_PRIMARY}>
                {busy ? 'Đang lưu…' : 'Đăng'}
              </button>
            </div>
          </div>
          <p className="text-xs text-stone-600">Lần đầu khách nhận thông báo. Không dán link.</p>
          {error && <Notice tone="danger" role="alert">{error}</Notice>}
        </div>
      )}
      {error && !open && <Notice tone="danger" role="alert">{error}</Notice>}
      {dialog}
    </div>
  );
}
