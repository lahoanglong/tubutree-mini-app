'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { ui } from '@/lib/guest-ui';
import { needsPhoneForPlay } from '@/lib/play-account';
import { takeZaloLinkResult, ZALO_VERIFY_ANCHOR, ZALO_VERIFY_PATH, zaloVerifyCopy, type ZaloLinkResult } from '@/lib/zalo-link';

type AccountIds = { zaloId?: string | null; phone?: string | null; phoneVerified?: boolean };

/**
 * Ô "Xác minh SĐT để nhận quà" ở trang hồ sơ (W75-01): chỉ tài khoản Email chưa là user thật mới thấy. Một nút "Xác minh bằng Zalo" đi vòng
 * Zalo OAuth rồi quay lại đây; kết quả (đã gắn, Zalo thuộc tài khoản khác, khách huỷ, Zalo lỗi) do trang nhận mã để lại và hiện đúng một lần.
 */
export function ZaloVerifyCard({ me }: { me: AccountIds | undefined }) {
  const { zaloLoginConfigured, startZaloLink } = useAuth();
  const [result, setResult] = useState<ZaloLinkResult | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const needsVerify = needsPhoneForPlay(me) && !!me?.zaloId?.startsWith('email_');

  useEffect(() => {
    setResult(takeZaloLinkResult());
  }, []);

  // Ô "Xác minh SĐT để nhận quà" của Nhiệm vụ tuần mở trang này kèm #xac-minh-zalo; ô chỉ hiện sau khi hồ sơ về nên tự cuộn tới.
  useEffect(() => {
    if (needsVerify && window.location.hash === `#${ZALO_VERIFY_ANCHOR}`) cardRef.current?.scrollIntoView({ block: 'center' });
  }, [needsVerify]);

  if (result?.kind === 'linked') {
    return (
      <p role="status" data-testid="zalo-verify-done" className="flex items-start gap-2 rounded-card bg-forest-50 p-3.5 text-sm font-medium text-success-fg">
        <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
        {zaloVerifyCopy.linked}
      </p>
    );
  }
  if (!needsVerify || !zaloLoginConfigured) {
    // Tài khoản đã có Zalo (tab khác vừa gắn) mà lượt này chọn Zalo khác: ô xác minh đã ẩn nhưng lời báo vẫn phải tới khách.
    return result ? (
      <p role="alert" data-testid="zalo-verify-error" className={ui.error}>
        {result.message}
      </p>
    ) : null;
  }

  const message = openError ?? (result ? result.message : null);
  const start = () => {
    if (opening) return;
    setOpening(true);
    setOpenError(null);
    startZaloLink(ZALO_VERIFY_PATH).catch((e: unknown) => {
      setOpening(false);
      setOpenError(e instanceof Error && e.message ? e.message : zaloVerifyCopy.generic);
    });
  };

  return (
    <section
      ref={cardRef}
      id={ZALO_VERIFY_ANCHOR}
      aria-labelledby="zalo-verify-title"
      data-testid="zalo-verify-card"
      className="space-y-2.5 rounded-card border border-forest-200 bg-forest-50 p-3.5"
    >
      <div>
        <h2 id="zalo-verify-title" className="m-0 text-sm font-semibold text-[color:var(--color-text-primary)]">
          {zaloVerifyCopy.title}
        </h2>
        <p className="mt-0.5 text-xs text-[color:var(--color-text-secondary)]">{zaloVerifyCopy.body}</p>
      </div>
      {message && (
        <p role="alert" data-testid="zalo-verify-error" className={ui.error}>
          {message}
        </p>
      )}
      <button type="button" onClick={start} aria-busy={opening || undefined} aria-disabled={opening || undefined} className={`${ui.btnPrimary} w-full sm:w-auto`}>
        {opening ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            {zaloVerifyCopy.redirecting}
          </>
        ) : (
          zaloVerifyCopy.button
        )}
      </button>
    </section>
  );
}
