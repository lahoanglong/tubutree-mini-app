import { calcTierDiscount, PricingService } from './pricing.service';
import { combinedRedeemCap } from './redeem-cap';

// Tiền VND nhân tỉ lệ thập phân: Math.floor(3000 * 0.29) ra 869 (số thực 869,99999…) thay vì 870. Admin chỉnh được tỉ lệ (hạng, trần dùng điểm),
// nên mọi hàm "tiền × tỉ lệ rồi làm tròn xuống" phải cho cùng kết quả với phép chia nguyên.
const exactFloor = (value: number, pctWhole: number) => Math.floor((value * pctWhole) / 100);
const CASES: [number, number][] = [
  [3000, 29],
  [6000, 29],
  [7000, 29],
  [14000, 29],
  [3000, 14.5],
  [199000, 29],
  [100000, 7],
  [100000, 20],
];

describe('tiền × tỉ lệ làm tròn xuống: không lệch 1đ do số thực', () => {
  it.each(CASES)('calcTierDiscount(%d, %d%%) = số nguyên đúng', (goods, pct) => {
    expect(calcTierDiscount(goods, pct / 100)).toBe(exactFloor(goods, pct));
  });

  it.each(CASES)('combinedRedeemCap(%d, %d%%) = số nguyên đúng', (goods, pct) => {
    expect(combinedRedeemCap(goods, pct / 100)).toBe(exactFloor(goods, pct));
  });

  it.each(CASES)('PricingService.calcMaxRedeemableValue(%d) với loyalty.max_redeem_pct %d%% = số nguyên đúng', async (goods, pct) => {
    const svc = new PricingService({ get: async () => pct / 100 } as never);
    await expect(svc.calcMaxRedeemableValue(goods)).resolves.toBe(exactFloor(goods, pct));
  });

  it('quét 1.000đ đến 500.000đ (bước 1.000) với mọi tỉ lệ nguyên 1% đến 99%: không ca nào lệch', () => {
    const bad: string[] = [];
    for (let pc = 1; pc <= 99; pc++) {
      for (let g = 1000; g <= 500_000; g += 1000) {
        if (calcTierDiscount(g, pc / 100) !== exactFloor(g, pc)) bad.push(`${g}x${pc}%`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('không âm, 0 khi tiền hoặc tỉ lệ không dương', () => {
    expect(calcTierDiscount(0, 0.29)).toBe(0);
    expect(calcTierDiscount(1000, 0)).toBe(0);
    expect(combinedRedeemCap(-5, 0.2)).toBe(0);
    expect(combinedRedeemCap(1000, -0.2)).toBe(0);
  });
});
