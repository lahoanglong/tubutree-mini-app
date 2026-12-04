'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/client-api';
import { bulkShopReply, type AdminReview, type BulkShopReplyResult } from '@/lib/admin-client';
import { actionErrorText } from '@/lib/admin-error-text';
import { useConfirm } from './confirm-dialog';
import { BTN_PRIMARY, BTN_SECONDARY, Notice } from './ui';

/** Trần một lượt, bằng `SHOP_REPLY_BULK_MAX` của API (review-feedback.ts): "Chọn cả trang" không bao giờ vượt, dù trang có nhiều dòng hơn. */
const BULK_MAX = 20;
const OFF_TEXT = 'Trả lời hàng loạt đang tắt. Bật ở Cấu hình > Cờ tính năng ("Trả lời đánh giá hàng loạt").';

/** Câu báo sau một lượt: số đã trả lời, rồi từng nhóm bị bỏ qua (chỉ nêu nhóm có). */
export function bulkReplyResultText(r: BulkShopReplyResult): string {
  const count = (reason: BulkShopReplyResult['skipped'][number]['reason']) => r.skipped.filter((x) => x.reason === reason).length;
  const parts = [
    [count('already'), 'đã có câu trả lời'],
    [count('unavailable'), 'không còn trả lời được (đã ẩn hoặc không còn)'],
    [count('error'), 'lỗi, bấm trả lời lại sau'],
  ] as const;
  const skipped = parts.filter(([n]) => n > 0).map(([n, why]) => `${n} ${why}`);
  const head = r.replied.length > 0 ? `Đã trả lời ${r.replied.length} đánh giá. Khách có tài khoản nhận thông báo trong app (mỗi đánh giá một tin, đánh giá từng được báo thì không báo lại).` : 'Chưa trả lời đánh giá nào.';
  return skipped.length > 0 ? `${head} Bỏ qua: ${skipped.join('; ')}.` : head;
}

/**
 * Thanh trả lời hàng loạt (W225) trên danh sách "Chưa trả lời" khi cờ hàng loạt bật: chọn tối đa một trang (20 dòng), viết MỘT câu, hỏi lại trước khi đăng
 * (khách nhận thông báo trong app). Chỉ điền chỗ trống, không ghi đè câu đã có. Một nút hành động duy nhất; ô chọn nằm ở từng dòng.
 */
export function ReviewBulkReplyBar({
  rows,
  selected,
  onSelect,
  onNotice,
}: {
  rows: readonly AdminReview[];
  selected: ReadonlySet<string>;
  onSelect: (ids: string[]) => void;
  onNotice: (text: string | null) => void;
}) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ids = rows.filter((r) => selected.has(r.id)).map((r) => r.id);
  const pickable = rows.slice(0, BULK_MAX);
  const allOn = pickable.length > 0 && pickable.every((r) => selected.has(r.id));
  const send = useMutation({
    mutationFn: () => bulkShopReply(ids, text),
    onMutate: () => setError(null),
    onSuccess: (res) => {
      setOpen(false);
      setText('');
      onSelect([]);
      onNotice(bulkReplyResultText(res));
      return qc.invalidateQueries({ queryKey: ['admin-reviews'] });
    },
    onError: (err) => setError(err instanceof ApiError && err.status === 404 ? OFF_TEXT : actionErrorText(err)),
  });
  const submit = async () => {
    if (send.isPending || ids.length === 0 || text.trim() === '') return;
    const ok = await confirm({
      title: 'Trả lời hàng loạt',
      message: `Đăng cùng một câu trả lời cho ${ids.length} đánh giá?\n\nCâu trả lời hiện công khai dưới từng đánh giá, và khách có tài khoản nhận thông báo trong app (mỗi đánh giá một tin). Đánh giá nào đã có câu trả lời sẽ được bỏ qua.`,
      confirmLabel: `Đăng cho ${ids.length} đánh giá`,
      cancelLabel: 'Xem lại',
    });
    if (ok && !send.isPending) send.mutate();
  };

  return (
    <div data-testid="review-bulk-reply" className="rounded-card border border-stone-200 bg-stone-0 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex min-h-[44px] items-center gap-2 text-stone-800 sm:min-h-[32px]">
          <input
            type="checkbox"
            checked={allOn}
            disabled={pickable.length === 0 || send.isPending}
            onChange={(e) => onSelect(e.target.checked ? pickable.map((r) => r.id) : [])}
          />
          Chọn cả trang ({pickable.length})
        </label>
        <span aria-live="polite" className="tabular-nums text-stone-600">
          Đã chọn {ids.length}
        </span>
        {!open && (
          <button type="button" disabled={ids.length === 0} onClick={() => setOpen(true)} className={BTN_PRIMARY}>
            Trả lời đã chọn
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3 space-y-2">
          <label className="block font-medium text-stone-800" htmlFor="bulk-reply-text">
            Câu trả lời chung cho {ids.length} đánh giá
          </label>
          <textarea
            id="bulk-reply-text"
            value={text}
            maxLength={1000}
            rows={4}
            onChange={(e) => setText(e.target.value)}
            className="w-full rounded-control border border-stone-450 bg-stone-0 p-2 text-sm text-stone-900 focus:border-forest-600"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs tabular-nums text-stone-600">
              {text.length} / 1.000
            </span>
            <div className="flex gap-2">
              <button type="button" disabled={send.isPending} onClick={() => setOpen(false)} className={BTN_SECONDARY}>
                Huỷ
              </button>
              <button type="button" disabled={send.isPending || ids.length === 0 || text.trim() === ''} onClick={() => void submit()} className={BTN_PRIMARY}>
                {send.isPending ? 'Đang đăng…' : 'Đăng'}
              </button>
            </div>
          </div>
          <p className="text-xs text-stone-600">Không dùng đường dẫn. Chỉ điền đánh giá chưa có câu trả lời; không ghi đè.</p>
          {error && (
            <Notice tone="danger" role="alert">
              {error}
            </Notice>
          )}
        </div>
      )}
      {dialog}
    </div>
  );
}
