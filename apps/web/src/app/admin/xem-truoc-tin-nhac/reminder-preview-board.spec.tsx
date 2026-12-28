// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReminderPreviewCounts, ReminderPreviewItem } from '@tubutree/shared-types';
import { ReminderPreviewBoard } from './reminder-preview-board';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { unnamedControls } from '@/test-utils/a11y';

const BASE = '/admin/notifications/reminder-previews';
let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const ITEMS: ReminderPreviewItem[] = [
  { key: 'cart', name: 'Nhắc giỏ bỏ quên', flags: [{ key: 'remarketing.cart_recovery_safe_enabled', on: false }], on: false, channel: 'Trong app', conditions: ['Gửi từ 9h đến 20h'], sampleText: 'Bạn còn 1 món trong giỏ', sampleNote: 'Bản cũ đang gửi' },
  { key: 'refill_zalo', name: 'Nhắc Refill qua Zalo', flags: [{ key: 'mss.refill_zalo_enabled', on: true }], on: true, channel: 'Zalo (MSS)', conditions: [], sampleText: null, sampleNote: 'MSS soạn chữ' },
];
const CART: ReminderPreviewCounts = {
  key: 'cart',
  countedAt: '2026-12-23T03:05:00.000Z',
  today: { eligible: 1240, excluded: [{ reason: 'OPTED_OUT', count: 12 }, { reason: 'CAP', count: 3 }] },
  last7Days: { eligible: 2500, excluded: [] },
  zns: { eligible: 40, excluded: [{ reason: 'NO_PHONE', count: 7 }], delayed: true },
  truncated: false,
  last7Truncated: true,
  problem: null,
};
const ZALO: ReminderPreviewCounts = { ...CART, key: 'refill_zalo', today: { eligible: 5, excluded: [] }, zns: null, last7Truncated: false, problem: 'MSS chưa nối nên bật cờ cũng không gửi.' };

const mount = async (cart: { status?: number; body: unknown } = { body: CART }) => {
  const api = mockFetch({ [`${BASE}/cart/counts`]: cart, [`${BASE}/refill_zalo/counts`]: { body: ZALO }, [BASE]: { body: ITEMS } });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<ReminderPreviewBoard />);
  mounted.push(r);
  await flush(12);
  return { container: r.container, calls: api.calls };
};
const card = (c: HTMLElement, name: string) => c.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;

describe('ReminderPreviewBoard', () => {
  it('hiện cờ, chữ mẫu, số khách, lý do loại và phần ZNS; vượt trần đọc thì thêm dấu +', async () => {
    const { container } = await mount();
    const text = card(container, 'Nhắc giỏ bỏ quên').textContent!;
    for (const s of [
      'Đang tắt',
      'Bạn còn 1 món trong giỏ',
      'Bản cũ đang gửi',
      '1.240 khách',
      '2.500+',
      'Tắt nhận tin 12 · Đủ số tin 3',
      'Qua ZNS hôm nay: 40 khách, chờ hết giờ nghỉ',
      'Chưa có số điện thoại 7',
      'remarketing.cart_recovery_safe_enabled',
    ])
      expect(text).toContain(s);
    const zalo = card(container, 'Nhắc Refill qua Zalo').textContent!;
    for (const s of ['Đang bật', 'MSS soạn chữ', 'MSS chưa nối nên bật cờ cũng không gửi.']) expect(zalo).toContain(s);
    expect(zalo).not.toContain('Qua ZNS');
  });

  it('mục "Điều kiện và cờ": mũi tên là biểu tượng, không phải ký tự nhỏ như dấu chấm', async () => {
    const { container } = await mount();
    const summary = card(container, 'Nhắc giỏ bỏ quên').querySelector('summary')!;
    expect(summary.textContent).toBe('Điều kiện và cờ');
    expect(summary.querySelector('svg')).not.toBeNull();
  });

  it('chỉ đọc: chỉ gọi GET, đếm lần lượt theo thứ tự thẻ, không có nút hay ô nhập nào', async () => {
    const { container, calls } = await mount();
    expect(calls.every((c) => (c.init?.method ?? 'GET') === 'GET')).toBe(true);
    expect(calls.map((c) => c.url.slice(c.url.indexOf('/admin/')))).toEqual([BASE, `${BASE}/cart/counts`, `${BASE}/refill_zalo/counts`]);
    expect(container.querySelectorAll('button, input, select, textarea')).toHaveLength(0);
    expect(unnamedControls(container)).toEqual([]);
  });

  it('một loại đếm lỗi: thẻ đó có nút Thử lại, thẻ sau vẫn đếm', async () => {
    const { container } = await mount({ status: 500, body: { message: 'x' } });
    const broken = card(container, 'Nhắc giỏ bỏ quên');
    expect(broken.querySelector('[role="alert"]')!.textContent).toContain('Chưa đếm được khách.');
    expect(broken.querySelector('button')!.textContent).toBe('Thử lại');
    expect(card(container, 'Nhắc Refill qua Zalo').textContent).toContain('5 khách');
  });
});
