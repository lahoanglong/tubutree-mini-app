// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommunityEvent, FeedItem } from '@tubutree/app-core/api/feed';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

// Cờ web.nav_unified_back_enabled: sự kiện đang xem nằm trên địa chỉ (?su-kien=<mã>), nút lùi duy nhất là của tiêu đề trang.

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'u1', role: 'CUSTOMER' }, status: 'authenticated', initialized: true, sessionUnavailable: false, retrySession: vi.fn() },
  get: vi.fn(),
  search: '',
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  flag: true as boolean | undefined,
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
  useRouter: () => ({ push: mocks.push, replace: mocks.replace, back: mocks.back }),
  usePathname: () => '/cong-dong/su-kien',
}));
vi.mock('@/components/community/post-card', () => ({ PostCard: ({ post }: { post: FeedItem }) => <a href={`/cong-dong/${post.id}`}>{`Bài ${post.id}`}</a> }));
vi.mock('@/components/community/post-composer', () => ({
  PostComposer: (props: { open: boolean; onPosted: (m: string) => void }) =>
    props.open ? (
      <button type="button" data-testid="posted" onClick={() => props.onPosted('Đã đăng bài 🌿')}>
        đã đăng
      </button>
    ) : null,
}));

import BackButton from '@/components/mini/back-button';
import CommunityEventsPage from './page';

const DAY = 24 * 3600 * 1000;
const EVENT = (id: string): CommunityEvent => ({
  id, title: `Sự kiện ${id}`, description: `Mô tả ${id}`, coverUrl: null, startAt: new Date(Date.now() - DAY).toISOString(),
  endAt: new Date(Date.now() + 5 * DAY).toISOString(), rewardPoints: 5, status: 'ACTIVE', winnerUserId: null, createdAt: new Date(Date.now() - 2 * DAY).toISOString(),
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CommunityEventsPage />);
  mounted.push(r);
  await flush(6);
  return r;
};
const backControls = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLElement>('a, button')).filter((el) => /quay lại|^\s*sự kiện\s*$/i.test(`${el.getAttribute('aria-label') ?? ''} ${el.children.length === 0 || el.tagName === 'BUTTON' ? el.textContent : ''}`.trim()) && !/^Sự kiện e\d/.test(el.textContent ?? ''));

beforeEach(() => {
  mocks.search = '';
  mocks.flag = true;
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.back.mockReset();
  window.history.replaceState(null, '', '/');
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/config/public') return { freeshipThreshold: 0, webNavUnifiedBackEnabled: mocks.flag };
    if (path === '/feed/categories') return [];
    if (path === '/feed/events') return [EVENT('e1'), EVENT('e2')];
    if (path === '/feed/events/e1/posts') return { posts: [{ id: 'p1' } as FeedItem], nextCursor: null };
    throw new Error(`no mock ${path}`);
  });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/cong-dong/su-kien — cờ nút lùi duy nhất', () => {
  it('cờ bật + mở thẳng ?su-kien=e1: vào màn sự kiện, đúng MỘT nút lùi (của tiêu đề) và nó về danh sách', async () => {
    mocks.search = 'su-kien=e1';
    const { container } = await mount();
    expect(container.textContent).toContain('Bài dự thi');
    const back = backControls(container);
    expect(back).toHaveLength(1);
    expect(back[0]!.getAttribute('href')).toBe('/cong-dong/su-kien');
    expect(back[0]!.getAttribute('aria-label')).toBe('Quay lại danh sách sự kiện');
    expect(container.querySelector('header')?.getAttribute('data-back-href')).toBe('/cong-dong/su-kien');
  });

  it('cờ bật: bấm thẻ sự kiện đẩy ?su-kien=<mã> lên địa chỉ (lùi của trình duyệt về danh sách)', async () => {
    const { container } = await mount();
    click(byText(container, 'button', 'Sự kiện e1'));
    await flush(2);
    expect(mocks.push).toHaveBeenCalledWith('/cong-dong/su-kien?su-kien=e1', { scroll: false });
  });

  it('cờ bật nhưng mã không có trong danh sách: về danh sách, không treo màn trống', async () => {
    mocks.search = 'su-kien=zzz';
    const { container } = await mount();
    expect(container.textContent).toContain('Sự kiện e2');
    expect(container.textContent).not.toContain('Bài dự thi');
  });

  it('địa chỉ đổi về danh sách thì thông báo "Đã đăng bài" của màn trước biến mất', async () => {
    mocks.search = 'su-kien=e1';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(<CommunityEventsPage />, client);
    mounted.push(r);
    await flush(6);
    const { container } = r;
    click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Đăng bài dự thi')!);
    await flush(2);
    click(container.querySelector('[data-testid="posted"]')!);
    await flush(4);
    expect(container.textContent).toContain('Đã đăng bài');
    mocks.search = '';
    await act(async () => {
      r.root.render(
        <QueryClientProvider client={client}>
          <CommunityEventsPage />
        </QueryClientProvider>,
      );
    });
    await flush(4);
    expect(container.textContent).toContain('Sự kiện e2');
    expect(container.textContent).not.toContain('Đã đăng bài');
  });

  const pressFloatingBack = async () => {
    const r = render(
      <>
        <BackButton />
        <CommunityEventsPage />
      </>,
    );
    mounted.push(r);
    await flush(6);
    click(r.container.querySelector('button[aria-label="Quay lại"]'));
  };

  it('cờ bật + mở thẳng ?su-kien=e1: nút lùi nổi về danh sách sự kiện, không về /', async () => {
    mocks.search = 'su-kien=e1';
    window.history.replaceState({}, '', '/cong-dong/su-kien?su-kien=e1');
    await pressFloatingBack();
    expect(mocks.replace).toHaveBeenCalledWith('/cong-dong/su-kien');
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it('cờ bật + vào từ danh sách: nút lùi nổi lùi một mục về danh sách', async () => {
    window.history.replaceState({}, '', '/cong-dong/su-kien');
    window.history.pushState({}, '', '/cong-dong/su-kien?su-kien=e1');
    mocks.search = 'su-kien=e1';
    await pressFloatingBack();
    expect(mocks.back).toHaveBeenCalledTimes(1);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each([false, undefined])('cờ tắt (%s): như cũ, tham số bị bỏ qua, nút "Sự kiện" trong trang vẫn có', async (flag) => {
    mocks.flag = flag;
    mocks.search = 'su-kien=e1';
    const { container } = await mount();
    expect(container.textContent).toContain('Sự kiện e2');
    click(byText(container, 'button', 'Sự kiện e1'));
    await flush(6);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Sự kiện')).toBe(true);
    expect(container.querySelector('header')?.getAttribute('data-back-href')).toBe('/cong-dong');
  });
});
