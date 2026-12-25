import { REORDER_CYCLE_DEFAULTS as CFG } from './reorder-cycle.rules';
import { boughtAgain, callRunsOutAt, callWindow, type CallCandidate, type CallOrderRef } from './repurchase-call.rules';

const DAY = 864e5;
const now = new Date('2026-12-25T03:00:00Z');
const ago = (d: number) => new Date(now.getTime() - d * DAY);
const dish = (d: number, quantity = 1) => ({ productName: 'Nước rửa chén quế', variationName: '500ml', storefrontId: null, quantity, deliveredAt: ago(d) });
const food = (d: number) => ({ productName: 'Rau muống', variationName: null, storefrontId: 'sf-food', quantity: 1, deliveredAt: ago(d) });

describe('callRunsOutAt', () => {
  it('nước rửa chén 30 ngày: chưa tới mốc 24 ngày thì chưa gọi, tới mốc thì trả ngày dự kiến hết', () => {
    expect(callRunsOutAt(dish(23.9), CFG, null, now)).toBeNull();
    expect(callRunsOutAt(dish(24), CFG, null, now)).toEqual(new Date(ago(24).getTime() + 30 * DAY));
  });

  it('ở lại danh sách 30 ngày sau khi hết rồi mới rời', () => {
    expect(callRunsOutAt(dish(60), CFG, null, now)).not.toBeNull();
    expect(callRunsOutAt(dish(60.1), CFG, null, now)).toBeNull();
  });

  it('mua nhiều thì dùng lâu hơn; thực phẩm theo chu kỳ 7 ngày', () => {
    expect(callRunsOutAt(dish(24, 3), CFG, null, now)).toBeNull();
    expect(callRunsOutAt(food(6), CFG, 'sf-food', now)).not.toBeNull();
    expect(callRunsOutAt(food(5), CFG, 'sf-food', now)).toBeNull();
  });

  it('cửa sổ truy vấn chứa mọi dòng có thể tới hạn', () => {
    const w = callWindow(now, CFG);
    expect(w.to >= ago(5.6)).toBe(true);
    expect(w.from <= ago(120)).toBe(true);
  });
});

describe('boughtAgain', () => {
  const c: CallCandidate = { orderId: 'a', checkoutGroup: 'A1', createdAt: ago(30), userId: 'u1', phone: '0901' };
  const o = (over: Partial<CallOrderRef>): CallOrderRef => ({ orderId: 'b', checkoutGroup: null, createdAt: ago(3), userId: 'u2', phones: [], ...over });

  it('đơn mới cùng tài khoản hoặc cùng SĐT là đã mua lại', () => {
    expect(boughtAgain(c, [o({ userId: 'u1' })])).toBe(true);
    expect(boughtAgain(c, [o({ phones: ['0901'] })])).toBe(true);
    expect(boughtAgain(c, [o({ userId: null, phones: ['0901'] })])).toBe(true);
  });

  it('đơn của người khác, đơn cũ hơn, chính nó, hay đơn tách cùng lần đặt thì không', () => {
    expect(boughtAgain(c, [o({ phones: ['0902'] })])).toBe(false);
    expect(boughtAgain(c, [o({ userId: 'u1', createdAt: ago(40) })])).toBe(false);
    expect(boughtAgain(c, [o({ orderId: 'a', userId: 'u1' })])).toBe(false);
    expect(boughtAgain(c, [o({ userId: 'u1', checkoutGroup: 'A1' })])).toBe(false);
  });
});
