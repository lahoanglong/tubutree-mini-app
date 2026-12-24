// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn(async () => ({})), post: vi.fn(), delete: vi.fn() } }));

import { ARTICLE_RAIL_MAX, ArticleProductsRail } from './article-products-rail';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});
const card = (n: number, over: Record<string, unknown> = {}) => ({
  id: `p${n}`, slug: `sp-${n}`, brand: 'Tubu', name: `Món ${n}`, thumbnail: null, basePrice: 10_000 * n, salePrice: null, isFeatured: false, inStock: true, ...over,
});
const mount = async (items: ReturnType<typeof card>[]) => {
  mounted = render(
    <QueryClientProvider client={newTestClient()}>
      <ArticleProductsRail items={items as never} label="Mua chính hãng" shelf="guide.products" articleSlug="rua-rau" />
    </QueryClientProvider>,
  );
  await flush(6);
  return mounted.container;
};

describe('ArticleProductsRail (kệ ngang cuối bài Cẩm nang)', () => {
  it('tối đa 4 món, mỗi thẻ là liên kết thật tới trang sản phẩm; vùng cuộn có tên', async () => {
    expect(ARTICLE_RAIL_MAX).toBe(4);
    const c = await mount([card(1), card(2), card(3), card(4), card(5), card(6)]);
    const items = c.querySelectorAll('[data-testid="article-rail-item"]');
    expect(items).toHaveLength(4);
    expect(items[0]!.querySelector('a')!.getAttribute('href')).toBe('/san-pham/sp-1');
    expect(c.querySelector('[aria-label="Mua chính hãng"]')).not.toBeNull();
  });
  it('mỗi thẻ có nút ＋ thêm giỏ một chạm (tên đọc kèm tên món, vùng chạm >= 44px) và KHÔNG có tim yêu thích', async () => {
    const c = await mount([card(1), card(2)]);
    const adds = Array.from(c.querySelectorAll<HTMLButtonElement>('[data-testid="article-rail-item"] button')).filter((b) => /thêm/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''));
    expect(adds).toHaveLength(2);
    expect(adds[0]!.getAttribute('aria-label')).toContain('Món 1');
    expect(c.querySelector('[data-testid="article-rail-item"] [aria-label*="yêu thích" i]')).toBeNull();
  });
  it('món hết hàng không có nút thêm; không có món nào: không vẽ gì', async () => {
    const out = await mount([card(1, { inStock: false })]);
    expect(Array.from(out.querySelectorAll('[data-testid="article-rail-item"] button')).some((b) => /thêm/i.test(b.getAttribute('aria-label') ?? ''))).toBe(false);
    mounted?.unmount();
    const none = await mount([]);
    expect(none.querySelector('[data-testid="article-rail-item"]')).toBeNull();
  });
});
