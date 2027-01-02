import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { parseArticleHtml } from '@tubutree/shared-types';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';

vi.mock('../ui/product-card', () => ({
  ProductCard: ({ product, variant }: { product: ProductCardData; variant: string }) => (
    <div data-testid="product-card" data-variant={variant}>
      {product.name}
    </div>
  ),
}));

import { MiniArticleBody } from './mini-article-body';

const card = (slug: string): ProductCardData => ({ id: slug, slug, brand: 'Tubu', name: `Sản phẩm ${slug}`, thumbnail: null, basePrice: 10_000, salePrice: null, isFeatured: false, inStock: true });

function renderBody(html: string, products: ProductCardData[] = [], onOpenPath: (p: string) => void = () => undefined) {
  return render(<MiniArticleBody nodes={parseArticleHtml(html)} products={new Map(products.map((p) => [p.slug, p]))} onOpenPath={onOpenPath} />);
}

describe('MiniArticleBody', () => {
  it('link ra ngoài không bấm được: không có thẻ a hay nút, chữ vẫn đọc được', () => {
    const { container } = renderBody('<p>Xem <a href="https://example.com/x">trang này</a> nhé</p>');
    expect(container.querySelector('a')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('trang này')).toBeInTheDocument();
  });

  it('mailto, tel và neo # cũng chỉ là chữ', () => {
    const { container } = renderBody('<p><a href="mailto:a@b.c">thư</a> <a href="tel:0900000000">gọi</a> <a href="#muc">mục</a></p>');
    expect(container.querySelector('a')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('link nội bộ đổi sang route Mini và gọi onOpenPath', () => {
    const open = vi.fn();
    renderBody('<p><a href="/san-pham/nuoc-rua-chen">nước rửa chén</a> và <a href="https://tubutree.com/cam-nang/rua-rau">bài rửa rau</a></p>', [], open);
    fireEvent.click(screen.getByRole('button', { name: 'nước rửa chén' }));
    fireEvent.click(screen.getByRole('button', { name: 'bài rửa rau' }));
    expect(open.mock.calls).toEqual([['/product/nuoc-rua-chen'], ['/guides/rua-rau']]);
  });

  it('link tới trang đặt định kỳ (Mini App đã ẩn) là chữ thường, không thành nút', () => {
    renderBody('<p><a href="/san-pham?filter=subscription">mua xoay vòng</a> <a href="https://tubutree.com/tai-khoan/don-hang?tab=subscriptions">gói của bạn</a></p>');
    expect(screen.getByText('mua xoay vòng')).toBeInTheDocument();
    expect(screen.getByText('gói của bạn')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('link nội bộ không có route Mini tương ứng là chữ thường', () => {
    renderBody('<p><a href="/trang-khong-co">lạ</a></p>');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('lạ')).toBeInTheDocument();
  });

  it('thẻ sản phẩm có trong map dựng ProductCard dạng dòng, giữ thứ tự đoạn', () => {
    const { container } = renderBody('<p>A</p><p>{{product:nuoc-tam-be}}</p><p>B</p>', [card('nuoc-tam-be')]);
    const cards = screen.getAllByTestId('product-card');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveAttribute('data-variant', 'line');
    expect(cards[0]).toHaveTextContent('Sản phẩm nuoc-tam-be');
    expect([...container.querySelectorAll('p, [data-testid="product-card"]')].map((e) => e.textContent)).toEqual(['A', 'Sản phẩm nuoc-tam-be', 'B']);
  });

  it('thẻ sản phẩm không có trong map (ẩn, ngừng bán) thì bỏ đoạn, không để chữ thẻ lộ ra', () => {
    const { container } = renderBody('<p>A</p><p>{{product:da-an}}</p><p>B</p>');
    expect(screen.queryByTestId('product-card')).toBeNull();
    expect(container.textContent).toBe('AB');
  });

  it('ảnh tải lười có alt; bảng nằm trong khung cuộn ngang; mã script bị bỏ', () => {
    const { container } = renderBody(
      '<figure><img src="https://img.test/a.jpg" alt="Rau củ"><figcaption>Rửa kỹ</figcaption></figure><table><tbody><tr><th>Món</th><td>Giá</td></tr></tbody></table><script>alert(1)</script>',
    );
    const img = container.querySelector('img')!;
    expect(img.getAttribute('alt')).toBe('Rau củ');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(container.querySelector('.tubu-guide-table > table')).not.toBeNull();
    expect(container.querySelector('script')).toBeNull();
  });
});

describe('MiniArticleBody: mục lục từ H2', () => {
  const LONG = '<p>Mở đầu.</p><h2>Chọn nước rửa chén</h2><p>a</p><h3>Cách đọc nhãn</h3><p>b</p><h2>Đổi sang Refill</h2><p>c</p><h2>Cách bảo quản</h2>';
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Xem mục lục' }));
  it('bài có từ 3 đề mục: mục lục thu gọn mặc định, mở ra thấy một nút cho mỗi H2 (H3 không vào)', () => {
    renderBody(LONG);
    const nav = screen.getByRole('navigation', { name: 'Mục lục' });
    expect(nav.querySelectorAll('li')).toHaveLength(0);
    open();
    expect(Array.from(nav.querySelectorAll('li button')).map((b) => b.textContent)).toEqual(['1. Chọn nước rửa chén', '2. Đổi sang Refill', '3. Cách bảo quản']);
  });
  it('bài ngắn (dưới 3 đề mục): không có mục lục', () => {
    renderBody('<h2>Một</h2><p>x</p><h2>Hai</h2>');
    expect(screen.queryByRole('navigation', { name: 'Mục lục' })).toBeNull();
  });
  it('bấm một mục: cuộn tới đúng tiêu đề có id tương ứng rồi gập mục lục', () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    renderBody(LONG);
    open();
    fireEvent.click(screen.getByRole('button', { name: '2. Đổi sang Refill' }));
    expect(scrolled).toEqual(['muc-doi-sang-refill']);
    expect(screen.getByRole('button', { name: 'Xem mục lục' }).getAttribute('aria-expanded')).toBe('false');
  });
  it('H2 có id, H3 không có id', () => {
    const { container } = renderBody(LONG);
    expect(container.querySelector('h2')!.id).toBe('muc-chon-nuoc-rua-chen');
    expect(container.querySelector('h3')!.id).toBe('');
  });
});
