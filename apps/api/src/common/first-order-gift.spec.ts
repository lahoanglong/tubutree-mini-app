import { COUNTED_ORDER_WHERE, priorOrderWhere } from './first-order';

describe('đơn đầu: đơn chỉ có quà 0đ không tính là đã mua', () => {
  it('bỏ đơn tiền hàng 0đ có dòng quà, vẫn bỏ đơn huỷ', () => {
    expect(COUNTED_ORDER_WHERE).toEqual({
      status: { not: 'CANCELLED' },
      NOT: { subtotal: 0, items: { some: { isGift: true } } },
    });
  });

  it('đơn đang đặt vẫn loại đúng các đơn của chính lần đặt, điều kiện quà không bị đè', () => {
    const w = priorOrderWhere('u1', { orderIds: ['o1'], checkoutGroup: 'g1' });
    expect(w).toMatchObject({
      userId: 'u1',
      status: { not: 'CANCELLED' },
      NOT: { subtotal: 0, items: { some: { isGift: true } } },
      id: { notIn: ['o1'] },
      OR: [{ checkoutGroup: null }, { checkoutGroup: { not: 'g1' } }],
    });
  });
});
