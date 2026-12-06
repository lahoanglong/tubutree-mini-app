import { floorMoneyByRate, floorMoneyByRateChecked } from '@tubutree/shared-types';
import { hasAtMost4Decimals } from '../modules/system-config/system-config.service';
import { subscriptionCycleAmounts } from '../modules/subscriptions/subscriptions.service';
import { postScanMinOrderVnd } from '../../../../packages/app-core/src/refill/post-scan-offer';
import { subscriptionCycleView } from '../../../../packages/app-core/src/subscription-self-serve';

const big = (v: number, r: number) => Number((BigInt(v) * BigInt(Math.round(r * 1e4))) / 10_000n);

describe('floorMoneyByRate dùng chung API + client', () => {
  it('tỉ lệ 0.0333 và 0.145 trên giá trị 1e8..1e10 khớp BigInt', () => {
    for (const r of [0.0333, 0.145, 0.29, 0.07, 0.35, 0.1234]) {
      for (const v of [100_000_000, 123_456_789, 1_000_000_007, 9_999_999_999, 10_000_000_000]) {
        expect({ v, r, got: floorMoneyByRate(v, r) }).toEqual({ v, r, got: big(v, r) });
      }
    }
  });
  it('giá trị hoặc tỉ lệ không dương thì 0', () => {
    expect(floorMoneyByRate(0, 0.5)).toBe(0);
    expect(floorMoneyByRate(1000, 0)).toBe(0);
    expect(floorMoneyByRate(-5, 0.5)).toBe(0);
  });
  it('API và client cho cùng số (thẻ định kỳ, 3.000 × 0.29)', () => {
    const api = subscriptionCycleAmounts(1000, 3, 0.29);
    const client = subscriptionCycleView({ unitPrice: 1000, quantity: 3, effectiveDiscountPct: 0.29, cycleSubtotal: undefined, cycleDiscount: undefined, cycleGoods: undefined } as never);
    expect(api.discount).toBe(870);
    expect(client.discount).toBe(870);
  });
  it('postScanMinOrderVnd: mức tối thiểu đủ cho máy chủ cho dùng điểm (11.000 × 0.35)', () => {
    const min = postScanMinOrderVnd(11_000, 0.35)!;
    expect(floorMoneyByRate(min, 0.35)).toBeGreaterThanOrEqual(11_000);
  });
});

describe('floorMoneyByRateChecked với tỉ lệ quá 4 chữ số thập phân (C-T-MONEY-NITS-0052 1)', () => {
  it('3 × 0,333333 = 0 (không cộng 1e-6 làm vượt ranh nguyên), và báo qua onInexactRate đúng 1 lần', () => {
    const warn = jest.fn();
    expect(floorMoneyByRateChecked(3, 0.333333, warn)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it('tỉ lệ ≤ 4 chữ số vẫn cộng sai số (90 × 0,7 = 63) và không báo', () => {
    const warn = jest.fn();
    expect(floorMoneyByRateChecked(90, 0.7, warn)).toBe(63);
    expect(warn).not.toHaveBeenCalled();
  });
  it('không truyền onInexactRate thì không ném lỗi', () => {
    expect(floorMoneyByRateChecked(3, 0.333333)).toBe(0);
  });
});

describe('hasAtMost4Decimals', () => {
  it.each([0, 1, 0.1, 0.0333, 0.145, 0.1234, 0.9999])('%p hợp lệ', (v) => expect(hasAtMost4Decimals(v)).toBe(true));
  it.each([0.12345, 0.03333, 1 / 3, 0.00001])('%p bị từ chối', (v) => expect(hasAtMost4Decimals(v)).toBe(false));
});

describe('floorMoneyByRateChecked khớp floorMoneyByRate với mọi tỉ lệ ≤ 4 chữ số (bản client và bản máy chủ cùng kết quả)', () => {
  it.each([0.05, 0.12, 0.145, 0.29, 0.7, 0.9999])('tỉ lệ %p', (r) => {
    for (const v of [0, 1, 3_000, 90, 1_234_567, 99_999_999]) expect(floorMoneyByRateChecked(v, r)).toBe(floorMoneyByRate(v, r));
  });
});
