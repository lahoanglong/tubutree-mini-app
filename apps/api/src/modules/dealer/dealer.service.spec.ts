import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DealerService, SETTLE_VISIBILITY_MARGIN_MS } from './dealer.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { SELLABLE_PANCAKE_VARIATION_WHERE } from '../cart/sellable';
import { TUBU_OWNED_VARIATION_WHERE } from '../cart/partner-goods';

// Các ca ở file này kiểm tồn kho/idempotency/hạn mức với đơn vài trăm nghìn: tắt luật đơn sỉ (tối thiểu, phí giao,
// khoá quá hạn) để chúng không phải dựng đơn 3 triệu. Luật đó có spec riêng: dealer-order-rules.spec.ts.
const ORDER_RULES_OFF: Record<string, unknown> = {
  'dealer.min_order_value_vnd': 0,
  'dealer.shipping_fee_below_threshold_vnd': 0,
  'dealer.block_credit_when_overdue': false,
};

function makeConfig(values: Record<string, unknown> = {}): SystemConfigService {
  const all = { ...ORDER_RULES_OFF, ...values };
  return {
    get: async <T>(key: string, fb?: T): Promise<T> => (key in all ? all[key] : fb) as T,
  } as unknown as SystemConfigService;
}

function prismaForPricelist(user: unknown, tier: unknown, variations: unknown[]) {
  return {
    user: { findUniqueOrThrow: jest.fn().mockResolvedValue(user) },
    dealerTier: { findUnique: jest.fn().mockResolvedValue(tier) },
    variation: { findMany: jest.fn().mockResolvedValue(variations) },
  } as unknown as PrismaService;
}

const variation = (id: string, retail: number) => ({
  id,
  sku: `SKU-${id}`,
  name: '500ml',
  retailPrice: retail,
  stock: 10,
  isActive: true,
  product: { name: `SP ${id}`, brand: 'Pơ Lang', isActive: true, approvalStatus: 'APPROVED' },
});

describe('DealerService.pricelist', () => {
  it('mỗi dòng kèm ảnh món; món chưa có ảnh thì null', async () => {
    const pictured = variation('v1', 200000);
    const prisma = prismaForPricelist({ id: 'd1', role: 'DEALER', metadata: null }, null, [
      { ...pictured, product: { ...pictured.product, thumbnail: 'https://img/v1.jpg' } },
      variation('v2', 100000),
    ]);
    const rows = await new DealerService(prisma, makeConfig()).pricelist('d1');
    expect(rows.map((r) => r.thumbnail)).toEqual(['https://img/v1.jpg', null]);
  });

  it('áp chiết khấu theo tier (default 25%)', async () => {
    const prisma = prismaForPricelist(
      { id: 'd1', role: 'DEALER', metadata: { dealerTierId: 't1' } },
      { id: 't1', discountRules: { default: 0.25 } },
      [variation('v1', 200000)],
    );
    const rows = await new DealerService(prisma, makeConfig()).pricelist('d1');
    expect(rows[0]!.dealerPrice).toBe(150000); // 200k * (1-0.25)
    expect(rows[0]!.discountPct).toBe(25);
  });

  it('kẹp chiết khấu theo trần max_discount_pct', async () => {
    const prisma = prismaForPricelist(
      { id: 'd1', role: 'DEALER', metadata: { dealerTierId: 't1' } },
      { id: 't1', discountRules: { default: 0.9 } }, // 90% nhưng trần 45%
      [variation('v1', 200000)],
    );
    const rows = await new DealerService(prisma, makeConfig({ 'dealer.max_discount_pct': 0.45 })).pricelist('d1');
    expect(rows[0]!.dealerPrice).toBe(110000); // 200k * (1-0.45)
    expect(rows[0]!.discountPct).toBe(45);
  });

  it('P-T2-603: bậc chiết khấu lẻ 12,5% → discountPct 12,5 (không làm tròn thành 13), giá vẫn tính theo 12,5%', async () => {
    const prisma = prismaForPricelist(
      { id: 'd1', role: 'DEALER', metadata: { dealerTierId: 't1' } },
      { id: 't1', discountRules: { default: 0.125 } },
      [variation('v1', 200000)],
    );
    const rows = await new DealerService(prisma, makeConfig()).pricelist('d1');
    expect(rows[0]!.dealerPrice).toBe(175000);
    expect(rows[0]!.discountPct).toBe(12.5);
  });

  it('chặn user không phải DEALER', async () => {
    const prisma = prismaForPricelist({ id: 'u1', role: 'CUSTOMER', metadata: null }, null, []);
    await expect(new DealerService(prisma, makeConfig()).pricelist('u1')).rejects.toThrow();
  });

  it('chỉ trả variation còn bán được: SP ngừng bán/chưa duyệt không vào bảng giá để khỏi mời đặt trước rồi bị PRODUCT_DISCONTINUED', async () => {
    const prisma = prismaForPricelist(
      { id: 'd1', role: 'DEALER', metadata: null },
      null,
      [variation('v1', 200000)],
    );
    await new DealerService(prisma, makeConfig()).pricelist('d1');
    const findMany = (prisma as unknown as { variation: { findMany: jest.Mock } }).variation.findMany;
    expect(findMany.mock.calls[0]![0].where).toEqual({ AND: [SELLABLE_PANCAKE_VARIATION_WHERE, TUBU_OWNED_VARIATION_WHERE] });
  });

  it('Q8 S2: hàng của gian hàng đối tác (tự giao hoặc Tubu giao hộ) không lên bảng giá đại lý', async () => {
    const prisma = prismaForPricelist({ id: 'd1', role: 'DEALER', metadata: null }, null, []);
    await new DealerService(prisma, makeConfig()).pricelist('d1');
    const findMany = (prisma as unknown as { variation: { findMany: jest.Mock } }).variation.findMany;
    expect(findMany.mock.calls[0]![0].where.AND).toContainEqual({ product: { storefrontId: null } });
  });

  it('thứ tự cố định theo tên SP, tên biến thể rồi id: không sắp thì Postgres trả tuỳ ý, bảng giá đổi chỗ giữa các lần tải', async () => {
    const prisma = prismaForPricelist({ id: 'd1', role: 'DEALER', metadata: null }, null, []);
    await new DealerService(prisma, makeConfig()).pricelist('d1');
    const findMany = (prisma as unknown as { variation: { findMany: jest.Mock } }).variation.findMany;
    expect(findMany.mock.calls[0]![0].orderBy).toEqual([{ product: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }]);
  });
});

describe('DealerService.quarterlyReport (thưởng doanh số quý)', () => {
  // Doanh số quý = đơn ĐÃ CHỐT (đã thanh toán + đã giao) — xem dealer-reward-claim.spec.ts cho
  // các ca đơn chưa thanh toán / còn tự huỷ được.
  function prismaForReport(revenue: number, shippingFee = 0) {
    return {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'd1', role: 'DEALER', metadata: null }) },
      dealerTier: { findUnique: jest.fn().mockResolvedValue(null) },
      order: {
        findMany: jest.fn().mockResolvedValue([{ id: 'o1', total: revenue + shippingFee, shippingFee, status: 'DELIVERED', paymentStatus: 'PAID' }]),
      },
      dealerCreditLedger: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
  }

  it('110tr → đạt bậc 100tr = 3%', async () => {
    const r = await new DealerService(prismaForReport(110_000_000), makeConfig()).quarterlyReport('d1');
    expect(r.bonusPct).toBe(3);
    expect(r.bonusAmount).toBe(3_300_000);
    expect(r.nextTier?.pct).toBe(4); // bậc kế là 200tr→4%
  });

  it('30tr → chưa đạt bậc nào = 0%, nextTier 50tr→2%', async () => {
    const r = await new DealerService(prismaForReport(30_000_000), makeConfig()).quarterlyReport('d1');
    expect(r.bonusPct).toBe(0);
    expect(r.bonusAmount).toBe(0);
    expect(r.nextTier?.min).toBe(50_000_000);
  });

  it('250tr → bậc cao nhất 200tr = 4%, không còn nextTier', async () => {
    const r = await new DealerService(prismaForReport(250_000_000), makeConfig()).quarterlyReport('d1');
    expect(r.bonusPct).toBe(4);
    expect(r.nextTier).toBeNull();
  });

  it('doanh số chỉ tính tiền hàng: hàng thiếu 10.000đ tới bậc 100tr, cộng phí ship 19.000đ vẫn ở bậc 2%', async () => {
    const r = await new DealerService(prismaForReport(99_990_000, 19_000), makeConfig()).quarterlyReport('d1');
    expect(r.revenue).toBe(99_990_000);
    expect(r.bonusPct).toBe(2);
    expect(r.nextTier?.min).toBe(100_000_000);
  });
});

describe('DealerService.payoutQuarterlyBonuses (cron trả thưởng quý)', () => {
  const TIERS = [
    { min: 50_000_000, pct: 2 },
    { min: 100_000_000, pct: 3 },
    { min: 200_000_000, pct: 4 },
  ];
  // 2026-04-15 → quý vừa kết thúc = Q1/2026 (theo giờ VN).
  const NOW = new Date('2026-04-15T00:00:00Z');

  function prismaForPayout(over: Record<string, unknown> = {}) {
    const base: Record<string, unknown> = {
      user: { findMany: jest.fn().mockResolvedValue([]) },
      order: { findMany: jest.fn().mockResolvedValue([]) },
      orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
      dealerCreditLedger: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
      },
      dealerQuarterBonusTier: { findUnique: jest.fn().mockResolvedValue(null), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const prisma: Record<string, unknown> = { ...base, ...over };
    // tx = chính mock (đủ để kiểm thứ tự khoá → đọc doanh số → ghi trong CÙNG transaction).
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => unknown) => cb(prisma));
    return prisma as unknown as PrismaService;
  }

  // Payout vs huỷ đơn chạy đồng thời: payout đọc doanh số (còn gồm đơn X) → lần huỷ X chưa thấy dòng
  // QUARTER_BONUS (payout chưa commit) nên không thu hồi → payout ghi thưởng tính cả X. Khoá advisory
  // theo (đại lý, quý) chung với clawbackQuarterBonusForOrder xếp 2 bên thành tuần tự.
  it('mỗi đại lý: khoá advisory hashtext("userId:quý") rồi mới đọc doanh số + ghi thưởng, TRONG 1 transaction', async () => {
    const prisma = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(120_000_000),
    });
    await new DealerService(prisma, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS })).payoutQuarterlyBonuses(NOW);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const exec = prisma.$executeRaw as unknown as jest.Mock;
    const lock = exec.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    expect(lock[0].join('?')).toMatch(/pg_advisory_xact_lock\(hashtext\(/);
    expect(lock.slice(1)).toEqual(['d1:Q1/2026']);
    const volumeRead = (prisma.order.findMany as jest.Mock).mock.invocationCallOrder[0]!;
    const insert = (prisma.dealerCreditLedger.create as jest.Mock).mock.invocationCallOrder[0]!;
    expect(exec.mock.invocationCallOrder[0]).toBeLessThan(volumeRead);
    expect(volumeRead).toBeLessThan(insert);
  });
  /** Đơn quý trước đã chốt (đã thanh toán + đã giao) tiền hàng `goods`, chốt ở `settledAt` (mặc định giữa quý). */
  const settledOrders = (goods: number, shippingFee = 0, settledAt = new Date('2026-02-10T03:00:00Z')) => ({
    findMany: jest.fn().mockResolvedValue([
      { id: 'o1', total: goods + shippingFee, shippingFee, status: 'DELIVERED', paymentStatus: 'PAID', createdAt: settledAt, paidAt: settledAt },
    ]),
  });

  it('thưởng tính trên tiền hàng: hàng 99,99tr + phí ship 19.000đ → bậc 2%, không lên 3%', async () => {
    const prisma = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(99_990_000, 19_000),
    });
    await new DealerService(prisma, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS })).payoutQuarterlyBonuses(NOW);
    const led = (prisma.dealerCreditLedger.create as jest.Mock).mock.calls[0][0].data;
    expect(led.delta).toBe(-1_999_800); // 99,99tr × 2%
  });

  it('ghi createdAt = giờ chạy − biên; đơn chốt trong biên (có thể chưa commit lúc đọc) để trả bù trả', async () => {
    const seenBy = new Date(NOW.getTime() - SETTLE_VISIBILITY_MARGIN_MS);
    const within = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(120_000_000, 0, seenBy),
    });
    await new DealerService(within, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS })).payoutQuarterlyBonuses(NOW);
    expect((within.dealerCreditLedger.create as jest.Mock).mock.calls[0][0].data).toMatchObject({ delta: -3_600_000, createdAt: seenBy });

    const late = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(120_000_000, 0, new Date(seenBy.getTime() + 1)),
    });
    const r = await new DealerService(late, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS })).payoutQuarterlyBonuses(NOW);
    expect(r.paid).toBe(0);
    expect(late.dealerCreditLedger.create).not.toHaveBeenCalled();
  });

  it('`now` ở tương lai không đẩy mốc qua giờ thật', async () => {
    const prisma = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(120_000_000, 0, new Date('2026-02-10T03:00:00Z')),
    });
    const before = Date.now();
    await new DealerService(prisma, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS })).payoutQuarterlyBonuses(new Date('2099-04-15T00:00:00Z'));
    const stamped = (prisma.dealerCreditLedger.create as jest.Mock).mock.calls[0][0].data.createdAt as Date;
    expect(stamped.getTime()).toBeGreaterThanOrEqual(before - SETTLE_VISIBILITY_MARGIN_MS);
    expect(stamped.getTime()).toBeLessThanOrEqual(Date.now() - SETTLE_VISIBILITY_MARGIN_MS);
  });

  it('đại lý đạt mốc → cộng thưởng (delta âm = giảm công nợ) + thông báo', async () => {
    const prisma = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(120_000_000),
    });
    const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    const r = await new DealerService(prisma, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS }), notifications as never).payoutQuarterlyBonuses(NOW);
    expect(r).toEqual({ paid: 1, quarter: 'Q1/2026', failed: 0 });
    const led = (prisma.dealerCreditLedger.create as jest.Mock).mock.calls[0][0].data;
    expect(led).toMatchObject({ userId: 'd1', delta: -3_600_000, refType: 'QUARTER_BONUS', refId: 'Q1/2026' }); // 120tr × 3%
    expect(notifications.notify).toHaveBeenCalledWith('d1', 'DEALER_BONUS_PAID', expect.objectContaining({ quarter: 'Q1/2026' }));
  });

  it('doanh số dưới mốc thấp nhất → KHÔNG cộng thưởng', async () => {
    const prisma = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(10_000_000),
    });
    const r = await new DealerService(prisma, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS })).payoutQuarterlyBonuses(NOW);
    expect(r.paid).toBe(0);
    expect(prisma.dealerCreditLedger.create).not.toHaveBeenCalled();
  });

  it('đã trả thưởng quý này rồi → idempotent skip', async () => {
    const prisma = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(120_000_000),
      dealerCreditLedger: { findFirst: jest.fn().mockResolvedValue({ id: 'existing' }), findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({}) },
    });
    const r = await new DealerService(prisma, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS })).payoutQuarterlyBonuses(NOW);
    expect(r.paid).toBe(0);
    expect(prisma.dealerCreditLedger.create).not.toHaveBeenCalled();
    const where = (prisma.dealerCreditLedger.findFirst as jest.Mock).mock.calls[0][0].where;
    expect(where).toMatchObject({ userId: 'd1' });
    expect(where.OR).toEqual([
      { refType: 'QUARTER_BONUS', refId: 'Q1/2026' },
      { refType: 'QUARTER_BONUS_TOPUP', refId: { startsWith: 'Q1/2026:topup:' } },
    ]);
  });

  // Việc 4 (audit round 2): findFirst rồi create không transaction — 2 lượt chạy cron/manual
  // chồng nhau có thể cùng qua check "chưa trả thưởng" trước khi lượt đầu commit. Unique
  // (userId,refType,refId) chặn ở DB, lượt thua ăn P2002 → phải coi như ĐÃ trả thưởng (bỏ qua,
  // KHÔNG throw để không chặn các dealer khác trong cùng lượt chạy).
  it('race double-pay (P2002 khi create) → bỏ qua dealer đó, không throw, không đếm paid/notify trùng', async () => {
    const { Prisma } = jest.requireActual('@prisma/client');
    const p2002 = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
    const prisma = prismaForPayout({
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]) },
      order: settledOrders(120_000_000),
      // findFirst vẫn trả null (pre-check chưa thấy — lượt kia chưa commit lúc pre-check chạy),
      // nhưng create() đụng unique constraint do lượt kia đã thắng race.
      dealerCreditLedger: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockRejectedValue(p2002) },
    });
    const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    const r = await new DealerService(prisma, makeConfig({ 'dealer.quarterly_bonus_tiers': TIERS }), notifications as never).payoutQuarterlyBonuses(NOW);
    expect(r).toEqual({ paid: 0, quarter: 'Q1/2026', failed: 0 });
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe('DealerService.apply (Việc 3 — TOCTOU khi đăng ký đại lý)', () => {
  it('W319c: tài khoản chỉ-OTP (zaloId null) không nộp đơn đại lý được, không tạo đơn', async () => {
    const create = jest.fn();
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ phone: '0900000000', zaloId: null }) },
      dealerApplication: { findFirst: jest.fn().mockResolvedValue(null), create },
    } as unknown as PrismaService;
    await expect(new DealerService(prisma, makeConfig()).apply('u1', { businessName: 'A' } as never)).rejects.toThrow(/chỉ đăng nhập bằng mã SMS/);
    expect(create).not.toHaveBeenCalled();
  });

  it('race 2 request apply() đồng thời (P2002 khi create) → message thân thiện, không lộ lỗi DB thô', async () => {
    const { Prisma } = jest.requireActual('@prisma/client');
    const p2002 = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ phone: '0900000000', zaloId: 'z1' }) },
      dealerApplication: {
        // findFirst pre-check chưa thấy đơn PENDING (request kia chưa commit lúc check chạy),
        // nhưng create() đụng partial unique index dealer_applications_pending_user_key.
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockRejectedValue(p2002),
      },
    } as unknown as PrismaService;
    const dto = {
      businessName: 'Cty A', ownerName: 'A', phone: '0900000000', address: 'HN',
      cccdFrontUrl: 'f.jpg', cccdBackUrl: 'b.jpg',
    };
    await expect(new DealerService(prisma, makeConfig()).apply('u1', dto as never)).rejects.toThrow(
      'Bạn đã có đơn đăng ký đang chờ duyệt.',
    );
  });

  it('đã có đơn chờ duyệt (pre-check hoặc P2002) → 400 mang code DEALER_APPLICATION_PENDING', async () => {
    const { Prisma } = jest.requireActual('@prisma/client');
    const p2002 = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
    const dto = {
      businessName: 'Cty A', ownerName: 'A', phone: '0900000000', address: 'HN',
      cccdFrontUrl: 'f.jpg', cccdBackUrl: 'b.jpg',
    };
    const mk = (findFirst: unknown, create: unknown) =>
      ({
        user: { findUnique: jest.fn().mockResolvedValue({ phone: '0900000000', zaloId: 'z1' }) },
        dealerApplication: { findFirst, create },
      }) as unknown as PrismaService;
    for (const prisma of [
      mk(jest.fn().mockResolvedValue({ id: 'a1' }), jest.fn()),
      mk(jest.fn().mockResolvedValue(null), jest.fn().mockRejectedValue(p2002)),
    ]) {
      const err = await new DealerService(prisma, makeConfig()).apply('u1', dto as never).catch((e) => e);
      expect(err.getStatus()).toBe(400);
      expect(err.getResponse()).toEqual({ code: 'DEALER_APPLICATION_PENDING', message: 'Bạn đã có đơn đăng ký đang chờ duyệt.' });
    }
  });

  it('không có đơn PENDING, create() thành công bình thường → trả đơn mới tạo', async () => {
    const created = { id: 'app1', userId: 'u1', status: 'PENDING' };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ phone: null, zaloId: 'z1' }) },
      dealerApplication: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(created),
      },
    } as unknown as PrismaService;
    const dto = {
      businessName: 'Cty A', ownerName: 'A', phone: '0900000000', address: 'HN',
      cccdFrontUrl: 'f.jpg', cccdBackUrl: 'b.jpg',
    };
    const out = await new DealerService(prisma, makeConfig()).apply('u1', dto as never);
    expect(out).toEqual(created);
    const select = (prisma.dealerApplication.create as jest.Mock).mock.calls[0][0].select;
    expect(select).toBeDefined();
    for (const col of ['cccdFrontUrl', 'cccdBackUrl', 'storeFrontUrl']) expect(select[col]).toBeUndefined();
  });
});

describe('DealerService.apply — chỉ user thật', () => {
  const dto = { businessName: 'Cty A', ownerName: 'A', phone: '0900000000', address: 'HN', cccdFrontUrl: 'f', cccdBackUrl: 'b' };
  it.each([
    ['khách guest_ không SĐT', { phone: null, zaloId: 'guest_dev1' }],
    ['không tìm thấy user', null],
  ])('%s → BadRequest, không tạo hồ sơ, không báo admin', async (_l, user) => {
    const create = jest.fn();
    const notify = jest.fn();
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      dealerApplication: { findFirst: jest.fn().mockResolvedValue(null), create },
    } as unknown as PrismaService;
    await expect(new DealerService(prisma, makeConfig(), { notify } as never).apply('u1', dto as never)).rejects.toThrow(
      'Đăng nhập Zalo để đăng ký đại lý.',
    );
    expect(create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});

// DealerService.reportCreditPayment / adminRecordCreditPayment (A5-09 — đại lý "Báo đã CK" không
// còn tự trừ nợ): xem dealer-credit-payment.spec.ts.

/**
 * Mock cho `reserveAvailableVariationStock` (catalog/variation-stock.ts): luôn giữ được ĐỦ số
 * yêu cầu (không backorder) — dùng cho mọi test không tập trung vào tồn kho. `$queryRaw` là
 * tagged template nên tham số số (quantity) lặp lại nhiều lần với cùng giá trị; lọc theo
 * `typeof === 'number'` lấy đúng nó bất kể lặp bao nhiêu lần.
 */
function fullReserveQueryRaw() {
  return jest.fn(async (_strings: unknown, ...vals: unknown[]) => {
    const desired = vals.find((v) => typeof v === 'number') as number | undefined;
    return [{ reserved: desired ?? 0 }];
  });
}

const DEALER_ADDRESS = {
  id: 'addr1',
  recipient: 'Đại lý Hoa Mai',
  phone: '0911111111',
  street: '5 Trần Phú',
  ward: 'Phường Hải Châu',
  district: '',
  province: 'Đà Nẵng',
  provinceCode: '84_VN48',
  districtCode: '',
  wardCode: '84_VN4820',
};

/** Sổ địa chỉ của đại lý: kho Pancake cần tên/SĐT/địa chỉ người nhận cho đơn đại lý (SELLER-2). */
function dealerAddressBook(address: typeof DEALER_ADDRESS | null = DEALER_ADDRESS, application: Record<string, unknown> | null = null) {
  return {
    address: { findFirst: jest.fn().mockResolvedValue(address) },
    dealerApplication: { findFirst: jest.fn().mockResolvedValue(application) },
  };
}

describe('DealerService.placeOrder idempotency (chống double-submit đơn CREDIT)', () => {
  function prismaForOrder() {
    const orderCreate = jest.fn().mockResolvedValue({ id: 'o1' });
    const base: Record<string, unknown> = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'd1', role: 'DEALER', metadata: null }) },
      dealerTier: { findUnique: jest.fn().mockResolvedValue(null) },
      variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1', isActive: true, retailPrice: 100000, dealerPrices: null, name: '500ml', product: { name: 'SP', isActive: true, approvalStatus: 'APPROVED' } }]) },
      order: {
        create: orderCreate,
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', items: [] }),
      },
      dealerCreditLedger: { aggregate: jest.fn().mockResolvedValue({ _sum: { delta: 0 } }), create: jest.fn().mockResolvedValue({}) },
      ...dealerAddressBook(),
    };
    // Giữ chỗ tồn kho đi bằng SQL thô (catalog/variation-stock.ts) — $queryRaw trả số giữ được.
    const queryRaw = fullReserveQueryRaw();
    base.$queryRaw = queryRaw;
    base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown) => cb(base));
    return { prisma: base as unknown as PrismaService, orderCreate, queryRaw };
  }

  it('key đã tồn tại (đơn đã tạo trước đó) → trả lại đơn cũ, KHÔNG tạo đơn/ghi công nợ lần 2', async () => {
    const { prisma, orderCreate } = prismaForOrder();
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({ id: 'o-existing', userId: 'd1' });
    (prisma.order.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'o-existing', items: [] });
    const r = await new DealerService(prisma, makeConfig()).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never,
      'idem-key-1',
    );
    expect((r as { id: string }).id).toBe('o-existing');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('Q8 S2: đặt hàng của gian hàng đối tác theo giá đại lý → PARTNER_GOODS_NOT_ELIGIBLE, không giữ kho, không tạo đơn', async () => {
    const { prisma, orderCreate, queryRaw } = prismaForOrder();
    (prisma.variation.findMany as jest.Mock).mockResolvedValue([
      { id: 'v1', isActive: true, retailPrice: 100000, dealerPrices: null, name: '500ml', product: { name: 'Mật ong rừng', isActive: true, approvalStatus: 'APPROVED', storefrontId: 'sf-doi-tac' } },
    ]);
    await expect(
      new DealerService(prisma, makeConfig()).placeOrder('d1', { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never),
    ).rejects.toMatchObject({
      response: {
        code: 'PARTNER_GOODS_NOT_ELIGIBLE',
        message: 'Sản phẩm "Mật ong rừng" là hàng của gian hàng đối tác, không bán theo giá đại lý. Hàng của gian hàng đối tác chỉ bán theo giá lẻ niêm yết.',
      },
    });
    expect((prisma.variation.findMany as jest.Mock).mock.calls[0]![0].include.product.select.storefrontId).toBe(true);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('SP ngừng bán / chưa duyệt → PRODUCT_DISCONTINUED, không giữ kho, không tạo đơn (C-007)', async () => {
    for (const [isActive, product] of [
      [false, { name: 'SP', isActive: true, approvalStatus: 'APPROVED' }],
      [true, { name: 'SP', isActive: false, approvalStatus: 'APPROVED' }],
      [true, { name: 'SP', isActive: true, approvalStatus: 'REJECTED' }],
      [true, { name: 'SP', isActive: true, approvalStatus: 'PENDING_REVIEW' }],
    ] as const) {
      const { prisma, orderCreate, queryRaw } = prismaForOrder();
      (prisma.variation.findMany as jest.Mock).mockResolvedValue([
        { id: 'v1', isActive, retailPrice: 100000, dealerPrices: null, name: '500ml', product },
      ]);
      await expect(
        new DealerService(prisma, makeConfig()).placeOrder(
          'd1',
          { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never,
        ),
      ).rejects.toMatchObject({ response: { code: 'PRODUCT_DISCONTINUED' } });
      expect(queryRaw).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    }
  });

  it('đơn trả cho đại lý (đặt mới, đặt lại cùng key, danh sách) không kèm cột nội bộ: mốc thôi tự huỷ, ghi chú vận hành Pancake, cột tìm kiếm', async () => {
    const internal = {
      idempotencyKey: 'idem-3',
      pancakeOrderId: 'pk-1',
      pancakeAttention: 'Đơn CHƯA thanh toán — hệ thống thôi tự huỷ vì đã bàn giao vận chuyển.',
      pancakeAttentionAt: new Date(),
      autoCancelBlockedAt: new Date(),
      recipientSearch: 'dai ly it 1 duong it',
    };
    const row = { id: 'o1', code: 'TUBU1', total: 100000, items: [], ...internal };
    const { prisma } = prismaForOrder();
    (prisma.order.findUniqueOrThrow as jest.Mock).mockResolvedValue(row);
    (prisma.order as unknown as { findMany: jest.Mock }).findMany = jest.fn().mockResolvedValue([row]);
    const svc = new DealerService(prisma, makeConfig());
    const dto = { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never;
    const created = await svc.placeOrder('d1', dto, 'idem-3');
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({ id: 'o1', userId: 'd1' });
    const replayed = await svc.placeOrder('d1', dto, 'idem-3');
    const [listed] = await svc.listOrders('d1');
    for (const res of [created, replayed, listed]) {
      expect(res).toMatchObject({ id: 'o1', code: 'TUBU1', total: 100000 });
      for (const k of Object.keys(internal)) expect(res).not.toHaveProperty(k);
    }
  });

  it('key mới → tạo đơn bình thường + ghi idempotencyKey', async () => {
    const { prisma, orderCreate } = prismaForOrder();
    await new DealerService(prisma, makeConfig()).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never,
      'idem-key-2',
    );
    expect(orderCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ idempotencyKey: 'idem-key-2' }) }));
  });

  // P1-4 (docs/2026-09-08-review-progress.md): đơn đại lý KHÔNG được đẩy sang Pancake ở bất kỳ
  // đường nào → kho vật lý không bao giờ thấy đơn, không webhook nào khớp được để cập nhật
  // trạng thái giao hàng.
  it('tạo đơn xong → enqueuePush sang Pancake', async () => {
    const { prisma } = prismaForOrder();
    const enqueuePush = jest.fn().mockResolvedValue(undefined);
    await new DealerService(prisma, makeConfig(), undefined, { enqueuePush } as never).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never,
      'idem-key-3',
    );
    expect(enqueuePush).toHaveBeenCalledWith('o1');
  });

  it('enqueuePush lỗi → đơn + công nợ đã commit KHÔNG bị lật ngược (non-fatal)', async () => {
    const { prisma, orderCreate } = prismaForOrder();
    const enqueuePush = jest.fn().mockRejectedValue(new Error('redis down'));
    await expect(
      new DealerService(prisma, makeConfig(), undefined, { enqueuePush } as never).placeOrder(
        'd1',
        { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never,
        'idem-key-4',
      ),
    ).resolves.toBeDefined();
    expect(orderCreate).toHaveBeenCalled();
  });

  it('trả lại đơn cũ theo idempotency → KHÔNG đẩy Pancake lần nữa', async () => {
    const { prisma } = prismaForOrder();
    (prisma.order.findUnique as jest.Mock).mockResolvedValue({ id: 'o-existing', userId: 'd1' });
    (prisma.order.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'o-existing', items: [] });
    const enqueuePush = jest.fn().mockResolvedValue(undefined);
    await new DealerService(prisma, makeConfig(), undefined, { enqueuePush } as never).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never,
      'idem-key-1',
    );
    expect(enqueuePush).not.toHaveBeenCalled();
  });
});

describe('DealerService.rewardsProgress (hiển thị điều kiện + tiến trình)', () => {
  const NOW = new Date('2026-08-15T00:00:00Z'); // Q3/2026

  it('map period: QUARTER dùng doanh số quý, YEAR dùng năm; achieved/toGo đúng', async () => {
    // 30tr trong Q3 + 90tr trong Q1 → quý (Q3) = 30tr, năm = 120tr. Lọc theo khung createdAt như DB.
    const rows = [
      { id: 'o-q3', total: 30_000_000, shippingFee: 0, status: 'DELIVERED', paymentStatus: 'PAID', createdAt: new Date('2026-08-01T03:00:00Z') },
      { id: 'o-q1', total: 90_000_000, shippingFee: 0, status: 'DELIVERED', paymentStatus: 'PAID', createdAt: new Date('2026-02-01T03:00:00Z') },
    ];
    const findMany = jest.fn(async ({ where }: { where: { createdAt: { gte: Date; lt: Date } } }) =>
      rows.filter((o) => o.createdAt >= where.createdAt.gte && o.createdAt < where.createdAt.lt),
    );
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'd1', role: 'DEALER', metadata: null }) },
      dealerTier: { findUnique: jest.fn() },
      order: { findMany },
      dealerCreditLedger: { findMany: jest.fn().mockResolvedValue([]) },
      dealerRewardClaim: { findMany: jest.fn().mockResolvedValue([]) },
      dealerReward: { findMany: jest.fn().mockResolvedValue([
        { id: 'r1', type: 'TOUR', title: 'Tour', description: null, threshold: 50_000_000, period: 'QUARTER', sortOrder: 0 },
        { id: 'r2', type: 'GIFT', title: 'Quà năm', description: null, threshold: 100_000_000, period: 'YEAR', sortOrder: 1 },
      ]) },
    } as unknown as PrismaService;
    const out = await new DealerService(prisma, makeConfig()).rewardsProgress('d1', NOW);
    const r1 = out.rewards.find((r) => r.id === 'r1' && r.isCurrentPeriod)!;
    const r2 = out.rewards.find((r) => r.id === 'r2' && r.isCurrentPeriod)!;
    expect(r1.volume).toBe(30_000_000);
    expect(r1.achieved).toBe(false);
    expect(r1.toGo).toBe(20_000_000);
    expect(r2.volume).toBe(120_000_000);
    expect(r2.achieved).toBe(true);
    expect(r2.toGo).toBe(0);
  });

  it('chặn nếu không phải đại lý', async () => {
    const prisma = { user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ role: 'CUSTOMER' }) } } as unknown as PrismaService;
    await expect(new DealerService(prisma, makeConfig()).rewardsProgress('u1', NOW)).rejects.toThrow();
  });
});

// DealerService.claimReward: xem dealer-reward-claim.spec.ts (lưu claim, idempotent, gia hạn, admin duyệt).

/**
 * Đơn đại lý là đường tạo đơn DUY NHẤT không trừ tồn kho — trong khi đường HUỶ đơn dùng chung
 * `OrderReversalService` thì lại CỘNG kho cho mọi item. Đặt một đơn đại lý rồi huỷ là in ra tồn
 * kho từ không khí, và trước lúc huỷ thì khách lẻ vẫn thấy hàng đã bán cho đại lý là "còn".
 */
describe('DealerService.placeOrder — tồn kho', () => {
  /** `reservedAmount`: số đơn vị `reserveAvailableVariationStock` giữ được (kịch bản thiếu hàng). */
  function prismaForStock(reservedAmount?: number) {
    const orderCreate = jest.fn().mockImplementation(async ({ data }: { data: { items: { create: unknown[] } } }) => ({
      id: 'o1',
      items: data.items.create,
    }));
    const queryRaw = jest.fn(async (_strings: unknown, ...vals: unknown[]) => {
      const desired = vals.find((v) => typeof v === 'number') as number | undefined;
      const reserved = reservedAmount ?? desired ?? 0;
      return [{ reserved: Math.min(reserved, desired ?? 0) }];
    });
    const base: Record<string, unknown> = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'd1', role: 'DEALER', metadata: null }) },
      dealerTier: { findUnique: jest.fn().mockResolvedValue(null) },
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', isActive: true, retailPrice: 100000, dealerPrices: null, name: '500ml', product: { name: 'SP', isActive: true, approvalStatus: 'APPROVED' } },
        ]),
      },
      order: {
        create: orderCreate,
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          items: [],
        })),
      },
      dealerCreditLedger: { aggregate: jest.fn().mockResolvedValue({ _sum: { delta: 0 } }), create: jest.fn().mockResolvedValue({}) },
      $queryRaw: queryRaw,
      ...dealerAddressBook(),
    };
    base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown) => cb(base));
    return { prisma: base as unknown as PrismaService, orderCreate, queryRaw };
  }

  it('đủ hàng → giữ hết, backorderedQty=0, đẩy Pancake ngay', async () => {
    const { prisma, orderCreate } = prismaForStock();
    const enqueuePush = jest.fn().mockResolvedValue(undefined);
    await new DealerService(prisma, makeConfig(), undefined, { enqueuePush } as never).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 4 }], paymentMethod: 'PREPAID' } as never,
    );
    const call = orderCreate.mock.calls[0]![0] as { data: { items: { create: Record<string, unknown>[] } } };
    expect(call.data.items.create).toEqual([expect.objectContaining({ variationId: 'v1', quantity: 4, backorderedQty: 0 })]);
    expect(enqueuePush).toHaveBeenCalledWith('o1');
  });

  it('mã đơn đại lý là mã ngắn DL + 4 ký tự, khác dạng TB của khách lẻ', async () => {
    const { prisma, orderCreate } = prismaForStock();
    await new DealerService(prisma, makeConfig()).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 4 }], paymentMethod: 'PREPAID' } as never,
    );
    const call = orderCreate.mock.calls[0]![0] as { data: { code: string } };
    expect(call.data.code).toMatch(/^DL[2-9A-HJ-NP-Z]{4}$/);
  });

  it('thiếu hàng một phần → vẫn tạo đơn, ghi backorderedQty đúng số còn thiếu, KHÔNG đẩy Pancake', async () => {
    const { prisma, orderCreate } = prismaForStock(1); // kho chỉ còn 1, đặt 4
    const enqueuePush = jest.fn().mockResolvedValue(undefined);
    await new DealerService(prisma, makeConfig(), undefined, { enqueuePush } as never).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 4 }], paymentMethod: 'PREPAID' } as never,
    );
    const call = orderCreate.mock.calls[0]![0] as { data: { items: { create: Record<string, unknown>[] } } };
    expect(call.data.items.create).toEqual([expect.objectContaining({ variationId: 'v1', quantity: 4, backorderedQty: 3 })]);
    expect(enqueuePush).not.toHaveBeenCalled(); // kho vật lý chưa đủ để soạn hàng
  });

  it('hết sạch hàng → vẫn tạo đơn (KHÔNG từ chối như trước), backorderedQty = toàn bộ số lượng', async () => {
    const { prisma, orderCreate } = prismaForStock(0);
    const r = await new DealerService(prisma, makeConfig()).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 4 }], paymentMethod: 'PREPAID' } as never,
    );
    expect(r).toBeDefined(); // không throw
    const call = orderCreate.mock.calls[0]![0] as { data: { items: { create: Record<string, unknown>[] } } };
    expect(call.data.items.create).toEqual([expect.objectContaining({ backorderedQty: 4 })]);
  });

  it('giá tính đủ 100% số lượng đặt kể cả phần đặt trước — đại lý không trả thêm khi hàng về', async () => {
    const { prisma, orderCreate } = prismaForStock(0); // hết sạch, toàn bộ là backorder
    await new DealerService(prisma, makeConfig()).placeOrder(
      'd1',
      { items: [{ variationId: 'v1', quantity: 4 }], paymentMethod: 'PREPAID' } as never,
    );
    const created = orderCreate.mock.calls[0]![0] as {
      data: { subtotal: number; discount: number; total: number; shippingFee: number; items: { create: { unitPrice: number; total: number; paidTotal: number }[] } };
    };
    // 100000 x 0.8 (chiết khấu mặc định 20%, không tier) x 4 = 320000 — GIỐNG HỆT giá khi đủ
    // hàng, không bị tính khác vì có phần đặt trước. Chiết khấu thương mại là dòng giảm trên đơn
    // (tiền hàng gốc 400000 − 80000), đơn giá dòng giữ giá lẻ.
    expect(created.data.subtotal).toBe(400000);
    expect(created.data.discount).toBe(80000);
    expect(created.data.subtotal - created.data.discount).toBe(320000);
    expect(created.data.total).toBe(320000 + created.data.shippingFee);
    expect(created.data.items.create[0]!.unitPrice).toBe(100000);
    expect(created.data.items.create[0]!.total).toBe(400000);
    expect(created.data.items.create[0]!.paidTotal).toBe(320000);
  });
});

describe('DealerService.placeOrder — hạn mức công nợ (C-008)', () => {
  function prismaForCredit(tier: { id: string; creditLimit: number } | null, currentDebt = 0) {
    const orderCreate = jest.fn().mockResolvedValue({ id: 'o1' });
    const ledgerCreate = jest.fn().mockResolvedValue({});
    const base: Record<string, unknown> = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'd1',
          role: 'DEALER',
          metadata: tier ? { dealerTierId: tier.id } : null,
        }),
      },
      dealerTier: { findUnique: jest.fn().mockResolvedValue(tier) },
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', isActive: true, retailPrice: 20_000, dealerPrices: null, name: '500ml', product: { name: 'SP', slug: 'sp', isActive: true, approvalStatus: 'APPROVED' } },
        ]),
      },
      order: {
        create: orderCreate,
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', items: [] }),
      },
      dealerCreditLedger: { aggregate: jest.fn().mockResolvedValue({ _sum: { delta: currentDebt } }), create: ledgerCreate },
      $queryRaw: fullReserveQueryRaw(),
      ...dealerAddressBook(),
    };
    base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown) => cb(base));
    return { prisma: base as unknown as PrismaService, orderCreate, ledgerCreate };
  }
  const creditOrder = { items: [{ variationId: 'v1', quantity: 100_000 }], paymentMethod: 'CREDIT' } as never;

  it('đại lý KHÔNG có tier → hạn mức = 0: từ chối đơn CREDIT, không tạo đơn, không ghi công nợ', async () => {
    const { prisma, orderCreate, ledgerCreate } = prismaForCredit(null);
    await expect(new DealerService(prisma, makeConfig()).placeOrder('d1', creditOrder)).rejects.toThrow(/chưa được gán bậc/);
    expect(orderCreate).not.toHaveBeenCalled();
    expect(ledgerCreate).not.toHaveBeenCalled();
  });

  it('đại lý không tier vẫn đặt được đơn trả trước (PREPAID)', async () => {
    const { prisma, orderCreate } = prismaForCredit(null);
    await new DealerService(prisma, makeConfig()).placeOrder('d1', {
      items: [{ variationId: 'v1', quantity: 1 }],
      paymentMethod: 'PREPAID',
    } as never);
    expect(orderCreate).toHaveBeenCalled();
  });

  it('có tier, đơn vượt hạn mức → vẫn từ chối "Vượt hạn mức công nợ"', async () => {
    const { prisma, orderCreate } = prismaForCredit({ id: 't1', creditLimit: 1_000_000 });
    await expect(new DealerService(prisma, makeConfig()).placeOrder('d1', creditOrder)).rejects.toThrow('Vượt hạn mức công nợ.');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('có tier, trong hạn mức → ghi đơn CREDIT + công nợ', async () => {
    const { prisma, orderCreate, ledgerCreate } = prismaForCredit({ id: 't1', creditLimit: 1_000_000 });
    await new DealerService(prisma, makeConfig()).placeOrder('d1', {
      items: [{ variationId: 'v1', quantity: 10 }],
      paymentMethod: 'CREDIT',
    } as never);
    expect(orderCreate).toHaveBeenCalled();
    expect(ledgerCreate).toHaveBeenCalled();
  });
});

describe('DealerService.placeOrder — người nhận cho kho (SELLER-2)', () => {
  function prismaWith(book: ReturnType<typeof dealerAddressBook>) {
    const orderCreate = jest.fn().mockResolvedValue({ id: 'o1' });
    const base: Record<string, unknown> = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'd1', role: 'DEALER', metadata: null }) },
      dealerTier: { findUnique: jest.fn().mockResolvedValue(null) },
      variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1', isActive: true, retailPrice: 100000, dealerPrices: null, name: '500ml', product: { name: 'SP', isActive: true, approvalStatus: 'APPROVED' } }]) },
      order: {
        create: orderCreate,
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', items: [] }),
      },
      dealerCreditLedger: { aggregate: jest.fn().mockResolvedValue({ _sum: { delta: 0 } }), create: jest.fn().mockResolvedValue({}) },
      $queryRaw: fullReserveQueryRaw(),
      ...book,
    };
    base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown) => cb(base));
    return { prisma: base as unknown as PrismaService, orderCreate };
  }
  const dto = { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'PREPAID' } as never;

  it('lưu tên/SĐT/địa chỉ từ sổ địa chỉ vào đơn (thay vì chỉ ghi chú "giao theo hợp đồng")', async () => {
    const { prisma, orderCreate } = prismaWith(dealerAddressBook());
    await new DealerService(prisma, makeConfig()).placeOrder('d1', dto);
    expect(orderCreate.mock.calls[0][0].data.shippingAddress).toMatchObject({
      recipient: 'Đại lý Hoa Mai',
      phone: '0911111111',
      street: '5 Trần Phú',
      provinceCode: '84_VN48',
      wardCode: '84_VN4820',
      note: 'Giao theo hợp đồng đại lý',
    });
  });

  it('sổ địa chỉ trống → dùng địa chỉ trong hồ sơ đại lý đã duyệt', async () => {
    const app = { businessName: 'Cty Hoa Mai', ownerName: 'Lê C', phone: '0922222222', address: '9 Lý Thường Kiệt, Huế' };
    const { prisma, orderCreate } = prismaWith(dealerAddressBook(null, app));
    await new DealerService(prisma, makeConfig()).placeOrder('d1', dto);
    expect(orderCreate.mock.calls[0][0].data.shippingAddress).toMatchObject({
      recipient: 'Lê C (Cty Hoa Mai)',
      phone: '0922222222',
      street: '9 Lý Thường Kiệt, Huế',
    });
  });

  it('không có địa chỉ nào → từ chối, không tạo đơn', async () => {
    const { prisma, orderCreate } = prismaWith(dealerAddressBook(null, null));
    await expect(new DealerService(prisma, makeConfig()).placeOrder('d1', dto)).rejects.toThrow('Chưa có địa chỉ nhận hàng');
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('addressId không thuộc đại lý → từ chối (không lấy địa chỉ của người khác)', async () => {
    const { prisma, orderCreate } = prismaWith(dealerAddressBook(null, null));
    await expect(
      new DealerService(prisma, makeConfig()).placeOrder('d1', { ...(dto as object), addressId: 'addr-of-other' } as never),
    ).rejects.toThrow('Không tìm thấy địa chỉ nhận hàng đã chọn.');
    expect((prisma as unknown as { address: { findFirst: jest.Mock } }).address.findFirst).toHaveBeenCalledWith({
      where: { id: 'addr-of-other', userId: 'd1' },
    });
    expect(orderCreate).not.toHaveBeenCalled();
  });
});

describe('DealerService.placeOrder — chạy lại khi thua tranh khoá / trùng key', () => {
  const lost40001 = () => ({ code: 'P2010', meta: { code: '40001' }, message: 'could not serialize access' });
  const dto = { items: [{ variationId: 'v1', quantity: 1 }], paymentMethod: 'CREDIT' } as never;

  function prismaForRetry(txResults: Array<'ok' | unknown>) {
    const base: Record<string, unknown> = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'd1', role: 'DEALER', metadata: { dealerTierId: 't1' } }) },
      dealerTier: { findUnique: jest.fn().mockResolvedValue({ id: 't1', creditLimit: 1_000_000 }) },
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', isActive: true, retailPrice: 20_000, dealerPrices: null, name: '500ml', product: { name: 'SP', slug: 'sp', isActive: true, approvalStatus: 'APPROVED' } },
        ]),
      },
      order: {
        create: jest.fn().mockResolvedValue({ id: 'o1' }),
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id, items: [] })),
      },
      dealerCreditLedger: { aggregate: jest.fn().mockResolvedValue({ _sum: { delta: 0 } }), create: jest.fn().mockResolvedValue({}) },
      $queryRaw: fullReserveQueryRaw(),
      ...dealerAddressBook(),
    };
    const queue = [...txResults];
    base.$transaction = jest.fn().mockImplementation(async (cb: (tx: unknown) => unknown) => {
      const next = queue.shift();
      if (next === 'ok') return cb(base);
      throw next;
    });
    const prisma = base as unknown as PrismaService;
    // Lần dò key đầu (trước khi đặt) chưa có đơn; các lần sau (sau khi tx thua) mới thấy đơn của bên thắng.
    const winnerAfterLoss = (winner: unknown) => {
      let keyLookups = 0;
      (prisma.order.findUnique as jest.Mock).mockImplementation(async ({ where }: { where: { idempotencyKey?: string } }) =>
        where.idempotencyKey && ++keyLookups > 1 ? winner : null,
      );
    };
    return { prisma, tx: base.$transaction as jest.Mock, winnerAfterLoss };
  }

  it('lần 1 thua 40001, lần 2 qua → chạy tx 2 lần, trả đơn, đẩy Pancake đúng 1 lần', async () => {
    const { prisma, tx } = prismaForRetry([lost40001(), 'ok']);
    const enqueuePush = jest.fn().mockResolvedValue(undefined);
    const r = await new DealerService(prisma, makeConfig(), undefined, { enqueuePush } as never).placeOrder('d1', dto);
    expect(tx).toHaveBeenCalledTimes(2);
    expect((r as { id: string }).id).toBe('o1');
    expect(enqueuePush).toHaveBeenCalledTimes(1);
    expect(enqueuePush).toHaveBeenCalledWith('o1');
  });

  it('cả hai lần đều thua 40001 → 503 ServiceUnavailable', async () => {
    const { prisma, tx } = prismaForRetry([lost40001(), lost40001()]);
    await expect(new DealerService(prisma, makeConfig()).placeOrder('d1', dto)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(tx).toHaveBeenCalledTimes(2);
  });

  it('có key, lần 1 thua 40001, đơn thắng của user khác → 400, không chạy lại, không lộ đơn', async () => {
    const { prisma, tx, winnerAfterLoss } = prismaForRetry([lost40001(), 'ok']);
    winnerAfterLoss({ id: 'o-other', userId: 'd2' });
    const enqueuePush = jest.fn();
    await expect(new DealerService(prisma, makeConfig(), undefined, { enqueuePush } as never).placeOrder('d1', dto, 'k1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx).toHaveBeenCalledTimes(1);
    expect(prisma.order.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(enqueuePush).not.toHaveBeenCalled();
  });

  it('có key, lần 1 thua 40001, đơn thắng cùng user → trả đơn đó, không chạy lại, không đẩy Pancake', async () => {
    const { prisma, tx, winnerAfterLoss } = prismaForRetry([lost40001(), 'ok']);
    winnerAfterLoss({ id: 'o-won', userId: 'd1' });
    const enqueuePush = jest.fn();
    const r = await new DealerService(prisma, makeConfig(), undefined, { enqueuePush } as never).placeOrder('d1', dto, 'k1');
    expect((r as { id: string }).id).toBe('o-won');
    expect(tx).toHaveBeenCalledTimes(1);
    expect(enqueuePush).not.toHaveBeenCalled();
  });

  it('P2002 trên key: đơn của user khác → 400, đơn của chính mình → trả lại đơn đó', async () => {
    const p2002 = () => ({ code: 'P2002', message: 'Unique constraint failed' });
    const other = prismaForRetry([p2002()]);
    other.winnerAfterLoss({ id: 'o-other', userId: 'd2' });
    await expect(new DealerService(other.prisma, makeConfig()).placeOrder('d1', dto, 'k1')).rejects.toBeInstanceOf(BadRequestException);
    expect(other.prisma.order.findUniqueOrThrow).not.toHaveBeenCalled();

    const mine = prismaForRetry([p2002()]);
    mine.winnerAfterLoss({ id: 'o-mine', userId: 'd1' });
    const r = await new DealerService(mine.prisma, makeConfig()).placeOrder('d1', dto, 'k1');
    expect((r as { id: string }).id).toBe('o-mine');
  });

  it('HttpException ném trong tx (tên SP chứa 40001, ngừng bán) → giữ nguyên 400, không chạy lại', async () => {
    const { prisma, tx } = prismaForRetry([new BadRequestException('Sản phẩm "Combo 40001" đã ngừng bán.')]);
    const err = await new DealerService(prisma, makeConfig()).placeOrder('d1', dto).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err).not.toBeInstanceOf(ServiceUnavailableException);
    expect(tx).toHaveBeenCalledTimes(1);
  });
});
