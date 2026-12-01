import { describe, expect, it } from 'vitest';
import { quantityTierCartNudge, quantityTierDiscountOf, quantityTierPdpView } from './quantity-tier';
import { comboOnlyDiscount } from './green-box';

const TIERS = [
  { minQty: 2, discountPct: 5 },
  { minQty: 3, discountPct: 10 },
];

describe('commerce/quantity-tier', () => {
  it('quantityTierDiscountOf & comboOnlyDiscount: tách phần Mua nhiều giảm sâu khỏi comboDiscount, kẹp không âm', () => {
    expect(quantityTierDiscountOf({ comboDiscount: 30_000, quantityTierDiscount: 10_000 })).toBe(10_000);
    expect(quantityTierDiscountOf({ comboDiscount: 5_000, quantityTierDiscount: 10_000 })).toBe(5_000);
    expect(quantityTierDiscountOf({ comboDiscount: 30_000 })).toBe(0);
    expect(quantityTierDiscountOf(null)).toBe(0);
    expect(comboOnlyDiscount({ comboDiscount: 50_000, greenBoxDiscount: 10_000, quantityTierDiscount: 15_000 })).toBe(25_000);
    expect(comboOnlyDiscount({ comboDiscount: 20_000, greenBoxDiscount: 15_000, quantityTierDiscount: 15_000 })).toBe(0);
  });

  it('quantityTierPdpView: dựng pill bấm chọn số lượng và dòng tiết kiệm khi đạt bậc', () => {
    expect(quantityTierPdpView([], 1, 100_000)).toBeNull();
    const v1 = quantityTierPdpView(TIERS, 1, 100_000)!;
    expect(v1.title).toBe('Mua nhiều giảm sâu');
    expect(v1.pills).toHaveLength(2);
    expect(v1.pills[0]).toMatchObject({ minQty: 2, discountPct: 5, active: false, label: 'Mua từ 2 giảm 5%' });
    expect(v1.activeSaveText).toBeNull();

    const v2 = quantityTierPdpView(TIERS, 2, 100_000)!;
    expect(v2.pills[0]!.active).toBe(true);
    expect(v2.pills[1]!.active).toBe(false);
    expect(v2.activeSaveText).toBe('Đang giảm 5% · Tiết kiệm 10.000đ');

    const v3 = quantityTierPdpView(TIERS, 4, 100_000)!;
    expect(v3.pills[1]!.active).toBe(true);
    expect(v3.activeSaveText).toBe('Đang giảm 10% · Tiết kiệm 40.000đ');
  });

  it('quantityTierCartNudge: nhắc lên bậc, nâng bậc, đã đạt tối đa, bỏ qua Giờ vàng hoặc thiếu tồn', () => {
    expect(quantityTierCartNudge(TIERS, 1, 100_000)).toMatchObject({
      kind: 'nudge',
      text: 'Thêm 1 giảm 5%',
      targetQty: 2,
    });
    expect(quantityTierCartNudge(TIERS, 2, 100_000)).toMatchObject({
      kind: 'upgrade',
      text: 'Đã giảm 5% · Thêm 1 giảm 10%',
      targetQty: 3,
    });
    expect(quantityTierCartNudge(TIERS, 3, 100_000)).toMatchObject({
      kind: 'applied',
      text: 'Đã giảm 10% mua nhiều',
      targetQty: null,
    });
    // Hết tồn cho bậc 3 thì chỉ báo đang giảm 5%
    expect(quantityTierCartNudge(TIERS, 2, 100_000, { maxStock: 2 })).toMatchObject({
      kind: 'applied',
      text: 'Đã giảm 5% mua nhiều',
      targetQty: null,
    });
    // Dòng Giờ vàng: không hiện gợi ý
    expect(quantityTierCartNudge(TIERS, 1, 100_000, { isFlash: true })).toBeNull();
  });
});
