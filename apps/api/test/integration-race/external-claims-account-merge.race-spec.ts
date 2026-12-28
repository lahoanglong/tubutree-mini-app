import { HttpException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AccountMergeService } from '../../src/modules/admin/account-merge/account-merge.service';
import { ExternalClaimService } from '../../src/modules/external-points/external-claim.service';
import { ExternalClaimsAdminService } from '../../src/modules/external-points/external-claims-admin.service';
import { MONTHLY_CAP_REVIEW_REASON } from '../../src/modules/external-points/external-claim.rules';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

const DAY = 864e5;
const CAP = 200_000;
const ROUNDS = 12;

/**
 * Admin gộp hai tài khoản đều có mã quét đơn sàn trong cùng tháng, trên Postgres THẬT: tổng điểm của tài khoản còn lại không vượt trần tháng, kể cả khi
 * nhân viên duyệt hoặc khách quét mã mới đúng lúc gộp. Điểm đã cộng không bị thu lại và khách không nhận tin.
 */
describe('Gộp tài khoản và trần điểm tháng của mã quét (real Postgres)', () => {
  let prisma: PrismaService;
  let adminId = '';
  const restore: (() => Promise<void>)[] = [];
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const notify = jest.fn(async () => undefined);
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
    await prisma.externalClaimAttempt.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.externalPointsClaim.deleteMany({ where: { id: { in: ids } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.analyticsEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAdminEvent.deleteMany({ where: { userId: { in: userIds } } });
    await deleteItData(prisma, { userIds });
    await prisma?.$disconnect();
  });

  async function member(over: Record<string, unknown> = {}) {
    const u = await createUser(prisma, { zaloId: `zalo_${randCode(12)}`, ...over });
    userIds.push(u.id);
    return u;
  }
  /** Tài khoản Email (nguồn) và tài khoản Zalo (đích) có ca "Zalo đã thuộc tài khoản khác". */
  async function pair() {
    const phone = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const source = await member({ zaloId: `email_${randCode(16)}` });
    const target = await member({ phone });
    await prisma.userAdminEvent.create({ data: { userId: source.id, kind: 'ZALO_LINK_CONFLICT', toValue: target.id } });
    return { source, target, phone };
  }
  async function order(over: Record<string, unknown> = {}) {
    const code = `IT${randCode(10)}`;
    const o = await prisma.externalOrder.create({
      data: {
        pancakeOrderId: `EXTMG${randCode(10)}`,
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
  let seq = 0;
  async function claim(userId: string, over: Record<string, unknown> = {}) {
    const o = await order();
    return prisma.externalPointsClaim.create({
      data: {
        externalOrderId: o.id,
        userId,
        kind: 'SCAN',
        state: 'PENDING',
        ratePct: 10,
        multiplier: 1,
        points: 150_000,
        claimedCode: o.code,
        dayKey: '2000-01-01',
        createdAt: new Date(Date.now() + seq++),
        ...over,
      } as never,
    });
  }
  const row = (id: string) => prisma.externalPointsClaim.findUniqueOrThrow({ where: { id } });
  const total = async (...ids: string[]) =>
    (await prisma.externalPointsClaim.aggregate({ where: { userId: { in: ids }, state: { in: ['PENDING', 'REVIEW', 'CREDITED'] } }, _sum: { points: true } }))._sum.points ?? 0;
  async function merge(sourceId: string, targetId: string) {
    const p = await merges().preview(sourceId, targetId);
    if (p.status === 'ALREADY_MERGED') return;
    expect(p.blockers).toEqual([]);
    await merges().merge(adminId, { sourceId, targetId, planHash: p.planHash!, confirm: 'GOP' });
  }

  it('điểm đã cộng giữ nguyên; mã chưa cộng chỉ nhận phần trần còn lại và về chờ duyệt; không nhắn khách', async () => {
    const { source, target } = await pair();
    const credited = await claim(source.id, { state: 'CREDITED', creditedAt: new Date() });
    const waiting = await claim(target.id, { decidedById: adminId });
    await merge(source.id, target.id);
    expect(await row(credited.id)).toMatchObject({ userId: target.id, state: 'CREDITED', points: 150_000 });
    expect(await row(waiting.id)).toMatchObject({ userId: target.id, state: 'REVIEW', points: 50_000, reviewReason: MONTHLY_CAP_REVIEW_REASON, decidedById: null });
    expect(await total(target.id)).toBe(CAP);
    expect(await prisma.externalClaimEvent.count({ where: { claimId: waiting.id, action: 'TO_REVIEW', fromState: 'PENDING', toState: 'REVIEW' } })).toBe(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('hai mã chưa cộng: mã gửi trước nhận đủ; tháng khác không tính chung', async () => {
    const { source, target } = await pair();
    const first = await claim(target.id);
    const second = await claim(source.id);
    const old = await claim(source.id, { createdAt: new Date(Date.now() - 70 * DAY) });
    await merge(source.id, target.id);
    expect(await row(first.id)).toMatchObject({ state: 'PENDING', points: 150_000 });
    expect(await row(second.id)).toMatchObject({ userId: target.id, state: 'REVIEW', points: 50_000 });
    expect(await row(old.id)).toMatchObject({ userId: target.id, state: 'PENDING', points: 150_000 });
  });

  it('xem trước không ghi gì vào mã tích điểm', async () => {
    const { source, target } = await pair();
    const a = await claim(source.id);
    const b = await claim(target.id);
    await merges().preview(source.id, target.id);
    expect(await row(a.id)).toMatchObject({ userId: source.id, state: 'PENDING', points: 150_000 });
    expect(await row(b.id)).toMatchObject({ userId: target.id, state: 'PENDING', points: 150_000 });
  });

  type Pair = Awaited<ReturnType<typeof pair>>;
  const approving = (side: 'source' | 'target') => async (p: Pair) => {
    const c = await claim(p[side].id, { state: 'REVIEW', points: 0, reviewReason: 'IT' });
    return () => admin().approve(c.id, adminId);
  };
  const racers: [string, (p: Pair) => Promise<() => Promise<unknown>>][] = [
    ['nhân viên duyệt mã của tài khoản Zalo', approving('target')],
    ['nhân viên duyệt mã của tài khoản Email', approving('source')],
    [
      'khách quét mã mới ở tài khoản Zalo',
      async (p) => {
        const o = await order({ phone: p.phone, goodsValue: 1_000_000 });
        return () => claims().submit(p.target.id, o.code);
      },
    ],
  ];
  it.each(racers)('gộp cùng lúc với %s: 0 tài khoản vượt trần', async (_name, prepare) => {
    const over: string[] = [];
    const broken: string[] = [];
    let ran = 0;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < ROUNDS; i++) {
      const p = await pair();
      await claim(p.source.id, { points: 75_000 });
      await claim(p.target.id, { points: 75_000 });
      const run = await prepare(p);
      const plan = await merges().preview(p.source.id, p.target.id);
      // Hoãn gộp lâu dần để lượt kia chắc chắn có vòng thắng khi máy CI chậm.
      const both = await Promise.allSettled([
        wait(i % 3 === 1 ? 15 * i : 0).then(() => merges().merge(adminId, { sourceId: p.source.id, targetId: p.target.id, planHash: plan.planHash!, confirm: 'GOP' })),
        wait(i % 3 === 2 ? 15 : 0).then(run),
      ]);
      if (both[1].status === 'fulfilled') ran++;
      // Thua lượt thì chỉ được là từ chối nghiệp vụ; hết hạn chờ khoá hay deadlock (503, lỗi Prisma) là sai thứ tự khoá.
      for (const r of both) {
        if (r.status === 'rejected' && !(r.reason instanceof HttpException && [409, 429].includes(r.reason.getStatus()))) broken.push(`vòng ${i}: ${String(r.reason)}`);
      }
      // Lượt kia chen vào trước thì mã xem trước đã cũ: admin xem lại rồi gộp.
      await merge(p.source.id, p.target.id);
      const sum = await total(p.source.id, p.target.id);
      if (sum > CAP) over.push(`vòng ${i}: ${sum}`);
    }
    expect(over).toEqual([]);
    expect(broken).toEqual([]);
    expect(ran).toBeGreaterThan(0);
  });
});
