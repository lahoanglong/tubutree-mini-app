// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/cam-nang/x' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: null, retrySession: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

import { ArticleBody } from './article-body';

const card = (slug: string, name: string) => ({ id: `id-${slug}`, slug, brand: 'Fuwa3e', name, thumbnail: null, basePrice: 120_000, salePrice: null, isFeatured: false, inStock: true });
const BODY = '<p>Mở đầu.</p><p>{{product:nuoc-ngam-rau}}</p><h2>Cách làm</h2><p>{{product:da-het-hang}}</p><p>Kết bài.</p>';

const html = (el: ReactElement) => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

describe('ArticleBody: thẻ sản phẩm giữa bài', () => {
  it('đoạn {{product:slug}} có sản phẩm trong map thành thẻ sản phẩm kiểu dòng, đúng chỗ giữa các đoạn', () => {
    const box = html(<ArticleBody html={BODY} products={new Map([['nuoc-ngam-rau', card('nuoc-ngam-rau', 'Nước ngâm rau')]])} />);
    const body = box.querySelector('[data-testid="article-body"]')!;
    const slots = body.querySelectorAll('[data-testid="article-product-slot"]');
    expect(slots).toHaveLength(1);
    expect(slots[0]!.querySelector('a[href^="/san-pham/nuoc-ngam-rau"]')).not.toBeNull();
    expect(slots[0]!.textContent).toContain('Nước ngâm rau');
    const order = [...body.children].map((c) => c.tagName + (c.getAttribute('data-testid') ?? ''));
    expect(order.slice(0, 3)).toEqual(['P', 'DIVarticle-product-slot', 'H2']);
  });

  it('slug không có trong map (ẩn, ngừng bán, chưa tải được): bỏ cả đoạn, không để chữ {{product:…}} và không có thẻ rỗng', () => {
    const box = html(<ArticleBody html={BODY} products={new Map()} />);
    const body = box.querySelector('[data-testid="article-body"]')!;
    expect(body.querySelector('[data-testid="article-product-slot"]')).toBeNull();
    expect(body.textContent).not.toContain('{{');
    expect(body.textContent).not.toContain('product:');
    expect([...body.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['Mở đầu.', 'Kết bài.']);
  });

  it('không truyền map (xem trước ở admin chưa tải sản phẩm): cùng kết quả như map rỗng', () => {
    const box = html(<ArticleBody html={BODY} />);
    expect(box.textContent).not.toContain('{{');
    expect(box.querySelectorAll('[data-testid="article-product-slot"]')).toHaveLength(0);
  });

  it('chữ {{product:…}} nằm lẫn trong câu vẫn là chữ thường (chỉ đoạn chứa riêng token mới thành thẻ)', () => {
    const box = html(<ArticleBody html="<p>Gõ {{product:x}} để chèn.</p>" products={new Map([['x', card('x', 'X')]])} />);
    expect(box.querySelectorAll('[data-testid="article-product-slot"]')).toHaveLength(0);
    expect(box.textContent).toContain('{{product:x}}');
  });
});
