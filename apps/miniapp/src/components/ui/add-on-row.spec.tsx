import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AddOnRow, type AddOnRowItem } from './add-on-row';

vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

const item = (n: number, over: Partial<AddOnRowItem> = {}): AddOnRowItem => ({
  slug: `sp-${n}`,
  variationId: `v${n}`,
  name: `Món ${n}`,
  thumbnail: null,
  price: 40_000,
  ...over,
});
const ITEMS = [item(1), item(2, { price: 30_000, compareAt: 45_000 }), item(3)];

const renderRow = (over: Partial<React.ComponentProps<typeof AddOnRow<AddOnRowItem>>> = {}) =>
  render(<AddOnRow items={ITEMS} onAdd={vi.fn()} tileTestId="tile" addTestId="plus" {...over} />);

describe('AddOnRow (Mini)', () => {
  it('tối đa 3 ô dù nhận 5 món, giữ thứ tự đầu vào', () => {
    renderRow({ items: [1, 2, 3, 4, 5].map((n) => item(n)) });
    const tiles = screen.getAllByTestId('tile');
    expect(tiles).toHaveLength(3);
    expect(tiles.map((t) => t.getAttribute('data-slug'))).toEqual(['sp-1', 'sp-2', 'sp-3']);
    expect(tiles.map((t) => t.getAttribute('data-variation-id'))).toEqual(['v1', 'v2', 'v3']);
  });

  it('mỗi ô có tên, giá (giá gạch gạch ngang) và nút "+" chỉ có biểu tượng', () => {
    renderRow();
    const second = screen.getAllByTestId('tile')[1]!;
    expect(within(second).getByText('Món 2')).toBeInTheDocument();
    expect(within(second).getByText('30.000đ')).toBeInTheDocument();
    expect(within(second).getByText('45.000đ').style.textDecoration).toBe('line-through');
    const plus = within(second).getByTestId('plus');
    expect(plus).toHaveAttribute('aria-label', 'Thêm Món 2, 30.000đ vào giỏ');
    expect(plus).toHaveTextContent('');
    expect(plus.className).toContain('tubu-hit-44-square');
  });

  it('chạm "+" gọi onAdd với đúng món một lần', () => {
    const onAdd = vi.fn();
    renderRow({ onAdd });
    fireEvent.click(screen.getAllByTestId('plus')[2]!);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(ITEMS[2]);
  });

  it('busySlug: nút của ô đó khoá và báo bận, bấm không gọi onAdd; ô khác không bị ảnh hưởng', () => {
    const onAdd = vi.fn();
    renderRow({ busySlug: 'sp-1', onAdd });
    const [a, b] = screen.getAllByTestId('plus');
    expect(a).toBeDisabled();
    expect(a).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(a!);
    expect(onAdd).not.toHaveBeenCalled();
    expect(b).toBeEnabled();
    expect(b).not.toHaveAttribute('aria-busy');
  });

  it('addedSlugs: nút khoá, data-added, đọc "Đã thêm {tên} vào giỏ"; bấm không gọi onAdd', () => {
    const onAdd = vi.fn();
    renderRow({ addedSlugs: new Set(['sp-2']), onAdd });
    const done = screen.getByRole('button', { name: 'Đã thêm Món 2 vào giỏ' });
    expect(done).toBeDisabled();
    expect(done).toHaveAttribute('data-added', 'true');
    fireEvent.click(done);
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Thêm Món 1, 40.000đ vào giỏ' })).not.toHaveAttribute('data-added');
  });

  it('không có món: không vẽ gì', () => {
    const { container } = renderRow({ items: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it('hidden và id đi thẳng xuống danh sách', () => {
    const { container } = renderRow({ hidden: true, id: 'hang-kem' });
    const list = container.querySelector('ul')!;
    expect(list).toHaveAttribute('id', 'hang-kem');
    expect(list).toHaveAttribute('hidden');
    expect(list.className).toContain('tubu-addon-row');
  });

  it('các phần tử do hàng tự vẽ không mang thuộc tính style (số đo ở css/add-on-row.css)', () => {
    const { container } = renderRow();
    const own = container.querySelectorAll('.tubu-addon-row, .tubu-addon-tile, .tubu-addon-media, .tubu-addon-plus, .tubu-addon-tile-name');
    expect(own.length).toBe(1 + 3 * 4);
    own.forEach((el) => expect(el.hasAttribute('style'), el.className).toBe(false));
  });
});
