'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { REPLY_COLLAPSED_LINES, helpfulCountLabel, helpfulErrorKey, helpfulProbeIds, helpfulState, toggledHelpful, type HelpfulState, type ShopReplyDto } from '@tubutree/app-core/review-feedback';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { useAuthPhase } from '@/lib/auth-phase';
import { loginHref } from '@/lib/return-to';
import { ApiError } from '@/lib/client-api';
import { fetchHelpfulMine, setReviewHelpful, type PublicReview } from '@/lib/reviews-client';
import { formatDate } from '@/lib/format-date';

/**
 * Nút "Hữu ích" của cả trang đánh giá (W208): MỘT lần hỏi "tôi đã bấm" cho cả trang (không gọi mạng từng dòng), thay đổi lạc quan có hoàn lại khi lỗi.
 * Khách chưa đăng nhập bấm thì sang đăng nhập rồi quay lại đúng trang. `enabled` = máy chủ đang bật cờ (có `helpfulEnabled`).
 */
export function useReviewHelpful(slug: string, items: readonly PublicReview[], own: ReadonlySet<string>, enabled: boolean) {
  const phase = useAuthPhase();
  const ids = useMemo(() => helpfulProbeIds(items, own), [items, own]);
  const mineQ = useQuery({
    queryKey: ['review-helpful-mine', slug, ids.join(',')],
    queryFn: () => fetchHelpfulMine(slug, ids),
    enabled: enabled && phase === 'authenticated' && ids.length > 0,
    staleTime: 60_000,
    retry: false,
  });
  const mine = useMemo(() => new Set(mineQ.data?.ids ?? []), [mineQ.data]);
  const [local, setLocal] = useState<Record<string, HelpfulState>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // Chỉ đổi sản phẩm mới bỏ thay đổi cục bộ: tải thêm trang không được làm nút vừa bấm quay về số cũ.
  useEffect(() => setLocal({}), [slug]);

  const stateOf = (r: PublicReview): HelpfulState => helpfulState(r, mine, local);
  const toggle = async (r: PublicReview) => {
    // Khách chưa đăng nhập: sang trang đăng nhập rồi quay lại đúng trang (điều hướng thường, hook này không cần bộ định tuyến).
    if (phase === 'guest') return window.location.assign(loginHref(`${window.location.pathname}${window.location.search}`));
    if (phase !== 'authenticated' || busy.has(r.id)) return;
    const before = stateOf(r);
    const next = toggledHelpful(before);
    setError(null);
    setLocal((l) => ({ ...l, [r.id]: next }));
    setBusy((b) => new Set(b).add(r.id));
    try {
      const res = await setReviewHelpful(r.id, next.on);
      setLocal((l) => ({ ...l, [r.id]: { on: res.helpful, count: res.count } }));
    } catch (err) {
      setLocal((l) => ({ ...l, [r.id]: before }));
      const key = helpfulErrorKey(err instanceof ApiError ? err.status : undefined);
      setError(fillCopy(key === 'review.helpfulRate' ? 'review.helpfulRate' : 'review.helpfulError'));
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(r.id);
        return n;
      });
    }
  };
  return { stateOf, toggle, busy, error };
}

/**
 * Một dòng riêng dưới nội dung đánh giá: nút chữ "Hữu ích · N" (cao 44px, không viền); đánh giá của chính khách chỉ có chữ "N người thấy hữu ích".
 * Không hiện gì khi cờ tắt (`helpfulCount` không có) hoặc khi đánh giá của mình chưa có ai bấm.
 */
export function HelpfulRow({ review, own, state, busy, onToggle }: { review: PublicReview; own: boolean; state: HelpfulState; busy: boolean; onToggle: () => void }) {
  if (review.helpfulCount === undefined) return null;
  if (own) {
    return state.count > 0 ? <p className="mt-2 text-xs text-[var(--color-text-secondary)]">{fillCopy('review.helpfulOthers', { n: state.count })}</p> : null;
  }
  const n = helpfulCountLabel(state.count);
  return (
    <button
      type="button"
      data-testid="review-helpful"
      aria-pressed={state.on}
      aria-disabled={busy || undefined}
      onClick={onToggle}
      className={`mt-1 inline-flex min-h-11 items-center text-sm transition active:scale-[0.97] motion-reduce:active:scale-100 ${state.on ? 'font-semibold text-[var(--color-text-brand)]' : 'text-[var(--color-text-secondary)]'}`}
    >
      <span className="tabular-nums">{n ? `${fillCopy('review.helpful')} · ${n}` : fillCopy('review.helpful')}</span>
    </button>
  );
}

/** Khối "Phản hồi từ <tên>" của shop: chữ thuần (React tự thoát ký tự), gập sau 5 dòng với "Xem thêm" ngay trong khối. */
export function ShopReplyBlock({ reply }: { reply: ShopReplyDto }) {
  const [open, setOpen] = useState(false);
  const long = reply.text.split('\n').length > REPLY_COLLAPSED_LINES || reply.text.length > REPLY_COLLAPSED_LINES * 60;
  return (
    <div data-testid="review-shop-reply" className="mt-2 ml-3 rounded-control border-l-2 border-[var(--color-text-brand)] bg-[var(--color-bg-subtle)] px-3 py-2">
      <p className="text-xs font-semibold text-[var(--color-text-primary)]">{fillCopy('review.replyTitle', { author: reply.author })}</p>
      <p className={`mt-1 whitespace-pre-line break-words text-sm text-[var(--color-text-secondary)] ${long && !open ? 'line-clamp-5' : ''}`}>{reply.text}</p>
      {long && !open && (
        <button type="button" onClick={() => setOpen(true)} className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-[var(--color-text-brand)]">
          {fillCopy('review.replyMore')}
        </button>
      )}
      <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{formatDate(reply.at)}</p>
    </div>
  );
}
