import { HttpException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AccountMergeService } from '../../src/modules/admin/account-merge/account-merge.service';
import { ExternalClaimService } from '../../src/modules/external-points/external-claim.service';
import { ExternalClaimsAdminService } from '../../src/modules/external-points/external-claims-admin.service';
import { CONTESTED_RESULT } from '../../src/modules/external-points/external-claim.rules';
import { applyPointsDelta } from '../../src/modules/loyalty/points-ledger';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

const DAY = 864e5;
const CAP = 200_000;
const ROUNDS = 12;

/**
 * ADMIN chuyển mã đã cộng điểm sang người nhận đúng, trên Postgres THẬT: người nhận không vượt trần điểm tháng, kể cả khi mã khác của họ được duyệt, họ
 * quét mã mới hoặc tài khoản của họ bị gộp đúng lúc chuyển.
 */
describe('Chuyển mã đã cộng và trần điểm tháng của người nhận (real Postgres)', () => {
  let prisma: PrismaService;
  let adminId = '';
  const restore: (() => Promise<void>)[] = [];
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const notify = jest.fn(async (..._a: unknown[]) => undefined);
  const notifier = { notify, notifySafe: notify, forwardPointsByPhone: notify };

  const config = () => new SystemConfigService(prisma);
  const merges = () => new AccountMergeService(prisma, { invalidate: () => undefined } as never, config());
  const claims = () => new ExternalClaimService(prisma, config(), { lookupAndIngest: async () => false } as never, notifier as never);
  const admin = () => new ExternalClaimsAdminService(prisma, config(), notifier as never, claims());

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    adminId = (await member({ role: 'ADMIN' })).id;
  });
  beforeEach(async () => {
    notify.mockClear();
    for (const [key, value] of [
      ['loyalty.marketplace_claim_enabled', true],
      ['loyalty.marketplace_earn_pct', 10],
      ['loyalty.marketplace_claim_monthly_points_cap', CAP],
      ['loyalty.marketplace_claim_daily_max', 50],
    ] as const) {
      restore.push(await pinConfig(prisma, key, value));
    }
  });
  afterEach(async () => {
    for (const r of restore.splice(0).reverse()) await r();
  });
  afterAll(async () => {
    const ids = (await prisma.externalPointsClaim.findMany({ where: { externalOrderId: { in: orderIds } }, select: { id: true } })).map((c) => c.id);
    await prisma.externalClaimEvent.deleteMany({ where: { claimId: { in: ids } } });
    await prisma.externalClaimAttempt.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { externalOrderId: { in: orderIds } }] } });
    await prisma.externalPointsClaim.deleteMany({ where: { id: { in: ids } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.analyticsEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAdminEvent.deleteMany({ where: { userId: { in: userIds } } });
    await deleteItData(prisma, { userIds });
    await prisma?.$disconnect();
  });

  const newPhone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  async function member(over: Record<string, unknown> = {}) {
    const u = await createUser(prisma, { zaloId: `zalo_${randCode(12)}`, ...over });
    userIds.push(u.id);
    return u;
  }
  async function order(over: Record<string, unknown> = {}) {
    const code = `IT${randCode(10)}`;
    const o = await prisma.externalOrder.create({
      data: {
        pancakeOrderId: `EXTTC${randCode(10)}`,
        source: 'MARKETPLACE',
        channel: 'shopee',
        sourceKey: '-3|it|-3',
        trackingCode: code,
        trackingCodes: [code],
        goodsValue: 1_500_000,
        pancakeStatus: 3,
        status: 'DELIVERED',
        deliveredAt: new Date(Date.now() - 2 * DAY),
        pancakeInsertedAt: new Date(Date.now() - 5 * DAY),
        pancakeUpdatedAt: new Date(),
        lastPayload: {},
        ...over,
      },
    });
    orderIds.push(o.id);
    return { ...o, code };
  }
  async function claim(userId: string, over: Record<string, unknown> = {}) {
    const o = await order();
    const c = await prisma.externalPointsClaim.create({
      data: { externalOrderId: o.id, userId, kind: 'SCAN', state: 'PENDING', ratePct: 10, multiplier: 1, points: 150_000, claimedCode: o.code, dayKey: '2000-01-01', ...over } as never,
    });
    return { ...c, order: o };
  }
  /** Mã 150.000 điểm đã cộng cho người giữ nhầm, và lượt tranh chấp của người nhận đúng. */
  async function contested(recipient: string) {
    const holder = await member();
    const c = await claim(holder.id);
    await prisma.$transaction(async (tx) => {
      const res = await applyPointsDelta(tx, {
        userId: holder.id,
        delta: c.points,
        lot: 'MARKETPLACE',
        reason: `MARKETPLACE_ORDER:${c.order.pancakeOrderId}`,
        refType: 'EXTERNAL_ORDER',
        refId: c.id,
        expiresAt: new Date(Date.now() + 180 * DAY),
      });
      await tx.externalPointsClaim.update({ where: { id: c.id }, data: { state: 'CREDITED', pointsTxId: res.entryId, creditedAt: new Date() } });
    });
    const attempt = await prisma.externalClaimAttempt.create({
      data: { userId: recipient, code: c.order.code, result: CONTESTED_RESULT, dayKey: '2000-01-01', externalOrderId: c.externalOrderId },
    });
    return { holder, claim: c, attempt, run: () => admin().transfer(c.id, attempt.id, { id: adminId, role: 'ADMIN' }) };
  }
  const row = (id: string) => prisma.externalPointsClaim.findUniqueOrThrow({ where: { id } });
  const balance = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id }, select: { pointsMarketplaceBalance: true } })).pointsMarketplaceBalance;
  const total = async (...ids: string[]) =>
    (await prisma.externalPointsClaim.aggregate({ where: { userId: { in: ids }, state: { in: ['PENDING', 'REVIEW', 'CREDITED'] } }, _sum: { points: true } }))._sum.points ?? 0;

  it('người nhận chỉ còn 50.000 điểm trong trần: nhận 50.000, mã, sổ điểm và tin nhắn cùng một số', async () => {
    const b = await member({ phone: newPhone() });
    await claim(b.id);
    const t = await contested(b.id);
    expect(await t.run()).toMatchObject({ state: 'CREDITED', reversedPoints: 150_000 });
    expect(await total(b.id)).toBe(CAP);
    expect(await row(t.claim.id)).toMatchObject({ userId: b.id, state: 'CREDITED', points: 50_000 });
    expect(await balance(b.id)).toBe(50_000);
    expect(await balance(t.holder.id)).toBe(0);
    expect(notify).toHaveBeenCalledWith(b.id, 'EXTERNAL_POINTS_CREDITED', expect.objectContaining({ points: '50.000' }), expect.anything());
    // Đơn hoàn sau đó chỉ thu lại đúng số người nhận đã được cộng.
    expect(await admin().reverse(t.claim.id, adminId, 'IT')).toMatchObject({ reversedPoints: 50_000 });
    expect(await balance(b.id)).toBe(0);
  });

  it('mã đang giữ theo SĐT của người nhận cũng chiếm trần', async () => {
    const phone = newPhone();
    const b = await member({ phone });
    await claim(b.id, { userId: null, orderPhone: phone, state: 'HELD_NO_MEMBER', holdUntil: new Date(Date.now() + 10 * DAY) });
    const t = await contested(b.id);
    await t.run();
    expect(await row(t.claim.id)).toMatchObject({ userId: b.id, points: 50_000 });
  });

  it('người nhận đã hết trần: từ chối, người trước giữ nguyên điểm và lượt tranh chấp còn mở', async () => {
    const b = await member({ phone: newPhone() });
    await claim(b.id, { points: CAP });
    const t = await contested(b.id);
    await expect(t.run()).rejects.toMatchObject({ response: { code: 'MONTHLY_CAP' } });
    expect(await row(t.claim.id)).toMatchObject({ userId: t.holder.id, state: 'CREDITED', points: 150_000 });
    expect(await balance(t.holder.id)).toBe(150_000);
    expect(await balance(b.id)).toBe(0);
    expect(await prisma.externalClaimAttempt.findUniqueOrThrow({ where: { id: t.attempt.id } })).toMatchObject({ result: CONTESTED_RESULT, resolvedAt: null });
    expect(notify).not.toHaveBeenCalled();
  });

  it('còn đủ trần, điểm của người nhận ở tháng khác không tính: chuyển đủ điểm', async () => {
    const b = await member({ phone: newPhone() });
    await claim(b.id, { points: CAP, createdAt: new Date(Date.now() - 70 * DAY) });
    await claim(b.id, { points: 50_000 });
    const t = await contested(b.id);
    await t.run();
    expect(await row(t.claim.id)).toMatchObject({ userId: b.id, points: 150_000 });
    expect(await balance(b.id)).toBe(150_000);
  });

  interface Racer {
    recipient: string;
    owners: string[];
    run: () => Promise<unknown>;
    /** Chạy lại sau khi cả hai lượt xong, cho lượt bị từ chối vì dữ liệu vừa đổi. */
    settle?: () => Promise<unknown>;
  }
  const racers: [string, () => Promise<Racer>][] = [
    [
      'nhân viên duyệt mã khác của người nhận',
      async () => {
        const b = await member({ phone: newPhone() });
        const c = await claim(b.id, { state: 'REVIEW', points: 0, reviewReason: 'IT' });
        return { recipient: b.id, owners: [b.id], run: () => admin().approve(c.id, adminId) };
      },
    ],
    [
      'người nhận quét mã mới',
      async () => {
        const phone = newPhone();
        const b = await member({ phone });
        const o = await order({ phone, goodsValue: 1_000_000 });
        return { recipient: b.id, owners: [b.id], run: () => claims().submit(b.id, o.code) };
      },
    ],
    [
      'gộp tài khoản của người nhận',
      async () => {
        const source = await member({ zaloId: `email_${randCode(16)}` });
        const target = await member({ phone: newPhone() });
        await prisma.userAdminEvent.create({ data: { userId: source.id, kind: 'ZALO_LINK_CONFLICT', toValue: target.id } });
        await claim(target.id);
        const run = async () => {
          const p = await merges().preview(source.id, target.id);
          if (p.status === 'ALREADY_MERGED') return;
          expect(p.blockers).toEqual([]);
          await merges().merge(adminId, { sourceId: source.id, targetId: target.id, planHash: p.planHash!, confirm: 'GOP' });
        };
        return { recipient: source.id, owners: [source.id, target.id], run, settle: run };
      },
    ],
  ];
  it.each(racers)('chuyển cùng lúc với %s: 0 người nhận vượt trần', async (_name, prepare) => {
    const over: string[] = [];
    const broken: string[] = [];
    let ran = 0;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < ROUNDS; i++) {
      const r = await prepare();
      const t = await contested(r.recipient);
      const both = await Promise.allSettled([wait(i % 3 === 1 ? 5 * i : 0).then(t.run), wait(i % 3 === 2 ? 5 * i : 0).then(r.run)]);
      if (both[0].status === 'fulfilled') ran++;
      // Thua lượt thì chỉ được là từ chối nghiệp vụ; hết hạn chờ khoá hay deadlock (503, lỗi Prisma) là sai thứ tự khoá.
      for (const x of both) {
        if (x.status === 'rejected' && !(x.reason instanceof HttpException && [409, 429].includes(x.reason.getStatus()))) broken.push(`vòng ${i}: ${String(x.reason)}`);
      }
      await r.settle?.();
      const sum = await total(...r.owners);
      if (sum > CAP) over.push(`vòng ${i}: ${sum}`);
    }
    expect(over).toEqual([]);
    expect(broken).toEqual([]);
    expect(ran).toBeGreaterThan(0);
  });
});
