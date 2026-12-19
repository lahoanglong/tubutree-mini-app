import { zoneFreeShipFrom } from './zone-free-ship';

describe('zoneFreeShipFrom', () => {
  it('gian hàng đặt mốc và có phí riêng: trả mốc', () => {
    expect(zoneFreeShipFrom({ shippingFee: 25_000, freeShipFrom: 300_000 }, 30_000)).toBe(300_000);
  });

  it('phí riêng trống thì theo phí mặc định: mặc định > 0 trả mốc, mặc định 0 thì null (kiện vốn không mất phí)', () => {
    expect(zoneFreeShipFrom({ shippingFee: null, freeShipFrom: 250_000 }, 30_000)).toBe(250_000);
    expect(zoneFreeShipFrom({ shippingFee: null, freeShipFrom: 250_000 }, 0)).toBeNull();
  });

  it('phí riêng 0, không đặt mốc, mốc 0 hay không có gian hàng: null', () => {
    expect(zoneFreeShipFrom({ shippingFee: 0, freeShipFrom: 250_000 }, 30_000)).toBeNull();
    expect(zoneFreeShipFrom({ shippingFee: 20_000, freeShipFrom: null }, 30_000)).toBeNull();
    expect(zoneFreeShipFrom({ shippingFee: 20_000, freeShipFrom: 0 }, 30_000)).toBeNull();
    expect(zoneFreeShipFrom(null, 30_000)).toBeNull();
    expect(zoneFreeShipFrom(undefined, 30_000)).toBeNull();
  });
});
