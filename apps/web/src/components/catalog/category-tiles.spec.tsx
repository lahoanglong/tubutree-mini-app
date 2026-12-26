// @vitest-environment jsdom
import { LayoutGrid } from 'lucide-react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, render, type Rendered } from '@/test-utils/dom';
import type { CategoryEntry } from '@/lib/browse-categories';
import { HUB_CATEGORY_MAX, HUB_TILE_HEIGHT, HUB_TILE_WIDTH } from '@tubutree/app-core/browse/hub';
import { CategoryTiles } from './category-tiles';

const entry = (i: number, image: string | null = null): CategoryEntry => ({ kind: 'category', key: `c${i}`, label: `Danh mục ${i}`, icon: LayoutGrid, image });
const many = (n: number) => Array.from({ length: n }, (_, i) => entry(i + 1));

let mounted: Rendered | null = null;
const mount = (props: Partial<Parameters<typeof CategoryTiles>[0]> = {}) => {
  const p = { entries: many(3), isLoading: false, placeholderCount: 4, onSelect: vi.fn(), onSelectAll: vi.fn(), ...props };
  mounted = render(<CategoryTiles {...p} />);
  return { c: mounted.container, ...p };
};
const names = (c: ParentNode) => [...c.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
const tiles = (c: ParentNode) => {
  const list = [...c.querySelectorAll<HTMLElement>('[data-testid="category-row"] > button')];
  expect(list.length).toBeGreaterThan(0);
  return list;
};
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('CategoryTiles: ảnh', () => {
  it('/img lỗi (404): ô lùi về ảnh gốc một lần và gắn data-fell-back; gốc cũng lỗi thì để yên', () => {
    const original = 'https://content.pancake.vn/2-26/cat.jpg';
    const { c } = mount({ entries: [entry(1, original)] });
    const img = c.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('/img?');
    act(() => void img.dispatchEvent(new Event('error')));
    expect(img.getAttribute('src')).toBe(original);
    expect(img.dataset.fellBack).toBe('1');
    act(() => void img.dispatchEvent(new Event('error')));
    expect(img.getAttribute('src')).toBe(original);
  });
});

describe('CategoryTiles', () => {
  it('vùng "Danh mục" có tiêu đề h2; 10 danh mục chỉ hiện 8 ô, "Xem tất cả" chỉ có một chỗ ở tiêu đề', () => {
    const { c } = mount({ entries: many(10) });
    const region = c.querySelector('section[aria-label="Danh mục"]')!;
    expect(region.querySelector('h2')!.textContent).toBe('Danh mục');
    expect(names(region)).toEqual(['Xem tất cả Danh mục', ...many(8).map((e) => e.label)]);
  });

  it('chạm ô gọi onSelect(mục); "Xem tất cả" ở tiêu đề gọi onSelectAll, kể cả khi ít danh mục', () => {
    const entries = many(3);
    const { c, onSelect, onSelectAll } = mount({ entries });
    click(c.querySelector('button[aria-label="Danh mục 2"]'));
    expect(onSelect).toHaveBeenCalledWith(entries[1]);
    click(c.querySelector('[data-testid="section-header"] button[aria-label="Xem tất cả Danh mục"]'));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
  });

  it('danh sách rỗng hoặc đang tải vẫn có "Xem tất cả" (hub không bao giờ cụt)', () => {
    expect(names(mount({ entries: [] }).c)).toEqual(['Xem tất cả Danh mục']);
    mounted?.unmount();
    expect(names(mount({ isLoading: true }).c)).toEqual(['Xem tất cả Danh mục']);
  });

  it('đang tải: placeholderCount khung chờ ẩn khỏi trình đọc', () => {
    const { c } = mount({ isLoading: true, placeholderCount: 6 });
    const loading = c.querySelector('[data-testid="category-grid-loading"]')!;
    expect(loading.getAttribute('aria-hidden')).toBe('true');
    expect(loading.children).toHaveLength(6);
  });

  it('đang tải với số ô của lần trước lớn hơn trần hub: khung chờ chặn ở 8 ô, không co lại khi dữ liệu về', () => {
    const { c } = mount({ entries: many(12), isLoading: true, placeholderCount: 12 });
    expect(c.querySelector('[data-testid="category-grid-loading"]')!.children).toHaveLength(HUB_CATEGORY_MAX);
  });

  it('khung chờ cao đúng bằng ô thật (đặt chỗ cho nhãn 2 dòng): hàng không nhảy khi dữ liệu về', () => {
    const loading = mount({ isLoading: true, placeholderCount: 3 });
    const placeholderHeights = [...loading.c.querySelector('[data-testid="category-grid-loading"]')!.children].map((el) => (el as HTMLElement).style.height);
    expect(new Set(placeholderHeights)).toEqual(new Set([`${HUB_TILE_HEIGHT}px`]));
    mounted?.unmount();
    const { c } = mount({ isLoading: false, placeholderCount: 3 });
    for (const b of tiles(c)) expect(b.style.minHeight).toBe(`${HUB_TILE_HEIGHT}px`);
  });

  it('ảnh danh mục qua bộ đổi cỡ; bộ đổi cỡ lỗi thì lùi về ảnh gốc', () => {
    const orig = 'https://content.pancake.vn/2-26/c.jpg';
    const { c } = mount({ entries: [entry(1, orig)] });
    const img = c.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('/img?w=');
    act(() => { img.dispatchEvent(new Event('error')); });
    expect(img.getAttribute('src')).toBe(orig);
  });

  it('ô cao tối thiểu 88px (vùng chạm); ảnh danh mục thay icon và chỉ để trang trí', () => {
    const { c } = mount({ entries: [entry(1, 'https://img.test/a.jpg'), entry(2)] });
    for (const b of tiles(c)) expect(parseFloat(b.style.minHeight)).toBeGreaterThanOrEqual(88);
    const imgs = c.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.getAttribute('src')).toBe('https://img.test/a.jpg');
    expect(imgs[0]!.getAttribute('alt')).toBe('');
  });

  it('nhãn tối đa hai dòng (line-clamp), không tràn ô', () => {
    const { c } = mount({ entries: [{ ...entry(1), label: 'Chăm sóc cá nhân và làm đẹp tự nhiên' }] });
    const label = c.querySelector<HTMLElement>('[data-tile-label]')!;
    expect(label.style.webkitLineClamp).toBe('2');
    expect(label.style.overflow).toBe('hidden');
  });

  it('một hàng vuốt ngang như Mini: ô rộng cố định, không co, không xuống hàng; khung chờ cùng khổ', () => {
    const { c } = mount({ entries: many(8) });
    // Mờ mép: ở 412px năm ô vừa khít màn, thiếu nó thì khách tưởng chỉ có năm nhóm.
    expect(c.querySelector('[data-testid="category-row"]')!.className).toContain('scroll-x tubu-scroll-fade');
    for (const b of tiles(c)) {
      expect(b.style.width).toBe(`${HUB_TILE_WIDTH}px`);
      expect(b.style.flex).toBe('0 0 auto');
    }
    mounted?.unmount();
    const loading = mount({ isLoading: true }).c.querySelector('[data-testid="category-grid-loading"]')!;
    expect(loading.className).toContain('scroll-x');
    expect((loading.children[0] as HTMLElement).style.width).toBe(`${HUB_TILE_WIDTH}px`);
  });
});
