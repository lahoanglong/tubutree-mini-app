'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { GuestOrderReviewItemDTO, GuestOrderReviewResultDTO } from '@tubutree/shared-types';
import { REVIEW_COMMENT_MAX, reviewFormIssue } from '@tubutree/app-core/commerce/review-form';
import { isImeEnter } from '@tubutree/app-core/keyboard';
import { orderAgeDays } from '@/components/analytics/funnel';
import { EvidenceUpload } from '@/components/evidence-upload';
import { mini } from '@/components/order-mobile/mobile-ui';
import { StarPicker } from '@/components/star-picker';
import { trackPurchase } from '@/lib/analytics';
import { actionErrorText } from '@/lib/error-text';
import { guestReviewOrderItem } from '@/lib/guest-checkout/api';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { ui } from '@/lib/guest-ui';
import { IMAGES_UPLOADING } from '@/lib/image-compress';
import { useRovingGroup } from '@/lib/use-roving-group';

/** Khớp GuestOrderReviewDto ở API: 3 ảnh, mỗi ảnh 300.000 ký tự (thân request của khách chưa đăng nhập tối đa 1 MB). */
const MAX_PHOTOS = 3;
const MAX_PHOTO_LENGTH = 300_000;

/**
 * Đánh giá từng món của đơn đã giao khi chưa đăng nhập, bằng khoá theo dõi của trang. Máy chủ quyết định món nào có trong `items`; mỗi món gửi
 * một lần, không sửa ở đây (đơn về tài khoản rồi thì sửa ở trang sản phẩm).
 */
export function GuestOrderReviews({
  code,
  trackingKey,
  deliveredAt,
  items,
  onSettled,
}: {
  code: string;
  trackingKey: string;
  deliveredAt: string | null;
  items: readonly GuestOrderReviewItemDTO[];
  /** Vừa gửi xong: trang đọc lại đơn. */
  onSettled: () => void;
}) {
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  // Trạng thái máy chủ vừa trả, dùng tới khi lần đọc lại đơn mang cùng trạng thái về.
  const [sent, setSent] = useState<Record<string, GuestOrderReviewResultDTO>>({});
  const [notice, setNotice] = useState('');
  const noticeRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    // Form vừa đóng mang theo nút đang giữ focus: đưa focus về câu báo để người dùng bàn phím không rơi về đầu trang.
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const done = (result: GuestOrderReviewResultDTO) => {
    setSent((cur) => ({ ...cur, [result.slug]: result }));
    setOpenSlug(null);
    setNotice(guestCopy(result.already ? 'reviewAlready' : result.state === 'PENDING' ? 'reviewThanksPending' : 'reviewThanks'));
    if (!result.already) {
      const age = orderAgeDays(deliveredAt);
      if (age !== null) trackPurchase('review_submitted', { orderAgeDays: age });
    }
    onSettled();
  };

  return (
    <section data-testid="guest-order-reviews" className={`p-4 ${ui.card} ${mini.band}`} aria-labelledby="guest-order-reviews-title">
      <h2 id="guest-order-reviews-title" className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
        {guestCopy('reviewsTitle')}
      </h2>
      <p ref={noticeRef} tabIndex={-1} role="status" className={notice ? 'mt-1 text-sm text-success-fg' : 'sr-only'}>
        {notice}
      </p>
      <ul className="mt-1 divide-y divide-[var(--color-border-subtle)]">
        {items.map((it) => {
          const state = it.state === 'OPEN' ? (sent[it.slug]?.state ?? 'OPEN') : it.state;
          const isOpen = state === 'OPEN' && openSlug === it.slug;
          return (
            <li key={it.slug} data-testid={`guest-review-${it.slug}`} className="py-1">
              <div className="flex min-h-11 items-center justify-between gap-3">
                <span className="line-clamp-2 text-sm text-[color:var(--color-text-primary)]">{it.productName}</span>
                {state !== 'OPEN' ? (
                  <span className="flex-none text-caption text-[color:var(--color-text-secondary)]">{guestCopy(state === 'PENDING' ? 'reviewPending' : 'reviewDone')}</span>
                ) : (
                  !isOpen && (
                    <button
                      type="button"
                      aria-label={`${guestCopy('reviewCta')} ${it.productName}`}
                      onClick={() => {
                        setNotice('');
                        setOpenSlug(it.slug);
                      }}
                      className={`flex-none ${ui.btnSecondary}`}
                    >
                      {guestCopy('reviewCta')}
                    </button>
                  )
                )}
              </div>
              {isOpen && <GuestReviewForm code={code} trackingKey={trackingKey} item={it} onDone={done} onCancel={() => setOpenSlug(null)} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function GuestReviewForm({
  code,
  trackingKey,
  item,
  onDone,
  onCancel,
}: {
  code: string;
  trackingKey: string;
  item: GuestOrderReviewItemDTO;
  onDone: (result: GuestOrderReviewResultDTO) => void;
  onCancel: () => void;
}) {
  const commentId = useId();
  const stars = useRovingGroup();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [imagesBusy, setImagesBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string } | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  // Ref: hai cú chạm cùng khung hình chưa kịp vẽ lại thì state `busy` còn cũ.
  const sending = useRef(false);

  useEffect(() => {
    stars.ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [stars.ref]);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const send = async () => {
    if (sending.current || imagesBusy) return;
    const issue = reviewFormIssue({ rating, comment });
    if (issue) return setError({ message: issue.message });
    sending.current = true;
    setBusy(true);
    setError(null);
    const text = comment.trim();
    try {
      onDone(await guestReviewOrderItem(code, trackingKey, { slug: item.slug, rating, ...(text ? { comment: text } : {}), ...(images.length > 0 ? { images } : {}) }));
    } catch (e) {
      setError({ message: actionErrorText(e) });
      setBusy(false);
      sending.current = false;
    }
  };

  return (
    <form
      aria-label={`${guestCopy('reviewCta')} ${item.productName}`}
      className="pb-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      // Enter mà bộ gõ tiếng Việt dùng để chốt chữ không được bấm nút đang focus.
      onKeyDown={(e) => {
        if (isImeEnter(e.nativeEvent) && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
      }}
    >
      <StarPicker value={rating} onChange={setRating} group={stars} />
      <label htmlFor={commentId} className="mt-3 block text-sm font-semibold text-[color:var(--color-text-primary)]">
        {guestCopy('reviewComment')}
      </label>
      <textarea
        id={commentId}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={REVIEW_COMMENT_MAX}
        rows={3}
        className={`${ui.field} mt-1 py-2`}
      />
      <div className="mt-3">
        <EvidenceUpload
          value={images}
          onChange={setImages}
          max={MAX_PHOTOS}
          label="Ảnh đánh giá"
          hint="không bắt buộc"
          maxDataUrlLength={MAX_PHOTO_LENGTH}
          disabled={busy}
          onBusyChange={setImagesBusy}
        />
      </div>
      <p className="mt-3 text-caption text-[color:var(--color-text-secondary)]">
        {guestCopy('reviewNameNote')}
        {images.length > 0 && ` ${guestCopy('reviewPhotoNote')}`}
      </p>
      {error && (
        <p ref={errorRef} tabIndex={-1} role="alert" className={`mt-2 ${ui.error}`}>
          {error.message}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {/* aria-disabled khi đang gửi: nút đang giữ focus mà `disabled` thì trình duyệt thả focus về body. */}
        <button type="submit" className={ui.btnPrimary} disabled={imagesBusy} aria-busy={busy || undefined} aria-disabled={busy || undefined}>
          {busy ? guestCopy('reviewSending') : imagesBusy ? IMAGES_UPLOADING : guestCopy('reviewSend')}
        </button>
        <button type="button" className={ui.btnSecondary} onClick={onCancel} disabled={busy || imagesBusy}>
          {guestCopy('reviewCancel')}
        </button>
      </div>
    </form>
  );
}
