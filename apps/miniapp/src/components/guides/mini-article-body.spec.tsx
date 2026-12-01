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
