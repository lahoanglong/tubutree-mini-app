'use client';

import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { saveNotifyPrefs } from '@tubutree/app-core/api/account';
import { NEWSLETTER_CONSENT_TEXT_VERSION, NEWSLETTER_COPY, newsletterState, type NewsletterPlace } from '@tubutree/app-core/newsletter-consent';
import { PROMO_CONSENT_KEY, promoConsentQuery } from '@tubutree/app-core/queries/account';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { ui } from '@/lib/guest-ui';

/**
 * Ô "Đăng ký nhận tin ưu đãi" (tubu-w142; bản Mini: `apps/miniapp/src/components/newsletter-optin.tsx`), ở chân trang máy tính và màn đặt xong. Đồng ý RÕ RÀNG:
 * khách phải bấm nút đăng ký, câu đồng ý (nội dung, kênh, mục đích, cách huỷ) hiện ngay trên nút; máy chủ ghi mốc, nguồn và phiên bản câu chữ. Huỷ MỘT chạm.
 * Chỉ gọi máy chủ khi đã đăng nhập; chưa đăng nhập: ở chân trang chỉ có lời mời đăng nhập, ở màn đặt xong không vẽ gì. Không gửi tin nào từ đây.
 */
export function NewsletterOptIn({ place, className = '' }: { place: NewsletterPlace; className?: string }) {
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const qc = useQueryClient();
  const q = useQuery({ ...promoConsentQuery(coreHttp), enabled: authed, staleTime: 60_000, retry: false });
  const [note, setNote] = useState<'subscribed' | 'unsubscribed' | 'error' | null>(null);
  // Bấm đăng ký/huỷ làm nút đang focus bị gỡ khỏi cây: đưa focus về vùng thông báo (cũng là nơi đọc kết quả) thay vì để rơi về <body>.
  const statusRef = useRef<HTMLParagraphElement>(null);
  const focusStatus = useRef(false);
  const save = useMutation({
    mutationFn: (on: boolean) => saveNotifyPrefs(coreHttp, { notifyPromo: on }, place, NEWSLETTER_CONSENT_TEXT_VERSION),
    onSuccess: (_res, on) => {
      qc.setQueryData(PROMO_CONSENT_KEY, { promo: on, confirmedAt: new Date().toISOString(), source: place, textVersion: NEWSLETTER_CONSENT_TEXT_VERSION });
      focusStatus.current = true;
      setNote(on ? 'subscribed' : 'unsubscribed');
    },
    onError: () => setNote('error'),
  });
  const state = newsletterState(authed, q.data);
  useEffect(() => {
    if (!focusStatus.current) return;
    focusStatus.current = false;
    statusRef.current?.focus();
  }, [state, note]);
  // Chưa biết (đang tải, lỗi, hay phiên chưa khôi phục): không vẽ gì, không hứa điều chưa biết.
  if (phase === 'loading' || state === 'unknown') return null;
  if (state === 'guest') {
    if (place !== 'footer_signup' || phase !== 'guest') return null;
    return (
      <div className={className} data-testid="newsletter">
        <p className="text-sm font-semibold text-stone-900">{NEWSLETTER_COPY.title}</p>
        <Link href="/dang-nhap" className="inline-flex min-h-11 items-center text-sm font-medium text-forest-700 hover:underline">
          {NEWSLETTER_COPY.loginPrompt}
        </Link>
      </div>
    );
  }
  const statusText = note === 'error' ? NEWSLETTER_COPY.error : state === 'on' ? NEWSLETTER_COPY.subscribed : note === 'unsubscribed' ? NEWSLETTER_COPY.unsubscribed : '';
  const busy = save.isPending;
  const press = (on: boolean) => {
    if (busy) return;
    setNote(null);
    save.mutate(on);
  };
  return (
    <section aria-label={NEWSLETTER_COPY.title} className={className} data-testid="newsletter" data-state={state}>
      <p className="text-sm font-semibold text-stone-900">{NEWSLETTER_COPY.title}</p>
      {/* Một nguồn cho câu kết quả: khi đang nhận tin, câu "Bạn đang nhận tin..." chính là vùng thông báo (không lặp ở dòng khác). */}
      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        className={`text-xs outline-none ${statusText ? 'mt-1' : ''} ${note === 'error' ? 'text-danger-fg' : 'text-[color:var(--color-text-secondary)]'}`}
      >
        {statusText}
      </p>
      {state === 'on' ? (
        <>
          <button type="button" aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => press(false)} className={`${ui.btnText} -ml-2 text-[color:var(--color-text-secondary)]`}>
            {NEWSLETTER_COPY.unsubscribe}
          </button>
        </>
      ) : (
        <>
          <p className="mt-1 text-xs text-[color:var(--color-text-secondary)]" id={`newsletter-consent-${place}`}>
            {NEWSLETTER_COPY.consent}{' '}
            <Link href="/chinh-sach/bao-mat" className="font-medium text-[color:var(--color-text-brand)] underline">
              {NEWSLETTER_COPY.privacyLink}
            </Link>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-describedby={`newsletter-consent-${place}`}
              aria-busy={busy || undefined}
              aria-disabled={busy || undefined}
              onClick={() => press(true)}
              className={ui.btnPrimary}
            >
              {NEWSLETTER_COPY.subscribe}
            </button>
            {state === 'invite' && (
              <button type="button" aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => press(false)} className={`${ui.btnText} text-[color:var(--color-text-secondary)]`}>
                {NEWSLETTER_COPY.declined}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
