// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import type { AdminOrder, AdminOrderCancellation, OrderOpsCounts } from '@/lib/admin-client';
import { OrderCancellationLine, OrderStatusSelect, OrderStuckLine } from './order-ops';

const COUNTS: OrderOpsCounts = { guestWeb: 5, guestWebUnmerged: 2, bankTransferPending: 3, bankTransferOverdue: 0, overdueCancelled: 20_000, ttlHours: 24 };

let view: Rendered | null = null;
afterEach(() => {
  view?.unmount();
  view = null;
});

const optionOf = (queue: string, counts?: OrderOpsCounts, active: '' | 'stuck' = '') => {
  view?.unmount();
  view = render(<OrderStatusSelect status="" queue={active} counts={counts} statusCount={() => undefined} inboxCount={() => undefined} onChange={() => undefined} />);
  return [...view.container.querySelectorAll('option')].find((o) => o.value === `queue:${queue}`)?.textContent;
};

describe('OrderStatusSelect: hàng đợi trong ô trạng thái', () => {
  it('tập đơn tự huỷ bị cắt ở trần: số kèm dấu "+" để không đọc 20.000 là số thật; không bị cắt hoặc API cũ thì số trần', () => {
    const text = (counts: OrderOpsCounts) => optionOf('bank_transfer_overdue_cancelled', counts);
    expect(text({ ...COUNTS, overdueCancelledCapped: true })).toBe('Tự huỷ quá hạn chuyển khoản 24h (20.000+)');
    expect(text({ ...COUNTS, overdueCancelledCapped: false })).toBe('Tự huỷ quá hạn chuyển khoản 24h (20.000)');
    expect(text(COUNTS)).toBe('Tự huỷ quá hạn chuyển khoản 24h (20.000)');
  });

  it('số quá hạn chỉ ghi khi có; bằng 0 thì chỉ còn nhãn', () => {
    expect(optionOf('bank_transfer_to_confirm', { ...COUNTS, bankTransferOverdue: 2 })).toBe('Chờ chuyển khoản (3, 2 quá hạn)');
    expect(optionOf('bank_transfer_to_confirm', COUNTS)).toBe('Chờ chuyển khoản (3)');
    expect(optionOf('bank_transfer_to_confirm', { ...COUNTS, bankTransferPending: 0 })).toBe('Chờ chuyển khoản');
  });
});

describe('OrderCancellationLine: lý do huỷ', () => {
  const line = (c: Partial<AdminOrderCancellation>) => {
    const cancellation = { at: '2026-12-25T03:00:00.000Z', note: null, actorType: 'ADMIN', overdue: false, reasonCode: null, ...c };
    view?.unmount();
    view = render(<OrderCancellationLine order={{ status: 'CANCELLED', cancellation } as AdminOrder} />);
    return view.container.textContent ?? '';
  };

  it('đơn có mã: hiện nhãn, kèm lời nhắn khách', () => {
    const text = line({ reasonCode: 'OUT_OF_STOCK', note: 'Admin: Tubu gọi lại sau Tết' });
    expect(text).toContain('Hết hàng');
    expect(text).toContain('Tubu gọi lại sau Tết');
  });

  it('đơn cũ không mã, không ghi chú: "Không rõ lý do"', () => {
    expect(line({})).toContain('Không rõ lý do');
    expect(line({ reasonCode: undefined })).toContain('Không rõ lý do');
  });

  it('đã biết lý do ở chỗ khác thì không lặp: đơn cũ có ghi chú, đơn quá hạn, khách tự huỷ', () => {
    expect(line({ note: 'Admin: hết hàng' })).not.toContain('Không rõ');
    expect(line({ actorType: 'SYSTEM', overdue: true, reasonCode: 'PAYMENT_TIMEOUT' })).not.toContain('Quá hạn thanh toán');
    expect(line({ actorType: 'CUSTOMER', reasonCode: 'WRONG_ORDER', note: 'Khách huỷ: Đặt nhầm' }).match(/Đặt nhầm/g)).toHaveLength(1);
  });
});

describe('Đơn treo (Y75)', () => {
  it('lựa chọn ghi đúng số ngày đang cấu hình; bằng 0 hoặc chưa tải xong thì không in số', () => {
    expect(optionOf('stuck', { ...COUNTS, stuckOrders: 6, stuckDays: 5 })).toBe('Quá 5 ngày chưa xử lý (6)');
    expect(optionOf('stuck', { ...COUNTS, stuckOrders: 0, stuckDays: 3 })).toBe('Quá 3 ngày chưa xử lý');
    expect(optionOf('stuck')).toBe('Quá 3 ngày chưa xử lý');
  });

  it('API cũ không trả số thì ẩn lựa chọn, vì API đó từ chối bộ lọc này; đang lọc bằng link thì vẫn hiện để ô không chọn sai', () => {
    expect(optionOf('stuck', COUNTS)).toBeUndefined();
    expect(optionOf('stuck', COUNTS, 'stuck')).toBe('Quá 3 ngày chưa xử lý');
  });

  it('dòng đơn: có số ngày thì ghi, null hoặc vắng thì không hiện gì', () => {
    view = render(<OrderStuckLine order={{ stuckDays: 39 } as AdminOrder} />);
    expect(view.container.textContent).toBe('Treo 39 ngày');
    view.unmount();
    view = render(<OrderStuckLine order={{ stuckDays: null } as AdminOrder} />);
    expect(view.container.textContent).toBe('');
  });
});
