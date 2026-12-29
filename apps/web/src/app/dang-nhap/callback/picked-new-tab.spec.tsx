// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

// iPhone: Zalo trả khách về ở một tab Safari mới (sessionStorage trống). Món khách đã chọn ở giỏ phải theo lượt đăng nhập sang tab đó.

const m = vi.hoisted(() => ({
  search: new URLSearchParams(),
  replace: vi.fn(),
  apiFetch: vi.fn(),
  getCart: vi.fn(),
  addToCart: vi.fn(),
}));
vi.mock('next/navigation', () => {
  const router = { replace: m.replace, push: vi.fn(), prefetch: vi.fn() };
  return { useRouter: () => router, useSearchParams: () => m.search, usePathname: () => '/dang-nhap/callback' };
});
vi.mock('@/lib/client-api', async (orig) => ({
  ...(await orig<typeof import('@/lib/client-api')>()),
  apiFetch: m.apiFetch,
  restoreSession: vi.fn().mockResolvedValue({ kind: 'dead' }),
}));
vi.mock('@/lib/shop-client', async (orig) => ({
  ...(await orig<typeof import('@/lib/shop-client')>()),
  getCart: m.getCart,
  addToCart: m.addToCart,
  getProductStock: vi.fn(async () => ({ v1: 5, v2: 5 })),
}));

import { AuthProvider, useAuth } from '@/lib/auth-context';
import { recallCheckoutSelection, recallGuestSelection, rememberCheckoutSelection, rememberGuestSelection } from '@/lib/checkout-selection';
import { resetGuestMergeForTest } from '@/lib/guest-cart/merge';
import { addGuestLine } from '@/lib/guest-cart/store';
import { rememberReturnTo } from '@/lib/return-to';
import { saveZaloAttempt } from '@/lib/zalo-oauth-attempt';
import CallbackPage from './page';

const LOGIN = { accessToken: 'at', refreshToken: '', user: { id: 'u1', fullName: 'An', avatarUrl: null, role: 'CUSTOMER', pointsBalance: 0, walletBalance: 0, referralCode: 'R' } };
const TO = '/thanh-toan?can-dang-nhap=1';

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['public-config'], { webGuestCartEnabled: true, freeshipThreshold: 199_000 });
  mounted.push(render(<AuthProvider>{ui}</AuthProvider>, qc));
};
const closeTab = () => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
  sessionStorage.clear();
};

let openZaloLogin: ReturnType<typeof useAuth>['openZaloLogin'];
function Grab() {
  openZaloLogin = useAuth().openZaloLogin;
  return null;
}
/** Bấm Đăng nhập với Zalo ở tab đang có giỏ; trang nhận mã sau đó mở ở tab mới. */
const leaveForZalo = async (picked: string[] | null, seen?: string[]) => {
  rememberGuestSelection(picked, seen);
  rememberReturnTo(TO);
  mount(<Grab />);
  await flush(4);
  expect(openZaloLogin({ state: 's1', verifier: 'ver', url: 'https://oauth.zaloapp.com/' })).toBe(true);
  closeTab();
};
const comeBack = (params: Record<string, string>) => {
  m.search = new URLSearchParams({ state: 's1', ...params });
  mount(<CallbackPage />);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetGuestMergeForTest();
  m.replace.mockReset();
  m.apiFetch.mockReset().mockResolvedValue(LOGIN);
  const items = [{ id: 'ci-1', variationId: 'v1', quantity: 1 }, { id: 'ci-2', variationId: 'v2', quantity: 1 }];
  m.addToCart.mockReset().mockResolvedValue({ items });
  m.getCart.mockReset().mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items });
  addGuestLine({ variationId: 'v1', slug: 'sp-1', quantity: 1 });
  addGuestLine({ variationId: 'v2', slug: 'sp-2', quantity: 1 });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  closeTab();
  vi.restoreAllMocks();
});

describe('Đăng nhập Zalo quay về ở tab mới', () => {
  it('khách chỉ chọn một món: thanh toán của tài khoản chỉ tính món đó', async () => {
    await leaveForZalo(['v2']);
    comeBack({ code: 'abc' });
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith(TO));
    expect(recallCheckoutSelection()).toEqual(['ci-2']);
  });

  it('khách chọn cả giỏ, giỏ tài khoản có món cũ: không tính món cũ', async () => {
    const old = { id: 'ci-cu', variationId: 'v-cu', quantity: 1 };
    const items = [old, { id: 'ci-1', variationId: 'v1', quantity: 1 }, { id: 'ci-2', variationId: 'v2', quantity: 1 }];
    m.getCart.mockReset().mockResolvedValueOnce({ items: [old] }).mockResolvedValue({ items });
    await leaveForZalo(null, ['v1', 'v2']);
    comeBack({ code: 'abc' });
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith(TO));
    expect(recallCheckoutSelection()).toEqual(['ci-1', 'ci-2']);
  });

  it('khách chọn cả giỏ: thanh toán cả giỏ', async () => {
    await leaveForZalo(null);
    comeBack({ code: 'abc' });
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith(TO));
    expect(recallCheckoutSelection()).toBeUndefined();
  });

  it('phiên hết hạn khi đang thanh toán một phần giỏ, chưa chọn gì ở giỏ khách, Zalo quay về đúng tab cũ: vẫn chỉ tính phần đó', async () => {
    rememberCheckoutSelection(['ci-1']);
    rememberReturnTo(TO);
    mount(<Grab />);
    await flush(4);
    expect(openZaloLogin({ state: 's1', verifier: 'ver', url: 'https://oauth.zaloapp.com/' })).toBe(true);
    mounted.forEach((r) => r.unmount());
    mounted = [];
    comeBack({ code: 'abc' });
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith(TO));
    expect(recallCheckoutSelection()).toEqual(['ci-1']);
  });

  it('khách từ chối cấp quyền: lựa chọn vẫn còn cho lần đăng nhập kế ở tab mới', async () => {
    await leaveForZalo(['v2']);
    comeBack({ error: 'access_denied' });
    await flush(4);
    expect(recallGuestSelection()).toEqual(['v2']);
  });

  it('lượt đã mở từ bản web trước, không mang lựa chọn: giữ lựa chọn đang có trong tab', async () => {
    saveZaloAttempt({ state: 's1', verifier: 'ver', to: TO, link: null });
    rememberGuestSelection(['v1']);
    comeBack({ error: 'access_denied' });
    await flush(4);
    expect(recallGuestSelection()).toEqual(['v1']);
  });
});
