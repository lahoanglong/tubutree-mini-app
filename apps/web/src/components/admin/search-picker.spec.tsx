// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { SearchPicker } from './search-picker';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

describe('SearchPicker: dòng không chọn được (disabled)', () => {
  it('dòng disabled: aria-disabled, hiện lý do (detail), bấm không chọn và danh sách giữ nguyên; dòng khác chọn bình thường', async () => {
    const search = vi.fn(async () => ({ options: [{ id: 'a', label: 'Dòng lỗi', detail: 'Lý do không chọn được', disabled: true }, { id: 'b', label: 'Dòng tốt' }] }));
    const onChange = vi.fn();
    mounted = render(<SearchPicker value={null} onChange={onChange} label="Thêm" placeholder="Gõ…" queryKey="w400e-disabled" search={search} debounceMs={0} />);
    const c = mounted.container;
    typeInto(c.querySelector('input[type="search"]'), 'dong');
    await wait(30);
    await flush();
    const [bad, good] = Array.from(c.querySelectorAll<HTMLElement>('[role="option"]'));
    expect(bad!.getAttribute('aria-disabled')).toBe('true');
    expect(bad!.textContent).toContain('Lý do không chọn được');
    click(bad!);
    expect(onChange).not.toHaveBeenCalled();
    expect(c.querySelectorAll('[role="option"]')).toHaveLength(2);
    click(good!);
    expect(onChange).toHaveBeenCalledWith({ id: 'b', label: 'Dòng tốt' });
  });
});

describe('SearchPicker: danh sách kết quả không nán lại sau khi chọn hoặc xoá chữ', () => {
  const search = vi.fn(async () => ({ options: [{ id: 'p1', label: 'Nước rửa bình sữa' }] }));
  const mount = (onChange = vi.fn()) => {
    mounted = render(<SearchPicker value={null} onChange={onChange} label="Thêm sản phẩm" placeholder="Gõ…" queryKey="w13-picker" search={search} debounceMs={60} />);
    return mounted.container;
  };

  it('xoá hết chữ thì danh sách biến mất ngay, không chờ hết khoảng debounce', async () => {
    const c = mount();
    typeInto(c.querySelector('input[type="search"]'), 'nuoc');
    await wait(120);
    await flush();
    expect(c.querySelectorAll('[role="option"]')).toHaveLength(1);
    typeInto(c.querySelector('input[type="search"]'), '');
    await flush();
    expect(c.querySelector('[role="listbox"]')).toBeNull();
  });

  it('chọn một dòng thì ô gõ rỗng và danh sách biến mất ngay', async () => {
    const onChange = vi.fn();
    const c = mount(onChange);
    typeInto(c.querySelector('input[type="search"]'), 'nuoc');
    await wait(120);
    await flush();
    click(c.querySelector('[role="option"]'));
    await flush();
    expect(onChange).toHaveBeenCalledWith({ id: 'p1', label: 'Nước rửa bình sữa' });
    expect(c.querySelector('[role="listbox"]')).toBeNull();
  });
});
