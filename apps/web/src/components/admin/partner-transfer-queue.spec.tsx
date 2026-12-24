// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import type { AdminOrder } from '@/lib/admin-client';
import { OrderPaymentDeadline } from './order-ops';
import { InboxBadge, OpsInboxTab } from './ops-inbox-tab';

const NOW = Date.parse('2026-12-24T03:00:00.000Z');
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r.container;
};
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('hạn chuyển khoản của đơn hoa trong danh sách đơn', () => {
  const flower = (over: Partial<AdminOrder> = {}) =>
    ({ code: 'TB1', status: 'PENDING_PAYMENT', paymentDeadline: at(40), paymentHoldUntil: at(40), autoCancelAt: at(70), ...over }) as AdminOrder;
  const line = (c: Element) => c.querySelector('[data-payment-deadline]')?.textContent ?? '';

  it('còn hạn: ghi giờ và đếm ngược; số phút tự giảm khi để yên màn', () => {
    const c = mount(<OrderPaymentDeadline order={flower()} />);
    expect(line(c)).toBe('Hạn CK 10:40 24/12/2026 · Còn 40 phút');
    act(() => void vi.advanceTimersByTime(5 * 60_000));
    expect(line(c)).toContain('Còn 35 phút');
  });

  it('khách đã quá hạn nhưng hệ thống chưa huỷ: đếm tới lúc tự huỷ', () => {
    expect(line(mount(<OrderPaymentDeadline order={flower({ paymentDeadline: at(-10), paymentHoldUntil: at(-10), autoCancelAt: at(20) })} />))).toBe(
      'Quá hạn CK từ 09:50 24/12/2026 · Tự huỷ sau 20 phút',
    );
  });

  it('đơn hệ thống không tự huỷ (cần người xem): vẫn thấy hạn và nói rõ phải xem đơn', () => {
    expect(line(mount(<OrderPaymentDeadline order={flower({ paymentDeadline: null, paymentHoldUntil: at(-10), autoCancelAt: null })} />))).toBe(
      'Quá hạn CK từ 09:50 24/12/2026 · Hệ thống không tự huỷ, cần xem đơn',
    );
  });

  it('đơn thường (API không trả autoCancelAt) giữ nguyên dòng cũ', () => {
    expect(line(mount(<OrderPaymentDeadline order={{ code: 'TB2', status: 'PENDING_PAYMENT', paymentDeadline: at(40) } as AdminOrder} />))).toBe('Hạn CK 10:40 24/12/2026');
  });
});

describe('thẻ "Đơn hoa chờ xác nhận tiền" ở trang Hôm nay', () => {
  const stub = (items: object[]) =>
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/ops/inbox': { body: { generatedAt: at(0), items } } }).fn));

  it('đếm ngược tới lúc đơn gấp nhất bị huỷ, đứng trước thẻ còn nhiều giờ, bấm mở đúng khoá', async () => {
    stub([
      { key: 'bankTransferToConfirm', count: 1, hoursLeft: 6 },
      { key: 'partnerTransferToConfirm', count: 2, hoursLeft: 1, dueAt: at(35) },
    ]);
    const onOpen = vi.fn();
    const c = mount(<OpsInboxTab onOpen={onOpen} />);
    await flush();
    const cards = [...c.querySelectorAll<HTMLButtonElement>('[data-inbox]')];
    expect(cards.map((x) => x.dataset.inbox)).toEqual(['partnerTransferToConfirm', 'bankTransferToConfirm']);
    expect(cards[0]!.textContent).toContain('Đơn hoa chờ xác nhận tiền');
    expect(cards[0]!.textContent).toContain('Đơn gấp nhất tự huỷ sau 35 phút');
    click(cards[0]!);
    expect(onOpen).toHaveBeenCalledWith('partnerTransferToConfirm');
  });

  it('đã tới giờ tự huỷ: nói sắp tự huỷ; số cộng vào mục Đơn hàng', async () => {
    stub([{ key: 'partnerTransferToConfirm', count: 2, hoursLeft: 0, dueAt: at(-1) }]);
    const c = mount(
      <>
        <OpsInboxTab onOpen={vi.fn()} />
        <InboxBadge tab="orders" />
      </>,
    );
    await flush();
    expect(c.querySelector('[data-inbox="partnerTransferToConfirm"]')!.textContent).toContain('Đơn gấp nhất sắp tự huỷ');
    expect(c.querySelector('[data-inbox-badge]')!.textContent).toContain('2');
  });
});
