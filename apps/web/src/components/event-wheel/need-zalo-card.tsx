'use client';

import { useEffect, useState, type Ref } from 'react';
import { useRouter } from 'next/navigation';
import { wheelCopy } from '@tubutree/app-core/commerce/event-wheel';
import { useZaloOpenVia, ZaloAppHint, ZaloNoAppNotice } from '@/components/zalo-app-hint';
import { useAuth } from '@/lib/auth-context';
import { actionErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { loginHref } from '@/lib/return-to';
import { takeZaloLinkResult } from '@/lib/zalo-link';

/** Bằng lúc trang đăng nhập cho bấm lại, và dài hơn khoảng chặn chạm đúp khi mở Zalo ở auth-context. */
const REOPEN_MS = 5_000;

/**
 * Việc chỉ cho tài khoản Zalo: lời báo và nút nối Zalo, nối xong quay lại `returnTo`. Dùng ở vòng quay, đố vui, phân loại rác, đăng ký CTV (`text` riêng).
 * Nút luôn hiện, không theo cờ `auth.zalo_link_public`: màn chỉ có chữ là ngõ cụt; Zalo từ chối thì trang nhận mã mang lý do về đây.
 */
export function NeedZaloCard({ returnTo, buttonRef, text = wheelCopy.needZalo }: { returnTo: string; buttonRef?: Ref<HTMLButtonElement>; text?: string }) {
  const router = useRouter();
  const { startZaloLink, logout } = useAuth();
  const [error, setError] = useState('');
  const [elsewhere, setElsewhere] = useState(false);
  const [opening, setOpening] = useState(false);
  const [tried, setTried] = useState(false);
  const via = useZaloOpenVia();
  // Vừa từ Zalo quay lại mà nối không được: trang nhận mã để lại lý do, đọc một lần.
  useEffect(() => {
    const back = takeZaloLinkResult();
    if (!back || back.kind === 'linked') return;
    setError(back.message);
    setElsewhere(back.kind === 'conflict');
  }, []);
  // Khách bấm Quay lại từ trang Zalo: trình duyệt dựng lại trang cũ với nút còn đang chờ.
  useEffect(() => {
    const reset = () => setOpening(false);
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);
  // Zalo có thể mở ở ứng dụng hoặc không mở nổi: trang này không rời đi nên không có `pageshow`, nút phải tự mở lại.
  useEffect(() => {
    if (!opening) return;
    const t = setTimeout(() => setOpening(false), REOPEN_MS);
    return () => clearTimeout(t);
  }, [opening]);
  const go = async () => {
    setError('');
    setOpening(true);
    setTried(true);
    try {
      if (!elsewhere) return await startZaloLink(returnTo);
      // Zalo này đã thuộc tài khoản khác: nối lại chỉ gặp đúng lỗi cũ, nên đưa khách vào thẳng tài khoản đó.
      await logout();
      router.push(loginHref(returnTo));
    } catch (e) {
      setError(actionErrorText(e));
      setOpening(false);
    }
  };
  return (
    <div className="mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4">
      <p className="text-sm text-[color:var(--color-text-primary)]">{text}</p>
      <button ref={buttonRef} type="button" className={`${ui.btnPrimary} mt-3 w-full`} disabled={opening} aria-busy={opening || undefined} onClick={() => void go()}>
        {opening ? wheelCopy.openingZalo : elsewhere ? wheelCopy.switchToZalo : wheelCopy.loginZalo}
      </button>
      {error && <p role="alert" className={`mt-2 ${ui.error}`}>{error}</p>}
      {!elsewhere && (
        <div className="mt-2 empty:hidden">
          <ZaloAppHint via={via} retry={!opening && (tried || error !== '')} />
          <ZaloNoAppNotice via={via} path={returnTo} />
        </div>
      )}
    </div>
  );
}
