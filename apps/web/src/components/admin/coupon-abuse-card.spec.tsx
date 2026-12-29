// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CouponAbuseCard } from './coupon-abuse-card';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import type { CouponAbuseReportDTO } from '@/lib/admin-client';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const report = (over: Partial<CouponAbuseReportDTO> = {}): CouponAbuseReportDTO => ({
  days: 14,
  total: 3,
  truncated: false,
  blocked: 1,
  accounts: 2,
  byCoupon: [{ couponCode: 'TUBU1212', flags: 3, blocked: 1 }],
  byMatch: { phone: 1, address: 1, both: 1 },
  recent: [{ at: '2026-12-03T05:00:00.000Z', couponCode: 'TUBU1212', matchedOn: 'both', otherAccounts: 1, blocked: true, userId: 'u1', priorUserIds: ['u2'] }],
  ...over,
});

async function mount(res: { status?: number; body: unknown }) {
  const api = mockFetch({ '/admin/analytics/coupon-abuse': res });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<CouponAbuseCard />);
  mounted.push(r);
  await flush();
  return r;
}

describe('CouponAbuseCard (tubu-w125)', () => {
  it('có ca nghi ngờ: hiện tóm tắt, mã, kiểu trùng, đã chặn', async () => {
    const r = await mount({ body: report() });
    const text = r.container.textContent ?? '';
    expect(text).toContain('3 lượt nghi dùng mã bằng nhiều tài khoản trong 14 ngày, đã chặn 1');
    expect(text).toContain('TUBU1212');
    expect(text).toContain('cùng SĐT và địa chỉ với 1 tài khoản khác');
  });
  it('không có ca: không vẽ gì', async () => {
    const r = await mount({ body: report({ total: 0, blocked: 0, byCoupon: [], recent: [] }) });
    expect(r.container.querySelector('[data-testid="coupon-abuse-card"]')).toBeNull();
  });
  it('lỗi tải: nói chưa tải được và cho thử lại, không trông như không có ca nghi', async () => {
    const r = await mount({ status: 500, body: { message: 'x' } });
    expect(r.container.querySelector('[role="alert"]')?.textContent).toContain('Không tải được cảnh báo dùng mã bằng nhiều tài khoản');
    expect(r.container.querySelector('button')?.textContent).toContain('Thử lại');
  });
  it('chạm trần đọc: nói số liệu thấp hơn thực tế', async () => {
    const r = await mount({ body: report({ truncated: true, total: 1000 }) });
    expect(r.container.textContent).toContain('Hơn 1000 lượt');
    expect(r.container.textContent).toContain('thấp hơn thực tế');
  });
});
