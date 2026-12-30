'use client';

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
import { rememberGuestSelection } from '@/lib/checkout-selection';
import { loginHref, peekReturnTo, rememberReturnTo, safeReturnPath, takeReturnTo, zaloUnavailableLoginHref } from '@/lib/return-to';
import { hasSessionMarker, NetworkError } from '@/lib/client-api';
import { findZaloAttempt, pendingZaloLogin, settleZaloAttempts } from '@/lib/zalo-oauth-attempt';
import { trackZaloLogin } from '@/lib/zalo-login-track';
import type { ZaloLoginFailReason } from '@tubutree/shared-types';
import { clearZaloUnavailable, rememberZaloUnavailable } from '@/lib/zalo-unavailable';
import { routeTemplate, trackPurchase } from '@/lib/analytics';
import {
  clearZaloLinkIntent,
  markZaloLinkIntent,
  saveZaloLinkResult,
  ZALO_VERIFY_PATH,
  zaloLinkFailure,
  zaloLinkOAuthErrorMessage,
  zaloLinkIntentUser,
  zaloVerifyCopy,
  type ZaloLinkResult,
} from '@/lib/zalo-link';
import { setRouteNotice } from '@/lib/route-notice';
import { LoginCompletionScreen, loginFailure, type LoginFailure } from '../login-completion';
import { useLeftLogin } from '../use-left-login';

const oauthFailReason = (error: string): ZaloLoginFailReason => (error.toLowerCase() === 'access_denied' ? 'denied' : 'zalo');

function CallbackInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { handleCallback, completeZaloLink, initialized, status, user } = useAuth();
  const [failure, setFailure] = useState<LoginFailure | null>(null);
  // Khác null: đang gắn Zalo cho tài khoản Email; giá trị là trang có ô xác minh, nơi khách quay về để thử lại.
  const [linkBack, setLinkBack] = useState<string | null>(null);
  const ran = useRef(false);
  const leftLogin = useLeftLogin();

  useEffect(() => {
    if (ran.current) return;
    const code = params.get('code');
    const state = params.get('state');
    const attempt = findZaloAttempt(state);
    // Zalo có thể trả khách về ở một tab khác với tab đã bấm: nơi quay lại, món đã chọn và ý định gắn lấy từ chính lượt đó, không từ tab đang mở.
    const fresh = attempt && !attempt.used ? attempt : null;
    if (fresh) {
      rememberReturnTo(fresh.to);
      if (fresh.picked !== undefined) rememberGuestSelection(fresh.picked, fresh.seen);
      if (fresh.link) markZaloLinkIntent(fresh.link);
      else clearZaloLinkIntent();
    } else if (!code && !peekReturnTo()) {
      const pending = pendingZaloLogin();
      rememberReturnTo(pending?.to);
      if (pending?.picked !== undefined) rememberGuestSelection(pending.picked, pending.seen);
    }
    // State lạ là một địa chỉ cũ được mở lại: không dọn lượt đang chờ ở tab khác.
    const ownsPending = fresh !== null || !state;
    // Trang nhận mã bị tải lại hay mở lần hai sau khi lượt này đã xong: khách đã đăng nhập thì đi tiếp, không báo "Phiên không hợp lệ".
    const linkUserId = fresh ? fresh.link : zaloLinkIntentUser();
    if (code && !fresh && linkUserId === null && hasSessionMarker()) {
      if (!initialized) return;
      if (status === 'authenticated') {
        ran.current = true;
        router.replace(safeReturnPath(attempt?.to) ?? '/');
        return;
      }
    }
    // Lượt "Xác minh bằng Zalo" của tài khoản Email (W75-01): cần phiên Email đã khôi phục xong mới gọi API gắn.
    const link = linkUserId !== null;
    if (link && !initialized) {
      setLinkBack(peekReturnTo() ?? ZALO_VERIFY_PATH);
      return;
    }
    ran.current = true;
    if (link) {
      clearZaloLinkIntent();
      const back = takeReturnTo() ?? ZALO_VERIFY_PATH;
      setLinkBack(back);
      // Phiên Email đã hết: trang hồ sơ chỉ còn màn đăng nhập, không có ô nào đọc lời báo; đăng nhập lại rồi về đúng ô xác minh.
      if (status !== 'authenticated') {
        setRouteNotice(zaloVerifyCopy.signedOut);
        router.replace(loginHref(back));
        return;
      }
      // Mọi kết quả về lại trang hồ sơ, ô xác minh đọc lời báo; không dùng màn "Đăng nhập lại" vì khách vẫn đang đăng nhập.
      const finish = (result: ZaloLinkResult, reason?: ZaloLoginFailReason) => {
        trackZaloLogin(result.kind === 'linked' ? 'ok' : 'error', { link: true, to: back, reason });
        if (ownsPending) settleZaloAttempts({ keep: result.kind !== 'linked' });
        if (result.kind !== 'linked') console.warn('[xac-minh-zalo] chưa gắn được Zalo', result);
        saveZaloLinkResult(result);
        router.replace(back);
      };
      if (user?.id !== linkUserId) return finish({ kind: 'failed', message: zaloVerifyCopy.accountChanged }, 'state');
      if (zaloParamsNotApproved(params)) return finish({ kind: 'failed', message: zaloVerifyCopy.notApproved }, 'not_approved');
      const linkError = params.get('error');
      if (linkError) return finish({ kind: 'failed', message: zaloLinkOAuthErrorMessage(linkError) }, oauthFailReason(linkError));
      if (!code) return finish({ kind: 'failed', message: zaloVerifyCopy.noCode }, 'no_code');
      completeZaloLink(code, state)
        .then(() => finish({ kind: 'linked' }))
        .catch((e: unknown) => finish(zaloLinkFailure(e), !fresh ? 'state' : e instanceof NetworkError ? 'network' : 'exchange'));
      return;
    }
    const trackEnd = (step: 'ok' | 'error', reason?: ZaloLoginFailReason) => {
      trackZaloLogin(step, { link: false, to: peekReturnTo(), reason });
      if (ownsPending) settleZaloAttempts({ keep: step === 'error' });
    };
    const fail = (reason: ZaloLoginFailReason, message: string, detail?: unknown, transient = false) => {
      trackEnd('error', reason);
      setFailure(loginFailure(message, detail, transient));
    };
    // Ứng dụng Zalo chưa được duyệt (-14029): khách ngoài danh sách thử không đăng nhập Zalo được, đưa về trang đăng nhập có ô Email.
    const toEmailLogin = (detail: unknown) => {
      console.warn('[dang-nhap] Zalo chưa duyệt ứng dụng, chuyển sang đăng nhập Email', detail);
      rememberZaloUnavailable();
      trackEnd('error', 'not_approved');
      document.documentElement.removeAttribute('data-restoring');
      router.replace(zaloUnavailableLoginHref(takeReturnTo()));
    };
    if (zaloParamsNotApproved(params)) {
      toEmailLogin({ error: params.get('error') ?? params.get('error_code'), description: params.get('error_description') });
      return;
    }
    const oauthError = params.get('error');
    if (oauthError) {
      fail(oauthFailReason(oauthError), oauthErrorMessage(oauthError), { error: oauthError, description: params.get('error_description') });
      return;
    }
    if (!code) {
      fail('no_code', 'Zalo không gửi kèm mã đăng nhập. Đăng nhập lại để tiếp tục.');
      return;
    }
    handleCallback(code, state)
      .then(() => {
        clearZaloUnavailable();
        trackEnd('ok');
        const to = takeReturnTo() ?? '/';
        trackPurchase('login_completed', { from: routeTemplate(to) });
        if (!leftLogin()) router.replace(to);
      })
      .catch((e) => (isZaloNotApproved(e) ? toEmailLogin(e) : fail(!fresh ? 'state' : e instanceof NetworkError ? 'network' : 'exchange', attempt?.used ? 'Đăng nhập Zalo chưa xong. Đăng nhập lại để tiếp tục.' : loginFailureMessage(e), e, isTransientLoginFailure(e))));
  }, [params, handleCallback, completeZaloLink, router, initialized, status, user, leftLogin]);

  return <LoginCompletionScreen failure={failure} pendingTitle={linkBack ? zaloVerifyCopy.working : undefined} slowHref={linkBack ?? undefined} />;
}

export default function CallbackPage() {
  return (
    <Suspense fallback={<LoginCompletionScreen failure={null} />}>
      <CallbackInner />
    </Suspense>
  );
}
