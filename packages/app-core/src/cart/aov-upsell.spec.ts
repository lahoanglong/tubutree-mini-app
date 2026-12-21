import { describe, expect, it } from 'vitest';
import type { GiftTrialSummaryDTO } from '@tubutree/shared-types';
import {
  FREESHIP_BOOSTER_WINDOW,
  freeshipProgress,
  type FreeshipAddonCandidate,
} from '../commerce/freeship-progress';
import { FORBIDDEN_TERMS } from '../shop-copy';
import {
  AOV_ADDON_MAX,
  AOV_ADDON_MAX_PRICE,
  AOV_ADDON_MIN,
  AOV_BOOSTER_MAX_GAP,
  aovGiftExclusions,
  aovGiftLockedRowShown,
  aovUpsellGoal,
  aovZoneInput,
  aovZoneKey,
  pickAovAddons,
  zoneAddonLineFields,
  zoneFreeshipTarget,
  type ZoneCartLine,
} from './aov-upsell';

const c = (
  slug: string,
  price: number,
  over: Partial<FreeshipAddonCandidate> = {},
): FreeshipAddonCandidate => ({
  slug,
  variationId: `v-${slug}`,
  price,
  inStock: true,
  ...over,
});

const gift = (over: Partial<GiftTrialSummaryDTO> = {}): GiftTrialSummaryDTO => ({
  base: 257_000,
  minOrder: 299_000,
  nextMinOrder: 299_000,
  shortfall: 42_000,
  options: [
    {
      variationId: 'v-fuwa',
      productName: 'Fuwa3e',
      variationName: '100ml',
      slug: 'fuwa3e',
      thumbnail: null,
      minOrder: 299_000,
      unlocked: false,
    },
  ],
  selectedVariationId: null,
  declined: false,
  ...over,
});

/** Thanh Miễn phí giao hàng như hai app dựng: cùng `freeshipProgress`. */
const bar = (base: number, threshold = 199_000) => ({
  ...freeshipProgress({ base, threshold }),
  threshold,
});

describe('aovUpsellGoal', () => {
  it('chưa đạt Miễn phí giao hàng: nhắm mốc giao hàng, dòng nói đúng số còn thiếu', () => {
    expect(aovUpsellGoal({ base: 164_000, freeship: bar(164_000), giftTrial: gift() })).toEqual({
      stage: 'freeship',
      shortfall: 35_000,
      target: 199_000,
      headline: 'Gợi ý mua thêm cho đủ Miễn phí giao hàng',
    });
  });

  it('đã Miễn phí giao hàng, chưa đủ mốc quà: nhắm quà dùng thử 0đ theo mốc máy chủ trả (không ghi cứng 299.000đ)', () => {
    expect(aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: gift() })).toEqual({
      stage: 'gift',
      shortfall: 42_000,
      target: 299_000,
      headline: 'Thêm 42.000đ nữa để nhận quà dùng thử 0đ',
    });
    const moved = aovUpsellGoal({
      base: 257_000,
      freeship: bar(257_000, 150_000),
      giftTrial: gift({ minOrder: 350_000 }),
    });
    expect(moved).toMatchObject({ stage: 'gift', shortfall: 93_000, target: 350_000 });
  });

  it('mốc quà tính theo tiền hàng của app (giỏ tạm vừa thêm món), không chờ cờ `unlocked` của máy chủ', () => {
    expect(aovUpsellGoal({ base: 300_000, freeship: bar(300_000), giftTrial: gift() })).toBeNull();
    expect(aovUpsellGoal({ base: 299_000, freeship: bar(299_000), giftTrial: gift() })).toBeNull();
    expect(
      aovUpsellGoal({ base: 298_999, freeship: bar(298_999), giftTrial: gift() }),
    ).toMatchObject({ stage: 'gift', shortfall: 1 });
  });

  it('không có gì để nhắm: không có quà, quà rỗng, khách đã chọn không nhận quà, hay giỏ không có phần Tubu Tree giao', () => {
    expect(aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: null })).toBeNull();
    expect(aovUpsellGoal({ base: 257_000, freeship: bar(257_000) })).toBeNull();
    expect(
      aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: gift({ options: [] }) }),
    ).toBeNull();
    expect(
      aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: gift({ declined: true }) }),
    ).toBeNull();
    expect(aovUpsellGoal({ base: 0, freeship: null, giftTrial: gift() })).toBeNull();
  });

  it('chưa đạt Miễn phí giao hàng thì không nói "Đã Miễn phí giao hàng", kể cả khi mốc quà thấp hơn (cấu hình lạ)', () => {
    const goal = aovUpsellGoal({
      base: 120_000,
      freeship: bar(120_000, 199_000),
      giftTrial: gift({ minOrder: 100_000 }),
    });
    expect(goal).toMatchObject({ stage: 'freeship', shortfall: 79_000 });
    expect(goal?.headline).not.toContain('Đã Miễn phí');
  });

  it('ngưỡng giao hàng 0 (mọi đơn miễn phí): đi thẳng tới mốc quà', () => {
    expect(
      aovUpsellGoal({ base: 50_000, freeship: bar(50_000, 0), giftTrial: gift() }),
    ).toMatchObject({ stage: 'gift', shortfall: 249_000 });
  });

  it('mốc giao hàng: dòng đầu không nhắc số còn thiếu, vì thanh tiến độ ngay trên dải đã nói số đó', () => {
    const goal = aovUpsellGoal({ base: 164_000, freeship: bar(164_000), giftTrial: gift() });
    expect(goal?.headline).not.toMatch(/\d/);
    expect(aovUpsellGoal({ base: 164_000, freeship: bar(164_000), tubuOnly: true })?.headline).toBe(
      goal?.headline,
    );
  });

  it('giỏ có hàng gian hàng tự giao, mốc quà: dòng nói rõ chỉ hàng Tubu Tree giao được tính', () => {
    expect(
      aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: gift(), tubuOnly: true })
        ?.headline,
    ).toBe('Thêm 42.000đ hàng Tubu Tree giao để nhận quà dùng thử 0đ');
  });

  it('số lẻ làm tròn lên (không hứa thiếu một đồng), chữ không dính thuật ngữ cấm', () => {
    const goal = aovUpsellGoal({ base: 164_000.4, freeship: bar(164_000.4), giftTrial: gift() });
    expect(goal?.shortfall).toBe(35_000);
    for (const g of [
      goal,
      aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: gift() }),
    ]) {
      expect(FORBIDDEN_TERMS.filter((t) => t.pattern.test(g!.headline))).toEqual([]);
    }
  });
});

const food = (total: number, over: Partial<ZoneCartLine> = {}): ZoneCartLine => ({
  total,
  stock: 5,
  fulfiller: { kind: 'MERCHANT', storefrontId: 'sf-food' },
  foodLine: true,
  zoneFreeShipFrom: 200_000,
  ...over,
});
const flower = (total: number, over: Partial<ZoneCartLine> = {}): ZoneCartLine =>
  food(total, {
    fulfiller: { kind: 'MERCHANT', storefrontId: 'sf-flower' },
    foodLine: undefined,
    flowerLine: true,
    zoneFreeShipFrom: 500_000,
    ...over,
  });

describe('aovZoneInput / aovZoneKey', () => {
  const t = { zone: 'food' as const, storefrontId: 'sf-food', shortfall: 30_000, target: 200_000 };

  it('cờ tắt: không nhắm kiện khu (kiện khu không có nguồn dự phòng, dải Tubu/quà vẫn hiện được)', () => {
    expect(aovZoneInput(t, { boosterOn: false })).toBeNull();
    expect(aovZoneInput(t, { boosterOn: true })).toBe(t);
    expect(aovZoneInput(null, { boosterOn: true })).toBeNull();
  });

  it('mốc kiện dải vừa báo không đủ món thì bỏ; số thiếu hay gian hàng đổi là mốc mới, nhắm lại', () => {
    expect(aovZoneKey(t)).toBe('sf-food:30000');
    expect(aovZoneInput(t, { boosterOn: true, emptyKey: 'sf-food:30000' })).toBeNull();
    expect(
      aovZoneInput({ ...t, shortfall: 12_000 }, { boosterOn: true, emptyKey: 'sf-food:30000' }),
    ).toMatchObject({ shortfall: 12_000 });
  });

  it('bỏ kiện khu thì mốc lùi về Tubu Tree như khi không có kiện khu', () => {
    const bar = freeshipProgress({ base: 100_000, threshold: 200_000 });
    const freeship = { ...bar, threshold: 200_000 };
    expect(
      aovUpsellGoal({ base: 100_000, freeship, zone: aovZoneInput(t, { boosterOn: true }) }),
    ).toMatchObject({ stage: 'zone' });
    expect(
      aovUpsellGoal({ base: 100_000, freeship, zone: aovZoneInput(t, { boosterOn: false }) }),
    ).toMatchObject({ stage: 'freeship', shortfall: 100_000 });
  });
});

describe('zoneFreeshipTarget', () => {
  it('cộng các dòng cùng gian hàng; còn thiếu tới mốc của gian hàng', () => {
    expect(zoneFreeshipTarget([food(90_000), food(60_000)])).toEqual({
      zone: 'food',
      storefrontId: 'sf-food',
      shortfall: 50_000,
      target: 200_000,
    });
  });

  it('cộng cả dòng cùng gian hàng không mang cờ khu (hàng gian hàng tự đăng), như checkout; gian hàng không dòng nào có cờ khu: bỏ qua', () => {
    expect(
      zoneFreeshipTarget([food(150_000), food(30_000, { foodLine: undefined })]),
    ).toMatchObject({
      zone: 'food',
      shortfall: 20_000,
    });
    expect(
      zoneFreeshipTarget([food(30_000, { foodLine: undefined }), food(150_000)]),
    ).toMatchObject({
      zone: 'food',
      shortfall: 20_000,
    });
    expect(zoneFreeshipTarget([food(150_000, { foodLine: undefined })])).toBeNull();
  });

  it(`chỉ nhắm kiện còn thiếu 1đ tới ${AOV_BOOSTER_MAX_GAP}đ; đã đạt hay còn xa: null`, () => {
    expect(zoneFreeshipTarget([food(200_000 - AOV_BOOSTER_MAX_GAP)])).toMatchObject({
      shortfall: AOV_BOOSTER_MAX_GAP,
    });
    expect(zoneFreeshipTarget([food(200_000 - AOV_BOOSTER_MAX_GAP - 1)])).toBeNull();
    expect(zoneFreeshipTarget([food(200_000)])).toBeNull();
  });

  it('nhiều kiện: kiện thiếu ít nhất; Hoa thiếu ít hơn thì nhắm Hoa', () => {
    expect(zoneFreeshipTarget([food(150_000), flower(460_000)])).toEqual({
      zone: 'flower',
      storefrontId: 'sf-flower',
      shortfall: 40_000,
      target: 500_000,
    });
    expect(zoneFreeshipTarget([food(170_000), flower(430_000)])).toEqual({
      zone: 'food',
      storefrontId: 'sf-food',
      shortfall: 30_000,
      target: 200_000,
    });
  });

  it('bỏ dòng hết hàng, dòng không có mốc, dòng không phải gian hàng tự giao, dòng không thuộc khu; số lẻ làm tròn lên', () => {
    expect(zoneFreeshipTarget([food(150_000), food(40_000, { stock: 0 })])).toMatchObject({
      shortfall: 50_000,
    });
    expect(zoneFreeshipTarget([food(150_000, { zoneFreeShipFrom: undefined })])).toBeNull();
    expect(
      zoneFreeshipTarget([food(150_000, { fulfiller: { kind: 'TUBU', storefrontId: null } })]),
    ).toBeNull();
    expect(zoneFreeshipTarget([food(150_000, { foodLine: undefined })])).toBeNull();
    expect(zoneFreeshipTarget([food(150_000.4)])).toMatchObject({ shortfall: 50_000 });
    expect(zoneFreeshipTarget(null)).toBeNull();
  });
});

describe('aovUpsellGoal: kiện Thực phẩm/Hoa', () => {
  const zone = {
    zone: 'food' as const,
    storefrontId: 'sf-food',
    shortfall: 30_000,
    target: 200_000,
  };

  it('giỏ chỉ có Thực phẩm: nhắm kiện Thực phẩm, dòng đầu có số còn thiếu (không thanh nào khác nói số này)', () => {
    expect(aovUpsellGoal({ base: 0, freeship: null, zone })).toEqual({
      stage: 'zone',
      zone: 'food',
      storefrontId: 'sf-food',
      shortfall: 30_000,
      target: 200_000,
      headline: 'Mua thêm 30.000đ Thực phẩm để được miễn phí giao hàng',
    });
    expect(
      aovUpsellGoal({ base: 0, freeship: null, zone: { ...zone, zone: 'flower' } })?.headline,
    ).toBe('Mua thêm 30.000đ Hoa tươi để được miễn phí giao hàng');
  });

  it(`Tubu còn thiếu tới ${AOV_BOOSTER_MAX_GAP}đ thắng kiện khu; xa hơn thì nhường kiện khu, không có kiện khu thì vẫn nhắm Tubu như trước`, () => {
    expect(aovUpsellGoal({ base: 140_000, freeship: bar(140_000), zone })).toMatchObject({
      stage: 'freeship',
      shortfall: 59_000,
    });
    expect(aovUpsellGoal({ base: 100_000, freeship: bar(100_000), zone })).toMatchObject({
      stage: 'zone',
      shortfall: 30_000,
    });
    expect(
      aovUpsellGoal({ base: 100_000, freeship: bar(100_000), giftTrial: gift() }),
    ).toMatchObject({ stage: 'freeship', shortfall: 99_000 });
  });

  it('đã Miễn phí giao hàng: kiện khu (đỡ thật một khoản phí) trước quà dùng thử', () => {
    expect(
      aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: gift(), zone }),
    ).toMatchObject({ stage: 'zone' });
    expect(
      aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: gift(), zone: null }),
    ).toMatchObject({ stage: 'gift' });
  });

  it('dòng tạm của món thêm từ dải mốc khu thuộc đúng kiện (gian hàng, khu, mốc); mốc khác thì rỗng (hàng Tubu Tree giao như cũ)', () => {
    const goal = aovUpsellGoal({ base: 0, freeship: null, zone });
    const fields = zoneAddonLineFields(goal);
    expect(fields).toEqual({
      fulfiller: { kind: 'MERCHANT', storefrontId: 'sf-food', name: '' },
      foodLine: true,
      zoneFreeShipFrom: 200_000,
    });
    // Dòng tạm cộng vào đúng kiện: số còn thiếu của kiện giảm ngay.
    expect(
      zoneFreeshipTarget([food(170_000), { total: 20_000, stock: 1, ...fields }]),
    ).toMatchObject({ shortfall: 10_000 });
    expect(
      zoneAddonLineFields(
        aovUpsellGoal({ base: 0, freeship: null, zone: { ...zone, zone: 'flower' } }),
      ),
    ).toMatchObject({ flowerLine: true });
    expect(zoneAddonLineFields(aovUpsellGoal({ base: 164_000, freeship: bar(164_000) }))).toEqual(
      {},
    );
    expect(zoneAddonLineFields(null)).toEqual({});
  });

  it('chữ mốc khu không dính thuật ngữ cấm', () => {
    for (const z of ['food', 'flower'] as const) {
      const g = aovUpsellGoal({ base: 0, freeship: null, zone: { ...zone, zone: z } });
      expect(FORBIDDEN_TERMS.filter((t) => t.pattern.test(g!.headline))).toEqual([]);
    }
  });
});

describe('aovGiftLockedRowShown', () => {
  const giftGoal = () =>
    aovUpsellGoal({ base: 257_000, freeship: bar(257_000), giftTrial: gift() });

  it('dải mốc quà đang hiện hay còn chờ nguồn món: ô quà khoá không nói lại số còn thiếu (không hiện rồi biến mất lúc dải tải xong)', () => {
    expect(
      aovGiftLockedRowShown({
        goal: giftGoal(),
        railShown: true,
        base: 257_000,
        giftTrial: gift(),
      }),
    ).toBe(false);
    expect(
      aovGiftLockedRowShown({
        goal: giftGoal(),
        railShown: null,
        base: 257_000,
        giftTrial: gift(),
      }),
    ).toBe(false);
  });

  it('dải mốc quà không hiện (dưới 2 món, nguồn lỗi): ô quà khoá nói số còn thiếu như cũ', () => {
    expect(
      aovGiftLockedRowShown({
        goal: giftGoal(),
        railShown: false,
        base: 257_000,
        giftTrial: gift(),
      }),
    ).toBe(true);
  });

  it('mốc giao hàng: dải không nói chuyện quà nên ô quà khoá vẫn hiện dù dải đang hiện', () => {
    const goal = aovUpsellGoal({
      base: 150_000,
      freeship: bar(150_000),
      giftTrial: gift({ base: 150_000, shortfall: 149_000 }),
    });
    expect(goal?.stage).toBe('freeship');
    expect(
      aovGiftLockedRowShown({
        goal,
        railShown: true,
        base: 150_000,
        giftTrial: gift({ base: 150_000, shortfall: 149_000 }),
      }),
    ).toBe(true);
  });

  it('giỏ tạm vừa thêm món đủ mốc mà khối quà của máy chủ còn khoá: không nói "Thêm …" lúc khách đã đủ', () => {
    expect(
      aovGiftLockedRowShown({ goal: null, railShown: false, base: 302_000, giftTrial: gift() }),
    ).toBe(false);
    expect(
      aovGiftLockedRowShown({ goal: null, railShown: false, base: 299_000, giftTrial: gift() }),
    ).toBe(false);
  });

  it('khối quà đã mở, không có quà hay không có khối quà: không chặn (ô tự lo trạng thái của nó)', () => {
    const open = gift({ options: [{ ...gift().options[0]!, unlocked: true }] });
    expect(
      aovGiftLockedRowShown({ goal: null, railShown: false, base: 302_000, giftTrial: open }),
    ).toBe(true);
    expect(
      aovGiftLockedRowShown({
        goal: null,
        railShown: false,
        base: 302_000,
        giftTrial: gift({ options: [] }),
      }),
    ).toBe(true);
    expect(
      aovGiftLockedRowShown({ goal: null, railShown: null, base: 302_000, giftTrial: null }),
    ).toBe(true);
  });
});

describe('aovGiftExclusions', () => {
  it('slug và phân loại của mọi quà dùng thử; không có khối quà thì rỗng', () => {
    const ex = aovGiftExclusions(gift());
    expect([...ex.slugs]).toEqual(['fuwa3e']);
    expect([...ex.variationIds]).toEqual(['v-fuwa']);
    expect(aovGiftExclusions(null).slugs.size).toBe(0);
  });
});

describe('pickAovAddons', () => {
  it('tối đa 3 ô một hàng: món vừa đủ bù khoảng thiếu đứng trước, rẻ trước (vượt mốc ít tiền nhất)', () => {
    expect(AOV_ADDON_MAX).toBe(3);
    const picked = pickAovAddons(
      [
        c('a', 10_000),
        c('b', 50_000),
        c('d', 38_000),
        c('e', 30_000),
        c('f', 36_000),
        c('g', 20_000),
      ],
      { shortfall: 35_000 },
    );
    expect(picked.map((p) => p.slug)).toEqual(['f', 'd', 'b']);
    expect(picked).toHaveLength(AOV_ADDON_MAX);
  });

  it('không món nào bù đủ một mình: món gần đủ nhất (đắt trước) lấp khoảng thiếu', () => {
    const picked = pickAovAddons([c('a', 10_000), c('e', 30_000), c('g', 20_000)], {
      shortfall: 35_000,
    });
    expect(picked.map((p) => p.slug)).toEqual(['e', 'g', 'a']);
  });

  it('nguồn đã xếp ở máy chủ: giữ thứ tự nguồn trong nhóm bù đủ', () => {
    const picked = pickAovAddons([c('hot', 70_000), c('cheap', 36_000), c('near', 30_000)], {
      shortfall: 35_000,
      window: FREESHIP_BOOSTER_WINDOW,
      ranked: true,
    });
    expect(picked.map((p) => p.slug)).toEqual(['hot', 'cheap', 'near']);
  });

  it('trần món nhỏ 120.000đ: khoảng thiếu lớn vẫn không gợi ý món đắt', () => {
    const picked = pickAovAddons(
      [c('edge', AOV_ADDON_MAX_PRICE), c('dear', AOV_ADDON_MAX_PRICE + 1), c('small', 60_000)],
      { shortfall: 100_000, window: FREESHIP_BOOSTER_WINDOW },
    );
    expect(picked.map((p) => p.slug)).toEqual(['edge', 'small']);
  });

  it('cửa sổ trên số còn thiếu: món vượt quá xa mốc bị bỏ', () => {
    const picked = pickAovAddons(
      [
        c('ok', 10_000 + FREESHIP_BOOSTER_WINDOW),
        c('far', 10_001 + FREESHIP_BOOSTER_WINDOW),
        c('x', 5_000),
      ],
      { shortfall: 10_000, window: FREESHIP_BOOSTER_WINDOW },
    );
    expect(picked.map((p) => p.slug)).toEqual(['ok', 'x']);
  });

  it('bỏ món hết hàng, thiếu phân loại, giá 0, trùng sản phẩm, đã trong giỏ (slug hay phân loại) và quà dùng thử 0đ', () => {
    const ex = aovGiftExclusions(gift());
    const picked = pickAovAddons(
      [
        c('out', 40_000, { inStock: false }),
        c('novar', 40_000, { variationId: null }),
        c('free', 0),
        c('dup', 40_000),
        c('dup', 41_000, { variationId: 'v-dup-2' }),
        c('in-cart', 40_000),
        c('in-cart-var', 40_000, { variationId: 'v-cart' }),
        c('fuwa3e', 40_000, { variationId: 'v-fuwa-big' }),
        c('other', 40_000, { variationId: 'v-fuwa' }),
        c('keep', 45_000),
      ],
      {
        shortfall: 42_000,
        inCartSlugs: new Set(['in-cart']),
        inCartVariationIds: new Set(['v-cart']),
        excludeSlugs: ex.slugs,
        excludeVariationIds: ex.variationIds,
      },
    );
    expect(picked.map((p) => p.slug)).toEqual(['keep', 'dup']);
  });

  it(`dưới ${AOV_ADDON_MIN} món thì rỗng (sàn = trần: dải luôn đúng 2 thẻ hay không có); đã đạt mốc (số còn thiếu 0, âm, NaN) cũng rỗng`, () => {
    expect(AOV_ADDON_MIN).toBe(2);
    expect(pickAovAddons([c('only', 40_000)], { shortfall: 35_000 })).toEqual([]);
    expect(pickAovAddons([c('out', 40_000, { inStock: false })], { shortfall: 35_000 })).toEqual(
      [],
    );
    for (const shortfall of [0, -1, Number.NaN])
      expect(pickAovAddons([c('a', 1_000), c('b', 2_000)], { shortfall })).toEqual([]);
    expect(pickAovAddons(null, { shortfall: 35_000 })).toEqual([]);
  });
});
