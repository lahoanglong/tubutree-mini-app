// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { RepurchaseCallList as ListDto, RepurchaseCallRow } from '@tubutree/shared-types';
import { RepurchaseCallList } from './repurchase-call-list';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { unnamedControls } from '@/test-utils/a11y';

const BASE = '/admin/repurchase-calls';
let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const ROW: RepurchaseCallRow = {
  orderId: 'o1',
  orderCode: 'TB001',
  customerName: 'Chị Lan',
  phoneMasked: '*******678',
  guest: true,
  deliveredAt: '2026-11-20T03:00:00.000Z',
  runsOutAt: '2026-12-20T03:00:00.000Z',
  items: [{ name: 'Nước rửa chén quế', variationName: '500ml', quantity: 2 }],
  lastView: null,
};
const SEEN: RepurchaseCallRow = { ...ROW, orderId: 'o2', orderCode: 'TB002', customerName: 'Anh Minh', guest: false, lastView: { at: '2026-12-23T03:00:00.000Z', by: 'Hoa' } };

const mount = async (list: { status?: number; body: unknown }, phone: { status?: number; body: unknown } = { body: { phone: '0912345678' } }) => {
  const api = mockFetch({ [`${BASE}/o1/phone`]: phone, [BASE]: list });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<RepurchaseCallList />);
  mounted.push(r);
  await flush(12);
  return { container: r.container, calls: api.calls };
};
const list = (rows: RepurchaseCallRow[], total = rows.length): { body: ListDto } => ({ body: { rows, total } });
const posts = (calls: { init?: RequestInit }[]) => calls.filter((c) => c.init?.method === 'POST');

describe('RepurchaseCallList', () => {
  it('hiện khách, món, số che, khách không đăng nhập và lần xem số trước; chưa bấm thì không xin số', async () => {
    const { container, calls } = await mount(list([ROW, SEEN]));
    const text = container.textContent!;
    for (const s of ['2 khách', 'Chị Lan', '*******678', 'Khách không đăng nhập', 'Nước rửa chén quế', '500ml', 'TB001', 'Hoa xem số']) expect(text).toContain(s);
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
    expect(posts(calls)).toHaveLength(0);
    expect(unnamedControls(container)).toEqual([]);
  });

  it('bấm Xem số: gọi đúng một lệnh, hiện link gọi', async () => {
    const { container, calls } = await mount(list([ROW]));
    click(byText(container, 'button', 'Xem số'));
    await flush(12);
    expect(posts(calls)).toHaveLength(1);
    expect(container.querySelector('a[href="tel:0912345678"]')!.textContent).toContain('0912345678');
  });

  it('phân loại trùng tên món: ghi tên một lần', async () => {
    const { container } = await mount(list([{ ...ROW, items: [{ name: 'Nước rửa chén quế', variationName: 'nước rửa chén  quế', quantity: 2 }] }]));
    expect(container.querySelector('li ul li')!.textContent).toBe('2 × Nước rửa chén quế');
  });

  it('khách vừa mua lại (409): hiện lời báo của máy chủ, không có số', async () => {
    const { container } = await mount(list([ROW]), { status: 409, body: { message: 'Khách này không còn trong danh sách cần gọi. Tải lại danh sách nhé.' } });
    click(byText(container, 'button', 'Xem số'));
    await flush(12);
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('không còn trong danh sách');
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
  });

  it('bấm Tải lại thì xin lại danh sách, số đã mở vẫn còn', async () => {
    const { container, calls } = await mount(list([ROW]));
    click(byText(container, 'button', 'Xem số'));
    await flush(12);
    const before = calls.length;
    click(byText(container, 'button', 'Tải lại'));
    await flush(12);
    expect(calls).toHaveLength(before + 1);
    expect(posts(calls)).toHaveLength(1);
    expect(container.querySelector('a[href="tel:0912345678"]')).not.toBeNull();
  });

  it('trống, lỗi tải, và nhiều hơn phần đang hiện', async () => {
    expect((await mount(list([]))).container.textContent).toContain('Chưa có khách nào tới lúc mua lại');
    expect(byText((await mount({ status: 500, body: { message: 'x' } })).container, 'button', 'Thử lại')).not.toBeNull();
    expect((await mount(list([ROW], 250))).container.textContent).toContain('Đang hiện 1 trong 250 khách');
  });
});
