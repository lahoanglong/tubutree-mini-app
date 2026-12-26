// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

// Khách bấm một nút cần đăng nhập: trang đăng nhập nói vì sao, đăng nhập xong thì việc đó chạy tiếp, không bắt bấm lại.

const mocks = vi.hoisted(() => ({
  phase: 'guest' as string,
  push: vi.fn(),
  replace: vi.fn(),
  search: new URLSearchParams(),
  get: vi.fn(),
  post: vi.fn(),
  zalo: true,
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase, useAuthRestoring: () => false }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: null, status: 'idle', zaloLoginConfigured: mocks.zalo, startZaloLogin: vi.fn(), startGoogleLogin: vi.fn(), retrySession: vi.fn() }),
  useOptionalAuth: () => null,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => mocks.search,
  usePathname: () => '/',
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));

import LoginPage from '@/app/dang-nhap/page';
import { GroupBuyView } from '@/app/mua-chung/group-buy-view';
import { PdpGroupBuyRow } from '@/app/san-pham/[slug]/pdp-extras';
import { WishlistHeart } from '@/components/catalog/wishlist-heart';
import { ApiError } from '@/lib/client-api';
import { rememberLoginIntent, takeLoginIntent } from '@/lib/login-intent';
import { NOTICE_EVENT } from '@/lib/notice';

const GROUP = {
  id: 'a',
  product: { name: 'Sản phẩm a', slug: 'sp-a', thumbnail: null },
  targetSize: 5,
  currentSize: 2,
  unitPrice: 80_000,
  basePrice: 100_000,
  discountPct: 20,
  status: 'OPEN',
  expiresAt: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
  joined: false,
  isOwner: false,
};
let config: Record<string, unknown> = {};
let mounted: Rendered[] = [];
const mount = async (ui: ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  await flush(6);
  return r;
};
const leave = () => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
};

beforeEach(() => {
  sessionStorage.clear();
  mocks.phase = 'guest';
  mocks.zalo = true;
  mocks.push.mockReset();
  mocks.search = new URLSearchParams();
  config = {};
  mocks.get.mockReset().mockImplementation(async (path: string) => (path === '/config/public' ? config : path === '/group-buy' ? [GROUP] : path.startsWith('/group-buy/') ? GROUP : []));
  mocks.post.mockReset().mockResolvedValue({ id: 'g9', status: 'OPEN' });
  window.history.replaceState(null, '', '/san-pham/dau-goi?ref=A');
});
afterEach(leave);

describe('trang đăng nhập nói vì sao khách được đưa tới', () => {
  const GENERIC = 'Mua sắm, tích Điểm Xanh và theo dõi đơn hàng.';
  const open = async (returnTo?: string) => {
    mocks.search = new URLSearchParams(returnTo ? { returnTo } : {});
    return (await mount(<LoginPage />)).container;
  };

  it.each([
    ['wishlist', 'Đăng nhập xong, món vừa chọn sẽ được lưu vào Yêu thích.'],
    // Máy chủ chỉ cho tài khoản Zalo hoặc đã xác minh SĐT mua chung: nói trước, không hứa suông với khách chọn Email hay Google.
    ['group', 'Đăng nhập để mở nhóm mua chung. Cần tài khoản Zalo hoặc số điện thoại đã xác minh.'],
    ['join', 'Đăng nhập để vào nhóm mua chung. Cần tài khoản Zalo hoặc số điện thoại đã xác minh.'],
    ['restock', 'Đăng nhập xong, Tubu Tree sẽ báo bạn khi món này có hàng.'],
    ['ask', 'Đăng nhập xong, câu hỏi vừa chọn sẽ được gửi cho Trợ lý AI.'],
  ] as const)('%s: thay câu chung bằng đúng lý do', async (kind, text) => {
    rememberLoginIntent({ kind, id: 'x', path: '/san-pham/dau-goi' });
    const c = await open('/san-pham/dau-goi');
    expect(c.textContent).toContain(text);
    expect(c.textContent).not.toContain(GENERIC);
  });

  it('tự mở trang đăng nhập, không từ nút nào: câu chung, và bỏ việc còn sót', async () => {
    rememberLoginIntent({ kind: 'wishlist', id: 'x', path: '/san-pham/dau-goi' });
    expect((await open()).textContent).toContain(GENERIC);
    expect(takeLoginIntent('wishlist')).toBeNull();
  });

  it('đăng nhập hỏng rồi mở lại trang đăng nhập: lý do vẫn còn', async () => {
    rememberLoginIntent({ kind: 'group', id: 'x', path: '/san-pham/dau-goi' });
    await open('/san-pham/dau-goi');
    leave();
    expect((await open('/san-pham/dau-goi')).textContent).toContain('Đăng nhập để mở nhóm mua chung.');
  });

  it('web đang tạm ngưng đăng nhập: không hứa làm tiếp', async () => {
    mocks.zalo = false;
    config = { emailLoginConfigured: false, googleLoginConfigured: false };
    rememberLoginIntent({ kind: 'wishlist', id: 'x', path: '/san-pham/dau-goi' });
    expect((await open('/san-pham/dau-goi')).textContent).not.toContain('Đăng nhập xong');
  });
});

describe('đăng nhập xong thì làm tiếp', () => {
  it('Yêu thích: nhớ món và đúng nơi quay lại', async () => {
    const { container } = await mount(<WishlistHeart productId="p1" />);
    click(container.querySelector('button'));
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsan-pham%2Fdau-goi%3Fref%3DA');
    expect(takeLoginIntent('wishlist')).toEqual({ kind: 'wishlist', id: 'p1', path: '/san-pham/dau-goi?ref=A' });
  });

  it('Mở nhóm ở trang món: quay lại thì mở tiếp đúng một lần', async () => {
    click((await mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />)).container.querySelector('button'));
    leave();
    mocks.phase = 'authenticated';
    mocks.push.mockReset();
    await mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith('/mua-chung/g9?moi=1');
    leave();
    await mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it('Mở nhóm: đang ở trang món khác thì không mở', async () => {
    rememberLoginIntent({ kind: 'group', id: 'p1', path: '/san-pham/dau-goi' });
    mocks.phase = 'authenticated';
    await mount(<PdpGroupBuyRow productId="p2" slug="mon-khac" />);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('Mở nhóm: bấm lúc đang khôi phục phiên thì nút báo bận, có phiên thì mở một lần', async () => {
    mocks.phase = 'loading';
    const r = await mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    const btn = r.container.querySelector('button')!;
    click(btn);
    click(btn);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    mocks.phase = 'authenticated';
    await act(async () => r.root.render(<QueryClientProvider client={new QueryClient()}><PdpGroupBuyRow productId="p1" slug="dau-goi" /></QueryClientProvider>));
    await flush(6);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it('Mở nhóm ở trang Mua chung: quay lại thì mở tiếp cho món đã chọn', async () => {
    rememberLoginIntent({ kind: 'group', id: 'p7', path: '/mua-chung' });
    mocks.phase = 'authenticated';
    await mount(<GroupBuyView />);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post.mock.calls[0]![1]).toMatchObject({ productId: 'p7' });
    expect(mocks.push).toHaveBeenCalledWith('/mua-chung/g9?moi=1');
  });

  it('Tham gia nhóm được mời: quay lại thì vào tiếp đúng nhóm', async () => {
    const { container } = await mount(<GroupBuyView invitedId="a" />);
    click(Array.from(container.querySelectorAll('button')).find((b) => /^Đăng nhập để tham gia/.test((b.textContent ?? '').trim()))!);
    leave();
    mocks.phase = 'authenticated';
    await mount(<GroupBuyView invitedId="a" />);
    expect(mocks.post.mock.calls.map((x) => x[0])).toEqual(['/group-buy/a/join']);
  });

  it('Tham gia nhóm mà khách vốn đã ở trong nhóm: không gửi lệnh, không báo lỗi', async () => {
    rememberLoginIntent({ kind: 'join', id: 'a', path: '/mua-chung/a' });
    mocks.phase = 'authenticated';
    const inside = { ...GROUP, joined: true };
    mocks.get.mockImplementation(async (path: string) => (path === '/config/public' ? config : path === '/group-buy' ? [inside] : path.startsWith('/group-buy/') ? inside : []));
    const { container } = await mount(<GroupBuyView invitedId="a" />);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('Mở nhóm ở trang món mà máy chủ từ chối (tài khoản Email chưa xác minh SĐT): báo ở ô nổi, vì hàng nút nằm dưới màn đầu', async () => {
    const heard: string[] = [];
    const hear = (e: Event) => void heard.push(String((e as CustomEvent).detail));
    window.addEventListener(NOTICE_EVENT, hear);
    const reason = 'Ưu đãi này cần tài khoản đã xác minh số điện thoại.';
    mocks.post.mockRejectedValue(new ApiError(reason, 400));
    rememberLoginIntent({ kind: 'group', id: 'p1', path: '/san-pham/dau-goi' });
    mocks.phase = 'authenticated';
    const { container } = await mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    window.removeEventListener(NOTICE_EVENT, hear);
    expect(heard).toEqual([reason]);
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(reason);
  });
});
