import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ProductCardView } from '@tubutree/app-core/commerce/product-card-view';
import { ComboCard, type ComboCardItem } from './combo-card';

const item = (i: number, patch: Partial<ComboCardItem> = {}): ComboCardItem => ({
  id: `p${i}`, slug: `sp-${i}`, name: `Sản phẩm số ${i}`, brandLine: null, price: 100000, compareAt: null, discountPct: 0,
  isFlash: false, isDeal: false, imageBadge: null, label: null, meta: null, stock: 'in', stockText: null, rank: null,
  spoken: { price: 'Giá 100.000đ', stock: null, badges: null },
  thumbnail: null,
  ...patch,
});
const items = (n: number) => Array.from({ length: n }, (_, i) => item(i + 1));
const base = { title: 'Combo giặt sạch', pct: 10, total: 374000, comboTotal: 337300 };
const MOUNT = (ui: Parameters<typeof render>[0]): ParentNode => render(ui).container;

describe('ComboCard', () => {
  it('showSaving (Trang món): chữ "Mua cả bộ" và "Tiết kiệm x" hiện ở hàng đáy, không nhãn % đè ảnh', () => {
    render(<ComboCard {...base} items={items(3)} onAddAll={() => {}} showSaving />);
    const foot = screen.getByTestId('combo-foot');
    expect(foot).toHaveTextContent('Mua cả bộ');
    expect(foot).toHaveTextContent('Tiết kiệm 36.700đ');
    expect(screen.queryByTestId('combo-save')).toBeNull();
  });

  it('3 món: Tiết kiệm 36.700đ (không nhãn Combo -n%), nút thêm cả combo có tên đọc đủ và gọi onAddAll một lần', () => {
    const onAddAll = vi.fn();
    render(<ComboCard {...base} items={items(3)} onAddAll={onAddAll} />);
    expect(screen.queryByText(/Combo -/)).toBeNull();
    expect(screen.getByText('Tiết kiệm 36.700đ')).toBeVisible();
    const btn = screen.getByRole('button', { name: 'Thêm cả combo Combo giặt sạch, 3 món, 337.300đ' });
    expect(btn).toHaveTextContent('+ Thêm');
    expect(screen.getByTestId('combo-save')).toHaveTextContent('-10%');
    fireEvent.click(btn);
    expect(onAddAll).toHaveBeenCalledTimes(1);
  });

  it('giá combo và giá gạch của cả bộ cùng hiện', () => {
    render(<ComboCard {...base} items={items(3)} onAddAll={() => {}} />);
    expect(screen.getByText('337.300đ')).toBeVisible();
    expect(screen.getByText('374.000đ')).toBeVisible();
  });

  it('nhãn tiết kiệm màu giá giảm (--color-text-price-deal)', () => {
    render(<ComboCard {...base} items={items(3)} onAddAll={() => {}} />);
    expect(screen.getByTestId('combo-save').style.color).toBe('var(--color-text-price-deal)');
  });

  it('Tiết kiệm và ô "+n" dùng số đều (tabular-nums) như giá', () => {
    render(<ComboCard {...base} items={items(5)} onAddAll={() => {}} />);
    expect(screen.getByTestId('combo-save').style.fontVariantNumeric).toBe('tabular-nums');
    expect(screen.getByTestId('combo-more').style.fontVariantNumeric).toBe('tabular-nums');
  });

  it('5 món: đúng 3 ảnh, ô "+2"; danh sách đọc "Gồm 5 món" đọc đủ 5 tên', () => {
    render(<ComboCard {...base} items={items(5)} onAddAll={() => {}} />);
    expect(screen.getAllByTestId('combo-thumb')).toHaveLength(3);
    expect(screen.getByTestId('combo-more')).toHaveTextContent('+2');
    const list = screen.getByRole('list', { name: 'Gồm 5 món' });
    expect(list.querySelectorAll('li')).toHaveLength(5);
    expect(list).toHaveTextContent('Sản phẩm số 5');
  });

  it('3 món trở xuống: không ô "+n"', () => {
    render(<ComboCard {...base} items={items(3)} onAddAll={() => {}} />);
    expect(screen.queryByTestId('combo-more')).toBeNull();
    expect(screen.getAllByTestId('combo-thumb')).toHaveLength(3);
  });

  it('giá combo >= tổng lẻ: không "Tiết kiệm", không "0đ", không số âm; vẫn có nút', () => {
    for (const comboTotal of [374000, 400000]) {
      const { unmount } = render(<ComboCard {...base} comboTotal={comboTotal} items={items(2)} onAddAll={() => {}} />);
      expect(screen.queryByText(/Tiết kiệm/)).toBeNull();
      expect(screen.queryByText(/Combo -/)).toBeNull();
      expect(document.body.textContent).not.toMatch(/-\s?\d[\d.]*đ/);
      expect(document.body.textContent).not.toMatch(/\b0đ/);
      expect(screen.getByRole('button', { name: /Thêm cả combo/ })).toBeInTheDocument();
      unmount();
    }
  });

  it('pct dương nhưng không có khoản tiết kiệm (làm tròn nghìn: 35.000đ giảm 1% vẫn 35.000đ): không nhãn Combo', () => {
    render(<ComboCard {...base} pct={1} total={35000} comboTotal={35000} items={items(2)} onAddAll={() => {}} />);
    expect(screen.queryByText(/Combo -/)).toBeNull();
    expect(screen.queryByText(/Tiết kiệm/)).toBeNull();
  });

  it('mức tiết kiệm chỉ nói MỘT lần: dòng Tiết kiệm, không nhãn Combo -n% cạnh tiêu đề', () => {
    render(<ComboCard {...base} items={items(2)} onAddAll={() => {}} />);
    expect(screen.queryByText(/Combo -/)).toBeNull();
    expect(screen.getByText(/Tiết kiệm/)).toBeInTheDocument();
  });

  it('pct rác (0, NaN, âm): không nhãn Combo', () => {
    for (const pct of [0, Number.NaN, -3]) {
      const { unmount } = render(<ComboCard {...base} pct={pct} items={items(2)} onAddAll={() => {}} />);
      expect(screen.queryByText(/Combo -/)).toBeNull();
      unmount();
    }
  });

  it('items rỗng: render rỗng', () => {
    const { container } = render(<ComboCard {...base} items={[]} onAddAll={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('busy: nút aria-busy/aria-disabled, bấm hai lần không gọi', () => {
    const onAddAll = vi.fn();
    render(<ComboCard {...base} items={items(2)} onAddAll={onAddAll} busy />);
    const btn = screen.getByRole('button', { name: /Thêm cả combo/ });
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onAddAll).not.toHaveBeenCalled();
  });

  it('món hết hàng hiện "Tạm hết hàng" trong danh sách', () => {
    render(<ComboCard {...base} items={[item(1), item(2, { stock: 'out', stockText: 'Tạm hết hàng' })]} onAddAll={() => {}} />);
    expect(screen.getByRole('list', { name: 'Gồm 2 món' })).toHaveTextContent('Tạm hết hàng');
  });

  it('có món hết hàng: nút thành "Combo tạm hết", aria-disabled, bấm hai lần không gọi onAddAll, bỏ dòng Tiết kiệm', () => {
    const onAddAll = vi.fn();
    render(<ComboCard {...base} items={[item(1), item(2, { stock: 'out', stockText: 'Tạm hết hàng' })]} onAddAll={onAddAll} />);
    expect(screen.queryByRole('button', { name: /Thêm cả combo/ })).toBeNull();
    const btn = screen.getByRole('button', { name: 'Combo tạm hết: Combo giặt sạch' });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onAddAll).not.toHaveBeenCalled();
    expect(screen.queryByText(/Tiết kiệm/)).toBeNull();
  });

  it('giá cả bộ màu giá giảm khi có tiết kiệm, giá thường khi không có', () => {
    const { unmount } = render(<ComboCard {...base} items={items(3)} onAddAll={() => {}} />);
    expect(screen.getByText('337.300đ').style.color).toBe('var(--color-text-price-deal)');
    unmount();
    render(<ComboCard {...base} comboTotal={374000} items={items(3)} onAddAll={() => {}} />);
    expect(screen.getByText('374.000đ').style.color).toBe('var(--color-text-price)');
  });

  it('tạm hết: bỏ nhãn "Combo -n%" và giá gạch (khoản tiết kiệm không mua được), giá không còn màu giảm', () => {
    render(<ComboCard {...base} items={[item(1), item(2, { stock: 'out', stockText: 'Tạm hết hàng' })]} onAddAll={() => {}} />);
    expect(screen.queryByText(/Combo -/)).toBeNull();
    expect(screen.queryByText('374.000đ')).toBeNull();
    expect(screen.getByText('337.300đ').style.color).toBe('var(--color-text-price)');
  });

  it('hai combo cùng hết hàng trên một trang có tên nút khác nhau', () => {
    render(
      <>
        <ComboCard {...base} title="Combo A" items={[item(1, { stock: 'out' })]} onAddAll={() => {}} />
        <ComboCard {...base} title="Combo B" items={[item(2, { stock: 'out' })]} onAddAll={() => {}} />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Combo tạm hết: Combo A' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Combo tạm hết: Combo B' })).toBeInTheDocument();
  });

  it('hết hàng và đang busy: vẫn đọc "Combo tạm hết" (không spinner che nhãn), vẫn không gọi', () => {
    const onAddAll = vi.fn();
    render(<ComboCard {...base} items={[item(1, { stock: 'out' })]} onAddAll={onAddAll} busy />);
    const btn = screen.getByRole('button', { name: 'Combo tạm hết: Combo giặt sạch' });
    expect(btn).not.toHaveAttribute('aria-busy');
    fireEvent.click(btn);
    expect(onAddAll).not.toHaveBeenCalled();
  });

  it('hết hàng: "Xem từng món" vẫn dùng được; còn đủ hàng: nút thêm không aria-disabled', () => {
    const onSeeItems = vi.fn();
    const { rerender } = render(<ComboCard {...base} items={[item(1, { stock: 'out' })]} onAddAll={() => {}} onSeeItems={onSeeItems} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem từng món' }));
    expect(onSeeItems).toHaveBeenCalledTimes(1);
    rerender(<ComboCard {...base} items={[item(1, { stock: 'in' })]} onAddAll={() => {}} />);
    expect(screen.getByRole('button', { name: /Thêm cả combo/ })).not.toHaveAttribute('aria-disabled');
  });

  it('onSeeItems: nút phụ "Xem từng món" chỉ có khi truyền, bấm gọi một lần', () => {
    const onSeeItems = vi.fn();
    const { rerender } = render(<ComboCard {...base} items={items(2)} onAddAll={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Xem từng món' })).toBeNull();
    rerender(<ComboCard {...base} items={items(2)} onAddAll={() => {}} onSeeItems={onSeeItems} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem từng món' }));
    expect(onSeeItems).toHaveBeenCalledTimes(1);
  });

  it('ảnh thật dùng thumbnail của món; thiếu ảnh vẫn dựng ô (lá xanh)', () => {
    render(<ComboCard {...base} items={[item(1, { thumbnail: 'https://cdn.example/a.jpg' }), item(2)]} onAddAll={() => {}} />);
    const thumbs = screen.getAllByTestId('combo-thumb');
    expect(thumbs).toHaveLength(2);
    expect(thumbs[0]!.querySelector('img')).not.toBeNull();
    expect(thumbs[1]!.querySelector('img')).toBeNull();
  });

  it('không dùng ProductTile (thẻ sản phẩm do P4 quản)', () => {
    const src = readFileSync(join(__dirname, 'combo-card.tsx'), 'utf8');
    expect(src.split('\n').filter((l) => l.startsWith('import')).join('\n')).not.toMatch(/product-tile|ProductTile/);
  });

  it('kiểu ComboCardItem nhận được ProductCardView thuần (thumbnail tuỳ chọn)', () => {
    const pure: ProductCardView = { ...item(1) };
    const asItem: ComboCardItem = pure;
    expect(asItem.id).toBe('p1');
  });
  describe('itemPrices (trang sản phẩm, Bộ quà tặng): giá từng món so với giá lẻ', () => {
    const priced = [item(1, { name: 'Nước giặt', price: 89_000 }), item(2, { name: 'Nước rửa chén', price: 125_500 }), item(3, { name: 'Xịt lau', price: 45_999 })];
    // 89.000 + 125.500 + 45.999 = 260.499; giảm 10% từng món làm tròn xuống: 80.100 + 112.950 + 41.400 = 234.450.
    const exact = { title: 'Combo nhà sạch', pct: 10, total: 260_499, comboTotal: 234_450 };
    const rows = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>('[data-testid="combo-item-price"]'));
    const struck = (row: HTMLElement) => Array.from(row.querySelectorAll<HTMLElement>('span')).filter((s) => s.style.textDecoration === 'line-through').map((s) => s.textContent);

    it('mỗi dòng: tên, giá trong bộ, giá lẻ gạch; tổng các giá trong bộ bằng giá cả bộ', () => {
      const root = MOUNT(<ComboCard {...exact} items={priced} itemPrices onAddAll={() => {}} />);
      const r = rows(root);
      expect(r).toHaveLength(3);
      expect(r[0]!.textContent).toContain('Nước giặt');
      expect(r[0]!.textContent).toContain('80.100đ');
      expect(struck(r[0]!)).toEqual(['89.000đ']);
      expect(struck(r[1]!)).toEqual(['125.500đ']);
      expect(r[2]!.textContent).toContain('41.400đ');
      // Ảnh bên trái, tên 2 dòng và giá xếp dọc bên phải.
      expect(r[0]!.querySelector('[data-testid="combo-thumb"]')).not.toBeNull();
      expect((r[0]!.firstElementChild as HTMLElement).style.display).toBe('flex');
    });

    it('mặc định tắt (Trang chủ, gian hàng): danh sách chỉ có tên', () => {
      const root = MOUNT(<ComboCard {...exact} items={priced} onAddAll={() => {}} />);
      expect(rows(root)).toHaveLength(0);
    });

    it('máy chủ kẹp mức giảm (giá cả bộ khác phép chia %): từng món chỉ có giá lẻ, không gạch, không bịa giá trong bộ', () => {
      const root = MOUNT(<ComboCard {...exact} comboTotal={250_000} items={priced} itemPrices onAddAll={() => {}} />);
      const r = rows(root);
      expect(r).toHaveLength(3);
      expect(r[0]!.textContent).toContain('89.000đ');
      expect(r.flatMap(struck)).toEqual([]);
    });

    it('combo tạm hết hay dữ liệu lệch: không có giá từng món', () => {
      const out = [priced[0]!, { ...priced[1]!, stock: 'out' as const, stockText: 'Hết hàng' }, priced[2]!];
      expect(rows(MOUNT(<ComboCard {...exact} items={out} itemPrices onAddAll={() => {}} />))).toHaveLength(0);
      expect(rows(MOUNT(<ComboCard {...exact} total={300_000} items={priced} itemPrices onAddAll={() => {}} />))).toHaveLength(0);
    });
  });
  it('thẻ gọn: dòng tóm tắt "n món · tên", giá và nút cùng hàng đáy, thẻ giãn đủ chiều cao ô (kệ thẳng hàng)', () => {
    render(<ComboCard {...base} items={items(3)} onAddAll={() => {}} />);
    const summary = document.querySelector<HTMLElement>('[data-testid="combo-summary"]')!;
    expect(summary.textContent).toBe('3 món · Sản phẩm số 1, Sản phẩm số 2, Sản phẩm số 3');
    expect(summary.style.whiteSpace).toBe('nowrap');
    const foot = document.querySelector<HTMLElement>('[data-testid="combo-foot"]')!;
    expect(foot.style.marginTop).toBe('auto');
    expect(foot.querySelector('button')).not.toBeNull();
    expect(foot.textContent).toContain('337.300đ');
    const card = foot.parentElement!.parentElement!.parentElement!;
    expect(card.style.height).toBe('100%');
  });

  it('itemPrices: không dòng tóm tắt (đã có từng dòng món kèm giá)', () => {
    render(<ComboCard {...base} total={300000} comboTotal={270000} items={items(3)} itemPrices onAddAll={() => {}} />);
    expect(document.querySelector('[data-testid="combo-summary"]')).toBeNull();
    expect(document.querySelectorAll('[data-testid="combo-item-price"]').length).toBe(3);
  });
});
