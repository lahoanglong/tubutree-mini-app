import 'reflect-metadata';
import { PUBLIC_CACHE_POLICY_KEY } from '../../common/decorators/public-cache.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { BundlesController } from './bundles.controller';

describe('BundlesController', () => {
  const svc = { forProduct: jest.fn().mockResolvedValue({ combos: [], addons: [] }), homeCombos: jest.fn().mockResolvedValue([]), giftLanding: jest.fn().mockResolvedValue({ combos: [], freeshipThreshold: 199_000, giftTrialMinOrder: null }) };
  const giftAi = { suggest: jest.fn().mockResolvedValue({ combos: [], source: 'pick' }) };
  const tetGifts = { list: jest.fn().mockResolvedValue({ enabled: false, sets: [] }) };
  const ctrl = new BundlesController(svc as never, giftAi as never, tetGifts as never);

  it('bộ quà Tết: GET bundles/tet-gift-sets gọi thẳng service', async () => {
    expect(Reflect.getMetadata('path', BundlesController.prototype.tetGiftSets)).toBe('bundles/tet-gift-sets');
    await expect(ctrl.tetGiftSets()).resolves.toEqual({ enabled: false, sets: [] });
  });

  it('các route đều công khai và cache chung CATALOG', () => {
    for (const name of ['forProduct', 'homeCombos', 'giftLanding', 'tetGiftSets'] as const) {
      const fn = BundlesController.prototype[name];
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, fn)).toBe(true);
      expect(Reflect.getMetadata(PUBLIC_CACHE_POLICY_KEY, fn)).toBe('CATALOG');
    }
  });

  it('đường dẫn: products/:slug/bundles và bundles/combos', () => {
    expect(Reflect.getMetadata('path', BundlesController.prototype.forProduct)).toBe('products/:slug/bundles');
    expect(Reflect.getMetadata('path', BundlesController.prototype.homeCombos)).toBe('bundles/combos');
    expect(Reflect.getMetadata('path', BundlesController.prototype.giftLanding)).toBe('bundles/gift-landing');
  });

  it('trang Bộ quà tặng gọi thẳng service', async () => {
    await expect(ctrl.giftLanding()).resolves.toEqual({ combos: [], freeshipThreshold: 199_000, giftTrialMinOrder: null });
    expect(svc.giftLanding).toHaveBeenCalledWith();
  });

  it('chuyển slug và limit xuống service', async () => {
    await ctrl.forProduct('sp-a');
    expect(svc.forProduct).toHaveBeenCalledWith('sp-a');
    await ctrl.homeCombos(3);
    expect(svc.homeCombos).toHaveBeenCalledWith(3);
  });

  it('AI lắp combo quà: POST bundles/ai-gift-combo công khai, KHÔNG cache chung (kết quả theo kênh và giá lúc gọi), chuyển thẳng người nhận + ngân sách', async () => {
    const fn = BundlesController.prototype.aiGiftCombo;
    expect(Reflect.getMetadata('path', fn)).toBe('bundles/ai-gift-combo');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, fn)).toBe(true);
    expect(Reflect.getMetadata(PUBLIC_CACHE_POLICY_KEY, fn)).toBeUndefined();
    await expect(ctrl.aiGiftCombo({ recipient: 'partner', budget: '500k-1m' })).resolves.toEqual({ combos: [], source: 'pick' });
    expect(giftAi.suggest).toHaveBeenCalledWith('partner', '500k-1m');
  });
});
