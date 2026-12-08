// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { CatalogPriceSheet } from './catalog-price-sheet';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});
const mount = () => {
  const r = render(<CatalogPriceSheet />);
  mounted.push(r);
  return r;
};
const type = (el: Element, v: string) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};

const URL_PART = '/admin/catalog-quality/price-sheet-preview';
const PREVIEW = {
  compared: 4,
  matched: 1,
  mismatched: [
    { id: 'var_00002', sku: 'RC100', sheetPrice: 18000, dbPrice: 17000, dbSalePrice: null, kind: 'pancake' },
    { id: 'var_00003', sku: 'GEL500', sheetPrice: 135000, dbPrice: 130000, dbSalePrice: null, kind: 'sql' },
    { id: 'var_00004', sku: 'X9', sheetPrice: 500, dbPrice: 90000, dbSalePrice: null, kind: 'bad_price' },
  ],
  mismatchedTotal: 3,
  truncated: false,
  missingInDb: ['LAL1'],
  notInSheet: 7,
  conflictingSkus: ['RC500'],
  rejectedLines: [5],
};
const stub = (res: { status?: number; body: unknown }) => {
  const m = mockFetch({ [URL_PART]: res });
  vi.stubGlobal('fetch', m.fn);
  return m;
};

describe('CatalogPriceSheet (xem trước bảng giá, chỉ đọc)', () => {
  it('nói rõ chỉ xem; nút Xem trước tắt khi ô trống, không gọi mạng', async () => {
    const m = stub({ body: PREVIEW });
    const r = mount();
    await flush(5);
    expect(r.container.textContent).toContain('Chỉ xem');
    const btn = byText(r.container, 'button', 'Xem trước') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(m.calls).toHaveLength(0);
  });

  it('dán CSV, bấm Xem trước: gửi đúng chuỗi, hiện số khớp/lệch/thiếu và từng dòng lệch kèm cách xử lý', async () => {
    const m = stub({ body: PREVIEW });
    const r = mount();
    await act(async () => {
      type(r.container.querySelector('textarea')!, 'SKU,Giá bán lẻ\nRC100,18000');
    });
    await act(async () => {
      click(byText(r.container, 'button', 'Xem trước')!);
    });
    await flush(10);
    const call = m.calls.find((c) => c.url.includes(URL_PART))!;
    expect(call.init?.method).toBe('POST');
    expect(JSON.parse(String(call.init?.body))).toEqual({ csv: 'SKU,Giá bán lẻ\nRC100,18000' });
    const text = r.container.textContent!;
    expect(text).toContain('Khớp 1');
    expect(text).toContain('Lệch 3');
    expect(text).toContain('Thiếu trên hệ thống 1');
    expect(text).toContain('Không có trong bảng 7');
    const rows = Array.from(r.container.querySelectorAll('tbody tr')).map((tr) => tr.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('RC100');
    expect(rows[0]).toContain('18.000');
    expect(rows[0]).toContain('17.000');
    expect(rows[0]).toContain('Sửa trong Pancake');
    expect(rows[1]).toContain('Đủ điều kiện sửa');
    expect(rows[2]).toContain('Giá bất thường');
    expect(text).toContain('LAL1');
    expect(text).toContain('RC500');
  });

  it('danh sách bị cắt: báo còn bao nhiêu dòng; lỗi 400 của máy chủ hiện nguyên câu tiếng Việt', async () => {
    stub({ body: { ...PREVIEW, mismatchedTotal: 700, truncated: true } });
    const r = mount();
    await act(async () => {
      type(r.container.querySelector('textarea')!, 'x');
    });
    await act(async () => {
      click(byText(r.container, 'button', 'Xem trước')!);
    });
    await flush(10);
    expect(r.container.textContent).toContain('700');
    expect(r.container.textContent).toContain('chỉ hiện');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    stub({ status: 400, body: { message: 'Bảng giá không có dòng nào đọc được.' } });
    const r2 = mount();
    await act(async () => {
      type(r2.container.querySelector('textarea')!, 'x');
    });
    await act(async () => {
      click(byText(r2.container, 'button', 'Xem trước')!);
    });
    await flush(10);
    expect(r2.container.querySelector('[role="alert"]')?.textContent).toContain('Bảng giá không có dòng nào đọc được.');
    expect(r2.container.querySelector('tbody')).toBeNull();
  });
});
