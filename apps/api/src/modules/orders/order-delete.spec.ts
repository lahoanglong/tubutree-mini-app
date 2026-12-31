import { orderDeleteBlock, type OrderDeleteCheck } from './order-delete';

const base: OrderDeleteCheck = {
  id: 'o1',
  code: 'TBTEST1',
  status: 'CANCELLED',
  paymentStatus: 'UNPAID',
  paymentTxnId: null,
  pancakePaidReported: null,
  paymentUnlinkedAt: null,
  shippedAt: null,
  deliveredAt: null,
  shippingCode: null,
  gomdonOrderId: null,
  gomdonPartnerCode: null,
  gomdonCancelStatus: null,
  gomdonStatus: null,
  pancakeOrderId: '1',
  pancakePushClaimedAt: null,
  pancakeCancelStatus: 'CANCELLED',
  pancakeAttentionAt: null,
  reversalEffectsAt: new Date(),
  fulfiller: 'TUBU',
  deletedAt: null,
  wasteRequest: null,
  _count: { customerRefunds: 0, merchantPayoutLines: 0, commissions: 0, attachedGiftRedemptions: 0, paymentAttempts: 0 },
};
const count = (k: keyof OrderDeleteCheck['_count']) => ({ _count: { ...base._count, [k]: 1 } });

describe('orderDeleteBlock', () => {
  it('đơn đã huỷ, chưa thu tiền, chưa giao thì xoá được', () => {
    expect(orderDeleteBlock(base, 0)).toBeNull();
    expect(orderDeleteBlock({ ...base, gomdonPartnerCode: 'G1', gomdonCancelStatus: 'CANCELLED' }, 0)).toBeNull();
    expect(orderDeleteBlock({ ...base, pancakeCancelStatus: 'FAILED' }, 0)).toBeNull();
  });

  it.each<[string, Partial<OrderDeleteCheck>]>([
    ['Chỉ xoá đơn đã huỷ', { status: 'CONFIRMED' }],
    ['Đơn đã có tiền', { paymentStatus: 'PAID' }],
    ['Đơn đã có tiền', { paymentStatus: 'REFUNDED' }],
    ['Đơn đã có tiền', { pancakePaidReported: 1000 }],
    ['Đơn đã có tiền', { paymentUnlinkedAt: new Date() }],
    ['Đơn đã có tiền', count('paymentAttempts')],
    ['Đơn có hoàn tiền', count('customerRefunds')],
    ['Đã bàn giao vận chuyển', { shippedAt: new Date() }],
    ['Đã bàn giao vận chuyển', { shippingCode: 'VD1' }],
    ['Đã bàn giao vận chuyển', { gomdonPartnerCode: 'G1' }],
    ['Đã bàn giao vận chuyển', { pancakeCancelStatus: 'TOO_LATE' }],
    ['Đơn có hoa hồng', count('commissions')],
    ['Đơn đã vào đối soát', count('merchantPayoutLines')],
    ['Đơn gắn phiếu đổi rác', { wasteRequest: { status: 'OPEN' } }],
    ['Đơn vừa huỷ, thử lại sau vài phút', { reversalEffectsAt: null }],
    ['Đang đồng bộ Pancake', { pancakeCancelStatus: 'PENDING' }],
    ['Đang đồng bộ Pancake', { pancakeOrderId: null, pancakePushClaimedAt: new Date(), pancakeCancelStatus: null }],
    ['Còn việc Pancake cần xử lý', { pancakeAttentionAt: new Date() }],
    ['Vận đơn chưa rõ, kiểm tra Gomdon trước', { gomdonStatus: 'CREATING' }],
    ['Vận đơn chưa rõ, kiểm tra Gomdon trước', { gomdonStatus: 'NEEDS_MANUAL_CHECK' }],
    ['Vận đơn chưa rõ, kiểm tra Gomdon trước', { gomdonCancelStatus: 'FAILED' }],
    ['Vận đơn chưa rõ, kiểm tra Gomdon trước', { gomdonOrderId: 'G1', gomdonCancelStatus: 'FAILED' }],
  ])('%s: %o', (reason, patch) => {
    expect(orderDeleteBlock({ ...base, ...patch }, 0)).toBe(reason);
  });

  it('"Đã xử lý tay": chặn khi lệnh huỷ vận đơn chưa chạy, mở khi người đã kiểm xong lệnh huỷ', () => {
    expect(orderDeleteBlock({ ...base, gomdonStatus: 'MANUAL_HANDLED' }, 0)).toBe('Vận đơn chưa rõ, kiểm tra Gomdon trước');
    expect(orderDeleteBlock({ ...base, gomdonStatus: 'MANUAL_HANDLED', gomdonCancelStatus: 'MANUAL_HANDLED' }, 0)).toBeNull();
    expect(orderDeleteBlock({ ...base, gomdonStatus: 'NEEDS_MANUAL_CHECK', gomdonCancelStatus: 'MANUAL_HANDLED' }, 0)).toBeNull();
  });

  it('có yêu cầu đổi trả thì không xoá', () => {
    expect(orderDeleteBlock(base, 1)).toBe('Đơn có đổi trả');
  });
});
