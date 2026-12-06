import { ComboService, allocateComboDiscounts, allocateComboDiscountsOwned, comboKeyVariationIds, buildComboGroups, type ComboGroup } from './combo.service';
import { publicStorefrontWhere } from './storefront-visibility';

const LIVE = { isActive: true, affiliateBlocked: false, approvalStatus: 'APPROVED', storefrontId: null };

describe('allocateComboDiscounts (thuần)', () => {
  it('không có combo → không giảm', () => {
    const out = allocateComboDiscounts([], [{ variationId: 'v1', productId: 'p1', total: 100 }]);
    expect(out).toEqual({ total: 0, perLine: {} });
  });

  it('combo chỉ áp khi MỌI sản phẩm của combo có trong giỏ', () => {
    const combos = [{ pct: 10, productIds: ['p1', 'p2'] }];
    // thiếu p2 → không áp
    const miss = allocateComboDiscounts(combos, [{ variationId: 'v1', productId: 'p1', total: 100 }]);
    expect(miss.total).toBe(0);
    // đủ p1+p2 → áp 10% mỗi dòng
    const hit = allocateComboDiscounts(combos, [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v2', productId: 'p2', total: 200 },
    ]);
    expect(hit.perLine).toEqual({ v1: 10, v2: 20 });
    expect(hit.total).toBe(30);
  });

  it('floor khi giảm lẻ', () => {
    const out = allocateComboDiscounts(
      [{ pct: 10, productIds: ['p1', 'p2'] }],
      [
        { variationId: 'v1', productId: 'p1', total: 99 },
        { variationId: 'v2', productId: 'p2', total: 100 },
      ],
    );
    expect(out.perLine.v1).toBe(9); // floor(9.9)
    expect(out.total).toBe(19);
  });

  it('dòng khớp nhiều combo → lấy pct cao nhất', () => {
    const combos = [
      { pct: 10, productIds: ['p1', 'p2'] },
      { pct: 25, productIds: ['p1', 'p2'] },
    ];
    const out = allocateComboDiscounts(combos, [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v2', productId: 'p2', total: 100 },
    ]);
    expect(out.perLine.v1).toBe(25);
  });

  it('bỏ qua combo pct<=0 và productIds rỗng', () => {
    const out = allocateComboDiscounts(
      [{ pct: 0, productIds: ['p1'] }, { pct: 10, productIds: [] }],
      [{ variationId: 'v1', productId: 'p1', total: 100 }],
    );
    expect(out.total).toBe(0);
  });

  it('kẹp pct tối đa 100% (không giảm quá giá)', () => {
    const out = allocateComboDiscounts(
      [{ pct: 150, productIds: ['p1', 'p2'] }],
      [
        { variationId: 'v1', productId: 'p1', total: 100 },
        { variationId: 'v2', productId: 'p2', total: 100 },
      ],
    );
    expect(out.perLine.v1).toBe(100);
  });

  it('nhiều biến thể cùng productId đều được giảm', () => {
    const out = allocateComboDiscounts(
      [{ pct: 10, productIds: ['p1', 'p2'] }],
      [
        { variationId: 'v1', productId: 'p1', total: 100 },
        { variationId: 'v2', productId: 'p1', total: 50 },
        { variationId: 'v3', productId: 'p2', total: 10 },
      ],
    );
    expect(out.perLine).toEqual({ v1: 10, v2: 5, v3: 1 });
    expect(out.total).toBe(16);
  });

  it('MONEY-5: "combo" chỉ 1 sản phẩm (hoặc 2 dòng trùng 1 sản phẩm) → không phải combo, không giảm', () => {
    const lines = [{ variationId: 'v1', productId: 'p1', total: 345000 }];
    expect(allocateComboDiscounts([{ pct: 30, productIds: ['p1'] }], lines).total).toBe(0);
    expect(allocateComboDiscounts([{ pct: 30, productIds: ['p1', 'p1'] }], lines).total).toBe(0);
  });
});

describe('ComboService.computeForStorefront', () => {
  function makePrisma(collections: any[] | null, bundles: any[] = [], ownerUserId: string | null = null) {
    return {
      storefront: {
        findFirst: jest.fn().mockResolvedValue(collections === null ? null : { ownerUserId, collections }),
      },
      bundle: { findMany: jest.fn().mockResolvedValue(bundles) },
    } as any;
  }
  // Config mặc định trần 30% (fallback), test riêng override khi cần trần khác.
  const config = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? false : fb) } as any;

  it('slug rỗng → không giảm (không query)', async () => {
    const prisma = makePrisma([]);
    const svc = new ComboService(prisma, config);
    const out = await svc.computeForStorefront(null, [{ variationId: 'v1', productId: 'p1', total: 100 }]);
    expect(out).toEqual({ total: 0, perLine: {} });
    expect(prisma.storefront.findFirst).not.toHaveBeenCalled();
  });

  it('giỏ rỗng → không giảm', async () => {
    const prisma = makePrisma([]);
    const svc = new ComboService(prisma, config);
    const out = await svc.computeForStorefront('linh-shop', []);
    expect(out.total).toBe(0);
  });

  it('storefront không tồn tại/chưa publish → không giảm', async () => {
    const prisma = makePrisma(null);
    const svc = new ComboService(prisma, config);
    const out = await svc.computeForStorefront('x', [{ variationId: 'v1', productId: 'p1', total: 100 }]);
    expect(out.total).toBe(0);
  });

  it('chỉ lấy collection COMBO, bỏ item ẩn, áp giảm đúng', async () => {
    const prisma = makePrisma([
      { comboDiscountPct: 10, items: [{ productId: 'p1', isHidden: false, product: LIVE }, { productId: 'p2', isHidden: false, product: LIVE }] },
    ]);
    const svc = new ComboService(prisma, config);
    const out = await svc.computeForStorefront('linh-shop', [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v2', productId: 'p2', total: 100 },
    ]);
    expect(out.total).toBe(20);
    // query chỉ kind COMBO
    expect(prisma.storefront.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { slug: 'linh-shop', ...publicStorefrontWhere({ eligibleRoles: ['AFFILIATE', 'DEALER'], requireApproval: false }) } }),
    );
  });

  it('gian hàng bị ẩn với khách (gỡ, chủ khoá, chủ hết vai trò CTV) bị loại ngay ở truy vấn, nên không có combo', async () => {
    const prisma = makePrisma([
      { comboDiscountPct: 10, items: [{ productId: 'p1', isHidden: false, product: LIVE }, { productId: 'p2', isHidden: false, product: LIVE }] },
    ]);
    await new ComboService(prisma, config).computeForStorefront('linh-shop', [{ variationId: 'v1', productId: 'p1', total: 100 }]);
    const where = prisma.storefront.findFirst.mock.calls[0][0].where;
    expect(where.takenDownAt).toBeNull();
    expect(where.AND).toContainEqual({ OR: [{ ownerUserId: null }, { owner: { isBlocked: false } }] });
    expect(where.AND).toContainEqual({ OR: [{ type: { not: 'CTV' } }, { owner: { role: { in: ['AFFILIATE', 'DEALER', 'ADMIN'] } } }] });
  });

  it('cờ bắt duyệt bật thì gian hàng CTV chưa duyệt cũng không có combo', async () => {
    const prisma = makePrisma([]);
    const requireApproval = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? true : fb) } as any;
    await new ComboService(prisma, requireApproval).computeForStorefront('linh-shop', [{ variationId: 'v1', productId: 'p1', total: 100 }]);
    expect(prisma.storefront.findFirst.mock.calls[0][0].where.AND).toContainEqual({
      OR: [{ approvedAt: { not: null } }, { type: { not: 'CTV' } }, { isPartner: true }],
    });
  });

  // P0 (docs/2026-09-08-review-progress.md), lớp phòng thủ thứ 2: dữ liệu collection có
  // comboDiscountPct=100 (ghi từ trước khi có trần, hoặc ghi thẳng DB) — computeForStorefront
  // vẫn PHẢI tự clamp theo config hiện hành, không tin nguyên giá trị lưu trong DB.
  it('comboDiscountPct trong DB vượt trần cấu hình → clamp lại khi tính (defense in depth)', async () => {
    const prisma = makePrisma([
      { comboDiscountPct: 100, items: [{ productId: 'p1', isHidden: false, product: LIVE }, { productId: 'p2', isHidden: false, product: LIVE }] },
    ]);
    const cappedConfig = { get: async (k: string, fb?: unknown) => (k === 'storefront.max_combo_pct' ? 20 : fb) } as any;
    const svc = new ComboService(prisma, cappedConfig);
    const out = await svc.computeForStorefront('linh-shop', [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v2', productId: 'p2', total: 100 },
    ]);
    expect(out.perLine.v1).toBe(20); // KHÔNG phải 100
  });

  it('item ẩn bị loại khỏi điều kiện combo', async () => {
    const prisma = makePrisma([
      {
        comboDiscountPct: 10,
        items: [{ productId: 'p1', isHidden: false, product: LIVE }, { productId: 'p2', isHidden: true, product: LIVE }, { productId: 'p3', isHidden: false, product: LIVE }],
      },
    ]);
    const svc = new ComboService(prisma, config);
    // combo giờ chỉ cần p1 + p3 (p2 ẩn)
    const out = await svc.computeForStorefront('linh-shop', [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v3', productId: 'p3', total: 100 },
    ]);
    expect(out.perLine.v1).toBe(10);
  });

  it('item ẩn làm combo chỉ còn 1 sản phẩm hiện → không còn là combo', async () => {
    const prisma = makePrisma([
      { comboDiscountPct: 10, items: [{ productId: 'p1', isHidden: false, product: LIVE }, { productId: 'p2', isHidden: true, product: LIVE }] },
    ]);
    const out = await new ComboService(prisma, config).computeForStorefront('linh-shop', [{ variationId: 'v1', productId: 'p1', total: 100 }]);
    expect(out.total).toBe(0);
  });

  it('Q8 S2: hàng của gian hàng đối tác trong combo không được giảm và không tính vào điều kiện combo', async () => {
    const prisma = makePrisma([
      {
        comboDiscountPct: 10,
        items: [
          { productId: 'p1', isHidden: false, product: { ...LIVE, storefrontId: null } },
          { productId: 'p2', isHidden: false, product: { ...LIVE, storefrontId: null } },
          { productId: 'p3', isHidden: false, product: { ...LIVE, storefrontId: 'sf-doi-tac' } },
        ],
      },
    ]);
    const svc = new ComboService(prisma, config);
    const out = await svc.computeForStorefront('linh-shop', [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v2', productId: 'p2', total: 100 },
      { variationId: 'v3', productId: 'p3', total: 100 },
    ]);
    expect(out).toEqual({ total: 20, perLine: { v1: 10, v2: 10 } });
    const withoutPartner = await svc.computeForStorefront('linh-shop', [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v2', productId: 'p2', total: 100 },
    ]);
    expect(withoutPartner.total).toBe(20);
    expect((prisma.storefront.findFirst as jest.Mock).mock.calls[0][0].select.collections.select.items.select).toMatchObject({
      productId: true,
      isHidden: true,
      product: { select: expect.objectContaining({ storefrontId: true, isActive: true, affiliateBlocked: true, approvalStatus: true, slug: true, brand: true, categoryIds: true }) },
    });
  });

  it('Q8 S2: combo một sản phẩm Tubu + một hàng đối tác chỉ còn một sản phẩm → không còn là combo', async () => {
    const prisma = makePrisma([
      {
        comboDiscountPct: 15,
        items: [
          { productId: 'p1', isHidden: false, product: { ...LIVE, storefrontId: null } },
          { productId: 'p3', isHidden: false, product: { ...LIVE, storefrontId: 'sf-doi-tac' } },
        ],
      },
    ]);
    const out = await new ComboService(prisma, config).computeForStorefront('linh-shop', [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v3', productId: 'p3', total: 100 },
    ]);
    expect(out).toEqual({ total: 0, perLine: {} });
  });

  it('MONEY-5: chủ gian hàng tự mua qua gian hàng của mình → không có giảm combo', async () => {
    const prisma = {
      storefront: {
        findFirst: jest.fn().mockResolvedValue({
          ownerUserId: 'ctv1',
          collections: [{ comboDiscountPct: 30, items: [{ productId: 'p1', isHidden: false, product: LIVE }, { productId: 'p2', isHidden: false, product: LIVE }] }],
        }),
      },
      bundle: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;
    const lines = [
      { variationId: 'v1', productId: 'p1', total: 100 },
      { variationId: 'v2', productId: 'p2', total: 100 },
    ];
    const svc = new ComboService(prisma, config);
    expect((await svc.computeForStorefront('ctv-shop', lines, 'ctv1')).total).toBe(0);
    expect((await svc.computeForStorefront('ctv-shop', lines, 'buyer2')).total).toBe(60);
  });
});

describe('ComboService.computeForStorefront: combo toàn sàn (bundle)', () => {
  const config = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? false : fb) } as any;
  const bundle = (id: string, pct: number, createdById: string | null = null) => ({
    id,
    kind: 'BUNDLE_PCT',
    pct,
    anchorProductId: null,
    anchorProduct: null,
    createdById,
    items: [
      { productId: 'p1', variationId: null, addonPrice: null, refPrice: null, maxQty: 1, product: { ...LIVE, storefrontId: null } },
      { productId: 'p2', variationId: null, addonPrice: null, refPrice: null, maxQty: 1, product: { ...LIVE, storefrontId: null } },
    ],
  });
  const lines = [
    { variationId: 'v1', productId: 'p1', total: 100_000, quantity: 1 },
    { variationId: 'v2', productId: 'p2', total: 100_000, quantity: 1 },
  ];
  const storeCombo = (pct: number) => [{ comboDiscountPct: pct, items: [{ productId: 'p1', isHidden: false, product: { ...LIVE, storefrontId: null } }, { productId: 'p2', isHidden: false, product: { ...LIVE, storefrontId: null } }] }];
  const makePrisma = (collections: any[] | null, bundles: any[], ownerUserId: string | null = null, buyerRole: string | null = 'STAFF', adminIds: string[] = []) =>
    ({
      storefront: { findFirst: jest.fn().mockResolvedValue(collections === null ? null : { ownerUserId, collections }) },
      bundle: { findMany: jest.fn().mockResolvedValue(bundles) },
      user: {
        findUnique: jest.fn().mockResolvedValue(buyerRole === null ? null : { role: buyerRole }),
        findMany: jest.fn().mockResolvedValue(adminIds.map((id) => ({ id }))),
      },
    }) as any;

  it('không gian hàng (slug null) vẫn giảm theo bundle đang chạy, không truy vấn gian hàng', async () => {
    const prisma = makePrisma([], [bundle('b1', 10)]);
    const out = await new ComboService(prisma, config).computeForStorefront(null, lines);
    expect(out).toEqual({ total: 20_000, perLine: { v1: 10_000, v2: 10_000 } });
    expect(prisma.storefront.findFirst).not.toHaveBeenCalled();
  });

  it('combo gian hàng 10% và bundle 20% cùng dòng: lấy 20%, không cộng 30%', async () => {
    const out = await new ComboService(makePrisma(storeCombo(10), [bundle('b1', 20)]), config).computeForStorefront('linh-shop', lines);
    expect(out.perLine).toEqual({ v1: 20_000, v2: 20_000 });
    expect(out.total).toBe(40_000);
  });

  it('combo gian hàng 30% lớn hơn bundle 10%: lấy 30%', async () => {
    const out = await new ComboService(makePrisma(storeCombo(30), [bundle('b1', 10)]), config).computeForStorefront('linh-shop', lines);
    expect(out.perLine).toEqual({ v1: 30_000, v2: 30_000 });
  });

  it('chủ gian hàng mua ở chính gian hàng mình mất combo gian hàng nhưng vẫn được bundle toàn sàn', async () => {
    const out = await new ComboService(makePrisma(storeCombo(30), [bundle('b1', 10)], 'owner'), config).computeForStorefront('linh-shop', lines, 'owner');
    expect(out.perLine).toEqual({ v1: 10_000, v2: 10_000 });
  });

  it('bundle.max_pct đọc lại ở nơi tính tiền: bộ lưu 90% khi trần 25% chỉ giảm 25%', async () => {
    const capped = { get: async (k: string, fb?: unknown) => (k === 'bundle.max_pct' ? 25 : fb) } as any;
    const out = await new ComboService(makePrisma([], [bundle('b1', 90)]), capped).computeForStorefront(null, lines);
    expect(out.perLine).toEqual({ v1: 25_000, v2: 25_000 });
  });

  it('dòng chưa có quantity coi như 1; không bundle thì kết quả y như combo gian hàng', async () => {
    const noQty = lines.map(({ quantity: _q, ...l }) => l);
    expect((await new ComboService(makePrisma(storeCombo(10), []), config).computeForStorefront('linh-shop', noQty)).total).toBe(20_000);
  });

  it('giỏ rỗng không truy vấn bundle', async () => {
    const prisma = makePrisma([], [bundle('b1', 10)]);
    expect(await new ComboService(prisma, config).computeForStorefront(null, [])).toEqual({ total: 0, perLine: {} });
    expect(prisma.bundle.findMany).not.toHaveBeenCalled();
  });
});

describe('ComboService.computeForStorefront: nhân viên không hưởng bộ do chính mình tạo', () => {
  const config = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? false : fb) } as any;
  const item = (productId: string, o: Record<string, unknown> = {}) => ({ productId, variationId: null, addonPrice: null, refPrice: null, maxQty: 1, product: { ...LIVE, storefrontId: null }, ...o });
  const pct = (id: string, createdById: string | null, p = 10) => ({ id, kind: 'BUNDLE_PCT', pct: p, anchorProductId: null, anchorProduct: null, createdById, items: [item('p1'), item('p2')] });
  const addon = (id: string, createdById: string | null) => ({
    id,
    kind: 'ADDON',
    pct: null,
    anchorProductId: 'p1',
    anchorProduct: { storefrontId: null },
    createdById,
    items: [item('p2', { variationId: 'v2', addonPrice: 39_000, refPrice: 50_000 })],
  });
  const lines = [
    { variationId: 'v1', productId: 'p1', total: 100_000, quantity: 1 },
    { variationId: 'v2', productId: 'p2', total: 50_000, quantity: 1 },
  ];
  const prismaOf = (bundles: any[], role: string | null = 'STAFF') =>
    ({ bundle: { findMany: jest.fn().mockResolvedValue(bundles) }, user: { findUnique: jest.fn().mockResolvedValue(role === null ? null : { role }) } }) as any;
  const compute = (prisma: any, buyerId?: string) => new ComboService(prisma, config).computeForStorefront(null, lines, buyerId);

  it('người tạo (nhân viên) tự mua: BUNDLE_PCT và ADDON do mình tạo đều không giảm', async () => {
    expect(await compute(prismaOf([pct('b1', 'staff1')]), 'staff1')).toEqual({ total: 0, perLine: {} });
    expect(await compute(prismaOf([addon('a1', 'staff1')]), 'staff1')).toEqual({ total: 0, perLine: {} });
  });

  it('người tạo là ADMIN thì được hưởng (như mã giảm giá và Giờ vàng)', async () => {
    expect((await compute(prismaOf([pct('b1', 'admin1')], 'ADMIN'), 'admin1')).total).toBe(15_000);
    expect(await compute(prismaOf([addon('a1', 'admin1')], 'ADMIN'), 'admin1')).toEqual({ total: 11_000, perLine: { v2: 11_000 } });
  });

  it('không tra được người mua (role không rõ) thì coi như nhân viên: chặn', async () => {
    expect((await compute(prismaOf([pct('b1', 'staff1')], null), 'staff1')).total).toBe(0);
  });

  it('khách khác mua bộ của nhân viên vẫn được giảm, và không tốn thêm một lần tra vai trò', async () => {
    const prisma = prismaOf([pct('b1', 'staff1')]);
    expect((await compute(prisma, 'buyer9')).total).toBe(15_000);
    expect((await compute(prisma)).total).toBe(15_000);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('bộ không rõ người tạo (null) không chặn ai, không tra vai trò', async () => {
    const prisma = prismaOf([pct('b1', null)]);
    expect((await compute(prisma, 'staff1')).total).toBe(15_000);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('giỏ có bộ của nhân viên (bị chặn) và bộ của người khác: chỉ bộ của người khác áp', async () => {
    const out = await compute(prismaOf([pct('mine', 'staff1', 40), pct('other', 'admin1', 10)]), 'staff1');
    expect(out.perLine).toEqual({ v1: 10_000, v2: 5_000 });
  });
});

describe('ComboService.computeForStorefront: thứ tự dòng giỏ không đổi khoản giảm', () => {
  const config = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? false : fb) } as any;
  const item = (productId: string) => ({ productId, variationId: null, addonPrice: null, refPrice: null, maxQty: 1, product: { ...LIVE, storefrontId: null } });
  const bundle = { id: 'b1', kind: 'BUNDLE_PCT', pct: 10, anchorProductId: null, anchorProduct: null, createdById: null, items: [item('p1'), item('p2')] };
  const prismaOf = () => ({ bundle: { findMany: jest.fn().mockResolvedValue([bundle]) } }) as any;
  // Hai phân loại khác giá của cùng một món, maxQty=1: chỉ một trong hai được giảm, phải luôn là cùng một dòng.
  const cheap = { variationId: 'v1a', productId: 'p1', total: 100_000, quantity: 1 };
  const dear = { variationId: 'v1b', productId: 'p1', total: 300_000, quantity: 1 };
  const other = { variationId: 'v2', productId: 'p2', total: 100_000, quantity: 1 };

  it.each([
    ['rẻ, đắt, món kia', [cheap, dear, other]],
    ['đắt, món kia, rẻ', [dear, other, cheap]],
    ['món kia, đắt, rẻ', [other, dear, cheap]],
  ])('thứ tự %s ra cùng số', async (_name, lines) => {
    const out = await new ComboService(prismaOf(), config).computeForStorefront(null, lines);
    expect(out).toEqual({ total: 20_000, perLine: { v1a: 10_000, v2: 10_000 } });
  });
});


describe('ComboService.computeForStorefront: trần tổng của bộ do nhân viên tạo (coupon.staff_max_amount_vnd)', () => {
  const config = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? false : fb) } as any;
  const withCap = (maxAmount: unknown) => ({ get: async (k: string, fb?: unknown) => (k === 'coupon.staff_max_amount_vnd' ? maxAmount : k === 'storefront.require_approval' ? false : fb) }) as any;
  /** Bộ mua kèm: chính P, món ghim `productId` giá tham chiếu 340.000đ, giá kèm 240.000đ → giảm đúng 100.000đ mỗi bộ (bằng trần mặc định). */
  const addonOn = (id: string, productId: string, createdById: string | null) => ({
    id,
    kind: 'ADDON',
    pct: null,
    anchorProductId: 'P',
    anchorProduct: { storefrontId: null },
    createdById,
    items: [{ productId, variationId: `v${productId}`, addonPrice: 240_000, refPrice: 340_000, maxQty: 1, product: { ...LIVE, storefrontId: null } }],
  });
  const pctBundle = (id: string, p: number, createdById: string | null) => ({
    id,
    kind: 'BUNDLE_PCT',
    pct: p,
    anchorProductId: null,
    anchorProduct: null,
    createdById,
    items: ['pA', 'pB'].map((productId) => ({ productId, variationId: null, addonPrice: null, refPrice: null, maxQty: 1, product: { ...LIVE, storefrontId: null } })),
  });
  const cartPXY = [
    { variationId: 'vP', productId: 'P', total: 80_000, quantity: 1 },
    { variationId: 'vX', productId: 'X', total: 340_000, quantity: 1 },
    { variationId: 'vY', productId: 'Y', total: 340_000, quantity: 1 },
  ];
  const makePrisma = (bundles: any[], adminIds: string[] = [], buyerRole: string | null = 'STAFF') =>
    ({
      storefront: { findFirst: jest.fn().mockResolvedValue(null) },
      bundle: { findMany: jest.fn().mockResolvedValue(bundles) },
      user: {
        findUnique: jest.fn().mockResolvedValue(buyerRole === null ? null : { role: buyerRole }),
        findMany: jest.fn().mockResolvedValue(adminIds.map((id) => ({ id }))),
      },
    }) as any;

  it('hai bộ của hai nhân viên, mỗi bộ đúng trần một mình, cộng lại 200.000đ: giỏ chỉ giảm đúng trần, và tra vai trò bằng MỘT truy vấn', async () => {
    const prisma = makePrisma([addonOn('B1', 'X', 's1'), addonOn('B2', 'Y', 's2')]);
    const out = await new ComboService(prisma, config).computeForStorefront(null, cartPXY);
    expect(out).toEqual({ total: 100_000, perLine: { vX: 100_000 } });
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({ where: { role: 'ADMIN' } });
    expect([...prisma.user.findMany.mock.calls[0][0].where.id.in].sort()).toEqual(['s1', 's2']);
  });

  it('cùng hai bộ nhưng người tạo là ADMIN: không kẹp (200.000đ)', async () => {
    const prisma = makePrisma([addonOn('B1', 'X', 'a1'), addonOn('B2', 'Y', 'a2')], ['a1', 'a2']);
    expect((await new ComboService(prisma, config).computeForStorefront(null, cartPXY)).total).toBe(200_000);
  });

  it('một bộ ADMIN và hai bộ nhân viên: ADMIN nguyên vẹn, nhân viên kẹp riêng ở trần', async () => {
    const lines = [...cartPXY, { variationId: 'vZ', productId: 'Z', total: 340_000, quantity: 1 }];
    const prisma = makePrisma([addonOn('A1', 'X', 'a1'), addonOn('B1', 'Y', 's1'), addonOn('B2', 'Z', 's2')], ['a1']);
    const out = await new ComboService(prisma, config).computeForStorefront(null, lines);
    expect(out.total).toBe(200_000);
    expect(out.perLine.vX).toBe(100_000);
  });

  it('BUNDLE_PCT của nhân viên sau khi giá tăng lên 400.000đ mỗi món (thô 240.000đ): kẹp ở trần', async () => {
    const lines = [
      { variationId: 'vA', productId: 'pA', total: 400_000, quantity: 1 },
      { variationId: 'vB', productId: 'pB', total: 400_000, quantity: 1 },
    ];
    const out = await new ComboService(makePrisma([pctBundle('b', 30, 's1')]), config).computeForStorefront(null, lines);
    expect(out.total).toBe(100_000);
  });

  it('tổng thô không vượt trần: không tra vai trò (không thêm truy vấn ở đường thường)', async () => {
    const prisma = makePrisma([addonOn('B1', 'X', 's1')]);
    const out = await new ComboService(prisma, config).computeForStorefront(null, cartPXY);
    expect(out.total).toBe(100_000);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('không bộ nào: không tra gì; toàn bộ createdById null và vượt trần: không có id để tra nhưng vẫn kẹp', async () => {
    const none = makePrisma([]);
    expect((await new ComboService(none, config).computeForStorefront(null, cartPXY)).total).toBe(0);
    expect(none.user.findMany).not.toHaveBeenCalled();
    const unknown = makePrisma([addonOn('B1', 'X', null), addonOn('B2', 'Y', null)]);
    expect((await new ComboService(unknown, config).computeForStorefront(null, cartPXY)).total).toBe(100_000);
    expect(unknown.user.findMany).not.toHaveBeenCalled();
  });

  it('trần đọc từ coupon.staff_max_amount_vnd; giá trị cấu hình hỏng về mặc định 100.000đ', async () => {
    const two = () => makePrisma([addonOn('B1', 'X', 's1'), addonOn('B2', 'Y', 's2')]);
    expect((await new ComboService(two(), withCap(50_000)).computeForStorefront(null, cartPXY)).total).toBe(50_000);
    expect((await new ComboService(two(), withCap('rác')).computeForStorefront(null, cartPXY)).total).toBe(100_000);
  });

  it('combo gian hàng không bị trần nhân viên: dòng lấy khoản lớn hơn giữa combo gian hàng và phần bộ đã kẹp', async () => {
    const prisma = makePrisma([addonOn('B1', 'X', 's1'), addonOn('B2', 'Y', 's2')]);
    prisma.storefront.findFirst.mockResolvedValue({
      ownerUserId: null,
      collections: [{ comboDiscountPct: 20, items: ['X', 'Y'].map((productId) => ({ productId, isHidden: false, product: { ...LIVE, storefrontId: null } })) }],
    });
    const out = await new ComboService(prisma, config).computeForStorefront('linh-shop', cartPXY);
    expect(out.perLine).toEqual({ vX: 100_000, vY: 68_000 }); // vY: bộ nhân viên bị cắt về 0 nên combo gian hàng 20% × 340.000đ giữ nguyên, không bị trần nhân viên cắt theo
  });

  it('người mua chính là người tạo một bộ: bộ đó bị loại trước (nhân viên không tự hưởng), phần còn lại vẫn tính trần', async () => {
    const lines = [...cartPXY, { variationId: 'vZ', productId: 'Z', total: 340_000, quantity: 1 }];
    const prisma = makePrisma([addonOn('B1', 'X', 'buyer'), addonOn('B2', 'Y', 's2'), addonOn('B3', 'Z', 's3')]);
    const out = await new ComboService(prisma, config).computeForStorefront(null, lines, 'buyer');
    expect(out.total).toBe(100_000);
    expect(out.perLine.vX).toBeUndefined();
  });
});

describe('ComboService.computeWithGroups: nhóm combo của giỏ lấy từ cùng lần khớp (K5)', () => {
  const config = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? false : fb) } as any;
  const withCap = (maxAmount: number) => ({ get: async (k: string, fb?: unknown) => (k === 'coupon.staff_max_amount_vnd' ? maxAmount : k === 'storefront.require_approval' ? false : fb) }) as any;
  const sfItem = (productId: string) => ({ productId, isHidden: false, product: { ...LIVE, storefrontId: null } });
  const collection = (id: string, title: string, pct: number, products: string[]) => ({ id, title, comboDiscountPct: pct, items: products.map(sfItem) });
  const bItem = (productId: string, o: Record<string, unknown> = {}) => ({ productId, variationId: null, addonPrice: null, refPrice: null, maxQty: 1, product: { ...LIVE, storefrontId: null }, ...o });
  const bundle = (id: string, title: string, pct: number, products: string[], o: Record<string, unknown> = {}) => ({
    id, kind: 'BUNDLE_PCT', title, pct, anchorProductId: null, anchorProduct: null, createdById: null, items: products.map((p) => bItem(p)), ...o,
  });
  const addon = (id: string, title: string, o: Record<string, unknown> = {}) => ({
    id, kind: 'ADDON', title, pct: null, anchorProductId: 'p1', anchorProduct: { storefrontId: null }, createdById: null,
    items: [bItem('p2', { variationId: 'v2', addonPrice: 39_000, refPrice: 50_000 })], ...o,
  });
  const makePrisma = (collections: any[] | null, bundles: any[] = [], adminIds: string[] = []) =>
    ({
      storefront: { findFirst: jest.fn().mockResolvedValue(collections === null ? null : { ownerUserId: null, collections }) },
      bundle: { findMany: jest.fn().mockResolvedValue(bundles) },
      user: { findUnique: jest.fn().mockResolvedValue({ role: 'CUSTOMER' }), findMany: jest.fn().mockResolvedValue(adminIds.map((id) => ({ id }))) },
    }) as any;
  const L = (variationId: string, productId: string, total: number, quantity = 1) => ({ variationId, productId, total, quantity });
  const lines12 = [L('v1', 'p1', 100_000), L('v2', 'p2', 100_000)];
  const sum = (groups: ComboGroup[]) => groups.reduce((s, g) => s + g.discount, 0);
  /** Bất biến của gói: nhóm là cách chia của chính `total`, và đường tiền cũ trả đúng cùng số. */
  async function expectConsistent(svc: ComboService, slug: string | null, lines: ReturnType<typeof L>[]) {
    const match = await svc.computeWithGroups(slug, lines);
    expect(sum(match.groups)).toBe(match.total);
    expect(await svc.computeForStorefront(slug, lines)).toEqual({ total: match.total, perLine: match.perLine });
    const grouped = match.groups.flatMap((g) => g.variationIds).sort();
    expect(grouped).toEqual(Object.keys(match.perLine).sort());
    return match;
  }

  it('combo gian hàng đủ bộ: một nhóm collection:<id> có tên, dòng, khoản giảm và dòng khoá', async () => {
    const svc = new ComboService(makePrisma([collection('c1', 'Bộ giặt sạch', 10, ['p1', 'p2'])]), config);
    const m = await expectConsistent(svc, 'linh-shop', lines12);
    expect(m.groups).toEqual([{ id: 'collection:c1', kind: 'STOREFRONT', title: 'Bộ giặt sạch', discount: 20_000, variationIds: ['v1', 'v2'], keyVariationIds: ['v1', 'v2'] }]);
  });

  it('khớp một phần (thiếu một sản phẩm của combo): không giảm, không nhóm nào', async () => {
    const svc = new ComboService(makePrisma([collection('c1', 'Bộ giặt sạch', 10, ['p1', 'p2'])], [bundle('b1', 'Bộ B', 10, ['p1', 'p3'])]), config);
    const m = await expectConsistent(svc, 'linh-shop', [L('v1', 'p1', 100_000)]);
    expect(m).toEqual({ total: 0, perLine: {}, groups: [] });
  });

  it('giỏ rỗng hoặc không có combo: groups rỗng', async () => {
    const svc = new ComboService(makePrisma(null), config);
    expect(await svc.computeWithGroups(null, [])).toEqual({ total: 0, perLine: {}, groups: [] });
    expect(await svc.computeWithGroups(null, lines12)).toEqual({ total: 0, perLine: {}, groups: [] });
  });

  it('một món thuộc hai combo (A: p1+p2 10%, B: p2+p3 20%): p2 thuộc combo 20%, mỗi dòng đúng một nhóm, tổng khớp', async () => {
    const svc = new ComboService(makePrisma([collection('A', 'Bộ A', 10, ['p1', 'p2']), collection('B', 'Bộ B', 20, ['p2', 'p3'])]), config);
    const lines = [L('v1', 'p1', 100_000), L('v2', 'p2', 100_000), L('v3', 'p3', 100_000)];
    const m = await expectConsistent(svc, 'linh-shop', lines);
    expect(m.groups.map((g) => [g.id, g.variationIds, g.discount])).toEqual([
      ['collection:A', ['v1'], 10_000],
      ['collection:B', ['v2', 'v3'], 40_000],
    ]);
    expect(m.perLine).toEqual(allocateComboDiscounts([{ pct: 10, productIds: ['p1', 'p2'] }, { pct: 20, productIds: ['p2', 'p3'] }], lines).perLine);
  });

  it('combo gian hàng 10% và bundle 20% cùng dòng: bundle giữ nhóm; bằng nhau thì combo gian hàng đứng trước', async () => {
    const svc = new ComboService(makePrisma([collection('c1', 'Bộ gian hàng', 10, ['p1', 'p2'])], [bundle('b1', 'Bộ Tubu', 20, ['p1', 'p2'])]), config);
    const m = await expectConsistent(svc, 'linh-shop', lines12);
    expect(m.groups.map((g) => [g.id, g.kind, g.discount])).toEqual([['bundle:b1', 'BUNDLE_PCT', 40_000]]);
    const tie = await expectConsistent(new ComboService(makePrisma([collection('c1', 'Bộ gian hàng', 20, ['p1', 'p2'])], [bundle('b1', 'Bộ Tubu', 20, ['p1', 'p2'])]), config), 'linh-shop', lines12);
    expect(tie.groups.map((g) => g.id)).toEqual(['collection:c1']);
  });

  it('số lượng lẻ: floor từng dòng, tổng nhóm khớp; maxQty 1 chỉ giảm một đơn vị', async () => {
    const odd = await expectConsistent(new ComboService(makePrisma([collection('c1', 'Bộ lẻ', 10, ['p1', 'p2'])]), config), 'linh-shop', [L('v1', 'p1', 99_999, 3), L('v2', 'p2', 33_333, 3)]);
    expect(odd.perLine).toEqual({ v1: 9_999, v2: 3_333 });
    const capped = await expectConsistent(new ComboService(makePrisma([], [bundle('b1', 'Bộ Tubu', 10, ['p1', 'p2'])]), config), null, [L('v1', 'p1', 99_999, 3), L('v2', 'p2', 50_000)]);
    expect(capped.perLine).toEqual({ v1: 3_333, v2: 5_000 });
  });

  it('mua kèm (ADDON): nhóm chỉ có món kèm, dòng khoá là sản phẩm chính', async () => {
    const svc = new ComboService(makePrisma([], [addon('a1', 'Mua kèm nước giặt')]), config);
    const m = await expectConsistent(svc, null, [L('v1', 'p1', 80_000), L('v2', 'p2', 50_000)]);
    expect(m.groups).toEqual([{ id: 'bundle:a1', kind: 'ADDON', title: 'Mua kèm nước giặt', discount: 11_000, variationIds: ['v2'], keyVariationIds: ['v1'] }]);
  });

  it('mục có hai phân loại trong giỏ thì không phân loại nào là khoá; mục một dòng là khoá', async () => {
    const svc = new ComboService(makePrisma([], [bundle('b1', 'Bộ Tubu', 10, ['p1', 'p2'])]), config);
    const m = await expectConsistent(svc, null, [L('v1', 'p1', 100_000), L('v2a', 'p2', 100_000), L('v2b', 'p2', 100_000)]);
    expect(m.groups[0]!.keyVariationIds).toEqual(['v1']);
  });

  it('bộ của nhân viên vượt trần: nhóm là phần đã kẹp, dòng bị cắt về 0 không nằm trong nhóm', async () => {
    const addonOn = (id: string, productId: string) => ({
      id, kind: 'ADDON', title: `Kèm ${productId}`, pct: null, anchorProductId: 'P', anchorProduct: { storefrontId: null }, createdById: `s-${id}`,
      items: [bItem(productId, { variationId: `v${productId}`, addonPrice: 240_000, refPrice: 340_000 })],
    });
    const lines = [L('vP', 'P', 80_000), L('vX', 'X', 340_000), L('vY', 'Y', 340_000)];
    const svc = new ComboService(makePrisma([], [addonOn('B1', 'X'), addonOn('B2', 'Y')]), withCap(100_000));
    const m = await expectConsistent(svc, null, lines);
    expect(m.total).toBe(100_000);
    expect(m.groups.map((g) => [g.id, g.variationIds, g.discount])).toEqual([['bundle:B1', ['vX'], 100_000]]);
  });

  describe('hàm thuần', () => {
    it('allocateComboDiscountsOwned: cùng perLine với allocateComboDiscounts, chủ là combo % cao nhất (bằng nhau: đứng trước)', () => {
      const combos = [{ id: 'A', pct: 10, productIds: ['p1', 'p2'] }, { id: 'B', pct: 10, productIds: ['p2', 'p3'] }];
      const lines = [L('v1', 'p1', 100), L('v2', 'p2', 100), L('v3', 'p3', 100)];
      const out = allocateComboDiscountsOwned(combos, lines);
      const { owner, ...plain } = out;
      expect(plain).toEqual(allocateComboDiscounts(combos, lines));
      expect(owner).toEqual({ v1: 'A', v2: 'A', v3: 'B' });
    });

    it('comboKeyVariationIds: dòng duy nhất của một sản phẩm của combo', () => {
      expect(comboKeyVariationIds(['p1', 'p2'], [L('v1', 'p1', 1), L('v2a', 'p2', 1), L('v2b', 'p2', 1)])).toEqual(['v1']);
      expect(comboKeyVariationIds(['p1', 'p2'], [L('v1', 'p1', 1)])).toEqual([]);
    });

    it('buildComboGroups: chủ không có trong nguồn vẫn thành nhóm dự phòng, tổng không mất', () => {
      const groups = buildComboGroups({ total: 30, perLine: { v1: 10, v2: 20 }, owner: { v1: 'bundle:x', v2: 'bundle:y' } }, new Map([['bundle:x', { kind: 'BUNDLE_PCT' as const, title: 'X', keyVariationIds: ['v1'] }]]));
      expect(groups.map((g) => [g.id, g.title, g.discount])).toEqual([['bundle:x', 'X', 10], ['bundle:y', 'Combo', 20]]);
    });
  });
});

describe('ComboService: giỏ dùng cùng luật "món còn bán" với trang gian hàng', () => {
  const config = { get: async (k: string, fb?: unknown) => (k === 'storefront.require_approval' ? false : fb) } as any;
  const item = (productId: string, product: Record<string, unknown> = {}) => ({ productId, isHidden: false, product: { ...LIVE, ...product } });
  const run = async (items: ReturnType<typeof item>[], cart: string[]) => {
    const prisma = {
      storefront: { findFirst: jest.fn().mockResolvedValue({ ownerUserId: null, collections: [{ id: 'c1', title: 'Combo', comboDiscountPct: 20, items }] }) },
      bundle: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    } as any;
    const lines = cart.map((p) => ({ variationId: `v${p}`, productId: p, total: 100_000, quantity: 1 }));
    return new ComboService(prisma, config).computeWithGroups('linh-shop', lines);
  };

  it('món thứ 3 đã ngừng bán: combo còn A+B vẫn giảm (trang gian hàng cũng đang hiện combo với A+B)', async () => {
    const out = await run([item('A'), item('B'), item('C', { isActive: false })], ['A', 'B']);
    expect(out.total).toBe(40_000);
  });

  it('món bị khoá bán lại (affiliateBlocked) không tính vào combo: C không được giảm', async () => {
    const out = await run([item('A'), item('B'), item('C', { affiliateBlocked: true })], ['A', 'B', 'C']);
    expect(out.perLine.vC).toBeUndefined();
    expect(out.total).toBe(40_000);
  });

  it('món chưa duyệt bán không tính vào combo; chỉ còn 1 món hợp lệ thì không còn là combo', async () => {
    const out = await run([item('A'), item('B', { approvalStatus: 'PENDING' })], ['A', 'B']);
    expect(out.total).toBe(0);
  });
});
