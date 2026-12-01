import { applyQuantityTiers, DEFAULT_QUANTITY_TIERS_KEY, effectiveQuantityTiers, loadDefaultQuantityTiers } from './quantity-tiers';

describe('pricing/quantity-tiers', () => {
  it('loadDefaultQuantityTiers: đọc và lọc bậc hợp lệ từ SystemConfig, thiếu config thì rỗng', async () => {
    expect(await loadDefaultQuantityTiers(undefined)).toEqual([]);
    const cfg = {
      get: jest.fn().mockResolvedValue([
        { minQty: 3, discountPct: 10 },
        { minQty: 2, discountPct: 5 },
        { minQty: 1, discountPct: 99 },
      ]),
    };
    expect(await loadDefaultQuantityTiers(cfg)).toEqual([
      { minQty: 2, discountPct: 5 },
      { minQty: 3, discountPct: 10 },
    ]);
    expect(cfg.get).toHaveBeenCalledWith(DEFAULT_QUANTITY_TIERS_KEY, []);
  });

  it('effectiveQuantityTiers: hàng đối tác luôn rỗng; null rơi về mặc định; [] tắt riêng sản phẩm', () => {
    const def = [{ minQty: 2, discountPct: 5 }];
    expect(effectiveQuantityTiers({ quantityTiers: null, fulfilment: 'TUBU', storefrontId: null }, def)).toEqual(def);
    expect(effectiveQuantityTiers({ quantityTiers: [], fulfilment: 'TUBU', storefrontId: null }, def)).toEqual([]);
    expect(effectiveQuantityTiers({ quantityTiers: [{ minQty: 3, discountPct: 8 }], fulfilment: 'TUBU', storefrontId: null }, def)).toEqual([
      { minQty: 3, discountPct: 8 },
    ]);
    expect(effectiveQuantityTiers({ quantityTiers: [{ minQty: 2, discountPct: 5 }], fulfilment: 'MERCHANT', storefrontId: 'sf1' }, def)).toEqual([]);
    expect(effectiveQuantityTiers({ quantityTiers: null, fulfilment: 'TUBU', storefrontId: 'sf1' }, def)).toEqual([]);
  });

  it('applyQuantityTiers: bỏ qua flash và dòng đã có giảm combo, cộng vào combo.total và perLine', () => {
    const tiers = [
      { minQty: 2, discountPct: 5 },
      { minQty: 3, discountPct: 10 },
    ];
    const base = { total: 15_000, perLine: { vCombo: 15_000 } };
    const res = applyQuantityTiers(base, [
      { variationId: 'v1', quantity: 3, unitPrice: 100_000, total: 300_000, isFlash: false, quantityTiers: tiers },
      { variationId: 'vFlash', quantity: 3, unitPrice: 80_000, total: 240_000, isFlash: true, quantityTiers: tiers },
      { variationId: 'vCombo', quantity: 3, unitPrice: 100_000, total: 300_000, isFlash: false, quantityTiers: tiers },
      { variationId: 'vSingle', quantity: 1, unitPrice: 100_000, total: 100_000, isFlash: false, quantityTiers: tiers },
    ]);
    expect(res.quantityTier).toEqual({ total: 30_000, perLine: { v1: 30_000 } });
    expect(res.combo).toEqual({ total: 45_000, perLine: { vCombo: 15_000, v1: 30_000 } });
  });

  it('applyQuantityTiers: không có bậc nào thì trả nguyên combo và total = 0', () => {
    const base = { total: 0, perLine: {} };
    const res = applyQuantityTiers(base, [
      { variationId: 'v1', quantity: 5, unitPrice: 50_000, total: 250_000, isFlash: false, quantityTiers: [] },
    ]);
    expect(res.combo).toBe(base);
    expect(res.quantityTier).toEqual({ total: 0, perLine: {} });
  });
});
