'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/client-api';
import { deleteShopReply, putShopReply, type AdminReview } from '@/lib/admin-client';
import { SHOP_REPLY_MAX } from '@tubutree/app-core/review-feedback';
import { useConfirm } from './confirm-dialog';
import { BTN_PRIMARY, BTN_SECONDARY, Notice } from './ui';
import { formatDateTime } from '@/lib/format-date';
import { actionErrorText } from '@/lib/admin-error-text';

const OFF_TEXT = 'Trả lời đánh giá đang tắt. Bật ở Cấu hình > Cờ tính năng ("Trả lời của shop dưới đánh giá").';

/**
 * Trả lời của shop dưới một đánh giá (W208, tab Đánh giá của quản trị). Chỉ đánh giá trong app đang hiện; đánh giá sàn không có nút, đánh giá ẩn thì nút vô hiệu kèm lý do.
 * Câu trả lời hiện công khai dưới tên "Tubu Tree"; khách nhận MỘT tin trong app ở lần trả lời đầu (sửa/xoá không báo thêm).
 */
export function ReviewReplyBox({ review: r, onNotice }: { review: AdminReview; onNotice: (text: string | null) => void }) {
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
  // Đánh giá sàn không trả lời được: không vẽ gì (đặt SAU các hook để thứ tự hook không đổi theo dữ liệu).
  if (r.source && r.source !== 'APP') return null;
  const askRemove = async () => {
    const ok = await confirm({ title: 'Gỡ trả lời', message: 'Gỡ câu trả lời của shop dưới đánh giá này? Khách không nhận thông báo gỡ.', confirmLabel: 'Gỡ trả lời', cancelLabel: 'Giữ lại', tone: 'danger' });
    if (ok && !busy) remove.mutate();
  };

  return (
    <div data-testid="review-reply" className="mt-3">
      {has && !open && (
        <div className="rounded-control border-l-2 border-forest-700 bg-stone-50 px-3 py-2">
          <p className="text-xs font-semibold text-stone-800">Phản hồi từ Tubu Tree{r.shopReplyAt ? ` · ${formatDateTime(r.shopReplyAt)}` : ''}</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-stone-700">{r.shopReplyText}</p>
        </div>
      )}
      {!open && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!r.isVisible}
            onClick={() => {
              setText(r.shopReplyText ?? '');
              setError(null);
              setOpen(true);
            }}
            className={BTN_SECONDARY}
          >
            {has ? 'Sửa trả lời' : 'Trả lời'}
          </button>
          {has && (
            <button type="button" disabled={busy} onClick={() => void askRemove()} className={BTN_SECONDARY}>
              Gỡ trả lời
            </button>
          )}
          {!r.isVisible && <span className="text-xs text-stone-600">Hiện lại đánh giá trước khi trả lời.</span>}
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
            maxLength={SHOP_REPLY_MAX}
            rows={4}
            onChange={(e) => setText(e.target.value)}
            className="w-full rounded-control border border-stone-450 bg-stone-0 p-2 text-sm text-stone-900 focus:border-forest-600"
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
          <p className="text-xs text-stone-600">Khách sẽ nhận một thông báo trong app (chỉ lần đầu). Không dùng đường dẫn.</p>
          {error && <Notice tone="danger" role="alert">{error}</Notice>}
        </div>
      )}
      {error && !open && <Notice tone="danger" role="alert">{error}</Notice>}
      {dialog}
    </div>
  );
}
