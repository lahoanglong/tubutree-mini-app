// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { CustomerRetentionDto } from '@tubutree/shared-types';
import { CustomerRetentionCard, pct } from './customer-retention-card';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});
const onOpen = vi.fn();
const mount = (withOpen = true) => {
  const r = render(<CustomerRetentionCard onOpen={withOpen ? onOpen : undefined} />);
  mounted.push(r);
  return r;
};

const DATA: CustomerRetentionDto = {
  generatedAt: '2026-12-08T03:00:00.000Z',
  days: 30,
  orders: { orders: 40, customers: 30, returningCustomers: 12, returningOrders: 20, returningOrdersWithVoucher: 5, newOrders: 20, newOrdersWithVoucher: 10, couponDiscountTotal: 350000, truncated: false },
  memberPricing: { enabled: true, cartsWithAutoCoupon: 4 },
  refill: { remindersSent: 8, remindersReordered: 2, wasteCompleted: 6, wasteCompletedCustomers: 4, pointsAwarded: 900 },
  topVouchers: [{ code: 'TUBU1212', title: 'Mừng 12.12', uses: 9 }, { code: 'XANH1212', title: null, uses: 3 }],
};
const stub = (over: Partial<CustomerRetentionDto> = {}) => {
  const m = mockFetch({ '/admin/customer-retention': { body: { ...DATA, ...over } } });
  vi.stubGlobal('fetch', m.fn);
  return m;
};

describe('pct', () => {
  it('làm tròn; mẫu số 0 hoặc số hỏng thì "—"', () => {
    expect(pct(5, 20)).toBe('25%');
    expect(pct(1, 3)).toBe('33%');
    expect(pct(0, 10)).toBe('0%');
    expect(pct(0, 0)).toBe('—');
    expect(pct(3, 0)).toBe('—');
    expect(pct(Number.NaN, 5)).toBe('—');
  });
});

describe('CustomerRetentionCard', () => {
  it('gọi GET với days=30 mặc định, chỉ đọc, hiện tỷ lệ khách cũ và voucher', async () => {
    const m = stub();
    const r = mount();
    await flush(10);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]!.url).toContain('/admin/customer-retention?days=30');
    expect(m.calls.every((c) => (c.init?.method ?? 'GET') === 'GET')).toBe(true);
    const text = r.container.textContent ?? '';
    expect(text).toContain('Giữ chân khách');
    expect(text).toContain('40');
    expect(text).toContain('40%'); // 12/30 khách cũ
    expect(text).toContain('25%'); // 5/20 đơn khách cũ có voucher
    expect(text).toContain('50%'); // 10/20 đơn khách mới
    expect(text).toContain('350.000');
    expect(text).toContain('4 giỏ đang giữ mã tự áp');
    expect(text).toContain('25% đã đặt lại (2)');
    expect(text).toContain('4 khách · 900 Điểm Xanh');
  });

  it('đổi kỳ sang 7 và 90 ngày gọi lại đúng tham số; nút kỳ đang chọn có aria-pressed', async () => {
    const m = stub();
    const r = mount();
    await flush(10);
    expect(r.container.querySelector('button[aria-pressed="true"]')!.textContent).toBe('30 ngày');
    click(byText(r.container, 'button', '7 ngày')!);
    await flush(10);
    click(byText(r.container, 'button', '90 ngày')!);
    await flush(10);
    expect(m.calls.map((c) => c.url.split('?')[1])).toEqual(['days=30', 'days=7', 'days=90']);
    expect(r.container.querySelector('button[aria-pressed="true"]')!.textContent).toBe('90 ngày');
  });

  it('chưa có đơn: tỷ lệ là "—", không phải 0% hay NaN; không có voucher thì báo trống', async () => {
    stub({
      orders: { orders: 0, customers: 0, returningCustomers: 0, returningOrders: 0, returningOrdersWithVoucher: 0, newOrders: 0, newOrdersWithVoucher: 0, couponDiscountTotal: 0, truncated: false },
      memberPricing: { enabled: false, cartsWithAutoCoupon: 0 },
      refill: { remindersSent: 0, remindersReordered: 0, wasteCompleted: 0, wasteCompletedCustomers: 0, pointsAwarded: 0 },
      topVouchers: [],
    });
    const r = mount();
    await flush(10);
    const text = r.container.textContent ?? '';
    expect(text).not.toContain('NaN');
    expect(text).toContain('—');
    expect(text).toContain('Chưa có lượt dùng voucher nào trong kỳ.');
    expect(text).toContain('Đang tắt');
    expect(text).not.toContain('đã đặt lại');
  });

  it('quá mức đọc: hiện ghi chú số liệu chỉ là phần đã đọc', async () => {
    stub({ orders: { ...DATA.orders, truncated: true } });
    const r = mount();
    await flush(10);
    expect(r.container.querySelector('[role="note"]')!.textContent).toContain('chỉ tính trên phần đã đọc');
  });

  it('danh sách voucher: có mã, tên nếu có, số lượt; nút mở tab Mã giảm giá gọi onOpen("coupons")', async () => {
    stub();
    const r = mount();
    await flush(10);
    const rows = Array.from(r.container.querySelectorAll('ol[aria-label="Voucher dùng nhiều nhất"] > li')).map((li) => li.textContent);
    expect(rows).toEqual(['TUBU1212Mừng 12.129 lượt', 'XANH12123 lượt']);
    click(byText(r.container, 'button', 'Mở Mã giảm giá')!);
    expect(onOpen).toHaveBeenCalledWith('coupons');
  });

  it('không truyền onOpen thì không vẽ nút mở tab', async () => {
    stub();
    const r = mount(false);
    await flush(10);
    expect(byText(r.container, 'button', 'Mở Mã giảm giá')).toBeFalsy();
  });

  it('lỗi tải: báo lỗi và nút thử lại gọi lại', async () => {
    const m = mockFetch({ '/admin/customer-retention': { status: 500, body: { message: 'hỏng' } } });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(20);
    expect(r.container.textContent).toContain('Không tải được số liệu giữ chân khách');
    const before = m.calls.length;
    click(byText(r.container, 'button', 'Thử lại')!);
    await flush(20);
    expect(m.calls.length).toBeGreaterThan(before);
  });
});
