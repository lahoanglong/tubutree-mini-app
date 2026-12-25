// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ phase: 'guest', pathname: '/dang-nhap', http: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: mocks.http }));

import { openLoginIntent, rememberLoginIntent, takeLoginIntent } from '@/lib/login-intent';
import { NOTICE_EVENT } from '@/lib/notice';
import { LoginIntentRunner } from './login-intent-runner';

const PATH = '/san-pham/a';
const said: string[] = [];
const hear = (e: Event) => void said.push(String((e as CustomEvent).detail));
let r: Rendered;
let qc: QueryClient;
const go = async (phase: string, pathname: string) => {
  Object.assign(mocks, { phase, pathname });
  await act(async () => r.root.render(<QueryClientProvider client={qc}><LoginIntentRunner /></QueryClientProvider>));
  await flush(8);
};

beforeAll(() => import('./catalog/wishlist-heart'));
beforeEach(() => {
  sessionStorage.clear();
  said.length = 0;
  Object.assign(mocks, { phase: 'guest', pathname: '/dang-nhap' });
  mocks.http.get.mockReset().mockResolvedValue([]);
  mocks.http.post.mockReset().mockResolvedValue({ ok: true });
  window.addEventListener(NOTICE_EVENT, hear);
  qc = new QueryClient();
  rememberLoginIntent({ kind: 'wishlist', id: 'p1', path: PATH });
  r = render(<LoginIntentRunner />, qc);
});
afterEach(() => {
  window.removeEventListener(NOTICE_EVENT, hear);
  r.unmount();
});

describe('LoginIntentRunner', () => {
  it('đăng nhập xong, rời trang đăng nhập: lưu Yêu thích đúng một lần và báo', async () => {
    openLoginIntent(PATH);
    await go('authenticated', '/dang-nhap/callback');
    expect(mocks.http.post).not.toHaveBeenCalled();
    await go('authenticated', PATH);
    await go('authenticated', '/gio-hang');
    expect(mocks.http.post.mock.calls).toEqual([['/me/wishlist', { productId: 'p1' }]]);
    expect(said).toEqual(['Đã lưu vào Yêu thích.']);
  });

  it('lưu hỏng: nói lý do, không báo đã lưu', async () => {
    mocks.http.post.mockRejectedValue(Object.assign(new Error('Danh sách yêu thích đã đầy.'), { status: 409 }));
    await go('authenticated', PATH);
    expect(said).toHaveLength(1);
    expect(said[0]).not.toContain('Đã lưu');
  });

  it('bỏ dở đăng nhập, quay lại vẫn là khách: quên việc đó, lần đăng nhập sau không tự làm', async () => {
    openLoginIntent(PATH);
    await go('guest', PATH);
    await go('authenticated', PATH);
    expect(mocks.http.post).not.toHaveBeenCalled();
  });

  it.each(['group', 'join'] as const)('%s: đăng nhập xong mà khách sang trang khác thì bỏ; còn ở đúng trang thì để màn đó làm', async (kind) => {
    rememberLoginIntent({ kind, id: 'x', path: PATH });
    openLoginIntent(PATH);
    await go('authenticated', PATH);
    await go('authenticated', '/gio-hang');
    await go('authenticated', PATH);
    expect(takeLoginIntent(kind)).toBeNull();
    rememberLoginIntent({ kind, id: 'x', path: `${PATH}?ref=A` });
    await go('loading', PATH);
    await go('authenticated', PATH);
    expect(takeLoginIntent(kind)).not.toBeNull();
  });

  it('vừa bấm, chưa kịp sang trang đăng nhập: việc còn nguyên', async () => {
    await go('loading', PATH);
    await go('guest', PATH);
    expect(takeLoginIntent('wishlist')).not.toBeNull();
  });

  it('đọc Điều khoản giữa lúc đăng nhập: việc còn nguyên', async () => {
    openLoginIntent(PATH);
    await go('guest', '/chinh-sach/dieu-khoan');
    expect(takeLoginIntent('wishlist')).not.toBeNull();
  });
});
