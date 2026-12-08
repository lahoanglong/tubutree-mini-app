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

describe('ArticleBody: dễ đọc và thêm giỏ ngay trong bài', () => {
  it('thẻ sản phẩm giữa bài có đúng MỘT nút "Thêm" (thêm giỏ không cần rời bài); thẻ vẫn mở trang sản phẩm', () => {
    const box = html(<ArticleBody html={BODY} products={new Map([['nuoc-ngam-rau', card('nuoc-ngam-rau', 'Nước ngâm rau')]])} />);
    const slot = box.querySelector('[data-testid="article-product-slot"]')!;
    const buttons = [...slot.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Thêm');
    expect(buttons).toHaveLength(1);
    expect(slot.querySelector('a[href^="/san-pham/nuoc-ngam-rau"]')).not.toBeNull();
  });
  it('đoạn văn và gạch đầu dòng dùng giãn dòng 1,7 cho dễ đọc; tiêu đề giữ giãn dòng chặt hơn', () => {
    const box = html(<ArticleBody html="<h2>Mục</h2><p>Nội dung dài.</p><ul><li>Ý một</li></ul>" />);
    expect((box.querySelector('p') as HTMLElement).style.lineHeight).toBe('1.7');
    expect((box.querySelector('ul') as HTMLElement).style.lineHeight).toBe('1.7');
    expect((box.querySelector('h2') as HTMLElement).style.lineHeight).not.toBe('1.7');
  });
});

describe('ArticleBody: id cho đề mục (mục lục nhảy tới)', () => {
  it('mỗi h2 có id theo chữ không dấu; trùng tên thì -2; h3 không có id', () => {
    const box = html(<ArticleBody html="<h2>Cách làm</h2><p>a</p><h3>Con</h3><h2>Cách làm</h2><h2>Lưu ý quan trọng</h2>" />);
    expect([...box.querySelectorAll('h2')].map((h) => h.id)).toEqual(['cach-lam', 'cach-lam-2', 'luu-y-quan-trong']);
    expect(box.querySelector('h3')!.id).toBe('');
  });
  it('id trong thân bài khớp đúng id trong mục lục (cùng hàm)', async () => {
    const { articleHeadings } = await import('@/lib/article-reader');
    const body = '<h2>Khi nào nên rửa tay</h2><p>x</p><h2>5 bước theo CDC</h2><h2>Khi nào nên rửa tay</h2>';
    const box = html(<ArticleBody html={body} />);
    expect([...box.querySelectorAll('h2')].map((h) => h.id)).toEqual(articleHeadings(body).map((h) => h.id));
  });
});
