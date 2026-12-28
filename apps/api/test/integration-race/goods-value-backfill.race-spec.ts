import type { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { ExternalClaimService } from '../../src/modules/external-points/external-claim.service';
import { ExternalClaimsAdminService } from '../../src/modules/external-points/external-claims-admin.service';
import { releaseDueClaims } from '../../src/modules/external-points/external-claim-release';
import { ingestAndApply } from '../../src/modules/external-points/external-order.sync';
import { planGoodsValueBackfill, writeGoodsValues, type GoodsValueChange } from '../../src/modules/external-points/goods-value-backfill';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

const DAY = 864e5;

/** Tính lại tiền hàng đơn sàn cũ trên Postgres THẬT: ghi, hoàn tác, chạy lại, và khách quét lại đơn cũ chỉ được cộng một lần. */
describe('Tính lại tiền hàng đơn sàn cũ (real Postgres)', () => {
  let prisma: PrismaService;
  const restore: (() => Promise<void>)[] = [];
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const notify = jest.fn(async () => undefined);
  const notifier = { notify, notifySafe: notify } as never;
  const MAP = { marketplaceIds: { '-3': 'shopee', '-4': 'lazada' }, chatSources: [] };

  const config = () => new SystemConfigService(prisma);
  const claims = () => new ExternalClaimService(prisma, config(), { lookupAndIngest: async () => false } as never, notifier);
  const admin = () => new ExternalClaimsAdminService(prisma, config(), notifier, claims());

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    for (const [k, v] of [
      ['loyalty.marketplace_claim_enabled', true],
      ['loyalty.marketplace_earn_pct', 5],
      ['loyalty.external_pending_days', 14],
      ['loyalty.marketplace_claim_monthly_points_cap', 200_000],
      ['loyalty.marketplace_claim_review_above_vnd', 2_000_000],
    ] as const) restore.push(await pinConfig(prisma, k, v));
  });
  afterAll(async () => {
    for (const r of restore.splice(0).reverse()) await r();
    const claimIds = (await prisma.externalPointsClaim.findMany({ where: { externalOrderId: { in: orderIds } }, select: { id: true } })).map((c) => c.id);
    await prisma.externalClaimEvent.deleteMany({ where: { claimId: { in: claimIds } } });
    await prisma.analyticsEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.externalClaimAttempt.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.externalPointsClaim.deleteMany({ where: { id: { in: claimIds } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: orderIds } } });
    await deleteItData(prisma, { userIds });
    await prisma.$disconnect();
  });

  let seq = Math.floor(Math.random() * 1e5);
  async function mkUser() {
    const u = await createUser(prisma, { phone: `09${String(seq++ % 1e5).padStart(5, '0')}679`, zaloId: `zalo_${randCode(10)}`, phoneVerifiedAt: new Date() });
    userIds.push(u.id);
    return u;
  }

  /** Đơn sàn có giảm từng món như PROD. Hai cách tính: 160.000đ sau giảm của tiệm, `after` của Pancake. */
  const payload = (id: string, after: number, updatedAt: Date) => ({
    id,
    status: 3,
    marketplace_id: -3,
    items: [
      { quantity: 2, discount_each_product: 40_000, variation_info: { retail_price: 100_000 } },
      { quantity: 1, discount_each_product: 10_000, variation_info: { retail_price: 50_000 } },
    ],
    total_price: 250_000,
    total_discount: 0,
    total_price_after_sub_discount: after,
    updated_at: updatedAt.toISOString(),
    status_history: [{ status: 3, updated_at: new Date(Date.now() - 20 * DAY).toISOString() }],
  });

  /** Đơn lưu bởi bản API cũ: payload đủ nhưng goodsValue sai (thường là null). */
  async function oldOrder(o: { goodsValue?: number | null; after?: number } = {}) {
    const code = `GV${randCode(12)}`;
    const updatedAt = new Date(Date.now() - 10 * DAY);
    const row = await prisma.externalOrder.create({
      data: {
        pancakeOrderId: code,
        source: 'MARKETPLACE',
        channel: 'shopee',
        sourceKey: '-3|it|-3',
        trackingCode: code,
        trackingCodes: [code],
        marketplaceOrderSn: code,
        goodsValue: o.goodsValue ?? null,
        pancakeStatus: 3,
        status: 'DELIVERED',
        deliveredAt: new Date(Date.now() - 20 * DAY),
        pancakeInsertedAt: new Date(Date.now() - 25 * DAY),
        pancakeUpdatedAt: updatedAt,
        lastPayload: payload(code, o.after ?? 110_000, updatedAt) as Prisma.InputJsonValue,
        phoneMask: '*******679',
      },
    });
    orderIds.push(row.id);
    return { ...row, code };
  }
  const goodsOf = async (id: string) => (await prisma.externalOrder.findUniqueOrThrow({ where: { id } })).goodsValue;
  const planFor = async (ids: string[]): Promise<GoodsValueChange[]> => (await planGoodsValueBackfill(prisma, 5)).changes.filter((c) => ids.includes(c.id));
  const codeOf = (e: unknown) => ((e as HttpException).getResponse() as { code: string }).code;
  const ledger = (userId: string) => prisma.pointsTransaction.findMany({ where: { userId, reason: { startsWith: 'MARKETPLACE_ORDER' } } });

  it('chạy thử không ghi; ghi số thấp hơn, hạ số đang cao; chạy lại không ghi thêm; hoàn tác trả đúng số cũ', async () => {
    const a = await oldOrder();
    const b = await oldOrder({ goodsValue: 250_000, after: 175_000 });
    const same = await oldOrder({ goodsValue: 110_000 });
    const ids = [a.id, b.id, same.id];
    const plan = await planFor(ids);
    expect(plan.map((c) => [c.id, c.before, c.after]).sort()).toEqual([[a.id, null, 110_000], [b.id, 250_000, 160_000]].sort());
    expect(await goodsOf(a.id)).toBeNull();

    expect((await writeGoodsValues(prisma, plan, 'apply')).sort()).toEqual([a.id, b.id].sort());
    expect([await goodsOf(a.id), await goodsOf(b.id), await goodsOf(same.id)]).toEqual([110_000, 160_000, 110_000]);
    expect(await writeGoodsValues(prisma, plan, 'apply')).toEqual([]);
    expect(await planFor(ids)).toEqual([]);

    expect(await writeGoodsValues(prisma, plan, 'undo')).toHaveLength(2);
    expect([await goodsOf(a.id), await goodsOf(b.id)]).toEqual([null, 250_000]);
  });

  it('Pancake gửi bản mới giữa lúc lập kế hoạch và lúc ghi, hoặc lúc hoàn tác: không đè số mới', async () => {
    const a = await oldOrder();
    const plan = await planFor([a.id]);
    const send = (after: number) => ingestAndApply(prisma, { config: config(), notifier }, payload(a.code, after, new Date()), MAP);
    await send(90_000);
    expect(await goodsOf(a.id)).toBe(90_000);
    expect(await writeGoodsValues(prisma, plan, 'apply')).toEqual([]);
    await send(110_000);
    expect(await writeGoodsValues(prisma, plan, 'undo')).toEqual([]);
    expect(await goodsOf(a.id)).toBe(110_000);
  });

  it('khách đã quét đơn cũ và đang chờ kiểm: tính lại, khách quét lại nhiều lần, duyệt, cộng: đúng MỘT yêu cầu và MỘT dòng điểm', async () => {
    const o = await oldOrder();
    const [user, other, staff] = await Promise.all([mkUser(), mkUser(), mkUser()]);
    await claims().submit(user.id, o.code);
    const claim = await prisma.externalPointsClaim.findUniqueOrThrow({ where: { externalOrderId: o.id } });
    expect(claim).toMatchObject({ state: 'REVIEW', points: 0, reviewReason: 'Chưa tính được tiền hàng của đơn' });

    const plan = await planFor([o.id]);
    expect(await writeGoodsValues(prisma, plan, 'apply')).toEqual([o.id]);
    expect(await prisma.externalPointsClaim.findUniqueOrThrow({ where: { id: claim.id } })).toMatchObject({ state: 'REVIEW', points: 0 });

    await Promise.allSettled(Array.from({ length: 4 }, () => claims().submit(user.id, o.code)));
    expect(await prisma.externalPointsClaim.count({ where: { externalOrderId: o.id } })).toBe(1);

    await admin().approve(claim.id, staff.id);
    await Promise.all([releaseDueClaims(prisma, config(), notifier), releaseDueClaims(prisma, config(), notifier)]);
    expect((await ledger(user.id)).map((r) => r.delta)).toEqual([5_500]);

    await claims().submit(user.id, o.code).catch(() => undefined);
    expect(await claims().submit(other.id, o.code).then(() => 'OK', codeOf)).toBe('ALREADY_CLAIMED');
    await releaseDueClaims(prisma, config(), notifier);
    expect(await ledger(user.id)).toHaveLength(1);
    expect(await ledger(other.id)).toHaveLength(0);

    // Đơn đã cộng điểm: hoàn tác không đụng tới tiền hàng làm căn cứ của số điểm đã phát.
    expect(await writeGoodsValues(prisma, plan, 'undo')).toEqual([]);
    expect(await goodsOf(o.id)).toBe(110_000);
  });

  it('claim đang chờ cộng: bản tin thiếu số Pancake không nâng điểm; số Pancake âm thì cron đưa về chờ kiểm, không cộng', async () => {
    const o = await oldOrder({ goodsValue: 110_000 });
    const user = await mkUser();
    await claims().submit(user.id, o.code);
    const send = (over: Record<string, unknown>) => ingestAndApply(prisma, { config: config(), notifier }, { ...payload(o.code, 0, new Date()), ...over }, MAP);
    await send({ total_price_after_sub_discount: undefined });
    expect(await goodsOf(o.id)).toBe(110_000);
    await send({ total_price_after_sub_discount: -5_801 });
    expect(await goodsOf(o.id)).toBeNull();
    await releaseDueClaims(prisma, config(), notifier);
    expect(await prisma.externalPointsClaim.findUniqueOrThrow({ where: { externalOrderId: o.id } })).toMatchObject({ state: 'REVIEW', reviewReason: 'Sàn gửi tiền hàng bằng 0 hoặc âm, cần nhân viên kiểm' });
    expect(await ledger(user.id)).toHaveLength(0);
  });

  it('hoàn tác chen đúng lúc đơn đang được cộng điểm: chờ xong thì thấy claim đã cộng, không đổi tiền hàng', async () => {
    const o = await oldOrder();
    const user = await mkUser();
    const plan = await planFor([o.id]);
    await writeGoodsValues(prisma, plan, 'apply');
    await claims().submit(user.id, o.code);
    let undo: Promise<string[]> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "external_orders" WHERE "id" = ${o.id} FOR SHARE`;
      undo = writeGoodsValues(prisma, plan, 'undo');
      await new Promise((r) => setTimeout(r, 500));
      await tx.externalPointsClaim.updateMany({ where: { externalOrderId: o.id }, data: { state: 'CREDITED' } });
    });
    expect(await undo).toEqual([]);
    expect(await goodsOf(o.id)).toBe(110_000);
  });

  it('sau khi tính lại, khách quét đơn cũ lần đầu: vào thẳng PENDING, được cộng 5% của số thấp hơn', async () => {
    const o = await oldOrder();
    const user = await mkUser();
    await writeGoodsValues(prisma, await planFor([o.id]), 'apply');
    await claims().submit(user.id, o.code);
    expect(await prisma.externalPointsClaim.findUniqueOrThrow({ where: { externalOrderId: o.id } })).toMatchObject({ state: 'PENDING', points: 5_500 });
    await releaseDueClaims(prisma, config(), notifier);
    expect((await ledger(user.id)).map((r) => r.delta)).toEqual([5_500]);
  });
});
