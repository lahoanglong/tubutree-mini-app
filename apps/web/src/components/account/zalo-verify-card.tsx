'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { ProfileAvatar } from '@/components/account/profile-avatar';
import { useZaloOpenVia, ZaloAppHint, ZaloNoAppNotice } from '@/components/zalo-app-hint';
import { useAuth } from '@/lib/auth-context';
import { ui } from '@/lib/guest-ui';
import { needsPhoneForPlay } from '@/lib/play-account';
import { customerErrorText } from '@/lib/login-errors';
import { takeZaloLinkResult, ZALO_VERIFY_ANCHOR, ZALO_VERIFY_PATH, zaloVerifyCopy, type ZaloLinkResult } from '@/lib/zalo-link';

type LinkedZalo = { name: string | null; avatarUrl: string | null };
type AccountIds = { zaloId?: string | null; phone?: string | null; phoneVerified?: boolean; linkedZalo?: LinkedZalo | null; zaloLinkOpen?: boolean };

/** Kênh CSKH có sẵn của web (chat; tắt chat thì trang này hiện OA, hotline, email). */
const SUPPORT_PATH = '/ho-tro/chat';
const linkedCopy = {
  title: 'Zalo đã gắn với tài khoản này',
  notMe: 'Không phải tôi?',
  notMeAria: 'Không phải Zalo của tôi: nhắn CSKH để gỡ',
} as const;

/**
 * Zalo vừa gắn qua web (tubu-w80-01): máy dùng chung có thể đang đăng nhập Zalo của người khác, nên hiện lại tên, ảnh Zalo đã gắn để khách nhận ra.
 * "Không phải tôi?" chỉ mở kênh CSKH; khách không tự gỡ được và nút này không ghi gì.
 */
function LinkedZaloRow({ zalo }: { zalo: LinkedZalo }) {
  return (
    <div data-testid="zalo-linked" className="flex items-center gap-3 rounded-card border border-[color:var(--color-border-subtle)] p-3">
      <ProfileAvatar name={zalo.name} src={zalo.avatarUrl} size={40} />
      <div className="min-w-0 flex-1">
        <p className="m-0 text-xs text-[color:var(--color-text-secondary)]">{linkedCopy.title}</p>
        {zalo.name && <p className="m-0 truncate text-sm font-semibold text-[color:var(--color-text-primary)]">{zalo.name}</p>}
      </div>
      <Link
        href={SUPPORT_PATH}
        data-testid="zalo-linked-not-me"
        aria-label={linkedCopy.notMeAria}
        className="inline-flex min-h-11 flex-none items-center text-sm font-semibold text-[color:var(--color-text-link)] underline-offset-2 hover:underline"
      >
        {linkedCopy.notMe}
      </Link>
    </div>
  );
}

/**
 * Ô "Xác minh SĐT để nhận quà" ở trang hồ sơ (W75-01): chỉ tài khoản Email chưa là user thật mới thấy. Một nút "Xác minh bằng Zalo" đi vòng
 * Zalo OAuth rồi quay lại đây; kết quả (đã gắn, Zalo thuộc tài khoản khác, khách huỷ, Zalo lỗi) do trang nhận mã để lại và hiện đúng một lần.
 * Zalo chưa duyệt đăng nhập web thì khách thường bấm vào chỉ gặp -14029, nên ô chỉ hiện khi /me trả `zaloLinkOpen` (W81-03); khách khác dùng
 * ô SĐT liên hệ ngay dưới. `hideVerify`: trang đang mở ô gắn số bằng mã (tubu-r60) nên không hiện thêm nút Zalo; lời báo kết quả Zalo vẫn hiện.
 */
const REOPEN_MS = 5_000;

export function ZaloVerifyCard({ me, hideVerify = false }: { me: AccountIds | undefined; hideVerify?: boolean }) {
  const { zaloLoginConfigured, startZaloLink } = useAuth();
  const [result, setResult] = useState<ZaloLinkResult | null>(null);
  const [opening, setOpening] = useState(false);
  const [tried, setTried] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const via = useZaloOpenVia();
  const cardRef = useRef<HTMLElement>(null);
  const needsVerify = !hideVerify && needsPhoneForPlay(me) && !!me?.zaloId?.startsWith('email_') && me?.zaloLinkOpen === true;

  useEffect(() => {
    setResult(takeZaloLinkResult());
  }, []);

  // Bấm lùi từ trang Zalo về: trang dựng lại từ bộ nhớ đệm, nút không được kẹt ở "Đang mở Zalo…".
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => {
      if (e.persisted) setOpening(false);
    };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);
  // Zalo không mở nổi thì trang không rời đi, không có `pageshow`: nút phải tự mở lại.
  useEffect(() => {
    if (!opening) return;
    const t = setTimeout(() => setOpening(false), REOPEN_MS);
    return () => clearTimeout(t);
  }, [opening]);

  // Ô "Xác minh SĐT để nhận quà" của Nhiệm vụ tuần mở trang này kèm #xac-minh-zalo; ô chỉ hiện sau khi hồ sơ về nên tự cuộn tới.
  useEffect(() => {
    if (needsVerify && window.location.hash === `#${ZALO_VERIFY_ANCHOR}`) cardRef.current?.scrollIntoView({ block: 'center' });
  }, [needsVerify]);

  const linkedZalo = me?.linkedZalo ?? null;
  if (result?.kind === 'linked') {
    return (
      <div className="space-y-2.5">
        <p role="status" data-testid="zalo-verify-done" className="flex items-start gap-2 rounded-card bg-[var(--color-action-secondary-bg)] p-3.5 text-sm font-medium text-success-fg">
          <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
          {zaloVerifyCopy.linked}
        </p>
        {linkedZalo && <LinkedZaloRow zalo={linkedZalo} />}
      </div>
    );
  }
  if (linkedZalo && !needsVerify) {
    return (
      <div className="space-y-2.5">
        {result && (
          <p role="alert" data-testid="zalo-verify-error" className={ui.error}>
            {result.message}
          </p>
        )}
        <LinkedZaloRow zalo={linkedZalo} />
      </div>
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
    setTried(true);
    setOpenError(null);
    startZaloLink(ZALO_VERIFY_PATH).catch((e: unknown) => {
      setOpening(false);
      setOpenError(customerErrorText(e, zaloVerifyCopy.generic));
    });
  };

  return (
    <section
      ref={cardRef}
      id={ZALO_VERIFY_ANCHOR}
      aria-labelledby="zalo-verify-title"
      data-testid="zalo-verify-card"
      className="space-y-2.5 rounded-card border border-[color:var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)] p-3.5"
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
      <ZaloAppHint via={via} retry={!opening && (tried || message !== null)} />
      <ZaloNoAppNotice via={via} path={ZALO_VERIFY_PATH} />
    </section>
  );
}
