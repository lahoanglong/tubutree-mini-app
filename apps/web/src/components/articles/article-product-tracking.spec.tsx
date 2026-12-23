// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), track: vi.fn() }));
vi.mock('@/lib/content-tracker', () => ({ trackContent: mocks.track }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: null, retrySession: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post, delete: vi.fn() } }));
vi.mock('@/lib/shop-client', () => ({ getActiveFlashSales: async () => [] }));
vi.mock('@/lib/cart-feedback', () => ({ playCartFeedback: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/cam-nang/rua-rau' }));
vi.mock('next/link', () => ({
  default: ({ href, children, onClick, ...rest }: { href: string; children: React.ReactNode; onClick?: (e: React.MouseEvent) => void }) => (
    <a
      href={href}
      {...rest}
      onClick={(e) => {
        e.preventDefault();
        onClick?.(e);
      }}
    >
      {children}
    </a>
  ),
}));

import { ArticleBody } from './article-body';
import { ArticleProductsRail } from './article-products-rail';

const product = { id: 'p1', slug: 'nuoc-rua-rau', brand: 'Tubu', name: 'Nước rửa rau', thumbnail: null, basePrice: 100_000, salePrice: null, isFeatured: false, inStock: true };
const BODY = '<p>Mở đầu.</p><p>{{product:nuoc-rua-rau}}</p>';
const event = (kind: string) => ({ kind, contentType: 'ARTICLE', contentId: 'rua-rau', productId: 'p1' });

let mounted: Rendered | null = null;
const mount = async (el: React.ReactElement) => {
  mounted = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{el}</QueryClientProvider>);
  await flush(6);
  return mounted.container;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockImplementation(async (path: string) =>
    String(path).startsWith('/products/') ? { variations: [{ id: 'v1', name: 'Chai', sku: 'v1', attributes: {}, retailPrice: 100_000, salePrice: null, stock: 5 }] } : {},
  );
  mocks.post.mockResolvedValue({ items: [] });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('đo bấm sản phẩm của bài Cẩm nang', () => {
  it.each([
    ['thẻ giữa bài', () => <ArticleBody html={BODY} products={new Map([[product.slug, product]]) as never} articleSlug="rua-rau" />],
    ['kệ cuối bài', () => <ArticleProductsRail items={[product] as never} label="Mua chính hãng" shelf="guide.products" articleSlug="rua-rau" />],
  ])('%s: mở sản phẩm ghi PRODUCT_TAP, thêm giỏ thành công ghi ADD_TO_CART', async (_name, el) => {
    const c = await mount(el());
    expect(mocks.track).not.toHaveBeenCalled();
    click(c.querySelector('a[href^="/san-pham/nuoc-rua-rau"]'));
    expect(mocks.track.mock.calls).toEqual([[event('PRODUCT_TAP')]]);

    click(c.querySelector(`button[aria-label="${fillCopy('card.quickAdd', { name: product.name })}"]`) ?? byText(c, 'button', 'Thêm'));
    await flush(12);
    expect(mocks.track.mock.calls.slice(1)).toEqual([[event('ADD_TO_CART')]]);
  });

  it('thêm giỏ lỗi thì không ghi ADD_TO_CART', async () => {
    mocks.post.mockRejectedValue(new Error('mất mạng'));
    const c = await mount(<ArticleBody html={BODY} products={new Map([[product.slug, product]]) as never} articleSlug="rua-rau" />);
    click(byText(c, 'button', 'Thêm'));
    await flush(12);
    expect(mocks.post).toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('xem trước ở admin (không có slug bài) thì không ghi gì', async () => {
    const c = await mount(<ArticleBody html={BODY} products={new Map([[product.slug, product]]) as never} />);
    click(c.querySelector('a[href^="/san-pham/nuoc-rua-rau"]'));
    expect(mocks.track).not.toHaveBeenCalled();
  });
});
