// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { SortBar } from '@/components/mini/sort-bar';
import { Chip } from './chip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  return container;
}

describe('Danh mục: vùng chạm 44px ở điện thoại', () => {
  it('mọi nút của thanh sắp xếp + Lọc cao tối thiểu 44px và rộng tối thiểu 44px', () => {
    const c = mount(
      createElement(SortBar, {
        value: 'default',
        options: [
          { value: 'default', label: 'Phổ biến' },
          { value: 'best_seller', label: 'Bán chạy' },
          { value: 'newest', label: 'Mới' },
          { value: 'price', label: 'Giá' },
        ],
        onChange: () => undefined,
        onFilter: () => undefined,
      }),
    );
    const buttons = Array.from(c.querySelectorAll('button'));
    expect(buttons).toHaveLength(5);
    for (const b of buttons) {
      expect(parseInt(b.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
      expect(parseInt(b.style.minWidth, 10)).toBeGreaterThanOrEqual(44);
    }
  });

  it('Chip (danh mục con, đang lọc, gợi ý gần đúng) giữ min-h-11 + tubu-hit-44', () => {
    const c = mount(createElement(Chip, { selected: false, onPress: () => undefined, children: 'Nước rửa chén' }));
    const b = c.querySelector('button')!;
    expect(b.className).toContain('min-h-11');
    expect(b.className).toContain('tubu-hit-44');
  });
});
