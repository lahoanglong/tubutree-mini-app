// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn(), delete: vi.fn() } }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { HOME_GUIDES_COUNT, HomeGuides } from './home-guides';

const article = (n: number) => ({ slug: `bai-${n}`, title: `Bài viết ${n}`, description: 'Mô tả', coverImage: null, coverAlt: null, publishedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', topic: null });
let mounted: Rendered | null = null;
const setWide = (wide: boolean) => {
  window.matchMedia = ((query: string) => ({ matches: wide && query.includes('min-width: 768px'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
};
const mount = async () => {
  mounted = render(
    <QueryClientProvider client={newTestClient()}>
      <HomeGuides />
    </QueryClientProvider>,
  );
  await flush(10);
  return mounted.container;
};
beforeEach(() => {
  setWide(true);
  mocks.get.mockReset().mockResolvedValue({ data: Array.from({ length: 6 }, (_, i) => article(i + 1)), meta: { page: 1, limit: 4, total: 6 } });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('HomeGuides (Cẩm nang ngay trên Trang chủ)', () => {
  it('gọi /articles một trang HOME_GUIDES_COUNT bài, vẽ tối đa 4 thẻ bài, tiêu đề Cẩm nang và nút "Xem tất cả" tới /cam-nang', async () => {
    const c = await mount();
    expect(mocks.get).toHaveBeenCalledWith('/articles', expect.objectContaining({ query: expect.objectContaining({ page: '1', limit: String(HOME_GUIDES_COUNT) }) }));
    expect(HOME_GUIDES_COUNT).toBeGreaterThanOrEqual(3);
    expect(HOME_GUIDES_COUNT).toBeLessThanOrEqual(4);
    expect(c.querySelectorAll('[data-testid="article-card"]')).toHaveLength(HOME_GUIDES_COUNT);
    expect(c.querySelector('section[aria-label="Cẩm nang Sống Xanh"]')).not.toBeNull();
    expect(c.querySelector('a[href="/cam-nang"]')).not.toBeNull();
    expect(c.querySelector('a[href="/cam-nang/bai-1"]')).not.toBeNull();
  });
  it('điện thoại (dưới md) chỉ vẽ một hàng hai bài để Trang chủ nhẹ nút DOM', async () => {
    setWide(false);
    const c = await mount();
    expect(c.querySelectorAll('[data-testid="article-card"]')).toHaveLength(2);
    expect(c.querySelector('a[href="/cam-nang"]')).not.toBeNull();
  });
  it('chưa có bài đã đăng: không vẽ gì (không tiêu đề trên khoảng trống)', async () => {
    mocks.get.mockResolvedValue({ data: [], meta: { page: 1, limit: 4, total: 0 } });
    expect((await mount()).querySelector('section')).toBeNull();
  });
  it('phản hồi hỏng (thiếu data): không vẽ gì, không làm vỡ Trang chủ', async () => {
    mocks.get.mockResolvedValue({});
    expect((await mount()).querySelector('section')).toBeNull();
  });
});
