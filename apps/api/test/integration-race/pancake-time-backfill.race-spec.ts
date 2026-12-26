import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ingestExternalOrder } from '../../src/modules/external-points/external-order.ingest';
import { planPancakeTimeBackfill, writePancakeTimes } from '../../src/modules/external-points/pancake-time-backfill';
import { randCode, warmPool } from './helpers';

const H7 = 7 * 3_600_000;
const MAP = { marketplaceIds: { '-3': 'shopee' }, chatSources: [] };
const INSERTED = '2026-12-10T18:00:00';
const UPDATED = '2026-12-12T03:00:00.123987';
const DELIVERED = '2026-12-12T02:00:00';
const utc = (s: string) => new Date(`${s}Z`);

/** Dời ba cột giờ của đơn sàn cũ trên Postgres THẬT: ghi, chạy lại, hoàn tác, và bản tin tới trước hoặc giữa lúc chạy. */
describe('Sửa giờ đơn sàn lệch 7 tiếng (real Postgres)', () => {
  let prisma: PrismaService;
  const ids: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });
  afterAll(async () => {
    await prisma.externalPointsClaim.deleteMany({ where: { externalOrderId: { in: ids } } });
    await prisma.externalOrder.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  const payload = (code: string, over: Record<string, unknown> = {}) => ({
    id: code,
    status: 3,
    marketplace_id: -3,
    items: [{ quantity: 1, discount_each_product: 0, variation_info: { retail_price: 100_000 } }],
    total_price: 100_000,
    total_discount: 0,
    inserted_at: INSERTED,
    updated_at: UPDATED,
    status_history: [{ status: 3, updated_at: DELIVERED }],
    ...over,
  });

  /** Dòng như bản API cũ đã lưu. `serverClock`: lịch sử không có mốc giao nên deliveredAt là đồng hồ máy chủ. */
  async function oldOrder(o: { serverClock?: Date; claim?: boolean } = {}) {
    const code = `PT${randCode(12)}`;
    const deliveredAt = o.serverClock ?? new Date(utc(DELIVERED).getTime() - H7);
    const row = await prisma.externalOrder.create({
      data: {
        pancakeOrderId: code,
        source: 'MARKETPLACE',
        channel: 'shopee',
        sourceKey: '-3|it|-3',
        trackingCodes: [code],
        goodsValue: 100_000,
        pancakeStatus: 3,
        status: 'DELIVERED',
        pancakeInsertedAt: new Date(utc(INSERTED).getTime() - H7),
        pancakeUpdatedAt: new Date(utc(UPDATED).getTime() - H7),
        deliveredAt,
        lastPayload: payload(code, o.serverClock ? { status_history: [] } : {}) as Prisma.InputJsonValue,
      },
    });
    ids.push(row.id);
    if (o.claim) {
      await prisma.externalPointsClaim.create({
        data: { externalOrderId: row.id, kind: 'SCAN', state: 'REVIEW', ratePct: 5, multiplier: 1, dayKey: '2026-12-13', releaseAt: new Date(deliveredAt.getTime() + 14 * 864e5) },
      });
    }
    return { id: row.id, code };
  }
  const read = (id: string) => prisma.externalOrder.findUniqueOrThrow({ where: { id }, include: { claim: true } });
  const times = async (id: string) => {
    const r = await read(id);
    return [r.pancakeInsertedAt, r.pancakeUpdatedAt, r.deliveredAt].map((x) => x!.toISOString());
  };
  const planFor = async (want: string[], to: 'utc' | 'legacy' = 'utc') => (await planPancakeTimeBackfill(prisma, to)).changes.filter((c) => want.includes(c.id));
  const RIGHT = ['2026-12-10T18:00:00.000Z', '2026-12-12T03:00:00.123Z', '2026-12-12T02:00:00.000Z'];
  const OLD = ['2026-12-10T11:00:00.000Z', '2026-12-11T20:00:00.123Z', '2026-12-11T19:00:00.000Z'];

  it('ghi đúng một lần kể cả hai lượt song song, chạy lại không cộng thêm, không đẩy updatedAt; hoàn tác trả đúng số cũ cả mốc cộng', async () => {
    const a = await oldOrder({ claim: true });
    const before = await read(a.id);
    const plan = await planFor([a.id]);
    expect(await times(a.id)).toEqual(OLD);
    const results = await Promise.all([writePancakeTimes(prisma, plan, 'apply'), writePancakeTimes(prisma, plan, 'apply')]);
    expect(results.map((r) => r.orders).sort()).toEqual([0, 1]);
    expect(await times(a.id)).toEqual(RIGHT);
    const after = await read(a.id);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.claim!.releaseAt!.toISOString()).toBe('2026-12-26T02:00:00.000Z');
    expect(await writePancakeTimes(prisma, plan, 'apply')).toEqual({ orders: 0, claims: 0 });
    expect(await planFor([a.id])).toEqual([]);

    expect(await writePancakeTimes(prisma, plan, 'undo')).toEqual({ orders: 1, claims: 1 });
    expect(await times(a.id)).toEqual(OLD);
    expect((await read(a.id)).claim!.releaseAt).toEqual(before.claim!.releaseAt);
  });

  it('mốc giao từ đồng hồ máy chủ giữ nguyên, hai cột kia vẫn sửa', async () => {
    const clock = new Date('2026-12-12T02:05:00.777Z');
    const a = await oldOrder({ serverClock: clock });
    await writePancakeTimes(prisma, await planFor([a.id]), 'apply');
    expect(await times(a.id)).toEqual([RIGHT[0], RIGHT[1], clock.toISOString()]);
  });

  it('API mới lên trước: bản tin tới giữa lúc lập kế hoạch và lúc ghi được nhận, script không dời thêm; bản cũ tới sau bị bỏ', async () => {
    const a = await oldOrder();
    const plan = await planFor([a.id]);
    const send = (updated_at: string) => ingestExternalOrder(prisma, payload(a.code, { updated_at }), MAP);
    expect((await send('2026-12-12T03:10:00')).result).toBe('STORED');
    const now = await times(a.id);
    expect(now).toEqual([RIGHT[0], '2026-12-12T03:10:00.000Z', RIGHT[2]]);
    expect(await writePancakeTimes(prisma, plan, 'apply')).toEqual({ orders: 0, claims: 0 });
    expect(await planFor([a.id])).toEqual([]);
    expect(await times(a.id)).toEqual(now);
    expect((await send('2026-12-12T03:05:00')).result).toBe('STALE');
  });

  it('sau khi chạy script: bản tin kế tiếp của Pancake được nhận, không bị coi là cũ', async () => {
    const a = await oldOrder();
    await writePancakeTimes(prisma, await planFor([a.id]), 'apply');
    expect((await ingestExternalOrder(prisma, payload(a.code, { status: 4, updated_at: '2026-12-12T03:00:01' }), MAP)).result).toBe('STORED');
    expect((await read(a.id)).status).toBe('RETURNING');
  });

  it('kế hoạch lùi bản gồm cả đơn API mới vừa ghi mà tệp hoàn tác không có', async () => {
    const code = `PT${randCode(12)}`;
    await ingestExternalOrder(prisma, payload(code), MAP);
    const row = await prisma.externalOrder.findUniqueOrThrow({ where: { pancakeOrderId: code } });
    ids.push(row.id);
    expect(await times(row.id)).toEqual(RIGHT);
    expect(await writePancakeTimes(prisma, await planFor([row.id], 'legacy'), 'apply')).toEqual({ orders: 1, claims: 0 });
    expect(await times(row.id)).toEqual(OLD);
  });
});
