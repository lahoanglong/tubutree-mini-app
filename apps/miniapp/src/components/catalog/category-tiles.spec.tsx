import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LayoutGrid } from 'lucide-react';
import type * as ZmpUi from 'zmp-ui';

vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<typeof ZmpUi>()), useNavigate: () => vi.fn() }));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

import type { CategoryEntry } from '../../hooks/use-categories';
import { HUB_CATEGORY_MAX, HUB_TILE_HEIGHT, HUB_TILE_WIDTH } from '@tubutree/app-core/browse/hub';
import { CategoryTiles } from './category-tiles';

const entry = (i: number, image: string | null = null): CategoryEntry => ({ kind: 'category', key: `c${i}`, label: `Danh mục ${i}`, icon: LayoutGrid, image });
const many = (n: number) => Array.from({ length: n }, (_, i) => entry(i + 1));

describe('CategoryTiles', () => {
  it('vùng "Danh mục" có tiêu đề h2; 10 danh mục chỉ hiện 8 ô, "Xem tất cả" chỉ có một chỗ ở tiêu đề', () => {
    render(<CategoryTiles entries={many(10)} isLoading={false} placeholderCount={4} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    const region = screen.getByRole('region', { name: 'Danh mục' });
    expect(within(region).getByRole('heading', { level: 2, name: 'Danh mục' })).toBeInTheDocument();
    const names = within(region).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Xem tất cả Danh mục', ...many(8).map((e) => e.label)]);
  });

  it('chạm ô gọi onSelect(mục); "Xem tất cả" ở tiêu đề gọi onSelectAll, kể cả khi ít danh mục', () => {
    const onSelect = vi.fn();
    const onSelectAll = vi.fn();
    const entries = many(3);
    render(<CategoryTiles entries={entries} isLoading={false} placeholderCount={4} onSelect={onSelect} onSelectAll={onSelectAll} />);
    fireEvent.click(screen.getByRole('button', { name: 'Danh mục 2' }));
    expect(onSelect).toHaveBeenCalledWith(entries[1]);
    fireEvent.click(within(screen.getByTestId('section-header')).getByRole('button', { name: 'Xem tất cả Danh mục' }));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
  });

  it('danh sách rỗng hoặc đang tải vẫn có "Xem tất cả" (hub không bao giờ cụt)', () => {
    const { rerender } = render(<CategoryTiles entries={[]} isLoading={false} placeholderCount={4} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Xem tất cả Danh mục']);
    rerender(<CategoryTiles entries={many(3)} isLoading placeholderCount={4} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Xem tất cả Danh mục']);
  });

  it('đang tải: placeholderCount khung chờ ẩn khỏi trình đọc', () => {
    render(<CategoryTiles entries={many(3)} isLoading placeholderCount={6} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    const loading = screen.getByTestId('category-grid-loading');
    expect(loading).toHaveAttribute('aria-hidden', 'true');
    expect(loading.children).toHaveLength(6);
  });

  it('đang tải với số ô của lần trước lớn hơn trần hub: khung chờ chặn ở 8 ô, không co lại khi dữ liệu về', () => {
    render(<CategoryTiles entries={many(12)} isLoading placeholderCount={12} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    expect(screen.getByTestId('category-grid-loading').children).toHaveLength(HUB_CATEGORY_MAX);
  });

  it('một hàng vuốt ngang: ô rộng cố định, không co, không xuống hàng; khung chờ cùng khổ', () => {
    const { rerender } = render(<CategoryTiles entries={many(8)} isLoading={false} placeholderCount={4} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    const row = screen.getByTestId('category-row');
    // Mờ mép: ở 412px năm ô vừa khít màn, thiếu nó thì khách tưởng chỉ có năm nhóm.
    expect(row).toHaveClass('scroll-x', 'tubu-scroll-fade');
    for (const b of within(row).getAllByRole('button')) {
      expect(b.style.width).toBe(`${HUB_TILE_WIDTH}px`);
      expect(b.style.flex).toBe('0 0 auto');
    }
    rerender(<CategoryTiles entries={[]} isLoading placeholderCount={4} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    const loading = screen.getByTestId('category-grid-loading');
    expect(loading).toHaveClass('scroll-x');
    expect((loading.children[0] as HTMLElement).style.width).toBe(`${HUB_TILE_WIDTH}px`);
  });

  it('khung chờ cao đúng bằng ô thật (đặt chỗ cho nhãn 2 dòng): hàng không nhảy khi dữ liệu về', () => {
    const { rerender } = render(<CategoryTiles entries={many(3)} isLoading placeholderCount={3} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    const placeholderHeights = [...screen.getByTestId('category-grid-loading').children].map((c) => (c as HTMLElement).style.height);
    expect(new Set(placeholderHeights)).toEqual(new Set([`${HUB_TILE_HEIGHT}px`]));
    rerender(<CategoryTiles entries={many(3)} isLoading={false} placeholderCount={3} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    for (const b of within(screen.getByTestId('category-row')).getAllByRole('button')) expect(b.style.minHeight).toBe(`${HUB_TILE_HEIGHT}px`);
  });

  it('ô cao tối thiểu 88px (vùng chạm), ảnh danh mục thay icon và chỉ để trang trí', () => {
    const entries = [entry(1, 'https://img.test/a.jpg'), entry(2)];
    const { container } = render(<CategoryTiles entries={entries} isLoading={false} placeholderCount={4} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    for (const b of within(screen.getByTestId('category-row')).getAllByRole('button')) expect(parseFloat(b.style.minHeight)).toBeGreaterThanOrEqual(88);
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('src', 'https://img.test/a.jpg');
    expect(img).toHaveAttribute('alt', '');
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('nhãn tối đa hai dòng (cắt bằng line-clamp), không tràn ô', () => {
    render(<CategoryTiles entries={[{ ...entry(1), label: 'Chăm sóc cá nhân và làm đẹp tự nhiên' }]} isLoading={false} placeholderCount={4} onSelect={vi.fn()} onSelectAll={vi.fn()} />);
    const label = screen.getByRole('button', { name: 'Chăm sóc cá nhân và làm đẹp tự nhiên' }).querySelector('[data-tile-label]') as HTMLElement;
    expect(label.style.webkitLineClamp).toBe('2');
    expect(label.style.overflow).toBe('hidden');
  });
});
