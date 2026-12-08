import { mssFulfillmentRouting } from './mss-fulfillment-partner';

describe('mssFulfillmentRouting', () => {
  it("đơn toàn hàng Chợ Deli: fulfillmentPartner = 'CHODELI'", () => {
    expect(mssFulfillmentRouting(['CDL-ca-chua', 'CDL-hanh-la'])).toEqual({ fulfillmentPartner: 'CHODELI' });
  });
  it('đơn lẫn: MIXED kèm đúng các SKU Chợ Deli', () => {
    expect(mssFulfillmentRouting(['CDL-ca-chua', 'TUBU-001', null])).toEqual({ fulfillmentPartner: 'MIXED', chodeliSkus: ['CDL-ca-chua'] });
  });
  it('không có hàng Chợ Deli hoặc không có dòng: không khoá nào', () => {
    expect(mssFulfillmentRouting(['TUBU-001'])).toEqual({});
    expect(mssFulfillmentRouting([])).toEqual({});
  });
});
