import { NotFoundException } from '@nestjs/common';
import { BundlesService } from './bundles.service';
import { bundleLiveWhere } from './bundle-read';

const NOW = new Date('2026-11-05T05:00:00Z');
const card = (id: string, o: Record<string, unknown> = {}) => ({
  id,
  slug: `sp-${id}`,
  brand: 'Tubu',
  name: `SP ${id}`,
  thumbnail: null,
  basePrice: 50_000,
  salePrice: null,
  repVariationId: `v-${id}`,
  isFeatured: false,
  inStock: true,
  ...o,
});
const item = (productId: string, o: Record<string, unknown> = {}) => ({
  productId,
  variationId: null,
  addonPrice: null,
  refPrice: null,
  maxQty: 1,
  sortOrder: 0,
  product: { storefrontId: null },
  ...o,
});
const row = (o: Record<string, unknown> = {}) => ({
  id: 'b1',
  kind: 'BUNDLE_PCT',
  title: 'Bộ đôi',
  pct: 10,
  anchorProductId: null,
  anchorProduct: null,
  endAt: new Date('2026-11-30T00:00:00Z'),
  items: [item('p1'), item('p2')],
  ...o,
});

type FlashRow = { variationId: string; productId: string; soldCount?: number; quota?: number; flashPrice?: number; salePrice?: number | null };
const pin = (id: string, productId: string, o: Record<string, unknown> = {}) => ({ id, productId, retailPrice: 50_000, salePrice: null, stock: 5, ...o });

function setup(
  o: { rows?: unknown[]; cards?: ReturnType<typeof card>[]; product?: unknown; variations?: unknown[]; maxPct?: number; flash?: FlashRow[] } = {},
) {
  const prisma = {
    product: { findFirst: jest.fn().mockResolvedValue(o.product === undefined ? { id: 'p1', storefrontId: null, variations: [{ id: 'v-p1' }] } : o.product) },
    bundle: { findMany: jest.fn().mockResolvedValue(o.rows ?? [row()]) },
    variation: { findMany: jest.fn().mockResolvedValue(o.variations ?? []) },
    flashSaleItem: {
      findMany: jest
        .fn()
        .mockResolvedValue((o.flash ?? []).map((f) => ({ variationId: f.variationId, flashPrice: f.flashPrice ?? 50_000, soldCount: f.soldCount ?? 0, quota: f.quota ?? 10, variation: { productId: f.productId, salePrice: f.salePrice ?? null, retailPrice: 100_000 } }))),
    },
  };
  const catalog = { cardsByIds: jest.fn().mockResolvedValue(o.cards ?? [card('p1'), card('p2')]) };
  const config = { get: jest.fn().mockImplementation(async (_k: string, fb: unknown) => o.maxPct ?? fb) };
  return { svc: new BundlesService(prisma as never, catalog as never, config as never), prisma, catalog };
}

describe('BundlesService.forProduct', () => {
  it('chỉ đọc bộ đang chạy có sản phẩm này (món của bộ hoặc sản phẩm chính)', async () => {
    const { svc, prisma } = setup();
    await svc.forProduct('sp-p1', NOW);
    const where = prisma.bundle.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject(bundleLiveWhere(NOW));
    expect(where.OR).toEqual([{ items: { some: { productId: 'p1' } } }, { anchorProductId: 'p1' }]);
  });

  it('combo: đủ món kèm thẻ, giá, hạn; % kẹp theo bundle.max_pct', async () => {
    const { svc } = setup({ rows: [row({ pct: 90 })], maxPct: 25 });
    const out = await svc.forProduct('sp-p1', NOW);
    expect(out.addons).toEqual([]);
    expect(out.combos).toHaveLength(1);
    const c = out.combos[0]!;
    expect(c).toMatchObject({ id: 'b1', kind: 'BUNDLE_PCT', title: 'Bộ đôi', pct: 25, endAt: '2026-11-30T00:00:00.000Z', anchorProductId: null });
    expect(c.items.map((i) => [i.productId, i.variationId, i.inStock, i.maxQty, i.addonPrice])).toEqual([
      ['p1', 'v-p1', true, 1, null],
      ['p2', 'v-p2', true, 1, null],
    ]);
    expect(c.items[0]!.product).toMatchObject({ id: 'p1', basePrice: 50_000 });
  });

  it('bộ có món thuộc gian hàng đối tác bị bỏ cả bộ', async () => {
    const partner = row({ items: [item('p1'), item('p2', { product: { storefrontId: 'sf1' } })] });
    expect((await setup({ rows: [partner] }).svc.forProduct('sp-p1', NOW)).combos).toEqual([]);
  });

  it('món bị ẩn khỏi catalog công khai (cardsByIds không trả) thì bỏ cả bộ, không quảng cáo bộ không đủ', async () => {
    const { svc } = setup({ cards: [card('p1')] });
    expect((await svc.forProduct('sp-p1', NOW)).combos).toEqual([]);
  });

  it('món hết hàng: bộ vẫn hiện nhưng inStock=false để thẻ báo "Combo tạm hết"', async () => {
    const { svc } = setup({ cards: [card('p1'), card('p2', { inStock: false })] });
    const c = (await svc.forProduct('sp-p1', NOW)).combos[0]!;
    expect(c.items.map((i) => i.inStock)).toEqual([true, false]);
  });

  it('món ghim phân loại: giá và tồn lấy từ đúng phân loại ghim; phân loại ghim đã tắt thì bỏ cả bộ', async () => {
    const pinned = row({ items: [item('p1'), item('p2', { variationId: 'v2b' })] });
    const ok = setup({ rows: [pinned], variations: [{ id: 'v2b', productId: 'p2', retailPrice: 70_000, salePrice: 65_000, stock: 0 }] });
    const c = (await ok.svc.forProduct('sp-p1', NOW)).combos[0]!;
    expect(c.items[1]).toMatchObject({ variationId: 'v2b', inStock: false });
    expect(c.items[1]!.product).toMatchObject({ basePrice: 70_000, salePrice: 65_000, repVariationId: 'v2b' });
    expect((await setup({ rows: [pinned], variations: [] }).svc.forProduct('sp-p1', NOW)).combos).toEqual([]);
    expect(ok.prisma.variation.findMany.mock.calls[0][0].where).toMatchObject({ id: { in: ['v2b'] }, isActive: true });
  });

  it('chỉ bộ có từ hai sản phẩm khác nhau mới là combo', async () => {
    const one = row({ items: [item('p1')] });
    expect((await setup({ rows: [one] }).svc.forProduct('sp-p1', NOW)).combos).toEqual([]);
  });

  it('ADDON chỉ hiện ở sản phẩm chính; món kèm thiếu giá kèm thì bỏ bộ; ở trang của món kèm không hiện', async () => {
    const addon = row({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items: [item('p2', { refPrice: 50_000, addonPrice: 39_000, maxQty: 2, variationId: 'v2a' })] });
    const onAnchor = await setup({ rows: [addon], variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p1', NOW);
    expect(onAnchor.combos).toEqual([]);
    expect(onAnchor.addons).toHaveLength(1);
    expect(onAnchor.addons[0]!).toMatchObject({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1' });
    expect(onAnchor.addons[0]!.items[0]).toMatchObject({ productId: 'p2', variationId: 'v2a', addonPrice: 39_000, maxQty: 2 });

    const onSide = await setup({ rows: [addon], product: { id: 'p2', storefrontId: null, variations: [{ id: 'v-p2' }] }, cards: [card('p1'), card('p2')], variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p2', NOW);
    expect(onSide.addons).toEqual([]);

    const noPrice = row({ ...addon, items: [item('p2', { variationId: 'v2a' })] });
    expect((await setup({ rows: [noPrice], variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p1', NOW)).addons).toEqual([]);
  });

  it('sản phẩm chính hết hàng: không hiện Mua kèm (không bỏ món chính vào giỏ được), combo vẫn hiện', async () => {
    const addon = row({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items: [item('p2', { refPrice: 50_000, addonPrice: 39_000, variationId: 'v2a' })] });
    const soldOut = { id: 'p1', storefrontId: null, variations: [] };
    const out = await setup({ rows: [addon, row({ id: 'c1' })], product: soldOut, variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p1', NOW);
    expect(out.addons).toEqual([]);
    expect(out.combos.map((c) => c.id)).toEqual(['c1']);
    const ok = await setup({ rows: [addon], variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p1', NOW);
    expect(ok.addons).toHaveLength(1);
  });

  describe('addonsSoldOut: khách đang xem phải phân biệt "sản phẩm chính vừa hết" với "bộ đã kết thúc"', () => {
    const addon = row({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items: [item('p2', { refPrice: 50_000, addonPrice: 39_000, variationId: 'v2a' })] });
    const soldOut = { id: 'p1', storefrontId: null, variations: [] };

    it('sản phẩm chính hết hàng và có bộ Mua kèm đang chạy → addons rỗng kèm addonsSoldOut: true', async () => {
      const out = await setup({ rows: [addon], product: soldOut, variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p1', NOW);
      expect(out).toEqual({ combos: [], addons: [], addonsSoldOut: true });
    });

    it('còn hàng → không có khoá addonsSoldOut', async () => {
      const out = await setup({ rows: [addon], variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p1', NOW);
      expect('addonsSoldOut' in out).toBe(false);
    });

    it('hết hàng nhưng không có bộ Mua kèm nào hiện được (không bộ, hoặc món kèm không còn giảm) → không có khoá', async () => {
      expect('addonsSoldOut' in (await setup({ rows: [row({ id: 'c1' })], product: soldOut }).svc.forProduct('sp-p1', NOW))).toBe(false);
      const noDeal = row({ ...addon, items: [item('p2', { refPrice: null, addonPrice: 39_000, variationId: 'v2a' })] });
      expect('addonsSoldOut' in (await setup({ rows: [noDeal], product: soldOut, variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p1', NOW))).toBe(false);
    });
  });

  it('tồn của sản phẩm chính đọc theo phân loại đang bán còn tồn (cùng điều kiện với thẻ sản phẩm)', async () => {
    const t = setup();
    await t.svc.forProduct('sp-p1', NOW);
    const arg = t.prisma.product.findFirst.mock.calls[0]![0] as { select: { variations: unknown } };
    expect(arg.select.variations).toMatchObject({ where: { isActive: true, stock: { gt: 0 } } });
  });

  it('ADDON ghi tay không ghim phân loại: không quảng cáo (giỏ không giảm vì giá kèm cố định không hợp nhiều phân loại)', async () => {
    const unpinned = row({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items: [item('p2', { addonPrice: 10_000 })] });
    expect((await setup({ rows: [unpinned] }).svc.forProduct('sp-p1', NOW)).addons).toEqual([]);
  });

  it('ADDON: món có giá kèm không thấp hơn giá đang bán bị bỏ (không quảng cáo deal không giảm được); hết món thì bỏ bộ', async () => {
    const mk = (extra: unknown[]) =>
      row({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items: extra });
    const mixed = mk([item('p2', { refPrice: 50_000, addonPrice: 50_000, variationId: 'v2a' }), item('p3', { refPrice: 50_000, addonPrice: 10_000, variationId: 'v3a' })]);
    const cards = [card('p1'), card('p2'), card('p3')];
    const variations = [pin('v2a', 'p2'), pin('v3a', 'p3')];
    const out = await setup({ rows: [mixed], cards, variations }).svc.forProduct('sp-p1', NOW);
    expect(out.addons[0]!.items.map((i) => i.productId)).toEqual(['p3']);
    const none = mk([item('p2', { refPrice: 50_000, addonPrice: 60_000, variationId: 'v2a' })]);
    expect((await setup({ rows: [none], cards, variations }).svc.forProduct('sp-p1', NOW)).addons).toEqual([]);
  });

  describe('giá mua kèm công khai = giá giỏ tính (cùng addonPayPrice, trần theo giá tham chiếu lúc tạo)', () => {
    const mk = (items: unknown[]) => row({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items });
    const kem = (o: Record<string, unknown> = {}) => item('p2', { variationId: 'v2a', addonPrice: 39_000, refPrice: 50_000, ...o });
    const priced = async (items: unknown[], variation: Record<string, unknown>) =>
      (await setup({ rows: [mk(items)], variations: [pin('v2a', 'p2', variation)] }).svc.forProduct('sp-p1', NOW)).addons[0]?.items[0];

    it('phân loại tăng giá sau khi tạo (50.000đ → 500.000đ): giá kèm hiện đúng giá sau trần, 489.000đ, không phải 39.000đ', async () => {
      expect(await priced([kem()], { retailPrice: 500_000 })).toMatchObject({ variationId: 'v2a', addonPrice: 489_000 });
    });

    it('giá hiện tại đúng giá tham chiếu hoặc thấp hơn: giá kèm giữ 39.000đ', async () => {
      expect(await priced([kem()], { retailPrice: 50_000 })).toMatchObject({ addonPrice: 39_000 });
      expect(await priced([kem()], { retailPrice: 60_000, salePrice: 45_000 })).toMatchObject({ addonPrice: 39_000 });
    });

    it('thiếu giá tham chiếu (dòng ghi tay): giỏ không giảm nên không quảng cáo, hết món thì bỏ cả bộ', async () => {
      expect(await priced([kem({ refPrice: null })], {})).toBeUndefined();
      const twoItems = mk([kem({ refPrice: null }), item('p3', { variationId: 'v3a', addonPrice: 10_000, refPrice: 50_000 })]);
      const out = await setup({ rows: [twoItems], cards: [card('p1'), card('p2'), card('p3')], variations: [pin('v2a', 'p2'), pin('v3a', 'p3')] }).svc.forProduct('sp-p1', NOW);
      expect(out.addons[0]!.items.map((i) => i.productId)).toEqual(['p3']);
    });

    it('giá kèm không thấp hơn giá tham chiếu: không giảm được đồng nào dù giá hiện tại cao, không quảng cáo', async () => {
      expect(await priced([kem({ addonPrice: 50_000 })], { retailPrice: 500_000 })).toBeUndefined();
    });
  });

  it('tối đa 2 combo và 3 bộ mua kèm', async () => {
    const combos = ['c1', 'c2', 'c3'].map((id) => row({ id }));
    expect((await setup({ rows: combos }).svc.forProduct('sp-p1', NOW)).combos.map((c) => c.id)).toEqual(['c1', 'c2']);
    const addons = ['a1', 'a2', 'a3', 'a4'].map((id) =>
      row({ id, kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items: [item('p2', { refPrice: 50_000, addonPrice: 1000, variationId: 'v2a' })] }),
    );
    expect((await setup({ rows: addons, variations: [pin('v2a', 'p2')] }).svc.forProduct('sp-p1', NOW)).addons.map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
  });

  it('sản phẩm không có/không công khai → 404; sản phẩm của gian hàng đối tác → rỗng, không đọc bộ', async () => {
    await expect(setup({ product: null }).svc.forProduct('x', NOW)).rejects.toBeInstanceOf(NotFoundException);
    const partner = setup({ product: { id: 'p1', storefrontId: 'sf1' } });
    expect(await partner.svc.forProduct('sp-p1', NOW)).toEqual({ combos: [], addons: [] });
    expect(partner.prisma.bundle.findMany).not.toHaveBeenCalled();
  });
});

describe('BundlesService: Giờ vàng (giỏ không đưa dòng Giờ vàng vào bundle, nên không quảng cáo bộ mà giỏ sẽ không giảm)', () => {
  const addon = (items: unknown[]) =>
    row({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items });
  const side = item('p2', { refPrice: 50_000, addonPrice: 39_000, variationId: 'v2a' });

  it('sản phẩm chính đang Giờ vàng: không hiện Mua kèm (giỏ không thấy sản phẩm chính nên tính 180.000đ thay vì giá kèm)', async () => {
    const base = { rows: [addon([side])], variations: [pin('v2a', 'p2')] };
    expect((await setup(base).svc.forProduct('sp-p1', NOW)).addons).toHaveLength(1);
    const inFlash = setup({ ...base, flash: [{ variationId: 'v1a', productId: 'p1' }] });
    expect((await inFlash.svc.forProduct('sp-p1', NOW)).addons).toEqual([]);
  });

  it('món kèm đang Giờ vàng: món đó bị bỏ khỏi bộ; hết món thì bỏ bộ', async () => {
    const two = addon([side, item('p3', { refPrice: 50_000, addonPrice: 10_000, variationId: 'v3a' })]);
    const cards = [card('p1'), card('p2'), card('p3')];
    const variations = [pin('v2a', 'p2'), pin('v3a', 'p3')];
    const one = await setup({ rows: [two], cards, variations, flash: [{ variationId: 'v2a', productId: 'p2' }] }).svc.forProduct('sp-p1', NOW);
    expect(one.addons[0]!.items.map((i) => i.productId)).toEqual(['p3']);
    const none = await setup({ rows: [addon([side])], variations, flash: [{ variationId: 'v2a', productId: 'p2' }] }).svc.forProduct('sp-p1', NOW);
    expect(none.addons).toEqual([]);
  });

  it('combo có một món (phân loại sẽ vào giỏ) đang Giờ vàng: bỏ cả combo ở trang sản phẩm lẫn Trang chủ', async () => {
    const ok = setup();
    expect((await ok.svc.forProduct('sp-p1', NOW)).combos).toHaveLength(1);
    expect(await ok.svc.homeCombos(4, NOW)).toHaveLength(1);
    const flash = [{ variationId: 'v-p2', productId: 'p2' }];
    expect((await setup({ flash }).svc.forProduct('sp-p1', NOW)).combos).toEqual([]);
    expect(await setup({ flash }).svc.homeCombos(4, NOW)).toEqual([]);
  });

  it('combo món ghim phân loại: chỉ khi đúng phân loại ghim đang Giờ vàng mới bỏ', async () => {
    const pinned = row({ items: [item('p1'), item('p2', { variationId: 'v2b' })] });
    const variations = [pin('v2b', 'p2')];
    expect((await setup({ rows: [pinned], variations, flash: [{ variationId: 'v-p2', productId: 'p2' }] }).svc.forProduct('sp-p1', NOW)).combos).toHaveLength(1);
    expect((await setup({ rows: [pinned], variations, flash: [{ variationId: 'v2b', productId: 'p2' }] }).svc.forProduct('sp-p1', NOW)).combos).toEqual([]);
  });

  it('giá Giờ vàng không rẻ hơn giá đang bán (giá thường bị hạ sau khi tạo đợt): giỏ tính dòng thường nên bộ vẫn hiện', async () => {
    const { svc } = setup({ flash: [{ variationId: 'v-p2', productId: 'p2', flashPrice: 85_000, salePrice: 79_000 }] });
    const out = await svc.forProduct('sp-p1', NOW);
    expect(out.combos.length).toBeGreaterThan(0);
  });

  it('suất Giờ vàng đã hết (soldCount >= quota): giỏ tính giá thường nên bộ vẫn hiện', async () => {
    const { svc } = setup({ flash: [{ variationId: 'v-p2', productId: 'p2', soldCount: 10, quota: 10 }] });
    expect((await svc.forProduct('sp-p1', NOW)).combos).toHaveLength(1);
  });

  it('tra Giờ vàng theo đúng điều kiện của giỏ: đợt bật và đang trong giờ, phân loại còn bán; gồm cả sản phẩm chính', async () => {
    const { svc, prisma } = setup({ rows: [addon([side])], variations: [pin('v2a', 'p2')] });
    await svc.forProduct('sp-p1', NOW);
    const where = prisma.flashSaleItem.findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      variation: { productId: { in: expect.arrayContaining(['p1', 'p2']) }, isActive: true },
      flashSale: { isActive: true, startAt: { lte: NOW }, endAt: { gt: NOW } },
    });
  });
});

describe('BundlesService.homeCombos', () => {
  it('chỉ combo đang chạy, đủ hàng; bộ có món hết hàng bị bỏ', async () => {
    const { svc, prisma } = setup({ rows: [row({ id: 'ok' }), row({ id: 'out', items: [item('p1'), item('p3')] })], cards: [card('p1'), card('p2'), card('p3', { inStock: false })] });
    const out = await svc.homeCombos(4, NOW);
    expect(out.map((b) => b.id)).toEqual(['ok']);
    expect(prisma.bundle.findMany.mock.calls[0][0].where).toMatchObject({ ...bundleLiveWhere(NOW), kind: 'BUNDLE_PCT' });
  });

  it('C-T-COMBO-SAVING-2: bộ đứng đầu có saving 0 (bị bỏ) không chiếm chỗ: limit 2 vẫn trả đủ 2 bộ có saving > 0', async () => {
    const rows = [
      row({ id: 'zero', pct: 1, items: [item('p1'), item('p2')] }),
      row({ id: 'b1', items: [item('p3'), item('p4')] }),
      row({ id: 'b2', items: [item('p5'), item('p6')] }),
    ];
    const cards = [card('p1', { basePrice: 50 }), card('p2', { basePrice: 50 }), card('p3'), card('p4'), card('p5'), card('p6')];
    const out = await setup({ rows, cards }).svc.homeCombos(2, NOW);
    expect(out.map((b) => b.id)).toEqual(['b1', 'b2']);
    expect(out.every((b) => (b.saving ?? 0) > 0)).toBe(true);
  });

  it('limit kẹp trong 1..8', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => row({ id: `b${i}` }));
    expect((await setup({ rows }).svc.homeCombos(99, NOW))).toHaveLength(8);
    expect((await setup({ rows }).svc.homeCombos(0, NOW))).toHaveLength(1);
  });
});

describe('BundlesService: "Tiết kiệm" của thẻ combo ở trang sản phẩm và Trang chủ = số giỏ trừ thật (trần tiền bộ nhân viên tạo)', () => {
  const trio = [card('p1', { basePrice: 500_000 }), card('p2', { basePrice: 500_000 }), card('p3', { basePrice: 500_000 })];
  const trioItems = [item('p1'), item('p2'), item('p3')];
  const clampSetup = (o: { rows: unknown[]; cards?: ReturnType<typeof card>[]; admins?: string[]; variations?: unknown[] }) => {
    const base = setup({ rows: o.rows, cards: o.cards ?? trio, variations: o.variations });
    const user = { findMany: jest.fn().mockImplementation(async (a: { where: { id: { in: string[] } } }) => a.where.id.in.filter((id) => (o.admins ?? []).includes(id)).map((id) => ({ id }))) };
    return { svc: new BundlesService({ ...base.prisma, user } as never, base.catalog as never, { get: jest.fn().mockImplementation(async (_k: string, fb: unknown) => fb) } as never), user };
  };

  it('trang sản phẩm: bộ nhân viên tạo, tổng giảm thô 150.000đ vượt trần 100.000đ: saving là 100.000đ, không phải số thô', async () => {
    const { svc } = clampSetup({ rows: [row({ pct: 10, createdById: 'u-staff', items: trioItems })] });
    const out = await svc.forProduct('sp-p1', NOW);
    expect(out.combos[0]!.saving).toBe(100_000);
  });

  it('Trang chủ: cùng số đã kẹp', async () => {
    const { svc } = clampSetup({ rows: [row({ pct: 10, createdById: 'u-staff', items: trioItems })] });
    expect((await svc.homeCombos(4, NOW))[0]!.saving).toBe(100_000);
  });

  it('bộ do ADMIN tạo không bị kẹp: saving bằng số thô 150.000đ; bộ chưa vượt trần không tra vai trò người tạo', async () => {
    const admin = clampSetup({ rows: [row({ pct: 10, createdById: 'u-admin', items: trioItems })], admins: ['u-admin'] });
    expect((await admin.svc.forProduct('sp-p1', NOW)).combos[0]!.saving).toBe(150_000);
    const small = clampSetup({ rows: [row({ createdById: 'u-staff' })], cards: [card('p1'), card('p2')] });
    expect((await small.svc.forProduct('sp-p1', NOW)).combos[0]!.saving).toBe(10_000);
    expect(small.user.findMany).not.toHaveBeenCalled();
  });

  it('bộ không giảm được đồng nào (giỏ không trừ): không hiện ở trang sản phẩm lẫn Trang chủ, không chiếm chỗ hai combo', async () => {
    const free = row({ id: 'free', items: [item('p1', { maxQty: 0 }), item('p2', { maxQty: 0 })] });
    const { svc } = clampSetup({ rows: [free, row({ id: 'ok' })], cards: [card('p1'), card('p2')] });
    expect((await svc.forProduct('sp-p1', NOW)).combos.map((c) => c.id)).toEqual(['ok']);
    expect((await svc.homeCombos(4, NOW)).map((c) => c.id)).toEqual(['ok']);
  });

  it('Mua kèm không mang saving (giá kèm đã là giá khách trả)', async () => {
    const addonRow = row({ id: 'a1', kind: 'ADDON', pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, items: [item('p2', { variationId: 'v2a', addonPrice: 39_000, refPrice: 50_000 })] });
    const { svc } = clampSetup({ rows: [addonRow], cards: [card('p1'), card('p2')], variations: [pin('v2a', 'p2')] });
    const out = await svc.forProduct('sp-p1', NOW);
    expect(out.addons).toHaveLength(1);
    expect(out.addons[0]).not.toHaveProperty('saving');
  });
});

describe('BundlesService.giftLanding (trang Bộ quà tặng)', () => {
  const GIFT_KEYS: Record<string, unknown> = {
    'commerce.gift_trial_enabled': true,
    'commerce.gift_trial_min_order': 299_000,
    'commerce.gift_trial_options': [{ variationId: 'g1' }, { variationId: 'g2', minOrder: 499_000 }],
  };
  const landingSetup = (o: { keys?: Record<string, unknown>; giftStock?: string[]; rows?: unknown[] } = {}) => {
    const base = setup({ rows: o.rows });
    const keys = { ...GIFT_KEYS, ...(o.keys ?? {}) };
    const config = { get: jest.fn().mockImplementation(async (k: string, fb: unknown) => (k in keys ? keys[k] : fb)) };
    // Lần gọi variation.findMany theo id quà: trả đúng các quà còn đưa ra được.
    base.prisma.variation.findMany.mockImplementation(async (args: { where: { id: { in: string[] } } }) =>
      args.where.id.in.filter((id) => (o.giftStock ?? ['g1', 'g2']).includes(id)).map((id) => ({ id })),
    );
    return { svc: new BundlesService(base.prisma as never, base.catalog as never, config as never), prisma: base.prisma };
  };

  it('combo như Trang chủ (tối đa 8) và mốc quà thấp nhất còn quà thật', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => row({ id: `b${i}` }));
    const { svc, prisma } = landingSetup({ rows });
    const out = await svc.giftLanding(NOW);
    expect(out.combos).toHaveLength(8);
    expect(out.freeshipThreshold).toBe(199_000);
    expect(out.giftTrialMinOrder).toBe(299_000);
    expect(prisma.bundle.findMany.mock.calls[0][0].where).toMatchObject({ ...bundleLiveWhere(NOW), kind: 'BUNDLE_PCT' });
    const giftWhere = prisma.variation.findMany.mock.calls.map((c: unknown[]) => (c[0] as { where: Record<string, unknown> }).where).find((w: Record<string, unknown>) => 'stock' in w);
    expect(giftWhere).toMatchObject({ id: { in: ['g1', 'g2'] }, stock: { gte: 1 } });
  });

  it('quà mốc thấp đã hết: mốc là quà còn lại; mốc chung sửa ở Growth Hub được đọc lại, không ghi cứng', async () => {
    expect((await landingSetup({ giftStock: ['g2'] }).svc.giftLanding(NOW)).giftTrialMinOrder).toBe(499_000);
    expect((await landingSetup({ keys: { 'commerce.gift_trial_min_order': 350_000 } }).svc.giftLanding(NOW)).giftTrialMinOrder).toBe(350_000);
  });

  it('ngưỡng Miễn phí giao hàng đọc từ cấu hình; số hỏng thì null', async () => {
    expect((await landingSetup({ keys: { 'shipping.free_threshold': 250_000 } }).svc.giftLanding(NOW)).freeshipThreshold).toBe(250_000);
    expect((await landingSetup({ keys: { 'shipping.free_threshold': 'abc' } }).svc.giftLanding(NOW)).freeshipThreshold).toBeNull();
    expect((await landingSetup({ keys: { 'shipping.free_threshold': 0 } }).svc.giftLanding(NOW)).freeshipThreshold).toBeNull();
  });

  it('cờ tắt, không có quà, hay mọi quà hết: null (không hứa quà)', async () => {
    expect((await landingSetup({ keys: { 'commerce.gift_trial_enabled': false } }).svc.giftLanding(NOW)).giftTrialMinOrder).toBeNull();
    expect((await landingSetup({ keys: { 'commerce.gift_trial_options': [] } }).svc.giftLanding(NOW)).giftTrialMinOrder).toBeNull();
    expect((await landingSetup({ giftStock: [] }).svc.giftLanding(NOW)).giftTrialMinOrder).toBeNull();
  });

  it('không có combo nào đang chạy: danh sách rỗng, mốc quà vẫn trả', async () => {
    const out = await landingSetup({ rows: [] }).svc.giftLanding(NOW);
    expect(out).toEqual({ combos: [], freeshipThreshold: 199_000, giftTrialMinOrder: 299_000 });
  });

  describe('saving: số "Tiết kiệm" của thẻ = số giỏ trừ khi mua đúng bộ (mỗi món một đơn vị)', () => {
    const savingSetup = (o: { rows: unknown[]; cards: ReturnType<typeof card>[]; keys?: Record<string, unknown>; admins?: string[] }) => {
      const base = setup({ rows: o.rows, cards: o.cards });
      const keys = { ...GIFT_KEYS, ...(o.keys ?? {}) };
      const config = { get: jest.fn().mockImplementation(async (k: string, fb: unknown) => (k in keys ? keys[k] : fb)) };
      base.prisma.variation.findMany.mockResolvedValue([]);
      const user = { findMany: jest.fn().mockImplementation(async (a: { where: { id: { in: string[] } } }) => a.where.id.in.filter((id) => (o.admins ?? []).includes(id)).map((id) => ({ id }))) };
      const prisma = { ...base.prisma, user };
      return { svc: new BundlesService(prisma as never, base.catalog as never, config as never), user };
    };

    it('floor từng món như giỏ (không làm tròn trên tổng), giá sale được dùng', async () => {
      const { svc } = savingSetup({ rows: [row({ pct: 10 })], cards: [card('p1', { basePrice: 33_339 }), card('p2', { basePrice: 80_000, salePrice: 45_559 })] });
      const [c] = (await svc.giftLanding(NOW)).combos;
      expect(c!.saving).toBe(3_333 + 4_555);
    });

    it('% vượt trần bundle.max_pct: tính theo trần, như giỏ', async () => {
      const { svc } = savingSetup({ rows: [row({ pct: 80 })], cards: [card('p1', { basePrice: 10_000 }), card('p2', { basePrice: 10_000 })], keys: { 'bundle.max_pct': 30 } });
      const [c] = (await svc.giftLanding(NOW)).combos;
      expect(c!.pct).toBe(30);
      expect(c!.saving).toBe(6_000);
    });

    it('bộ nhân viên tạo vượt trần tiền nhân viên: thẻ hứa đúng số đã kẹp; bộ ADMIN tạo không bị kẹp', async () => {
      const rows = [row({ id: 'staff', pct: 50, createdById: 'u-staff' }), row({ id: 'admin', pct: 50, createdById: 'u-admin' })];
      const cards = [card('p1', { basePrice: 150_000 }), card('p2', { basePrice: 150_000 })];
      const { svc, user } = savingSetup({ rows, cards, keys: { 'coupon.staff_max_amount_vnd': 100_000 }, admins: ['u-admin'] });
      const out = (await svc.giftLanding(NOW)).combos;
      expect(out.map((c) => [c.id, c.saving])).toEqual([
        ['staff', 100_000],
        ['admin', 150_000],
      ]);
      expect(user.findMany).toHaveBeenCalledTimes(1);
    });

    it('chưa vượt trần: không tra vai trò người tạo', async () => {
      const { svc, user } = savingSetup({ rows: [row({ createdById: 'u-staff' })], cards: [card('p1'), card('p2')], keys: { 'coupon.staff_max_amount_vnd': 100_000 } });
      expect((await svc.giftLanding(NOW)).combos[0]!.saving).toBe(10_000);
      expect(user.findMany).not.toHaveBeenCalled();
    });

    it('món chỉ hưởng maxQty đơn vị: maxQty 0 thì món đó không giảm; bộ không giảm được đồng nào bị bỏ khỏi trang', async () => {
      const partial = savingSetup({ rows: [row({ items: [item('p1'), item('p2', { maxQty: 0 })] })], cards: [card('p1'), card('p2')] });
      expect((await partial.svc.giftLanding(NOW)).combos[0]!.saving).toBe(5_000);
      const none = savingSetup({ rows: [row({ pct: 1 })], cards: [card('p1', { basePrice: 99 }), card('p2', { basePrice: 99 })] });
      expect((await none.svc.giftLanding(NOW)).combos).toEqual([]);
    });
  });
});

describe('BundlesService.greenBoxPage (trang ghép Hộp Xanh)', () => {
  const pageSetup = (o: { on?: boolean; products?: { id: string; categoryIds: string[] }[]; cards?: ReturnType<typeof card>[]; flash?: FlashRow[] } = {}) => {
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue(o.products ?? [{ id: 'p1', categoryIds: ['c2'] }, { id: 'p2', categoryIds: ['c1'] }, { id: 'p3', categoryIds: [] }]) },
      category: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'c1', name: 'Giặt giũ', slug: 'giat-giu', sortOrder: 1 },
          { id: 'c2', name: 'Bếp', slug: 'bep', sortOrder: 2 },
        ]),
      },
      flashSaleItem: {
        findMany: jest
          .fn()
          .mockResolvedValue((o.flash ?? []).map((f) => ({ variationId: f.variationId, flashPrice: 50_000, soldCount: 0, quota: 10, variation: { productId: f.productId, salePrice: null, retailPrice: 100_000 } }))),
      },
    };
    const catalog = { cardsByIds: jest.fn().mockImplementation(async (ids: string[]) => (o.cards ?? ids.map((id) => card(id))).filter((c) => ids.includes(c.id))) };
    const config = { get: jest.fn().mockImplementation(async (k: string, fb: unknown) => (k === 'commerce.green_box_enabled' ? (o.on ?? true) : fb)) };
    return { svc: new BundlesService(prisma as never, catalog as never, config as never), prisma };
  };

  it('cờ tắt: báo chưa mở, không truy vấn sản phẩm', async () => {
    const { svc, prisma } = pageSetup({ on: false });
    expect(await svc.greenBoxPage(NOW)).toEqual({ enabled: false, tiers: [], groups: [] });
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it('chỉ hỏi hàng Tubu giao (có mã Pancake thật), không phải hàng gian hàng, còn hàng', async () => {
    const { svc, prisma } = pageSetup();
    await svc.greenBoxPage(NOW);
    const where = prisma.product.findMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU', storefrontId: null });
    expect(where.variations.some).toMatchObject({ isActive: true, stock: { gt: 0 }, pancakeId: { not: null } });
  });

  it('nhóm theo danh mục thật (theo sortOrder), món không danh mục ở cuối; bỏ món đang Giờ vàng và thẻ hết hàng', async () => {
    const { svc } = pageSetup({
      products: [{ id: 'p1', categoryIds: ['c2'] }, { id: 'p2', categoryIds: ['c1'] }, { id: 'p3', categoryIds: [] }, { id: 'p4', categoryIds: ['c1'] }, { id: 'p5', categoryIds: ['c1'] }],
      cards: [card('p1'), card('p2'), card('p3'), card('p4'), card('p5', { inStock: false })],
      flash: [{ variationId: 'v-p4', productId: 'p4' }],
    });
    const page = await svc.greenBoxPage(NOW);
    expect(page.enabled).toBe(true);
    expect(page.tiers).toEqual([{ minItems: 3, pct: 3 }, { minItems: 5, pct: 5 }, { minItems: 7, pct: 7 }]);
    expect(page.groups.map((g) => [g.category?.slug ?? null, g.products.map((p) => p.id)])).toEqual([
      ['giat-giu', ['p2']],
      ['bep', ['p1']],
      [null, ['p3']],
    ]);
  });
});
