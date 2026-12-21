import { describe, expect, it } from 'vitest';
import type { ProductCard } from '../api/catalog';
import type { FlashPriceItem } from '../flash-price';
import {
  FBT_PARTNER_MAX,
  SMART_ADDON_CAP_FLOOR,
  addonKien,
  buildFrequentlyBoughtBundle,
  fbtAnchorPrice,
  frequentlyBoughtSummary,
  pickFbtPartners,
  smartAddonFreeship,
  smartAddonItems,
  smartAddonPriceCap,
  smartAddonTitle,
  type FbtCurrent,
} from './frequently-bought';

const NOW = Date.parse('2026-11-08T03:00:00Z');

const current = (over: Partial<FbtCurrent> = {}): FbtCurrent => ({
  productId: 'p0',
  slug: 'sp-0',
  name: 'Món đang xem',
  thumbnail: null,
  variationId: 'v0',
  price: 100_000,
  compareAt: null,
  inStock: true,
  ...over,
});

const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  id: `p${n}`,
  slug: `sp-${n}`,
  brand: 'Tubu',
  name: `Món ${n}`,
  thumbnail: null,
  basePrice: 50_000,
  salePrice: null,
  isFeatured: false,
  inStock: true,
  repVariationId: `v${n}`,
  ...over,
});

const flashOn = (
  n: number,
  flashPrice: number,
  over: Partial<FlashPriceItem> = {},
): FlashPriceItem => ({
  productSlug: `sp-${n}`,
  variationId: `v${n}-flash`,
  flashPrice,
  endAt: '2026-11-08T05:00:00Z',
  ...over,
});

describe('buildFrequentlyBoughtBundle', () => {
  it('món đang xem đứng đầu rồi 3 món bổ trợ theo thứ tự ứng viên; tổng tính khi chọn hết', () => {
    const b = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [card(1), card(2), card(3), card(4)],
    })!;
    expect(FBT_PARTNER_MAX).toBe(3);
    expect(b.lines.map((l) => [l.productId, l.isCurrent])).toEqual([
      ['p0', true],
      ['p1', false],
      ['p2', false],
      ['p3', false],
    ]);
    expect(b).toMatchObject({
      count: 4,
      bundleTotal: 250_000,
      bundleOriginalTotal: 250_000,
      bundleSavings: 0,
    });
  });

  it('truyền limit nhỏ hơn thì ít món hơn; lớn hơn 3 vẫn chỉ 3', () => {
    const cs = [card(1), card(2), card(3), card(4)];
    expect(
      buildFrequentlyBoughtBundle({ now: NOW, current: current(), candidates: cs, limit: 1 })!
        .lines,
    ).toHaveLength(2);
    expect(
      buildFrequentlyBoughtBundle({ now: NOW, current: current(), candidates: cs, limit: 9 })!
        .lines,
    ).toHaveLength(4);
  });

  it('loại món đang xem, món hết hàng, món không có phân loại, món đã có trong giỏ và món lặp', () => {
    const b = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      cartProductIds: new Set(['p4']),
      candidates: [
        card(0),
        card(1, { inStock: false }),
        card(2, { repVariationId: undefined }),
        card(4),
        card(5),
        card(5),
        card(6),
      ],
    })!;
    expect(b.lines.slice(1).map((l) => l.productId)).toEqual(['p5', 'p6']);
  });

  it('một món bổ trợ vẫn tạo bộ hai món', () => {
    const b = buildFrequentlyBoughtBundle({ now: NOW, current: current(), candidates: [card(1)] })!;
    expect(b.lines).toHaveLength(2);
    expect(b.count).toBe(2);
  });

  it('không còn món bổ trợ nào, hoặc ứng viên không phải mảng: null (khối ẩn)', () => {
    expect(
      buildFrequentlyBoughtBundle({ now: NOW, current: current(), candidates: [] }),
    ).toBeNull();
    expect(
      buildFrequentlyBoughtBundle({ now: NOW, current: current(), candidates: null }),
    ).toBeNull();
    expect(
      buildFrequentlyBoughtBundle({ now: NOW, current: current(), candidates: undefined }),
    ).toBeNull();
    expect(
      buildFrequentlyBoughtBundle({
        now: NOW,
        current: current(),
        candidates: { length: 1 } as unknown as ProductCard[],
      }),
    ).toBeNull();
    expect(
      buildFrequentlyBoughtBundle({
        now: NOW,
        current: current(),
        candidates: [card(0), card(1, { inStock: false })],
      }),
    ).toBeNull();
  });

  it('món đang xem hết hàng, chưa có phân loại hay giá không dương: null', () => {
    const cs = [card(1), card(2)];
    expect(
      buildFrequentlyBoughtBundle({
        now: NOW,
        current: current({ inStock: false }),
        candidates: cs,
      }),
    ).toBeNull();
    expect(
      buildFrequentlyBoughtBundle({
        now: NOW,
        current: current({ variationId: null }),
        candidates: cs,
      }),
    ).toBeNull();
    expect(
      buildFrequentlyBoughtBundle({ now: NOW, current: current({ price: 0 }), candidates: cs }),
    ).toBeNull();
  });

  it('giá sale của món bổ trợ: gạch giá niêm yết, tính tiết kiệm', () => {
    const b = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [card(1, { basePrice: 60_000, salePrice: 45_000 }), card(2)],
    })!;
    expect(b.lines[1]).toMatchObject({ price: 45_000, compareAt: 60_000 });
    expect(b).toMatchObject({
      bundleTotal: 100_000 + 45_000 + 50_000,
      bundleOriginalTotal: 100_000 + 60_000 + 50_000,
      bundleSavings: 15_000,
    });
  });

  it('Giờ vàng đang chạy thắng và thêm phân loại của suất; hết hạn thì giá thường và phân loại đại diện', () => {
    const live = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [card(1), card(2)],
      flash: [flashOn(1, 30_000)],
    })!;
    expect(live.lines[1]).toMatchObject({
      variationId: 'v1-flash',
      price: 30_000,
      compareAt: 50_000,
    });
    const ended = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [card(1), card(2)],
      flash: [flashOn(1, 30_000, { endAt: '2026-11-08T02:00:00Z' })],
    })!;
    expect(ended.lines[1]).toMatchObject({ variationId: 'v1', price: 50_000, compareAt: null });
  });

  it('khách hết suất Giờ vàng của món bổ trợ (perUserLeft 0): giá thường và phân loại đại diện, không gạch', () => {
    const b = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [card(1), card(2)],
      flash: [flashOn(1, 30_000, { perUserLeft: 0 })],
    })!;
    expect(b.lines[1]).toMatchObject({ variationId: 'v1', price: 50_000, compareAt: null });
    expect(b.bundleSavings).toBe(0);
  });

  it('món ghim phân loại (CTV) luôn thêm phân loại ghim', () => {
    const b = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [card(1, { pinnedVariationId: 'v1-pin' }), card(2)],
    })!;
    expect(b.lines[1]!.variationId).toBe('v1-pin');
  });

  it('giá món đang xem do nơi gọi truyền (phân loại khách chọn), kể cả giá gạch', () => {
    const b = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current({ price: 70_000, compareAt: 90_000 }),
      candidates: [card(1), card(2)],
    })!;
    expect(b.lines[0]).toMatchObject({ price: 70_000, compareAt: 90_000, variationId: 'v0' });
    expect(b.bundleSavings).toBe(20_000);
  });

  it('bỏ ứng viên giá không dương', () => {
    const b = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [card(1, { basePrice: 0 }), card(2), card(3)],
    })!;
    expect(b.lines.slice(1).map((l) => l.productId)).toEqual(['p2', 'p3']);
  });
});

describe('frequentlyBoughtSummary và frequentlyBoughtLines', () => {
  const b = buildFrequentlyBoughtBundle({
    now: NOW,
    current: current(),
    candidates: [card(1, { basePrice: 60_000, salePrice: 45_000 }), card(2)],
  })!;
  const all = new Set(b.lines.map((l) => l.key));

  it('chọn một phần: đếm và cộng đúng các dòng đã chọn', () => {
    const picked = new Set(['v0', 'v1']);
    expect(frequentlyBoughtSummary(b.lines, picked)).toEqual({
      count: 2,
      bundleTotal: 145_000,
      bundleOriginalTotal: 160_000,
      bundleSavings: 15_000,
    });
  });

  it('bỏ chọn hết: tổng 0', () => {
    expect(frequentlyBoughtSummary(b.lines, new Set())).toEqual({
      count: 0,
      bundleTotal: 0,
      bundleOriginalTotal: 0,
      bundleSavings: 0,
    });
  });

  it('chọn hết khớp tổng của bộ', () => {
    const { lines, ...totals } = b;
    expect(lines).toHaveLength(3);
    expect(frequentlyBoughtSummary(b.lines, all)).toEqual(totals);
  });

  it('giá gạch thấp hơn giá khách trả (dữ liệu lạ) không cho ra số tiết kiệm âm', () => {
    const odd = [{ ...b.lines[0]!, price: 100_000, compareAt: 80_000 }];
    expect(frequentlyBoughtSummary(odd, new Set(['v0']))).toMatchObject({ bundleSavings: 0 });
  });
});

describe('pickFbtPartners', () => {
  it('chọn cùng các món bổ trợ như bộ gợi ý, không cần biết phân loại khách đang chọn', () => {
    const cs = [card(0), card(1), card(2, { inStock: false }), card(3), card(4)];
    const partners = pickFbtPartners({
      now: NOW,
      currentProductId: 'p0',
      candidates: cs,
      cartProductIds: new Set(['p3']),
    });
    expect(partners.map((l) => l.productId)).toEqual(['p1', 'p4']);
    const bundle = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: cs,
      cartProductIds: new Set(['p3']),
    })!;
    expect(bundle.lines.slice(1)).toEqual(partners);
  });

  it('bộ dựng từ partners đã chọn sẵn dùng đúng chúng', () => {
    const partners = pickFbtPartners({
      now: NOW,
      currentProductId: 'p0',
      candidates: [card(1), card(2)],
    });
    const bundle = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [],
      partners,
    })!;
    expect(bundle.lines.map((l) => l.productId)).toEqual(['p0', 'p1', 'p2']);
  });

  it('không ứng viên hợp lệ thì rỗng', () => {
    expect(pickFbtPartners({ now: NOW, currentProductId: 'p0', candidates: [card(0)] })).toEqual(
      [],
    );
  });

  it('currentFulfiller: chỉ giữ món cùng kiện (Sống xanh với Tubu, Thực phẩm/Hoa với đúng gian hàng đó); bỏ trống thì không lọc', () => {
    const shop = (name: string) =>
      ({
        fulfiller: { kind: 'MERCHANT', name, shippingFee: 25_000, freeShipFrom: 200_000 },
      }) as Partial<ProductCard>;
    const deli = shop('Chợ Deli');
    const hoa = shop('Tiệm Hoa');
    const cs = [card(1), card(2, deli), card(3, hoa), card(4, deli), card(5), card(6, hoa)];
    const ids = (currentFulfiller?: Parameters<typeof pickFbtPartners>[0]['currentFulfiller']) =>
      pickFbtPartners({ now: NOW, currentProductId: 'p0', candidates: cs, currentFulfiller }).map(
        (l) => l.productId,
      );
    expect(ids({ kind: 'TUBU', name: 'Tubu Tree' })).toEqual(['p1', 'p5']);
    expect(ids(null)).toEqual(['p1', 'p5']);
    expect(ids({ kind: 'MERCHANT', name: 'Chợ Deli' })).toEqual(['p2', 'p4']);
    expect(ids({ kind: 'MERCHANT', name: 'Tiệm Hoa' })).toEqual(['p3', 'p6']);
    expect(ids({ kind: 'UNAVAILABLE', name: 'Tiệm Hoa' })).toEqual([]);
    expect(ids()).toEqual(['p1', 'p2', 'p3']);
  });

  it('anchorPrice: bỏ món đắt hơn trần món kèm, giữ thứ tự; trần xét theo giá thường, không theo Giờ vàng', () => {
    const cs = [
      card(1, { basePrice: 90_000 }),
      card(2, { basePrice: 61_000 }),
      card(3, { basePrice: 60_000 }),
      card(4, { basePrice: 150_000 }),
      card(5, { basePrice: 20_000 }),
    ];
    const ids = (anchorPrice?: number, flash: FlashPriceItem[] = []) =>
      pickFbtPartners({ now: NOW, currentProductId: 'p0', candidates: cs, anchorPrice, flash }).map(
        (l) => l.productId,
      );
    // Món 50k: trần là sàn 60k.
    expect(ids(50_000)).toEqual(['p3', 'p5']);
    // Món 150k: trần 90k.
    expect(ids(150_000)).toEqual(['p1', 'p2', 'p3']);
    // Món 1 triệu: trần chạm trần món nhỏ của Giỏ (120k), món 150k vẫn bị bỏ.
    expect(ids(1_000_000)).toEqual(['p1', 'p2', 'p3']);
    expect(ids(1_000_000).includes('p4')).toBe(false);
    // Trần xét theo giá thường: món 150k đang Giờ vàng 55k vẫn bị bỏ, để ô không biến mất giữa chừng khi Giờ vàng hết.
    expect(ids(50_000, [flashOn(4, 55_000)])).toEqual(['p3', 'p5']);
    // Món dưới trần đang Giờ vàng vẫn vào, ghi giá Giờ vàng.
    expect(
      pickFbtPartners({ now: NOW, currentProductId: 'p0', candidates: cs, anchorPrice: 50_000, flash: [flashOn(3, 30_000)] }).find(
        (l) => l.productId === 'p3',
      )?.price,
    ).toBe(30_000);
    // Không giá neo: không trần.
    expect(ids()).toEqual(['p1', 'p2', 'p3']);
    expect(ids(0)).toEqual(['p1', 'p2', 'p3']);
  });
});

describe('fbtAnchorPrice', () => {
  it('giá bán cao nhất trong các phân loại, sale thắng khi dương; không có phân loại thì 0', () => {
    expect(
      fbtAnchorPrice([
        { retailPrice: 100_000, salePrice: 80_000 },
        { retailPrice: 90_000, salePrice: null },
        { retailPrice: 200_000, salePrice: 0 },
      ]),
    ).toBe(200_000);
    expect(fbtAnchorPrice([{ retailPrice: 100_000, salePrice: 80_000 }])).toBe(80_000);
    expect(fbtAnchorPrice([])).toBe(0);
    expect(fbtAnchorPrice(undefined)).toBe(0);
  });
});

describe('smartAddonPriceCap và addonKien', () => {
  it('trần = 60% giá món, sàn 60k, trần 120k', () => {
    expect(smartAddonPriceCap(10_000)).toBe(SMART_ADDON_CAP_FLOOR);
    expect(smartAddonPriceCap(100_000)).toBe(60_000);
    expect(smartAddonPriceCap(150_000)).toBe(90_000);
    expect(smartAddonPriceCap(5_000_000)).toBe(120_000);
    expect(smartAddonPriceCap(Number.NaN)).toBe(SMART_ADDON_CAP_FLOOR);
  });
  it('khoá kiện: Tubu, gian hàng theo tên, gian hàng nghỉ hay thiếu tên thì null', () => {
    expect(addonKien(undefined)).toBe('TUBU');
    expect(addonKien({ kind: 'TUBU', name: 'Tubu Tree' })).toBe('TUBU');
    expect(addonKien({ kind: 'MERCHANT', name: 'Tiệm Hoa' })).toBe('M:Tiệm Hoa');
    expect(addonKien({ kind: 'MERCHANT', name: '' })).toBeNull();
    expect(addonKien({ kind: 'UNAVAILABLE', name: 'Tiệm Hoa' })).toBeNull();
  });
});

describe('smartAddonItems và smartAddonTitle', () => {
  it('ô của hàng là các món kèm, không có món đang xem', () => {
    const b = buildFrequentlyBoughtBundle({ now: NOW, current: current(), candidates: [card(1), card(2)] });
    expect(smartAddonItems(b).map((l) => l.productId)).toEqual(['p1', 'p2']);
    expect(smartAddonItems(null)).toEqual([]);
  });
  it('"Mua kèm tiết kiệm" chỉ khi một món kèm đang giảm giá thật; món đang xem giảm giá không tính', () => {
    const plain = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current({ compareAt: 150_000 }),
      candidates: [card(1), card(2)],
    })!;
    expect(smartAddonTitle(plain.lines)).toBe('Thường mua kèm');
    const sale = buildFrequentlyBoughtBundle({
      now: NOW,
      current: current(),
      candidates: [card(1), card(2, { basePrice: 60_000, salePrice: 45_000 })],
    })!;
    expect(smartAddonTitle(smartAddonItems(sale))).toBe('Mua kèm tiết kiệm');
  });
});

describe('smartAddonFreeship', () => {
  const line = (key: string, price: number, isCurrent = false) => ({
    key,
    productId: key,
    slug: key,
    variationId: key,
    name: key,
    thumbnail: null,
    price,
    compareAt: null,
    isCurrent,
  });
  // Món đang xem 100k, ba món kèm 50k / 55k / 60k.
  const lines = [line('cur', 100_000, true), line('a', 50_000), line('b', 55_000), line('c', 60_000)];
  const cart = (
    total: number,
    over: { stock?: number; kind?: string; name?: string; variationId?: string } = {},
  ) => [
    {
      variationId: over.variationId ?? 'x',
      total,
      stock: over.stock ?? 5,
      fulfiller: { kind: over.kind ?? 'TUBU', name: over.name },
    },
  ];
  const say = (p: Partial<Parameters<typeof smartAddonFreeship>[0]>) =>
    smartAddonFreeship({ lines, cartLines: [], threshold: 199_000, ...p });

  it('giỏ 50k + món đang xem 100k còn thiếu 49k: ô nào cũng bù đủ', () => {
    expect(say({ cartLines: cart(50_000) })).toBe('Mua kèm 1 món là được miễn phí giao');
  });
  it('có ô không bù đủ (khách chạm ô 25k vẫn thiếu): im lặng, không hứa sai', () => {
    const mixed = [line('cur', 100_000, true), line('a', 25_000), line('b', 55_000)];
    expect(say({ lines: mixed, cartLines: cart(50_000) })).toBeNull();
  });
  it('còn thiếu nhiều hơn món kèm đắt nhất: im lặng', () => {
    expect(say({})).toBeNull();
  });
  it('món đang xem đã trong giỏ thì không cộng lần nữa', () => {
    expect(say({ cartLines: cart(150_000, { variationId: 'cur' }) })).toBe(
      'Mua kèm 1 món là được miễn phí giao',
    );
    expect(say({ cartLines: cart(100_000, { variationId: 'cur' }) })).toBeNull();
  });
  it('món đang xem tự đủ mốc, giỏ đã đủ, hay máy chủ báo đã miễn phí: im lặng', () => {
    expect(say({ cartLines: cart(120_000) })).toBeNull();
    expect(say({ cartLines: cart(199_000) })).toBeNull();
    expect(say({ cartLines: cart(50_000), serverFree: true })).toBeNull();
  });
  it('dòng giỏ hết hàng hoặc khác kiện không cộng', () => {
    expect(say({ cartLines: cart(500_000, { stock: 0 }) })).toBeNull();
    expect(say({ cartLines: cart(50_000, { kind: 'MERCHANT', name: 'Tiệm Hoa' }) })).toBeNull();
  });
  it('kiện gian hàng: dùng mốc của gian hàng và chỉ cộng dòng cùng gian hàng', () => {
    const hoa = { kind: 'MERCHANT' as const, name: 'Tiệm Hoa', freeShipFrom: 180_000 };
    expect(
      say({ currentFulfiller: hoa, cartLines: cart(30_000, { kind: 'MERCHANT', name: 'Tiệm Hoa' }) }),
    ).toBe('Mua kèm 1 món là được miễn phí giao');
    expect(say({ currentFulfiller: hoa, cartLines: cart(30_000) })).toBeNull();
    expect(say({ currentFulfiller: { ...hoa, freeShipFrom: null }, cartLines: [] })).toBeNull();
    // Máy chủ báo giỏ miễn phí giao là nói về phần Tubu: không làm im kiện gian hàng.
    expect(
      say({
        currentFulfiller: hoa,
        serverFree: true,
        cartLines: cart(30_000, { kind: 'MERCHANT', name: 'Tiệm Hoa' }),
      }),
    ).toBe('Mua kèm 1 món là được miễn phí giao');
  });
  it.each([
    ['chưa biết giỏ', { cartLines: null }],
    ['chưa biết ngưỡng', { threshold: undefined }],
    ['ngưỡng 0 (mọi đơn miễn phí)', { threshold: 0 }],
    ['gian hàng đang nghỉ', { currentFulfiller: { kind: 'UNAVAILABLE' as const, name: 'x', freeShipFrom: 1 } }],
    ['không có món đang xem', { lines: lines.slice(1) }],
  ])('im lặng khi %s', (_name, over) => {
    expect(say({ cartLines: cart(50_000), ...over })).toBeNull();
  });
});

