import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { saveNotifyPrefs } from '@tubutree/app-core/api/account';
import { NEWSLETTER_CONSENT_TEXT_VERSION, NEWSLETTER_COPY, newsletterState, type NewsletterPlace } from '@tubutree/app-core/newsletter-consent';
import { PROMO_CONSENT_KEY, promoConsentQuery } from '@tubutree/app-core/queries/account';
import { coreHttp } from '../services/core-http';
import { useAuthStore } from '../store/auth';
import { PolicySheet } from './policy-sheet';
import { Button as DsButton } from './ui/button';
import { Card } from './ui/card';
import { Text } from './ui/text';

/**
 * Ô "Đăng ký nhận tin ưu đãi" ở màn đặt xong (tubu-w142; bản web: `apps/web/src/components/newsletter-optin.tsx`). Đồng ý RÕ RÀNG: khách phải bấm nút đăng ký,
 * câu đồng ý (nội dung, kênh, mục đích, cách huỷ) hiện ngay trên nút, "Chính sách bảo mật" mở ngay trong app; máy chủ ghi mốc, nguồn và phiên bản câu chữ. Huỷ MỘT chạm.
 * Chưa đăng nhập hay chưa biết trạng thái: không vẽ gì. Không gửi tin nào từ đây.
 */
export default function NewsletterOptIn({ place = 'post_order' }: { place?: NewsletterPlace }) {
  const authed = useAuthStore((s) => s.status === 'authenticated');
  const qc = useQueryClient();
  const q = useQuery({ ...promoConsentQuery(coreHttp), enabled: authed, staleTime: 60_000, retry: false });
  const [note, setNote] = useState<'subscribed' | 'unsubscribed' | 'error' | null>(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  // Bấm đăng ký/huỷ làm nút đang focus bị gỡ khỏi cây: đưa focus về vùng thông báo (cũng là nơi đọc kết quả) thay vì để rơi về <body>.
  const statusRef = useRef<HTMLDivElement>(null);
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
  if (state === 'guest' || state === 'unknown') return null;
  const statusText = note === 'error' ? NEWSLETTER_COPY.error : state === 'on' ? NEWSLETTER_COPY.subscribed : note === 'unsubscribed' ? NEWSLETTER_COPY.unsubscribed : '';
  const busy = save.isPending;
  const press = (on: boolean) => {
    if (busy) return;
    setNote(null);
    save.mutate(on);
  };
  return (
    <Card padding={12}>
      <section aria-label={NEWSLETTER_COPY.title} data-testid="newsletter" data-state={state} style={{ display: 'grid', gap: 'var(--space-stack-xs)' }}>
        <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>
          {NEWSLETTER_COPY.title}
        </Text>
        {/* Một nguồn cho câu kết quả: khi đang nhận tin, câu "Bạn đang nhận tin..." chính là vùng thông báo (không lặp ở dòng khác). */}
        <div ref={statusRef} tabIndex={-1} role="status" style={{ outline: 'none' }}>
          {statusText && (
            <Text variant="caption" tone={note === 'error' ? 'danger' : 'secondary'}>
              {statusText}
            </Text>
          )}
        </div>
        {state === 'on' ? (
          <>
            <DsButton variant="ghost" loading={busy} onPress={() => press(false)}>
              {NEWSLETTER_COPY.unsubscribe}
            </DsButton>
          </>
        ) : (
          <>
            <Text variant="caption" tone="secondary" as="div">
              {NEWSLETTER_COPY.consent}
            </Text>
            <DsButton variant="ghost" onPress={() => setPolicyOpen(true)}>
              {NEWSLETTER_COPY.privacyLink}
            </DsButton>
            <DsButton fullWidth loading={busy} onPress={() => press(true)}>
              {NEWSLETTER_COPY.subscribe}
            </DsButton>
            {state === 'invite' && (
              <DsButton variant="ghost" loading={busy} onPress={() => press(false)}>
                {NEWSLETTER_COPY.declined}
              </DsButton>
            )}
          </>
        )}
      </section>
      <PolicySheet slug={policyOpen ? 'bao-mat' : null} onClose={() => setPolicyOpen(false)} />
    </Card>
  );
}
