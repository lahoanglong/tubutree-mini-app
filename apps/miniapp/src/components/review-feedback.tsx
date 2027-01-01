import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSnackbar } from 'zmp-ui';
import { REPLY_COLLAPSED_LINES, helpfulCountLabel, helpfulErrorKey, helpfulProbeIds, helpfulState, toggledHelpful, type HelpfulState } from '@tubutree/app-core/review-feedback';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { useAuthStore } from '../store/auth';
import { useLoginWithNotice } from '../hooks/use-login-notice';
import { fetchHelpfulMine, setReviewHelpful, type ReviewItem } from '../services/shop-api';
import { formatDate } from '../utils/format';
import { haptic } from '../utils/haptic';
import { Text } from './ui/text';

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } } | null)?.response?.status;

/**
 * Nút "Hữu ích" của cả trang đánh giá (W208), cùng luật với web: MỘT lần hỏi "tôi đã bấm" cho cả trang, đổi lạc quan có hoàn lại khi lỗi (báo bằng thanh thông báo),
 * khách chưa đăng nhập bấm thì mở đăng nhập rồi làm đúng việc đã bấm. `enabled` = máy chủ báo cờ bật (`helpfulEnabled`).
 */
export function useReviewHelpful(slug: string, items: readonly ReviewItem[], own: ReadonlySet<string>, enabled: boolean) {
  const status = useAuthStore((s) => s.status);
  const login = useLoginWithNotice();
  const { openSnackbar } = useSnackbar();
  const ids = useMemo(() => helpfulProbeIds(items, own), [items, own]);
  const mineQ = useQuery({
    queryKey: ['review-helpful-mine', slug, ids.join(',')],
    queryFn: () => fetchHelpfulMine(slug, ids),
    enabled: enabled && status === 'authenticated' && ids.length > 0,
    staleTime: 60_000,
    retry: false,
  });
  const mine = useMemo(() => new Set(mineQ.data?.ids ?? []), [mineQ.data]);
  const [local, setLocal] = useState<Record<string, HelpfulState>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  // Chỉ đổi sản phẩm mới bỏ thay đổi cục bộ: tải thêm trang không được làm nút vừa bấm quay về số cũ.
  useEffect(() => setLocal({}), [slug]);

  const stateOf = (r: ReviewItem): HelpfulState => helpfulState(r, mine, local);
  const send = async (r: ReviewItem) => {
    if (busy.has(r.id)) return;
    const before = stateOf(r);
    const next = toggledHelpful(before);
    setLocal((l) => ({ ...l, [r.id]: next }));
    setBusy((b) => new Set(b).add(r.id));
    try {
      const res = await setReviewHelpful(r.id, next.on);
      setLocal((l) => ({ ...l, [r.id]: { on: res.helpful, count: res.count } }));
    } catch (err) {
      setLocal((l) => ({ ...l, [r.id]: before }));
      openSnackbar({ text: fillCopy(helpfulErrorKey(statusOf(err))), type: 'error' });
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(r.id);
        return n;
      });
    }
  };
  const toggle = async (r: ReviewItem) => {
    haptic('light');
    if (status === 'authenticated') return send(r);
    // Khách bấm lúc chưa đăng nhập: đăng nhập xong thì gửi đúng lượt vừa bấm (không bắt bấm lại).
    await login().catch(() => undefined);
    if (useAuthStore.getState().status === 'authenticated') await send(r);
  };
  return { stateOf, toggle, busy };
}

/** Một dòng riêng dưới nội dung: nút chữ "Hữu ích · N" (vùng chạm tối thiểu 44, không viền, kiểu ở review-gallery.css); đánh giá của chính khách chỉ có chữ "N người thấy hữu ích" khi có người bấm. */
export function HelpfulRow({ review, own, state, busy, onToggle }: { review: ReviewItem; own: boolean; state: HelpfulState; busy: boolean; onToggle: () => void }) {
  if (review.helpfulCount === undefined) return null;
  if (own) {
    return state.count > 0 ? (
      <Text variant="caption" tone="tertiary" as="p" style={{ marginTop: 'var(--space-inline-sm)' }}>
        {fillCopy('review.helpfulOthers', { n: state.count })}
      </Text>
    ) : null;
  }
  const n = helpfulCountLabel(state.count);
  return (
    <button type="button" data-testid="review-helpful" className="tubu-press tubu-review-helpful" aria-pressed={state.on} aria-disabled={busy || undefined} onClick={onToggle}>
      <span className="tubu-review-helpful-n">{n ? `${fillCopy('review.helpful')} · ${n}` : fillCopy('review.helpful')}</span>
    </button>
  );
}

/** Khối "Phản hồi từ <tên>" của shop: chữ thuần, gập sau 5 dòng với "Xem thêm" ngay trong khối. */
export function ShopReplyBlock({ reply }: { reply: NonNullable<ReviewItem['shopReply']> }) {
  const [open, setOpen] = useState(false);
  const long = reply.text.split('\n').length > REPLY_COLLAPSED_LINES || reply.text.length > REPLY_COLLAPSED_LINES * 60;
  return (
    <div data-testid="review-shop-reply" className="tubu-review-reply">
      <Text variant="caption" as="p" style={{ fontWeight: 700 }}>
        {fillCopy('review.replyTitle', { author: reply.author })}
      </Text>
      <Text variant="body-sm" tone="secondary" as="p" className="tubu-review-reply-text" data-clamped={long && !open ? 'true' : undefined}>
        {reply.text}
      </Text>
      {long && !open && (
        <button type="button" className="tubu-review-reply-more" onClick={() => setOpen(true)}>
          {fillCopy('review.replyMore')}
        </button>
      )}
      <Text variant="caption" tone="tertiary" as="p">
        {formatDate(reply.at)}
      </Text>
    </div>
  );
}
