import { PrismaService } from '../../src/prisma/prisma.service';
import { reverseCreditedClaimTx } from '../../src/modules/external-points/external-claim-status';
import { applyPointsDelta } from '../../src/modules/loyalty/points-ledger';
import { createUser, deleteItData, randCode, warmPool } from './helpers';

const DAY = 864e5;

/**
 * Claim đơn sàn đã cộng rồi được ADMIN chuyển sang người nhận đúng (đảo của người trước, cộng cho người sau, claim vẫn CREDITED).
 * Đơn bị hoàn sau đó thì điểm của người sau phải đảo được: dòng đảo thứ hai không được đụng unique (reason, refId) của dòng đảo thứ nhất.
 */
describe('Đảo điểm claim đơn sàn sau khi chuyển người nhận (real Postgres)', () => {
  let prisma: PrismaService;
  const userIds: string[] = [];
  const orderIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });
  afterAll(async () => {
    const claims = await prisma.externalPointsClaim.findMany({ where: { externalOrderId: { in: orderIds } }, select: { id: true } });
    await prisma.externalClaimEvent.deleteMany({ where: { claimId: { in: claims.map((c) => c.id) } } });
    await prisma.externalPointsClaim.deleteMany({ where: { externalOrderId: { in: orderIds } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: orderIds } } });
    await deleteItData(prisma, { userIds });
    await prisma?.$disconnect();
  });

  it('người sau bị đảo đủ điểm, sổ có hai dòng đảo riêng', async () => {
    const a = await createUser(prisma);
    const b = await createUser(prisma);
    userIds.push(a.id, b.id);
    const code = `IT${randCode(10)}`;
    const order = await prisma.externalOrder.create({
      data: {
        pancakeOrderId: `EXTTR${randCode(10)}`, source: 'MARKETPLACE', channel: 'shopee', sourceKey: 'x', trackingCode: code, trackingCodes: [code],
        goodsValue: 200_000, pancakeStatus: 3, status: 'DELIVERED', deliveredAt: new Date(Date.now() - 20 * DAY), lastPayload: {},
      },
    });
    orderIds.push(order.id);
    const claim = await prisma.externalPointsClaim.create({
      data: { externalOrderId: order.id, userId: a.id, kind: 'SCAN', state: 'PENDING', ratePct: 1, multiplier: 1, points: 2_000, claimedCode: code, dayKey: '2026-12-20' },
    });
    const expiresAt = new Date(Date.now() + 180 * DAY);

    await prisma.$transaction(async (tx) => {
      const res = await applyPointsDelta(tx, {
        userId: a.id, delta: 2_000, lot: 'MARKETPLACE', reason: `MARKETPLACE_ORDER:${order.pancakeOrderId}`, refType: 'EXTERNAL_ORDER', refId: claim.id, expiresAt,
      });
      await tx.externalPointsClaim.update({ where: { id: claim.id }, data: { state: 'CREDITED', pointsTxId: res.entryId, creditedAt: new Date() } });
    });

    // Như transfer() của external-claims-admin: đảo của A, cộng cho B, claim CREDITED cho B.
    await prisma.$transaction(async (tx) => {
      const rev = await reverseCreditedClaimTx(tx, claim.id, { reason: 'Chuyển điểm sang người nhận đúng', actorId: null });
      expect(rev?.reversedPoints).toBe(2_000);
      const res = await applyPointsDelta(tx, {
        userId: b.id, delta: 2_000, lot: 'MARKETPLACE', reason: `MARKETPLACE_ORDER:${order.pancakeOrderId}:chuyen-it`, refType: 'EXTERNAL_ORDER', refId: claim.id, expiresAt, skipDuplicates: true,
      });
      await tx.externalPointsClaim.update({ where: { id: claim.id }, data: { state: 'CREDITED', userId: b.id, pointsTxId: res.entryId, creditedAt: new Date() } });
    });

    const rev2 = await prisma.$transaction((tx) => reverseCreditedClaimTx(tx, claim.id, { reason: 'Đơn hoàn', actorId: null }));
    expect(rev2?.reversedPoints).toBe(2_000);

    const [ua, ub] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: a.id }, select: { pointsMarketplaceBalance: true } }),
      prisma.user.findUniqueOrThrow({ where: { id: b.id }, select: { pointsMarketplaceBalance: true } }),
    ]);
    expect(ua.pointsMarketplaceBalance).toBe(0);
    expect(ub.pointsMarketplaceBalance).toBe(0);
    const reversals = await prisma.pointsTransaction.findMany({
      where: { refId: claim.id, refType: 'EXTERNAL_ORDER', reason: { startsWith: 'MARKETPLACE_ORDER_REVERSED:' } },
      select: { userId: true, delta: true },
    });
    expect(reversals.sort((x, y) => x.userId.localeCompare(y.userId))).toEqual(
      [{ userId: a.id, delta: -2_000 }, { userId: b.id, delta: -2_000 }].sort((x, y) => x.userId.localeCompare(y.userId)),
    );
    expect((await prisma.externalPointsClaim.findUniqueOrThrow({ where: { id: claim.id } })).state).toBe('REVERSED');
  });
});
