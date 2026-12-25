// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import type { AdminOrder, AdminOrderCancellation, OrderOpsCounts } from '@/lib/admin-client';
import { OrderCancellationLine, OrderOpsStrip, OrderStuckLine } from './order-ops';

const OFF = { stuck: false, guest: false, bankPending: false, overdueCancelled: false };
const COUNTS: OrderOpsCounts = { guestWeb: 5, guestWebUnmerged: 2, bankTransferPending: 3, bankTransferOverdue: 0, overdueCancelled: 20_000, ttlHours: 24 };

let view: Rendered | null = null;
afterEach(() => {
  view?.unmount();
  view = null;
});

const tile = (k: string, counts?: OrderOpsCounts) => {
  view = render(<OrderOpsStrip counts={counts} active={OFF} onToggle={() => undefined} />);
  return view.container.querySelector(`[data-ops-tile="${k}"]`);
};
const tileValue = (counts: OrderOpsCounts) => tile('overdueCancelled', counts)?.querySelector('.font-display')?.textContent;

describe('OrderOpsStrip — ô "Tự huỷ quá hạn CK" (w7-04 M5)', () => {
  it('tập id bị cắt ở trần: số kèm dấu "+" để không đọc 20.000 là số thật', () => {
    expect(tileValue({ ...COUNTS, overdueCancelledCapped: true })).toBe('20.000+');
  });

  it('không bị cắt, hoặc API cũ chưa trả cờ: số trần như cũ', () => {
    expect(tileValue({ ...COUNTS, overdueCancelledCapped: false })).toBe('20.000');
    view?.unmount();
    expect(tileValue(COUNTS)).toBe('20.000');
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
  it('ô đếm ghi đúng số ngày đang cấu hình; có đơn thì số màu đỏ, bằng 0 thì không', () => {
    const el = tile('stuck', { ...COUNTS, stuckOrders: 6, stuckDays: 5 })!;
    expect(el.textContent).toBe('Quá 5 ngày chưa xử lý6');
    expect(el.querySelector('.font-display')!.className).toContain('text-danger-fg');
    view?.unmount();
    expect(tile('stuck', { ...COUNTS, stuckOrders: 0, stuckDays: 3 })!.querySelector('.font-display')!.className).not.toContain('text-danger-fg');
  });

  it('chưa tải xong thì hiện "—"; API cũ không trả số thì ẩn ô, vì API đó từ chối bộ lọc này', () => {
    expect(tile('stuck')!.textContent).toBe('Quá 3 ngày chưa xử lý—');
    view?.unmount();
    expect(tile('stuck', COUNTS)).toBeNull();
  });

  it('dòng đơn: có số ngày thì ghi, null hoặc vắng thì không hiện gì', () => {
    view = render(<OrderStuckLine order={{ stuckDays: 39 } as AdminOrder} />);
    expect(view.container.textContent).toBe('Treo 39 ngày');
    view.unmount();
    view = render(<OrderStuckLine order={{ stuckDays: null } as AdminOrder} />);
    expect(view.container.textContent).toBe('');
  });
});
