import { storedFlowerOf, validateFlowerOrder } from '@tubutree/shared-types';
import { mssFlowerFulfillment } from './mss-flower-fulfillment';

const value = (() => {
  const r = validateFlowerOrder({ cardMessage: 'Chúc mừng sinh nhật', recipientName: 'Lan', recipientPhone: '+84912345678', deliverySlot: '16:00-18:00', deliveryDate: '2099-01-02', photoBeforeDelivery: true }, new Date('2099-01-01T00:00:00Z'));
  if (!r.ok) throw new Error('fixture');
  return r.value;
})();

describe('mssFlowerFulfillment', () => {
  it('đơn hoa: có fulfillmentPartner LAVIEESTBELLE, lời chúc, người nhận, khung giờ, ảnh trước khi giao', () => {
    const address = { recipient: 'Người mua', phone: '0900000000', flower: storedFlowerOf(value) };
    expect(mssFlowerFulfillment({ code: 'TT1', shippingAddress: address })).toEqual({
      fulfillmentPartner: 'LAVIEESTBELLE',
      orderCode: 'TT1',
      cardMessage: 'Chúc mừng sinh nhật',
      recipient: { name: 'Lan', phone: '0912345678' },
      delivery: { date: '2099-01-02', slot: '16:00-18:00' },
      photoBeforeDelivery: true,
      hideSender: false,
    });
  });

  it('đơn thường, dữ liệu hỏng hoặc mã đơn rỗng: null', () => {
    expect(mssFlowerFulfillment({ code: 'TT1', shippingAddress: { recipient: 'x' } })).toBeNull();
    expect(mssFlowerFulfillment({ code: 'TT1', shippingAddress: null })).toBeNull();
    expect(mssFlowerFulfillment({ code: 'TT1', shippingAddress: { flower: { fulfillmentPartner: 'LAVIEESTBELLE' } } })).toBeNull();
    expect(mssFlowerFulfillment({ code: ' ', shippingAddress: { flower: storedFlowerOf(value) } })).toBeNull();
  });
});
