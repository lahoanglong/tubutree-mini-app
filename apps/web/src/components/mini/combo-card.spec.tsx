// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { click } from '@/test-utils/dom';
import { mount } from './harness';
import { ComboCard, type ComboCardItem } from './combo-card';

const item = (i: number, patch: Partial<ComboCardItem> = {}): ComboCardItem => ({
  id: `p${i}`, slug: `sp-${i}`, name: `Sản phẩm số ${i}`, brandLine: null, price: 100000, compareAt: null, discountPct: 0,
  isFlash: false, isDeal: false, imageBadge: null, label: null, meta: null, stock: 'in', stockText: null, rank: null,
  spoken: { price: 'Giá 100.000đ', stock: null, badges: null }, thumbnail: null, ...patch,
});
const items = (n: number) => Array.from({ length: n }, (_, i) => item(i + 1));
const base = { title: 'Combo giặt sạch', pct: 10, total: 374000, comboTotal: 337300 };
const MOUNT = (ui: Parameters<typeof mount>[0]): ParentNode => mount(ui).container;
const text = () => document.body.textContent ?? '';
const btn = (name: RegExp | string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => (typeof name === 'string' ? (b.getAttribute('aria-label') ?? b.textContent) === name : name.test(b.getAttribute('aria-label') ?? b.textContent ?? '')));
const q = (id: string) => document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`);

describe('ComboCard (web)', () => {
  it('showSaving (Trang món): chữ "Mua cả bộ" và "Tiết kiệm x" hiện ở hàng đáy, không nhãn % đè ảnh', () => {
    mount(<ComboCard {...base} items={items(3)} onAddAll={() => {}} showSaving />);
    const foot = q('combo-foot')[0]!;
    expect(foot.textContent).toContain('Mua cả bộ');
    expect(foot.textContent).toContain('Tiết kiệm 36.700đ');
    expect(q('combo-save')).toHaveLength(0);
  });

  it('3 món: Tiết kiệm (không nhãn Combo -n%), giá, nút có tên đọc đủ và gọi onAddAll một lần', () => {
    const onAddAll = vi.fn();
    mount(<ComboCard {...base} items={items(3)} onAddAll={onAddAll} />);
    expect(text()).not.toContain('Combo -');
    expect(text()).toContain('Tiết kiệm 36.700đ');
    expect(text()).toContain('337.300đ');
    expect(text()).toContain('374.000đ');
    const b = btn('Thêm cả combo Combo giặt sạch, 3 món, 337.300đ')!;
    expect(b.textContent).toBe('+ Thêm');
    click(b);
    expect(onAddAll).toHaveBeenCalledTimes(1);
  });

  it('Tiết kiệm và ô "+n" dùng số đều (tabular-nums) như giá', () => {
    mount(<ComboCard {...base} items={items(5)} onAddAll={() => {}} />);
    const save = q('combo-save')[0]!;
    expect(save.style.fontVariantNumeric).toBe('tabular-nums');
    expect(q('combo-more')[0]!.style.fontVariantNumeric).toBe('tabular-nums');
  });

  it('5 món: 3 ảnh, ô "+2", danh sách đọc "Gồm 5 món" đọc đủ 5 tên; 3 món: không ô "+n"', () => {
    const a = mount(<ComboCard {...base} items={items(5)} onAddAll={() => {}} />);
    expect(q('combo-thumb')).toHaveLength(3);
    expect(q('combo-more')[0]!.textContent).toBe('+2');
    const list = document.querySelector('ul[aria-label="Gồm 5 món"]')!;
    expect(list.querySelectorAll('li')).toHaveLength(5);
    a.unmount();
    mount(<ComboCard {...base} items={items(3)} onAddAll={() => {}} />);
    expect(q('combo-more')).toHaveLength(0);
  });

  it('giá combo >= tổng lẻ: không "Tiết kiệm", không "0đ", không số âm; vẫn có nút', () => {
    for (const comboTotal of [374000, 400000]) {
      const m = mount(<ComboCard {...base} comboTotal={comboTotal} items={items(2)} onAddAll={() => {}} />);
      expect(text()).not.toContain('Tiết kiệm');
      expect(text()).not.toContain('Combo -');
      expect(text()).not.toMatch(/-\s?\d[\d.]*đ/);
      expect(text()).not.toMatch(/\b0đ/);
      expect(btn(/Thêm cả combo/)).toBeTruthy();
      m.unmount();
    }
  });

  it('pct dương nhưng không có khoản tiết kiệm (35.000đ giảm 1% làm tròn nghìn vẫn 35.000đ): không nhãn Combo', () => {
    mount(<ComboCard {...base} pct={1} total={35000} comboTotal={35000} items={items(2)} onAddAll={() => {}} />);
    expect(text()).not.toContain('Combo -');
    expect(text()).not.toContain('Tiết kiệm');
  });

  it('mức tiết kiệm chỉ nói MỘT lần: dòng Tiết kiệm, không nhãn Combo -n% cạnh tiêu đề', () => {
    mount(<ComboCard {...base} items={items(2)} onAddAll={() => {}} />);
    expect(text()).not.toContain('Combo -');
    expect(text()).toContain('Tiết kiệm');
  });

  it('pct rác: không nhãn Combo; items rỗng: render rỗng', () => {
    for (const pct of [0, Number.NaN, -3]) {
      const m = mount(<ComboCard {...base} pct={pct} items={items(2)} onAddAll={() => {}} />);
      expect(text()).not.toContain('Combo -');
      m.unmount();
    }
    const e = mount(<ComboCard {...base} items={[]} onAddAll={() => {}} />);
    expect(e.container.innerHTML).toBe('');
  });

  it('busy: nút aria-busy/aria-disabled, bấm hai lần không gọi', () => {
    const onAddAll = vi.fn();
    mount(<ComboCard {...base} items={items(2)} onAddAll={onAddAll} busy />);
    const b = btn(/Thêm cả combo/)!;
    expect(b.getAttribute('aria-busy')).toBe('true');
    expect(b.getAttribute('aria-disabled')).toBe('true');
    click(b);
    click(b);
    expect(onAddAll).not.toHaveBeenCalled();
  });

  it('có món hết hàng: nút thành "Combo tạm hết", aria-disabled, bấm hai lần không gọi onAddAll, bỏ dòng Tiết kiệm', () => {
    const onAddAll = vi.fn();
    mount(<ComboCard {...base} items={[item(1), item(2, { stock: 'out', stockText: 'Tạm hết hàng' })]} onAddAll={onAddAll} />);
    expect(btn(/Thêm cả combo/)).toBeUndefined();
    const b = btn('Combo tạm hết: Combo giặt sạch')!;
    expect(b.getAttribute('aria-disabled')).toBe('true');
    click(b);
    click(b);
    expect(onAddAll).not.toHaveBeenCalled();
    expect(text()).not.toContain('Tiết kiệm');
  });

  it('giá cả bộ màu giá giảm khi có tiết kiệm, giá thường khi không có', () => {
    const a = mount(<ComboCard {...base} items={items(3)} onAddAll={() => {}} />);
    const priceOf = (t: string) => Array.from(document.querySelectorAll<HTMLElement>('span')).find((e) => e.textContent === t && e.children.length === 0)!;
    expect(priceOf('337.300đ').style.color).toBe('var(--color-text-price-deal)');
    a.unmount();
    mount(<ComboCard {...base} comboTotal={374000} items={items(3)} onAddAll={() => {}} />);
    expect(priceOf('374.000đ').style.color).toBe('var(--color-text-price)');
  });

  it('tạm hết: bỏ nhãn "Combo -n%" và giá gạch, giá không còn màu giảm; hai combo cùng hết hàng có tên nút khác nhau', () => {
    const a = mount(<ComboCard {...base} items={[item(1), item(2, { stock: 'out', stockText: 'Tạm hết hàng' })]} onAddAll={() => {}} />);
    expect(text()).not.toContain('Combo -');
    expect(text()).not.toContain('374.000đ');
    expect(Array.from(document.querySelectorAll<HTMLElement>('span')).find((e) => e.textContent === '337.300đ' && e.children.length === 0)!.style.color).toBe('var(--color-text-price)');
    a.unmount();
    mount(
      <>
        <ComboCard {...base} title="Combo A" items={[item(1, { stock: 'out' })]} onAddAll={() => {}} />
        <ComboCard {...base} title="Combo B" items={[item(2, { stock: 'out' })]} onAddAll={() => {}} />
      </>,
    );
    expect(btn('Combo tạm hết: Combo A')).toBeTruthy();
    expect(btn('Combo tạm hết: Combo B')).toBeTruthy();
  });

  it('hết hàng và đang busy: vẫn đọc "Combo tạm hết" (không spinner), vẫn không gọi; "Xem từng món" dùng được; đủ hàng thì nút thêm không aria-disabled', () => {
    const onAddAll = vi.fn();
    const onSeeItems = vi.fn();
    const a = mount(<ComboCard {...base} items={[item(1, { stock: 'out' })]} onAddAll={onAddAll} onSeeItems={onSeeItems} busy />);
    const b = btn('Combo tạm hết: Combo giặt sạch')!;
    expect(b.getAttribute('aria-busy')).toBeNull();
    click(b);
    expect(onAddAll).not.toHaveBeenCalled();
    click(btn('Xem từng món')!);
    expect(onSeeItems).toHaveBeenCalledTimes(1);
    a.unmount();
    mount(<ComboCard {...base} items={[item(1, { stock: 'in' })]} onAddAll={() => {}} />);
    expect(btn(/Thêm cả combo/)!.getAttribute('aria-disabled')).toBeNull();
  });

  it('món hết hàng hiện "Tạm hết hàng"; onSeeItems chỉ có khi truyền', () => {
    const onSeeItems = vi.fn();
    const a = mount(<ComboCard {...base} items={[item(1), item(2, { stock: 'out', stockText: 'Tạm hết hàng' })]} onAddAll={() => {}} />);
    expect(document.querySelector('ul')!.textContent).toContain('Tạm hết hàng');
    expect(btn('Xem từng món')).toBeUndefined();
    a.unmount();
    mount(<ComboCard {...base} items={items(2)} onAddAll={() => {}} onSeeItems={onSeeItems} />);
    click(btn('Xem từng món')!);
    expect(onSeeItems).toHaveBeenCalledTimes(1);
  });

  it('ảnh thật dùng thumbnail; thiếu ảnh vẫn dựng ô; không dùng ProductTile', () => {
    mount(<ComboCard {...base} items={[item(1, { thumbnail: 'https://cdn.example/a.jpg' }), item(2)]} onAddAll={() => {}} />);
    const thumbs = q('combo-thumb');
    expect(thumbs[0]!.querySelector('img')).not.toBeNull();
    expect(thumbs[1]!.querySelector('img')).toBeNull();
    const src = readFileSync(join(__dirname, 'combo-card.tsx'), 'utf8');
    expect(src.split('\n').filter((l) => l.startsWith('import')).join('\n')).not.toMatch(/product-tile|ProductTile/);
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
    mount(<ComboCard {...base} items={items(3)} onAddAll={() => {}} />);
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
    mount(<ComboCard {...base} total={300000} comboTotal={270000} items={items(3)} itemPrices onAddAll={() => {}} />);
    expect(document.querySelector('[data-testid="combo-summary"]')).toBeNull();
    expect(document.querySelectorAll('[data-testid="combo-item-price"]').length).toBe(3);
  });
});
