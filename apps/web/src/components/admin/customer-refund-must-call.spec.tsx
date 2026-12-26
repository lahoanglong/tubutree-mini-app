// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, confirmDialog, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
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

async function rowText(r: AdminCustomerRefund, { isAdmin = true, ...extra }: { callContacts?: string[]; isAdmin?: boolean } = {}) {
  vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/customer-refunds': { body: { data: [r], meta: { page: 1, limit: 20, total: 1 }, ...extra } } }).fn));
  const view = render(<CustomerRefundsTab isAdmin={isAdmin} />);
  mounted.push(view);
  await flush();
  return view.container.querySelector('[data-refund-id="r1"]')!.textContent ?? '';
}

describe('khoản hoàn phải gọi khách', () => {
  it('người thấy SĐT: có số để gọi, không nói khách tự chọn', async () => {
    const text = await rowText(refund());
    expect(text).toContain('Gọi 0987654321');
    expect(text).not.toContain('Khách chưa chọn nơi nhận');
  });

  it('người bị che SĐT: biết nhờ ai gọi, mã đơn nằm trên dòng, hộp chuyển khoản nói ai nhập tài khoản; không mời gọi số đã che', async () => {
    const text = await rowText(refund({ phone: '*******321' }), { callContacts: ['Lan', 'Mai'], isAdmin: false });
    expect(text).toContain('Nhờ Lan, Mai (CSKH) gọi khách hỏi tài khoản nhận.');
    expect(text).toContain('TB100');
    expect(text).not.toContain('Gọi *');
    click(byText(mounted[0]!.container, 'button', 'Bắt đầu chuyển khoản'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('nhờ quản trị viên nhập');
  });

  it('không có nhân viên CSKH nào: nhờ quản trị viên', async () => {
    const text = await rowText(refund({ phone: '*******321' }), { callContacts: [] });
    expect(text).toContain('Nhờ quản trị viên gọi khách hỏi tài khoản nhận.');
    expect(text).toContain('TB100');
  });

  it('khách cuối của đơn CTV lên hộ: người bị che SĐT cũng biết nhờ ai', async () => {
    const text = await rowText(refund({ kind: 'END_CUSTOMER', userId: null, phone: '*******333' }), { callContacts: ['Lan'] });
    expect(text).toContain('Nhờ Lan (CSKH) gọi khách hỏi tài khoản nhận.');
    expect(text).toContain('TB100');
  });

  it('khách tự chọn được (đơn đã về tài khoản Zalo): không bảo gọi', async () => {
    const text = await rowText(refund({ mustCall: false }));
    expect(text).toContain('Khách chưa chọn nơi nhận.');
    expect(text).not.toMatch(/gọi/i);
  });
});
