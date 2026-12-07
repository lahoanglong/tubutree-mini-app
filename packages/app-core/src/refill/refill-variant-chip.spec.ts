import { describe, expect, it } from 'vitest';
import type { RefillOfferDTO } from './refill-api';
import { refillFirstOn, refillVariantUiOn, wasteCollectGuideOn, wasteSimplePickOn } from './refill-api';
import { pdpRefillOffer, refillCardView, REFILL_SAVING_COPY_MAX } from './refill-saving';
import { packFlashLine, packFlashPriceFor, pdpRefillVariantChip, refillBottleOfVariation } from './refill-variant-chip';

const offer = (over: Partial<RefillOfferDTO> = {}): RefillOfferDTO => ({
  productId: 'p-refill',
  slug: 'refill-nuoc-rua-chen-fuwa3e-10l-69f244',
  name: 'Túi Refill Nước rửa chén Fuwa3e 10L',
  thumbnail: null,
  variationId: 'v-refill',
  price: 890_000,
  compareAt: null,
  sizeLabel: '10L',
  inStock: true,
  tubu: true,
  ...over,
});
const bottle = { name: 'Nước rửa chén Fuwa3e 500ml', price: 68_000 };

describe('pdpRefillVariantChip (chip Refill chung hàng chọn Loại, W301/R1)', () => {
  it('có cặp và gói còn hàng: nhãn, gói, phân loại để mua, giá gói, dòng tiết kiệm', () => {
    expect(pdpRefillVariantChip(bottle, offer())).toEqual({
      label: 'Can Refill 10L',
      pack: 'can',
      slug: 'refill-nuoc-rua-chen-fuwa3e-10l-69f244',
      productId: 'p-refill',
      variationId: 'v-refill',
      name: 'Túi Refill Nước rửa chén Fuwa3e 10L',
      price: 890_000,
      saveLine: 'Tiết kiệm 470.000đ so với chai cùng lượng',
      comparison: { savedVnd: 470_000, savedPct: 34, bottlesReplaced: 20 },
      addAria: 'Thêm Túi Refill Nước rửa chén Fuwa3e 10L vào giỏ, 890.000đ',
      view: pdpRefillOffer(bottle, offer()),
    });
  });

  it('gói tên "Can": nhãn "Can Refill …", không nói túi', () => {
    const c = pdpRefillVariantChip(bottle, offer({ name: 'Can Refill Nước rửa chén Fuwa3e 10L' }));
    expect(c?.label).toBe('Can Refill 10L');
    expect(c?.pack).toBe('can');
    expect(pdpRefillVariantChip(bottle, offer({ name: 'Túi Refill nước rửa chén Candy 10L' }))?.label).toBe('Túi Refill 10L');
  });

  it('không ghi lượng khi tên gói không có lượng', () => {
    expect(pdpRefillVariantChip(bottle, offer({ sizeLabel: null, name: 'Refill Nước rửa chén Fuwa3e' }))?.label).toBe('Túi Refill');
  });

  it('không có cặp → null', () => {
    expect(pdpRefillVariantChip(bottle, null)).toBeNull();
    expect(pdpRefillVariantChip(bottle, undefined)).toBeNull();
  });

  it('gói hết hàng → null (không chip)', () => {
    expect(pdpRefillVariantChip(bottle, offer({ inStock: false }))).toBeNull();
  });

  it('chai đang Giờ vàng: vẫn có chip nhưng không có dòng tiết kiệm (giá chai tạm thời, như giỏ không mời đổi dòng Giờ vàng)', () => {
    const c = pdpRefillVariantChip(bottle, offer(), { flash: true });
    expect(c).not.toBeNull();
    expect(c?.saveLine).toBeNull();
    expect(c?.comparison).toBeNull();
  });

  it('gói đang Giờ vàng: giá chip là giá Giờ vàng, không có dòng tiết kiệm dựa trên giá tạm thời', () => {
    const c = pdpRefillVariantChip(bottle, offer(), { packFlashPrice: 690_000 });
    expect(c?.price).toBe(690_000);
    expect(c?.saveLine).toBeNull();
  });

  it('không đọc được lượng của chai (không so được): có chip, không có dòng tiết kiệm', () => {
    const c = pdpRefillVariantChip({ name: 'Nước rửa chén Fuwa3e', price: 68_000 }, offer());
    expect(c).not.toBeNull();
    expect(c?.saveLine).toBeNull();
  });

  it('gói nhỏ hơn một chai: có chip, không so tiết kiệm với nửa chai', () => {
    const c = pdpRefillVariantChip({ name: 'Nước giặt 1L', price: 100_000 }, offer({ name: 'Refill Nước giặt 500ml', sizeLabel: '500ml', price: 40_000 }));
    expect(c?.label).toBe('Túi Refill 500ml');
    expect(c?.saveLine).toBeNull();
  });

  it('số tiền và % khớp pdpRefillOffer.comparison cho cùng đầu vào (một nguồn công thức)', () => {
    const cases: Array<[typeof bottle, RefillOfferDTO, { flash?: boolean; packFlashPrice?: number | null }?]> = [
      [bottle, offer()],
      [{ name: 'Nước giặt 3L', price: 250_000 }, offer({ name: 'Refill Nước giặt 10L', sizeLabel: '10L', price: 700_000 })],
      [bottle, offer(), { flash: true }],
      [bottle, offer(), { packFlashPrice: 500_000 }],
      [{ name: 'Nước giặt 1L', price: 100_000 }, offer({ name: 'Refill Nước giặt 500ml', sizeLabel: '500ml', price: 40_000 })],
    ];
    for (const [b, o, opts] of cases) {
      const base = pdpRefillOffer(b, o, opts)!;
      // Chip nhận giá Giờ vàng đã tính theo suất nên khớp thẻ ở giá đó.
      const view = refillCardView(base, base.atFlash ? (opts?.packFlashPrice ?? null) : null);
      const chip = pdpRefillVariantChip(b, o, opts);
      expect(chip?.comparison).toEqual(view?.comparison);
      expect(chip?.price).toBe(view?.price);
      expect(chip?.variationId).toBe(view?.variationId);
    }
  });

  it('chữ không vượt trần độ dài đã đặt cho chip', () => {
    const c = pdpRefillVariantChip(bottle, offer({ name: 'Can Refill Nước rửa chén Fuwa3e 10L', sizeLabel: '10L' }))!;
    expect(c.label.length).toBeLessThanOrEqual(REFILL_SAVING_COPY_MAX.variantLabel);
    expect(c.saveLine!.length).toBeLessThanOrEqual(REFILL_SAVING_COPY_MAX.variantSaveLine);
  });
});

describe('so theo PHÂN LOẠI ĐANG CHỌN (chai nhiều phân loại)', () => {
  const variations = [
    { name: '500ml', retailPrice: 68_000, salePrice: null },
    { name: '1L', retailPrice: 120_000, salePrice: null },
    { name: '250ml', retailPrice: 40_000, salePrice: 35_000 },
  ];
  const productName = 'Nước rửa chén Fuwa3e';
  const chipFor = (i: number, opts?: { flash?: boolean; packFlashPrice?: number | null }) =>
    pdpRefillVariantChip(refillBottleOfVariation(productName, variations[i], 68_000), offer(), opts);

  it('đổi phân loại thì số tiết kiệm đổi đúng: 500ml 68.000đ → 470.000đ; 1L 120.000đ → 310.000đ', () => {
    expect(chipFor(0)?.comparison).toEqual({ savedVnd: 470_000, savedPct: 34, bottlesReplaced: 20 });
    expect(chipFor(1)?.comparison).toEqual({ savedVnd: 310_000, savedPct: 25, bottlesReplaced: 10 });
    expect(chipFor(0)?.saveLine).toBe('Tiết kiệm 470.000đ so với chai cùng lượng');
    expect(chipFor(1)?.saveLine).toBe('Tiết kiệm 310.000đ so với chai cùng lượng');
  });

  it('dùng giá đang bán của phân loại (giá giảm thắng giá gốc): 250ml bán 35.000đ → 10L = 40 chai, tiết kiệm 510.000đ', () => {
    expect(chipFor(2)?.comparison).toEqual({ savedVnd: 510_000, savedPct: 36, bottlesReplaced: 40 });
  });

  it('tên phân loại không ghi lượng thì lượng đọc từ tên sản phẩm; không có phân loại thì dùng giá dự phòng', () => {
    expect(refillBottleOfVariation('Nước rửa chén Fuwa3e 500ml', { name: 'Mặc định', retailPrice: 68_000, salePrice: null }, 1)).toEqual({ name: 'Nước rửa chén Fuwa3e 500ml', price: 68_000 });
    expect(refillBottleOfVariation('Nước rửa chén Fuwa3e 500ml', null, 68_000)).toEqual({ name: 'Nước rửa chén Fuwa3e 500ml', price: 68_000 });
  });

  it('phân loại đang chọn không đọc được lượng cả ở tên sản phẩm: có chip, không số tiết kiệm (không đoán)', () => {
    const c = pdpRefillVariantChip(refillBottleOfVariation('Nước rửa chén Fuwa3e', { name: 'Mặc định', retailPrice: 68_000, salePrice: null }, 68_000), offer());
    expect(c).not.toBeNull();
    expect(c?.saveLine).toBeNull();
  });

  it('phân loại là gói nhiều chai ("Combo 2", "Set 3"): không mượn lượng của tên sản phẩm, có chip, không số tiết kiệm', () => {
    for (const name of ['Combo 2', 'Combo 2 chai', 'Set 3']) {
      const c = pdpRefillVariantChip(refillBottleOfVariation('Nước rửa chén Fuwa 500ml', { name, retailPrice: 170_000, salePrice: null }, 170_000), offer({ name: 'Refill Nước rửa chén Fuwa 1L', sizeLabel: '1L', price: 159_000 }));
      expect(c).not.toBeNull();
      expect(c?.saveLine).toBeNull();
    }
  });

  it('Giờ vàng ở chai (cờ flash) hay ở gói (giá Giờ vàng): không nêu số, ở mọi phân loại', () => {
    for (const i of [0, 1, 2]) {
      expect(chipFor(i, { flash: true })?.saveLine).toBeNull();
      expect(chipFor(i, { packFlashPrice: 600_000 })?.saveLine).toBeNull();
    }
  });
});

describe('refillVariantUiOn (cờ catalog.refill_variant_ui_enabled)', () => {
  it('chỉ đúng boolean true mới bật', () => {
    expect(refillVariantUiOn({ refillVariantUiEnabled: true })).toBe(true);
    for (const v of [false, 'true', 1, null, undefined, 'yes']) expect(refillVariantUiOn({ refillVariantUiEnabled: v })).toBe(false);
  });

  it('API cũ không trả khoá, hoặc chưa có cấu hình: tắt', () => {
    expect(refillVariantUiOn({})).toBe(false);
    expect(refillVariantUiOn({ refillFirstEnabled: true })).toBe(false);
    expect(refillVariantUiOn(null)).toBe(false);
    expect(refillVariantUiOn(undefined)).toBe(false);
  });

  it('độc lập với cờ cặp Refill (chip cần cả hai: caller kiểm cả hai)', () => {
    expect(refillFirstOn({ refillVariantUiEnabled: true })).toBe(false);
    expect(refillVariantUiOn({ refillFirstEnabled: true })).toBe(false);
  });
});

describe('cờ Đổi rác dùng chung (TB-08): wasteCollectGuideOn, wasteSimplePickOn', () => {
  it('chỉ đúng boolean true mới bật, mỗi cờ độc lập; thiếu khoá thì tắt', () => {
    expect(wasteCollectGuideOn({ wasteCollectGuideEnabled: true })).toBe(true);
    expect(wasteSimplePickOn({ wasteSimplePickEnabled: true })).toBe(true);
    expect(wasteCollectGuideOn({ wasteSimplePickEnabled: true })).toBe(false);
    expect(wasteSimplePickOn({ wasteCollectGuideEnabled: true })).toBe(false);
    for (const v of [false, 'true', 1, null, undefined]) {
      expect(wasteCollectGuideOn({ wasteCollectGuideEnabled: v })).toBe(false);
      expect(wasteSimplePickOn({ wasteSimplePickEnabled: v })).toBe(false);
    }
    expect(wasteCollectGuideOn({})).toBe(false);
    expect(wasteSimplePickOn(null)).toBe(false);
  });
});

describe('packFlashPriceFor: giá Giờ vàng của gói theo suất còn lại của khách (W353b)', () => {
  const pack = { variationId: 'v-refill', price: 890_000 };
  const item = (over: Record<string, unknown> = {}) => ({ productSlug: 'refill', variationId: 'v-refill', flashPrice: 700_000, retailPrice: 890_000, quota: 10, soldCount: 1, perUserLimit: 2, ...over });

  it('không có suất cho phân loại gói: null (giá thường)', () => {
    expect(packFlashPriceFor(pack, [])).toBeNull();
    expect(packFlashPriceFor(pack, [item({ variationId: 'khac' })])).toBeNull();
  });
  it('suất đang chạy, chưa biết suất cá nhân (khách chưa đăng nhập, API chưa trả): giá Giờ vàng', () => {
    expect(packFlashPriceFor(pack, [item()])).toBe(700_000);
    expect(packFlashPriceFor(pack, [item()], 0)).toBe(700_000);
  });
  it('khách còn suất (perUserLeft ≥ 1) và giỏ chưa có gói: giá Giờ vàng', () => {
    expect(packFlashPriceFor(pack, [item({ perUserLeft: 2 })])).toBe(700_000);
    expect(packFlashPriceFor(pack, [item({ perUserLeft: 1 })])).toBe(700_000);
  });
  it('khách ĐÃ HẾT suất (perUserLeft 0): null, giá thường như máy chủ tính', () => {
    expect(packFlashPriceFor(pack, [item({ perUserLeft: 0 })])).toBeNull();
  });
  it('dòng giỏ của gói vượt suất (inCart + 1 > suất): cả dòng giá thường; còn trong suất thì vẫn Giờ vàng', () => {
    expect(packFlashPriceFor(pack, [item({ perUserLeft: 2 })], 2)).toBeNull();
    expect(packFlashPriceFor(pack, [item({ perUserLimit: 5, perUserLeft: 3 })], 2)).toBe(700_000);
    expect(packFlashPriceFor(pack, [item({ perUserLimit: 5, perUserLeft: 2 })], 2)).toBeNull();
    expect(packFlashPriceFor(pack, [item({ perUserLimit: 2 })], 2)).toBeNull();
  });
  it('đợt đã quá hạn: null; giá Giờ vàng không thấp hơn giá đang bán: null (không có gì để giảm)', () => {
    expect(packFlashPriceFor(pack, [item({ endAt: new Date(Date.now() - 1000).toISOString() })])).toBeNull();
    expect(packFlashPriceFor(pack, [item({ flashPrice: 890_000 })])).toBeNull();
    expect(packFlashPriceFor(pack, [item({ flashPrice: 950_000 })])).toBeNull();
  });
});

describe('packFlashLine: tiền giỏ tăng thật khi thêm một gói (W353b)', () => {
  const pack = { variationId: 'v-refill', price: 890_000 };
  const item = (over: Record<string, unknown> = {}) => ({ productSlug: 'refill', variationId: 'v-refill', flashPrice: 700_000, retailPrice: 890_000, quota: 10, soldCount: 1, perUserLimit: 2, ...over });

  it('không Giờ vàng: tổng = giá thường, không câu báo', () => {
    expect(packFlashLine(pack, [])).toEqual({ price: null, total: 890_000, note: null });
  });
  it('trong suất, giỏ chưa có gói: tổng = giá Giờ vàng, không câu báo', () => {
    expect(packFlashLine(pack, [item()])).toEqual({ price: 700_000, total: 700_000, note: null });
    expect(packFlashLine(pack, [item()], 1)).toMatchObject({ price: 700_000, total: 700_000 });
  });
  it('thêm gói thứ (suất+1): cả dòng giá thường, giỏ tăng 3×890.000 − 2×700.000 = 1.270.000đ, có câu báo', () => {
    const line = packFlashLine(pack, [item()], 2);
    expect(line.price).toBeNull();
    expect(line.total).toBe(1_270_000);
    expect(line.note).toBeTruthy();
  });
  it('hết suất (perUserLeft 0): tổng = giá thường, có câu báo hết suất; giỏ đã vượt suất từ trước thì phần tăng đúng bằng giá thường', () => {
    const spent = packFlashLine(pack, [item({ perUserLeft: 0 })]);
    expect(spent).toMatchObject({ price: null, total: 890_000 });
    expect(spent.note).toBeTruthy();
    expect(packFlashLine(pack, [item({ perUserLeft: 1 })], 3).total).toBe(890_000);
  });
});
