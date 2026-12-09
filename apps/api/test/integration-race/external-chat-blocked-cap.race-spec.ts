import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { CHAT_CAP_REVIEW_REASON } from '../../src/modules/external-points/external-chat.rules';
import { linkClaimsByPhone } from '../../src/modules/external-points/external-chat.claim';
import { ingestAndApply } from '../../src/modules/external-points/external-order.sync';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

const DAY = 864e5;

/** Trần tháng của claim chờ duyệt chỉ tính trong THÁNG TẠO claim đó, không lẫn claim các tháng sau, trên Postgres THẬT. */
/** SĐT từng thuộc tài khoản bị khoá không được lách trần điểm tháng của đơn chat (P-512), trên Postgres THẬT. */
describe('Trần tháng đơn chat: tài khoản khoá giữ SĐT không lách trần (real Postgres)', () => {
  let prisma: PrismaService;
  const restore: (() => Promise<void>)[] = [];
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const tierIds: string[] = [];
  const notify = jest.fn(async (..._args: unknown[]) => undefined);
  const MAP = { marketplaceIds: { '-3': 'shopee' }, chatSources: ['ITCHAT|itacc|'] };

  const freshConfig = () => new SystemConfigService(prisma);
  const deps = () => ({ config: freshConfig(), notifier: { notify, notifySafe: notify } as never });
  const pin = async (key: string, value: Prisma.InputJsonValue) => restore.push(await pinConfig(prisma, key, value));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });
  beforeEach(async () => {
    notify.mockClear();
    await pin('loyalty.chat_order_points_enabled', true);
    await pin('loyalty.point_expire_months', 12);
    await pin('loyalty.earn_pct', 2);
    await pin('loyalty.chat_order_earn_pct', null);
    await pin('loyalty.chat_order_monthly_points_cap', 200_000);
    await pin('loyalty.chat_order_review_above_vnd', 5_000_000);
    await pin('loyalty.chat_order_require_carrier', true);
    await pin('loyalty.chat_unclaimed_hold_days', 30);
    await pin('loyalty.external_pending_days', 14);
    await pin('loyalty.external_since', null);
  });
  afterEach(async () => {
    for (const r of restore.splice(0).reverse()) await r();
  });
  afterAll(async () => {
    const claimIds = (await prisma.externalPointsClaim.findMany({ where: { OR: [{ userId: { in: userIds } }, { externalOrderId: { in: orderIds } }] }, select: { id: true } })).map((c) => c.id);
    await prisma.externalClaimEvent.deleteMany({ where: { claimId: { in: claimIds } } });
    await prisma.externalPointsClaim.deleteMany({ where: { id: { in: claimIds } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: orderIds } } });
    await deleteItData(prisma, { userIds });
    await prisma.membershipTier.deleteMany({ where: { id: { in: tierIds } } });
    await prisma?.$disconnect();
  });

  const phone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  async function mkUser(over: Partial<Prisma.UserUncheckedCreateInput> = {}) {
    const u = await createUser(prisma, { phone: phone(), phoneVerifiedAt: new Date(), zaloId: `zalo_${randCode(10)}`, ...over });
    userIds.push(u.id);
    return u;
  }
  async function mkTier(multiplier: number, over: Partial<Prisma.MembershipTierUncheckedCreateInput> = {}) {
    const t = await prisma.membershipTier.create({
      data: { id: `ITR1_${randCode(8)}`, name: `x${multiplier}`, sortOrder: 60, minPoints: 2_000_000_000, minSpending: 2_000_000_000, discountPct: 0, pointMultiplier: multiplier, perks: {}, ...over },
    });
    tierIds.push(t.id);
    return t;
  }

  function payload(o: { id?: string; phone?: string; goods?: number; status?: number; deliveredDaysAgo?: number; extendCode?: string | null; updatedAt?: Date; creator?: { id: string; name: string } } = {}) {
    const goods = o.goods ?? 500_000;
    const now = new Date();
    const delivered = o.deliveredDaysAgo !== undefined ? new Date(now.getTime() - o.deliveredDaysAgo * DAY) : null;
    return {
      id: o.id ?? `CHAT${randCode(10)}`,
      status: o.status ?? (delivered ? 3 : 1),
      order_sources: 'ITCHAT',
      account: 'itacc',
      bill_phone_number: o.phone ?? phone(),
      items: [{ quantity: 1, variation_info: { retail_price: goods } }],
      total_price: goods,
      inserted_at: new Date(now.getTime() - 20 * DAY).toISOString(),
      updated_at: (o.updatedAt ?? now).toISOString(),
      ...(o.extendCode === null ? {} : { partner: { extend_code: o.extendCode ?? `GHN${randCode(9)}` } }),
      ...(delivered ? { status_history: [{ status: 3, updated_at: delivered.toISOString() }] } : {}),
      ...(o.creator ? { creator: o.creator } : {}),
    };
  }
  async function ingest(p: Record<string, unknown>, tiers?: Awaited<ReturnType<typeof prisma.membershipTier.findMany>>) {
    const l = new LoyaltyService(prisma, freshConfig());
    await ingestAndApply(prisma, { ...deps(), recalcTier: (id) => l.recalcTier(id, tiers) }, p, MAP);
    const order = await prisma.externalOrder.findUnique({ where: { pancakeOrderId: String(p['id']) } });
    if (order && !orderIds.includes(order.id)) orderIds.push(order.id);
    return order;
  }
  const claimOf = (id: string) => prisma.externalPointsClaim.findFirst({ where: { externalOrder: { pancakeOrderId: id } } });
  const CAP = 100_000;
  /** Claim chat đã CREDITED của tài khoản (khoá) này, ăn hết trần tháng của SĐT. */
  async function fillCredited(userId: string, ph: string, points: number) {
    const o = await ingest(payload({ phone: phone(), goods: 500_000, deliveredDaysAgo: 20 }));
    await prisma.externalPointsClaim.deleteMany({ where: { externalOrderId: o!.id } });
    await prisma.externalPointsClaim.create({
      data: { externalOrderId: o!.id, userId, kind: 'PHONE', state: 'CREDITED', ratePct: 2, multiplier: 1, points, orderPhone: ph, dayKey: '2026-10-20' },
    });
  }

  it('(a) tạo claim: tài khoản khoá đã dùng hết trần thì claim mới của SĐT đó vào REVIEW, không PENDING/HELD', async () => {
    await pin('loyalty.chat_order_monthly_points_cap', CAP);
    const ph = phone();
    const blocked = await mkUser({ phone: ph, isBlocked: true });
    await fillCredited(blocked.id, ph, CAP);
    const id = `CHAT${randCode(10)}`;
    await ingest(payload({ id, phone: ph, goods: 2_500_000, deliveredDaysAgo: 20 }));
    expect(await claimOf(id)).toMatchObject({ userId: null, state: 'REVIEW', reviewReason: CHAT_CAP_REVIEW_REASON });
  });

  it('(a) tạo claim: tài khoản khoá còn dư trần thì claim mới vẫn HELD/PENDING bình thường', async () => {
    await pin('loyalty.chat_order_monthly_points_cap', CAP);
    const ph = phone();
    const blocked = await mkUser({ phone: ph, isBlocked: true });
    await fillCredited(blocked.id, ph, 10_000);
    const id = `CHAT${randCode(10)}`;
    await ingest(payload({ id, phone: ph, goods: 500_000, deliveredDaysAgo: 20 }));
    expect(await claimOf(id)).toMatchObject({ userId: null, state: expect.stringMatching(/^(PENDING|HELD_NO_MEMBER)$/) });
  });

  it('(b) liên kết: điểm không tăng nhưng SĐT đã đầy trần tháng thì claim sang REVIEW, không PENDING', async () => {
    await pin('loyalty.chat_order_monthly_points_cap', CAP);
    const ph = phone();
    const id = `CHAT${randCode(10)}`;
    await ingest(payload({ id, phone: ph, goods: 500_000, deliveredDaysAgo: 20 }));
    const before = (await claimOf(id))!;
    expect(before).toMatchObject({ userId: null, state: expect.stringMatching(/^(PENDING|HELD_NO_MEMBER)$/) });
    const user = await mkUser({ phone: ph });
    await fillCredited(user.id, ph, CAP);
    await linkClaimsByPhone(prisma, deps(), user);
    expect(await claimOf(id)).toMatchObject({ userId: user.id, state: 'REVIEW', reviewReason: CHAT_CAP_REVIEW_REASON, points: before.points });
  });

  it('(b) liên kết: còn dư trần thì vẫn PENDING', async () => {
    await pin('loyalty.chat_order_monthly_points_cap', CAP);
    const ph = phone();
    const id = `CHAT${randCode(10)}`;
    await ingest(payload({ id, phone: ph, goods: 500_000, deliveredDaysAgo: 20 }));
    const user = await mkUser({ phone: ph });
    await fillCredited(user.id, ph, 10_000);
    await linkClaimsByPhone(prisma, deps(), user);
    expect(await claimOf(id)).toMatchObject({ userId: user.id, state: 'PENDING' });
  });

  it('(b) liên kết: claim REVIEW khác của SĐT không đẩy claim còn trong trần sang REVIEW', async () => {
    await pin('loyalty.chat_order_monthly_points_cap', CAP);
    const ph = phone();
    const x = `CHAT${randCode(10)}`;
    await ingest(payload({ id: x, phone: ph, goods: 2_500_000, deliveredDaysAgo: 20 }));
    const y = `CHAT${randCode(10)}`;
    await ingest(payload({ id: y, phone: ph, goods: 3_000_000, deliveredDaysAgo: 20 }));
    await prisma.externalPointsClaim.updateMany({ where: { externalOrder: { pancakeOrderId: y } }, data: { state: 'REVIEW', reviewReason: 'x', points: 60_000 } });
    const user = await mkUser({ phone: ph });
    await linkClaimsByPhone(prisma, deps(), user);
    expect(await claimOf(x)).toMatchObject({ userId: user.id, state: 'PENDING' });
  });

  it('(b) liên kết: hạng nhân điểm tăng điểm nhưng SĐT đã đầy trần thì vẫn REVIEW, không PENDING', async () => {
    await pin('loyalty.chat_order_monthly_points_cap', CAP);
    const ph = phone();
    const id = `CHAT${randCode(10)}`;
    await ingest(payload({ id, phone: ph, goods: 2_500_000, deliveredDaysAgo: 20 }));
    const tier = await mkTier(1.5);
    const user = await mkUser({ phone: ph, tierId: tier.id });
    await fillCredited(user.id, ph, CAP);
    await linkClaimsByPhone(prisma, deps(), user);
    expect(await claimOf(id)).toMatchObject({ userId: user.id, state: 'REVIEW', reviewReason: CHAT_CAP_REVIEW_REASON });
  });

  it('(a) SĐT do tài khoản CHƯA xác minh giữ không ăn trần của chủ thật', async () => {
    await pin('loyalty.chat_order_monthly_points_cap', CAP);
    const ph = phone();
    const squatter = await mkUser({ phone: ph, phoneVerifiedAt: null });
    await prisma.user.update({ where: { id: squatter.id }, data: { phoneVerifiedAt: null } });
    await fillCredited(squatter.id, ph, CAP);
    const id = `CHAT${randCode(10)}`;
    await ingest(payload({ id, phone: ph, goods: 500_000, deliveredDaysAgo: 20 }));
    expect(await claimOf(id)).toMatchObject({ userId: null, state: expect.stringMatching(/^(PENDING|HELD_NO_MEMBER)$/) });
  });
});
