import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FbtLine } from '@tubutree/app-core/commerce/frequently-bought';
import { haptic } from '../../utils/haptic';
import { FrequentlyBoughtTogether } from './frequently-bought-together';

vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

const line = (n: number, over: Partial<FbtLine> = {}): FbtLine => ({
  key: `v${n}`,
  productId: `p${n}`,
  slug: `sp-${n}`,
  variationId: `v${n}`,
  name: `Món ${n}`,
  thumbnail: null,
  price: 50_000,
  compareAt: null,
  isCurrent: false,
  ...over,
});
const ITEMS = [line(1, { price: 40_000, compareAt: 55_000 }), line(2), line(3, { price: 30_000 })];

function renderFbt(over: Partial<React.ComponentProps<typeof FrequentlyBoughtTogether>> = {}) {
  return render(<FrequentlyBoughtTogether items={ITEMS} onAdd={vi.fn()} {...over} />);
}

describe('FrequentlyBoughtTogether (Mini)', () => {
  it('dòng miễn phí giao chỉ hiện khi có câu', () => {
    const { rerender } = renderFbt({ note: 'Thêm món này là đủ miễn phí giao' });
    expect(screen.getByTestId('fbt-freeship')).toHaveTextContent('Thêm món này là đủ miễn phí giao');
    rerender(<FrequentlyBoughtTogether items={ITEMS} onAdd={vi.fn()} note={null} />);
    expect(screen.queryByTestId('fbt-freeship')).toBeNull();
  });

  it('vùng có tiêu đề "Mua kèm tiết kiệm" khi có món giảm giá, mỗi món một ô, không có ô của món đang xem', () => {
    renderFbt();
    const region = screen.getByRole('region', { name: 'Mua kèm tiết kiệm' });
    expect(within(region).getByRole('heading', { level: 2, name: 'Mua kèm tiết kiệm' })).toBeInTheDocument();
    const tiles = within(region).getAllByTestId('fbt-row');
    expect(tiles.map((t) => t.getAttribute('data-variation-id'))).toEqual(['v1', 'v2', 'v3']);
    expect(tiles.map((t) => t.getAttribute('data-slug'))).toEqual(['sp-1', 'sp-2', 'sp-3']);
    expect(screen.queryByText('Món đang xem')).toBeNull();
  });

  it('không món nào giảm giá: tiêu đề "Thường mua kèm"', () => {
    renderFbt({ items: [line(1), line(2)] });
    expect(screen.getByRole('region', { name: 'Thường mua kèm' })).toBeInTheDocument();
  });

  it('không có ô tick, không nút "Thêm cả bộ" hay "Chọn tất cả"', () => {
    renderFbt();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryByTestId('fbt-select-all')).toBeNull();
    expect(screen.queryByText(/Thêm combo|Chọn tất cả/)).toBeNull();
  });

  it('mỗi ô có đúng một nút "+" với tên đọc {tên}, {giá}; chạm gọi onAdd với đúng món và rung nhẹ', () => {
    const onAdd = vi.fn();
    renderFbt({ onAdd });
    expect(screen.getAllByTestId('fbt-add')).toHaveLength(3);
    vi.mocked(haptic).mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Thêm Món 2, 50.000đ vào giỏ' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(ITEMS[1]);
    expect(haptic).toHaveBeenCalledWith('light');
  });

  it('giá gạch qua PriceTag cho món có giá gạch; món không giảm thì không gạch', () => {
    renderFbt();
    const [first, second] = screen.getAllByTestId('fbt-row');
    expect(within(first!).getByText('55.000đ').style.textDecoration).toBe('line-through');
    expect(within(first!).getByText('40.000đ')).toBeInTheDocument();
    expect(within(second!).queryByText(/55/)).toBeNull();
    expect(within(second!).getByText('50.000đ').style.fontVariantNumeric).toBe('tabular-nums');
  });

  it('đang thêm một món (busySlug): nút ô đó báo bận, mọi ô báo khoá (một khoá thêm chung), bấm không gọi onAdd', () => {
    const onAdd = vi.fn();
    renderFbt({ busySlug: 'sp-2', onAdd });
    const [a, b, c] = screen.getAllByTestId('fbt-add');
    expect(b).toHaveAttribute('aria-disabled', 'true');
    expect(b).toHaveAttribute('aria-busy', 'true');
    expect(a).toHaveAttribute('aria-disabled', 'true');
    expect(a).not.toHaveAttribute('aria-busy');
    fireEvent.click(b!);
    fireEvent.click(a!);
    fireEvent.click(c!);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('món đã thêm (addedSlugs): nút thành dấu ✓, khoá, đọc "Đã thêm {tên} vào giỏ"; bấm không gọi onAdd', () => {
    const onAdd = vi.fn();
    renderFbt({ addedSlugs: new Set(['sp-1']), onAdd });
    const done = screen.getByRole('button', { name: 'Đã thêm Món 1 vào giỏ' });
    expect(done).toHaveAttribute('aria-disabled', 'true');
    expect(done).toHaveAttribute('data-added', 'true');
    fireEvent.click(done);
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Thêm Món 2, 50.000đ vào giỏ' })).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('tối đa 3 ô dù nhận nhiều món hơn', () => {
    renderFbt({ items: [line(1), line(2), line(3), line(4), line(5)] });
    expect(screen.getAllByTestId('fbt-row')).toHaveLength(3);
  });

  it('không có món nào: không vẽ gì', () => {
    const { container } = renderFbt({ items: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it('chữ khách đọc không có dấu chấm than, không thuật ngữ cấm, không màu thô; số đo nằm ở CSS (không style trên khối)', () => {
    const { container } = renderFbt({ note: 'Thêm món này là đủ miễn phí giao' });
    expect(container.textContent).not.toContain('!');
    expect(container.textContent).not.toMatch(/freeship|voucher|flash sale/i);
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    container.querySelectorAll('.tubu-fbt, .tubu-fbt-ship, .tubu-addon-row, .tubu-addon-tile').forEach((el) => expect(el.hasAttribute('style'), el.className).toBe(false));
  });
});

describe('css/frequently-bought.css', () => {
  const css = readFileSync(resolve(__dirname, '../../css/frequently-bought.css'), 'utf8');

  it('khối dùng số đều và nền token', () => {
    expect(css).toMatch(/\.tubu-fbt\s*{[^}]*font-variant-numeric:\s*tabular-nums/);
    expect(css).toMatch(/\.tubu-fbt\s*{[^}]*background:\s*var\(--color-bg-surface\)/);
  });

  it('không màu thô, không primitive --stone/--forest', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/var\(--(stone|forest|p-)/);
  });
});
