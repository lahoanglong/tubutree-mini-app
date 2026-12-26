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

describe('ArticleBody: gợi ý sản phẩm tự nhiên', () => {
  const sec = (n: number) => `<h2>Mục ${n}</h2><p>Nội dung mục ${n}.</p>`;
  const LONG = `<p>Mở đầu.</p>${[1, 2, 3, 4, 5, 6].map(sec).join('')}`;
  const SUG = [card('a', 'Món A'), card('b', 'Món B'), card('c', 'Món C')];
  const order = (box: HTMLElement) => [...box.querySelector('[data-testid="article-body"]')!.children].map((c) => (c.tagName === 'H2' ? c.textContent : c.getAttribute('data-testid') ?? c.tagName));

  const slotLinks = (box: HTMLElement) => [...box.querySelectorAll('[data-testid="article-product-slot"]')].map((s) => s.querySelector('a[href^="/san-pham/"]')!.getAttribute('href')!.split('?')[0]);

  it('bài từ 3 mục, chưa có thẻ nào: món đầu ngay sau đoạn mở đầu, món hai trước mục 5, không món nào hiện hai lần', () => {
    const box = html(<ArticleBody html={LONG} suggested={SUG} />);
    const o = order(box);
    expect(o.slice(0, 3)).toEqual(['P', 'article-product-slot', 'Mục 1']);
    expect(o.lastIndexOf('article-product-slot')).toBe(o.indexOf('Mục 5') - 1);
    expect(slotLinks(box)).toEqual(['/san-pham/a', '/san-pham/b']);
    const hints = [...box.querySelectorAll('[data-testid="article-product-slot"]')].map((s) => s.querySelector('[data-testid="article-slot-hint"]')?.textContent);
    expect(hints).toEqual([undefined, 'Gợi ý hữu ích']);
  });
  it('bài dài không có đoạn văn mở đầu: giữ hai thẻ trước mục 3 và mục 5', () => {
    const o = order(html(<ArticleBody html={[1, 2, 3, 4, 5, 6].map((n) => `<h2>Mục ${n}</h2><ul><li>Ý</li></ul>`).join('')} suggested={SUG} />));
    expect(o.filter((x) => x === 'article-product-slot')).toHaveLength(2);
    expect(o.indexOf('article-product-slot')).toBe(o.indexOf('Mục 3') - 1);
  });
  it('chỉ có 1 sản phẩm gắn kèm: một thẻ, ở sau đoạn mở đầu', () => {
    const o = order(html(<ArticleBody html={LONG} suggested={SUG.slice(0, 1)} />));
    expect(o.filter((x) => x === 'article-product-slot')).toHaveLength(1);
    expect(o[1]).toBe('article-product-slot');
  });
  it('bài ngắn (dưới 3 mục): chỉ thẻ sau đoạn mở đầu; bài không gắn món: không có thẻ nào', () => {
    expect(order(html(<ArticleBody html={`<p>x</p>${sec(1)}${sec(2)}`} suggested={SUG} />))).toEqual(['P', 'article-product-slot', 'Mục 1', 'P', 'Mục 2', 'P']);
    expect(slotLinks(html(<ArticleBody html={LONG} suggested={[]} />))).toEqual([]);
  });
  it('món đầu cũng có thẻ của biên tập ở mục sau: hai thẻ cùng một giá hiện hành; món vừa hết hàng thì nhường món kế tiếp', () => {
    const body = `${LONG}<p>{{product:a}}</p>`;
    const now = html(<ArticleBody html={body} products={new Map([['a', { ...SUG[0]!, basePrice: 95_000 }]])} suggested={SUG} />);
    expect(slotLinks(now)).toEqual(['/san-pham/a', '/san-pham/a']);
    for (const s of now.querySelectorAll('[data-testid="article-product-slot"]')) expect(s.textContent).toContain('95.000');
    const out = html(<ArticleBody html={body} products={new Map([['a', { ...SUG[0]!, inStock: false }]])} suggested={SUG} />);
    expect(slotLinks(out)).toEqual(['/san-pham/b', '/san-pham/a']);
  });
  it('biên tập đã chèn thẻ ở mục sau: thêm đúng một thẻ sau đoạn mở đầu, thẻ của biên tập giữ chỗ, không tự chèn trước mục 5', () => {
    const box = html(<ArticleBody html={`${LONG}<p>{{product:b}}</p>`} products={new Map([['b', SUG[1]!]])} suggested={SUG} />);
    const o = order(box);
    expect(o[1]).toBe('article-product-slot');
    expect(o[o.length - 1]).toBe('article-product-slot');
    expect(slotLinks(box)).toEqual(['/san-pham/a', '/san-pham/b']);
    expect(box.querySelectorAll('[data-testid="article-slot-hint"]')).toHaveLength(0);
  });
});
