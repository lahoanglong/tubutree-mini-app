// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CategoryNode } from '@tubutree/app-core/browse/category-tree';
import { click, render, type Rendered } from '@/test-utils/dom';
import { CategoryChipRow } from './category-chip-row';

const node = (id: string, name: string): CategoryNode => ({ id, parentId: null, name, slug: id, image: null, productCount: 2, children: [] });
const PARENT = node('da', 'Chăm sóc da');
const CHIPS = [node('rua-mat', 'Rửa mặt'), node('chong-nang', 'Chống nắng')];

let mounted: Rendered | null = null;
const mount = (activeId: string, onSelect = vi.fn()) => {
  mounted = render(<CategoryChipRow parent={PARENT} chips={CHIPS} activeId={activeId} onSelect={onSelect} />);
  const group = mounted.container.querySelector<HTMLElement>('[role="group"][aria-label="Danh mục con"]')!;
  const btn = (name: string) => [...group.querySelectorAll('button')].find((b) => b.textContent === name)!;
  return { group, btn, onSelect };
};
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('CategoryChipRow', () => {
  it('nhóm "Danh mục con": chip Tất cả + một chip mỗi danh mục con; Tất cả chọn khi đang ở cha', () => {
    const { group, btn } = mount('da');
    expect(group.querySelectorAll('button')).toHaveLength(3);
    expect(btn('Tất cả').getAttribute('aria-pressed')).toBe('true');
    expect(btn('Rửa mặt').getAttribute('aria-pressed')).toBe('false');
  });

  it('đang ở một con: chip đó được chọn; Tất cả quay về cha; anh em chuyển sang anh em', () => {
    const { btn, onSelect } = mount('chong-nang');
    expect(btn('Chống nắng').getAttribute('aria-pressed')).toBe('true');
    click(btn('Tất cả'));
    expect(onSelect).toHaveBeenLastCalledWith('da');
    click(btn('Rửa mặt'));
    expect(onSelect).toHaveBeenLastCalledWith('rua-mat');
  });

  it('chạm chip đang chọn không gọi onSelect', () => {
    const { btn, onSelect } = mount('rua-mat');
    click(btn('Rửa mặt'));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('mở trang ở danh mục con cuối hàng: chỉ hàng chip tự trượt tới chip đang chọn, không kéo cả trang', () => {
    const proto = HTMLElement.prototype;
    const left = vi.spyOn(proto, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return this.textContent === 'Chống nắng' ? 600 : 0;
    });
    const width = vi.spyOn(proto, 'offsetWidth', 'get').mockReturnValue(100);
    const client = vi.spyOn(proto, 'clientWidth', 'get').mockReturnValue(300);
    const pageScroll = vi.fn();
    proto.scrollIntoView = pageScroll;
    try {
      expect(mount('chong-nang').group.scrollLeft).toBe(500);
      mounted!.unmount();
      expect(mount('da').group.scrollLeft).toBe(0);
      expect(pageScroll).not.toHaveBeenCalled();
    } finally {
      left.mockRestore();
      width.mockRestore();
      client.mockRestore();
      delete (proto as Partial<HTMLElement>).scrollIntoView;
    }
  });

  it('hàng cuộn ngang tràn mép màn hình điện thoại (như Mini), đệm dọc ≥ 4px để vùng chạm 44px không bị cắt, ẩn từ lg (cột lọc đã có cây)', () => {
    const { group } = mount('da');
    expect(group.className).toContain('scroll-x');
    expect(group.className).toContain('tubu-bleed');
    expect(group.className).not.toMatch(/-mx-/);
    expect(group.className).toContain('lg:hidden');
    expect(group.style.maxWidth).toBe('');
    expect(parseFloat(group.style.paddingTop)).toBeGreaterThanOrEqual(4);
    expect(parseFloat(group.style.paddingBottom)).toBeGreaterThanOrEqual(4);
  });
});
