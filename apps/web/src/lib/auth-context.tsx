'use client';

import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AuthContext } from './auth-context-ref';
import { useQueryClient } from '@tanstack/react-query';
import { dropForeignHomeHints } from '@tubutree/app-core/home-layout';
import {
  apiFetch,
  setAccessToken,
  hasSessionMarker,
  setSessionMarker,
  clearSessionMarker,
  restoreSession,
  writeWebCookie,
  apiPageUrl,
} from './client-api';
import { HOME_HINT_COOKIE, SESSION_COOKIE } from './home-restore-hint';
import { clearSavedInvoices } from './saved-invoice';
import { clearRecentCustomers } from '@/components/affiliate/recent-customers';
import { clearFlowerDraft } from '@/components/flower/flower-draft';
import { clearCheckoutNotes } from '@tubutree/app-core/commerce/checkout-draft';
import { clearWizardStorage } from './recycle-wizard';
import { clearCtvTouched } from './storefront-context';
import { readFirstTouchCookie } from './entry-source';
import { clearAdminSearches, scopeAdminSearchesToUser } from './admin-url-filters';
import { forgetRecentSearchesOfSignedOutUser, scopeRecentSearchesToUser } from './recent-searches';
import { browserStorage } from './recently-viewed';
import { readGuestCart } from './guest-cart/store';
import { clearGuestDraft } from './guest-checkout/draft';
import { forgetRecipient, readSavedRecipient } from './guest-checkout/saved-recipient';
import { clearCheckoutSelection, recallGuestSelection, recallSeenGuestCart } from './checkout-selection';
import { peekReturnTo, rememberReturnTo } from './return-to';
import { saveZaloAttempt, settleZaloAttempts, takeZaloAttempt, type ZaloAttempt } from './zalo-oauth-attempt';
import { createZaloOAuthRequest, ZALO_APP_ID, type ZaloOAuthRequest } from './zalo-oauth-request';
import { exchangeWhenApiIsBack } from './zalo-exchange-retry';
import { flushWithBeacon } from './analytics';
import { trackZaloLogin } from './zalo-login-track';
import { clearZaloLinkIntent, markZaloLinkIntent, ZALO_LINK_SIGNED_OUT } from './zalo-link-intent';
import type { PhoneLinkOutcome, PhoneLinkVerifyBody } from '@tubutree/app-core/api/phone-otp';

/** LINKED: vừa gắn. ALREADY_LINKED: tài khoản đã có Zalo từ trước (tải lại trang nhận mã, hai tab). */
export type ZaloLinkOutcome = 'LINKED' | 'ALREADY_LINKED';

export interface WebUser {
  id: string;
  fullName: string | null;
  email?: string | null;
  avatarUrl: string | null;
  role: string;
  pointsBalance: number;
  /** Lô Điểm Xanh quy đổi từ xu cũ (không hết hạn). Phiên cũ chưa có field → coi là 0. */
  pointsConvertedBalance?: number;
  walletBalance: number;
  referralCode: string;
  /** Hạng thành viên: null khi chưa có hạng; thiếu ở phiên cũ. */
  tierId?: string | null;
}

interface LoginResponse {
  accessToken: string;
  /** Rỗng với web: refresh token đi bằng cookie HttpOnly, JS không được thấy nó. */
  refreshToken: string;
  user: WebUser;
}

export interface AuthState {
  user: WebUser | null;
  status: 'idle' | 'loading' | 'authenticated';
  /**
   * false cho tới khi lượt khôi phục phiên lúc mở trang chạy xong.
   *
   * `status` khởi tạo là 'idle' và chỉ chuyển sang 'loading' TRONG useEffect, nên lần render đầu
   * tiên luôn là 'idle' — trang nào coi 'idle' = "chưa đăng nhập" sẽ chớp màn "Cần đăng nhập"
   * trước khi vào được. Không thể khởi tạo theo cờ phiên trong localStorage vì render phía
   * server không đọc được localStorage (lệch hydrate).
   */
  initialized: boolean;
  /**
   * true khi cờ phiên còn nhưng lượt khôi phục phiên hết lần thử vì mất mạng/API tạm lỗi (không phải phiên chết).
   * Khách vẫn đang đăng nhập: trang phải nói "không kết nối được" kèm nút thử lại, không hiện lời mời đăng nhập.
   */
  sessionUnavailable: boolean;
  /** Kèm `sessionUnavailable`: lỗi tạm là do bị giới hạn tốc độ (429), không phải mất mạng; trang nói đúng lý do. */
  sessionRateLimited: boolean;
  /** Thử khôi phục phiên lại ngay (nút "Thử lại"); ngoài ra tự thử khi có mạng/quay lại tab. */
  retrySession: () => Promise<void>;
  /**
   * false khi bản build này không có NEXT_PUBLIC_ZALO_APP_ID: nút "Đăng nhập với Zalo" không thể hoạt động,
   * trang đăng nhập phải nói thẳng thay vì để khách bấm rồi gặp lỗi kỹ thuật.
   */
  zaloLoginConfigured: boolean;
  startZaloLogin: () => Promise<void>;
  /**
   * Khách chạm vào liên kết Zalo đã tính sẵn (`createZaloOAuthRequest`): ghi lượt, đồng bộ trong cú chạm, rồi để chính liên kết đưa đi.
   * false: chạm đúp, người gọi chặn liên kết. Ném lỗi (lời cho khách) khi mất mạng hoặc trình duyệt không cho lưu.
   */
  openZaloLogin: (req: ZaloOAuthRequest) => boolean;
  handleCallback: (code: string, state: string | null) => Promise<void>;
  /** Tài khoản Email bấm "Xác minh bằng Zalo": đi vòng Zalo OAuth như đăng nhập, xong quay lại `returnTo`. */
  startZaloLink: (returnTo: string) => Promise<void>;
  /** Trang callback ở lượt gắn: đổi `code` lấy Zalo ID gắn vào tài khoản đang đăng nhập (POST /auth/link-zalo). */
  completeZaloLink: (code: string, state: string | null) => Promise<ZaloLinkOutcome>;
  /** Gắn số vừa nhận mã vào tài khoản đang đăng nhập (POST /auth/phone-link/verify, tubu-r60): giữ phiên, nhận cặp token mới. */
  linkPhoneWithOtp: (phone: string, code: string) => Promise<PhoneLinkOutcome>;
  /** Đổi mã 6 số gửi qua email lấy phiên đăng nhập: cùng token và cookie như đăng nhập Zalo. */
  loginWithEmailOtp: (email: string, code: string) => Promise<void>;
  /** Đăng nhập bằng mã 6 số gửi qua Zalo tới số điện thoại (cờ phía máy chủ, mặc định tắt). `phone` là số API đã chuẩn hoá. */
  loginWithPhoneOtp: (phone: string, code: string) => Promise<void>;
  /** Rời sang trang chọn tài khoản Google; API giữ state + PKCE trong cookie HttpOnly của lượt này. */
  startGoogleLogin: () => void;
  /** Trang /dang-nhap/google đổi `code` + `state` Google gửi về lấy phiên đăng nhập. */
  completeGoogleLogin: (code: string, state: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Cập nhật phần hồ sơ đã lưu thành công (vd đổi tên) để thanh đầu trang đổi theo ngay, không chờ đăng nhập lại. */
  updateProfile: (patch: Partial<Pick<WebUser, 'fullName' | 'avatarUrl'>>) => void;
}


/** Trong khoảng này một cú chạm thứ hai không mở thêm trang Zalo; dài hơn thì khách được bấm lại (trang Zalo không mở nổi). */
const ZALO_REOPEN_MS = 4_000;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<WebUser | null>(null);
  const [status, setStatus] = useState<AuthState['status']>('idle');
  const [initialized, setInitialized] = useState(false);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [sessionRateLimited, setSessionRateLimited] = useState(false);

  // Khôi phục phiên từ cookie refresh (HttpOnly, do BE set). Cờ `tubu_web_session` trong
  // localStorage chỉ để biết CÓ ĐÁNG gọi hay không — khách vãng lai không tốn một lượt 401.
  // Lỗi tạm (mất mạng, API khởi động lại, 429) được thử lại vài lần và KHÔNG xoá cờ; chỉ 400/401/403
  // mới coi là phiên chết (client-api.ts xoá cờ). Lỗi tạm đánh dấu `sessionUnavailable` để trang không
  // coi khách đang đăng nhập là khách vãng lai.
  const restore = useCallback(async () => {
    const out = await restoreSession();
    if (out.kind === 'ok') {
      // Đồng bộ, TRƯỚC setUser: tab Quản trị dựng cùng lượt render với tài khoản mới và đọc chuỗi tìm đã giữ; chuỗi của người khác phải đã sạch.
      scopeAdminSearchesToUser((out.data as LoginResponse).user.id);
      setUser((out.data as LoginResponse).user);
      setStatus('authenticated');
      setSessionUnavailable(false);
      setSessionRateLimited(false);
    } else {
      setStatus('idle');
      setSessionUnavailable(out.kind === 'transient');
      setSessionRateLimited(out.kind === 'transient' && !!out.rateLimited);
    }
  }, []);

  // Đăng nhập/khôi phục ra tài khoản khác với người dùng máy này lần trước: bỏ gợi ý khung chờ Trang chủ của người đó, cả cookie,
  // để lần mở sau không dựng khung theo loại khách của họ.
  const userId = user?.id;
  useEffect(() => {
    if (userId && dropForeignHomeHints(browserStorage(), userId)) writeWebCookie(HOME_HINT_COOKIE, null);
    // Phiên hết hạn rồi tài khoản khác đăng nhập không đi qua logout(): lịch sử tìm của người trước cũng phải sạch.
    if (userId) {
      scopeRecentSearchesToUser(userId);
      scopeAdminSearchesToUser(userId);
    }
    // Phiên hết hạn (không còn tài khoản, không phải lỗi mạng) thì khách vãng lai kế tiếp không được thấy lịch sử của người trước.
    else if (initialized && status === 'idle' && !sessionUnavailable) {
      forgetRecentSearchesOfSignedOutUser();
      clearAdminSearches();
    }
  }, [userId, initialized, status, sessionUnavailable]);

  const retrySession = useCallback(async () => {
    if (!hasSessionMarker()) {
      setSessionUnavailable(false);
      setSessionRateLimited(false);
      return;
    }
    await restore();
  }, [restore]);

  useEffect(() => {
    // Đọc là đủ để bản người nhận quá 90 ngày bị xoá khỏi máy.
    readSavedRecipient();
  }, []);

  useEffect(() => {
    if (!hasSessionMarker()) {
      // Cookie phiên và gợi ý bố cục còn sót (cờ localStorage đã mất) làm server dựng khung chờ cho một khách không còn phiên.
      writeWebCookie(SESSION_COOKIE, null);
      writeWebCookie(HOME_HINT_COOKIE, null);
      setStatus('idle');
      setInitialized(true);
      return;
    }
    setStatus('loading');
    void restore().finally(() => setInitialized(true));
  }, [restore]);

  // Mở trang lúc mất mạng: cờ phiên còn nhưng chưa vào được — có mạng lại hoặc quay lại tab thì thử tiếp.
  useEffect(() => {
    if (!initialized || status !== 'idle' || user) return;
    const retry = () => {
      if (document.visibilityState === 'visible' && hasSessionMarker()) void restore();
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [initialized, status, user, restore]);

  const zaloOpenedAt = useRef(0);
  const offlineWarned = useRef(false);
  const leaveForZalo = useCallback((req: ZaloOAuthRequest, link: string | null): boolean => {
    if (Date.now() - zaloOpenedAt.current < ZALO_REOPEN_MS) return false;
    // Chỉ nhắc một lần: vài WebView báo mất mạng dù đang có, chặn mãi thì khách ở đó không bao giờ đăng nhập được.
    if (navigator.onLine === false && !offlineWarned.current) {
      offlineWarned.current = true;
      throw new Error('Máy đang mất mạng. Bạn kiểm tra kết nối rồi bấm lại nhé.');
    }
    offlineWarned.current = false;
    if (!saveZaloAttempt({ state: req.state, verifier: req.verifier, to: peekReturnTo(), link, ...(link === null ? { picked: recallGuestSelection(), seen: recallSeenGuestCart() } : {}) })) {
      throw new Error('Trình duyệt đang chặn lưu dữ liệu nên chưa đăng nhập bằng Zalo được. Bạn chọn cách đăng nhập khác nhé.');
    }
    zaloOpenedAt.current = Date.now();
    // Đã rời trang: khách bấm lùi về (trang dựng lại từ bộ nhớ đệm) thì bấm được ngay, không vướng khoảng chặn chạm đúp.
    window.addEventListener('pagehide', () => (zaloOpenedAt.current = 0), { once: true });
    trackZaloLogin('start', { link: link !== null, to: peekReturnTo() });
    // Gửi ngay: máy có thể nhảy sang app Zalo rồi dọn trình duyệt chạy nền trước khi trang kịp có `pagehide`.
    flushWithBeacon();
    return true;
  }, []);

  const goToZaloOAuth = useCallback(async (link: string | null) => {
    const req = await createZaloOAuthRequest();
    if (leaveForZalo(req, link)) window.location.href = req.url;
  }, [leaveForZalo]);

  const startZaloLogin = useCallback(async () => {
    clearZaloLinkIntent();
    await goToZaloOAuth(null);
  }, [goToZaloOAuth]);

  const openZaloLogin = useCallback((req: ZaloOAuthRequest) => {
    clearZaloLinkIntent();
    return leaveForZalo(req, null);
  }, [leaveForZalo]);

  const startZaloLink = useCallback(
    async (returnTo: string) => {
      if (!user) throw new Error(ZALO_LINK_SIGNED_OUT);
      rememberReturnTo(returnTo);
      markZaloLinkIntent(user.id);
      await goToZaloOAuth(user.id);
    },
    [goToZaloOAuth, user],
  );

  // Mọi cách đăng nhập (Zalo, Email, Google) kết thúc giống nhau: API trả cùng cặp token, refresh đi bằng cookie HttpOnly.
  const exchangeForSession = useCallback(async (path: string, body: Record<string, unknown>, zaloAttempt?: ZaloAttempt) => {
    setStatus('loading');
    try {
      const send = () =>
        apiFetch<LoginResponse>(path, {
          method: 'POST',
          // Nguồn chạm đầu (cookie 30 ngày): API chỉ ghi khi đây là lần tạo tài khoản, không bao giờ ghi đè.
          body: { ...body, firstTouch: readFirstTouchCookie() },
          auth: false,
        });
      const res = await (zaloAttempt ? exchangeWhenApiIsBack(zaloAttempt, send) : send());
      setAccessToken(res.accessToken);
      setSessionMarker();
      settleZaloAttempts();
      // Trước khi báo đã đăng nhập: trang giỏ mở ra sau đó tải giỏ tài khoản đã có đủ món khách chọn lúc chưa đăng nhập.
      // Tải mã gộp chỉ khi giỏ khách có món (giữ gói đầu của mọi trang nhỏ); gộp hỏng không được chặn đăng nhập.
      if (readGuestCart().length > 0) {
        await import('./guest-cart/after-login').then((m) => m.mergeGuestCartAfterLogin(qc)).catch(() => undefined);
      }
      scopeAdminSearchesToUser(res.user.id);
      setUser(res.user);
      setStatus('authenticated');
      setSessionUnavailable(false);
      setSessionRateLimited(false);
    } catch (e) {
      // Không để `status` kẹt ở 'loading' khi trao đổi code thất bại — các trang khác
      // (giỏ hàng, thanh toán, admin) coi 'loading' là "đang kiểm tra phiên" nên sẽ
      // hiện loading vô hạn thay vì màn hình "cần đăng nhập".
      setStatus('idle');
      throw e;
    }
  }, [qc]);

  const handleCallback = useCallback(async (code: string, state: string | null) => {
    const attempt = takeZaloAttempt(state);
    if (!attempt || attempt.link !== null) {
      // Chỉ gỡ 'loading' (nếu không các trang khác chờ mãi); phiên đang có vẫn giữ nguyên.
      setStatus((s) => (s === 'loading' ? 'idle' : s));
      throw new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Đăng nhập lại để tiếp tục.');
    }
    await exchangeForSession('/auth/zalo-oauth', { code, codeVerifier: attempt.verifier }, attempt);
  }, [exchangeForSession]);

  // Giữ nguyên phiên đang có (không qua 'loading'): khách vẫn là chính tài khoản Email đó, chỉ nhận cặp token mới mang Zalo ID.
  const completeZaloLink = useCallback(async (code: string, state: string | null): Promise<ZaloLinkOutcome> => {
    const attempt = takeZaloAttempt(state);
    if (!attempt || attempt.link === null) {
      throw new Error('Phiên xác minh không hợp lệ hoặc đã hết hạn. Bạn bấm "Xác minh bằng Zalo" lại nhé.');
    }
    const res = await exchangeWhenApiIsBack(attempt, () =>
      apiFetch<LoginResponse & { zaloLink: ZaloLinkOutcome }>('/auth/link-zalo', {
        method: 'POST',
        body: { code, codeVerifier: attempt.verifier },
      }),
    );
    setAccessToken(res.accessToken);
    setSessionMarker();
    settleZaloAttempts();
    scopeAdminSearchesToUser(res.user.id);
    setUser(res.user);
    // Hồ sơ, voucher chào mừng, Điểm Xanh, nhiệm vụ tuần đều đổi theo tài khoản vừa thành user thật.
    void qc.invalidateQueries();
    return res.zaloLink;
  }, [qc]);

  // Như completeZaloLink: vẫn là tài khoản đó, chỉ đổi token; hồ sơ, Kho quà, voucher chào mừng đổi theo số vừa gắn.
  const linkPhoneWithOtp = useCallback(async (phone: string, code: string): Promise<PhoneLinkOutcome> => {
    const body: PhoneLinkVerifyBody = { phone, code };
    const res = await apiFetch<LoginResponse & { phoneLink: PhoneLinkOutcome }>('/auth/phone-link/verify', { method: 'POST', body });
    setAccessToken(res.accessToken);
    setSessionMarker();
    scopeAdminSearchesToUser(res.user.id);
    setUser(res.user);
    void qc.invalidateQueries();
    return res.phoneLink;
  }, [qc]);

  const loginWithPhoneOtp = useCallback(
    (phone: string, code: string) => exchangeForSession('/auth/phone-otp/verify', { phone, code }),
    [exchangeForSession],
  );

  const loginWithEmailOtp = useCallback(
    (email: string, code: string) => exchangeForSession('/auth/email-otp/verify', { email, code }),
    [exchangeForSession],
  );

  const startGoogleLogin = useCallback(() => {
    const redirectUri = `${window.location.origin}/dang-nhap/google`;
    window.location.href = apiPageUrl(`/auth/google/start?redirect_uri=${encodeURIComponent(redirectUri)}`);
  }, []);

  const completeGoogleLogin = useCallback(
    (code: string, state: string) => exchangeForSession('/auth/google/callback', { code, state }),
    [exchangeForSession],
  );

  const logout = useCallback(async () => {
    // Gọi kể cả khi không thấy cờ: cookie thật có thể còn sống (cờ bị xoá nhầm/hết hạn lệch),
    // và chỉ BE mới thu hồi được token trong DB.
    await apiFetch('/auth/logout', { method: 'POST', body: {}, auth: false }).catch(() => {});
    setAccessToken(null);
    clearSessionMarker();
    setUser(null);
    setStatus('idle');
    setSessionUnavailable(false);
    setSessionRateLimited(false);
    qc.clear(); // xoá cache giỏ/đơn để không hiện dữ liệu user cũ
    clearSavedInvoices();
    clearRecentCustomers();
    forgetRecipient();
    clearCheckoutSelection();
    clearGuestDraft();
    clearFlowerDraft();
    try {
      clearCheckoutNotes(window.sessionStorage);
    } catch {
      /* trình duyệt chặn: không có gì để xoá */
    }
    clearWizardStorage();
    clearCtvTouched();
    forgetRecentSearchesOfSignedOutUser();
    clearAdminSearches();
  }, [qc]);

  const updateProfile = useCallback((patch: Partial<Pick<WebUser, 'fullName' | 'avatarUrl'>>) => {
    setUser((u) => (u ? { ...u, ...patch } : u));
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        status,
        initialized,
        sessionUnavailable,
        sessionRateLimited,
        retrySession,
        zaloLoginConfigured: !!ZALO_APP_ID,
        startZaloLogin,
        openZaloLogin,
        handleCallback,
        startZaloLink,
        completeZaloLink,
        loginWithEmailOtp,
        loginWithPhoneOtp,
        linkPhoneWithOtp,
        startGoogleLogin,
        completeGoogleLogin,
        logout,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/** Như useAuth nhưng trả null khi không có AuthProvider (thành phần dùng chung được dựng riêng trong test). */
export function useOptionalAuth(): AuthState | null {
  return useContext(AuthContext);
}

/** Vai trò của người đang đăng nhập, hoặc undefined khi chưa có AuthProvider (vd ô chọn dùng trong test riêng lẻ). */
export function useViewerRole(): string | undefined {
  return useContext(AuthContext)?.user?.role;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
