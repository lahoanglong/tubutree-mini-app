// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { takeZaloLinkResult, zaloVerifyCopy } from '@/lib/zalo-link';
import { ApiError, NetworkError } from '@/lib/client-api';
import { ZALO_UNAVAILABLE_NOTICE, ZALO_UNAVAILABLE_NOTICE_PHONE } from '@/lib/login-errors';
import { rememberZaloUnavailable, zaloUnavailableRemembered } from '@/lib/zalo-unavailable';
import { ui } from '@/lib/guest-ui';
import { pendingZaloLogin, saveZaloAttempt, takeZaloAttempt } from '@/lib/zalo-oauth-attempt';
import { recallCheckoutSelection, recallGuestPick, recallGuestSelection, rememberGuestSelection } from '@/lib/checkout-selection';
import { addGuestLine } from '@/lib/guest-cart/store';

// BUYERWEB-15 (quay lại đúng trang sau đăng nhập), BUYERWEB-19 (lỗi thân thiện), BUYERWEB-4 (thiếu App ID).

const mocks = vi.hoisted(() => ({
  auth: {
    status: 'idle' as string,
    initialized: true,
    zaloLoginConfigured: true,
    user: null as { id: string } | null,
    startZaloLogin: vi.fn(),
    handleCallback: vi.fn(),
    completeZaloLink: vi.fn(),
    startGoogleLogin: vi.fn(),
    completeGoogleLogin: vi.fn(),
    loginWithEmailOtp: vi.fn(),
  },
  search: new URLSearchParams(),
  replace: vi.fn(),
  config: vi.fn(),
  apiFetch: vi.fn(),
  track: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/client-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/client-api')>()),
  apiFetch: (...a: unknown[]) => mocks.apiFetch(...a),
}));
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  trackPurchase: (...a: unknown[]) => mocks.track(...a),
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.config(...a) } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getPublicSupport: async () => ({ hotline: '1900 1234', email: 'a@b.vn' }),
}));

import LoginPage from './page';
import { LoginSkeleton } from './login-skeleton';
import { ServerLoginConfigProvider, type LoginConfig } from './server-login-config';
import CallbackPage from './callback/page';
import GooglePage from './google/page';
import { LEFT_CLICK_TTL_MS } from './use-left-login';

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};

/** Thứ tự mới: Email là liên kết phụ cuối; test luồng Email mở form trước. */
const openEmail = async (c: HTMLElement) => {
  const link = byText(c, 'button', 'Dùng email');
  if (link) click(link);
  await flush();
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  mocks.auth.status = 'idle';
  mocks.auth.zaloLoginConfigured = true;
  mocks.auth.startZaloLogin.mockReset().mockResolvedValue(undefined);
  mocks.auth.handleCallback.mockReset().mockResolvedValue(undefined);
  mocks.auth.initialized = true;
  mocks.auth.user = null;
  mocks.auth.completeZaloLink.mockReset().mockResolvedValue('LINKED');
  mocks.auth.startGoogleLogin.mockReset();
  mocks.auth.completeGoogleLogin.mockReset().mockResolvedValue(undefined);
  mocks.auth.loginWithEmailOtp.mockReset().mockResolvedValue(undefined);
  mocks.apiFetch.mockReset();
  mocks.track.mockReset();
  mocks.search = new URLSearchParams();
  mocks.replace.mockReset();
  mocks.config.mockReset().mockResolvedValue({});
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.restoreAllMocks();
});

describe('/dang-nhap — dòng nhắc cửa sổ ẩn danh', () => {
  const NOTE = 'Đang ẩn danh? Mở cửa sổ thường để đăng nhập qua ứng dụng Zalo.';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

  it.each([
    ['điện thoại', IPHONE, true],
    ['máy tính', DESKTOP, false],
  ])('%s: hiện dòng nhắc = %s', async (_name, ua, shown) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua as string);
    const { container } = mount(
      <QueryClientProvider client={new QueryClient()}>
        <LoginPage />
      </QueryClientProvider>,
    );
    await flush(6);
    expect(container.textContent?.includes(NOTE)).toBe(shown);
  });
});

describe('/dang-nhap — returnTo', () => {
  it('bấm đăng nhập ghi nhớ returnTo hợp lệ trước khi rời sang Zalo', async () => {
    mocks.search = new URLSearchParams({ returnTo: '/san-pham/dau-goi' });
    const { container } = mount(<LoginPage />);
    await flush();
    click(byText(container, 'button', 'Đăng nhập với Zalo'));
    await flush();
    expect(sessionStorage.getItem('tubu_return_to')).toBe('/san-pham/dau-goi');
    expect(mocks.auth.startZaloLogin).toHaveBeenCalled();
  });

  it('không còn chữ "Quay lại trang chủ" ở cuối trang (đã có nút Quay lại ở đầu trang); chỉ khi Zalo chưa dùng được mới còn lối "Tiếp tục xem sản phẩm"', async () => {
    mocks.search = new URLSearchParams({});
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.textContent).not.toContain('Quay lại trang chủ');
    expect(byText(container, 'a', 'Tiếp tục xem sản phẩm')).toBeNull();
  });

  it('returnTo ngoài site bị bỏ (chống open redirect) và xoá giá trị cũ còn sót', async () => {
    sessionStorage.setItem('tubu_return_to', '/gio-hang');
    mocks.search = new URLSearchParams({ returnTo: 'https://evil.com' });
    const { container } = mount(<LoginPage />);
    click(byText(container, 'button', 'Đăng nhập với Zalo'));
    await flush();
    expect(sessionStorage.getItem('tubu_return_to')).toBeNull();
  });

  it('đã đăng nhập thì về returnTo, không có thì về trang chủ', async () => {
    mocks.auth.status = 'authenticated';
    mocks.search = new URLSearchParams({ returnTo: '/gio-hang' });
    mount(<LoginPage />);
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/gio-hang');
  });

  it('đã đăng nhập, returnTo độc hại: về trang chủ', async () => {
    mocks.auth.status = 'authenticated';
    mocks.search = new URLSearchParams({ returnTo: '//evil.com' });
    mount(<LoginPage />);
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/');
  });

  it('lỗi bắt đầu đăng nhập hiện câu tiếng Việt, không in lỗi kỹ thuật', async () => {
    mocks.auth.startZaloLogin.mockRejectedValue(new Error('crypto.subtle is undefined'));
    const { container } = mount(<LoginPage />);
    click(byText(container, 'button', 'Đăng nhập với Zalo'));
    await flush();
    expect(container.textContent).toContain('Không đăng nhập được lúc này');
    expect(container.textContent).not.toContain('crypto.subtle');
  });
});

describe('/dang-nhap — bản build thiếu NEXT_PUBLIC_ZALO_APP_ID (BUYERWEB-4)', () => {
  it('không còn cách đăng nhập nào trên web: một câu ngắn, nút chính mở Tubu Tree trên Zalo, hotline, đường xem tiếp (B-25)', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '');
    mocks.auth.zaloLoginConfigured = false;
    mocks.config.mockResolvedValue({ emailLoginConfigured: false, googleLoginConfigured: false, miniappLiveEnabled: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(byText(container, 'button', 'Đăng nhập với Zalo')).toBeNull();
    const open = Array.from(container.querySelectorAll('a')).find((a) => a.textContent === 'Mở Tubu Tree trên Zalo')!;
    expect(open.getAttribute('href')).toBe('https://zalo.me/s/2070857098114207963/');
    expect(open.className).toContain('min-h-11');
    expect(container.textContent).toContain('tạm ngưng');
    expect(container.textContent).toContain('1900 1234');
    expect(container.textContent).not.toContain('NEXT_PUBLIC');
    expect(container.querySelector('[data-testid="login-qr"]')).not.toBeNull();
    const keepBrowsing = Array.from(container.querySelectorAll('a')).find((a) => a.textContent === 'Tiếp tục xem sản phẩm')!;
    expect(keepBrowsing.getAttribute('href')).toBe('/');
    vi.unstubAllEnvs();
  });

  it('đã cấu hình thì nút bấm được và không có cảnh báo', async () => {
    const { container } = mount(<LoginPage />);
    await flush();
    expect((byText(container, 'button', 'Đăng nhập với Zalo') as HTMLButtonElement).disabled).toBe(false);
    expect(container.textContent).not.toContain('tạm ngưng');
  });
});

describe('/dang-nhap — mặt tiền trang', () => {
  it('có logo thương hiệu kèm chữ thay thế, đúng một main và một h1', async () => {
    const { container } = mount(<LoginPage />);
    await flush();
    const logo = container.querySelector('main img');
    expect(logo).not.toBeNull();
    expect(logo!.getAttribute('alt')).toBe('Tubu Tree');
    expect(container.querySelectorAll('main')).toHaveLength(1);
    expect(container.querySelectorAll('h1')).toHaveLength(1);
  });

  it('(a) có voucher nhưng cờ máy chủ loginZaloFirst tắt: không hứa mã, Email là lối chính, Zalo chỉ là nút phụ', async () => {
    mocks.config.mockResolvedValue({ newCustomer: { welcomeVoucher: { amount: 70000, minOrder: 199000 } } });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="login-benefit"]')).toBeNull();
    expect(container.querySelector('input[type="email"]')).not.toBeNull();
    expect(byText(container, 'button', 'Dùng email')).toBeNull();
    expect(byText(container, 'button', 'Nhận mã qua Email')!.className).toContain(ui.btnPrimary);
    expect(byText(container, 'button', 'Đăng nhập với Zalo')!.className).not.toContain(ui.btnPrimary);
  });

  it('(b) cờ loginZaloFirst bật và có voucher: hứa mã gắn với Zalo, Zalo là nút chính đứng đầu, Email thu gọn', async () => {
    mocks.config.mockResolvedValue({ loginZaloFirst: true, newCustomer: { welcomeVoucher: { amount: 70000, minOrder: 199000 } } });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="login-benefit"]')!.textContent).toBe('Đăng nhập Zalo để nhận ưu đãi thành viên.');
    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons[0]!.textContent).toBe('Đăng nhập với Zalo');
    expect(container.querySelector('input[type="email"]')).toBeNull();
    expect(buttons.some((b) => b.textContent === 'Dùng email')).toBe(true);
  });

  it('cờ loginZaloFirst bật nhưng web không có đăng nhập Zalo (biến build): không hứa mã', async () => {
    mocks.auth.zaloLoginConfigured = false;
    mocks.config.mockResolvedValue({ loginZaloFirst: true, newCustomer: { welcomeVoucher: { amount: 70000, minOrder: 199000 } } });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="login-benefit"]')).toBeNull();
  });

  it('nói lợi ích (lời mời đăng nhập Zalo, không nêu số tiền) khi cấu hình công khai có mã chào mừng', async () => {
    mocks.config.mockResolvedValue({ loginZaloFirst: true, newCustomer: { welcomeVoucher: { amount: 70000, minOrder: 199000 } } });
    const { container } = mount(<LoginPage />);
    await flush();
    const benefit = container.querySelector('[data-testid="login-benefit"]');
    expect(benefit).not.toBeNull();
    expect(benefit!.textContent).not.toContain('70.000');
    expect(benefit!.textContent).not.toContain('199.000');
    // Tài khoản Email mới không nhận mã chào mừng: dòng lợi ích phải gắn với đăng nhập Zalo.
    expect(benefit!.textContent).toBe('Đăng nhập Zalo để nhận ưu đãi thành viên.');
  });

  it.each([
    ['cấu hình không có phần khách mới', { loginZaloFirst: true }],
    ['mã chào mừng bằng 0', { loginZaloFirst: true, newCustomer: { welcomeVoucher: { amount: 0, minOrder: 0 } } }],
  ])('không hiện dòng lợi ích khi %s', async (_name, cfg) => {
    mocks.config.mockResolvedValue(cfg);
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="login-benefit"]')).toBeNull();
  });

  it('không hiện dòng lợi ích và vẫn đăng nhập được khi tải cấu hình lỗi', async () => {
    mocks.config.mockRejectedValue(new Error('offline'));
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="login-benefit"]')).toBeNull();
    expect((byText(container, 'button', 'Đăng nhập với Zalo') as HTMLButtonElement).disabled).toBe(false);
  });

  describe('cấu hình đọc sẵn ở máy chủ: bố cục đúng ngay, nút không dời khi cấu hình của trình duyệt về', () => {
    const SERVER = { emailLoginConfigured: true, googleLoginConfigured: false, loginZaloFirst: true, newCustomer: { welcomeVoucher: { amount: 1 } } };
    const mountWith = (value: LoginConfig | undefined) =>
      mount(
        <ServerLoginConfigProvider value={value}>
          <LoginPage />
        </ServerLoginConfigProvider>,
      ).container;
    const shape = (c: HTMLElement) => Array.from(c.querySelectorAll('main button, main input, [data-testid="login-benefit"]')).map((e) => e.textContent || e.tagName);

    it('/config/public còn treo: đã là bố cục Zalo đứng đầu, Email thu gọn', async () => {
      mocks.config.mockReturnValue(new Promise(() => undefined));
      const c = mountWith(SERVER);
      await flush();
      expect(shape(c)).toEqual(['Đăng nhập Zalo để nhận ưu đãi thành viên.', 'Đăng nhập với Zalo', 'Dùng email']);
    });

    it('bản của trình duyệt về giống bản máy chủ: các nút giữ nguyên', async () => {
      let send: (v: unknown) => void = () => undefined;
      mocks.config.mockReturnValue(new Promise((r) => (send = r)));
      const c = mountWith(SERVER);
      await flush();
      const before = shape(c);
      send(SERVER);
      await flush(4);
      expect(shape(c)).toEqual(before);
    });

    it('bản của trình duyệt khác (cờ vừa tắt): theo bản của trình duyệt', async () => {
      mocks.config.mockResolvedValue({ ...SERVER, loginZaloFirst: false });
      const c = mountWith(SERVER);
      await flush(4);
      expect(c.querySelector('input[type="email"]')).not.toBeNull();
      expect(c.querySelector('[data-testid="login-benefit"]')).toBeNull();
    });
  });

  it('khung chờ là skeleton đang bận, không còn chữ "Đang tải…"', () => {
    const { container } = mount(<LoginSkeleton />);
    expect(container.querySelectorAll('[data-skeleton]').length).toBeGreaterThan(2);
    expect(container.querySelector('main')?.getAttribute('aria-busy')).toBe('true');
    expect(container.textContent).not.toContain('Đang tải');
  });
});

describe('/dang-nhap/callback', () => {
  it('thành công: về đúng trang đã ghi nhớ rồi xoá, không có thì về trang chủ', async () => {
    sessionStorage.setItem('tubu_return_to', '/san-pham/dau-goi');
    mocks.search = new URLSearchParams({ code: 'abc', state: 's' });
    mount(<CallbackPage />);
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/san-pham/dau-goi');
    expect(sessionStorage.getItem('tubu_return_to')).toBeNull();
  });

  it('thành công không có returnTo: về trang chủ', async () => {
    mocks.search = new URLSearchParams({ code: 'abc', state: 's' });
    mount(<CallbackPage />);
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/');
  });

  it('khách từ chối cấp quyền: câu tiếng Việt, không in error_description tiếng Anh, có "Đăng nhập lại" và "Về trang chủ"', async () => {
    mocks.search = new URLSearchParams({ error: 'access_denied', error_description: 'The user denied access to the app' });
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(container.textContent).toContain('từ chối cấp quyền');
    expect(container.textContent).not.toContain('The user denied');
    expect(byText(container, 'a', 'Đăng nhập lại')).not.toBeNull();
    expect(byText(container, 'a', 'Về trang chủ')?.getAttribute('href')).toBe('/');
  });

  it('"Đăng nhập lại" mang theo returnTo để lần thử sau vẫn về đúng trang', async () => {
    sessionStorage.setItem('tubu_return_to', '/gio-hang');
    mocks.search = new URLSearchParams({ error: 'access_denied' });
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(byText(container, 'a', 'Đăng nhập lại')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fgio-hang');
  });

  it('state sai / mã hết hạn từ API tiếng Anh: câu chung tiếng Việt, chi tiết kỹ thuật chỉ ra console', async () => {
    mocks.search = new URLSearchParams({ code: 'abc', state: 'sai' });
    mocks.auth.handleCallback.mockRejectedValue(new ApiError('invalid_grant: code expired', 400));
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(container.textContent).toContain('Không đăng nhập được lúc này');
    expect(container.textContent).not.toContain('invalid_grant');
    expect(console.error).toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('đăng nhập hỏng: gỡ data-restoring khỏi <html> để khung tài khoản không nháy khi sang /tai-khoan', async () => {
    document.documentElement.setAttribute('data-restoring', '');
    mocks.search = new URLSearchParams({ code: 'abc', state: 'sai' });
    mocks.auth.handleCallback.mockRejectedValue(new ApiError('invalid_grant', 400));
    mount(<CallbackPage />);
    await flush();
    expect(document.documentElement.hasAttribute('data-restoring')).toBe(false);
  });

  it('đăng nhập thành công: không đụng data-restoring (AccountShell gỡ khi biết phiên)', async () => {
    document.documentElement.setAttribute('data-restoring', '');
    mocks.search = new URLSearchParams({ code: 'abc', state: 's' });
    mount(<CallbackPage />);
    await flush();
    expect(document.documentElement.hasAttribute('data-restoring')).toBe(true);
    document.documentElement.removeAttribute('data-restoring');
  });

  it('mất mạng khi đổi mã: báo mất kết nối bằng tiếng Việt', async () => {
    mocks.search = new URLSearchParams({ code: 'abc', state: 's' });
    mocks.auth.handleCallback.mockRejectedValue(new NetworkError(false));
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(container.textContent).toContain('Mất kết nối');
    expect(container.textContent).not.toContain('Failed to fetch');
  });

  it('Zalo tạm bận (503): báo bận, nút chính là "Thử lại" dẫn về đăng nhập', async () => {
    mocks.search = new URLSearchParams({ code: 'abc', state: 's' });
    mocks.auth.handleCallback.mockRejectedValue(new ApiError('Zalo đang bận, vui lòng thử lại sau ít phút.', 503));
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(container.textContent).toContain('Zalo đang bận, vui lòng thử lại sau ít phút.');
    expect(byText(container, 'a', 'Thử lại')?.getAttribute('href')).toBe('/dang-nhap');
    expect(byText(container, 'a', 'Đăng nhập lại')).toBeNull();
  });

  it('PROD 29/12: Zalo báo -14023, khách lùi lại bấm Cho phép, mã về cùng state: lượt đó còn nguyên', async () => {
    saveZaloAttempt({ state: 's1', verifier: 'v1', to: '/gio-hang', link: null });
    mocks.search = new URLSearchParams({ state: 's1', error: '-14023', error_description: 'User not consent' });
    mount(<CallbackPage />);
    await flush();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(pendingZaloLogin()).toBeNull();
    expect(takeZaloAttempt('s1')).toMatchObject({ verifier: 'v1', to: '/gio-hang' });
  });

  it('thiếu mã: báo thiếu mã bằng câu dễ hiểu', async () => {
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(container.textContent).toContain('không gửi kèm mã đăng nhập');
  });
});

describe('/dang-nhap/callback — lượt "Xác minh bằng Zalo" của tài khoản Email (W75-01)', () => {
  const linkTurn = (search: Record<string, string>) => {
    sessionStorage.setItem('tubu_oauth_intent', 'u-mail');
    sessionStorage.setItem('tubu_return_to', '/tai-khoan/ho-so#xac-minh-zalo');
    mocks.auth.status = 'authenticated';
    mocks.auth.user = { id: 'u-mail' };
    mocks.search = new URLSearchParams(search);
  };

  it('chờ phiên Email khôi phục xong mới gọi API gắn; xong thì về ô xác minh, mang lời báo "đã gắn"', async () => {
    linkTurn({ code: 'abc', state: 's' });
    mocks.auth.initialized = false;
    const client = new QueryClient();
    const r = render(<CallbackPage />, client);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).toContain(zaloVerifyCopy.working);
    expect(mocks.auth.completeZaloLink).not.toHaveBeenCalled();
    mocks.auth.initialized = true;
    act(() => r.root.render(<QueryClientProvider client={client}><CallbackPage /></QueryClientProvider>));
    await flush();
    expect(mocks.auth.completeZaloLink).toHaveBeenCalledWith('abc', 's');
    expect(mocks.auth.handleCallback).not.toHaveBeenCalled();
    expect(mocks.replace).toHaveBeenCalledWith('/tai-khoan/ho-so#xac-minh-zalo');
    expect(takeZaloLinkResult()).toEqual({ kind: 'linked' });
    expect(sessionStorage.getItem('tubu_oauth_intent')).toBeNull();
  });

  it('không có nơi quay lại đã ghi: vẫn về ô xác minh ở trang hồ sơ', async () => {
    linkTurn({ code: 'abc', state: 's' });
    sessionStorage.removeItem('tubu_return_to');
    mount(<CallbackPage />);
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/tai-khoan/ho-so#xac-minh-zalo');
  });

  it('Zalo thuộc tài khoản khác (409): về hồ sơ kèm câu máy chủ, không hiện màn "Đăng nhập lại"', async () => {
    linkTurn({ code: 'abc', state: 's' });
    const msg = 'Tài khoản Zalo này đang dùng cho một tài khoản Tubu Tree khác.';
    mocks.auth.completeZaloLink.mockRejectedValue(new ApiError(msg, 409, 'ZALO_LINKED_ELSEWHERE'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(takeZaloLinkResult()).toEqual({ kind: 'conflict', message: msg });
    expect(mocks.replace).toHaveBeenCalledWith('/tai-khoan/ho-so#xac-minh-zalo');
    expect(byText(container, 'a', 'Đăng nhập lại')).toBeNull();
  });

  it.each([
    ['khách bấm Từ chối trên Zalo', { error: 'access_denied', error_description: 'The user denied access' }, zaloVerifyCopy.denied],
    ['Zalo chưa duyệt ứng dụng (-14029)', { error: '-14029', error_description: 'application is not approved' }, zaloVerifyCopy.notApproved],
    ['Zalo không gửi mã', {}, zaloVerifyCopy.noCode],
  ])('%s: không gọi API, về hồ sơ kèm câu tiếng Việt', async (_label, search, message) => {
    linkTurn(search as Record<string, string>);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mount(<CallbackPage />);
    await flush();
    expect(mocks.auth.completeZaloLink).not.toHaveBeenCalled();
    expect(mocks.auth.handleCallback).not.toHaveBeenCalled();
    expect(takeZaloLinkResult()).toEqual({ kind: 'failed', message });
    expect(mocks.replace).toHaveBeenCalledWith('/tai-khoan/ho-so#xac-minh-zalo');
  });

  it('phiên Email đã hết khi quay về: không đăng nhập bằng Zalo thay, sang trang đăng nhập rồi quay về ô xác minh, không để lại lời báo cũ', async () => {
    linkTurn({ code: 'abc', state: 's' });
    mocks.auth.status = 'idle';
    mocks.auth.user = null;
    mount(<CallbackPage />);
    await flush();
    expect(mocks.auth.completeZaloLink).not.toHaveBeenCalled();
    expect(mocks.auth.handleCallback).not.toHaveBeenCalled();
    expect(mocks.replace).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Ftai-khoan%2Fho-so%23xac-minh-zalo');
    expect(takeZaloLinkResult()).toBeNull();
    expect(sessionStorage.getItem('tubu_oauth_intent')).toBeNull();
  });

  it('tab khác đã đổi sang tài khoản khác trong lúc mở Zalo: không gắn vào tài khoản đang mở, báo đổi tài khoản', async () => {
    linkTurn({ code: 'abc', state: 's' });
    mocks.auth.user = { id: 'u-khac' };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mount(<CallbackPage />);
    await flush();
    expect(mocks.auth.completeZaloLink).not.toHaveBeenCalled();
    expect(takeZaloLinkResult()).toEqual({ kind: 'failed', message: zaloVerifyCopy.accountChanged });
    expect(mocks.replace).toHaveBeenCalledWith('/tai-khoan/ho-so#xac-minh-zalo');
  });

  it('không có ý định gắn: lượt đăng nhập Zalo thường, không gọi API gắn', async () => {
    mocks.search = new URLSearchParams({ code: 'abc', state: 's' });
    mount(<CallbackPage />);
    await flush();
    expect(mocks.auth.handleCallback).toHaveBeenCalledWith('abc', 's');
    expect(mocks.auth.completeZaloLink).not.toHaveBeenCalled();
  });
});

// D7 việc 4: nút "Mở trên Zalo" (chỉ thêm giao diện, không đổi luồng đăng nhập).
describe('/dang-nhap — Mở trên Zalo', () => {
  beforeEach(() => mocks.config.mockResolvedValue({ miniappLiveEnabled: true }));
  afterEach(() => vi.unstubAllEnvs());
  const openLink = (c: HTMLElement) => Array.from(c.querySelectorAll('a')).find((a) => a.textContent === 'Mở trên Zalo');

  it('Mini App chưa Live (cờ miniapp.live_enabled tắt): không có link Mở trên Zalo', async () => {
    mocks.config.mockResolvedValue({});
    const { container } = mount(<LoginPage />);
    await flush();
    expect(openLink(container)).toBeUndefined();
    expect(container.innerHTML).not.toContain('zalo.me/s/');
  });

  it('đăng nhập web tạm ngưng mà Mini App chưa Live: không nút, không mã QR mở Zalo, vẫn có hotline', async () => {
    mocks.auth.zaloLoginConfigured = false;
    mocks.config.mockResolvedValue({ emailLoginConfigured: false, googleLoginConfigured: false });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.textContent).toContain('tạm ngưng');
    expect(container.textContent).not.toContain('Mở Tubu Tree trên Zalo');
    expect(container.querySelector('[data-testid="login-qr"]')).toBeNull();
    expect(container.innerHTML).not.toContain('zalo.me/s/');
  });

  it('đăng nhập web tạm ngưng: chỉ hứa đặt hàng không cần đăng nhập khi cờ khách đặt hàng bật', async () => {
    mocks.auth.zaloLoginConfigured = false;
    mocks.config.mockResolvedValue({ emailLoginConfigured: false, googleLoginConfigured: false });
    const off = mount(<LoginPage />);
    await flush();
    expect(off.container.textContent).toContain('Bạn thử lại sau ít phút nhé.');
    expect(off.container.textContent).not.toContain('không cần đăng nhập');
    off.unmount();
    mocks.config.mockResolvedValue({ emailLoginConfigured: false, googleLoginConfigured: false, webGuestCheckoutEnabled: true });
    const on = mount(<LoginPage />);
    await flush();
    expect(on.container.textContent).toContain('Bạn vẫn đặt hàng được mà không cần đăng nhập.');
    on.unmount();
    mocks.config.mockResolvedValue({ emailLoginConfigured: false, googleLoginConfigured: false, webGuestCheckoutEnabled: true, orderingPaused: true });
    const paused = mount(<LoginPage />);
    await flush();
    expect(paused.container.textContent).toContain('Cần hỗ trợ đặt hàng?');
    expect(paused.container.textContent).not.toContain('không cần đăng nhập');
    expect(paused.container.textContent).not.toContain('Đăng nhập trên web đang tạm ngưng');
  });

  it('đăng nhập web tạm ngưng, Mini App Live: gọi đúng tên Tubu Tree trên Zalo', async () => {
    mocks.auth.zaloLoginConfigured = false;
    mocks.config.mockResolvedValue({ emailLoginConfigured: false, googleLoginConfigured: false, miniappLiveEnabled: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.textContent).toContain('Bạn vẫn mua sắm được trong Tubu Tree trên Zalo.');
  });

  it('có id Mini App: hiện nút dẫn tới Mini App, vùng chạm 44px', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '2070857098114207963');
    const { container } = mount(<LoginPage />);
    await flush();
    const a = openLink(container)!;
    expect(a.getAttribute('href')).toBe('https://zalo.me/s/2070857098114207963/');
    expect(a.className).toContain('tubu-hit-44');
  });

  it('khách tới từ trang sản phẩm: mở đúng sản phẩm đó trong Mini App', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '123');
    mocks.search = new URLSearchParams({ returnTo: '/san-pham/dau-goi' });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(openLink(container)!.getAttribute('href')).toBe('https://zalo.me/s/123/product/dau-goi');
  });

  it('chưa cấu hình id Mini App: nút vẫn có, trỏ tới Mini App chính thức', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '');
    const { container } = mount(<LoginPage />);
    await flush();
    expect(openLink(container)!.getAttribute('href')).toBe('https://zalo.me/s/2070857098114207963/');
  });

  it('chỉ có App ID của Zalo App, thiếu id Mini App: không dựng link tới App ID', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_APP_ID', '565779011239360460');
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '');
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.innerHTML).not.toContain('zalo.me/s/565779011239360460');
  });

  it('bấm nút này không chạm vào luồng đăng nhập: không ghi returnTo, không gọi startZaloLogin', async () => {
    vi.stubEnv('NEXT_PUBLIC_ZALO_MINIAPP_ID', '123');
    mocks.search = new URLSearchParams({ returnTo: '/gio-hang' });
    const { container } = mount(<LoginPage />);
    await flush();
    openLink(container)!.addEventListener('click', (e) => e.preventDefault());
    click(openLink(container)!);
    expect(mocks.auth.startZaloLogin).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('tubu_return_to')).toBeNull();
  });
});

describe('/dang-nhap — đồng ý điều khoản (D5-01)', () => {
  it('dưới nút đăng nhập có câu đồng ý Điều khoản và Chính sách bảo mật, hai liên kết đúng trang', async () => {
    const { container } = mount(<LoginPage />);
    await flush();
    const consent = Array.from(container.querySelectorAll('p')).find((p) => p.textContent?.startsWith('Bằng việc đăng nhập'))!;
    expect(consent.textContent).toBe('Bằng việc đăng nhập, bạn đồng ý với Điều khoản và Chính sách bảo mật.');
    const hrefs = Array.from(consent.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')]);
    expect(hrefs).toEqual([
      ['Điều khoản', '/chinh-sach/dieu-khoan'],
      ['Chính sách bảo mật', '/chinh-sach/bao-mat'],
    ]);
    const button = byText(container, 'button', 'Đăng nhập với Zalo')!;
    expect(button.compareDocumentPosition(consent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ẩn khi không còn cách đăng nhập nào trên web (không có gì để đồng ý)', async () => {
    mocks.auth.zaloLoginConfigured = false;
    mocks.config.mockResolvedValue({ emailLoginConfigured: false });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.textContent).not.toContain('Bằng việc đăng nhập, bạn đồng ý với');
  });

  it('không đổi luồng: bấm liên kết điều khoản không ghi returnTo, không gọi startZaloLogin', async () => {
    mocks.search = new URLSearchParams({ returnTo: '/gio-hang' });
    const { container } = mount(<LoginPage />);
    await flush();
    const a = container.querySelector<HTMLAnchorElement>('a[href="/chinh-sach/dieu-khoan"]')!;
    a.addEventListener('click', (e) => e.preventDefault());
    click(a);
    expect(mocks.auth.startZaloLogin).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('tubu_return_to')).toBeNull();
  });
});

describe('/dang-nhap — đăng nhập bằng mã gửi qua Email (w54-01)', () => {
  const emailInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="email"]');
  const codeInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]');
  const resendButton = (c: HTMLElement) => byText(c, 'button', /^Gửi lại mã/) as HTMLButtonElement;
  const alertText = (c: HTMLElement) => c.querySelector('[role="alert"]')?.textContent ?? null;
  const SENT = { email: 'khach@gmail.com', resendAfterSec: 60, expiresInSec: 600 };

  async function openCodeStep(c: HTMLElement, email = ' Khach@Gmail.com ') {
    typeInto(emailInput(c), email);
    click(byText(c, 'button', 'Nhận mã qua Email'));
    await flush();
  }

  it('cờ loginZaloFirst bật: Zalo là nút chính; Email là liên kết phụ, bấm mới ra form (nút gửi mã là nút chính của form)', async () => {
    mocks.config.mockResolvedValue({ loginZaloFirst: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(emailInput(container)).toBeNull();
    expect(byText(container, 'button', 'Đăng nhập với Zalo')!.className).toContain(ui.btnPrimary);
    await openEmail(container);
    expect(emailInput(container)?.getAttribute('autocomplete')).toBe('email');
    expect(byText(container, 'button', 'Nhận mã qua Email')!.className).toContain(ui.btnPrimary);
  });

  it('bước 1 → 2: API gửi mã không kèm token; ô mã 6 số bàn phím số có nhãn; gửi lại phải chờ 60 giây', async () => {
    mocks.apiFetch.mockResolvedValue(SENT);
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container);
    expect(mocks.apiFetch).toHaveBeenCalledWith('/auth/email-otp/request', { method: 'POST', body: { email: 'Khach@Gmail.com' }, auth: false, timeoutMs: 35_000 });
    const input = codeInput(container)!;
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.getAttribute('maxlength')).toBe('6');
    expect(container.querySelector(`label[for="${input.id}"]`)?.textContent).toBe('Mã đăng nhập');
    expect(container.textContent).toContain('đã gửi tới khach@gmail.com');
    expect(container.textContent).toContain('Mã có hạn 10 phút');
    expect(resendButton(container).textContent).toBe('Gửi lại mã (60 giây)');
    expect(resendButton(container).disabled).toBe(true);
  });

  it('đếm ngược hết thì gửi lại được; gửi lại báo mã mới và đếm lại', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      mocks.apiFetch.mockResolvedValue(SENT);
      const { container } = mount(<LoginPage />);
      await flush();
      await openEmail(container);
      await openCodeStep(container);
      act(() => vi.advanceTimersByTime(30_000));
      expect(resendButton(container).textContent).toBe('Gửi lại mã (30 giây)');
      act(() => vi.advanceTimersByTime(30_000));
      expect(resendButton(container).textContent).toBe('Gửi lại mã');
      expect(resendButton(container).disabled).toBe(false);
      click(resendButton(container));
      await flush();
      expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
      expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã gửi mã mới');
      expect(resendButton(container).textContent).toBe('Gửi lại mã (60 giây)');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gõ đủ 6 số là tự đăng nhập bằng email API đã chuẩn hoá; xong thì giữ nút khoá trong lúc chuyển trang', async () => {
    mocks.apiFetch.mockResolvedValue(SENT);
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container);
    typeInto(codeInput(container), '12 34 5');
    await flush();
    expect(mocks.auth.loginWithEmailOtp).not.toHaveBeenCalled();
    typeInto(codeInput(container), '12 34 56');
    await flush();
    expect(mocks.auth.loginWithEmailOtp).toHaveBeenCalledTimes(1);
    expect(mocks.auth.loginWithEmailOtp).toHaveBeenCalledWith('khach@gmail.com', '123456');
    expect((byText(container, 'button', 'Đang đăng nhập…') as HTMLButtonElement).disabled).toBe(true);
  });

  it('sai mã: câu của API, xoá ô để gõ lại, vẫn ở bước nhập mã', async () => {
    mocks.apiFetch.mockResolvedValue(SENT);
    mocks.auth.loginWithEmailOtp.mockRejectedValue(new ApiError('Mã chưa đúng. Bạn còn 4 lần thử.', 400, 'EMAIL_OTP_WRONG', { attemptsLeft: 4 }));
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container);
    typeInto(codeInput(container), '000000');
    await flush();
    expect(alertText(container)).toBe('Mã chưa đúng. Bạn còn 4 lần thử.');
    expect(codeInput(container)!.value).toBe('');
    expect(codeInput(container)!.getAttribute('aria-invalid')).toBe('true');
    expect((byText(container, 'button', 'Đăng nhập') as HTMLButtonElement).disabled).toBe(false);
  });

  it('W130: ô mã gắn lỗi và dòng "mã đã gửi tới" bằng aria-describedby (trỏ tới phần tử có thật); chưa lỗi thì chỉ gắn dòng "đã gửi tới"', async () => {
    mocks.apiFetch.mockResolvedValue(SENT);
    mocks.auth.loginWithEmailOtp.mockRejectedValue(new ApiError('Mã chưa đúng. Bạn còn 4 lần thử.', 400, 'EMAIL_OTP_WRONG', { attemptsLeft: 4 }));
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container);
    const ids = (el: HTMLElement | null) => (el?.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    expect(ids(codeInput(container))).toEqual(['email-login-sent']);
    expect(container.querySelector('#email-login-sent')?.textContent).toContain('đã gửi tới');
    typeInto(codeInput(container), '000000');
    await flush();
    expect(ids(codeInput(container))).toEqual(['email-login-sent', 'email-login-error']);
    expect(container.querySelector('#email-login-error')?.textContent).toBe('Mã chưa đúng. Bạn còn 4 lần thử.');
    expect(container.querySelector('#email-login-error')?.getAttribute('role')).toBe('alert');
  });

  it('W80-01: mã không dùng được trên trang này (trang cũ, trình duyệt khác — 400 EMAIL_OTP_OTHER_BROWSER): một câu mời gửi lại mã, xoá ô, vẫn ở bước nhập mã', async () => {
    mocks.apiFetch.mockResolvedValue(SENT);
    const message = 'Mã này không dùng được trên trang này. Bạn bấm "Gửi lại mã" để nhận mã mới nhé.';
    mocks.auth.loginWithEmailOtp.mockRejectedValue(new ApiError(message, 400, 'EMAIL_OTP_OTHER_BROWSER'));
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container);
    typeInto(codeInput(container), '123456');
    await flush();
    expect(alertText(container)).toBe(message);
    expect(codeInput(container)!.value).toBe('');
    expect(resendButton(container)).not.toBeNull();
  });

  it('email vừa xin mã chưa tới một phút (429 EMAIL_OTP_COOLDOWN): sang bước nhập mã, đếm theo retryAfterSec của máy chủ, không báo lỗi', async () => {
    mocks.apiFetch.mockRejectedValue(new ApiError('Bạn chờ 42 giây rồi xin mã mới nhé.', 429, 'EMAIL_OTP_COOLDOWN', { retryAfterSec: 42 }));
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container);
    expect(codeInput(container)).not.toBeNull();
    expect(resendButton(container).textContent).toBe('Gửi lại mã (42 giây)');
    expect(alertText(container)).toBeNull();
  });

  it('quá trần trong giờ (429 EMAIL_OTP_RATE_LIMITED): ở lại bước email, báo câu tiếng Việt của API', async () => {
    mocks.apiFetch.mockRejectedValue(new ApiError('Email này đã nhận quá nhiều mã. Bạn thử lại sau 12 phút nhé.', 429, 'EMAIL_OTP_RATE_LIMITED', { retryAfterSec: 700 }));
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container);
    expect(codeInput(container)).toBeNull();
    expect(alertText(container)).toBe('Email này đã nhận quá nhiều mã. Bạn thử lại sau 12 phút nhé.');
  });

  it('email sai định dạng: báo ngay, không gọi API', async () => {
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container, 'khach@');
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    expect(alertText(container)).toContain('chưa đúng định dạng');
    expect(emailInput(container)!.getAttribute('aria-invalid')).toBe('true');
    // W130: lỗi gắn vào ô email để màn hình đọc đọc lại lý do khi focus về ô
    expect(emailInput(container)!.getAttribute('aria-describedby')).toBe('email-login-error');
    expect(container.querySelector('#email-login-error')?.textContent).toContain('chưa đúng định dạng');
  });

  it('"Đổi email" quay lại bước 1, giữ email đã gõ (ô email tự cắt khoảng trắng hai đầu)', async () => {
    mocks.apiFetch.mockResolvedValue(SENT);
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await openCodeStep(container);
    click(byText(container, 'button', 'Đổi email'));
    await flush();
    expect(emailInput(container)!.value).toBe('Khach@Gmail.com');
    expect(codeInput(container)).toBeNull();
  });

  it('API nói chưa bật đăng nhập Email: không hiện ô Email, Zalo thành nút chính', async () => {
    mocks.config.mockResolvedValue({ emailLoginConfigured: false });
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    expect(emailInput(container)).toBeNull();
    expect(byText(container, 'button', 'Đăng nhập với Zalo')!.className).toContain(ui.btnPrimary);
    expect(container.textContent).not.toContain('hoặc');
  });

  it('bản build thiếu App ID Zalo nhưng có Email: chỉ còn ô Email, không báo tạm ngưng', async () => {
    mocks.auth.zaloLoginConfigured = false;
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    expect(emailInput(container)).not.toBeNull();
    expect(byText(container, 'button', 'Đăng nhập với Zalo')).toBeNull();
    expect(container.textContent).not.toContain('tạm ngưng');
  });
});

describe('/dang-nhap?zalo_unavailable=1 (Zalo trả -14029)', () => {
  it('báo Zalo đang chờ duyệt, Email ở trên, nút Zalo xuống dưới dạng phụ, ẩn lối Mở trên Zalo', async () => {
    mocks.search = new URLSearchParams({ zalo_unavailable: '1', returnTo: '/gio-hang' });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(ZALO_UNAVAILABLE_NOTICE).toBe('Đăng nhập Zalo đang chờ duyệt — bạn đăng nhập nhanh bằng Email bên dưới nhé.');
    const notice = container.querySelector('[data-testid="zalo-unavailable"]')!;
    expect(notice.textContent).toBe(ZALO_UNAVAILABLE_NOTICE);
    expect(notice.getAttribute('role')).toBe('status');
    const zalo = byText(container, 'button', 'Đăng nhập với Zalo')!;
    expect(zalo.className).not.toContain(ui.btnPrimary);
    expect(container.querySelector('input[type="email"]')!.compareDocumentPosition(zalo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(byText(container, 'a', 'Mở trên Zalo')).toBeNull();
  });

  it('không hứa mã chào mừng "khi đăng nhập Zalo" khi trang vừa báo Zalo chưa dùng được', async () => {
    mocks.search = new URLSearchParams({ zalo_unavailable: '1' });
    mocks.config.mockResolvedValue({ loginZaloFirst: true, newCustomer: { welcomeVoucher: { amount: 70000, minOrder: 199000 } } });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="zalo-unavailable"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="login-benefit"]')).toBeNull();
  });
});

describe('/dang-nhap — Google chỉ hiện khi API có khoá', () => {
  it.each([[{}], [{ googleLoginConfigured: false }]])('cấu hình %j: không có nút Google', async (cfg) => {
    mocks.config.mockResolvedValue(cfg);
    const { container } = mount(<LoginPage />);
    await flush();
    expect(byText(container, 'button', 'Đăng nhập với Google')).toBeNull();
  });

  it('googleLoginConfigured=true: liên kết phụ "Dùng Google"; bấm thì ghi returnTo rồi rời sang Google, nút khoá trong lúc chuyển', async () => {
    mocks.config.mockResolvedValue({ googleLoginConfigured: true, loginZaloFirst: true });
    mocks.search = new URLSearchParams({ returnTo: '/gio-hang' });
    const { container } = mount(<LoginPage />);
    await flush();
    const google = byText(container, 'button', 'Dùng Google')!;
    expect(google.className).not.toContain(ui.btnPrimary);
    click(google);
    await flush();
    expect(sessionStorage.getItem('tubu_return_to')).toBe('/gio-hang');
    expect(mocks.auth.startGoogleLogin).toHaveBeenCalledTimes(1);
    expect((byText(container, 'button', 'Đang chuyển tới Google…') as HTMLButtonElement).disabled).toBe(true);
    expect((byText(container, 'button', 'Đăng nhập với Zalo') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('/dang-nhap — thứ tự nút: cờ loginZaloFirst bật thì Zalo > SĐT > Email, tắt thì Email trước (R55/C1)', () => {
  const emailInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="email"]');
  /** Thứ tự DOM của các khối đăng nhập: Zalo, Email (form hoặc liên kết "Dùng email"), Google. */
  const order = (c: HTMLElement) => {
    const found: [string, Element | null][] = [
      ['email', emailInput(c) ?? byText(c, 'button', 'Dùng email')],
      ['zalo', byText(c, 'button', 'Đăng nhập với Zalo')],
      ['google', byText(c, 'button', 'Dùng Google') ?? byText(c, 'button', 'Đăng nhập với Google')],
    ];
    return found
      .filter(([, el]) => el)
      .sort(([, a], [, b]) => (a!.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      .map(([k]) => k);
  };

  it('cờ TẮT, thiếu hay sai kiểu: Email là lối chính (form mở sẵn), Zalo và Google chỉ là nút phụ bên dưới', async () => {
    for (const cfg of [{ googleLoginConfigured: true }, { googleLoginConfigured: true, loginZaloFirst: false }, { googleLoginConfigured: true, loginZaloFirst: 'true' }]) {
      mocks.config.mockResolvedValue(cfg);
      const { container, unmount } = render(<LoginPage />);
      await flush();
      expect(order(container)).toEqual(['email', 'zalo', 'google']);
      expect(byText(container, 'button', 'Đăng nhập với Zalo')!.className).not.toContain(ui.btnPrimary);
      expect(byText(container, 'button', 'Nhận mã qua Email')!.className).toContain(ui.btnPrimary);
      expect(emailInput(container)).not.toBeNull();
      unmount();
    }
  });

  it('cờ BẬT + Zalo sẵn sàng: cùng thứ tự Zalo, Email, Google; Google chỉ là liên kết phụ', async () => {
    mocks.config.mockResolvedValue({ googleLoginConfigured: true, loginZaloFirst: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(order(container)).toEqual(['zalo', 'email', 'google']);
    expect(byText(container, 'button', 'Dùng Google')!.className).not.toContain(ui.btnPrimary);
    expect(byText(container, 'button', 'Đăng nhập với Google')).toBeNull();
    expect(container.textContent).not.toContain('hoặc');
  });

  it('bấm "Dùng email" mở đúng form Email cũ (EmailLoginForm không bị xoá), liên kết biến mất', async () => {
    mocks.config.mockResolvedValue({ loginZaloFirst: true });
    const { container } = mount(<LoginPage />);
    await flush();
    click(byText(container, 'button', 'Dùng email'));
    await flush();
    expect(emailInput(container)).not.toBeNull();
    expect(byText(container, 'button', 'Nhận mã qua Email')).not.toBeNull();
    expect(byText(container, 'button', 'Dùng email')).toBeNull();
  });

  it('cờ BẬT, Zalo là nút chính vẫn đi đúng luồng: ghi returnTo rồi gọi startZaloLogin', async () => {
    mocks.config.mockResolvedValue({ loginZaloFirst: true });
    mocks.search = new URLSearchParams({ returnTo: '/gio-hang' });
    const { container } = mount(<LoginPage />);
    await flush();
    click(byText(container, 'button', 'Đăng nhập với Zalo'));
    await flush();
    expect(sessionStorage.getItem('tubu_return_to')).toBe('/gio-hang');
    expect(mocks.auth.startZaloLogin).toHaveBeenCalledTimes(1);
  });

  it('cờ BẬT nhưng Zalo chờ duyệt (zalo_unavailable=1), chưa có SĐT: Email là nút chính, Zalo và Google xuống dưới, báo chờ duyệt', async () => {
    mocks.search = new URLSearchParams({ zalo_unavailable: '1' });
    mocks.config.mockResolvedValue({ googleLoginConfigured: true, loginZaloFirst: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="zalo-unavailable"]')).not.toBeNull();
    expect(order(container)).toEqual(['email', 'zalo', 'google']);
    expect(byText(container, 'button', 'Nhận mã qua Email')!.className).toContain(ui.btnPrimary);
    expect(byText(container, 'button', 'Đăng nhập với Zalo')!.className).not.toContain(ui.btnPrimary);
    expect(byText(container, 'button', 'Dùng email')).toBeNull();
  });

  it('cờ BẬT nhưng Zalo chưa cấu hình (zaloLoginConfigured=false): giữ thứ tự cũ, Email là nút chính', async () => {
    mocks.auth.zaloLoginConfigured = false;
    mocks.config.mockResolvedValue({ googleLoginConfigured: true, loginZaloFirst: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(order(container)).toEqual(['email', 'google']);
    expect(byText(container, 'button', 'Nhận mã qua Email')!.className).toContain(ui.btnPrimary);
  });

  it('cờ BẬT, API báo chưa bật Email: chỉ Zalo và Google, không có liên kết "Dùng email"', async () => {
    mocks.config.mockResolvedValue({ googleLoginConfigured: true, loginZaloFirst: true, emailLoginConfigured: false });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(order(container)).toEqual(['zalo', 'google']);
  });
});

describe('R71: Zalo chưa duyệt — nhớ 3 ngày, SĐT/Email lên đầu, lời hứa mã theo cách đăng nhập thật sự cấp mã', () => {
  const VOUCHER = { amount: 70000, minOrder: 199000 };
  const emailInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="email"]');
  const phoneInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="tel"]');
  const before = (a: Element | null, b: Element | null) => !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const benefit = (c: HTMLElement) => c.querySelector('[data-testid="login-benefit"]')?.textContent ?? null;

  it('callback gặp -14029: nhớ vào localStorage rồi về trang đăng nhập', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.search = new URLSearchParams({ error: '-14029' });
    mount(<CallbackPage />);
    await flush();
    expect(zaloUnavailableRemembered()).toBe(true);
  });

  it('đăng nhập Zalo thành công xoá phần nhớ', async () => {
    rememberZaloUnavailable();
    mocks.search = new URLSearchParams({ code: 'abc', state: 's' });
    mount(<CallbackPage />);
    await flush();
    expect(zaloUnavailableRemembered()).toBe(false);
  });

  it('Zalo chạy bình thường (không nhớ gì): thứ tự cũ Zalo > SĐT > Email, hứa mã theo Zalo', async () => {
    mocks.config.mockResolvedValue({ loginZaloFirst: true, phoneLoginConfigured: true, newCustomer: { welcomeVoucher: VOUCHER } });
    const { container } = mount(<LoginPage />);
    await flush();
    const zalo = byText(container, 'button', 'Đăng nhập với Zalo')!;
    expect(zalo.className).toContain(ui.btnPrimary);
    expect(before(zalo, phoneInput(container))).toBe(true);
    expect(before(phoneInput(container), byText(container, 'button', 'Dùng email'))).toBe(true);
    expect(benefit(container)).toBe('Đăng nhập Zalo để nhận ưu đãi thành viên.');
  });

  it('đã nhớ -14029 + SĐT sẵn sàng: SĐT đầu, Dùng email, rồi Zalo dạng phụ rồi Google; không báo lỗi lần này', async () => {
    rememberZaloUnavailable();
    mocks.config.mockResolvedValue({ loginZaloFirst: true, phoneLoginConfigured: true, googleLoginConfigured: true });
    const { container } = mount(<LoginPage />);
    await flush();
    const email = byText(container, 'button', 'Dùng email');
    const zalo = byText(container, 'button', 'Thử đăng nhập Zalo');
    const google = byText(container, 'button', 'Dùng Google');
    expect(phoneInput(container)).not.toBeNull();
    expect(before(phoneInput(container), email) && before(email, zalo) && before(zalo, google)).toBe(true);
    expect(byText(container, 'button', 'Đăng nhập với Zalo')).toBeNull();
    expect(zalo!.className).not.toContain(ui.btnPrimary);
    expect(container.querySelector('[data-testid="zalo-unavailable"]')).toBeNull();
    expect(byText(container, 'a', 'Mở trên Zalo')).toBeNull();
  });

  it('nút Zalo phụ vẫn bấm được (thử lại khi Zalo đã duyệt)', async () => {
    rememberZaloUnavailable();
    mocks.config.mockResolvedValue({ loginZaloFirst: true, phoneLoginConfigured: true });
    mocks.search = new URLSearchParams({ returnTo: '/gio-hang' });
    const { container } = mount(<LoginPage />);
    await flush();
    click(byText(container, 'button', 'Thử đăng nhập Zalo'));
    await flush();
    expect(sessionStorage.getItem('tubu_return_to')).toBe('/gio-hang');
    expect(mocks.auth.startZaloLogin).toHaveBeenCalledTimes(1);
  });

  it('đã nhớ -14029, chưa có SĐT: Email là lối chính (form mở), Zalo xuống dưới dạng phụ', async () => {
    rememberZaloUnavailable();
    mocks.config.mockResolvedValue({ loginZaloFirst: true });
    const { container } = mount(<LoginPage />);
    await flush();
    const zalo = byText(container, 'button', 'Đăng nhập với Zalo')!;
    expect(before(emailInput(container), zalo)).toBe(true);
    expect(zalo.className).not.toContain(ui.btnPrimary);
    expect(byText(container, 'button', 'Nhận mã qua Email')!.className).toContain(ui.btnPrimary);
  });

  it('phần nhớ hết hạn (quá 3 ngày): trở lại thứ tự Zalo đầu', async () => {
    localStorage.setItem('tubu_zalo_unavailable_until', String(Date.now() - 1000));
    mocks.config.mockResolvedValue({ loginZaloFirst: true, phoneLoginConfigured: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(byText(container, 'button', 'Đăng nhập với Zalo')!.className).toContain(ui.btnPrimary);
    expect(byText(container, 'button', 'Thử đăng nhập Zalo')).toBeNull();
  });

  it('vừa bị -14029 (zalo_unavailable=1) + SĐT sẵn sàng: lời báo ngắn nhắc SĐT hoặc Email, không đổ lỗi khách', async () => {
    mocks.search = new URLSearchParams({ zalo_unavailable: '1' });
    mocks.config.mockResolvedValue({ loginZaloFirst: true, phoneLoginConfigured: true });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(container.querySelector('[data-testid="zalo-unavailable"]')!.textContent).toBe(ZALO_UNAVAILABLE_NOTICE_PHONE);
    expect(phoneInput(container)).not.toBeNull();
  });

  it('lời hứa mã: Zalo hết dùng được + SĐT đứng đầu → hứa theo SĐT (SĐT mới cấp mã); không có SĐT → không hứa; Email không bao giờ được hứa', async () => {
    rememberZaloUnavailable();
    mocks.config.mockResolvedValue({ loginZaloFirst: true, phoneLoginConfigured: true, newCustomer: { welcomeVoucher: VOUCHER } });
    const a = mount(<LoginPage />);
    await flush();
    expect(benefit(a.container)).toBe('Đăng nhập bằng số điện thoại để nhận ưu đãi thành viên.');
    expect(benefit(a.container)).not.toMatch(/email|Zalo/i);
    a.unmount();
    mocks.config.mockResolvedValue({ loginZaloFirst: true, newCustomer: { welcomeVoucher: VOUCHER } });
    const b = mount(<LoginPage />);
    await flush();
    expect(benefit(b.container)).toBeNull();
  });

  it('cờ Zalo-đầu tắt: Email chính như trước, không hứa mã dù có voucher', async () => {
    mocks.config.mockResolvedValue({ phoneLoginConfigured: true, newCustomer: { welcomeVoucher: VOUCHER } });
    const { container } = mount(<LoginPage />);
    await flush();
    expect(benefit(container)).toBeNull();
    expect(emailInput(container)).not.toBeNull();
  });
});

describe('/dang-nhap/callback — Zalo chưa duyệt ứng dụng (-14029)', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => undefined));

  it.each([
    [{ error: '-14029', error_description: 'application is not approved' }],
    [{ error_code: '-14029' }],
    [{ error: 'invalid_request', error_description: 'Application is not approved' }],
  ])('Zalo chuyển về kèm %j → trang đăng nhập có ô Email, giữ returnTo, không đổi mã', async (p) => {
    sessionStorage.setItem('tubu_return_to', '/gio-hang');
    mocks.search = new URLSearchParams(p);
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fgio-hang&zalo_unavailable=1');
    expect(mocks.auth.handleCallback).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Đăng nhập chưa thành công');
  });

  it('API đổi mã trả ZALO_APP_NOT_APPROVED → cũng về trang đăng nhập có ô Email, không hiện màn lỗi', async () => {
    mocks.search = new URLSearchParams({ code: 'abc', state: 's' });
    mocks.auth.handleCallback.mockRejectedValue(new ApiError(ZALO_UNAVAILABLE_NOTICE, 503, 'ZALO_APP_NOT_APPROVED'));
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/dang-nhap?zalo_unavailable=1');
    expect(container.textContent).not.toContain('Đăng nhập chưa thành công');
  });

  it('lỗi Zalo khác (access_denied) vẫn hiện màn lỗi như cũ', async () => {
    mocks.search = new URLSearchParams({ error: 'access_denied' });
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Đăng nhập chưa thành công');
  });
});

describe('/dang-nhap/google', () => {
  it('có code + state: đổi mã, về đúng trang đã ghi nhớ', async () => {
    sessionStorage.setItem('tubu_return_to', '/gio-hang');
    mocks.search = new URLSearchParams({ code: 'gcode', state: 'gstate' });
    mount(<GooglePage />);
    await flush();
    expect(mocks.auth.completeGoogleLogin).toHaveBeenCalledWith('gcode', 'gstate');
    expect(mocks.replace).toHaveBeenCalledWith('/gio-hang');
  });

  it.each([
    ['google_unavailable', 'Đăng nhập Google chưa được bật'],
    ['access_denied', 'Bạn đã huỷ đăng nhập Google'],
  ])('?error=%s: câu dễ hiểu, không đổi mã', async (error, text) => {
    mocks.search = new URLSearchParams({ error });
    const { container } = mount(<GooglePage />);
    await flush();
    expect(container.textContent).toContain(text);
    expect(mocks.auth.completeGoogleLogin).not.toHaveBeenCalled();
  });

  it('thiếu state: không gọi API', async () => {
    mocks.search = new URLSearchParams({ code: 'gcode' });
    const { container } = mount(<GooglePage />);
    await flush();
    expect(container.textContent).toContain('Google không gửi kèm mã đăng nhập');
    expect(mocks.auth.completeGoogleLogin).not.toHaveBeenCalled();
  });

  it('API từ chối lượt (GOOGLE_STATE_MISMATCH): câu tiếng Việt của API, nút "Đăng nhập lại" giữ returnTo', async () => {
    sessionStorage.setItem('tubu_return_to', '/gio-hang');
    mocks.search = new URLSearchParams({ code: 'gcode', state: 'gstate' });
    mocks.auth.completeGoogleLogin.mockRejectedValue(
      new ApiError('Phiên đăng nhập Google không hợp lệ hoặc đã hết hạn. Bạn đăng nhập lại nhé.', 401, 'GOOGLE_STATE_MISMATCH'),
    );
    const { container } = mount(<GooglePage />);
    await flush();
    expect(container.textContent).toContain('Phiên đăng nhập Google không hợp lệ');
    expect(byText(container, 'a', 'Đăng nhập lại')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fgio-hang');
  });
});

describe('/dang-nhap — Email kèm Cloudflare Turnstile (w75-02)', () => {
  type WidgetOpts = Record<string, unknown> & { callback: (t: string) => void; 'error-callback': () => void };
  const emailInput = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="email"]');
  const resendButton = (c: HTMLElement) => byText(c, 'button', /^Gửi lại mã/) as HTMLButtonElement;
  const alertText = (c: HTMLElement) => c.querySelector('[role="alert"]')?.textContent ?? null;
  const SENT = { email: 'khach@gmail.com', resendAfterSec: 60, expiresInSec: 600 };
  let widgets: { el: HTMLElement; opts: WidgetOpts }[];
  let outcomes: string[];
  let api: { render: ReturnType<typeof vi.fn>; execute: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    widgets = [];
    outcomes = [];
    let n = 0;
    api = {
      render: vi.fn((el: HTMLElement, opts: WidgetOpts) => {
        widgets.push({ el, opts });
        return 'w1';
      }),
      execute: vi.fn(() => {
        const next = outcomes.shift() ?? `cf-token-${++n}`;
        const o = widgets[0]!.opts;
        setTimeout(() => (next === 'error' ? o['error-callback']() : o.callback(next)), 0);
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    window.turnstile = api as never;
  });
  afterEach(() => {
    delete window.turnstile;
  });

  async function sendEmail(c: HTMLElement) {
    typeInto(emailInput(c), 'khach@gmail.com');
    click(byText(c, 'button', 'Nhận mã qua Email'));
    await flush(8);
  }

  it('máy chủ không bật (không có turnstileSiteKey): không dựng ô kiểm tra, không tải script Cloudflare, API không nhận token', async () => {
    mocks.apiFetch.mockResolvedValue(SENT);
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await sendEmail(container);
    expect(api.render).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="turnstile-box"]')).toBeNull();
    expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/auth/email-otp/request', { method: 'POST', body: { email: 'khach@gmail.com' }, auth: false, timeoutMs: 35_000 });
  });

  it('có khoá: dựng một ô ẩn đúng khoá và hành động; mỗi lần gửi mã (cả "Gửi lại mã") kèm một token mới', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      mocks.config.mockResolvedValue({ turnstileSiteKey: '0xSITE' });
      mocks.apiFetch.mockResolvedValue(SENT);
      const { container } = mount(<LoginPage />);
      await flush();
      await openEmail(container);
      expect(api.render).toHaveBeenCalledTimes(1);
      expect(widgets[0]!.opts).toMatchObject({ sitekey: '0xSITE', action: 'email_otp', execution: 'execute', appearance: 'interaction-only' });
      expect(container.contains(widgets[0]!.el)).toBe(true);
      // Chỉ nhìn lệnh xin mã: hàng đợi analytics dùng chung apiFetch, có thể gửi /events/web ngay sau đó.
      const otpRequests = () => mocks.apiFetch.mock.calls.filter(([path]) => path === '/auth/email-otp/request').map(([, init]) => init);
      const request = (captchaToken: string) => ({ method: 'POST', body: { email: 'khach@gmail.com', captchaToken }, auth: false, timeoutMs: 35_000 });
      await sendEmail(container);
      expect(otpRequests()).toEqual([request('cf-token-1')]);
      expect(container.contains(widgets[0]!.el)).toBe(true);
      act(() => vi.advanceTimersByTime(60_000));
      click(resendButton(container));
      await flush(8);
      expect(otpRequests()).toEqual([request('cf-token-1'), request('cf-token-2')]);
      expect(api.render).toHaveBeenCalledTimes(1);
      expect(api.reset).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Cloudflare báo lỗi: câu tiếng Việt dễ hiểu, không gọi API; bấm lại thì lấy token mới và gửi được', async () => {
    mocks.config.mockResolvedValue({ turnstileSiteKey: '0xSITE' });
    mocks.apiFetch.mockResolvedValue(SENT);
    outcomes = ['error'];
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await sendEmail(container);
    // Chỉ đếm lệnh xin mã: hàng đợi analytics dùng chung apiFetch và tự gửi /events/web khi đủ lô, lúc nào tuỳ số test chạy trước.
    const otpRequests = () => mocks.apiFetch.mock.calls.filter(([path]) => path === '/auth/email-otp/request');
    expect(alertText(container)).toContain('Chưa kiểm tra được bạn không phải máy');
    expect(otpRequests()).toHaveLength(0);
    click(byText(container, 'button', 'Nhận mã qua Email'));
    await flush(8);
    expect(otpRequests()).toHaveLength(1);
  });

  it('Cloudflare ném lỗi thô tiếng Anh khi chạy: khách thấy câu tiếng Việt, không gọi API', async () => {
    mocks.config.mockResolvedValue({ turnstileSiteKey: '0xSITE' });
    mocks.apiFetch.mockResolvedValue(SENT);
    api.execute.mockImplementationOnce(() => {
      throw new Error('Cannot read properties of undefined (reading postMessage)');
    });
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await sendEmail(container);
    expect(alertText(container)).toContain('Chưa kiểm tra được bạn không phải máy');
    expect(alertText(container)).not.toContain('postMessage');
    expect(mocks.apiFetch.mock.calls.filter(([path]) => path === '/auth/email-otp/request')).toHaveLength(0);
  });

  it('API từ chối token (CAPTCHA_FAILED): hiện đúng câu của API, vẫn ở bước nhập email', async () => {
    mocks.config.mockResolvedValue({ turnstileSiteKey: '0xSITE' });
    mocks.apiFetch.mockRejectedValue(new ApiError('Chưa kiểm tra được bạn không phải máy. Bạn thử lại, hoặc đăng nhập bằng Zalo nhé.', 400, 'CAPTCHA_FAILED'));
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await sendEmail(container);
    expect(alertText(container)).toBe('Chưa kiểm tra được bạn không phải máy. Bạn thử lại, hoặc đăng nhập bằng Zalo nhé.');
    expect(emailInput(container)).not.toBeNull();
  });

  it('máy chủ bắt chờ lâu (chờ tăng dần theo người nhận): nút gửi lại đếm theo phút', async () => {
    mocks.apiFetch.mockResolvedValue({ ...SENT, resendAfterSec: 600 });
    const { container } = mount(<LoginPage />);
    await flush();
    await openEmail(container);
    await sendEmail(container);
    expect(resendButton(container).textContent).toBe('Gửi lại mã (10 phút)');
  });
});

describe('Vòng Zalo bị đứt giữa chừng (-14007, 24/12)', () => {
  const attempt = (over: Partial<Parameters<typeof saveZaloAttempt>[0]> = {}) => saveZaloAttempt({ state: 's1', verifier: 'v1', to: '/quay-qua', link: null, ...over });
  const zaloEvents = () => mocks.track.mock.calls.filter((c) => c[0] === 'zalo_login').map((c) => c[1] as Record<string, unknown>);
  const retryBox = (c: HTMLElement) => c.querySelector('[data-testid="zalo-retry"]');
  afterEach(() => vi.useRealTimers());

  it('bấm lùi từ trang lỗi của Zalo, trang tải lại: báo chưa xong, nút Thử lại, cách khác vẫn còn, chỉ một nút Zalo; ghi "back" một lần', async () => {
    mocks.config.mockResolvedValue({ emailLoginConfigured: true, loginZaloFirst: true });
    attempt();
    const { container } = mount(<LoginPage />);
    await flush();
    expect(retryBox(container)?.textContent).toContain('Đăng nhập Zalo chưa xong. Bạn bấm Thử lại hoặc chọn cách khác bên dưới.');
    expect(byText(container, 'button', 'Dùng email')).not.toBeNull();
    expect(byText(container, 'button', 'Đăng nhập với Zalo')).toBeNull();
    click(byText(container, 'button', 'Thử lại'));
    await flush();
    expect(mocks.auth.startZaloLogin).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('tubu_return_to')).toBe('/quay-qua');
    mount(<LoginPage />);
    await flush();
    expect(zaloEvents()).toEqual([{ step: 'back', flow: 'login', webview: false, via: 'desktop', from: '/quay-qua' }]);
  });

  it('bấm lùi, trang dựng lại từ bộ nhớ đệm: nút hết "Đang chuyển…" và hiện Thử lại', async () => {
    const { container } = mount(<LoginPage />);
    await flush();
    click(byText(container, 'button', 'Đăng nhập với Zalo'));
    await flush();
    expect(byText(container, 'button', 'Đang chuyển tới Zalo…')).not.toBeNull();
    attempt();
    const back = new Event('pageshow');
    Object.defineProperty(back, 'persisted', { value: true });
    act(() => void window.dispatchEvent(back));
    expect((byText(container, 'button', 'Thử lại') as HTMLButtonElement).disabled).toBe(false);
  });

  it('mở trang đăng nhập ở tab mới khi lượt Zalo còn dở: món đã chọn về cùng nơi quay lại; tab đã có lựa chọn riêng thì giữ', async () => {
    attempt({ to: '/thanh-toan?can-dang-nhap=1', picked: ['v2'] });
    mount(<LoginPage />);
    await flush();
    expect(recallGuestSelection()).toEqual(['v2']);
    rememberGuestSelection(['v1']);
    mount(<LoginPage />);
    await flush();
    expect(recallGuestSelection()).toEqual(['v1']);
  });

  it('đã đăng nhập xong ở tab khác, tab này tự sang thanh toán: chỉ tính món đã chọn ở tab này', async () => {
    rememberGuestSelection(['v2']);
    mocks.apiFetch.mockResolvedValue({ items: [{ id: 'ci-1', variationId: 'v1', quantity: 1 }, { id: 'ci-2', variationId: 'v2', quantity: 1 }] });
    mocks.auth.status = 'authenticated';
    mocks.search = new URLSearchParams({ returnTo: '/thanh-toan?can-dang-nhap=1' });
    mount(<LoginPage />);
    await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/thanh-toan?can-dang-nhap=1'));
    expect(recallCheckoutSelection()).toEqual(['ci-2']);
    expect(mocks.replace).toHaveBeenCalledTimes(1);
  });

  describe('khách chọn cả giỏ rồi mở trang đăng nhập', () => {
    const TO = '/thanh-toan?can-dang-nhap=1';
    const open = async (returnTo: string | null, flag = true) => {
      mocks.config.mockResolvedValue({ webGuestCartEnabled: flag });
      addGuestLine({ variationId: 'v1', slug: 'sp-1', quantity: 1 });
      addGuestLine({ variationId: 'v2', slug: 'sp-2', quantity: 1 });
      mocks.search = new URLSearchParams(returnTo ? { returnTo } : {});
      mount(<LoginPage />);
      await flush(4);
    };

    it.each([
      ['bấm từ giỏ', null],
      ['vào thẳng thanh toán', undefined],
    ])('%s: nhớ đúng các món đang thấy, với giỏ khách vẫn là cả giỏ', async (_name, stored) => {
      if (stored === null) rememberGuestSelection(null);
      await open(TO);
      expect(recallGuestPick()).toEqual(['v1', 'v2']);
      expect(recallGuestSelection()).toBeNull();
    });

    it('đã chọn một phần: giữ nguyên phần đó', async () => {
      rememberGuestSelection(['v2']);
      await open(TO);
      expect(recallGuestPick()).toEqual(['v2']);
    });

    it.each([
      ['đăng nhập để về giỏ', '/gio-hang', true],
      ['giỏ khách đang tắt', TO, false],
    ])('%s: không nhớ', async (_name, returnTo, flag) => {
      await open(returnTo, flag);
      expect(recallGuestPick()).toBeUndefined();
    });

    it('mở lại ở tab mới khi lượt Zalo còn dở: các món đã thấy về cùng nơi quay lại', async () => {
      mocks.config.mockResolvedValue({ webGuestCartEnabled: true });
      attempt({ to: TO, picked: null, seen: ['v1'] });
      mount(<LoginPage />);
      await flush();
      expect(recallGuestPick()).toEqual(['v1']);
      expect(recallGuestSelection()).toBeNull();
    });

    it('tab khác đăng nhập và gộp xong, tab này tự sang thanh toán: không tính món cũ của tài khoản', async () => {
      rememberGuestSelection(null, ['v1', 'v2']);
      mocks.apiFetch.mockResolvedValue({ items: ['cu', '1', '2'].map((k) => ({ id: `ci-${k}`, variationId: `v${k}`, quantity: 1 })) });
      mocks.auth.status = 'authenticated';
      mocks.search = new URLSearchParams({ returnTo: TO });
      mount(<LoginPage />);
      await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(TO));
      expect(recallCheckoutSelection()).toEqual(['ci-1', 'ci-2']);
    });
  });

  const clickLink = (href: string) => {
    const a = document.createElement('a');
    a.href = href;
    a.addEventListener('click', (e) => e.preventDefault());
    document.body.append(a);
    a.click();
    a.remove();
  };
  it.each([
    ['trang đã đổi', () => window.history.pushState(null, '', '/san-pham')],
    ['trang mới còn đang tải', () => clickLink('/san-pham')],
  ])('khách bấm sang trang khác trong lúc chờ chuyển lựa chọn (%s): không kéo về thanh toán', async (_name, goAway) => {
    rememberGuestSelection(['v2']);
    let answer: (v: unknown) => void = () => {};
    mocks.apiFetch.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    mocks.auth.status = 'authenticated';
    mocks.search = new URLSearchParams({ returnTo: '/thanh-toan?can-dang-nhap=1' });
    mount(<LoginPage />);
    await vi.waitFor(() => expect(mocks.apiFetch).toHaveBeenCalled());
    goAway();
    answer({ items: [{ id: 'ci-2', variationId: 'v2', quantity: 1 }] });
    await vi.waitFor(() => expect(recallCheckoutSelection()).toEqual(['ci-2']));
    await flush(4);
    window.history.replaceState(null, '', '/');
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each([
    ['sang trang khác: ở lại trang đó', '/san-pham', 0],
    ['Thử lại (trang đăng nhập): vẫn đưa về thanh toán', '/dang-nhap', 1],
  ])('trang nhận mã, khách bấm trong lúc đang gộp giỏ, %s', async (_name, href, times) => {
    attempt({ to: '/thanh-toan?can-dang-nhap=1' });
    let finish: () => void = () => {};
    mocks.auth.handleCallback.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    mocks.search = new URLSearchParams({ code: 'abc', state: 's1' });
    mount(<CallbackPage />);
    await flush();
    expect(mocks.auth.handleCallback).toHaveBeenCalled();
    clickLink(href);
    finish();
    await flush(4);
    expect(mocks.replace).toHaveBeenCalledTimes(times);
    expect(sessionStorage.getItem('tubu_return_to')).toBeNull();
  });

  it.each([
    ['vừa bấm: ở lại trang đó', 0, 0],
    ['bấm đã lâu mà trang kia không mở được: đăng nhập xong vẫn đi tiếp', LEFT_CLICK_TTL_MS + 1, 1],
  ])('trang nhận mã Google, khách bấm sang trang khác, %s', async (_name, waited, times) => {
    let finish: () => void = () => {};
    mocks.auth.completeGoogleLogin.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    mocks.search = new URLSearchParams({ code: 'gcode', state: 'gstate' });
    mount(<GooglePage />);
    await flush();
    clickLink('/san-pham');
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + waited);
    finish();
    await flush(4);
    expect(mocks.replace).toHaveBeenCalledTimes(times);
  });

  it('không có lượt dở: không báo gì', async () => {
    const { container } = mount(<LoginPage />);
    await flush();
    expect(retryBox(container)).toBeNull();
    expect(zaloEvents()).toEqual([]);
  });

  it('bấm rồi mà 5 giây sau vẫn ở đây: có lời và bấm lại được', async () => {
    const { container } = mount(<LoginPage />);
    await flush();
    vi.useFakeTimers();
    click(byText(container, 'button', 'Đăng nhập với Zalo'));
    expect((byText(container, 'button', 'Đang chuyển tới Zalo…') as HTMLButtonElement).disabled).toBe(true);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(retryBox(container)?.textContent).toContain('Zalo mở hơi lâu.');
    expect((byText(container, 'button', 'Thử lại') as HTMLButtonElement).disabled).toBe(false);
    click(byText(container, 'button', 'Thử lại'));
    expect((byText(container, 'button', 'Đang chuyển tới Zalo…') as HTMLButtonElement).disabled).toBe(true);
    act(() => void vi.advanceTimersByTime(5_000));
    expect((byText(container, 'button', 'Thử lại') as HTMLButtonElement).disabled).toBe(false);
  });

  it('máy đang nhớ Zalo chưa duyệt mà khách vẫn thử rồi bấm lùi: vẫn có lời báo, vẫn một nút Zalo', async () => {
    mocks.config.mockResolvedValue({ emailLoginConfigured: true, loginZaloFirst: true });
    rememberZaloUnavailable();
    attempt();
    const { container } = mount(<LoginPage />);
    await flush();
    expect(retryBox(container)?.textContent).toContain('Đăng nhập Zalo chưa xong.');
    expect(Array.from(container.querySelectorAll('button')).filter((b) => /Zalo|Thử lại/.test(b.textContent ?? ''))).toHaveLength(1);
  });

  it('gắn Zalo cho tài khoản Email quá 5 giây: Thử lại về trang có ô xác minh, không sang trang đăng nhập', async () => {
    attempt({ link: 'u-mail', to: '/tai-khoan/ho-so#xac-minh-zalo' });
    mocks.auth = { ...mocks.auth, status: 'authenticated', user: { id: 'u-mail' } };
    mocks.auth.completeZaloLink.mockReturnValue(new Promise(() => undefined));
    mocks.search = new URLSearchParams({ code: 'c', state: 's1' });
    vi.useFakeTimers();
    const { container } = mount(<CallbackPage />);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(mocks.auth.completeZaloLink).toHaveBeenCalledWith('c', 's1');
    expect(byText(container, 'a', 'Thử lại')?.getAttribute('href')).toBe('/tai-khoan/ho-so#xac-minh-zalo');
  });

  it('lượt gắn Zalo không bao giờ thành đăng nhập, kể cả khi sessionStorage không ghi được', async () => {
    attempt({ link: 'u-mail' });
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (this === sessionStorage) throw new DOMException('quota');
      real.call(this, k, v);
    });
    mocks.auth = { ...mocks.auth, status: 'authenticated', user: { id: 'u-mail' } };
    mocks.search = new URLSearchParams({ code: 'c', state: 's1' });
    mount(<CallbackPage />);
    await flush();
    expect(mocks.auth.handleCallback).not.toHaveBeenCalled();
    expect(mocks.auth.completeZaloLink).toHaveBeenCalledWith('c', 's1');
  });

  it('mở lại địa chỉ lỗi cũ ở tab khác: không dọn lượt đang chờ', async () => {
    attempt({ state: 's2' });
    mocks.search = new URLSearchParams({ error: 'access_denied', state: 's-cu' });
    mount(<CallbackPage />);
    await flush();
    expect(pendingZaloLogin()?.state).toBe('s2');
  });

  it('Zalo trả về ở tab mới (sessionStorage trống): vẫn đổi mã và về đúng /quay-qua', async () => {
    attempt();
    mocks.search = new URLSearchParams({ code: 'c', state: 's1' });
    mount(<CallbackPage />);
    await flush();
    expect(mocks.auth.handleCallback).toHaveBeenCalledWith('c', 's1');
    expect(mocks.replace).toHaveBeenCalledWith('/quay-qua');
    expect(zaloEvents()).toEqual([{ step: 'ok', flow: 'login', webview: false, via: 'desktop', from: '/quay-qua' }]);
  });

  it('đổi mã hỏng ở tab mới: "Đăng nhập lại" vẫn mang /quay-qua', async () => {
    attempt();
    mocks.auth.handleCallback.mockRejectedValue(new ApiError('invalid code', 401));
    mocks.search = new URLSearchParams({ code: 'c', state: 's1' });
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(byText(container, 'a', 'Đăng nhập lại')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fquay-qua');
    expect(zaloEvents()).toEqual([{ step: 'error', flow: 'login', webview: false, via: 'desktop', from: '/quay-qua', reason: 'exchange' }]);
  });

  it('WebView tải lại trang nhận mã sau khi đã đăng nhập: chờ khôi phục phiên rồi đi tiếp, không đổi mã lần hai, không báo lỗi', async () => {
    attempt();
    takeZaloAttempt('s1');
    localStorage.setItem('tubu_web_session', '1');
    mocks.auth.initialized = false;
    mocks.search = new URLSearchParams({ code: 'c', state: 's1' });
    const r = mount(<CallbackPage />);
    await flush();
    expect(mocks.replace).not.toHaveBeenCalled();
    mocks.auth = { ...mocks.auth, initialized: true, status: 'authenticated' };
    act(() => r.root.render(<QueryClientProvider client={new QueryClient()}><CallbackPage /></QueryClientProvider>));
    await flush();
    expect(mocks.replace).toHaveBeenCalledWith('/quay-qua');
    expect(mocks.auth.handleCallback).not.toHaveBeenCalled();
    expect(r.container.textContent).not.toContain('chưa thành công');
  });

  it('khách từ chối và Zalo không trả state: vẫn giữ nơi quay lại, lượt dở được dọn', async () => {
    attempt();
    mocks.search = new URLSearchParams({ error: 'access_denied' });
    const { container } = mount(<CallbackPage />);
    await flush();
    expect(byText(container, 'a', 'Đăng nhập lại')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fquay-qua');
    expect(pendingZaloLogin()).toBeNull();
    expect(zaloEvents()[0]).toMatchObject({ step: 'error', reason: 'denied' });
  });

  it('API đang thay bản: báo chờ, không mời "Thử lại" vì bấm vào là bỏ mất lần đăng nhập đang chờ', () => {
    attempt();
    mocks.auth.handleCallback.mockReturnValue(new Promise(() => undefined));
    mocks.search = new URLSearchParams({ code: 'c', state: 's1' });
    vi.useFakeTimers();
    const { container } = mount(<CallbackPage />);
    act(() => void window.dispatchEvent(new Event('tubu:api-away')));
    act(() => void vi.advanceTimersByTime(20_000));
    expect(container.textContent).toContain('Tubu Tree đang cập nhật. Bạn chờ thêm chút nhé.');
    expect(container.textContent).not.toContain('Mạng đang chậm');
    expect(byText(container, 'a', 'Thử lại')).toBeNull();
    expect(byText(container, 'a', 'Về trang chủ')).toBeNull();
  });

  it('đổi mã quá 5 giây: có lời, có Thử lại giữ nơi quay lại và Về trang chủ', async () => {
    attempt();
    mocks.auth.handleCallback.mockReturnValue(new Promise(() => undefined));
    mocks.search = new URLSearchParams({ code: 'c', state: 's1' });
    vi.useFakeTimers();
    const { container } = mount(<CallbackPage />);
    expect(container.textContent).toContain('Đang đăng nhập…');
    expect(byText(container, 'a', 'Thử lại')).toBeNull();
    act(() => void vi.advanceTimersByTime(5_000));
    expect(container.textContent).toContain('Mạng đang chậm. Bạn chờ thêm chút hoặc thử lại nhé.');
    expect(byText(container, 'a', 'Thử lại')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fquay-qua');
    expect(byText(container, 'a', 'Về trang chủ')).not.toBeNull();
  });
});
