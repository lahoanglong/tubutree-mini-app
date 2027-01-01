'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Star } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approveReview,
  listAdminReviews,
  removeReviewImage,
  keepReviewImage,
  restoreReviewImage,
  setReviewVisibility,
  type AdminReview,
  type ApproveReviewResult,
  type ReviewListFilters,
  type ReviewMatchLevel,
  type ReviewVisibilityFilter,
} from '@/lib/admin-client';
import { ReviewReplyBox } from './review-reply-box';
import { ReviewBulkReplyBar } from './review-bulk-reply';
import { ecoTagLine } from '@tubutree/app-core/commerce/green-corner';
import { reviewStarCount, safeHttpsLink } from '@/lib/admin-pickers';
import { useConfirm } from './confirm-dialog';
import { AdminImage, isAdminImageRef } from './admin-image';
import { safeEvidenceImage } from './evidence-images';
import { PageNav } from './page-nav';
import { ExternalReviewImport } from './external-review-import';
import { ReviewFunnelCard } from './review-funnel-card';
import { usePhoneFilters } from './phone-filters';
import { SideDrawer } from './side-drawer';
import { RowMenu, type RowMenuItem } from '@/app/merchant/row-menu';
import { BTN_LINK, BTN_PRIMARY, BTN_SECONDARY, FIELD_CLASS, ListSkeleton, LoadError, Notice, TOUCH_H, ToneBadge, chipClass } from './ui';
import { formatDateTime } from '@/lib/format-date';
import { ReviewSourceTag } from '@/components/review-head';
import { reviewSourceBadge } from '@tubutree/app-core/commerce/review-filter';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';

const PAGE_SIZE = 20;
const VISIBILITY_CHIPS: { k: ReviewVisibilityFilter | ''; label: string }[] = [
  { k: '', label: 'Tất cả' },
  { k: 'pending', label: 'Chờ duyệt' },
  { k: 'visible', label: 'Đang hiện' },
  { k: 'hidden', label: 'Đã ẩn' },
];

/** Lọc theo ảnh: nghi gắn sai sản phẩm (phân loại bằng chữ, không nhìn ảnh) và còn ảnh đã gỡ chưa khôi phục. */
const PHOTO_FILTERS: { k: string; label: string; filter: Pick<ReviewListFilters, 'match' | 'removed' | 'ai'> }[] = [
  { k: '', label: 'Mọi ảnh', filter: {} },
  { k: 'suspect', label: 'Ảnh nghi sai', filter: { match: 'suspect' } },
  { k: 'multi', label: 'Tin gộp nhiều loại', filter: { match: 'multi' } },
  { k: 'removed', label: 'Có ảnh đã gỡ', filter: { removed: true } },
];
/** Chỉ hiện khi máy chủ trả nhãn AI (cờ bật): một hàng chờ gộp nghi ngờ bằng chữ và nhãn AI. */
const AI_FILTERS: { k: string; label: string; filter: Pick<ReviewListFilters, 'match' | 'ai'> }[] = [
  { k: 'ai_any', label: 'Nghi sai (chữ + AI)', filter: { match: 'suspect', ai: 'any' } },
  { k: 'ai_bad', label: 'AI: không phù hợp', filter: { ai: 'unsuitable' } },
];
const AI_VERDICT_TEXT = { SUITABLE: 'AI thấy phù hợp', NEEDS_REVIEW: 'AI nghi ngờ', UNSUITABLE: 'AI thấy không phù hợp' } as const;

const MATCH_TEXT: Record<Exclude<ReviewMatchLevel, 'ok'>, string> = {
  multi: 'Ảnh nghi sai: tin gộp nhiều loại hàng',
  sibling: 'Ảnh có thể của sản phẩm cùng dòng (khác hương/loại)',
};

const SKIP_TEXT: Record<NonNullable<ApproveReviewResult['rewardSkipped']>, string> = {
  GUEST: 'khách chưa đăng nhập nên không cộng điểm',
  NOT_ENROLLED: 'đánh giá này không đi qua hàng chờ nên không cộng điểm (chỉ được đưa lên dải Trang chủ)',
  NO_MEDIA: 'đánh giá không còn ảnh hay video nên không cộng điểm',
  ALREADY_REWARDED: 'lần mua này đã được cộng điểm đánh giá trước đó',
  RETURNED: 'sản phẩm của lần mua này đã trả hàng nên không cộng điểm',
  DAILY_CAP: 'khách đã đủ số đánh giá được cộng điểm trong ngày viết',
  ZERO: 'cấu hình thưởng đang là 0 điểm',
};

/** Hiện lại một đánh giá chờ duyệt hay chưa duyệt là duyệt nó (đi qua approve ở máy chủ), nên hộp Ẩn và hộp Hiện lại nói cùng một câu. Chỉ ảnh mới lên dải Trang chủ; đánh giá chỉ có video thì hiện công khai. */
const REAPPROVE_NOTE_IMAGE = 'Hiện lại = Duyệt: lên Trang chủ, cộng Điểm Xanh nếu đủ điều kiện.';
const REAPPROVE_NOTE_VIDEO = 'Hiện lại = Duyệt: hiện công khai, cộng Điểm Xanh nếu đủ điều kiện.';

/** Câu báo sau khi duyệt: admin trả lời khách được vì sao có hay không có điểm. */
export function approveResultText(who: string, res: ApproveReviewResult): string {
  if (res.alreadyApproved) return `Đánh giá của ${who} đã được duyệt trước đó, không đổi gì.`;
  if (res.rewardPoints > 0) return `Đã duyệt đánh giá của ${who}, cộng +${res.rewardPoints.toLocaleString('vi-VN')} Điểm Xanh.`;
  return `Đã duyệt đánh giá của ${who}: ${res.rewardSkipped ? SKIP_TEXT[res.rewardSkipped] : 'không cộng điểm'}.`;
}

/**
 * Duyệt đánh giá của khách: duyệt đánh giá ảnh đang chờ (Góc Sống Xanh), ẩn đánh giá vi phạm / hiện lại. BE tính lại điểm sao của sản phẩm sau mỗi lần đổi.
 * Câu báo kết quả duyệt nằm ở đầu tab: lọc "Chờ duyệt" thì dòng vừa duyệt rời danh sách ngay.
 */
export function ReviewsTab() {
  const [page, setPage] = useState(1);
  const [visibility, setVisibility] = useState<ReviewVisibilityFilter | ''>('');
  const [rating, setRating] = useState(0);
  const [photo, setPhoto] = useState('');
  // Hàng chờ trả lời (W208): chỉ đánh giá trong app đang hiện mà shop chưa trả lời.
  const [unanswered, setUnanswered] = useState(false);
  const phoneFilters = usePhoneFilters((unanswered ? 1 : 0) + (rating ? 1 : 0) + (photo ? 1 : 0));
  const [importing, setImporting] = useState(false);
  const [importDirty, setImportDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Trả lời hàng loạt (W225): các dòng đã chọn của trang đang xem; đổi bộ lọc hay trang thì bỏ chọn (không giữ lựa chọn của danh sách đã khác).
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setSelected(new Set()), [page, visibility, rating, photo, unanswered]);
  const photoFilter = [...PHOTO_FILTERS, ...AI_FILTERS].find((c) => c.k === photo)?.filter ?? {};
  const q = useQuery({
    queryKey: ['admin-reviews', page, visibility, rating, photo, unanswered],
    queryFn: () => listAdminReviews(page, visibility || undefined, rating || undefined, PAGE_SIZE, { ...photoFilter, ...(unanswered ? { unanswered: true } : {}) }),
  });
  // Ẩn/hiện đánh giá cuối của một trang làm danh sách co lại (lọc "Đang hiện"/"Đã ẩn" thì dòng rời khỏi danh sách): trang đang xem rỗng mà các trang trước còn đánh giá.
  // Về trang cuối còn dữ liệu thay vì báo "không có đánh giá nào" trong khi bộ đếm ghi còn đánh giá.
  // Cờ gợi ý ảnh bằng AI bật khi máy chủ trả khoá `aiImages`; đang chọn mục AI thì giữ mục dù trang rỗng.
  const aiOn = AI_FILTERS.some((c) => c.k === photo) || !!q.data?.data.some((r) => r.aiImages !== undefined);
  const lastPage = q.data ? Math.max(1, Math.ceil(q.data.meta.total / q.data.meta.limit)) : 1;
  // Ô chọn và thanh trả lời hàng loạt chỉ khi đang lọc "Chưa trả lời" và máy chủ báo cờ hàng loạt bật.
  const bulk = unanswered && q.data?.bulkReplyEnabled === true;
  const pastEnd = !!q.data && q.data.data.length === 0 && q.data.meta.total > 0 && page > lastPage;
  useEffect(() => {
    if (pastEnd) setPage(lastPage);
  }, [pastEnd, lastPage]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 font-display text-lg font-semibold text-stone-900">Đánh giá</h2>
        {phoneFilters.button}
        <button type="button" aria-haspopup="dialog" onClick={() => setImporting(true)} className={BTN_PRIMARY}>
          Thêm
        </button>
        <div className="w-full" />
        <div role="tablist" aria-label="Lọc đánh giá theo trạng thái" className="flex flex-wrap gap-2 max-sm:gap-1.5">
          {VISIBILITY_CHIPS.map((c) => (
            <button
              key={c.k || 'all'}
              type="button"
              role="tab"
              aria-selected={visibility === c.k}
              onClick={() => {
                setPage(1);
                setVisibility(c.k);
              }}
              className={chipClass(visibility === c.k)}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className={phoneFilters.panelClass}>
          <button
            type="button"
            aria-pressed={unanswered}
            onClick={() => {
              setPage(1);
              setUnanswered((v) => !v);
            }}
            className={chipClass(unanswered)}
          >
            Chưa trả lời
          </button>
          <select
            aria-label="Lọc theo số sao"
            value={rating}
            onChange={(e) => {
              setPage(1);
              setRating(Number(e.target.value));
            }}
            className={`${FIELD_CLASS} ${TOUCH_H}`}
          >
            <option value={0}>Mọi số sao</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} sao
              </option>
            ))}
          </select>
          <select
            aria-label="Lọc đánh giá theo ảnh"
            value={photo}
            onChange={(e) => {
              setPage(1);
              setPhoto(e.target.value);
            }}
            className={`${FIELD_CLASS} ${TOUCH_H}`}
          >
            {[...PHOTO_FILTERS, ...(aiOn ? AI_FILTERS : [])].map((c) => (
              <option key={c.k || 'all'} value={c.k}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {notice && (
        <Notice tone="success" role="status">
          {notice}
        </Notice>
      )}
      <ReviewFunnelCard />
      {importing && (
        <SideDrawer title="Nhập đánh giá từ sàn" onClose={() => setImporting(false)} dirty={importDirty}>
          <ExternalReviewImport onDirty={setImportDirty} />
        </SideDrawer>
      )}

      {q.isError && (
        <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
          {loadErrorText(q.error) || 'Không tải được danh sách đánh giá.'}
        </LoadError>
      )}
      {(q.isLoading || pastEnd) && <ListSkeleton label="Đang tải đánh giá" rows={3} className="h-24" />}
      {q.data && q.data.data.length === 0 && !pastEnd && <p className="rounded-card border border-stone-200 bg-stone-0 p-4 text-sm text-stone-500">Không có đánh giá nào khớp bộ lọc.</p>}
      {bulk && q.data && q.data.data.length > 0 && (
        <ReviewBulkReplyBar rows={q.data.data} selected={selected} onSelect={(ids) => setSelected(new Set(ids))} onNotice={setNotice} />
      )}
      <div className="space-y-2">
        {q.data?.data.map((r) => (
          <ReviewRow
            key={r.id}
            review={r}
            onNotice={setNotice}
            selection={bulk ? { checked: selected.has(r.id), onChange: (on) => setSelected((prev) => { const next = new Set(prev); if (on) next.add(r.id); else next.delete(r.id); return next; }) } : undefined}
          />
        ))}
      </div>
      {q.data && !pastEnd && <PageNav page={q.data.meta.page} limit={q.data.meta.limit} total={q.data.meta.total} onPage={setPage} noun="đánh giá" />}
    </div>
  );
}

/** Điểm sao bằng icon lucide: sao đầy theo `reviewStarCount`, phần còn lại viền. */
export function ReviewStars({ rating }: { rating: number }) {
  const filled = reviewStarCount(rating);
  return (
    <span role="img" aria-label={`${rating} sao`} className="inline-flex gap-0.5">
      {[0, 1, 2, 3, 4].map((i) => (
        <Star key={i} aria-hidden className={`h-4 w-4 ${i < filled ? 'fill-current text-honey-500' : 'text-stone-450'}`} />
      ))}
    </span>
  );
}

function ReviewRow({ review: r, onNotice, selection }: { review: AdminReview; onNotice: (text: string | null) => void; selection?: { checked: boolean; onChange: (on: boolean) => void } }) {
  const qc = useQueryClient();
  const { confirm, ask, dialog } = useConfirm();
  const inFlight = useRef(false);
  const who = r.user.fullName?.trim() || r.user.phone || 'Khách';
  const source = reviewSourceBadge(r);
  const [sourceOpen, setSourceOpen] = useState(false);
  const mut = useMutation({
    mutationFn: (isVisible: boolean) => setReviewVisibility(r.id, isVisible, r.mediaKey),
    onMutate: () => onNotice(null),
    onSuccess: (res) => {
      if ('rewardPoints' in res) onNotice(approveResultText(who, res));
      return qc.invalidateQueries({ queryKey: ['admin-reviews'] });
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const approve = useMutation({
    mutationFn: () => approveReview(r.id, r.mediaKey ?? ''),
    onMutate: () => onNotice(null),
    onSuccess: (res) => {
      onNotice(approveResultText(who, res));
      return qc.invalidateQueries({ queryKey: ['admin-reviews'] });
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const removeImg = useMutation({
    mutationFn: ({ index, key, reason }: { index: number; key: string; reason: string }) => removeReviewImage(r.id, index, key, reason),
    onMutate: () => onNotice(null),
    onSuccess: () => {
      onNotice('Đã gỡ ảnh khỏi đánh giá. Cần thì bấm Khôi phục ở mục "Ảnh đã gỡ".');
      return qc.invalidateQueries({ queryKey: ['admin-reviews'] });
    },
    // 409 = ảnh vừa đổi: tải lại ngay để dấu ảnh trên màn hình là dấu mới, không bấm lại mãi cùng một dấu cũ.
    onError: () => void qc.invalidateQueries({ queryKey: ['admin-reviews'] }),
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const keepImg = useMutation({
    mutationFn: ({ index, key }: { index: number; key: string }) => keepReviewImage(r.id, index, key),
    onMutate: () => onNotice(null),
    onSuccess: () => {
      onNotice('Đã giữ ảnh. Ảnh này không còn trong hàng chờ nghi ngờ của AI.');
      return qc.invalidateQueries({ queryKey: ['admin-reviews'] });
    },
    onError: () => void qc.invalidateQueries({ queryKey: ['admin-reviews'] }),
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const restoreImg = useMutation({
    mutationFn: (auditId: string) => restoreReviewImage(r.id, auditId),
    onMutate: () => onNotice(null),
    onSuccess: () => {
      onNotice('Đã khôi phục ảnh.');
      return qc.invalidateQueries({ queryKey: ['admin-reviews'] });
    },
    onError: () => void qc.invalidateQueries({ queryKey: ['admin-reviews'] }),
    onSettled: () => {
      inFlight.current = false;
    },
  });
  const busy = mut.isPending || approve.isPending || removeImg.isPending || restoreImg.isPending || keepImg.isPending;
  const aiLabels = r.aiImages ?? [];
  const aiLabelOf = (i: number) => aiLabels.find((l) => l.index === i);
  const runKeep = (index: number) => {
    if (inFlight.current || busy) return;
    const key = r.imageKeys?.[index];
    if (key === undefined) return;
    inFlight.current = true;
    keepImg.mutate({ index, key });
  };
  const pending = r.awaitingApproval === true;
  const reapproveNote = r.images.length > 0 ? REAPPROVE_NOTE_IMAGE : r.videoUrl != null ? REAPPROVE_NOTE_VIDEO : null;
  const queuedNotApproved = r.photoQueuedAt != null && !r.approvedAt && reapproveNote !== null;
  const removed = r.removedImages ?? [];
  const canRemoveImage = (r.imageKeys?.length ?? 0) === r.images.length;
  const runRemove = async (index: number) => {
    if (inFlight.current || busy) return;
    const key = r.imageKeys?.[index];
    if (key === undefined) return;
    const reason = await ask({
      title: 'Gỡ ảnh khỏi đánh giá',
      message: `Gỡ ảnh ${index + 1} của đánh giá ${r.rating} sao cho “${r.product.name}”?\n\nChữ, số sao và các ảnh khác giữ nguyên. Ảnh được lưu lại, khôi phục được bất cứ lúc nào ở mục "Ảnh đã gỡ".`,
      confirmLabel: 'Gỡ ảnh',
      cancelLabel: 'Giữ ảnh',
      tone: 'danger',
      input: { label: 'Lý do (không bắt buộc)', placeholder: 'Ví dụ: ảnh của sản phẩm khác', maxLength: 200 },
    });
    if (reason === null || inFlight.current || busy) return;
    inFlight.current = true;
    removeImg.mutate({ index, key, reason });
  };
  const runRestore = async (auditId: string) => {
    if (inFlight.current || busy) return;
    inFlight.current = true;
    restoreImg.mutate(auditId);
  };
  // Đánh giá ảnh đang hiện mà chưa có mốc duyệt (viết trước khi có Góc Sống Xanh): admin chọn đưa lên dải Trang chủ, không cộng điểm.
  const canFeature = r.isVisible && !pending && !r.approvedAt && r.images.length > 0;
  const runApprove = async () => {
    if (inFlight.current || busy) return;
    const ok = await confirm(
      pending
        ? {
            title: 'Duyệt đánh giá',
            message: `Duyệt đánh giá ${r.rating} sao của ${who} cho “${r.product.name}”?\n\nĐánh giá và ảnh sẽ hiện công khai, lên dải Trang chủ, và khách được cộng Điểm Xanh nếu đủ điều kiện. Ảnh không phù hợp thì bấm Ẩn đánh giá thay vì duyệt.`,
            confirmLabel: 'Duyệt',
          }
        : {
            title: 'Đưa lên Trang chủ',
            message: `Đưa đánh giá ảnh của ${who} cho “${r.product.name}” lên dải "Khách hàng sống xanh" ở Trang chủ?\n\nĐánh giá này viết trước khi có hàng chờ nên không cộng thêm điểm.`,
            confirmLabel: 'Đưa lên',
          },
    );
    if (!ok || inFlight.current || busy) return;
    inFlight.current = true;
    approve.mutate();
  };

  const toggle = async () => {
    if (inFlight.current || busy) return;
    const hide = r.isVisible || pending;
    const subject = `đánh giá ${r.rating} sao của ${who} cho “${r.product.name}”`;
    const ok = await confirm(
      hide
        ? {
            title: 'Ẩn đánh giá',
            message: pending
              ? `Ẩn ${subject}?\n\nĐánh giá rời hàng chờ và ảnh không hiện công khai. Khách chưa được cộng Điểm Xanh lúc này.${reapproveNote ? `\n\nLưu ý — ${reapproveNote}` : ''}`
              : `Ẩn ${subject}?\n\nĐánh giá sẽ biến mất khỏi trang sản phẩm và không còn tính vào điểm sao. Bạn có thể hiện lại sau.`,
            confirmLabel: 'Ẩn đánh giá',
            cancelLabel: 'Giữ nguyên',
            tone: 'danger',
          }
        : {
            title: 'Hiện lại đánh giá',
            message: queuedNotApproved
              ? `Hiện lại ${subject}?\n\n${reapproveNote}`
              : `Hiện lại ${subject}?\n\nĐánh giá sẽ hiện công khai và tính vào điểm sao của sản phẩm.`,
            confirmLabel: 'Hiện lại',
          },
    );
    if (!ok || inFlight.current || busy) return;
    inFlight.current = true;
    mut.mutate(!hide);
  };

  // Ảnh của đánh giá đã ẩn không đi qua đường dẫn công khai: cần token admin nên thẻ img không tự tải; AdminImage tải bằng token rồi bấm vào ảnh mở bản lớn ở tab mới.
  const images = r.images
    .map((raw) => (isAdminImageRef(raw) ? { admin: raw } : safeEvidenceImage(raw)))
    .filter((x): x is { admin: string } | { src: string; href: string | null } => x !== null);
  const video = safeHttpsLink(r.videoUrl);
  const mainButtonSaying = pending ? approve.isPending : !r.isVisible && mut.isPending;
  const numbered = (i: number, image: ReactNode) => (
    <span key={i} className="relative">
      {image}
      {images.length > 1 && (
        <span data-image-no aria-hidden="true" className="pointer-events-none absolute left-1 top-1 rounded-control bg-stone-0 px-1 text-xs font-semibold tabular-nums text-stone-900">
          {i + 1}
        </span>
      )}
    </span>
  );
  const moreItems: RowMenuItem[] = [
    ...(r.isVisible || pending ? [{ label: 'Ẩn đánh giá', onSelect: () => void toggle(), disabled: busy, tone: 'danger' as const }] : []),
    ...(canFeature ? [{ label: 'Đưa lên Trang chủ', onSelect: () => void runApprove(), disabled: busy }] : []),
    ...(canRemoveImage
      ? images.flatMap((_, i): RowMenuItem[] => {
          const ai = aiLabelOf(i);
          const suspect = ai && ai.decision === null && ai.aiVerdict !== null && ai.aiVerdict !== 'SUITABLE';
          return [
            ...(suspect ? [{ label: `Giữ ảnh ${i + 1}`, onSelect: () => runKeep(i), disabled: busy }] : []),
            { label: `Gỡ ảnh ${i + 1}`, onSelect: () => void runRemove(i), disabled: busy, tone: 'danger' },
          ];
        })
      : []),
  ];

  return (
    <article className="rounded-card border border-stone-200 bg-stone-0 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {selection && (
          <label className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center sm:min-h-[32px] sm:min-w-[32px]">
            <input type="checkbox" checked={selection.checked} onChange={(e) => selection.onChange(e.target.checked)} aria-label={`Chọn đánh giá của ${who} để trả lời hàng loạt`} />
          </label>
        )}
        <ReviewStars rating={r.rating} />
        {pending ? (
          <ToneBadge tone="warning">Chờ duyệt</ToneBadge>
        ) : (
          <ToneBadge tone={r.isVisible ? 'success' : 'neutral'}>{r.isVisible ? 'Đang hiện' : 'Đã ẩn'}</ToneBadge>
        )}
        <span className="ml-auto text-xs text-stone-500">{formatDateTime(r.createdAt)}</span>
      </div>
      <div className="mt-1 font-medium">{r.product.name}</div>
      <div className="text-xs text-stone-600">
        {/* Đánh giá sàn: máy chủ ghép tên gian hàng vào sau tên; ở đây gian hàng nằm trong thẻ nguồn. */}
        {r.user.fullName?.replace(source ? ` (${r.sourceShopName ?? r.source})` : '', '').trim() || 'Chưa có tên'} · {r.user.phone || 'chưa có SĐT'}
        {source && (
          <>
            {' '}
            <ReviewSourceTag source={source} open={sourceOpen} onToggle={() => setSourceOpen((v) => !v)} />
            {sourceOpen && <span className="block">{source.detail}</span>}
          </>
        )}
        {r.isVerified && ' · Đã mua hàng'}
        {(r.photoRewardPoints ?? 0) > 0 && ` · Đã cộng +${(r.photoRewardPoints ?? 0).toLocaleString('vi-VN')} điểm`}
      </div>
      {r.comment && <p className="mt-1 whitespace-pre-wrap break-words text-stone-800">{r.comment}</p>}
      {ecoTagLine(r.ecoTags) && <p className="mt-1 text-xs font-medium text-forest-700">{ecoTagLine(r.ecoTags)}</p>}
      {r.match && r.match.level !== 'ok' && images.length > 0 && (
        <p data-testid="review-match-note" className="mt-1 text-xs font-medium text-warning-fg">
          {MATCH_TEXT[r.match.level]}
          {r.match.foreignOptions.length > 0 && <span className="block font-normal text-stone-700">Tin trên sàn còn có: {r.match.foreignOptions.join(', ')}</span>}
        </p>
      )}
      {aiLabels.some((l) => l.aiVerdict !== null || l.decision !== null) && (
        <ul data-testid="review-ai-note" className="mt-1 space-y-0.5 text-xs text-warning-fg">
          {aiLabels.map((l) => (
            <li key={l.index} className="break-words">
              Ảnh {l.index + 1}: {l.decision === 'APPROVED' ? 'Đã giữ ảnh' : l.decision === 'REJECTED' ? 'Đã từ chối ảnh' : l.aiVerdict ? AI_VERDICT_TEXT[l.aiVerdict] : ''}
              {l.decision === null && l.aiReason ? ` — ${l.aiReason}` : ''}
            </li>
          ))}
        </ul>
      )}
      {(images.length > 0 || video) && (
        <div className="mt-2 flex flex-wrap items-start gap-2">
          {images.map((img, i) => {
            if ('admin' in img) return numbered(i, <AdminImage src={img.admin} alt={`Ảnh đánh giá ${i + 1}`} className="h-16 w-16 rounded-control border border-stone-200 object-cover" />);
            const thumb = (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={img.src}
                alt={`Ảnh đánh giá ${i + 1}`}
                referrerPolicy="no-referrer"
                onError={hideBrokenImage}
                className="h-16 w-16 rounded-control border border-stone-200 object-cover"
              />
            );
            return numbered(
              i,
              img.href ? (
                <a href={img.href} target="_blank" rel="noopener noreferrer" title="Mở ảnh lớn ở tab mới">
                  {thumb}
                </a>
              ) : (
                thumb
              ),
            );
          })}
          {video && (
            <a href={video} target="_blank" rel="noopener noreferrer" className={`${BTN_LINK} text-xs font-medium`}>
              Xem video
            </a>
          )}
        </div>
      )}
      {removed.length > 0 && (
        <div data-testid="review-removed" className="mt-2 rounded-control border border-stone-200 bg-stone-50 p-2">
          <p className="text-xs font-medium text-stone-700">Ảnh đã gỡ ({removed.length})</p>
          <ul className="mt-1 space-y-1">
            {removed.map((x) => (
              <li key={x.auditId} className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
                {x.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={x.preview} alt="Ảnh đã gỡ" referrerPolicy="no-referrer" onError={hideBrokenImage} className="h-10 w-10 rounded-control border border-stone-200 object-cover" />
                ) : (
                  <span className="rounded-control border border-stone-200 px-2 py-1">Ảnh tải lên</span>
                )}
                <span className="min-w-0 flex-1">
                  {formatDateTime(x.at)}
                  {x.reason ? ` · ${x.reason}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => void runRestore(x.auditId)}
                  disabled={busy}
                  aria-label={`Khôi phục ảnh gỡ lúc ${formatDateTime(x.at)}`}
                  className="min-h-[44px] rounded-control border border-forest-600 px-3 text-xs font-medium text-forest-700 hover:bg-stone-50 disabled:opacity-50 sm:min-h-[32px]"
                >
                  Khôi phục
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ReviewReplyBox
        review={r}
        onNotice={onNotice}
        actions={(replyItems) => {
          const items = [...moreItems, ...replyItems];
          return (
            <>
              {pending && (
                <button type="button" onClick={runApprove} disabled={busy} className={BTN_PRIMARY}>
                  {approve.isPending ? 'Đang duyệt…' : 'Duyệt'}
                </button>
              )}
              {!pending && !r.isVisible && (
                <button type="button" onClick={toggle} disabled={busy} className={BTN_SECONDARY}>
                  {mut.isPending ? 'Đang lưu…' : 'Hiện lại'}
                </button>
              )}
              {items.length > 0 && <RowMenu label={`Việc khác với đánh giá của ${who}`} items={items} />}
              {busy && !mainButtonSaying && <span className="text-xs text-stone-600">Đang lưu…</span>}
            </>
          );
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        {mut.isError && (
          <span role="alert" className="text-xs text-danger-fg">
            {actionErrorText(mut.error) || 'Không đổi được trạng thái đánh giá.'}
          </span>
        )}
        {approve.isError && (
          <span role="alert" className="text-xs text-danger-fg">
            {actionErrorText(approve.error) || 'Không duyệt được đánh giá.'}
          </span>
        )}
        {removeImg.isError && (
          <span role="alert" className="text-xs text-danger-fg">
            {actionErrorText(removeImg.error) || 'Không gỡ được ảnh.'}
          </span>
        )}
        {restoreImg.isError && (
          <span role="alert" className="text-xs text-danger-fg">
            {actionErrorText(restoreImg.error) || 'Không khôi phục được ảnh.'}
          </span>
        )}
      </div>
      {dialog}
    </article>
  );
}
