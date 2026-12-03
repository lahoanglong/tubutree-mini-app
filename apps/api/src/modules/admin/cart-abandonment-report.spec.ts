import { foldCartAbandonment } from './cart-abandonment-report';

const base = { funnel: [], addedNotOrderedActors: 0, abandonedSteps: [], reminded: 0, orderedAfterReminder: 0, openCartsInWindow: 0 };

describe('foldCartAbandonment (W109)', () => {
  it('chưa có sự kiện nào: mọi tỉ lệ null (không chia cho 0, không bịa số), phễu về 0', () => {
    const r = foldCartAbandonment(base);
    expect(r.cartAbandonRatePct).toBeNull();
    expect(r.checkoutAbandonRatePct).toBeNull();
    expect(r.reminders.conversionPct).toBeNull();
    expect(r.funnel).toEqual({ add_to_cart: { actors: 0, events: 0 }, checkout_started: { actors: 0, events: 0 }, order_placed: { actors: 0, events: 0 } });
  });

  it('tính tỉ lệ bỏ giỏ và bỏ thanh toán theo người, làm tròn 1 chữ số', () => {
    const r = foldCartAbandonment({
      ...base,
      funnel: [
        { eventName: 'add_to_cart', actors: 9, events: 14 },
        { eventName: 'checkout_started', actors: 8, events: 8 },
        { eventName: 'order_placed', actors: 6, events: 6 },
        { eventName: 'page_view', actors: 99, events: 99 },
      ],
      addedNotOrderedActors: 3,
    });
    expect(r.funnel.add_to_cart).toEqual({ actors: 9, events: 14 });
    expect(r.cartAbandonRatePct).toBe(33.3);
    expect(r.checkoutAbandonRatePct).toBe(25);
    expect(r.funnel).not.toHaveProperty('page_view');
  });

  it('số bỏ giỏ không vượt số người thêm giỏ (kẹp), số bỏ thanh toán không âm khi đơn nhiều hơn lượt vào thanh toán', () => {
    const r = foldCartAbandonment({
      ...base,
      funnel: [
        { eventName: 'add_to_cart', actors: 2, events: 2 },
        { eventName: 'checkout_started', actors: 1, events: 1 },
        { eventName: 'order_placed', actors: 5, events: 5 },
      ],
      addedNotOrderedActors: 7,
    });
    expect(r.addedNotOrderedActors).toBe(2);
    expect(r.cartAbandonRatePct).toBe(100);
    expect(r.checkoutAbandonRatePct).toBe(0);
  });

  it('bước bỏ thanh toán: gộp bước thiếu thành unknown, xếp nhiều nhất trước', () => {
    const r = foldCartAbandonment({ ...base, abandonedSteps: [{ step: 'payment', events: 1 }, { step: null, events: 2 }, { step: 'shipping', events: 5 }, { step: null, events: 1 }] });
    expect(r.checkoutAbandonedByStep).toEqual([{ step: 'shipping', events: 5 }, { step: 'unknown', events: 3 }, { step: 'payment', events: 1 }]);
  });

  it('hiệu quả lượt nhắc: đặt đơn sau nhắc không vượt số khách được nhắc', () => {
    expect(foldCartAbandonment({ ...base, reminded: 4, orderedAfterReminder: 1 }).reminders).toEqual({ reminded: 4, orderedAfterReminder: 1, conversionPct: 25 });
    expect(foldCartAbandonment({ ...base, reminded: 1, orderedAfterReminder: 3 }).reminders.conversionPct).toBe(100);
  });
});
