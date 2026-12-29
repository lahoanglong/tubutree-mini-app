import { BadRequestException } from '@nestjs/common';
import { MembershipTier, Prisma } from '@prisma/client';
import { LoyaltyService } from './loyalty.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import { vnDateKey } from '../../common/vn-time';

function makeConfig(): SystemConfigService {
  return { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
}

const coupon = (code: string, scope: string, scopeMeta: unknown) => ({
  code,
  scope,
  scopeMeta,
  type: 'AMOUNT',
  value: 10000,
  minOrder: null,
  maxDiscount: null,
  endAt: new Date(Date.now() + 864e5),
  perUserLimit: 1,
  id: code,
});

describe('LoyaltyService.getAvailableCoupons', () => {
  it('lọc đúng scope: PUBLIC + USER_GROUP(của mình) + TIER(khớp); ẩn của user khác / tier khác / INVITE / TIER thiếu meta', async () => {
    const coupons = [
      coupon('PUB', 'PUBLIC', null),
      coupon('MINE', 'USER_GROUP', { userId: 'me' }),
      coupon('OTHER', 'USER_GROUP', { userId: 'someone-else' }),
      coupon('TIER_OK', 'TIER', { tierId: 't1' }),
      coupon('TIER_NO', 'TIER', { tierId: 't2' }),
      // TIER thiếu tierId (admin quên set): assertScopeOwnership từ chối ở redeem nên KHÔNG
      // được hiện trong list — nếu hiện sẽ thành list/apply lệch (coupon hiện mà redeem fail).
      coupon('TIER_NOMETA', 'TIER', {}),
      coupon('INVITE', 'INVITE', null),
    ];
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'me', tierId: 't1', zaloId: 'z-me', phone: null }) },
      // SQL đã thu hẹp ứng viên; mock trả sẵn tập đó, isCouponEligible vẫn là chốt chặn cuối.
      $queryRaw: jest.fn().mockResolvedValue(coupons.map((c) => ({ id: c.id }))),
      coupon: { findMany: jest.fn().mockResolvedValue(coupons) },
      couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;

    const svc = new LoyaltyService(prisma, makeConfig());
    const result = await svc.getAvailableCoupons('me');
    const codes = result.map((c) => c.code).sort();

    expect(codes).toEqual(['MINE', 'PUB', 'TIER_OK']);
  });

  it('UAT p6: ẩn mã đã tắt; tài khoản khách không thấy mã công khai giới hạn theo người (validate cũng từ chối)', async () => {
    const coupons = [
      coupon('PUB', 'PUBLIC', null),
      { ...coupon('PUB_OFF', 'PUBLIC', null), isActive: false },
      { ...coupon('PUB_UNLIM', 'PUBLIC', null), perUserLimit: 0 },
      coupon('MINE', 'USER_GROUP', { userId: 'me' }),
    ];
    const prismaFor = (user: unknown) =>
      ({
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue(user) },
        $queryRaw: jest.fn().mockResolvedValue(coupons.map((c) => ({ id: c.id }))),
        coupon: { findMany: jest.fn().mockResolvedValue(coupons) },
        couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
      }) as unknown as PrismaService;
    const real = await new LoyaltyService(prismaFor({ id: 'me', tierId: null, zaloId: 'z-me', phone: null }), makeConfig()).getAvailableCoupons('me');
    expect(real.map((c) => c.code).sort()).toEqual(['MINE', 'PUB', 'PUB_UNLIM']);
    const guest = await new LoyaltyService(prismaFor({ id: 'me', tierId: null, zaloId: 'guest_d1', phone: null }), makeConfig()).getAvailableCoupons('me');
    expect(guest.map((c) => c.code).sort()).toEqual(['MINE', 'PUB_UNLIM']);
  });

  it('R2-BUYERMINI-3: mã chỉ áp cho sản phẩm cụ thể (mua chung) trả kèm danh sách sản phẩm áp dụng; mã chung trả null', async () => {
    const coupons = [
      coupon('PUB', 'PUBLIC', null),
      { ...coupon('GBUY-1', 'USER_GROUP', { userId: 'me', groupBuyId: 'g1' }), applyTo: { productIds: ['p-chia'] } },
    ];
    const productFindMany = jest.fn().mockResolvedValue([{ id: 'p-chia', name: 'Hạt chia Úc' }]);
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'me', tierId: null, zaloId: 'z-me', phone: null }) },
      $queryRaw: jest.fn().mockResolvedValue(coupons.map((c) => ({ id: c.id }))),
      coupon: { findMany: jest.fn().mockResolvedValue(coupons) },
      couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
      product: { findMany: productFindMany },
    } as unknown as PrismaService;
    const result = await new LoyaltyService(prisma, makeConfig()).getAvailableCoupons('me');
    expect(result.find((c) => c.code === 'PUB')!.products).toBeNull();
    expect(result.find((c) => c.code === 'GBUY-1')!.products).toEqual([{ id: 'p-chia', name: 'Hạt chia Úc' }]);
    expect(productFindMany).toHaveBeenCalledWith({ where: { id: { in: ['p-chia'] } }, select: { id: true, name: true } });
  });

  it('không có ứng viên nào từ SQL thì không nạp coupon nào', async () => {
    const findMany = jest.fn();
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'me', tierId: null }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      coupon: { findMany },
      couponRedemption: { groupBy: jest.fn() },
    } as unknown as PrismaService;

    const result = await new LoyaltyService(prisma, makeConfig()).getAvailableCoupons('me');
    expect(result).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('D2-03: mã CLAIM chỉ hiện khi khách đã nhận; mã chỉ khách mới ẩn khi khách đã có đơn', async () => {
    const coupons = [
      coupon('PUB', 'PUBLIC', null),
      coupon('CARD_MINE', 'CLAIM', null),
      // SQL chỉ trả mã CLAIM qua bảng nhận; mã chưa nhận lọt vào (dữ liệu lệch) vẫn bị isCouponEligible chặn.
      coupon('CARD_OTHER', 'CLAIM', null),
      { ...coupon('NEWBIE', 'PUBLIC', null), newCustomerOnly: true },
    ];
    const prismaFor = (priorOrder: boolean) => {
      const claimFindMany = jest.fn().mockResolvedValue([{ couponId: 'CARD_MINE' }]);
      const prisma = {
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'me', tierId: null, zaloId: 'z-me', phone: null }) },
        $queryRaw: jest.fn().mockResolvedValue(coupons.map((c) => ({ id: c.id }))),
        coupon: { findMany: jest.fn().mockResolvedValue(coupons) },
        couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
        couponClaim: { findMany: claimFindMany },
        order: { findFirst: jest.fn().mockResolvedValue(priorOrder ? { id: 'o1' } : null) },
      } as unknown as PrismaService;
      return { prisma, claimFindMany };
    };
    const fresh = prismaFor(false);
    const newbie = await new LoyaltyService(fresh.prisma, makeConfig()).getAvailableCoupons('me');
    expect(newbie.map((c) => c.code).sort()).toEqual(['CARD_MINE', 'NEWBIE', 'PUB']);
    expect(fresh.claimFindMany).toHaveBeenCalledWith({
      where: { userId: 'me', couponId: { in: ['CARD_MINE', 'CARD_OTHER'] } },
      select: { couponId: true },
    });
    const old = await new LoyaltyService(prismaFor(true).prisma, makeConfig()).getAvailableCoupons('me');
    expect(old.map((c) => c.code).sort()).toEqual(['CARD_MINE', 'PUB']);
  });

  it('ẩn coupon đã dùng hết lượt cá nhân (perUserLimit)', async () => {
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'me', tierId: null, zaloId: 'z-me', phone: null }) },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'PUB' }]),
      coupon: { findMany: jest.fn().mockResolvedValue([coupon('PUB', 'PUBLIC', null)]) },
      // groupBy trả về số redemption của user cho từng coupon (đã dùng 1 = perUserLimit).
      couponRedemption: {
        groupBy: jest.fn().mockResolvedValue([{ couponId: 'PUB', _count: { _all: 1 } }]),
      },
    } as unknown as PrismaService;

    const svc = new LoyaltyService(prisma, makeConfig());
    const result = await svc.getAvailableCoupons('me');
    expect(result).toHaveLength(0);
  });
});

describe('LoyaltyService.getAvailableCoupons: tổng lượt dùng của mã (usageLimit)', () => {
  type Row = { couponId: string; _count: { _all: number } };
  /** groupBy giả phân biệt hai lượt đếm: theo khách (có userId) và tổng mọi khách (không userId, như coupons.service). */
  function setup(coupons: ReturnType<typeof coupon>[], totals: Record<string, number>) {
    const groupBy = jest.fn(async ({ where }: { where: { userId?: string; couponId: { in: string[] } } }): Promise<Row[]> =>
      where.userId ? [] : where.couponId.in.filter((id) => id in totals).map((id) => ({ couponId: id, _count: { _all: totals[id]! } })),
    );
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'me', tierId: null, zaloId: 'z-me', phone: null }) },
      $queryRaw: jest.fn().mockResolvedValue(coupons.map((c) => ({ id: c.id }))),
      coupon: { findMany: jest.fn().mockResolvedValue(coupons) },
      couponRedemption: { groupBy },
    } as unknown as PrismaService;
    return { svc: new LoyaltyService(prisma, makeConfig()), groupBy };
  }
  const limited = (code: string, usageLimit: number | null) => ({ ...coupon(code, 'PUBLIC', null), usageLimit });

  it('usageLimit 2 đã dùng 2 → vắng; usageLimit 2 đã dùng 1, không giới hạn (null), mã không đặt trần → vẫn hiện; usageLimit 0 → vắng (như coupons.service: 0 >= 0 là hết lượt)', async () => {
    const { svc } = setup(
      [limited('FULL', 2), limited('HALF', 2), limited('NULL', null), limited('ZERO', 0), coupon('PLAIN', 'PUBLIC', null)],
      { FULL: 2, HALF: 1, NULL: 99, ZERO: 99 },
    );
    expect((await svc.getAvailableCoupons('me')).map((c) => c.code).sort()).toEqual(['HALF', 'NULL', 'PLAIN']);
  });

  it('đếm theo lượt dùng của MỌI khách (cùng nguồn couponRedemption với coupons.service), chỉ cho mã có trần', async () => {
    const { svc, groupBy } = setup([limited('FULL', 2), limited('NULL', null), coupon('PLAIN', 'PUBLIC', null)], { FULL: 2 });
    await svc.getAvailableCoupons('me');
    expect(groupBy).toHaveBeenCalledWith({ by: ['couponId'], where: { couponId: { in: ['FULL'] } }, _count: { _all: true } });
  });

  it('includeExhausted (chọn mã ở thanh toán): vẫn liệt kê mã đã hết tổng lượt (kể cả usageLimit 0) và không đếm tổng thêm, để previewMany ghi lý do', async () => {
    const { svc, groupBy } = setup([limited('FULL', 2), limited('ZERO', 0), limited('NULL', null)], { FULL: 2, ZERO: 99 });
    expect((await svc.getAvailableCoupons('me', { includeExhausted: true })).map((c) => c.code).sort()).toEqual(['FULL', 'NULL', 'ZERO']);
    expect(groupBy).toHaveBeenCalledTimes(1);
  });

  it('không mã nào có trần → không đếm tổng thêm lần nào (chỉ lượt đếm theo khách)', async () => {
    const { svc, groupBy } = setup([limited('NULL', null), coupon('PLAIN', 'PUBLIC', null)], {});
    await svc.getAvailableCoupons('me');
    expect(groupBy).toHaveBeenCalledTimes(1);
  });
});

describe('LoyaltyService.getAvailableCoupons: tên hiển thị', () => {
  it('mã có title thì trả title; mã không có trả null (ví vẽ tên admin đặt)', async () => {
    const coupons = [{ ...coupon('A', 'PUBLIC', null), title: 'Mừng bạn mới' }, { ...coupon('B', 'PUBLIC', null), title: null }];
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'me', tierId: null, zaloId: 'z-me', phone: null }) },
      $queryRaw: jest.fn().mockResolvedValue(coupons.map((c) => ({ id: c.id }))),
      coupon: { findMany: jest.fn().mockResolvedValue(coupons) },
      couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const out = await new LoyaltyService(prisma, makeConfig()).getAvailableCoupons('me');
    expect(out.map((c) => [c.code, c.title])).toEqual([
      ['A', 'Mừng bạn mới'],
      ['B', null],
    ]);
  });
});

describe('LoyaltyService.getCouponHistory', () => {
  const NOW = new Date('2026-11-15T03:00:00Z');
  const DAY = 864e5;
  const mk = (code: string, over: Record<string, unknown> = {}) => ({
    id: code,
    code,
    title: null,
    type: 'AMOUNT',
    value: 10000,
    minOrder: null,
    maxDiscount: null,
    endAt: new Date(NOW.getTime() + 10 * DAY),
    perUserLimit: 1,
    ...over,
  });
  // Mô phỏng DB: findMany theo `id in` trả đúng các mã có id trong danh sách; claimIds/personalIds là kết quả hai nhánh tra bằng index.
  function prismaFor(
    coupons: { id: string }[],
    redemptions: { couponId: string; n: number; at: string }[] = [],
    branches: { claimIds?: string[]; personalIds?: string[] } = {},
  ) {
    const groupBy = jest.fn().mockResolvedValue(redemptions.map((r) => ({ couponId: r.couponId, _count: { _all: r.n }, _max: { redeemedAt: new Date(r.at) } })));
    const findMany = jest.fn(async (args: { where: { id: { in: string[] } } }) => coupons.filter((c) => args.where.id.in.includes(c.id)));
    const claimFindMany = jest.fn().mockResolvedValue((branches.claimIds ?? []).map((couponId) => ({ couponId })));
    const queryRaw = jest.fn().mockResolvedValue((branches.personalIds ?? []).map((id) => ({ id })));
    return {
      prisma: { coupon: { findMany }, couponRedemption: { groupBy }, couponClaim: { findMany: claimFindMany }, $queryRaw: queryRaw } as unknown as PrismaService,
      findMany,
      groupBy,
      claimFindMany,
      queryRaw,
    };
  }

  it('mã đã dùng hết lượt của khách là "used" kèm lần dùng gần nhất, dù mã còn hạn', async () => {
    const { prisma } = prismaFor([mk('USED')], [{ couponId: 'USED', n: 1, at: '2026-11-10T00:00:00Z' }]);
    const out = await new LoyaltyService(prisma, makeConfig()).getCouponHistory('me', NOW);
    expect(out).toEqual([expect.objectContaining({ code: 'USED', state: 'used', usedAt: new Date('2026-11-10T00:00:00Z') })]);
  });

  it('mã dùng một phần (perUserLimit 3, mới dùng 1) và mã chưa dùng còn hạn vẫn nằm ở ví, không vào lịch sử', async () => {
    const { prisma } = prismaFor([mk('PART', { perUserLimit: 3 }), mk('FRESH')], [{ couponId: 'PART', n: 1, at: '2026-11-10T00:00:00Z' }], { personalIds: ['FRESH'] });
    expect(await new LoyaltyService(prisma, makeConfig()).getCouponHistory('me', NOW)).toEqual([]);
  });

  it('mã đã nhận hoặc của riêng khách mà hết hạn chưa dùng hết là "expired"; dùng hết rồi hết hạn thì vẫn là "used"', async () => {
    const past = new Date(NOW.getTime() - 3 * DAY);
    const { prisma } = prismaFor([mk('OLD', { endAt: past }), mk('BOTH', { endAt: past })], [{ couponId: 'BOTH', n: 1, at: '2026-11-01T00:00:00Z' }], { claimIds: ['OLD', 'BOTH'] });
    const out = await new LoyaltyService(prisma, makeConfig()).getCouponHistory('me', NOW);
    expect(Object.fromEntries(out.map((c) => [c.code, c.state]))).toEqual({ OLD: 'expired', BOTH: 'used' });
    expect(out.find((c) => c.code === 'OLD')!.usedAt).toBeNull();
  });

  it('perUserLimit <= 0 là không giới hạn: không bao giờ "used"', async () => {
    const { prisma } = prismaFor([mk('UNLIM', { perUserLimit: 0 })], [{ couponId: 'UNLIM', n: 5, at: '2026-11-10T00:00:00Z' }]);
    expect(await new LoyaltyService(prisma, makeConfig()).getCouponHistory('me', NOW)).toEqual([]);
  });

  it('tách ba nhánh, mỗi nhánh đi bằng index: lượt dùng, claim theo userId, mã riêng theo scopeMeta->>userId (partial index)', async () => {
    const { prisma, findMany, claimFindMany, queryRaw } = prismaFor([], [{ couponId: 'U1', n: 1, at: '2026-11-14T00:00:00Z' }], { claimIds: ['K1'], personalIds: ['P1'] });
    await new LoyaltyService(prisma, makeConfig()).getCouponHistory('me', NOW);
    const since = new Date(NOW.getTime() - 90 * DAY);
    expect(claimFindMany.mock.calls[0]![0].where).toEqual({ userId: 'me' });
    const sql = (queryRaw.mock.calls[0]![0] as string[]).join('?');
    expect(sql).toContain(`"scopeMeta" ->> 'userId'`);
    expect(sql).not.toContain('#>');
    expect(queryRaw.mock.calls[0]!.slice(1)).toEqual(['me', NOW, since]);
    const wheres = findMany.mock.calls.map((c) => c[0].where);
    expect(wheres).toContainEqual({ id: { in: ['U1'] } });
    expect(wheres).toContainEqual({ id: { in: ['K1'] }, scope: 'CLAIM', endAt: { lt: NOW, gte: since } });
    expect(wheres).toContainEqual({ id: { in: ['P1'] } });
    expect(wheres.every((w) => !('OR' in w))).toBe(true);
  });

  it('mã nằm ở nhiều nhánh (đã dùng + đã nhận) chỉ ra một dòng', async () => {
    const past = new Date(NOW.getTime() - 3 * DAY);
    const { prisma } = prismaFor([mk('DUP', { endAt: past })], [{ couponId: 'DUP', n: 1, at: '2026-11-01T00:00:00Z' }], { claimIds: ['DUP'], personalIds: ['DUP'] });
    const out = await new LoyaltyService(prisma, makeConfig()).getCouponHistory('me', NOW);
    expect(out.map((c) => c.code)).toEqual(['DUP']);
  });

  it('không có nhánh nào thì không gọi findMany coupon', async () => {
    const { prisma, findMany } = prismaFor([]);
    expect(await new LoyaltyService(prisma, makeConfig()).getCouponHistory('me', NOW)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('mới nhất trước, tối đa 50 dòng', async () => {
    const many = Array.from({ length: 60 }, (_, i) => mk(`C${i}`, { endAt: new Date(NOW.getTime() - (i + 1) * DAY) }));
    const { prisma } = prismaFor(many, [], { personalIds: many.map((m) => m.id) });
    const out = await new LoyaltyService(prisma, makeConfig()).getCouponHistory('me', NOW);
    expect(out).toHaveLength(50);
    expect(out[0]!.code).toBe('C0');
    expect(out[49]!.code).toBe('C49');
  });
});

describe('LoyaltyService.creditOrderPoints', () => {
  function prismaFor(order: unknown, existed: unknown = null, lockedStatus = 'DELIVERED') {
    const prisma: Record<string, unknown> = {
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(order),
        aggregate: jest.fn().mockResolvedValue({ _sum: { total: 0 } }), // recalcTier
      },
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: { findFirst: jest.fn().mockResolvedValue(existed), create: jest.fn(), findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _sum: { delta: 0 } }) },
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: null }),
        update: jest.fn(),
      },
      membershipTier: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ status: lockedStatus, ...(order as object) }]),
    };
    const txn = jest.fn(async (cb: (t: unknown) => unknown) => cb(prisma));
    prisma.$transaction = txn;
    return { prisma: prisma as unknown as PrismaService, txn };
  }

  const created = (prisma: PrismaService) => (prisma.pointsTransaction.create as jest.Mock).mock.calls.map((c) => c[0].data);

  it('pointsEarned <= 0 → không cộng', async () => {
    const { prisma, txn } = prismaFor({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 0 });
    await new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1');
    expect(txn).not.toHaveBeenCalled();
  });

  it('dò dòng đã cộng kèm refType ORDER để đi bằng partial index (refId) WHERE refType=ORDER', async () => {
    const { prisma } = prismaFor({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50 });
    await new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1');
    expect(prisma.pointsTransaction.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { reason: 'ORDER_DELIVERED:C1', refType: 'ORDER', refId: 'o1' } }),
    );
  });

  it('đã cộng rồi (cùng reason) → idempotent, không cộng lại', async () => {
    const { prisma, txn } = prismaFor({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50 }, { id: 'tx-old' });
    await new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1');
    expect(txn).not.toHaveBeenCalled();
  });

  it('lần đầu → cộng điểm (transaction) + recalc tier', async () => {
    const { prisma, txn } = prismaFor({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50 });
    await expect(new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1')).resolves.toBe(true);
    expect(txn).toHaveBeenCalledTimes(1);
    expect(created(prisma)).toEqual([expect.objectContaining({ delta: 50, reason: 'ORDER_DELIVERED:C1' })]);
  });

  it('chủ đơn đọc dưới khoá dòng đơn (gộp phiên khách commit sau lần đọc ngoài tx) → cộng cho chủ hiện tại', async () => {
    const { prisma } = prismaFor({ id: 'o1', code: 'C1', userId: 'guest', pointsEarned: 50 });
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([{ status: 'DELIVERED', id: 'o1', code: 'C1', userId: 'target', pointsEarned: 50 }]);
    await expect(new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1')).resolves.toBe(true);
    expect(created(prisma)).toEqual([expect.objectContaining({ userId: 'target', delta: 50 })]);
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'target' } }));
  });

  it('đơn đặt không đăng nhập (guestPhone, kể cả đã gộp về tài khoản) → không cộng điểm, vẫn recalc hạng chủ đơn', async () => {
    const { prisma } = prismaFor({ id: 'o1', code: 'C1', userId: 'target', pointsEarned: 50 });
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([{ status: 'DELIVERED', id: 'o1', code: 'C1', userId: 'target', pointsEarned: 50, guestPhone: '0912345678' }]);
    await expect(new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1')).resolves.toBe(false);
    expect(created(prisma)).toEqual([]);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('cộng muộn (cron chạy lại) mà đơn đã trả/huỷ → không cộng: lần đảo đã chạy khi chưa có gì để thu hồi', async () => {
    const { prisma } = prismaFor({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50 }, null, 'RETURNED');
    await expect(new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1')).resolves.toBe(false);
    expect(created(prisma)).toEqual([]);
  });

  it('cộng muộn sau khi đã duyệt trả một phần (lần trả đó không thu hồi được gì) → chỉ cộng phần còn lại', async () => {
    const { prisma } = prismaFor({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50 });
    (prisma.returnRequest.findMany as jest.Mock).mockResolvedValueOnce([
      { refundAmount: 0, shippingRefund: 0, pointsRefunded: 0, convertedPointsRefunded: 0, pointsReversed: 20, commissionReversed: 0, items: [] },
    ]);
    await expect(new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1')).resolves.toBe(true);
    expect(created(prisma)).toEqual([expect.objectContaining({ delta: 30 })]);
  });

  it('race: webhook DELIVERED thứ 2 ăn P2002 từ unique index → idempotent (KHÔNG throw, VẪN recalc tier)', async () => {
    // pre-check findFirst=null (cả 2 caller chưa thấy bản ghi), $transaction reject P2002 do partial
    // unique index (reason, refId). Catch RE-QUERY thấy bản ghi reason kẻ-thắng đã commit → bail im lặng.
    const p2002 = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const userFind = jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: null });
    // findFirst: lần 1 (pre-check)=null → đi tiếp; lần 2 (re-query trong catch)=có bản ghi → skip.
    const findFirst = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'tx-winner' });
    const prisma = {
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50 }),
        aggregate: jest.fn().mockResolvedValue({ _sum: { total: 0 } }), // recalcTier
      },
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: { findFirst, create: jest.fn(), findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _sum: { delta: 0 } }) },
      user: { findUniqueOrThrow: userFind, update: jest.fn() },
      membershipTier: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn().mockRejectedValue(p2002),
    } as unknown as PrismaService;

    await expect(
      new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1'),
    ).resolves.toBe(false);
    // Bail idempotent ở nhánh P2002/already VẪN phải recalcTier (gọi user.findUniqueOrThrow) —
    // nếu không, user có thể kẹt vĩnh viễn không có tier (candidate 2, audit loyalty).
    expect(userFind).toHaveBeenCalled();
  });

  it('P2002 từ constraint KHÁC (re-query KHÔNG thấy bản ghi reason) → re-throw, KHÔNG nuốt lỗi', async () => {
    // P2002 không phải từ idempotency index credit này → bản ghi reason vẫn chưa tồn tại →
    // phải ném lỗi để không âm thầm mất điểm.
    const p2002 = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
    const prisma = {
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50 }),
      },
      // pre-check=null VÀ re-query trong catch cũng=null (không có bản ghi reason).
      pointsTransaction: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _sum: { delta: 0 } }) },
      user: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
      $transaction: jest.fn().mockRejectedValue(p2002),
    } as unknown as PrismaService;

    await expect(
      new LoyaltyService(prisma, makeConfig()).creditOrderPoints('o1'),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });
});

/**
 * tx giả cho reverseOrderPoints. `balance` là số dư mà câu khoá dòng user (SELECT ... FOR UPDATE) trả về; `ledger` là sổ lô
 * STANDARD mà lần đọc trong tx thấy. Mặc định sổ chỉ có đúng lô ORDER_DELIVERED của đơn (còn nguyên, chưa hết hạn).
 */
type ReverseOrder = { id: string; code: string; userId: string; pointsEarned: number; pointsUsed: number; pointsUsedConverted: number };
type LedgerTxn = { id: string; delta: number; expiresAt: Date | null; createdAt: Date; reason?: string; refType?: string | null; refId?: string | null };
function reverseHarness(order: ReverseOrder, opts: { reversed?: unknown; delivered?: unknown; balance?: number; ledger?: LedgerTxn[]; decCount?: number } = {}) {
  const calls: string[] = [];
  const lockSql: string[] = [];
  const queryRaw = jest.fn(async (strings: TemplateStringsArray) => {
    calls.push('lock');
    lockSql.push(strings.join('?'));
    return [{ pointsBalance: opts.balance ?? 1_000 }];
  });
  const findFirst = jest
    .fn()
    .mockImplementationOnce(async () => (calls.push('findReversed'), opts.reversed ?? null))
    .mockImplementationOnce(async () => (calls.push('findDelivered'), 'delivered' in opts ? opts.delivered : { id: 'credited' }));
  const defaultLedger: LedgerTxn[] = [
    {
      id: 'd1',
      delta: order.pointsEarned,
      expiresAt: new Date('2027-10-01T00:00:00.000Z'),
      createdAt: new Date('2026-10-01T00:00:00.000Z'),
      reason: `ORDER_DELIVERED:${order.code}`,
      refType: 'ORDER',
      refId: order.id,
    },
  ];
  const findMany = jest.fn(async () => (calls.push('loadLedger'), opts.ledger ?? defaultLedger));
  const create = jest.fn().mockResolvedValue({ id: 'ptx' });
  const update = jest.fn();
  const updateMany = jest.fn(async (_args: { where: unknown; data: unknown }) => ({ count: opts.decCount ?? 1 }));
  const tx = { $queryRaw: queryRaw, pointsTransaction: { findFirst, findMany, create }, user: { update, updateMany } };
  const txn = jest.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));
  // Lần xem trước ngoài tx (đơn không có điểm tích): cùng sổ với lần re-check trong tx, nhưng không đụng chuỗi findFirst của tx.
  const preCheck = jest.fn(async () => opts.reversed ?? null);
  const prisma = {
    order: { findUniqueOrThrow: jest.fn().mockResolvedValue(order) },
    pointsTransaction: { findFirst: preCheck },
    $transaction: txn,
  } as unknown as PrismaService;
  return { prisma, txn, calls, lockSql, queryRaw, findFirst, findMany, create, update, updateMany };
}

/**
 * PF-3: dòng ORDER_REVERSED delta 0 là dấu "đã xử lý" của reverseOrderPoints (idempotency, lockedOrderPoints, tierPoints) chứ
 * không phải biến động điểm nên không được hiện trong lịch sử điểm của khách. Câu truy vấn thật được kiểm ở
 * test/integration-race/pf3-reverse-order-points.race-spec.ts.
 */
describe('LoyaltyService.getPointsTransactions (lịch sử điểm của khách)', () => {
  const NOT_ZERO_REVERSAL = { NOT: { delta: 0, reason: { startsWith: 'ORDER_REVERSED:' } } };
  const POINTS_TXN_SELECT = { id: true, delta: true, reason: true, refType: true, lot: true, expiresAt: true, createdAt: true };

  it('không tham số (client cũ): loại dòng ORDER_REVERSED delta 0, mới nhất trước, tối đa 100 dòng, trả mảng', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { pointsTransaction: { findMany } } as unknown as PrismaService;
    await new LoyaltyService(prisma, makeConfig()).getPointsTransactions('u1');
    expect(findMany).toHaveBeenCalledWith({
      where: { userId: 'u1', ...NOT_ZERO_REVERSAL },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: POINTS_TXN_SELECT,
    });
  });

  it('reason REFERRAL_* chỉ trả phần mã (không lộ id người được mời); dòng khác giữ nguyên', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 't1', reason: 'REFERRAL_FIRST_ORDER_REFERRER:cmfriend99', refType: 'REFERRAL', delta: 50 },
      { id: 't2', reason: 'ORDER_DELIVERED:TUBU1', refType: 'ORDER', delta: 7 },
    ]);
    const prisma = { pointsTransaction: { findMany } } as unknown as PrismaService;
    const out = await new LoyaltyService(prisma, makeConfig()).getPointsTransactions('u1');
    expect(out.map((r) => r.reason)).toEqual(['REFERRAL_FIRST_ORDER_REFERRER', 'ORDER_DELIVERED:TUBU1']);
    // select không có refId: dòng trả ra không mang khoá refId (không thêm refId: undefined)
    expect(out.every((r) => !('refId' in r))).toBe(true);
    expect(JSON.stringify(out)).not.toContain('cmfriend99');
  });

  it('trang kế: lấy dòng cũ hơn mốc (createdAt, id) theo đúng thứ tự sắp, limit bị chặn trong 1..100', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { pointsTransaction: { findMany } } as unknown as PrismaService;
    const before = new Date('2026-10-20T03:00:00.123Z');
    const svc = new LoyaltyService(prisma, makeConfig());

    await svc.getPointsTransactions('u1', { before, beforeId: 'tx9', limit: 20 });
    expect(findMany).toHaveBeenLastCalledWith({
      where: { userId: 'u1', ...NOT_ZERO_REVERSAL, OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: 'tx9' } }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
      select: POINTS_TXN_SELECT,
    });

    await svc.getPointsTransactions('u1', { before, limit: 5000 });
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 100, where: { userId: 'u1', ...NOT_ZERO_REVERSAL, createdAt: { lt: before } } }));
    await svc.getPointsTransactions('u1', { limit: 0 });
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 1 }));
  });

  // Sổ giả lọc và sắp đúng như Postgres: ba trang liên tiếp theo mốc (createdAt, id) không trùng, không sót, kể cả cùng createdAt.
  it('ba trang liên tiếp không trùng, không sót, ổn định khi nhiều dòng cùng createdAt', async () => {
    const T = (s: number) => new Date(Date.UTC(2026, 9, 20, 3, 0, s));
    const rows = [
      ...Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, reason: 'X', refType: null, refId: null, createdAt: T(10) })), // 5 dòng cùng một mili giây
      ...Array.from({ length: 4 }, (_, i) => ({ id: `b${i}`, reason: 'X', refType: null, refId: null, createdAt: T(9 - i) })),
      { id: 'c0', reason: 'X', refType: null, refId: null, createdAt: T(1) },
    ];
    const sorted = [...rows].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || (x.id < y.id ? 1 : -1));
    type W = { OR?: { createdAt: Date | { lt: Date }; id?: { lt: string } }[]; createdAt?: { lt: Date } };
    const findMany = jest.fn(async ({ where, take }: { where: W; take: number }) => {
      const hit = sorted.filter((r) => {
        if (where.OR) {
          return where.OR.some((c) =>
            c.id ? r.createdAt.getTime() === (c.createdAt as Date).getTime() && r.id < c.id.lt : r.createdAt < (c.createdAt as { lt: Date }).lt,
          );
        }
        return true;
      });
      return hit.slice(0, take);
    });
    const svc = new LoyaltyService({ pointsTransaction: { findMany } } as unknown as PrismaService, makeConfig());

    const seen: string[] = [];
    let page = await svc.getPointsTransactions('u1', { limit: 4 });
    for (let guard = 0; page.length > 0 && guard < 10; guard++) {
      seen.push(...page.map((r) => r.id));
      const last = page[page.length - 1]!;
      page = await svc.getPointsTransactions('u1', { before: last.createdAt, beforeId: last.id, limit: 4 });
    }
    expect(seen).toEqual(sorted.map((r) => r.id));
    expect(new Set(seen).size).toBe(rows.length);
  });
});

describe('LoyaltyService.reverseOrderPoints (idempotent)', () => {
  // reverseOrderPoints chạy ALL check + write trong 1 callback $transaction, sau khi khoá dòng user.
  const order = { id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50, pointsUsed: 0, pointsUsedConverted: 0 };

  it('đã reverse rồi → idempotent, KHÔNG trừ điểm lại', async () => {
    const { prisma, txn, create, updateMany } = reverseHarness(order, { reversed: { id: 'tx-rev' } });
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    // $transaction vẫn được gọi (re-check trong tx), nhưng callback bail sớm → KHÔNG create.
    expect(txn).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('lần đầu (đã DELIVERED trước đó) → reverse điểm (transaction)', async () => {
    const { prisma, txn, create } = reverseHarness({ ...order, pointsUsed: 10 });
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    expect(txn).toHaveBeenCalledTimes(1);
    // 2 create: ORDER_REVERSED + ORDER_REFUND_POINTS
    expect(create).toHaveBeenCalledTimes(2);
  });

  // D12-02: tx huỷ (OrderReversalService) đã hoàn điểm thường rồi ghi ORDER_REFUND_POINTS; lần chạy này chỉ còn thu hồi điểm tích.
  describe('điểm thường đã hoàn trong tx huỷ (dòng ORDER_REFUND_POINTS có sẵn)', () => {
    const refundRow = { id: 'tx-refund', reason: 'ORDER_REFUND_POINTS:C1' };

    it('đơn đã giao có điểm tích → vẫn thu hồi điểm tích (ORDER_REVERSED), KHÔNG hoàn điểm thường lần hai, trả về 0', async () => {
      const { prisma, create, update, updateMany } = reverseHarness({ ...order, pointsUsed: 20 }, { reversed: refundRow });
      const back = await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
      expect(back).toBe(0);
      expect(create.mock.calls.map((c) => c[0].data.reason)).toEqual(['ORDER_REVERSED:C1']);
      expect(update).not.toHaveBeenCalled();
      expect(updateMany).toHaveBeenCalledWith({ where: { id: 'u1', pointsBalance: { gte: 50 } }, data: { pointsBalance: { decrement: 50 } } });
    });

    it('đơn chưa từng cộng điểm tích → không còn gì để làm, không ghi dòng nào', async () => {
      const { prisma, create, update, updateMany } = reverseHarness({ ...order, pointsUsed: 20 }, { reversed: refundRow, delivered: null });
      const back = await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
      expect(back).toBe(0);
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('đơn không có điểm tích và điểm thường đã hoàn → không khoá dòng user, không đọc cấu hình hạn điểm (webhook lặp không tốn tài nguyên)', async () => {
      const get = jest.fn(async <T>(_k: string, fb?: T) => fb as T);
      const { prisma, calls, create } = reverseHarness({ ...order, pointsEarned: 0, pointsUsed: 20 }, { reversed: refundRow });
      const back = await new LoyaltyService(prisma, { get } as unknown as SystemConfigService).reverseOrderPoints('o1');
      expect(back).toBe(0);
      expect(calls).not.toContain('lock');
      expect(get).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });

    it('dòng ORDER_REVERSED đã có → xong cả hai, không ghi gì', async () => {
      const { prisma, create } = reverseHarness({ ...order, pointsUsed: 20 }, { reversed: { id: 'tx-rev', reason: 'ORDER_REVERSED:C1' } });
      expect(await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1')).toBe(0);
      expect(create).not.toHaveBeenCalled();
    });
  });
});

describe('LoyaltyService.reverseOrderPoints chỉ trừ pointsEarned khi đã DELIVERED (B2)', () => {
  it('đơn chưa DELIVERED + pointsUsed=0 → no-op (KHÔNG trừ pointsEarned)', async () => {
    const { prisma, txn, create, updateMany } = reverseHarness(
      { id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50, pointsUsed: 0, pointsUsedConverted: 0 },
      { delivered: null },
    );
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    // Tx được gọi (callback chạy) nhưng KHÔNG có ops nào → create không được call.
    expect(txn).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('đơn chưa DELIVERED nhưng pointsUsed>0 → CHỈ refund pointsUsed', async () => {
    const { prisma, txn, create, update, updateMany } = reverseHarness(
      { id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50, pointsUsed: 10, pointsUsedConverted: 0 },
      { delivered: null },
    );
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    expect(txn).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data.reason).toBe('ORDER_REFUND_POINTS:C1');
    expect(create.mock.calls[0][0].data.delta).toBe(10);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data).toEqual({ pointsBalance: { increment: 10 } });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('đơn đã DELIVERED + pointsEarned>0 + pointsUsed>0 → thu hồi đủ điểm đã tích rồi hoàn điểm đã tiêu', async () => {
    const { prisma, txn, create, update, updateMany } = reverseHarness({
      id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50, pointsUsed: 10, pointsUsedConverted: 0,
    });
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    expect(txn).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0][0].data.reason).toBe('ORDER_REFUND_POINTS:C1');
    expect(create.mock.calls[0][0].data.delta).toBe(10);
    expect(create.mock.calls[1][0].data.reason).toBe('ORDER_REVERSED:C1');
    expect(create.mock.calls[1][0].data.delta).toBe(-50);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0]![0]).toEqual({
      where: { id: 'u1', pointsBalance: { gte: 50 } },
      data: { pointsBalance: { decrement: 50 } },
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data).toEqual({ pointsBalance: { increment: 10 } });
  });

  it('đã ORDER_REVERSED rồi → no-op (guard re-check trong tx phát hiện và bail)', async () => {
    const { prisma, txn, create } = reverseHarness(
      { id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50, pointsUsed: 10, pointsUsedConverted: 0 },
      { reversed: { id: 'rev-1' } },
    );
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    // $transaction vẫn được gọi (callback chạy + re-check) nhưng bail trước create.
    expect(txn).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });

  it('đơn RETURNED mà các lần trả một phần đã thu hồi hết điểm tích → vẫn ghi dấu ORDER_REVERSED delta 0, không trừ thêm', async () => {
    const h = reverseHarness({ id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50, pointsUsed: 0, pointsUsedConverted: 0 });
    const prisma = h.prisma as unknown as {
      order: { findUniqueOrThrow: jest.Mock };
      returnRequest: { findMany: jest.Mock };
    };
    prisma.order.findUniqueOrThrow = jest.fn().mockResolvedValue({
      id: 'o1', code: 'C1', userId: 'u1', status: 'RETURNED', pointsEarned: 50, pointsUsed: 0, pointsUsedConverted: 0,
    });
    prisma.returnRequest = {
      findMany: jest.fn().mockResolvedValue([
        { refundAmount: 100_000, shippingRefund: 0, pointsRefunded: 0, convertedPointsRefunded: 0, pointsReversed: 50, commissionReversed: 0, items: [], receivedAt: null },
      ]),
    };
    await new LoyaltyService(h.prisma, makeConfig()).reverseOrderPoints('o1');
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0][0].data).toMatchObject({ reason: 'ORDER_REVERSED:C1', delta: 0 });
    expect(h.updateMany).not.toHaveBeenCalled();
  });
});

/**
 * PF-3: khoá dòng user trước mọi lệnh đọc (cron hết hạn khoá dòng này rồi tính lại sổ trong tx), và chỉ thu hồi phần còn
 * lại của lô ORDER_DELIVERED. Cặp race Postgres thật nằm ở test/integration-race/pf3-reverse-order-points.race-spec.ts.
 */
describe('LoyaltyService.reverseOrderPoints khoá dòng user và thu hồi tối đa phần còn lại của lô (PF-3)', () => {
  const order = { id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 20, pointsUsed: 0, pointsUsedConverted: 0 };
  const lot = (overrides: Partial<LedgerTxn> = {}): LedgerTxn => ({
    id: 'd1',
    delta: 20,
    expiresAt: new Date('2027-10-01T00:00:00.000Z'),
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    reason: 'ORDER_DELIVERED:C1',
    refType: 'ORDER',
    refId: 'o1',
    ...overrides,
  });
  const run = (o: ReverseOrder, opts: Parameters<typeof reverseHarness>[1]) => {
    const h = reverseHarness(o, opts);
    return { h, done: new LoyaltyService(h.prisma, makeConfig()).reverseOrderPoints('o1') };
  };

  it('câu khoá FOR UPDATE chạy TRƯỚC mọi lệnh đọc sổ và lệnh ghi', async () => {
    const { h, done } = run(order, {});
    await done;
    expect(h.lockSql[0]).toMatch(/FROM "users" WHERE "id" = \? FOR UPDATE/);
    expect(h.calls).toEqual(['lock', 'findReversed', 'findDelivered', 'loadLedger']);
    expect(h.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(h.findFirst.mock.invocationCallOrder[0]!);
    expect(h.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(h.create.mock.invocationCallOrder[0]!);
  });

  it('đơn không có gì để ghi (không tích điểm, không tiêu điểm thường) → không khoá dòng user', async () => {
    const { h, done } = run({ ...order, pointsEarned: 0 }, {});
    await done;
    expect(h.queryRaw).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });

  it('chỉ đọc sổ lô STANDARD của đúng user, trong tx', async () => {
    const { h, done } = run(order, {});
    await done;
    expect(h.findMany).toHaveBeenCalledTimes(1);
    expect((h.findMany.mock.calls[0] as unknown as [{ where: unknown }])[0].where).toEqual({ userId: 'u1', lot: 'STANDARD' });
  });

  it('lô đơn còn nguyên → thu hồi đủ pointsEarned, trừ số dư có guard gte', async () => {
    const { h, done } = run(order, { ledger: [lot()] });
    await done;
    expect(h.create.mock.calls[0][0].data).toMatchObject({ reason: 'ORDER_REVERSED:C1', delta: -20, refType: 'ORDER', refId: 'o1' });
    expect(h.updateMany.mock.calls[0]![0]).toEqual({ where: { id: 'u1', pointsBalance: { gte: 20 } }, data: { pointsBalance: { decrement: 20 } } });
  });

  it('lô đơn đã hết hạn và cron đã trừ (POINTS_EXPIRED) → không thu hồi lần hai: dòng ORDER_REVERSED delta 0, không đụng số dư', async () => {
    const expired = lot({ expiresAt: new Date('2026-12-01T00:00:00.000Z') });
    const cron: LedgerTxn = { id: 'x1', delta: -20, expiresAt: null, createdAt: new Date('2026-12-02T01:00:00.000Z'), reason: 'POINTS_EXPIRED', refType: 'EXPIRE' };
    const { h, done } = run(order, { ledger: [expired, cron], balance: 30 });
    await done;
    expect(h.create).toHaveBeenCalledTimes(1);
    const data = h.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ reason: 'ORDER_REVERSED:C1', refType: 'ORDER', refId: 'o1' });
    expect(Object.is(data.delta, 0)).toBe(true); // không phải -0
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('điểm của đơn đã tiêu bớt (còn 10/20 theo sổ lô) → chỉ thu hồi 10', async () => {
    const old: LedgerTxn = { id: 'o0', delta: 5, expiresAt: null, createdAt: new Date('2025-01-01T00:00:00.000Z'), reason: 'IT_OLD' };
    const spent: LedgerTxn = { id: 's1', delta: -15, expiresAt: null, createdAt: new Date('2026-10-05T00:00:00.000Z'), reason: 'ORDER_REDEEM:OTHER', refType: 'ORDER', refId: 'other' };
    const { h, done } = run(order, { ledger: [old, lot(), spent], balance: 10 });
    await done;
    expect(h.create.mock.calls[0][0].data.delta).toBe(-10);
    expect(h.updateMany.mock.calls[0]![0].data).toEqual({ pointsBalance: { decrement: 10 } });
  });

  it('không bao giờ vượt số dư đã đọc sau khoá (sổ lô còn 20 nhưng số dư chỉ 7)', async () => {
    const { h, done } = run(order, { ledger: [lot()], balance: 7 });
    await done;
    expect(h.create.mock.calls[0][0].data.delta).toBe(-7);
    expect(h.updateMany.mock.calls[0]![0]).toEqual({ where: { id: 'u1', pointsBalance: { gte: 7 } }, data: { pointsBalance: { decrement: 7 } } });
  });

  it('số dư âm (dữ liệu cũ) → không thu hồi gì, không làm âm thêm', async () => {
    const { h, done } = run(order, { ledger: [lot()], balance: -5 });
    await done;
    expect(Object.is(h.create.mock.calls[0][0].data.delta, 0)).toBe(true);
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('dòng giao cũ thiếu refType/refId (sổ không ghép được lô) → như trước: thu hồi pointsEarned, nhưng không quá số dư', async () => {
    const legacy = lot({ refType: null, refId: null });
    const { h, done } = run(order, { ledger: [legacy], balance: 15 });
    await done;
    expect(h.create.mock.calls[0][0].data.delta).toBe(-15);
  });

  it('số dư đổi giữa chừng (guard gte không trúng) → ném để rollback, không để sổ lệch', async () => {
    const { done } = run(order, { ledger: [lot()], decCount: 0 });
    await expect(done).rejects.toThrow(/số dư đổi giữa chừng/);
  });

  it('thu hồi phần còn lại rồi vẫn hoàn điểm thường đã tiêu', async () => {
    const { h, done } = run({ ...order, pointsUsed: 40 }, { ledger: [lot({ expiresAt: new Date('2026-12-01T00:00:00.000Z') }), { id: 'x1', delta: -20, expiresAt: null, createdAt: new Date('2026-12-02T01:00:00.000Z'), reason: 'POINTS_EXPIRED' }] });
    await done;
    expect(h.create.mock.calls.map((c) => [c[0].data.reason, c[0].data.delta])).toEqual([
      ['ORDER_REFUND_POINTS:C1', 40],
      ['ORDER_REVERSED:C1', 0],
    ]);
    expect(h.update.mock.calls[0][0].data).toEqual({ pointsBalance: { increment: 40 } });
  });

  it('trần theo số dư gồm cả điểm hoàn của chính đơn: số dư 0 + hoàn 40 → thu hồi đủ 20, hoàn trước rồi mới trừ', async () => {
    const { h, done } = run({ ...order, pointsUsed: 40 }, { ledger: [lot()], balance: 0 });
    await done;
    expect(h.create.mock.calls.map((c) => [c[0].data.reason, c[0].data.delta])).toEqual([
      ['ORDER_REFUND_POINTS:C1', 40],
      ['ORDER_REVERSED:C1', -20],
    ]);
    expect(h.update.mock.invocationCallOrder[0]).toBeLessThan(h.updateMany.mock.invocationCallOrder[0]!);
    expect(h.updateMany.mock.calls[0]![0]).toEqual({ where: { id: 'u1', pointsBalance: { gte: 20 } }, data: { pointsBalance: { decrement: 20 } } });
  });

  it('điểm hoàn không đủ trang trải (số dư 3 + hoàn 5) → thu hồi 8 là tối đa, không quá số dư sau hoàn', async () => {
    const { h, done } = run({ ...order, pointsUsed: 5 }, { ledger: [lot()], balance: 3 });
    await done;
    expect(h.create.mock.calls[1][0].data.delta).toBe(-8);
  });
});

/**
 * PD-3 (spec 2.5, T10 mức unit) + review B1: phần STANDARD giữ dòng ORDER_REFUND_POINTS cũ. Phần CONVERTED
 * (tiền trả trước) KHÔNG hoàn ở đây nữa: reverseOrderPoints chạy sau khi tx huỷ đã commit, nên nếu ném lỗi thì
 * khách mất điểm vĩnh viễn. OrderReversalService.reverseFinancials hoàn nó trong tx huỷ (order-reversal.service.spec.ts).
 */
describe('LoyaltyService.reverseOrderPoints chỉ hoàn phần STANDARD (PD-3, review B1)', () => {
  const makePrisma = (order: ReverseOrder, reversed: unknown = null) => reverseHarness(order, { reversed, delivered: null });

  it('đơn tiêu 30 STANDARD + 120 CONVERTED → chỉ ORDER_REFUND_POINTS +30 (STANDARD); lô CONVERTED do reverseFinancials hoàn', async () => {
    const { prisma, create, update } = makePrisma({
      id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 0, pointsUsed: 150, pointsUsedConverted: 120,
    });
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    expect(create.mock.calls.map((c) => c[0].data)).toEqual([
      expect.objectContaining({ reason: 'ORDER_REFUND_POINTS:C1', delta: 30, lot: 'STANDARD', refType: 'ORDER', refId: 'o1' }),
    ]);
    expect(update.mock.calls.map((c) => c[0].data)).toEqual([{ pointsBalance: { increment: 30 } }]);
  });

  /**
   * OQ-15: điểm hoàn là điểm thường như mọi điểm thưởng khác, phải có hạn theo loyalty.point_expire_months.
   * Trước đây dòng hoàn ghi expiresAt NULL nên điểm khách đã tiêu rồi được hoàn sẽ sống vĩnh viễn.
   */
  describe('hạn của điểm hoàn (OQ-15)', () => {
    const NOW = new Date('2026-10-11T03:00:00.000Z');
    const configWith = (months: unknown) =>
      ({ get: async <T>(k: string, fb?: T): Promise<T> => (k === 'loyalty.point_expire_months' ? (months as T) : (fb as T)) }) as unknown as SystemConfigService;

    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
      jest.setSystemTime(NOW);
    });
    afterEach(() => jest.useRealTimers());

    const order = { id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 0, pointsUsed: 40, pointsUsedConverted: 0 };

    it('ORDER_REFUND_POINTS có expiresAt = bây giờ + 12 tháng (mặc định loyalty.point_expire_months)', async () => {
      const { prisma, create } = makePrisma(order);
      await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0][0].data).toMatchObject({
        reason: 'ORDER_REFUND_POINTS:C1',
        lot: 'STANDARD',
        delta: 40,
        expiresAt: new Date('2027-10-11T16:59:59.999Z'),
      });
    });

    it('đọc loyalty.point_expire_months từ cấu hình (6 tháng)', async () => {
      const { prisma, create } = makePrisma(order);
      await new LoyaltyService(prisma, configWith(6)).reverseOrderPoints('o1');
      expect(create.mock.calls[0][0].data.expiresAt).toEqual(new Date('2027-04-11T16:59:59.999Z'));
    });

    it.each([[0], [-3], ['abc'], [null], [Number.NaN]])('cấu hình hỏng (%p) → quay về 12 tháng, vẫn có hạn', async (bad) => {
      const { prisma, create } = makePrisma(order);
      await new LoyaltyService(prisma, configWith(bad)).reverseOrderPoints('o1');
      expect(create.mock.calls[0][0].data.expiresAt).toEqual(new Date('2027-10-11T16:59:59.999Z'));
    });

    // PE-3: thưởng vòng quay/nhiệm vụ (GameService) và điểm đánh giá (ReviewsService) gọi thẳng helper này.
    it('pointsExpiresAt công khai: tính từ `from` truyền vào (không phải bây giờ), cùng luật tháng và cấu hình hỏng → 12', async () => {
      const from = new Date('2026-10-11T03:00:00.000Z');
      jest.setSystemTime(new Date('2030-01-01T00:00:00.000Z'));
      const { prisma } = makePrisma(order);
      await expect(new LoyaltyService(prisma, configWith(6)).pointsExpiresAt(from)).resolves.toEqual(new Date('2027-04-11T16:59:59.999Z'));
      await expect(new LoyaltyService(prisma, configWith('abc')).pointsExpiresAt(from)).resolves.toEqual(new Date('2027-10-11T16:59:59.999Z'));
      expect(from).toEqual(new Date('2026-10-11T03:00:00.000Z'));
    });

    it('đơn đã giao: dòng ORDER_REVERSED (trừ) không mang hạn, chỉ dòng hoàn điểm đã tiêu mang hạn', async () => {
      const { prisma, create } = reverseHarness({ ...order, pointsEarned: 50 });
      await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
      const rows = create.mock.calls.map((c) => c[0].data);
      expect(rows.map((r) => [r.reason, r.delta, r.expiresAt ?? null])).toEqual([
        ['ORDER_REFUND_POINTS:C1', 40, new Date('2027-10-11T16:59:59.999Z')],
        ['ORDER_REVERSED:C1', -50, null],
      ]);
    });

    it('đã hoàn rồi (idempotent) → không ghi dòng nào, kể cả dòng có hạn', async () => {
      const { prisma, create } = makePrisma(order, { id: 'rev-1' });
      await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
      expect(create).not.toHaveBeenCalled();
    });
  });

  it('đơn chỉ tiêu lô CONVERTED → không ghi gì (đã hoàn trong tx huỷ), không cộng lô nào', async () => {
    const { prisma, create, update } = makePrisma({
      id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 0, pointsUsed: 50, pointsUsedConverted: 50,
    });
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('kiểm "đã đảo chưa" KHÔNG gồm ORDER_REFUND_CONVERTED (dòng đó do tx huỷ ghi trước, sẽ làm bỏ qua hoàn STANDARD và đảo pointsEarned)', async () => {
    const { prisma, findFirst } = makePrisma({
      id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 0, pointsUsed: 150, pointsUsedConverted: 120,
    });
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    const reasons: string[] = findFirst.mock.calls[0]![0].where.reason.in;
    expect(reasons).toEqual(['ORDER_REVERSED:C1', 'ORDER_REFUND_POINTS:C1']);
  });

  it('đơn đã DELIVERED + tiêu cả hai lô, tx huỷ đã hoàn CONVERTED → vẫn đảo pointsEarned và hoàn phần STANDARD', async () => {
    const { prisma, create } = reverseHarness({
      id: 'o1', code: 'C1', userId: 'u1', pointsEarned: 50, pointsUsed: 150, pointsUsedConverted: 120,
    });
    await new LoyaltyService(prisma, makeConfig()).reverseOrderPoints('o1');
    expect(create.mock.calls.map((c) => [c[0].data.reason, c[0].data.delta])).toEqual([
      ['ORDER_REFUND_POINTS:C1', 30],
      ['ORDER_REVERSED:C1', -50],
    ]);
  });
});

/**
 * Sổ PointsTransaction giả lọc ĐÚNG theo where (userId/reason.startsWith/delta.gt/createdAt.gte/
 * refId.in) — test hành vi "điểm xét hạng" theo dữ liệu, không phụ thuộc hình dạng câu truy vấn.
 */
type LedgerRow = { userId?: string; reason: string; delta: number; refId?: string | null; createdAt?: Date; expiresAt?: Date | null; lot?: string };
function fakeLedger(rows: LedgerRow[]) {
  const all = rows.map((r) => ({ userId: 'u1', refId: null as string | null, createdAt: new Date(), lot: 'STANDARD', ...r }));
  type W = {
    userId?: string;
    lot?: string;
    reason?: { startsWith?: string };
    delta?: { gt?: number };
    createdAt?: { gte?: Date };
    refId?: { in?: string[] };
  };
  const match = (r: (typeof all)[number], w: W) =>
    (!w.userId || r.userId === w.userId) &&
    (!w.lot || r.lot === w.lot) &&
    (!w.reason?.startsWith || r.reason.startsWith(w.reason.startsWith)) &&
    (w.delta?.gt === undefined || r.delta > w.delta.gt) &&
    (!w.createdAt?.gte || r.createdAt >= w.createdAt.gte) &&
    (!w.refId?.in || (r.refId != null && w.refId.in.includes(r.refId)));
  return {
    findMany: jest.fn(async ({ where }: { where: W }) => all.filter((r) => match(r, where))),
    aggregate: jest.fn(async ({ where }: { where: W }) => {
      const hit = all.filter((r) => match(r, where));
      return { _sum: { delta: hit.length ? hit.reduce((s, r) => s + r.delta, 0) : null } };
    }),
  };
}

/** Dòng ReturnRequest đã duyệt trả MỘT PHẦN mà LoyaltyService đọc để trừ khỏi hạng. */
type PartialRow = { orderId: string; refundAmount: number | null; shippingRefund: number; pointsReversed: number };

/** Không có đơn nào trong 12 tháng: getOverview vẫn đọc tiền mua để tính tiến độ lên hạng. */
const NO_SPEND = () => ({
  aggregate: jest.fn().mockResolvedValue({ _sum: { total: 0 } }),
  findMany: jest.fn().mockResolvedValue([]),
});

describe('LoyaltyService.recalcTier (chọn hạng cao nhất đạt được)', () => {
  const TIERS = [
    { id: 'mam', sortOrder: 0, minPoints: 0, minSpending: null },
    { id: 'loc', sortOrder: 1, minPoints: 1000, minSpending: 5_000_000 },
    { id: 'dai', sortOrder: 2, minPoints: 5000, minSpending: 20_000_000 },
  ];
  // Hạng chỉ xét theo điểm tích (không có mốc chi tiêu): dùng để kiểm whitelist điểm xét hạng.
  const POINT_TIERS: typeof TIERS = [
    { id: 'mam', sortOrder: 0, minPoints: 0, minSpending: null },
    { id: 'loc', sortOrder: 1, minPoints: 1000, minSpending: null },
    { id: 'dai', sortOrder: 2, minPoints: 5000, minSpending: null },
  ];
  function prismaFor(
    user: { pointsBalance: number; tierId: string | null },
    spent12m: number,
    earned12m?: number,
    ledgerRows?: LedgerRow[],
    partial?: { requests?: PartialRow[]; orders?: { id: string; total: number }[] },
    tiers: typeof TIERS = TIERS,
  ) {
    const update = jest.fn().mockResolvedValue({});
    const aggregate = jest.fn().mockResolvedValue({ _sum: { total: spent12m } });
    const orderFindMany = jest.fn().mockResolvedValue(partial?.orders ?? []);
    const returnFindMany = jest.fn().mockResolvedValue(partial?.requests ?? []);
    // Hạng xét theo điểm ĐÃ TÍCH từ đơn đã giao trong 12 tháng (sổ PointsTransaction), không phải
    // số dư còn lại — mặc định 1 dòng ORDER_DELIVERED bằng số dư để các test cũ giữ nguyên ý nghĩa.
    const pts = earned12m ?? user.pointsBalance;
    const ledger = fakeLedger(
      ledgerRows ?? (pts > 0 ? [{ reason: 'ORDER_DELIVERED:TUBU1', delta: pts, refId: 'o1' }] : []),
    );
    const prisma = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', ...user }),
        update,
        // Đổi hạng ghi bằng updateMany có điều kiện hạng cũ; dồn về `update` để các ca dưới đọc chung một chỗ.
        updateMany: jest.fn(async (args: { data: unknown }) => {
          await update({ data: args.data });
          return { count: 1 };
        }),
      },
      membershipTier: { findMany: jest.fn().mockResolvedValue(tiers) },
      order: { aggregate, findMany: orderFindMany },
      returnRequest: { findMany: returnFindMany },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: ledger,
    } as unknown as PrismaService;
    return { prisma, update, aggregate, ledger, orderFindMany, returnFindMany };
  }

  describe('tin lên hạng', () => {
    function withNotify(user: { pointsBalance: number; tierId: string | null }, spent12m: number, graceUntil?: Date) {
      const r = prismaFor({ ...user, ...(graceUntil ? { tierGraceUntil: graceUntil } : {}) } as never, spent12m);
      const notifySafe = jest.fn().mockResolvedValue(true);
      const svc = new LoyaltyService(r.prisma, makeConfig(), undefined, { notifySafe } as never);
      return { ...r, notifySafe, svc };
    }
    const NAMED = [
      { id: 'mam', name: 'Mầm', sortOrder: 0, minPoints: 0, minSpending: null },
      { id: 'loc', name: 'Lộc', sortOrder: 1, minPoints: 1000, minSpending: 5_000_000 },
      { id: 'dai', name: 'Đại thụ', sortOrder: 2, minPoints: 5000, minSpending: 20_000_000 },
    ];

    it('lên hạng cao hơn → một tin TIER_UPGRADED chỉ mang tên hạng mới', async () => {
      const { prisma, notifySafe, svc } = withNotify({ pointsBalance: 0, tierId: 'mam' }, 6_000_000);
      (prisma.membershipTier.findMany as jest.Mock).mockResolvedValue(NAMED);
      await svc.recalcTier('u1');
      expect(notifySafe).toHaveBeenCalledTimes(1);
      expect(notifySafe.mock.calls[0]!.slice(0, 3)).toEqual(['u1', 'TIER_UPGRADED', { tier: 'Lộc' }]);
      expect(notifySafe.mock.calls[0]![3]).toMatchObject({ dedupeKey: expect.stringMatching(/^tier-up:loc:/) });
    });

    it('lên hạng có quà (cờ quà hạng bật) → tin quà thay tin TIER_UPGRADED, chỉ một tin', async () => {
      const r = prismaFor({ pointsBalance: 0, tierId: 'mam' } as never, 6_000_000);
      (r.prisma.membershipTier.findMany as jest.Mock).mockResolvedValue(NAMED);
      const notifySafe = jest.fn().mockResolvedValue(true);
      const grantTierUpgradeGift = jest.fn().mockResolvedValue(true);
      const svc = new LoyaltyService(r.prisma, makeConfig(), undefined, { notifySafe } as never, { grantTierUpgradeGift } as never);
      await svc.recalcTier('u1');
      expect(grantTierUpgradeGift).toHaveBeenCalledWith('u1', { id: 'loc', name: 'Lộc' });
      expect(notifySafe).not.toHaveBeenCalled();
    });

    it('cấp quà lỗi → vẫn gửi tin TIER_UPGRADED, recalc không ném', async () => {
      const r = prismaFor({ pointsBalance: 0, tierId: 'mam' } as never, 6_000_000);
      (r.prisma.membershipTier.findMany as jest.Mock).mockResolvedValue(NAMED);
      const notifySafe = jest.fn().mockResolvedValue(true);
      const svc = new LoyaltyService(r.prisma, makeConfig(), undefined, { notifySafe } as never, { grantTierUpgradeGift: jest.fn().mockRejectedValue(new Error('db')) } as never);
      jest.spyOn((svc as unknown as { logger: { error: () => void } }).logger, 'error').mockImplementation(() => undefined);
      await svc.recalcTier('u1');
      expect(notifySafe.mock.calls[0]!.slice(0, 2)).toEqual(['u1', 'TIER_UPGRADED']);
    });

    it('giữ nguyên hạng → không tin', async () => {
      const { prisma, notifySafe, svc } = withNotify({ pointsBalance: 0, tierId: 'loc' }, 6_000_000);
      (prisma.membershipTier.findMany as jest.Mock).mockResolvedValue(NAMED);
      await svc.recalcTier('u1');
      expect(notifySafe).not.toHaveBeenCalled();
    });

    it('hạ hạng (hết ân hạn) → không tin', async () => {
      const { prisma, notifySafe, svc } = withNotify({ pointsBalance: 0, tierId: 'dai' }, 6_000_000, new Date(Date.now() - 864e5));
      (prisma.membershipTier.findMany as jest.Mock).mockResolvedValue(NAMED);
      await svc.recalcTier('u1');
      expect(notifySafe).not.toHaveBeenCalled();
    });

    it('chưa có hạng được gán hạng đầu → không tin', async () => {
      const { prisma, notifySafe, svc } = withNotify({ pointsBalance: 0, tierId: null }, 0);
      (prisma.membershipTier.findMany as jest.Mock).mockResolvedValue(NAMED);
      await svc.recalcTier('u1');
      expect(notifySafe).not.toHaveBeenCalled();
    });

    it('chưa có hạng, đơn đầu đưa thẳng lên hạng cao hơn hạng đầu → có tin', async () => {
      const { prisma, notifySafe, svc } = withNotify({ pointsBalance: 0, tierId: null }, 6_000_000);
      (prisma.membershipTier.findMany as jest.Mock).mockResolvedValue(NAMED);
      await svc.recalcTier('u1');
      expect(notifySafe).toHaveBeenCalledTimes(1);
      expect(notifySafe.mock.calls[0]!.slice(0, 3)).toEqual(['u1', 'TIER_UPGRADED', { tier: 'Lộc' }]);
    });

    it('lượt song song thua so-và-ghi (hạng đã bị lượt khác đổi) → không tin', async () => {
      const { prisma, notifySafe, svc } = withNotify({ pointsBalance: 0, tierId: 'mam' }, 6_000_000);
      (prisma.membershipTier.findMany as jest.Mock).mockResolvedValue(NAMED);
      (prisma.user.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
      await svc.recalcTier('u1');
      expect(notifySafe).not.toHaveBeenCalled();
    });
  });

  it('điểm cao nhưng chi tiêu thấp → KHÔNG lên hạng có mốc chi tiêu (hạng xét theo tiền mua)', async () => {
    const { prisma, update } = prismaFor({ pointsBalance: 5000, tierId: 'mam' }, 0);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update).not.toHaveBeenCalled();
  });

  it('đạt hạng theo ĐIỂM khi hạng không có mốc chi tiêu → nâng lên hạng cao nhất đạt', async () => {
    const { prisma, update } = prismaFor({ pointsBalance: 5000, tierId: 'mam' }, 0, undefined, undefined, undefined, POINT_TIERS);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update.mock.calls[0][0].data.tierId).toBe('dai');
  });

  it('số dư điểm tụt về 0 nhưng chi tiêu 12 tháng đủ → vẫn đạt hạng theo tiền mua', async () => {
    const { prisma, update } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 25_000_000, 0);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update.mock.calls[0][0].data.tierId).toBe('dai');
  });

  it('đạt hạng theo CHI TIÊU 12 tháng (dù điểm thấp)', async () => {
    const { prisma, update } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 6_000_000);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update.mock.calls[0][0].data.tierId).toBe('loc');
  });

  // P2 (docs/2026-09-08-review-progress.md): hạng xét theo `user.pointsBalance` — tức số điểm
  // CÒN LẠI. Tiêu điểm khi thanh toán (hoặc điểm hết hạn) làm số dư tụt xuống dưới mốc →
  // sau thời gian ân hạn là bị HẠ HẠNG, mất luôn ×1,5 điểm và freeship. Dùng chính loyalty
  // currency đúng mục đích lại bị phạt. Phải xét theo điểm đã TÍCH được (12 tháng, cùng cửa
  // sổ với tiêu chí chi tiêu).
  it('tiêu điểm làm số dư tụt dưới mốc → VẪN giữ hạng (xét theo điểm đã tích, không phải số dư)', async () => {
    // Đã tích 5000 điểm trong 12 tháng, tiêu còn 100 → vẫn phải là hạng 'dai'.
    const { prisma, update } = prismaFor({ pointsBalance: 100, tierId: 'mam' }, 0, 5000, undefined, undefined, POINT_TIERS);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update.mock.calls[0][0].data.tierId).toBe('dai');
  });

  it('điểm xét hạng = WHITELIST dòng ORDER_DELIVERED dương trong 12 tháng', async () => {
    const { prisma, ledger } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0, 0);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    const where = ledger.findMany.mock.calls[0]![0].where as Record<string, unknown> & { createdAt: { gte: unknown } };
    expect(where).toMatchObject({ userId: 'u1', reason: { startsWith: 'ORDER_DELIVERED:' }, delta: { gt: 0 } });
    expect(where.createdAt.gte).toBeInstanceOf(Date);
    // Không còn blacklist — mọi nguồn khác mặc định KHÔNG tính.
    expect(where.NOT).toBeUndefined();
  });

  // Hạng là hạng theo CHI TIÊU (minPoints = minSpending / loyalty.vnd_per_point: 500đ ↔ 5tr, …).
  // Chỉ điểm sinh từ đơn online ĐÃ GIAO mới đẩy hạng. Bản blacklist cũ vẫn đếm GAME_SPIN_WIN
  // (quay vòng quay = đổi số dư thành điểm hạng), REVIEW, SEASONPASS; và bỏ qua ORDER_REVERSED.
  it('điểm danh / POS / hoàn điểm / vòng quay / đánh giá / season pass KHÔNG tính vào điểm xét hạng', async () => {
    const { prisma, update } = prismaFor({ pointsBalance: 99_999, tierId: 'mam' }, 0, undefined, [
      { reason: 'ORDER_DELIVERED:TUBU1', delta: 300, refId: 'o1' },
      { reason: 'DAILY_CHECKIN:DAY_7', delta: 2000, refId: '2026-09-01' },
      { reason: 'POS_OFFLINE_ORDER:HD1', delta: 2000, refId: 'pos1' },
      { reason: 'ORDER_REFUND_POINTS:TUBU9', delta: 2000, refId: 'o9' },
      { reason: 'GAME_SPIN_WIN', delta: 2000 },
      { reason: 'REVIEW:ca-phe', delta: 2000, refId: 'rv1' },
      { reason: 'SEASONPASS:s1:5:FREE', delta: 2000 },
    ], undefined, POINT_TIERS);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update).not.toHaveBeenCalled(); // 300 điểm → vẫn Mầm Xanh
  });

  it('mua → giao → TRẢ HÀNG: ORDER_REVERSED của CÙNG đơn bị trừ khỏi điểm xét hạng', async () => {
    const { prisma, update, ledger } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0, undefined, [
      { reason: 'ORDER_DELIVERED:TUBU1', delta: 6000, refId: 'o1' },
      { reason: 'ORDER_REVERSED:TUBU1', delta: -6000, refId: 'o1' },
      { reason: 'ORDER_DELIVERED:TUBU2', delta: 1200, refId: 'o2' },
    ], undefined, POINT_TIERS);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update.mock.calls[0][0].data.tierId).toBe('loc'); // 6000 − 6000 + 1200 = 1200, KHÔNG phải 'dai'
    const revWhere = (ledger.findMany.mock.calls[1] as unknown as [{ where: { refId: { in: string[] } } }])[0].where;
    expect(revWhere).toMatchObject({ userId: 'u1', reason: { startsWith: 'ORDER_REVERSED:' } });
    expect([...revWhere.refId.in].sort()).toEqual(['o1', 'o2']);
  });

  // PF-3: reverseOrderPoints chỉ thu hồi phần còn lại của lô (đã hết hạn hay đã tiêu thì ít hơn, có khi 0), nhưng đơn đã
  // trả thì chi tiêu của nó không còn thuộc hạng: loại cả đơn, không trừ theo delta của dòng thu hồi.
  it.each([[-2000], [0]])('đơn bị trả mà dòng ORDER_REVERSED chỉ thu hồi %i/6000 → vẫn bỏ NGUYÊN 6000 điểm của đơn đó', async (partial) => {
    const { prisma, update } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0, undefined, [
      { reason: 'ORDER_DELIVERED:TUBU1', delta: 6000, refId: 'o1' },
      { reason: 'ORDER_REVERSED:TUBU1', delta: partial, refId: 'o1' },
      { reason: 'ORDER_DELIVERED:TUBU2', delta: 1200, refId: 'o2' },
    ], undefined, POINT_TIERS);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update.mock.calls[0][0].data.tierId).toBe('loc'); // chỉ còn 1200 của đơn o2
  });

  it('đơn giao TRƯỚC cửa sổ 12 tháng bị trả trong cửa sổ → không trừ nhầm (chỉ khớp đơn có dòng giao trong cửa sổ)', async () => {
    const old = new Date(Date.now() - 400 * 864e5);
    const { prisma, update } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0, undefined, [
      { reason: 'ORDER_DELIVERED:OLD', delta: 3000, refId: 'o-old', createdAt: old },
      { reason: 'ORDER_REVERSED:OLD', delta: -3000, refId: 'o-old' },
      { reason: 'ORDER_DELIVERED:NEW', delta: 1500, refId: 'o-new' },
    ], undefined, POINT_TIERS);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update.mock.calls[0][0].data.tierId).toBe('loc'); // 1500, không phải 1500 − 3000
  });

  it('getOverview: "còn X điểm lên hạng" tính theo điểm xét hạng (whitelist), không theo số dư', async () => {
    const ledger = fakeLedger([
      { reason: 'ORDER_DELIVERED:TUBU1', delta: 300, refId: 'o1' },
      { reason: 'DAILY_CHECKIN:DAY_1', delta: 600, refId: '2026-09-01' },
      { reason: 'GAME_SPIN_WIN', delta: 500 },
    ]);
    const prisma = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 900, tierId: null, tier: null }),
      },
      membershipTier: { findMany: jest.fn().mockResolvedValue(TIERS) },
      order: NO_SPEND(),
      pointsTransaction: ledger,
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const ov = await new LoyaltyService(prisma, makeConfig()).getOverview('u1');
    expect(ov.tierPoints).toBe(300);
    expect(ov.nextTier).toMatchObject({ id: 'loc', pointsToGo: 700 });
    expect((ledger.findMany.mock.calls[0]![0].where as { reason: unknown }).reason).toEqual({ startsWith: 'ORDER_DELIVERED:' });
  });

  it('getOverview: tiến độ lên hạng theo tiền mua 12 tháng (spent12m, spendingToGo)', async () => {
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: null, tier: null }) },
      membershipTier: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'mam', name: 'Mầm Xanh', sortOrder: 0, minPoints: 0, minSpending: null, pointMultiplier: 1 },
          { id: 'loc', name: 'Lộc Biếc', sortOrder: 1, minPoints: 30_000, minSpending: 1_500_000, pointMultiplier: 1.2 },
        ]),
      },
      order: { aggregate: jest.fn().mockResolvedValue({ _sum: { total: 600_000 } }), findMany: jest.fn().mockResolvedValue([]) },
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: fakeLedger([]),
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const ov = await new LoyaltyService(prisma, makeConfig()).getOverview('u1');
    expect(ov.spent12m).toBe(600_000);
    expect(ov.nextTier).toMatchObject({ id: 'loc', minSpending: 1_500_000, spendingToGo: 900_000 });
  });

  it('getOverview (W121): quyền lợi của hạng kế và của từng hạng đi kèm bảng hạng (chỉ đọc, không đổi mức)', async () => {
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: null, tier: null }) },
      membershipTier: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'mam', name: 'Mầm Xanh', sortOrder: 0, minPoints: 0, minSpending: null, pointMultiplier: 1, perks: ['Tích Điểm Xanh x1'] },
          { id: 'loc', name: 'Lộc Biếc', sortOrder: 1, minPoints: 30_000, minSpending: 1_500_000, pointMultiplier: 1.2, perks: ['Tích Điểm Xanh x1.2', 'Miễn phí giao hàng đơn từ 99k'] },
        ]),
      },
      order: { aggregate: jest.fn().mockResolvedValue({ _sum: { total: 600_000 } }), findMany: jest.fn().mockResolvedValue([]) },
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: fakeLedger([]),
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const ov = await new LoyaltyService(prisma, makeConfig()).getOverview('u1');
    expect(ov.nextTier?.perks).toEqual(['Tích Điểm Xanh x1.2', 'Miễn phí giao hàng đơn từ 99k']);
    expect(ov.tiers.map((t) => t.perks)).toEqual([['Tích Điểm Xanh x1'], ['Tích Điểm Xanh x1.2', 'Miễn phí giao hàng đơn từ 99k']]);
  });

  describe('getOverview: hạn giữ hạng (tierGraceUntil)', () => {
    const GRACE_TIERS = [
      { id: 'mam', name: 'Mầm Xanh', sortOrder: 0, minPoints: 0, minSpending: null, pointMultiplier: 1 },
      { id: 'loc', name: 'Lộc Biếc', sortOrder: 1, minPoints: 30_000, minSpending: 1_500_000, pointMultiplier: 1.2 },
    ];
    const build = (user: Record<string, unknown>) =>
      ({
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, ...user }) },
        membershipTier: { findMany: jest.fn().mockResolvedValue(GRACE_TIERS) },
        order: { aggregate: jest.fn().mockResolvedValue({ _sum: { total: 1_100_000 } }), findMany: jest.fn().mockResolvedValue([]) },
        returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
        externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
        pointsTransaction: fakeLedger([]),
        $queryRaw: jest.fn().mockResolvedValue([]),
      }) as unknown as PrismaService;

    it('đang trong hạn giữ hạng: trả ngày hết hạn và số tiền mua còn thiếu để giữ hạng hiện tại', async () => {
      const until = new Date(Date.now() + 10 * 864e5);
      const ov = await new LoyaltyService(build({ tierId: 'loc', tier: GRACE_TIERS[1], tierGraceUntil: until }), makeConfig()).getOverview('u1');
      expect(ov.tierGrace).toEqual({ until: until.toISOString(), spendingToKeep: 400_000, pointsToKeep: 30_000 });
    });

    it('số còn thiếu tính trên khung 12 tháng kết thúc ở ngày hết hạn: đơn sắp rơi khỏi khung không được tính', async () => {
      const DAY = 864e5;
      const until = new Date(Date.now() + 20 * DAY);
      const orders = [
        { total: 1_000_000, createdAt: new Date(Date.now() - 355 * DAY) }, // còn trong khung trượt từ hôm nay, nhưng rơi ra trước ngày hết hạn
        { total: 300_000, createdAt: new Date(Date.now() - 100 * DAY) },
      ];
      const prisma = {
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: 'loc', tier: GRACE_TIERS[1], tierGraceUntil: until }) },
        membershipTier: { findMany: jest.fn().mockResolvedValue(GRACE_TIERS) },
        order: {
          aggregate: jest.fn(async ({ where }: { where: { createdAt: { gte: Date } } }) => ({
            _sum: { total: orders.filter((o) => o.createdAt >= where.createdAt.gte).reduce((a, o) => a + o.total, 0) },
          })),
          findMany: jest.fn().mockResolvedValue([]),
        },
        returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
        externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
        pointsTransaction: fakeLedger([]),
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      const svc = new LoyaltyService(prisma, makeConfig());
      const gap = await svc.tierKeepGap('u1', GRACE_TIERS[1] as never, until);
      expect(gap.spendingToKeep).toBe(1_200_000);
      const ov = await svc.getOverview('u1');
      expect(ov.tierGrace?.spendingToKeep).toBe(1_200_000);
      expect(ov.spent12m).toBe(1_300_000);
    });

    it('khung giữ hạng bắt đầu từ lượt xét 03:15 (giờ VN) đầu tiên sau hạn: đơn nằm giữa hai mốc không được tính', async () => {
      // Hạn 17:00 giờ VN ngày 20/11; lượt xét hạ hạng chạy 03:15 sáng 21/11 nhìn lại từ 03:15 ngày 21/11 năm trước.
      const until = new Date('2026-11-20T10:00:00.000Z');
      const orders = [
        { total: 1_000_000, createdAt: new Date('2025-11-20T15:00:00.000Z') }, // sau (until − 12 tháng), trước (03:15 − 12 tháng)
        { total: 300_000, createdAt: new Date('2026-03-01T03:00:00.000Z') },
      ];
      const prisma = {
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0 }) },
        membershipTier: { findMany: jest.fn().mockResolvedValue(GRACE_TIERS) },
        order: {
          aggregate: jest.fn(async ({ where }: { where: { createdAt: { gte: Date } } }) => ({
            _sum: { total: orders.filter((o) => o.createdAt >= where.createdAt.gte).reduce((a, o) => a + o.total, 0) },
          })),
          findMany: jest.fn().mockResolvedValue([]),
        },
        returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
        externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
        pointsTransaction: fakeLedger([]),
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      const gap = await new LoyaltyService(prisma, makeConfig()).tierKeepGap('u1', GRACE_TIERS[1] as never, until);
      expect(gap.spendingToKeep).toBe(1_200_000);
    });

    it('hạn đã qua 03:15 giờ VN của ngày đó thì lượt xét là 03:15 ngày hôm sau', async () => {
      const calls: Date[] = [];
      const prisma = {
        order: {
          aggregate: jest.fn(async ({ where }: { where: { createdAt: { gte: Date } } }) => {
            calls.push(where.createdAt.gte);
            return { _sum: { total: 0 } };
          }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
        externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
        pointsTransaction: fakeLedger([]),
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      const svc = new LoyaltyService(prisma, makeConfig());
      // 02:00 giờ VN ngày 21/11 (19:00Z ngày 20): lượt 03:15 cùng ngày chưa tới → lượt đó là 03:15 ngày 21 (20:15Z ngày 20).
      await svc.tierKeepGap('u1', GRACE_TIERS[1] as never, new Date('2026-11-20T19:00:00.000Z'));
      // 04:00 giờ VN ngày 21/11 (21:00Z ngày 20): đã qua 03:15 → lượt kế là 03:15 ngày 22 (20:15Z ngày 21).
      await svc.tierKeepGap('u1', GRACE_TIERS[1] as never, new Date('2026-11-20T21:00:00.000Z'));
      expect(calls[0]!.toISOString()).toBe('2025-11-20T20:15:00.000Z');
      expect(calls[1]!.toISOString()).toBe('2025-11-21T20:15:00.000Z');
    });

    it('hạn chỉ vài giây sau 03:15 (hạn do cron đặt): lấy lượt 03:15 ngày hôm sau, kể cả múi giờ máy khác nhau', async () => {
      const calls: Date[] = [];
      const prisma = {
        order: {
          aggregate: jest.fn(async ({ where }: { where: { createdAt: { gte: Date } } }) => {
            calls.push(where.createdAt.gte);
            return { _sum: { total: 0 } };
          }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
        externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
        pointsTransaction: fakeLedger([]),
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      const svc = new LoyaltyService(prisma, makeConfig());
      // 03:15:02 giờ VN ngày 21/11 (20:15:02Z ngày 20) và đúng 03:15:00.
      await svc.tierKeepGap('u1', GRACE_TIERS[1] as never, new Date('2026-11-20T20:15:02.000Z'));
      await svc.tierKeepGap('u1', GRACE_TIERS[1] as never, new Date('2026-11-20T20:15:00.000Z'));
      expect(calls[0]!.toISOString()).toBe('2025-11-21T20:15:00.000Z');
      expect(calls[1]!.toISOString()).toBe('2025-11-20T20:15:00.000Z');
    });

    it('không có hạn, hoặc hạn đã qua, hoặc chưa có hạng: không trả tierGrace', async () => {
      const past = new Date(Date.now() - 864e5);
      expect((await new LoyaltyService(build({ tierId: 'loc', tier: GRACE_TIERS[1], tierGraceUntil: null }), makeConfig()).getOverview('u1')).tierGrace).toBeNull();
      expect((await new LoyaltyService(build({ tierId: 'loc', tier: GRACE_TIERS[1], tierGraceUntil: past }), makeConfig()).getOverview('u1')).tierGrace).toBeNull();
      expect((await new LoyaltyService(build({ tierId: null, tier: null, tierGraceUntil: new Date(Date.now() + 864e5) }), makeConfig()).getOverview('u1')).tierGrace).toBeNull();
    });
  });

  // ENGAGE-21: trang Điểm Xanh phải giải thích được cách tích/đổi điểm từ chính SystemConfig, không hardcode ở FE.
  it('getOverview: trả tỷ lệ tích/đổi điểm từ SystemConfig và mốc chi tiêu của từng hạng', async () => {
    const values: Record<string, number> = {
      'loyalty.earn_pct': 1.5,
      'loyalty.vnd_per_point_redeem': 1,
      'loyalty.max_redeem_pct': 0.3,
    };
    const config = { get: async <T>(k: string, fb?: T): Promise<T> => (values[k] ?? fb) as T } as unknown as SystemConfigService;
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: null, tier: null }) },
      membershipTier: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'mam', name: 'Mầm Xanh', sortOrder: 0, minPoints: 0, minSpending: null, pointMultiplier: 1 },
          { id: 'loc', name: 'Lộc Biếc', sortOrder: 1, minPoints: 500, minSpending: 5_000_000, pointMultiplier: 1.2 },
        ]),
      },
      order: NO_SPEND(),
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: fakeLedger([]),
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const ov = await new LoyaltyService(prisma, config).getOverview('u1');
    expect(ov.rates).toEqual({ earnPct: 1.5, vndPerPoint: 67, vndPerPointRedeem: 1, maxRedeemPct: 0.3 });
    expect(ov.tiers.map((t) => t.minSpending)).toEqual([null, 5_000_000]);
    expect(ov.nextTier).toMatchObject({ id: 'loc', minSpending: 5_000_000 });
  });

  // L2: khách chưa có hạng được hiển thị hạng thấp nhất (tiers[0]) nhưng server tích điểm với hệ số 1 (getTierMultiplier(null)).
  describe('getOverview: earnMultiplier là hệ số server sẽ dùng khi tích điểm', () => {
    const MULT_TIERS = [
      { id: 'mam', name: 'Mầm Xanh', sortOrder: 0, minPoints: 0, minSpending: null, pointMultiplier: 1.2, perks: [] },
      { id: 'loc', name: 'Lộc Biếc', sortOrder: 1, minPoints: 500, minSpending: 5_000_000, pointMultiplier: 1.5, perks: [] },
    ];
    const overviewFor = (user: { tierId: string | null; tier: unknown }) => {
      const prisma = {
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, ...user }) },
        membershipTier: { findMany: jest.fn().mockResolvedValue(MULT_TIERS) },
        order: NO_SPEND(),
        returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
        externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
        pointsTransaction: fakeLedger([]),
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      return new LoyaltyService(prisma, makeConfig()).getOverview('u1');
    };

    it('chưa có hạng, hạng thấp nhất có hệ số 1.2 → earnMultiplier 1 dù tier hiển thị vẫn là 1.2', async () => {
      const ov = await overviewFor({ tierId: null, tier: null });
      expect(ov.tier).toMatchObject({ id: 'mam', multiplier: 1.2 });
      expect(ov.earnMultiplier).toBe(1);
    });

    it('đã có hạng → earnMultiplier bằng hệ số của hạng đó', async () => {
      const ov = await overviewFor({ tierId: 'loc', tier: MULT_TIERS[1] });
      expect(ov.earnMultiplier).toBe(1.5);
    });
  });

  it('getOverview: SystemConfig sai kiểu → tỷ lệ rơi về mặc định (2%, 1đ/điểm, 20%)', async () => {
    const config = { get: async <T>(_k: string, _fb?: T): Promise<T> => 'oops' as unknown as T } as unknown as SystemConfigService;
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: null, tier: null }) },
      membershipTier: { findMany: jest.fn().mockResolvedValue(TIERS) },
      order: NO_SPEND(),
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: fakeLedger([]),
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const ov = await new LoyaltyService(prisma, config).getOverview('u1');
    expect(ov.rates).toEqual({ earnPct: 2, vndPerPoint: 50, vndPerPointRedeem: 1, maxRedeemPct: 0.2 });
  });

  // R2-ENGAGE-8
  it('getOverview: trả điểm sắp hết hạn gần nhất của lô thường và số tháng hết hạn theo cấu hình', async () => {
    const soon = new Date(Date.now() + 20 * 864e5);
    const later = new Date(Date.now() + 200 * 864e5);
    const ledger = fakeLedger([
      { reason: 'DAILY_CHECKIN:DAY_1', delta: 70, createdAt: new Date(Date.now() - 300 * 864e5), expiresAt: soon },
      { reason: 'GAME_SPIN_WIN:p1', delta: 30, createdAt: new Date(Date.now() - 10 * 864e5), expiresAt: later },
    ]);
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 100, tierId: null, tier: null }) },
      membershipTier: { findMany: jest.fn().mockResolvedValue(TIERS) },
      order: NO_SPEND(),
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: ledger,
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'loyalty.point_expire_months' ? 6 : fb) as T } as unknown as SystemConfigService;
    const ov = await new LoyaltyService(prisma, config).getOverview('u1');
    expect(ov.expiringPoints).toEqual({ amount: 70, expiresAt: soon.toISOString() });
    expect(ov.pointExpireMonths).toBe(6);
  });

  it('W42 getOverview: điểm sắp hết hạn tính cả lô điểm sàn: lô sàn hết hạn trước thì hiện lô sàn; cùng ngày thì cộng hai lô', async () => {
    const day = (n: number) => new Date(Date.now() + n * 864e5);
    const overview = async (rows: LedgerRow[], balances: { pointsBalance: number; pointsMarketplaceBalance: number }) => {
      const prisma = {
        user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', ...balances, pointsConvertedBalance: 0, tierId: null, tier: null }) },
        membershipTier: { findMany: jest.fn().mockResolvedValue(TIERS) },
        order: NO_SPEND(),
        returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
        externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
        pointsTransaction: fakeLedger(rows),
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      return (await new LoyaltyService(prisma, makeConfig()).getOverview('u1')).expiringPoints;
    };
    const mkt = day(10);
    expect(
      await overview(
        [
          { reason: 'DAILY_CHECKIN:DAY_1', delta: 70, expiresAt: day(20) },
          { reason: 'MARKETPLACE_ORDER:c1', delta: 500, expiresAt: mkt, lot: 'MARKETPLACE' },
        ],
        { pointsBalance: 70, pointsMarketplaceBalance: 500 },
      ),
    ).toEqual({ amount: 500, expiresAt: mkt.toISOString() });
    // Chỉ có điểm sàn: thẻ điểm vẫn báo sắp hết hạn như tin nhắc.
    expect(
      await overview([{ reason: 'MARKETPLACE_ORDER:c1', delta: 500, expiresAt: mkt, lot: 'MARKETPLACE' }], { pointsBalance: 0, pointsMarketplaceBalance: 500 }),
    ).toEqual({ amount: 500, expiresAt: mkt.toISOString() });
    const same = day(15);
    expect(
      await overview(
        [
          { reason: 'DAILY_CHECKIN:DAY_1', delta: 70, expiresAt: same },
          { reason: 'MARKETPLACE_ORDER:c1', delta: 500, expiresAt: same, lot: 'MARKETPLACE' },
        ],
        { pointsBalance: 70, pointsMarketplaceBalance: 500 },
      ),
    ).toEqual({ amount: 570, expiresAt: same.toISOString() });
  });

  it('getOverview: không có lô nào có hạn → expiringPoints null, pointExpireMonths mặc định 12', async () => {
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: null, tier: null }) },
      membershipTier: { findMany: jest.fn().mockResolvedValue(TIERS) },
      order: NO_SPEND(),
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: fakeLedger([]),
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const ov = await new LoyaltyService(prisma, makeConfig()).getOverview('u1');
    expect(ov.expiringPoints).toBeNull();
    expect(ov.pointExpireMonths).toBe(12);
  });

  it('PD-3 + W42 getOverview: trả số dư từng lô, pointsTotal gồm cả ba lô; redeemableTotal (quỹ vòng quay/cây/đổi quà) không gồm điểm sàn', async () => {
    const prisma = {
      user: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ id: 'u1', pointsBalance: 900, pointsConvertedBalance: 124, pointsMarketplaceBalance: 300, tierId: null, tier: null }),
      },
      membershipTier: { findMany: jest.fn().mockResolvedValue(TIERS) },
      order: NO_SPEND(),
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: fakeLedger([]),
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const ov = await new LoyaltyService(prisma, makeConfig()).getOverview('u1');
    expect(ov).toMatchObject({
      pointsBalance: 900,
      pointsConvertedBalance: 124,
      pointsMarketplaceBalance: 300,
      pointsTotal: 1324,
      redeemablePoints: 900,
      redeemableTotal: 1024,
      tierPoints: 0,
    });
  });

  // PD-3 T12: điểm quy đổi từ xu (tiền trả trước) không phải mua hàng, không đẩy hạng (Q-09).
  it('T12: 5.000 điểm quy đổi (XU_TO_POINTS, lô CONVERTED) + 0 đơn → vẫn hạng nền', async () => {
    const { prisma, update } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0, undefined, [
      { reason: 'XU_TO_POINTS:5000000', delta: 5000, refId: 'u1' },
      { reason: 'ORDER_REFUND_CONVERTED:TUBU1', delta: 2000, refId: 'o1' },
      { reason: 'ORDER_REFUND_XU:TUBU2', delta: 2000, refId: 'o2' },
    ]);
    (prisma.user.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'u1', pointsBalance: 0, pointsConvertedBalance: 9000, tierId: 'mam' });
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update).not.toHaveBeenCalled();
  });

  it('T12: chi tiêu 12 tháng cộng orders.total (đã trừ phần trả bằng điểm) → đơn trả hết bằng điểm quy đổi không tăng chi tiêu', async () => {
    const { prisma, aggregate } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(aggregate.mock.calls[0][0]._sum).toEqual({ total: true });
  });

  it('đã đúng hạng → không update', async () => {
    const { prisma, update } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(update).not.toHaveBeenCalled();
  });

  it('mặc định: chi tiêu lên hạng LOẠI TRỪ đơn trả bằng XU (chống lên hạng rẻ bằng xu)', async () => {
    const { prisma, aggregate } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0);
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
    expect(aggregate.mock.calls[0][0].where).toMatchObject({
      status: 'DELIVERED',
      paymentMethod: { not: 'XU' },
    });
  });

  it('config loyalty.earn_points_on_xu=true → KHÔNG loại trừ XU khỏi chi tiêu lên hạng', async () => {
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> => (k === 'loyalty.earn_points_on_xu' ? (true as T) : (fb as T)),
    } as unknown as SystemConfigService;
    const { prisma, aggregate } = prismaFor({ pointsBalance: 0, tierId: 'mam' }, 0);
    await new LoyaltyService(prisma, cfg).recalcTier('u1');
    expect(aggregate.mock.calls[0][0].where.paymentMethod).toBeUndefined();
  });

  it('preloadedTiers truyền vào → KHÔNG tự findMany lại (dùng cho batch recalcAllTiers)', async () => {
    const { prisma, update } = prismaFor({ pointsBalance: 5000, tierId: 'mam' }, 25_000_000);
    const findMany = (prisma as unknown as { membershipTier: { findMany: jest.Mock } }).membershipTier.findMany;
    await new LoyaltyService(prisma, makeConfig()).recalcTier('u1', TIERS as unknown as MembershipTier[]);
    expect(findMany).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0].data.tierId).toBe('dai');
  });
});

describe('LoyaltyService.recalcTier / getOverview sau trả MỘT PHẦN (MONEY-4)', () => {
  const TIERS = [
    { id: 'mam', sortOrder: 0, minPoints: 0, minSpending: null },
    { id: 'loc', sortOrder: 1, minPoints: 1000, minSpending: 5_000_000 },
    { id: 'dai', sortOrder: 2, minPoints: 5000, minSpending: 20_000_000 },
  ];
  const req = (orderId: string, refundAmount: number | null, pointsReversed = 0, shippingRefund = 0): PartialRow => ({
    orderId,
    refundAmount,
    shippingRefund,
    pointsReversed,
  });

  function setup(opts: {
    tierId: string;
    spent12m?: number;
    ledger?: LedgerRow[];
    requests?: PartialRow[];
    orders?: { id: string; total: number }[];
    /** Hạng không có mốc chi tiêu: kiểm riêng đường xét hạng theo điểm tích. */
    pointTiers?: boolean;
  }) {
    const update = jest.fn().mockResolvedValue({});
    const aggregate = jest.fn().mockResolvedValue({ _sum: { total: opts.spent12m ?? 0 } });
    const orderFindMany = jest.fn().mockResolvedValue(opts.orders ?? []);
    const returnFindMany = jest.fn().mockResolvedValue(opts.requests ?? []);
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: opts.tierId, tierGraceUntil: null }), update, updateMany: jest.fn(async (a: { data: unknown }) => { await update({ data: a.data }); return { count: 1 }; }) },
      membershipTier: { findMany: jest.fn().mockResolvedValue(opts.pointTiers ? TIERS.map((t) => ({ ...t, minSpending: null })) : TIERS) },
      order: { aggregate, findMany: orderFindMany },
      returnRequest: { findMany: returnFindMany },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: fakeLedger(opts.ledger ?? []),
    } as unknown as PrismaService;
    // Đã hết ân hạn: rớt hạng áp ngay.
    (prisma.user.findUniqueOrThrow as jest.Mock).mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: opts.tierId, tierGraceUntil: new Date(Date.now() - 1000) });
    return { prisma, update, aggregate, orderFindMany, returnFindMany };
  }

  describe('chi tiêu 12 tháng', () => {
    it('đơn 30 triệu còn DELIVERED đã hoàn 26 triệu → chi tiêu 4 triệu → rớt từ hạng 20 triệu về hạng nền', async () => {
      const { prisma, update, orderFindMany } = setup({
        tierId: 'dai',
        spent12m: 30_000_000,
        requests: [req('o1', 20_000_000), req('o1', 6_000_000)],
        orders: [{ id: 'o1', total: 30_000_000 }],
      });
      await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
      expect(update.mock.calls[0][0].data.tierId).toBe('mam');
      // Chỉ đơn còn DELIVERED (đúng bộ lọc của tổng chi tiêu) mới bị trừ.
      expect(orderFindMany.mock.calls[0][0].where).toMatchObject({
        userId: 'u1',
        status: 'DELIVERED',
        id: { in: ['o1'] },
        paymentMethod: { not: 'XU' },
      });
    });

    it('cộng cả phí ship đã hoàn (lỗi do shop) vào phần trừ', async () => {
      const { prisma, update } = setup({
        tierId: 'dai',
        spent12m: 21_000_000,
        requests: [req('o1', 1_200_000, 0, 30_000)],
        orders: [{ id: 'o1', total: 21_000_000 }],
      });
      await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
      expect(update.mock.calls[0][0].data.tierId).toBe('loc'); // 21.000.000 − 1.230.000 = 19.770.000 → rớt khỏi 20 triệu
    });

    it('phần trừ của một đơn không vượt tổng tiền đơn và chi tiêu không âm', async () => {
      const { prisma, update } = setup({
        tierId: 'loc',
        spent12m: 6_000_000,
        requests: [req('o1', 9_000_000)],
        orders: [{ id: 'o1', total: 6_000_000 }],
      });
      await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
      expect(update.mock.calls[0][0].data.tierId).toBe('mam');
    });

    it('lần trả của đơn không còn trong tập DELIVERED (đã RETURNED / ngoài 12 tháng / XU) không bị trừ khỏi đơn khác', async () => {
      // spent12m 6 triệu là của đơn khác còn nguyên; đơn o1 đã RETURNED nên findMany(DELIVERED) không trả nó.
      const { prisma, update } = setup({
        tierId: 'loc',
        spent12m: 6_000_000,
        requests: [req('o1', 21_000_000)],
        orders: [],
      });
      await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
      expect(update.mock.calls[0][0].data).toEqual({ tierGraceUntil: null }); // vẫn hạng 'loc' (5 triệu), chỉ xoá ân hạn
    });

    it('không có lần trả một phần nào → không truy vấn lại đơn (chỉ một lần đọc yêu cầu trả hàng đã duyệt)', async () => {
      const { prisma, orderFindMany, returnFindMany } = setup({ tierId: 'mam', spent12m: 1_000_000 });
      await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
      expect(orderFindMany).not.toHaveBeenCalled();
      expect(returnFindMany).toHaveBeenCalledTimes(1);
      expect(returnFindMany.mock.calls[0][0].where).toMatchObject({ userId: 'u1', status: 'APPROVED', fullReturn: false });
    });
  });

  describe('điểm xét hạng', () => {
    it('đơn giao 6.000 điểm đã trả một phần thu hồi 4.500 điểm → chỉ còn 1.500 điểm xét hạng (hạng 1.000)', async () => {
      const { prisma, update } = setup({
        pointTiers: true,
        tierId: 'dai',
        ledger: [{ reason: 'ORDER_DELIVERED:TUBU1', delta: 6000, refId: 'o1' }],
        requests: [req('o1', 4_500_000, 3_000), req('o1', 1_500_000, 1_500)],
      });
      await new LoyaltyService(prisma, makeConfig()).recalcTier('u1');
      expect(update.mock.calls[0][0].data.tierId).toBe('loc');
    });

    it('đơn có ORDER_REVERSED (trả nốt) bị bỏ NGUYÊN: các lần trả một phần trước đó không bị trừ thêm lần hai (không âm, không trừ đơn khác)', async () => {
      const { prisma } = setup({
        pointTiers: true,
        tierId: 'dai',
        ledger: [
          { reason: 'ORDER_DELIVERED:TUBU1', delta: 6000, refId: 'o1' },
          { reason: 'RETURN_REVERSED:TUBU1', delta: -4000, refId: 'rr1' },
          { reason: 'ORDER_REVERSED:TUBU1', delta: -2000, refId: 'o1' },
          { reason: 'ORDER_DELIVERED:TUBU2', delta: 1200, refId: 'o2' },
        ],
        requests: [req('o1', 4_000_000, 4_000)],
      });
      expect(await (new LoyaltyService(prisma, makeConfig()) as unknown as { tierPoints(u: string, s: Date): Promise<number> }).tierPoints('u1', new Date(0))).toBe(1_200);
    });

    it('phần thu hồi lớn hơn điểm giao (dữ liệu lệch) → đơn đó về 0, không trừ vào điểm đơn khác', async () => {
      const { prisma } = setup({
        pointTiers: true,
        tierId: 'mam',
        ledger: [
          { reason: 'ORDER_DELIVERED:TUBU1', delta: 1000, refId: 'o1' },
          { reason: 'ORDER_DELIVERED:TUBU2', delta: 1200, refId: 'o2' },
        ],
        requests: [req('o1', 2_000_000, 1_800)],
      });
      const svc = new LoyaltyService(prisma, makeConfig()) as unknown as { tierPoints(u: string, s: Date): Promise<number> };
      expect(await svc.tierPoints('u1', new Date(0))).toBe(1_200);
    });

    it('khách đã tiêu hết điểm nên không có dòng RETURN_REVERSED nào → vẫn trừ theo phần điểm tích đã tính cho lần trả', async () => {
      const { prisma } = setup({
        pointTiers: true,
        tierId: 'mam',
        ledger: [{ reason: 'ORDER_DELIVERED:TUBU1', delta: 3000, refId: 'o1' }],
        requests: [req('o1', 27_000_000, 2_700)],
      });
      const svc = new LoyaltyService(prisma, makeConfig()) as unknown as { tierPoints(u: string, s: Date): Promise<number> };
      expect(await svc.tierPoints('u1', new Date(0))).toBe(300);
    });

    it('getOverview và recalcTier dùng CÙNG phép tính: tierPoints trừ phần đã trả', async () => {
      const { prisma } = setup({
        pointTiers: true,
        tierId: 'mam',
        ledger: [{ reason: 'ORDER_DELIVERED:TUBU1', delta: 3000, refId: 'o1' }],
        requests: [req('o1', 9_000_000, 900)],
      });
      (prisma as unknown as { user: { findUniqueOrThrow: jest.Mock } }).user.findUniqueOrThrow.mockResolvedValue({
        id: 'u1', pointsBalance: 2100, pointsConvertedBalance: 0, tierId: null, tier: null,
      });
      (prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw = jest.fn().mockResolvedValue([]);
      const ov = await new LoyaltyService(prisma, makeConfig()).getOverview('u1');
      expect(ov.tierPoints).toBe(2_100);
    });
  });
});

describe('LoyaltyService.recalcAllTiers (tránh N+1)', () => {
  it('load membershipTier.findMany ĐÚNG 1 LẦN cho cả batch, không phải mỗi user 1 lần', async () => {
    const users = [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }];
    const findMany = jest.fn().mockResolvedValue([{ id: 'mam', sortOrder: 0, minPoints: 0, minSpending: null }]);
    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue(users),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId: 'mam' }),
        update: jest.fn(),
      },
      membershipTier: { findMany },
      order: { aggregate: jest.fn().mockResolvedValue({ _sum: { total: 0 } }) },
    } as unknown as PrismaService;

    const n = await new LoyaltyService(prisma, makeConfig()).recalcAllTiers();
    expect(n).toBe(3);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('lỗi từng khách ghi log ERROR (cron-run chỉ coi log error là ERRORS) và không chặn khách sau', async () => {
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]) },
      membershipTier: { findMany: jest.fn().mockResolvedValue([{ id: 'mam', sortOrder: 0, minPoints: 0, minSpending: null }]) },
    } as unknown as PrismaService;
    const svc = new LoyaltyService(prisma, makeConfig());
    const recalc = jest
      .spyOn(svc, 'recalcTier')
      .mockRejectedValueOnce(new Error('db đứt'))
      .mockResolvedValueOnce(undefined);
    const logger = (svc as unknown as { logger: { error: jest.Mock; warn: jest.Mock } }).logger;
    const error = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const n = await svc.recalcAllTiers();

    expect(n).toBe(2);
    expect(recalc).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toContain('recalcTier lỗi user=u1');
    expect(warn).not.toHaveBeenCalled();
  });

  // Nạp hạng muộn (deploy không cờ rồi chạy --with-business-defaults): khách có đơn giao trước đó còn tierId null và
  // recalcTier chỉ chạy ở đơn giao kế tiếp, nên quét đêm là đường duy nhất cứu họ.
  it('quét cả khách chưa có hạng nhưng đã có đơn DELIVERED, không quét khách chưa mua', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      user: { findMany },
      membershipTier: { findMany: jest.fn().mockResolvedValue([{ id: 'mam', sortOrder: 0, minPoints: 0, minSpending: null }]) },
    } as unknown as PrismaService;

    await new LoyaltyService(prisma, makeConfig()).recalcAllTiers();

    const where = findMany.mock.calls[0]![0].where as { OR: unknown[] };
    expect(where.OR).toEqual(
      expect.arrayContaining([{ tierId: { not: null } }, { tierId: null, orders: { some: { status: 'DELIVERED' } } }]),
    );
  });
});

describe('LoyaltyService.dailyCheckIn — Task 9 analytics (engagement_action)', () => {
  function makeAnalytics() {
    return {
      record: jest.fn().mockResolvedValue(undefined),
      recordBestEffort: jest.fn().mockResolvedValue(undefined),
    };
  }

  /**
   * analytics là @Optional() ở LoyaltyService (loyalty-features.spec.ts dựng LoyaltyService 2
   * tham số ở rất nhiều test không liên quan tới dailyCheckIn — không sửa hàng loạt test đó,
   * ngoài phạm vi Task 9). Test này wiring mock THẬT để chứng minh record(tx,...) được gọi đúng
   * — dựng tx RIÊNG (khác instance với prisma top-level) để assert tx-identity (lesson (b)).
   */
  it('điểm danh thành công (lần đầu) → record(tx,...) đúng eventName/props, dùng ĐÚNG tx (khác instance prisma top-level)', async () => {
    const tx = {
      loyaltyCheckIn: { create: jest.fn().mockResolvedValue({}) },
      pointsTransaction: { create: jest.fn().mockResolvedValue({}) },
      user: { update: jest.fn().mockResolvedValue({ pointsBalance: 101 }), findUniqueOrThrow: jest.fn() },
    };
    const prisma = {
      loyaltyCheckIn: { findFirst: jest.fn().mockResolvedValue(null) },
      gameProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      user: { findUnique: jest.fn().mockResolvedValue({ zaloId: 'zalo-u1', phone: null }) },
      $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
    } as unknown as PrismaService;
    const analytics = makeAnalytics();
    const svc = new LoyaltyService(prisma, makeConfig(), analytics as unknown as AnalyticsEventsService);

    const r = await svc.dailyCheckIn('u1');

    expect(tx).not.toBe(prisma); // tx RIÊNG, không phải cùng instance với prisma top-level
    expect(analytics.record).toHaveBeenCalledTimes(1);
    expect(analytics.record).toHaveBeenCalledWith(tx, {
      eventName: 'engagement_action',
      userId: 'u1',
      platform: 'miniapp',
      props: { action: 'loyalty_checkin', cycleDay: 1, streakDays: 1, pointsEarned: 1000 },
    });
    expect(r).toMatchObject({ success: true, cycleDay: 1, streakDays: 1, pointsEarned: 1000 });
  });

  it('đã điểm danh hôm nay → BadRequest TRƯỚC khi vào transaction, KHÔNG gọi analytics', async () => {
    const analytics = makeAnalytics();
    const prisma = {
      loyaltyCheckIn: { findFirst: jest.fn() },
      gameProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    } as unknown as PrismaService;
    const svc = new LoyaltyService(prisma, makeConfig(), analytics as unknown as AnalyticsEventsService);
    const today = vnDateKey();
    (prisma.loyaltyCheckIn.findFirst as jest.Mock).mockResolvedValue({ dayKey: today });

    await expect(svc.dailyCheckIn('u1')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(analytics.record).not.toHaveBeenCalled();
  });

  it('KHÔNG wiring analytics (undefined, giống các test loyalty-features.spec.ts khác) → dailyCheckIn vẫn chạy bình thường, không throw', async () => {
    const tx = {
      loyaltyCheckIn: { create: jest.fn().mockResolvedValue({}) },
      pointsTransaction: { create: jest.fn().mockResolvedValue({}) },
      user: { update: jest.fn().mockResolvedValue({ pointsBalance: 1 }), findUniqueOrThrow: jest.fn() },
    };
    const prisma = {
      loyaltyCheckIn: { findFirst: jest.fn().mockResolvedValue(null) },
      gameProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      user: { findUnique: jest.fn().mockResolvedValue({ zaloId: 'zalo-u1', phone: null }) },
      $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
    } as unknown as PrismaService;
    const svc = new LoyaltyService(prisma, makeConfig()); // KHÔNG truyền analytics — @Optional()
    await expect(svc.dailyCheckIn('u1')).resolves.toMatchObject({ success: true });
  });
});

describe('LoyaltyService.dailyCheckIn: quà Ngày 7 (200 Điểm Xanh + 1 lượt quay)', () => {
  // Test và service cùng đọc đồng hồ: đứng giữa ngày để khoá theo ngày không lệch.
  beforeEach(() =>
    jest.useFakeTimers({
      now: new Date('2026-12-16T12:00:00+07:00'),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'hrtime'],
    }),
  );
  afterEach(() => jest.useRealTimers());
  const yesterday = () => new Date(Date.now() - 864e5);
  function world(flag: unknown, opts: { phone?: string | null; isBlocked?: boolean; table?: number[] } = {}) {
    const tx = {
      loyaltyCheckIn: { create: jest.fn().mockResolvedValue({}) },
      pointsTransaction: { create: jest.fn().mockResolvedValue({}) },
      user: { update: jest.fn().mockResolvedValue({ pointsBalance: 2200 }), findUniqueOrThrow: jest.fn().mockResolvedValue({ pointsBalance: 0 }) },
      seasonalEvent: { findMany: jest.fn().mockResolvedValue([{ id: 'ev1' }]) },
      seasonalEventTicketLedger: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      loyaltyCheckIn: { findFirst: jest.fn().mockResolvedValue(null) },
      gameProfile: { findUnique: jest.fn().mockResolvedValue({ lastCheckInAt: yesterday(), streakDays: 6, streakFreezes: 0 }) },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          zaloId: 'zalo-u1',
          phone: opts.phone === undefined ? '0901234567' : opts.phone,
          isBlocked: opts.isBlocked ?? false,
        }),
      },
      $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
    } as unknown as PrismaService;
    const config = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        k === 'event_wheel.enabled' ? (flag as T) : k === 'loyalty.checkin_points' && opts.table ? (opts.table as T) : (fb as T),
    } as unknown as SystemConfigService;
    return { tx, svc: new LoyaltyService(prisma, config) };
  }

  it('Vòng quay bật: cộng 2.000 + 200 Điểm Xanh, ghi 1 lượt với khoá theo sự kiện + khách + ngày', async () => {
    const { tx, svc } = world(true);
    const r = await svc.dailyCheckIn('u1');
    expect(r).toMatchObject({ cycleDay: 7, pointsEarned: 2200, wheelSpins: 1 });
    expect(r.message).toBe('Điểm danh Ngày 7 thành công! Nhận +2.200 Điểm Xanh và 1 lượt quay Vòng quay sự kiện.');
    expect(tx.pointsTransaction.create).toHaveBeenCalledWith({ data: expect.objectContaining({ delta: 2200, reason: 'DAILY_CHECKIN:DAY_7' }) });
    expect(tx.seasonalEventTicketLedger.createMany).toHaveBeenCalledWith({
      data: [{ eventId: 'ev1', userId: 'u1', delta: 1, reason: 'CHECKIN_DAY7', idempotencyKey: `checkin7:ev1:u1:${vnDateKey()}` }],
      skipDuplicates: true,
    });
  });

  it('Vòng quay tắt: vẫn cộng 200 Điểm Xanh, không đọc sự kiện, không hứa lượt quay', async () => {
    const { tx, svc } = world(false);
    const r = await svc.dailyCheckIn('u1');
    expect(r).toMatchObject({ cycleDay: 7, pointsEarned: 2200 });
    expect(r).not.toHaveProperty('wheelSpins');
    expect(r.message).toBe('Điểm danh Ngày 7 thành công! Nhận +2.200 Điểm Xanh.');
    expect(tx.seasonalEvent.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['chưa có SĐT', { phone: null }],
    ['tài khoản bị khoá', { isBlocked: true }],
  ])('%s: vẫn cộng 200 Điểm Xanh nhưng không hứa lượt quay (đường quay sẽ từ chối)', async (_n, opts) => {
    const { tx, svc } = world(true, opts);
    const r = await svc.dailyCheckIn('u1');
    expect(r).toMatchObject({ pointsEarned: 2200 });
    expect(r).not.toHaveProperty('wheelSpins');
    expect(tx.seasonalEvent.findMany).not.toHaveBeenCalled();
  });

  it('admin tắt điểm danh (cả 7 ô = 0): Ngày 7 không có quà, không lượt quay', async () => {
    const { tx, svc } = world(true, { table: [0, 0, 0, 0, 0, 0, 0] });
    const r = await svc.dailyCheckIn('u1');
    expect(r).toMatchObject({ cycleDay: 7, pointsEarned: 0 });
    expect(r).not.toHaveProperty('wheelSpins');
    expect(tx.pointsTransaction.create).not.toHaveBeenCalled();
    expect(tx.seasonalEvent.findMany).not.toHaveBeenCalled();
  });

  it('ô Ngày 7 sát trần 100.000: quà không đẩy vượt trần một ô', async () => {
    const { svc } = world(false, { table: [1, 1, 1, 1, 1, 1, 100_000] });
    await expect(svc.dailyCheckIn('u1')).resolves.toMatchObject({ pointsEarned: 100_000 });
  });

  it('lượt đã ghi từ trước (createMany bỏ qua trùng): không báo thêm lượt', async () => {
    const { tx, svc } = world(true);
    tx.seasonalEventTicketLedger.createMany.mockResolvedValue({ count: 0 });
    const r = await svc.dailyCheckIn('u1');
    expect(r).not.toHaveProperty('wheelSpins');
  });
});

// D2-07b: khối "Quà khách mới" ở Trang chủ chỉ hiện cho khách chưa có đơn theo đúng định nghĩa đơn đầu (common/first-order.ts).
describe('LoyaltyService.getNewCustomerOffer', () => {
  const welcome = { ...coupon('WELCOME-ME', 'USER_GROUP', { userId: 'me' }), value: 30000, minOrder: 199000 };

  function setup(opts: { priorOrder: boolean; coupons?: ReturnType<typeof coupon>[]; user?: Record<string, unknown> }) {
    const orderFindFirst = jest.fn().mockResolvedValue(opts.priorOrder ? { id: 'o1' } : null);
    const coupons = opts.coupons ?? [welcome];
    const prisma = {
      order: { findFirst: orderFindFirst },
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue(opts.user ?? { id: 'me', tierId: null, zaloId: 'z-me', phone: null }) },
      $queryRaw: jest.fn().mockResolvedValue(coupons.map((c) => ({ id: c.id }))),
      coupon: { findMany: jest.fn().mockResolvedValue(coupons) },
      couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    return { svc: new LoyaltyService(prisma, makeConfig()), orderFindFirst, prisma };
  }

  it('chưa có đơn và có voucher chào mừng khả dụng → khách mới kèm đúng mức, đơn tối thiểu và hạn', async () => {
    const { svc, orderFindFirst } = setup({ priorOrder: false });
    const offer = await svc.getNewCustomerOffer('me');
    expect(offer).toEqual({
      isNewCustomer: true,
      welcomeVoucher: { code: 'WELCOME-ME', type: 'AMOUNT', value: 30000, minOrder: 199000, endAt: welcome.endAt },
    });
    // Cùng bộ lọc "đơn đã tính" với mã chỉ-khách-mới: đơn huỷ không tính (priorOrderWhere).
    expect(orderFindFirst.mock.calls[0][0].where).toMatchObject({ userId: 'me', status: { not: 'CANCELLED' } });
  });

  it('đã biết chưa có đơn (số đếm của Trang chủ) → không đọc đơn lần nào, đọc khách một lần, mã chỉ-khách-mới vẫn hiện', async () => {
    const onlyNew = { ...welcome, newCustomerOnly: true } as unknown as ReturnType<typeof coupon>;
    const { svc, orderFindFirst, prisma } = setup({ priorOrder: true, coupons: [onlyNew] });
    const offer = await svc.getNewCustomerOffer('me', { hasPriorOrder: false });
    expect(offer.welcomeVoucher).toMatchObject({ code: 'WELCOME-ME' });
    expect(orderFindFirst).not.toHaveBeenCalled();
    expect(prisma.user.findUniqueOrThrow).toHaveBeenCalledTimes(1);
  });

  it('đã có đơn (chờ thanh toán, đang giao, đã giao, đã trả đều tính) → không phải khách mới, không nạp ví voucher', async () => {
    const { svc, prisma } = setup({ priorOrder: true });
    expect(await svc.getNewCustomerOffer('me')).toEqual({ isNewCustomer: false, welcomeVoucher: null });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  // Luật freeship đơn đầu (pricing firstOrderFreeShipFrom) và voucher chào mừng chỉ cho khách thật: khách deviceId tạo vô hạn.
  it('khách vãng lai (zaloId guest_…, chưa SĐT) chưa có đơn → không phải khách mới, không hứa quà, không đụng đơn và ví voucher', async () => {
    const { svc, orderFindFirst, prisma } = setup({
      priorOrder: false,
      user: { id: 'me', tierId: null, zaloId: 'guest_dev-1', phone: null },
    });
    expect(await svc.getNewCustomerOffer('me')).toEqual({ isNewCustomer: false, welcomeVoucher: null });
    expect(orderFindFirst).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('dòng guest đã xác thực SĐT vẫn là khách thật (cùng isRealUser với freeship đơn đầu)', async () => {
    const { svc } = setup({
      priorOrder: false,
      user: { id: 'me', tierId: null, zaloId: 'guest_dev-1', phone: '0901234567' },
    });
    expect((await svc.getNewCustomerOffer('me')).isNewCustomer).toBe(true);
  });

  it('khách mới nhưng chưa có voucher (cron chưa chạy, đã dùng hay hết hạn) → welcomeVoucher null, vẫn là khách mới', async () => {
    const { svc } = setup({ priorOrder: false, coupons: [coupon('PUB', 'PUBLIC', null)] });
    expect(await svc.getNewCustomerOffer('me')).toEqual({ isNewCustomer: true, welcomeVoucher: null });
  });

  it('voucher chào mừng đã hết tổng lượt (usageLimit đã dùng đủ) → welcomeVoucher null, vẫn là khách mới', async () => {
    const full = { ...welcome, usageLimit: 1 } as unknown as ReturnType<typeof coupon>;
    const { svc, prisma } = setup({ priorOrder: false, coupons: [full] });
    (prisma.couponRedemption.groupBy as jest.Mock).mockImplementation(async ({ where }: { where: { userId?: string } }) =>
      where.userId ? [] : [{ couponId: full.id, _count: { _all: 1 } }],
    );
    expect(await svc.getNewCustomerOffer('me')).toEqual({ isNewCustomer: true, welcomeVoucher: null });
  });

  it('chỉ lấy voucher chào mừng của CHÍNH khách này, không nhầm với mã chào mừng của người khác hay mã khác', async () => {
    const other = { ...coupon('WELCOME-SOMEONE', 'USER_GROUP', { userId: 'someone' }), value: 1 };
    const birthday = coupon('BIRTHDAY-2026-10-ME', 'USER_GROUP', { userId: 'me' });
    const { svc } = setup({ priorOrder: false, coupons: [other, birthday] });
    expect((await svc.getNewCustomerOffer('me')).welcomeVoucher).toBeNull();
  });
});

describe('LoyaltyService chi tiêu xét hạng: chỉ đơn khách tự mua lẻ cho mình', () => {
  const TIERS = [
    { id: 'mam', name: 'Mầm Xanh', sortOrder: 0, minPoints: 0, minSpending: null, pointMultiplier: 1 },
    { id: 'loc', name: 'Lộc Biếc', sortOrder: 1, minPoints: 1000, minSpending: 5_000_000, pointMultiplier: 1.2 },
    { id: 'co', name: 'Cổ Thụ', sortOrder: 2, minPoints: 5000, minSpending: 20_000_000, pointMultiplier: 2 },
  ];
  type FakeOrder = { id: string; userId: string; type: 'RETAIL' | 'DEALER'; placedForCustomer: boolean; total: number };
  type OrderWhere = { userId?: string; type?: string; placedForCustomer?: boolean; id?: { in: string[] } };

  /** Đơn DELIVERED trong 12 tháng của một khách: lẻ tự mua, nhập sỉ đại lý, và lên hộ khách (userId = người lên đơn). */
  const orders = (retail: number, dealer: number, assisted: number): FakeOrder[] => [
    { id: 'o-retail', userId: 'u1', type: 'RETAIL', placedForCustomer: false, total: retail },
    { id: 'o-dealer', userId: 'u1', type: 'DEALER', placedForCustomer: false, total: dealer },
    { id: 'o-assisted', userId: 'u1', type: 'RETAIL', placedForCustomer: true, total: assisted },
  ];

  function setup(rows: FakeOrder[], tierId = 'mam') {
    const hit = (w: OrderWhere) =>
      rows.filter(
        (o) =>
          (w.userId === undefined || o.userId === w.userId) &&
          (w.type === undefined || o.type === w.type) &&
          (w.placedForCustomer === undefined || o.placedForCustomer === w.placedForCustomer) &&
          (!w.id || w.id.in.includes(o.id)),
      );
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', pointsBalance: 0, tierId, tierGraceUntil: null, tier: null }), update, updateMany: jest.fn(async (a: { data: unknown }) => { await update({ data: a.data }); return { count: 1 }; }) },
      membershipTier: { findMany: jest.fn().mockResolvedValue(TIERS) },
      order: {
        aggregate: jest.fn(async ({ where }: { where: OrderWhere }) => ({ _sum: { total: hit(where).reduce((s, o) => s + o.total, 0) } })),
        findMany: jest.fn(async ({ where }: { where: OrderWhere }) => hit(where).map(({ id, total }) => ({ id, total }))),
      },
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      externalPointsClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: fakeLedger([]),
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    return { prisma, update, service: new LoyaltyService(prisma, makeConfig()) };
  }

  it('đại lý nhập sỉ 50 triệu (đơn DEALER) không đưa vào hạng Cổ Thụ', async () => {
    const { service, update } = setup(orders(0, 50_000_000, 0));
    await service.recalcTier('u1');
    expect(update).not.toHaveBeenCalled(); // vẫn Mầm Xanh
    const { service: overview } = setup(orders(0, 50_000_000, 0));
    expect((await overview.getOverview('u1')).spent12m).toBe(0);
  });

  it('CTV lên hộ khách 1,5 triệu và 6 triệu (placedForCustomer) không tính cho CTV', async () => {
    const { service, update } = setup(orders(0, 0, 6_000_000));
    await service.recalcTier('u1');
    expect(update).not.toHaveBeenCalled();
    const ov = await setup(orders(0, 0, 6_000_000)).service.getOverview('u1');
    expect(ov.spent12m).toBe(0);
    expect(ov.nextTier?.spendingToGo).toBe(5_000_000);
  });

  it('ba loại đơn cùng có: chỉ đơn lẻ tự mua được cộng, tiến độ "còn X đ" cũng theo số đó', async () => {
    const { service, update } = setup(orders(2_000_000, 50_000_000, 6_000_000));
    await service.recalcTier('u1');
    expect(update).not.toHaveBeenCalled(); // 2 triệu chưa tới mốc 5 triệu
    const ov = await setup(orders(2_000_000, 50_000_000, 6_000_000)).service.getOverview('u1');
    expect(ov.spent12m).toBe(2_000_000);
    expect(ov.nextTier?.spendingToGo).toBe(3_000_000);
  });

  it('đơn lẻ tự mua vẫn lên hạng bình thường và phí giao vẫn nằm trong total', async () => {
    const { service, update } = setup(orders(5_000_000, 50_000_000, 6_000_000));
    await service.recalcTier('u1');
    expect(update.mock.calls[0][0].data.tierId).toBe('loc');
  });
});

describe('P-T2-701: lịch sử điểm của khách không trả refId', () => {
  it('select đúng các trường client dùng, không có refId (quà thiện chí lưu id admin trong refId)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { pointsTransaction: { findMany } } as unknown as PrismaService;
    await new LoyaltyService(prisma, makeConfig()).getPointsTransactions('u1');
    const select = (findMany.mock.calls[0]![0] as { select: Record<string, boolean> }).select;
    expect(select).toEqual({ id: true, delta: true, reason: true, refType: true, lot: true, expiresAt: true, createdAt: true });
    expect(select).not.toHaveProperty('refId');
  });
});
