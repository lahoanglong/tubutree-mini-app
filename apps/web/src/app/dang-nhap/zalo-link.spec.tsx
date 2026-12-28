// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, flush, render, type Rendered } from '@/test-utils/dom';
import { rememberZaloUnavailable } from '@/lib/zalo-unavailable';
import type { ZaloOAuthRequest } from '@/lib/zalo-oauth-request';

// Nút Zalo khi địa chỉ đã tính sẵn: một liên kết thật, bấm thì ghi lượt rồi để trình duyệt tự đi. Lối nút thường (chưa tính được) ở login-flow.spec.

const mocks = vi.hoisted(() => ({
  auth: {
    status: 'idle',
    initialized: true,
    zaloLoginConfigured: true,
    user: null,
    startZaloLogin: vi.fn(),
    openZaloLogin: vi.fn(),
    startGoogleLogin: vi.fn(),
    loginWithEmailOtp: vi.fn(),
  },
  config: vi.fn(),
  made: 0,
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/zalo-oauth-request', () => ({
  createZaloOAuthRequest: async (): Promise<ZaloOAuthRequest> => {
    const n = ++mocks.made;
    return { state: `s${n}`, verifier: `v${n}`, url: `https://oauth.zaloapp.com/v4/permission?state=s${n}` };
  },
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.config(...a) } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getPublicSupport: async () => ({ hotline: '1900 1234', email: 'a@b.vn' }),
}));

import LoginPage from './page';

const FB_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/540.0.0.40.70]';

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<LoginPage />);
  mounted.push(r);
  await flush();
  return r.container;
};
const link = (c: HTMLElement) => c.querySelector<HTMLAnchorElement>('a[href^="https://oauth.zaloapp.com/"]');
/** Bấm và cho biết trình duyệt có được đi theo liên kết không. */
const tap = (el: HTMLElement) => {
  let follows = false;
  // jsdom không điều hướng được: đọc kết quả ở cuối đường nổi bọt rồi mới chặn.
  const end = (e: Event) => {
    follows = !e.defaultPrevented;
    e.preventDefault();
  };
  window.addEventListener('click', end, { once: true });
  act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  return follows;
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  mocks.made = 0;
  mocks.auth.startZaloLogin.mockReset();
  mocks.auth.openZaloLogin.mockReset().mockReturnValue(true);
  mocks.config.mockReset().mockResolvedValue({ emailLoginConfigured: true, loginZaloFirst: true });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('/dang-nhap: nút Zalo là liên kết thật', () => {
  it('bấm: ghi đúng lượt của địa chỉ đang hiện rồi để trình duyệt đi; bấm tiếp trong lúc chờ thì chặn', async () => {
    const c = await mount();
    const a = link(c)!;
    expect(a.textContent).toBe('Đăng nhập với Zalo');
    expect(tap(a)).toBe(true);
    expect(mocks.auth.openZaloLogin).toHaveBeenCalledWith(expect.objectContaining({ state: 's1', url: a.href }));
    expect(tap(link(c)!)).toBe(false);
    expect(mocks.auth.openZaloLogin).toHaveBeenCalledTimes(1);
    expect(mocks.auth.startZaloLogin).not.toHaveBeenCalled();
  });

  it('không ghi được lượt: ở lại trang, báo lỗi, bấm lại được', async () => {
    mocks.auth.openZaloLogin.mockImplementationOnce(() => {
      throw new Error('Máy đang mất mạng. Bạn kiểm tra kết nối rồi bấm lại nhé.');
    });
    const c = await mount();
    expect(tap(link(c)!)).toBe(false);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Máy đang mất mạng.');
    expect(tap(link(c)!)).toBe(true);
  });

  it('bấm lùi, trang dựng lại từ bộ nhớ đệm: nút mở lại với một lượt mới', async () => {
    const c = await mount();
    tap(link(c)!);
    const back = new Event('pageshow');
    Object.defineProperty(back, 'persisted', { value: true });
    act(() => void window.dispatchEvent(back));
    await flush();
    expect(link(c)!.href).toContain('state=s2');
    expect(tap(link(c)!)).toBe(true);
    expect(mocks.auth.openZaloLogin).toHaveBeenLastCalledWith(expect.objectContaining({ state: 's2' }));
  });

  it('5 giây sau vẫn ở đây: hộp Thử lại mang lượt mới', async () => {
    const c = await mount();
    vi.useFakeTimers();
    tap(link(c)!);
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
    expect(c.querySelector('[data-testid="zalo-retry"]')).not.toBeNull();
    expect(link(c)!.textContent).toBe('Thử lại');
    expect(link(c)!.href).toContain('state=s2');
  });
});

describe('/dang-nhap: trình duyệt không mở được app Zalo', () => {
  beforeEach(() => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(FB_IPHONE);
  });

  it('báo trước, mở sẵn form Email', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="zalo-no-app"]')).not.toBeNull();
    expect(c.querySelector('input[type="email"]')).not.toBeNull();
  });

  it('Zalo chưa duyệt, SĐT đứng đầu: không báo về app Zalo, form Email vẫn thu gọn', async () => {
    rememberZaloUnavailable();
    mocks.config.mockResolvedValue({ emailLoginConfigured: true, loginZaloFirst: true, phoneLoginConfigured: true });
    const c = await mount();
    expect(c.querySelector('input[type="tel"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="zalo-no-app"]')).toBeNull();
    expect(c.querySelector('input[type="email"]')).toBeNull();
    expect(byText(c, 'button', 'Dùng email')).not.toBeNull();
  });
});
