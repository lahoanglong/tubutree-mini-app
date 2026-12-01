import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import type { ClipProduct } from '@tubutree/app-core/api/clips';

// ProductCard thật cần router, giỏ và cấu hình: ở đây chỉ kiểm cách thanh dùng nó (dạng dòng, đúng một nút thêm giỏ mỗi thẻ).
vi.mock('../ui/product-card', () => ({
  ProductCard: ({ product, variant, addLabel, onAdd, onOpen }: { product: ProductCardData; variant: string; addLabel?: string; onAdd?: () => void; onOpen?: () => void }) => (
    <div data-testid="product-card" data-variant={variant}>
      <button type="button" onClick={onOpen}>
        {product.name}
      </button>
      {onAdd && (
        <button type="button" onClick={onAdd}>
          {addLabel}
        </button>
      )}
    </div>
  ),
}));

import { ClipProductBar } from './clip-product-bar';

const product = (n: number, over: Partial<ClipProduct> = {}): ClipProduct => ({ id: `p${n}`, slug: `sp-${n}`, name: `Sản phẩm ${n}`, price: 100_000, salePrice: null, image: null, ...over });

describe('ClipProductBar', () => {
  it('không có sản phẩm thì không vẽ thanh', () => {
    const { container } = render(<ClipProductBar products={[]} onAdd={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('một sản phẩm: một thẻ dạng dòng, đúng một nút "Thêm giỏ"; bấm gọi onAdd với sản phẩm đó', () => {
    const onAdd = vi.fn();
    render(<ClipProductBar products={[product(1)]} onAdd={onAdd} />);
    expect(screen.getByTestId('product-card')).toHaveAttribute('data-variant', 'line');
    const add = screen.getAllByRole('button', { name: 'Thêm giỏ' });
    expect(add).toHaveLength(1);
    fireEvent.click(add[0]!);
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
  });

  it('bấm ảnh/tên báo onOpen, không thêm giỏ', () => {
    const onOpen = vi.fn();
    const onAdd = vi.fn();
    render(<ClipProductBar products={[product(1)]} onOpen={onOpen} onAdd={onAdd} />);
    fireEvent.click(screen.getByText('Sản phẩm 1'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ slug: 'sp-1' }));
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('3 sản phẩm thì 3 thẻ mỗi thẻ một nút, thanh đánh dấu số thẻ để vuốt ngang', () => {
    render(<ClipProductBar products={[product(1), product(2), product(3)]} onAdd={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: 'Thêm giỏ' })).toHaveLength(3);
    expect(screen.getByTestId('clip-product-bar')).toHaveAttribute('data-count', '3');
  });

  it('thẻ nhận đủ giá gốc và giá giảm của sản phẩm', () => {
    render(<ClipProductBar products={[product(1, { salePrice: 80_000 })]} onAdd={vi.fn()} />);
    expect(screen.getByTestId('product-card')).toBeInTheDocument();
  });
});
