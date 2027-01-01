'use client';

import { Suspense, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Image from 'next/image';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { homeText } from '@/lib/home-text';
import { coreHttp } from '@/lib/core-http';
import { formatVnd } from '@/lib/format-vnd';
import tubuLogo2x from '@/assets/tubu-logo-login-2x.png';
import tubuLogo3x from '@/assets/tubu-logo-login.png';
import { useAuth } from '@/lib/auth-context';
import { DEFAULT_SUPPORT, getPublicSupport } from '@/lib/api';
import { loginFailureMessage, ZALO_UNAVAILABLE_NOTICE, ZALO_UNAVAILABLE_NOTICE_PHONE } from '@/lib/login-errors';
import { zaloUnavailableRemembered } from '@/lib/zalo-unavailable';
import { useAuthPhase } from '@/lib/auth-phase';
import { clearGuestSelection, recallGuestPick, recallGuestSelection, rememberGuestSelection } from '@/lib/checkout-selection';
import { guestCartOn } from '@/lib/guest-cart/flag';
import { readGuestCart } from '@/lib/guest-cart/store';
import { guestToken, isUnpicked, readUnpicked } from '@tubutree/app-core/commerce/cart-unpicked';
import { openLoginIntent,type LoginIntentKind } from '@/lib/login-intent';
import { loginHref, rememberReturnTo, safeReturnPath } from '@/lib/return-to';
import { routeTemplate, trackPurchase } from '@/lib/analytics';
import { markZaloBackSeen, pendingZaloLogin } from '@/lib/zalo-oauth-attempt';
import { trackZaloLogin } from '@/lib/zalo-login-track';
import { createZaloOAuthRequest, type ZaloOAuthRequest } from '@/lib/zalo-oauth-request';
import { useZaloOpenVia, ZaloAppHint, ZaloNoAppNotice } from '@/components/zalo-app-hint';
import { ui } from '@/lib/guest-ui';
import { formatPhoneDisplay } from '@/lib/phone-display';
import { miniAppLink } from '@/lib/zalo-mini-app';
import { QrCode } from '@/components/ui/qr-code';
import { GuestBuyButton } from './guest-buy-button';
import { LOGIN_SLOW_MS } from './login-completion';
import { LoginSkeleton } from './login-skeleton';
import { useServerLoginConfig } from './server-login-config';
import { PhoneLoginForm } from './phone-login-form';
import { EmailLoginForm } from './email-login-form';
import { useLeftLogin } from './use-left-login';

/** Link giữa câu chữ nhỏ: hộp chạm 44px là hộp thật của link (dòng chứa link cao theo), không phải đệm inline tràn sang dòng và đoạn kề,
 * vì phần tràn đó bị dòng sau và nút phía trên giành mất khi chạm. Đệm dọc 13px của link inline chỉ ra ~41px với chữ 12px. */
const INLINE_LINK = 'inline-flex min-h-11 items-center font-medium text-forest-700 underline underline-offset-2';
/** Link GIỮA CÂU: chữ chạy liền với câu (inline thường, không inline-flex/min-h làm câu vỡ dòng); vùng bấm 44px lấy từ pseudo-element của `tubu-hit-44`. */
const SENTENCE_LINK = 'tubu-hit-44 whitespace-nowrap font-medium text-forest-700 underline underline-offset-2';

type Redirecting = 'zalo' | 'google' | null;

/**
 * Khách vừa bấm gì mà phải đăng nhập, thay cho câu giới thiệu chung. Mua chung không hứa "xong ngay": máy chủ từ chối tài khoản Email và Google chưa xác minh SĐT
 * (`assertRealUser`), nên nói điều kiện trước khi khách chọn cách đăng nhập.
 */
const REASON: Record<LoginIntentKind, string> = {
  wishlist: 'Đăng nhập xong, món vừa chọn sẽ được lưu vào Yêu thích.',
  group: 'Đăng nhập để mở nhóm mua chung. Cần tài khoản Zalo hoặc số điện thoại đã xác minh.',
  join: 'Đăng nhập để vào nhóm mua chung. Cần tài khoản Zalo hoặc số điện thoại đã xác minh.',
  restock: 'Đăng nhập xong, Tubu Tree sẽ báo bạn khi món này có hàng.',
  ask: 'Đăng nhập xong, câu hỏi vừa chọn sẽ được gửi cho Trợ lý AI.',
};

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  // Lượt Zalo đã rời đi mà chưa về trang nhận mã (khách bấm lùi từ trang Zalo, hoặc mở lại web). Đọc sau khi dựng trang để HTML đầu khớp.
  const [unfinished, setUnfinished] = useState<{ to: string | null } | null>(null);
  const askedReturn = safeReturnPath(params.get('returnTo'));
  const returnTo = askedReturn ?? safeReturnPath(unfinished?.to);
  const toCheckout = returnTo?.split('?')[0] === '/thanh-toan';
  // Zalo trả -14029 (ứng dụng chưa được duyệt): trang nhận mã đưa khách về đây kèm cờ này.
  const zaloPending = params.get('zalo_unavailable') === '1';
  // Lần trước Zalo đã trả -14029 trên máy này (nhớ 3 ngày): lần này đưa cách khác lên đầu, Zalo xuống dưới. Đọc sau khi dựng trang để HTML đầu khớp.
  const [zaloRemembered, setZaloRemembered] = useState(false);
  useEffect(() => setZaloRemembered(zaloUnavailableRemembered()), []);
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => {
    const intent = openLoginIntent(returnTo);
    setReason(intent ? REASON[intent.kind] : null);
  }, [returnTo]);
  const zaloDown = zaloPending || zaloRemembered;
  const { status, startZaloLogin, openZaloLogin, startGoogleLogin, zaloLoginConfigured } = useAuth();
  const via = useZaloOpenVia();
  // Địa chỉ Zalo tính sẵn để nút là liên kết thật. Mỗi lượt một địa chỉ: tính lại khi khách bấm lùi về hoặc khi lượt trước mở quá lâu.
  const [zaloReq, setZaloReq] = useState<ZaloOAuthRequest | null>(null);
  const [zaloTurn, setZaloTurn] = useState(0);
  // Lượt Zalo trước mở quá lâu: giữ hộp "Thử lại" kể cả lúc khách bấm lại, nút không được đổi chỗ dưới tay khách.
  const [zaloStuck, setZaloStuck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState<Redirecting>(null);
  const [slow, setSlow] = useState<Redirecting>(null);
  const busy = redirecting !== null && slow === null;
  // Thứ tự Zalo đầu: Email thu gọn thành liên kết, bấm mới mở form.
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailFocus, setEmailFocus] = useState(0);
  const switchToEmail = () => {
    setEmailOpen(true);
    setEmailFocus((n) => n + 1);
  };
  // Cùng cache với Trang chủ; chưa về hay lỗi thì theo bản máy chủ đã đọc, cả hai không có hay thiếu số thì không hứa gì (không có số dự phòng), các nút đăng nhập vẫn dùng bình thường.
  const cfgQ = useQuery({ ...publicConfigQuery(coreHttp), staleTime: 5 * 60_000, retry: false });
  const serverCfg = useServerLoginConfig();
  const cfg = cfgQ.data ?? serverCfg;
  // `=== false`/`=== true`: ô Email chỉ ẩn khi API nói chắc là chưa bật (API cũ hay cấu hình lỗi vẫn hiện, API trả lời rõ khi bấm);
  // nút Google chỉ hiện khi API nói chắc là đã có khoá. Context cũ không có cờ Zalo vẫn cho bấm.
  const emailOn = cfg?.emailLoginConfigured !== false;
  const googleOn = cfg?.googleLoginConfigured === true;
  const zaloOk = zaloLoginConfigured !== false;
  const zaloOn = zaloOk && !zaloDown;
  // Trình duyệt mà trang của Zalo không có nút mở app: báo trước và mở sẵn form Email.
  const zaloNoApp = zaloOn && via === 'no_app';
  const welcome = cfg?.newCustomer?.welcomeVoucher;
  // Zalo chỉ là nút chính khi máy chủ bật `auth.login_zalo_first` (chủ bật sau khi Zalo duyệt đăng nhập web). Cờ tắt hoặc không có thì Email là lối chính
  // như trước và Zalo vẫn là nút phụ; Zalo chưa cấu hình/chưa duyệt (zalo_unavailable=1) thì zaloOn tắt.
  const zaloFirstFlag = cfg?.loginZaloFirst === true;
  const zaloFirst = zaloFirstFlag && zaloOn;
  // Form SĐT chỉ khi máy chủ báo đã sẵn sàng gửi mã (PHONE_OTP_ENABLED + kênh); chưa xong thì không hiện, không hứa gì.
  const miniLive = cfg?.miniappLiveEnabled === true;
  const phoneReady = cfg?.phoneLoginConfigured === true;
  // Zalo chưa dùng được mà cờ Zalo-đầu bật: SĐT lên đầu (cách duy nhất ngoài Email cấp mã chào mừng), Email thu gọn, Zalo và Google xuống dưới.
  const phoneFirst = zaloFirstFlag && zaloDown && phoneReady;
  const phoneOn = (zaloFirst || phoneFirst) && phoneReady;
  const unavailable = !emailOn && !googleOn && !zaloOn && !phoneFirst;
  const supportQ = useQuery({
    queryKey: ['public-support'],
    queryFn: getPublicSupport,
    staleTime: 5 * 60_000,
    enabled: unavailable,
  });
  const support = supportQ.data ?? DEFAULT_SUPPORT;
  // Mã chào mừng chỉ cấp cho tài khoản Zalo hoặc tài khoản đăng nhập bằng SĐT (isRealUser; AuthService.grantWelcomeVoucher); Email và Google (qua email) không nhận.
  // Lời hứa chỉ hiện khi cách đang đứng đầu trang là một trong hai, và vẫn chờ cờ máy chủ loginZaloFirst để Trang chủ và thanh toán cùng một tín hiệu.
  const benefit =
    welcome && welcome.amount > 0
      ? zaloFirst
        ? 'Đăng nhập Zalo để nhận ưu đãi thành viên.'
        : phoneFirst
          ? 'Đăng nhập bằng số điện thoại để nhận ưu đãi thành viên.'
          : null
      : null;
  const miniAppUrl = miniAppLink(returnTo);
  const loginTracked = useRef(false);

  const qc = useQueryClient();
  const leftLogin = useLeftLogin();
  const carrying = useRef(false);
  useEffect(() => {
    if (status !== 'authenticated' || carrying.current) return;
    const leave = () => router.replace(returnTo ?? '/');
    // Đăng nhập xong ở tab khác (Zalo mở tab mới): lựa chọn còn ở tab này, không mang theo thì trang thanh toán tính cả giỏ.
    if (!toCheckout || !recallGuestPick()) return leave();
    carrying.current = true;
    const leaveIfHere = () => {
      if (!leftLogin()) leave();
    };
    void import('@/lib/guest-cart/after-login').then((m) => m.carrySelectionFromOtherTab(qc)).then(leaveIfHere, leaveIfHere);
  }, [status, router, returnTo, toCheckout, leftLogin, qc]);

  // Khách thanh toán cả giỏ: ghi lại các món đang thấy trước khi đăng nhập, vì giỏ tài khoản có thể còn món cũ khách đã quên.
  const phase = useAuthPhase();
  useEffect(() => {
    if (phase !== 'guest' || !toCheckout || recallGuestSelection()) return;
    // Giỏ khách đang tắt thì không món nào được chuyển sang tài khoản.
    if (cfgQ.data && !guestCartOn(cfgQ.data)) return clearGuestSelection();
    const all = readGuestCart();
    const map = readUnpicked();
    const seen = all.filter((l) => !isUnpicked(map, guestToken(l), l.quantity)).map((l) => l.variationId);
    // Có món đã bỏ chọn ở giỏ thì chỉ phần còn lại đi theo khách sang tài khoản.
    if (seen.length < all.length) rememberGuestSelection(seen);
    else if (seen.length > 0) rememberGuestSelection(null, seen);
  }, [phase, toCheckout, cfgQ.data]);

  const noteUnfinished = useCallback(() => {
    const a = pendingZaloLogin();
    // Dùng nơi quay lại của lượt dở, có thể ở một tab khác với tab đã bấm, thì món đã chọn phải đi cùng.
    if (a && (a.picked || a.seen) && askedReturn === null && recallGuestSelection() === undefined) rememberGuestSelection(a.picked ?? null, a.seen);
    setUnfinished(a);
    if (a && markZaloBackSeen(a.state)) trackZaloLogin('back', { link: false, to: a.to });
  }, [askedReturn]);
  useEffect(noteUnfinished, [noteUnfinished]);

  useEffect(() => {
    if (!zaloOk) return;
    let live = true;
    // Không tính được (trình duyệt cũ): nút thường vẫn chạy và báo lỗi khi khách bấm.
    createZaloOAuthRequest().then((r) => live && setZaloReq(r), () => live && setZaloReq(null));
    return () => {
      live = false;
    };
  }, [zaloOk, zaloTurn]);

  // Khách bấm lùi từ trang Zalo/Google về: trình duyệt dựng lại trang từ bộ nhớ đệm, nút không được kẹt ở "Đang chuyển…".
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setRedirecting(null);
      setSlow(null);
      setZaloTurn((n) => n + 1);
      noteUnfinished();
    };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, [noteUnfinished]);

  // Vẫn còn ở đây sau 5 giây: trang kia mở chậm, hoặc Zalo đã mở ở ứng dụng và trả khách về tab khác. Báo và cho bấm lại.
  useEffect(() => {
    if (redirecting === null || slow !== null) return;
    const t = setTimeout(() => {
      setSlow(redirecting);
      if (redirecting !== 'zalo') return;
      setZaloStuck(true);
      setZaloTurn((n) => n + 1);
    }, LOGIN_SLOW_MS);
    return () => clearTimeout(t);
  }, [redirecting, slow]);

  const trackStart = () => {
    if (loginTracked.current) return;
    loginTracked.current = true;
    trackPurchase('login_started', { from: routeTemplate(returnTo ?? '/') });
  };

  // Ghi (hoặc xoá) nơi quay lại trước khi rời trang: trang nhận mã đọc lại sau vòng chuyển hướng Zalo/Google.
  const beforeLeave = (provider: Exclude<Redirecting, null>) => {
    trackStart();
    setError(null);
    setSlow(null);
    setRedirecting(provider);
    rememberReturnTo(returnTo);
  };
  const leaveFailed = (provider: Exclude<Redirecting, null>, e: unknown) => {
    console.error(`[dang-nhap] không bắt đầu được đăng nhập ${provider}`, e);
    setError(loginFailureMessage(e));
    setRedirecting(null);
  };
  const leaveFor = async (provider: Exclude<Redirecting, null>, go: () => void | Promise<void>) => {
    beforeLeave(provider);
    try {
      await go();
    } catch (e) {
      leaveFailed(provider, e);
    }
  };
  const onZaloLink = (e: MouseEvent<HTMLAnchorElement>, req: ZaloOAuthRequest) => {
    if (busy) return e.preventDefault();
    beforeLeave('zalo');
    try {
      if (!openZaloLogin(req)) e.preventDefault();
    } catch (err) {
      e.preventDefault();
      leaveFailed('zalo', err);
    }
  };
  const zaloButton = (label: string, className: string) => {
    const text = busy && redirecting === 'zalo' ? 'Đang chuyển tới Zalo…' : label;
    if (!zaloReq) {
      return (
        <button type="button" onClick={() => void leaveFor('zalo', startZaloLogin)} disabled={busy} className={className}>
          {text}
        </button>
      );
    }
    // Lượt chỉ được ghi khi bấm thường, nên menu nhấn giữ (mở ở tab mới, chép địa chỉ) và chuột giữa bị tắt: địa chỉ mở lối đó quay về sẽ không đăng nhập được.
    return (
      <a
        href={zaloReq.url}
        role="button"
        aria-disabled={busy || undefined}
        onClick={(e) => onZaloLink(e, zaloReq)}
        onKeyDown={(e) => {
          if (e.key !== ' ') return;
          e.preventDefault();
          e.currentTarget.click();
        }}
        onContextMenu={(e) => e.preventDefault()}
        onAuxClick={(e) => e.preventDefault()}
        className={`${className} [-webkit-touch-callout:none]`}
      >
        {text}
      </a>
    );
  };

  const onEmailLoggedIn = () => trackPurchase('login_completed', { from: routeTemplate(returnTo ?? '/') });

  // Một nút chính: Email khi có, không thì Zalo, không nữa thì Google.
  const zaloClass = emailOn || zaloDown ? ui.btnSecondary : ui.btnPrimary;
  // Lượt Zalo chưa xong: lời báo mang nút "Thử lại" thay cho nút Zalo thường, để trang luôn chỉ có một nút Zalo.
  const zaloRetry = zaloOk && (unfinished !== null || zaloStuck);
  const zaloShown = zaloOk && !zaloRetry;
  const googleClass = emailOn || zaloOn ? ui.btnSecondary : ui.btnPrimary;

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-6 py-10 text-center">
      {/* Máy 2x tải bản 320px, máy 3x bản 480px (next/image không sinh srcset vì `images.unoptimized`). Không `priority`: thẻ preload chỉ trỏ được một
          bản nên máy 3x sẽ tải cả hai; ảnh có sẵn trong HTML đầu nên vẫn được tải sớm. */}
      <picture className="contents">
        <source srcSet={`${tubuLogo2x.src} 2x, ${tubuLogo3x.src} 3x`} />
        <Image src={tubuLogo2x} alt="Tubu Tree" width={160} height={58} loading="eager" fetchPriority="high" className="h-[58px] w-[160px] object-contain" />
      </picture>
      <h1 className="mt-5 font-display text-2xl font-semibold text-forest-800">Đăng nhập</h1>
      <p className="mt-2 text-stone-700">{(!unavailable && reason) || 'Mua sắm, tích Điểm Xanh và theo dõi đơn hàng.'}</p>
      {benefit && (
        <p data-testid="login-benefit" className="mt-3 rounded-control bg-forest-50 px-3 py-2 text-sm font-medium text-forest-800">
          {benefit}
        </p>
      )}
      <GuestBuyButton returnTo={returnTo} config={cfg} />

      {unavailable ? (
        <>
          {(miniLive || !(cfg?.webGuestCheckoutEnabled === true && cfg.orderingPaused)) && (
            <p role="status" className="mt-6 text-sm font-medium text-stone-800">
              {miniLive
                ? 'Đăng nhập trên web đang tạm ngưng. Bạn vẫn mua sắm được trong Tubu Tree trên Zalo.'
                : cfg?.webGuestCheckoutEnabled === true
                  ? 'Đăng nhập trên web đang tạm ngưng. Bạn vẫn đặt hàng được mà không cần đăng nhập.'
                  : 'Đăng nhập trên web đang tạm ngưng. Bạn thử lại sau ít phút nhé.'}
            </p>
          )}
          {miniLive && (
            <>
              <a href={miniAppUrl} className={`${ui.btnPrimary} mt-4 w-full`}>
                Mở Tubu Tree trên Zalo
              </a>
              <div className="mt-5 hidden flex-col items-center gap-2 md:flex" data-testid="login-qr">
                <QrCode value={miniAppUrl} size={160} alt="Mã QR mở Tubu Tree trên Zalo" />
                <p className="text-xs text-stone-600">Hoặc quét mã này bằng Zalo trên điện thoại.</p>
              </div>
            </>
          )}
          <p className="mt-4 text-xs text-stone-600">Cần hỗ trợ đặt hàng? Gọi hotline {formatPhoneDisplay(support.hotline)}.</p>
        </>
      ) : (
        <>
          {zaloPending && (emailOn || phoneFirst) && (
            <p role="status" data-testid="zalo-unavailable" className="mt-5 w-full rounded-control bg-info-bg px-3 py-2 text-left text-sm font-medium text-info-fg">
              {phoneFirst ? ZALO_UNAVAILABLE_NOTICE_PHONE : ZALO_UNAVAILABLE_NOTICE}
            </p>
          )}
          {zaloNoApp && (
            <div className="mt-5 w-full">
              <ZaloNoAppNotice via={via} path={loginHref(returnTo)} others={emailOn || googleOn || phoneOn} />
            </div>
          )}
          {zaloRetry && (
            <div data-testid="zalo-retry" className="mt-5 flex w-full flex-col gap-3 rounded-card bg-info-bg p-3 text-left">
              <p role="status" className="text-sm font-medium text-info-fg">
                {zaloStuck ? 'Zalo mở hơi lâu.' : 'Đăng nhập Zalo chưa xong.'}{' '}
                {emailOn || googleOn ? 'Bạn bấm Thử lại hoặc chọn cách khác bên dưới.' : 'Bạn bấm Thử lại nhé.'}
              </p>
              {zaloButton('Thử lại', `${ui.btnPrimary} w-full`)}
              <ZaloAppHint via={via} retry />
            </div>
          )}
          {slow === 'google' && (
            <p role="status" className="mt-5 w-full rounded-control bg-info-bg px-3 py-2 text-left text-sm font-medium text-info-fg">
              Google mở hơi lâu. Bạn bấm lại hoặc chọn cách khác nhé.
            </p>
          )}
          {(zaloFirst || phoneFirst) && (
            <div className="mt-8 flex w-full flex-col gap-3">
              {zaloFirst && !zaloRetry && (
                <>
                  {zaloButton('Đăng nhập với Zalo', `${zaloNoApp && emailOn ? ui.btnSecondary : ui.btnPrimary} w-full`)}
                  <ZaloAppHint via={via} privateNote />
                </>
              )}
              {phoneOn && (
                <div className="w-full rounded-card border border-stone-200 p-3">
                  <PhoneLoginForm onStart={trackStart} onLoggedIn={onEmailLoggedIn} onUseEmail={emailOn ? switchToEmail : undefined} captchaSiteKey={cfg?.turnstileSiteKey ?? null} />
                </div>
              )}
              {emailOn &&
                (emailOpen || zaloNoApp ? (
                  <div className="mt-2 w-full">
                    <EmailLoginForm onStart={trackStart} onLoggedIn={onEmailLoggedIn} captchaSiteKey={cfg?.turnstileSiteKey ?? null} focusSignal={emailFocus} />
                  </div>
                ) : (
                  <button type="button" onClick={() => setEmailOpen(true)} className={`${INLINE_LINK} self-center`}>
                    Dùng email
                  </button>
                ))}
              {phoneFirst && zaloShown && zaloButton('Thử đăng nhập Zalo', `${INLINE_LINK} self-center`)}
              {googleOn && (
                <button type="button" onClick={() => void leaveFor('google', startGoogleLogin)} disabled={busy} className={`${INLINE_LINK} self-center`}>
                  {busy && redirecting === 'google' ? 'Đang chuyển tới Google…' : 'Dùng Google'}
                </button>
              )}
            </div>
          )}
          {!zaloFirst && !phoneFirst && emailOn && (
            <div className="mt-6 w-full">
              <EmailLoginForm onStart={trackStart} onLoggedIn={onEmailLoggedIn} captchaSiteKey={cfg?.turnstileSiteKey ?? null} />
            </div>
          )}
          {!zaloFirst && !phoneFirst && (zaloShown || googleOn) && (
            <>
              {emailOn && (
                <div className="mt-5 flex w-full items-center gap-3 text-xs text-stone-600">
                  <span aria-hidden="true" className="h-px flex-1 bg-stone-200" />
                  hoặc
                  <span aria-hidden="true" className="h-px flex-1 bg-stone-200" />
                </div>
              )}
              <div className={`${emailOn ? 'mt-4' : 'mt-8'} flex w-full flex-col gap-3`}>
                {zaloShown && (
                  <>
                    {zaloButton('Đăng nhập với Zalo', `${zaloClass} w-full`)}
                    <ZaloAppHint via={via} privateNote />
                  </>
                )}
                {googleOn && (
                  <button type="button" onClick={() => void leaveFor('google', startGoogleLogin)} disabled={busy} className={`${googleClass} w-full`}>
                    {busy && redirecting === 'google' ? 'Đang chuyển tới Google…' : 'Đăng nhập với Google'}
                  </button>
                )}
              </div>
            </>
          )}


          {error && (
            <p role="alert" className={`mt-4 ${ui.error}`}>
              {error}
            </p>
          )}

          <div className="mt-3">
            {/* Mini App chưa phát hành (bản thử) nên khi Zalo đang chờ duyệt, khách ngoài danh sách thử cũng không mở được: không đưa vào ngõ cụt thứ hai. */}
            {!zaloDown && miniLive && (
              <p className="text-xs text-stone-600">
                Đã dùng Tubu Tree trên Zalo?{' '}
                <a href={miniAppUrl} className={SENTENCE_LINK}>
                  Mở trên Zalo
                </a>
              </p>
            )}
            <p className="text-xs text-stone-600">
              Bằng việc đăng nhập, bạn đồng ý với{' '}
              <Link href="/chinh-sach/dieu-khoan" className={SENTENCE_LINK}>
                Điều khoản
              </Link>{' '}
              và{' '}
              <Link href="/chinh-sach/bao-mat" className={SENTENCE_LINK}>
                Chính sách bảo mật
              </Link>
              .
            </p>
          </div>
        </>
      )}

      {unavailable && (
        <Link href="/" className={`${ui.backLink} mt-1 text-stone-600 hover:text-stone-900`}>
          Tiếp tục xem sản phẩm
        </Link>
      )}
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginSkeleton />}>
      <LoginInner />
    </Suspense>
  );
}
