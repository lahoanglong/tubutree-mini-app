// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { InvoiceFilterSelect } from './invoice-filter-select';
import { flush, mockFetch, render, selectValue, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const mount = async (total: number, value: '' | 'all', onChange = vi.fn()) => {
  const api = mockFetch({ '/admin/orders': { body: { data: [], meta: { page: 1, limit: 1, total } } } });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<InvoiceFilterSelect value={value} onChange={onChange} />);
  mounted.push(r);
  await flush();
  return { api, onChange, select: r.container.querySelector('select')! };
};
const texts = (el: HTMLSelectElement) => Array.from(el.options).map((o) => o.textContent);

describe('InvoiceFilterSelect (C-094)', () => {
  it('hiện số đơn chờ xuất hoá đơn (đọc meta.total với invoice=pending&limit=1), chọn thì gọi onChange', async () => {
    const { api, onChange, select } = await mount(7, '');
    expect(api.calls[0]!.url).toContain('invoice=pending');
    expect(api.calls[0]!.url).toContain('limit=1');
    expect(texts(select)).toEqual(['Mọi đơn', 'Hoá đơn chờ xuất (7)', 'Hoá đơn đã xuất', 'Có yêu cầu hoá đơn']);
    expect(select.value).toBe('');

    selectValue(select, 'pending');
    expect(onChange).toHaveBeenLastCalledWith('pending');
    selectValue(select, 'issued');
    expect(onChange).toHaveBeenLastCalledWith('issued');
  });

  it('không có đơn chờ thì không in số 0; đang lọc thì chọn "Mọi đơn" bỏ lọc; vùng chạm ≥ 44px trên điện thoại', async () => {
    const { onChange, select } = await mount(0, 'all');
    expect(texts(select)[1]).toBe('Hoá đơn chờ xuất');
    expect(select.value).toBe('all');
    selectValue(select, '');
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(select.className).toContain('min-h-[44px]');
  });
});
