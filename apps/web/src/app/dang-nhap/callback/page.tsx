'use client';

import { AuthWaitSkeleton } from '@/components/ui/skeleton';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import {
  isTransientLoginFailure,
  isZaloNotApproved,
  loginFailureMessage,
  oauthErrorMessage,
  zaloParamsNotApproved,
} from '@/lib/login-errors';
import { loginHref, takeReturnTo, zaloUnavailableLoginHref } from '@/lib/return-to';
import { clearZaloUnavailable, rememberZaloUnavailable } from '@/lib/zalo-unavailable';
import { routeTemplate, trackPurchase } from '@/lib/analytics';
import {
  clearZaloLinkIntent,
  saveZaloLinkResult,
  ZALO_VERIFY_PATH,
  zaloLinkFailure,
  zaloLinkOAuthErrorMessage,
  zaloLinkIntentUser,
  zaloVerifyCopy,
  type ZaloLinkResult,
} from '@/lib/zalo-link';
import { LoginCompletionScreen, loginFailure, type LoginFailure } from '../login-completion';

function CallbackInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { handleCallback, completeZaloLink, initialized, status, user } = useAuth();
  const [failure, setFailure] = useState<LoginFailure | null>(null);
  const [linking, setLinking] = useState(false);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    // Lượt "Xác minh bằng Zalo" của tài khoản Email (W75-01): cần phiên Email đã khôi phục xong mới gọi API gắn.
    const linkUserId = zaloLinkIntentUser();
    const link = linkUserId !== null;
    if (link && !initialized) {
      setLinking(true);
      return;
    }
    ran.current = true;
    if (link) {
      setLinking(true);
      clearZaloLinkIntent();
      const back = takeReturnTo() ?? ZALO_VERIFY_PATH;
      // Phiên Email đã hết: trang hồ sơ chỉ còn màn đăng nhập, không có ô nào đọc lời báo; đăng nhập lại rồi về đúng ô xác minh.
      if (status !== 'authenticated') {
        router.replace(loginHref(back));
        return;
      }
      // Mọi kết quả về lại trang hồ sơ, ô xác minh đọc lời báo; không dùng màn "Đăng nhập lại" vì khách vẫn đang đăng nhập.
      const finish = (result: ZaloLinkResult) => {
        if (result.kind !== 'linked') console.warn('[xac-minh-zalo] chưa gắn được Zalo', result);
        saveZaloLinkResult(result);
        router.replace(back);
      };
      if (user?.id !== linkUserId) return finish({ kind: 'failed', message: zaloVerifyCopy.accountChanged });
      if (zaloParamsNotApproved(params)) return finish({ kind: 'failed', message: zaloVerifyCopy.notApproved });
      const linkError = params.get('error');
      if (linkError) return finish({ kind: 'failed', message: zaloLinkOAuthErrorMessage(linkError) });
      const linkCode = params.get('code');
      if (!linkCode) return finish({ kind: 'failed', message: zaloVerifyCopy.noCode });
      completeZaloLink(linkCode, params.get('state'))
        .then(() => finish({ kind: 'linked' }))
        .catch((e: unknown) => finish(zaloLinkFailure(e)));
      return;
    }
    const fail = (message: string, detail?: unknown, transient = false) => setFailure(loginFailure(message, detail, transient));
    // Ứng dụng Zalo chưa được duyệt (-14029): khách ngoài danh sách thử không đăng nhập Zalo được, đưa về trang đăng nhập có ô Email.
    const toEmailLogin = (detail: unknown) => {
      console.warn('[dang-nhap] Zalo chưa duyệt ứng dụng, chuyển sang đăng nhập Email', detail);
      rememberZaloUnavailable();
      document.documentElement.removeAttribute('data-restoring');
      router.replace(zaloUnavailableLoginHref(takeReturnTo()));
    };
    if (zaloParamsNotApproved(params)) {
      toEmailLogin({ error: params.get('error') ?? params.get('error_code'), description: params.get('error_description') });
      return;
    }
    const oauthError = params.get('error');
    if (oauthError) {
      fail(oauthErrorMessage(oauthError), { error: oauthError, description: params.get('error_description') });
      return;
    }
    const code = params.get('code');
    if (!code) {
      fail('Zalo không gửi kèm mã đăng nhập. Đăng nhập lại để tiếp tục.');
      return;
    }
    handleCallback(code, params.get('state'))
      .then(() => {
        clearZaloUnavailable();
        const to = takeReturnTo() ?? '/';
        trackPurchase('login_completed', { from: routeTemplate(to) });
        router.replace(to);
      })
      .catch((e) => (isZaloNotApproved(e) ? toEmailLogin(e) : fail(loginFailureMessage(e), e, isTransientLoginFailure(e))));
  }, [params, handleCallback, completeZaloLink, router, initialized, status, user]);

  return <LoginCompletionScreen failure={failure} pendingTitle={linking ? zaloVerifyCopy.working : undefined} />;
}

export default function CallbackPage() {
  return (
    <Suspense fallback={<AuthWaitSkeleton />}>
      <CallbackInner />
    </Suspense>
  );
}
