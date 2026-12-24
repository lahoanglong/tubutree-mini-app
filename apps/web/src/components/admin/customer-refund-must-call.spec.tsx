// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import type { AdminCustomerRefund } from '@/lib/admin-client';
import { CustomerRefundsTab } from './customer-refunds-tab';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const refund = (over: Partial<AdminCustomerRefund> = {}) =>
  ({
    id: 'r1', orderId: 'o1', orderCode: 'TB100', amount: 680_000, phone: '0987654321', recipientName: 'Lê C', customerUserId: null,
    method: 'MANUAL_TRANSFER', status: 'PENDING', reason: 'CANCELLED', completedAt: null, completedBy: null, bankRef: null, adminNote: null,
    createdAt: '2026-12-24T03:00:00.000Z', kind: 'CANCEL', userId: 'g1', bankName: null, bankAccountNo: null, bankAccountName: null, mustCall: true, ...over,
  }) as AdminCustomerRefund;

async function rowText(r: AdminCustomerRefund, extra: { callContacts?: string[] } = {}) {
  vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/customer-refunds': { body: { data: [r], meta: { page: 1, limit: 20, total: 1 }, ...extra } } }).fn));
  const view = render(<CustomerRefundsTab />);
  mounted.push(view);
  await flush();
  return view.container.querySelector('[data-refund-id="r1"]')!.textContent ?? '';
}

describe('khoản hoàn phải gọi khách', () => {
  it('người thấy SĐT: có số để gọi, không nói khách tự chọn', async () => {
    const text = await rowText(refund());
    expect(text).toContain('Gọi 0987654321');
    expect(text).not.toContain('Khách tự chọn ở chi tiết đơn');
  });

  it('người bị che SĐT: biết nhờ ai gọi, theo mã đơn, và ai nhập tài khoản; không mời gọi số đã che', async () => {
    const text = await rowText(refund({ phone: '*******321' }), { callContacts: ['Lan', 'Mai'] });
    expect(text).toContain('Nhờ Lan, Mai (CSKH) gọi khách theo mã đơn TB100');
    expect(text).toContain('quản trị viên nhập');
    expect(text).not.toContain('Gọi *');
  });

  it('không có nhân viên CSKH nào: nhờ quản trị viên', async () => {
    expect(await rowText(refund({ phone: '*******321' }), { callContacts: [] })).toContain('Nhờ quản trị viên gọi khách theo mã đơn TB100');
  });

  it('khách cuối của đơn CTV lên hộ: người bị che SĐT cũng biết nhờ ai', async () => {
    const text = await rowText(refund({ kind: 'END_CUSTOMER', userId: null, phone: '*******333' }), { callContacts: ['Lan'] });
    expect(text).toContain('Nhờ Lan (CSKH) gọi khách theo mã đơn TB100');
  });

  it('khách tự chọn được (đơn đã về tài khoản Zalo): không bảo gọi', async () => {
    const text = await rowText(refund({ mustCall: false }));
    expect(text).toContain('Khách tự chọn ở chi tiết đơn');
    expect(text).not.toMatch(/gọi/i);
  });
});
