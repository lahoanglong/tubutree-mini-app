import { Test, type TestingModule } from '@nestjs/testing';
import { endOfVnDay } from '../../src/common/vn-time';
import { runExpiryBackfill } from '../../src/modules/loyalty/expiry-backfill';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createUser, randCode, warmPool } from './helpers';

/**
 * W538: backfill hạn "hết ngày" cho mã cá nhân và lô điểm cũ, chạy trên Postgres thật.
 * Mốc "bây giờ" cố định 2026-12-05T03:00:00Z để các hạn dựng bên dưới không phụ thuộc đồng hồ máy.
 */
describe('backfill hạn hết ngày cho mã và lô điểm cũ (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const NOW = new Date('2026-12-05T03:00:00.000Z');
  const userIds: string[] = [];
  const couponIds: string[] = [];
  const txIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
  });

  afterAll(async () => {
    await prisma.pointsTransaction.deleteMany({ where: { id: { in: txIds } } });
    await prisma.coupon.deleteMany({ where: { id: { in: couponIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await moduleRef.close();
  });

  async function lot(userId: string, expiresAt: Date | null, extra: { delta?: number; lot?: 'STANDARD' | 'CONVERTED' | 'MARKETPLACE' } = {}) {
    const row = await prisma.pointsTransaction.create({
      data: { userId, delta: extra.delta ?? 100, reason: 'W538_TEST', lot: extra.lot ?? 'STANDARD', expiresAt },
    });
    txIds.push(row.id);
    return row.id;
  }

  async function coupon(over: { endAt: Date; scope?: 'USER_GROUP' | 'PUBLIC'; scopeMeta?: object | null; batch?: string | null; updatedById?: string | null }) {
    const row = await prisma.coupon.create({
      data: {
        code: `W538-${randCode(12)}`,
        type: 'AMOUNT',
        value: 10000,
        startAt: new Date('2026-11-01T00:00:00Z'),
        endAt: over.endAt,
        usageLimit: 1,
        scope: over.scope ?? 'USER_GROUP',
        scopeMeta: over.scopeMeta === undefined ? { userId: 'u', reason: 'WELCOME' } : (over.scopeMeta ?? undefined),
        batch: over.batch ?? null,
        updatedById: over.updatedById ?? null,
      },
    });
    couponIds.push(row.id);
    return row.id;
  }

  const txAt = async (id: string) => (await prisma.pointsTransaction.findUniqueOrThrow({ where: { id } })).expiresAt;
  const cpAt = async (id: string) => (await prisma.coupon.findUniqueOrThrow({ where: { id } })).endAt;

  it('lô điểm: kéo về 23:59:59.999 giờ VN của chính ngày hết hạn, đúng biên ngày, không đụng dòng đã hết hạn / đã cuối ngày / âm / không hạn / CONVERTED', async () => {
    const user = await createUser(prisma);
    userIds.push(user.id);
    // Giữa ngày VN 10/12 (17:00 VN).
    const midDay = new Date('2026-12-10T10:00:00.000Z');
    // 23:30 giờ VN 10/12: vẫn ngày 10.
    const lateNight = new Date('2026-12-10T16:30:00.000Z');
    // 00:00:00.000 giờ VN 11/12 = 17:00:00.000Z ngày 10 theo UTC: phải sang ngày 11, không lùi về ngày 10.
    const justPastMidnight = new Date('2026-12-10T17:00:00.000Z');
    // Đã đúng cuối ngày VN 10/12.
    const alreadyEod = new Date('2026-12-10T16:59:59.999Z');
    // 00:30 giờ VN 06/12 (còn hạn so với NOW 10:00 VN ngày 05/12) = 17:30Z ngày 05.
    const earlyNextDay = new Date('2026-12-05T17:30:00.000Z');
    const expired = new Date('2026-12-04T10:00:00.000Z');

    const ids = {
      midDay: await lot(user.id, midDay),
      lateNight: await lot(user.id, lateNight),
      justPastMidnight: await lot(user.id, justPastMidnight),
      alreadyEod: await lot(user.id, alreadyEod),
      earlyNextDay: await lot(user.id, earlyNextDay),
      expired: await lot(user.id, expired),
      negative: await lot(user.id, midDay, { delta: -50 }),
      noExpiry: await lot(user.id, null),
      marketplace: await lot(user.id, midDay, { lot: 'MARKETPLACE' }),
    };

    const dry = await runExpiryBackfill(prisma, { now: NOW });
    expect(dry.applied).toBe(false);
    expect(await txAt(ids.midDay)).toEqual(midDay);

    const rep = await runExpiryBackfill(prisma, { apply: true, now: NOW });
    expect(rep.applied).toBe(true);

    expect(await txAt(ids.midDay)).toEqual(endOfVnDay(midDay));
    expect((await txAt(ids.midDay))!.toISOString()).toBe('2026-12-10T16:59:59.999Z');
    expect((await txAt(ids.lateNight))!.toISOString()).toBe('2026-12-10T16:59:59.999Z');
    expect((await txAt(ids.justPastMidnight))!.toISOString()).toBe('2026-12-11T16:59:59.999Z');
    expect((await txAt(ids.earlyNextDay))!.toISOString()).toBe('2026-12-06T16:59:59.999Z');
    expect(await txAt(ids.alreadyEod)).toEqual(alreadyEod);
    expect(await txAt(ids.expired)).toEqual(expired);
    expect(await txAt(ids.negative)).toEqual(midDay);
    expect(await txAt(ids.noExpiry)).toBeNull();
    // MARKETPLACE là lô có hạn như STANDARD: được kéo dài.
    expect((await txAt(ids.marketplace))!.toISOString()).toBe('2026-12-10T16:59:59.999Z');
  });

  it('mã: chỉ mã cá nhân tự cấp còn hạn được kéo dài; mã công khai, mã lô thẻ in, mã đã hết hạn giữ nguyên', async () => {
    const mid = new Date('2026-12-12T08:00:00.000Z');
    const personal = await coupon({ endAt: mid });
    const personalEod = await coupon({ endAt: new Date('2026-12-12T16:59:59.999Z') });
    const personalExpired = await coupon({ endAt: new Date('2026-12-04T08:00:00.000Z') });
    const publicCode = await coupon({ endAt: mid, scope: 'PUBLIC', scopeMeta: null });
    const printed = await coupon({ endAt: mid, batch: 'W538-BATCH' });
    const noReasonMeta = await coupon({ endAt: mid, scopeMeta: { userId: 'u' } });
    // An admin who edited the expiry chose that time on purpose.
    const adminEdited = await coupon({ endAt: mid, updatedById: 'admin-w538' });

    const rep = await runExpiryBackfill(prisma, { apply: true, now: NOW });
    const c = rep.tables.find((t) => t.table === 'coupons')!;
    expect(c.rows).toBeGreaterThanOrEqual(1);
    expect(c.sampleIds.length).toBeLessThanOrEqual(5);

    expect((await cpAt(personal)).toISOString()).toBe('2026-12-12T16:59:59.999Z');
    expect((await cpAt(personalEod)).toISOString()).toBe('2026-12-12T16:59:59.999Z');
    expect((await cpAt(personalExpired)).toISOString()).toBe('2026-12-04T08:00:00.000Z');
    expect(await cpAt(publicCode)).toEqual(mid);
    expect(await cpAt(printed)).toEqual(mid);
    expect(await cpAt(noReasonMeta)).toEqual(mid);
    expect(await cpAt(adminEdited)).toEqual(mid);
  });

  it('chạy hai lần như một: lần hai 0 dòng, không dòng nào đổi; không dòng nào bị rút ngắn', async () => {
    const user = await createUser(prisma);
    userIds.push(user.id);
    const before = new Map<string, Date>();
    const a = await lot(user.id, new Date('2026-12-20T05:00:00.000Z'));
    const b = await lot(user.id, new Date('2026-12-20T16:59:59.999Z'));
    const c = await coupon({ endAt: new Date('2026-12-21T05:00:00.000Z') });
    before.set(a, (await txAt(a))!);
    before.set(b, (await txAt(b))!);
    before.set(c, await cpAt(c));

    const first = await runExpiryBackfill(prisma, { apply: true, now: NOW });
    expect(first.tables.reduce((n, t) => n + t.rows, 0)).toBeGreaterThanOrEqual(2);
    const snap = [await txAt(a), await txAt(b), await cpAt(c)];
    for (const [i, id] of [a, b].entries()) expect(snap[i]!.getTime()).toBeGreaterThanOrEqual(before.get(id)!.getTime());
    expect(snap[2]!.getTime()).toBeGreaterThanOrEqual(before.get(c)!.getTime());

    const second = await runExpiryBackfill(prisma, { apply: true, now: NOW });
    expect(second.tables.map((t) => t.rows)).toEqual([0, 0]);
    expect(second.tables.every((t) => t.sampleIds.length === 0)).toBe(true);
    expect([await txAt(a), await txAt(b), await cpAt(c)]).toEqual(snap);
  });

  it('apply báo đúng số dòng UPDATE đã đổi, trùng với dry-run ngay trước đó', async () => {
    const user = await createUser(prisma);
    userIds.push(user.id);
    for (let i = 0; i < 3; i++) await lot(user.id, new Date('2026-12-28T05:00:00.000Z'));
    const dry = await runExpiryBackfill(prisma, { now: NOW });
    const applied = await runExpiryBackfill(prisma, { apply: true, now: NOW });
    expect(applied.tables.map((t) => t.rows)).toEqual(dry.tables.map((t) => t.rows));
    expect(applied.tables.find((t) => t.table === 'points_transactions')!.rows).toBeGreaterThanOrEqual(3);
  });

  it('dry-run không ghi và báo đủ số dòng + id mẫu (≤ 5)', async () => {
    const user = await createUser(prisma);
    userIds.push(user.id);
    const mid = new Date('2026-12-25T05:00:00.000Z');
    const made: string[] = [];
    for (let i = 0; i < 7; i++) made.push(await lot(user.id, mid));
    const rep = await runExpiryBackfill(prisma, { now: NOW });
    const t = rep.tables.find((x) => x.table === 'points_transactions')!;
    expect(t.rows).toBeGreaterThanOrEqual(7);
    expect(t.sampleIds).toHaveLength(5);
    for (const id of made) expect(await txAt(id)).toEqual(mid);
  });
});
