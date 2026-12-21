import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FreeshipAddonRail, type FreeshipAddonItem } from './freeship-addon-rail';

const addon = (slug: string, price: number, over: Partial<FreeshipAddonItem> = {}): FreeshipAddonItem => ({
  slug,
  name: `Món ${slug}`,
  thumbnail: null,
  price,
  variationId: `v-${slug}`,
  ...over,
});
const ITEMS = [addon('a', 49_000), addon('b', 59_000, { compareAt: 79_000 }), addon('c', 39_000)];

describe('FreeshipAddonRail (Mini)', () => {
  it('có tiêu đề "Gợi ý mua thêm…", tối đa 3 ô trong một hàng (một danh sách), không có hàng cuộn ngang (tubu-w13-01)', () => {
    render(<FreeshipAddonRail items={[...ITEMS, addon('d', 29_000)]} onAdd={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Gợi ý mua thêm cho đủ Miễn phí giao hàng' })).toBeInTheDocument();
    expect(screen.getAllByTestId('freeship-addon')).toHaveLength(3);
    expect(screen.getByRole('list').children).toHaveLength(3);
    expect(document.querySelectorAll('.tubu-addon-row')).toHaveLength(1);
    expect(document.querySelector('.scroll-x')).toBeNull();
  });

  it('thẻ gốc là <section> có tên "Gợi ý mua thêm…"; báo bận (aria-busy) khi có món đang thêm, không báo khi rảnh', () => {
    const { rerender } = render(<FreeshipAddonRail items={ITEMS} onAdd={vi.fn()} />);
    const section = screen.getByTestId('freeship-addons');
    expect(section.tagName).toBe('SECTION');
    expect(section).toHaveAttribute('aria-label', 'Gợi ý mua thêm cho đủ Miễn phí giao hàng');
    expect(section).not.toHaveAttribute('aria-busy');
    rerender(<FreeshipAddonRail items={ITEMS} busySlug="a" onAdd={vi.fn()} />);
    expect(screen.getByTestId('freeship-addons')).toHaveAttribute('aria-busy', 'true');
  });

  it('mỗi ô: tên, giá qua PriceTag (giá gạch gạch ngang), nút "+" chỉ có biểu tượng, tên truy cập "Thêm {tên}, {giá} vào giỏ"', () => {
    render(<FreeshipAddonRail items={ITEMS} onAdd={vi.fn()} />);
    const [a, b] = screen.getAllByTestId('freeship-addon');
    expect(within(a!).getByText('Món a')).toBeInTheDocument();
    expect(within(a!).getByText('49.000đ')).toBeInTheDocument();
    expect(within(b!).getByText('59.000đ')).toBeInTheDocument();
    expect(within(b!).getByText('79.000đ').style.textDecoration).toBe('line-through');
    const add = within(a!).getByRole('button', { name: 'Thêm Món a, 49.000đ vào giỏ' });
    expect(add).toHaveAttribute('data-testid', 'freeship-add');
    expect(add).toHaveTextContent('');
    expect(screen.queryByText('+ Thêm')).toBeNull();
  });

  it('mỗi ô mang data-slug và data-variation-id của món', () => {
    render(<FreeshipAddonRail items={ITEMS} onAdd={vi.fn()} />);
    const tiles = screen.getAllByTestId('freeship-addon');
    expect(tiles.map((c) => c.getAttribute('data-slug'))).toEqual(['a', 'b', 'c']);
    expect(tiles.map((c) => c.getAttribute('data-variation-id'))).toEqual(['v-a', 'v-b', 'v-c']);
  });

  it('giá dùng số đều (tabular-nums)', () => {
    render(<FreeshipAddonRail items={ITEMS} onAdd={vi.fn()} />);
    expect(screen.getByText('49.000đ').style.fontVariantNumeric).toBe('tabular-nums');
  });

  it('một chạm "+" gọi onAdd đúng món (kèm variationId)', () => {
    const onAdd = vi.fn();
    render(<FreeshipAddonRail items={[ITEMS[2]!, ITEMS[0]!]} onAdd={onAdd} />);
    const tile = screen.getAllByTestId('freeship-addon').find((t) => t.dataset.slug === 'c')!;
    fireEvent.click(within(tile).getByTestId('freeship-add'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ slug: 'c', variationId: 'v-c', price: 39_000 }));
  });

  it('busySlug: nút của ô đó báo bận (aria-busy, khoá) và không gọi onAdd; ô khác không báo bận và vẫn bấm được', () => {
    const onAdd = vi.fn();
    render(<FreeshipAddonRail items={ITEMS} busySlug="a" onAdd={onAdd} />);
    const busyBtn = screen.getByRole('button', { name: /Thêm Món a, .* vào giỏ/ });
    expect(busyBtn).toHaveAttribute('aria-busy', 'true');
    expect(busyBtn).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(busyBtn);
    expect(onAdd).not.toHaveBeenCalled();
    const other = screen.getByRole('button', { name: /Thêm Món b, .* vào giỏ/ });
    expect(other).not.toHaveAttribute('aria-disabled', 'true');
    expect(other).not.toHaveAttribute('aria-busy');
    fireEvent.click(other);
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ slug: 'b' }));
  });

  it('rỗng: không vẽ gì (không để tiêu đề trơ)', () => {
    const { container } = render(<FreeshipAddonRail items={[]} onAdd={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('các phần tử do dải tự vẽ không mang thuộc tính style và không có màu thô (số đo ở css/add-on-row.css)', () => {
    const { container } = render(<FreeshipAddonRail items={ITEMS} onAdd={vi.fn()} />);
    const own = container.querySelectorAll('.tubu-addon-row, .tubu-addon-tile, .tubu-addon-media, .tubu-addon-plus, .tubu-addon-tile-name');
    expect(own.length).toBe(1 + 3 * 4);
    own.forEach((el) => expect(el.hasAttribute('style')).toBe(false));
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('chữ khách đọc không có "Freeship" và không dấu chấm than', () => {
    const { container } = render(<FreeshipAddonRail items={ITEMS} onAdd={vi.fn()} />);
    expect(container.textContent).not.toMatch(/freeship/i);
    expect(container.textContent).not.toContain('!');
  });
});

describe('css/add-on-row.css: hàng ô gợi ý bù đơn', () => {
  function loadRules() {
    const style = document.createElement('style');
    style.textContent = readFileSync(resolve(__dirname, '../../css/add-on-row.css'), 'utf8');
    document.head.appendChild(style);
    return Array.from(style.sheet!.cssRules).filter((r): r is CSSStyleRule => 'selectorText' in r);
  }
  afterEach(() => document.head.querySelectorAll('style').forEach((s) => s.remove()));
  const rule = (sel: string) => loadRules().find((r) => r.selectorText === sel)!;

  it('hàng là lưới 3 cột minmax(0,1fr) (không tràn ngang), số đều', () => {
    const row = rule('.tubu-addon-row').style;
    expect(row.getPropertyValue('display')).toBe('grid');
    expect(row.getPropertyValue('grid-template-columns').replace(/\s+/g, '')).toBe('repeat(3,minmax(0,1fr))');
    expect(row.getPropertyValue('font-variant-numeric')).toBe('tabular-nums');
  });

  it('ô co theo cột: min-width 0, không rộng cố định', () => {
    const tile = rule('.tubu-addon-tile').style;
    expect(tile.getPropertyValue('min-width')).toMatch(/^0(px)?$/);
    expect(tile.getPropertyValue('width')).toBe('');
  });

  it('nút "+" dùng tubu-hit-44-square cho vùng chạm 44 (nút nhìn 32px)', () => {
    render(<FreeshipAddonRail items={ITEMS} onAdd={vi.fn()} />);
    screen.getAllByTestId('freeship-add').forEach((b) => expect(b.className).toContain('tubu-hit-44-square'));
    const plus = rule('.tubu-addon-plus').style;
    expect(plus.getPropertyValue('width')).toBe('32px');
    expect(plus.getPropertyValue('height')).toBe('32px');
  });
});

describe('FreeshipAddonRail (Mini) `collapsible`: dải gập sau một dòng (w47-01)', () => {
  it('gập sẵn: tiêu đề bọc nút "Gợi ý thêm để được Miễn phí giao hàng", chưa thấy thẻ; chạm mở/gập', () => {
    render(<FreeshipAddonRail items={ITEMS} stage="freeship" collapsible onAdd={vi.fn()} />);
    const heading = screen.getByRole('heading', { name: 'Gợi ý thêm để được Miễn phí giao hàng' });
    const toggle = within(heading).getByRole('button');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryAllByRole('button', { name: /^Thêm / })).toHaveLength(0);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('button', { name: /^Thêm / }).length).toBeGreaterThan(0);
    fireEvent.click(toggle);
    expect(screen.queryAllByRole('button', { name: /^Thêm / })).toHaveLength(0);
  });

  it('mốc quà: dòng gập là tiêu đề có số còn thiếu', () => {
    render(<FreeshipAddonRail items={ITEMS} stage="gift" title="Thêm 40.000đ nữa để nhận quà dùng thử 0đ" collapsible onAdd={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Thêm 40.000đ nữa để nhận quà dùng thử 0đ' })).toBeInTheDocument();
  });

  it('không truyền collapsible: mở sẵn như cũ, không có nút gập', () => {
    render(<FreeshipAddonRail items={ITEMS} onAdd={vi.fn()} />);
    expect(screen.queryByTestId('freeship-addons-toggle')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Thêm / }).length).toBeGreaterThan(0);
  });
});
