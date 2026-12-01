import { randomUUID } from 'node:crypto';
import type { CommissionStatus, OrderStatus, PaymentMethod, PaymentStatus } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  buildLeaderboard,
  countPurchases,
  CTV_LEADERBOARD_MIN_ORDER,
  deliveredCommissionWhere,
  monthOf,
  type CtvLeaderboardPeriod,
  type RankCandidate,
} from '../../src/modules/affiliate/ctv-leaderboard';
import { queryCandidates } from '../../src/modules/affiliate/ctv-leaderboard.sql';
import { CtvLeaderboardService } from '../../src/modules/affiliate/ctv-leaderboard.service';
import type { VnMonth } from '../../src/modules/affiliate/ctv-milestones';
import { createOrder, createUser, deleteItData } from './helpers';

/**
 * Bảng xếp hạng CTV gộp bằng SQL phải trả ĐÚNG những gì luật tham chiếu (countPurchases trên dòng của deliveredCommissionWhere) trả,
 * trên Postgres thật. Tháng giả 4–5/2033, xa dữ liệu của spec khác; mọi dòng tạo ra được dọn ở afterAll.
 */
const NOW = new Date('2033-05-15T05:00:00Z');
const TAG = `ctvlb-${randomUUID().slice(0, 8)}`;
const at = (iso: string) => new Date(iso);

type OrderSeed = {
  status?: OrderStatus;
  checkoutGroup?: string | null;
  guestPhone?: string | null;
  paymentMethod?: PaymentMethod;
  paymentStatus?: PaymentStatus;
};
type CommissionSeed = {
  affiliate: string;
  total: number;
  lockedAt: string | Date | null;
  status?: CommissionStatus;
  amount?: number;
  order?: OrderSeed;
};

describe('CTV leaderboard SQL = countPurchases (real Postgres)', () => {
  let prisma: PrismaService;
  let buyerId: string;
  const userIds: string[] = [];

  const mkCtv = async () => {
    const u = await createUser(prisma, { role: 'AFFILIATE', fullName: `${TAG} ctv` });
    userIds.push(u.id);
    return u.id;
  };

  const seed = async (c: CommissionSeed) => {
    const status = c.order?.status ?? 'DELIVERED';
    const order = await createOrder(prisma, {
      userId: buyerId,
      status,
      total: c.total,
      checkoutGroup: c.order?.checkoutGroup ?? null,
      guestPhone: c.order?.guestPhone ?? null,
      paymentMethod: c.order?.paymentMethod ?? 'COD',
      paymentStatus: c.order?.paymentStatus ?? 'UNPAID',
    });
    await prisma.commission.create({
      data: {
        affiliateUserId: c.affiliate,
        orderId: order.id,
        orderTotal: c.total,
        commissionableTotal: c.total,
        rate: 10,
        amount: c.amount ?? Math.max(1, Math.round(c.total / 10)),
        status: c.status ?? 'APPROVED',
        lockedAt: c.lockedAt === null ? null : new Date(c.lockedAt),
      },
    });
    return order.id;
  };

  const reference = async (month: VnMonth): Promise<RankCandidate[]> => {
    const rows = await prisma.commission.findMany({
      where: deliveredCommissionWhere(month),
      select: { affiliateUserId: true, orderId: true, lockedAt: true, commissionableTotal: true, order: { select: { checkoutGroup: true } } },
    });
    return countPurchases(
      rows.map((c) => ({
        affiliateUserId: c.affiliateUserId,
        orderId: c.orderId,
        checkoutGroup: c.order.checkoutGroup,
        lockedAt: c.lockedAt,
        commissionableTotal: c.commissionableTotal,
      })),
    );
  };

  const byUser = (rows: readonly RankCandidate[]) => [...rows].sort((a, b) => (a.userId < b.userId ? -1 : 1));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const buyer = await createUser(prisma, { fullName: `${TAG} buyer` });
    buyerId = buyer.id;
    userIds.push(buyer.id);
  });

  afterAll(async () => {
    await deleteItData(prisma, { userIds });
    await prisma.$disconnect();
  });

  it('tháng không có dữ liệu: SQL trả mảng rỗng, không lỗi', async () => {
    const empty = monthOf('current', at('2038-08-10T03:00:00Z'));
    expect(await queryCandidates(prisma, empty)).toEqual([]);
    expect(await reference(empty)).toEqual([]);
  });

  describe('ca biên (tháng 5/2033 và tháng trước)', () => {
    const cur = monthOf('current', NOW);
    const prev = monthOf('previous', NOW);
    const d = (day: number, hour = 3) => at(`2033-05-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`);
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      for (const k of ['split', 'splitLow', 'edge', 'nullGroup', 'collide', 'sharedA', 'sharedB', 'status', 'notDelivered', 'guest', 'bound', 'zero', 'tieA', 'tieB', 'lateLow', 'prevOnly', 'splitPartRet', 'splitMonth'])
        ids[k] = await mkCtv();

      // Một lần mua tách 3 đơn (cùng checkoutGroup) 40k + 40k + 40k = 120k: đếm 1, lúc giao là phần cuối.
      await seed({ affiliate: ids.split!, total: 40_000, lockedAt: d(3), order: { checkoutGroup: `${TAG}-g1` } });
      await seed({ affiliate: ids.split!, total: 40_000, lockedAt: d(5), order: { checkoutGroup: `${TAG}-g1` } });
      await seed({ affiliate: ids.split!, total: 40_000, lockedAt: d(4), order: { checkoutGroup: `${TAG}-g1` } });
      // Một lần mua tách 2 đơn nhưng tổng 90k: không đếm.
      await seed({ affiliate: ids.splitLow!, total: 40_000, lockedAt: d(3), order: { checkoutGroup: `${TAG}-g2` } });
      await seed({ affiliate: ids.splitLow!, total: 50_000, lockedAt: d(3), order: { checkoutGroup: `${TAG}-g2` } });
      // Tách 2 đơn mà một đơn đã bị trả (RETURNED): phần còn lại 60k dưới mức, lần mua rớt.
      await seed({ affiliate: ids.splitPartRet!, total: 60_000, lockedAt: d(3), order: { checkoutGroup: `${TAG}-g3` } });
      await seed({ affiliate: ids.splitPartRet!, total: 60_000, lockedAt: d(4), order: { checkoutGroup: `${TAG}-g3`, status: 'RETURNED' } });

      // Cùng checkoutGroup mà một phần giao cuối tháng 4, một phần đầu tháng 5 (60k + 60k): lọc tháng trước khi gộp, không tháng nào đủ mức.
      await seed({ affiliate: ids.splitMonth!, total: 60_000, lockedAt: at('2033-04-28T03:00:00Z'), order: { checkoutGroup: `${TAG}-gm` } });
      await seed({ affiliate: ids.splitMonth!, total: 60_000, lockedAt: d(2), order: { checkoutGroup: `${TAG}-gm` } });

      // Đúng mức tối thiểu đếm; thiếu 1 đồng không đếm.
      await seed({ affiliate: ids.edge!, total: CTV_LEADERBOARD_MIN_ORDER, lockedAt: d(6) });
      await seed({ affiliate: ids.edge!, total: CTV_LEADERBOARD_MIN_ORDER - 1, lockedAt: d(7) });

      // checkoutGroup rỗng: mỗi đơn là một lần mua.
      await seed({ affiliate: ids.nullGroup!, total: 100_000, lockedAt: d(2) });
      await seed({ affiliate: ids.nullGroup!, total: 100_000, lockedAt: d(9) });
      // Đơn không nhóm có mã trùng checkoutGroup của đơn khác: luật tham chiếu gộp hai đơn này thành một lần mua.
      const first = await seed({ affiliate: ids.collide!, total: 60_000, lockedAt: d(2) });
      await seed({ affiliate: ids.collide!, total: 60_000, lockedAt: d(8), order: { checkoutGroup: first } });

      // Hai CTV có hoa hồng trên đơn cùng nhóm: gộp theo từng CTV, không gộp chéo.
      await seed({ affiliate: ids.sharedA!, total: 60_000, lockedAt: d(3), order: { checkoutGroup: `${TAG}-shared` } });
      await seed({ affiliate: ids.sharedB!, total: 60_000, lockedAt: d(3), order: { checkoutGroup: `${TAG}-shared` } });
      await seed({ affiliate: ids.sharedA!, total: 60_000, lockedAt: d(4), order: { checkoutGroup: `${TAG}-shared` } });

      // Mỗi trạng thái hoa hồng một dòng 100k: chỉ LOCKED/APPROVED/PAID đếm.
      for (const [i, status] of (['PENDING', 'LOCKED', 'APPROVED', 'PAID', 'REJECTED'] as const).entries())
        await seed({ affiliate: ids.status!, total: 100_000, lockedAt: d(10 + i), status, order: status === 'PENDING' ? { status: 'CONFIRMED' } : {} });

      // Đơn không còn DELIVERED thì không đếm, dù hoa hồng còn hiệu lực.
      for (const [i, status] of (['CONFIRMED', 'SHIPPING', 'RETURNED', 'CANCELLED', 'DELIVERED'] as const).entries())
        await seed({ affiliate: ids.notDelivered!, total: 100_000, lockedAt: d(10 + i), order: { status } });

      // Đơn khách vãng lai: LOCKED mà chưa thu tiền thì loại; APPROVED thì giữ; đơn đăng nhập (guestPhone rỗng) giữ.
      const g = (o: OrderSeed) => ({ guestPhone: '0900111222', ...o });
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(2), status: 'LOCKED', order: g({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }) }); // loại
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(3), status: 'LOCKED', order: g({ paymentMethod: 'VNPAY', paymentStatus: 'FAILED' }) }); // loại
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(4), status: 'LOCKED', order: g({ paymentMethod: 'ZALOPAY', paymentStatus: 'REFUNDED' }) }); // loại
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(5), status: 'LOCKED', order: g({ paymentMethod: 'COD', paymentStatus: 'FAILED' }) }); // loại
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(6), status: 'LOCKED', order: g({ paymentMethod: 'COD', paymentStatus: 'UNPAID' }) }); // giữ: COD thu lúc giao
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(7), status: 'LOCKED', order: g({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' }) }); // giữ
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(8), status: 'APPROVED', order: g({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' }) }); // giữ: đã APPROVED
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(9), status: 'PAID', order: g({ paymentMethod: 'WALLET', paymentStatus: 'REFUNDED' }) }); // giữ: đã PAID
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(10), status: 'LOCKED', order: { guestPhone: null, paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' } }); // giữ: đơn đăng nhập
      await seed({ affiliate: ids.guest!, total: 100_000, lockedAt: d(11), status: 'LOCKED', order: { guestPhone: '', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' } }); // loại: guestPhone chuỗi rỗng vẫn "not null"

      // Biên tháng giờ VN: 00:00 ngày 1/5 VN = 17:00Z ngày 30/4; tháng 5 hết lúc 17:00Z ngày 31/5.
      const start = cur.start;
      const end = cur.end;
      await seed({ affiliate: ids.bound!, total: 100_000, lockedAt: new Date(start.getTime() - 1) }); // tháng trước (cuối)
      await seed({ affiliate: ids.bound!, total: 100_000, lockedAt: start }); // tháng này (đầu)
      await seed({ affiliate: ids.bound!, total: 100_000, lockedAt: new Date(end.getTime() - 1) }); // tháng này (cuối)
      await seed({ affiliate: ids.bound!, total: 100_000, lockedAt: end }); // tháng sau
      await seed({ affiliate: ids.bound!, total: 100_000, lockedAt: new Date(prev.start.getTime()) }); // tháng trước (đầu)
      await seed({ affiliate: ids.bound!, total: 100_000, lockedAt: null }); // chưa giao

      // Hoa hồng bằng 0 không đếm dù tiền hàng đủ mức.
      await seed({ affiliate: ids.zero!, total: 500_000, lockedAt: d(12), amount: 0 });
      await seed({ affiliate: ids.zero!, total: 500_000, lockedAt: d(13), amount: 1 });

      // Hai CTV bằng số đơn, bằng cả lúc đạt: kết quả không phụ thuộc thứ tự dòng.
      for (const k of ['tieA', 'tieB'] as const) {
        await seed({ affiliate: ids[k]!, total: 100_000, lockedAt: d(14) });
        await seed({ affiliate: ids[k]!, total: 100_000, lockedAt: d(15) });
      }

      // Lần mua dưới mức giao SAU lần mua đủ mức: lúc đạt chỉ tính lần đủ mức.
      await seed({ affiliate: ids.lateLow!, total: 100_000, lockedAt: d(2) });
      await seed({ affiliate: ids.lateLow!, total: 50_000, lockedAt: d(20) });

      // Chỉ có đơn của tháng trước.
      await seed({ affiliate: ids.prevOnly!, total: 100_000, lockedAt: at('2033-04-12T03:00:00Z') });
    });

    for (const period of ['current', 'previous'] as CtvLeaderboardPeriod[]) {
      it(`SQL = luật tham chiếu, tháng ${period}`, async () => {
        const month = monthOf(period, NOW);
        const [sql, ref] = await Promise.all([queryCandidates(prisma, month), reference(month)]);
        expect(byUser(sql)).toEqual(byUser(ref));
        // Chống hai bên cùng rỗng: ca biên đã tạo dữ liệu trong cả hai tháng.
        expect(ref.filter((r) => userIds.includes(r.userId)).length).toBeGreaterThan(0);
      });
    }

    it('tháng này: từng CTV đúng số đơn và lúc đạt mong đợi', async () => {
      const got = byUser(await queryCandidates(prisma, cur));
      const only = (k: string) => got.find((r) => r.userId === ids[k]);
      expect(only('split')).toEqual({ userId: ids.split, deliveredOrders: 1, lastDeliveredAt: d(5) });
      expect(only('splitLow')).toBeUndefined();
      expect(only('splitPartRet')).toBeUndefined();
      expect(only('splitMonth')).toBeUndefined();
      expect(only('edge')).toEqual({ userId: ids.edge, deliveredOrders: 1, lastDeliveredAt: d(6) });
      expect(only('nullGroup')).toEqual({ userId: ids.nullGroup, deliveredOrders: 2, lastDeliveredAt: d(9) });
      expect(only('collide')).toEqual({ userId: ids.collide, deliveredOrders: 1, lastDeliveredAt: d(8) });
      expect(only('sharedA')).toEqual({ userId: ids.sharedA, deliveredOrders: 1, lastDeliveredAt: d(4) });
      expect(only('sharedB')).toBeUndefined();
      // LOCKED + APPROVED + PAID của đơn DELIVERED; PENDING và REJECTED không đếm.
      expect(only('status')).toEqual({ userId: ids.status, deliveredOrders: 3, lastDeliveredAt: d(13) });
      // Chỉ dòng d(14) là đơn DELIVERED (ngày 14 = ca cuối của vòng lặp): 10 + 4.
      expect(only('notDelivered')).toEqual({ userId: ids.notDelivered, deliveredOrders: 1, lastDeliveredAt: d(14) });
      // giữ: ngày 6, 7, 8, 9, 10.
      expect(only('guest')).toEqual({ userId: ids.guest, deliveredOrders: 5, lastDeliveredAt: d(10) });
      expect(only('bound')).toEqual({ userId: ids.bound, deliveredOrders: 2, lastDeliveredAt: new Date(cur.end.getTime() - 1) });
      expect(only('zero')).toEqual({ userId: ids.zero, deliveredOrders: 1, lastDeliveredAt: d(13) });
      expect(only('tieA')).toEqual({ userId: ids.tieA, deliveredOrders: 2, lastDeliveredAt: d(15) });
      expect(only('tieB')).toEqual({ userId: ids.tieB, deliveredOrders: 2, lastDeliveredAt: d(15) });
      expect(only('lateLow')).toEqual({ userId: ids.lateLow, deliveredOrders: 1, lastDeliveredAt: d(2) });
      expect(only('prevOnly')).toBeUndefined();
    });

    it('tháng trước: biên 00:00 giờ VN tính vào tháng trước ở cả hai đầu, đơn chưa giao không đếm', async () => {
      const got = await queryCandidates(prisma, prev);
      const bound = got.find((r) => r.userId === ids.bound);
      expect(bound).toEqual({ userId: ids.bound, deliveredOrders: 2, lastDeliveredAt: new Date(cur.start.getTime() - 1) });
      expect(got.find((r) => r.userId === ids.splitMonth)).toBeUndefined();
      expect(got.find((r) => r.userId === ids.prevOnly)).toEqual({ userId: ids.prevOnly, deliveredOrders: 1, lastDeliveredAt: at('2033-04-12T03:00:00Z') });
    });

    it('mức tối thiểu truyền vào được: hạ về 0 thì lần mua nhỏ cũng đếm, giống countPurchases', async () => {
      const rows = await prisma.commission.findMany({
        where: deliveredCommissionWhere(cur),
        select: { affiliateUserId: true, orderId: true, lockedAt: true, commissionableTotal: true, order: { select: { checkoutGroup: true } } },
      });
      const flat = rows.map((c) => ({ affiliateUserId: c.affiliateUserId, orderId: c.orderId, checkoutGroup: c.order.checkoutGroup, lockedAt: c.lockedAt, commissionableTotal: c.commissionableTotal }));
      for (const min of [0, 1, 60_000, 120_000, 1_000_000]) {
        expect(byUser(await queryCandidates(prisma, cur, min))).toEqual(byUser(countPurchases(flat, min)));
      }
    });

    it('CtvLeaderboardService.get dùng kết quả SQL: cùng bảng với buildLeaderboard trên luật tham chiếu', async () => {
      const svc = new CtvLeaderboardService(prisma);
      const viewer = await prisma.user.findUniqueOrThrow({ where: { id: ids.split! } });
      for (const period of ['current', 'previous'] as CtvLeaderboardPeriod[]) {
        const month = monthOf(period, NOW);
        const view = await svc.get(viewer.id, period, NOW);
        const candidates = await reference(month);
        const users = new Map(
          (await prisma.user.findMany({ where: { id: { in: candidates.map((c) => c.userId) } } })).map((u) => [u.id, u]),
        );
        expect(view).toEqual(buildLeaderboard({ period, month, candidates, users, viewer }));
      }
    });
  });
});
