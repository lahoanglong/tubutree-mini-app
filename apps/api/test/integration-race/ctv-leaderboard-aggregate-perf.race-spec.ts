import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient, type CommissionStatus, type OrderStatus, type PaymentMethod, type PaymentStatus } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { countPurchases, deliveredCommissionWhere, monthOf, type RankCandidate } from '../../src/modules/affiliate/ctv-leaderboard';
import { candidatesSql, queryCandidates } from '../../src/modules/affiliate/ctv-leaderboard.sql';
import { CtvLeaderboardService } from '../../src/modules/affiliate/ctv-leaderboard.service';
import { createUser, deleteItData } from './helpers';

/**
 * Số đo bảng xếp hạng CTV: đọc hết hoa hồng rồi gộp trong Node (cũ) so với gộp bằng SQL (mới), cùng một tháng 30.000 hoa hồng của 2.000 CTV
 * trên Postgres thật. Hai kịch bản: A) bảng chỉ có tháng này (planner quét tuần tự cả bảng); B) thêm lịch sử của các tháng trước để tháng này
 * chỉ còn vài phần trăm bảng, như PROD (planner dùng chỉ mục [status, lockedAt]). In bảng số và kế hoạch EXPLAIN ra stdout; kiểm hai bên ra
 * đúng cùng kết quả. Không đặt ngưỡng thời gian (máy chung, số đo dao động); chỉ đẳng thức kết quả là điều kiện đạt.
 * Nạp 300.000 dòng nên chỉ chạy khi đặt RUN_PERF=1 (không chạy trong CI race của mọi PR); đẳng thức đã có ctv-leaderboard-sql.race-spec.ts.
 */
const N_CTV = 2000;
const N_COMMISSIONS = 30_000;
const RUNS = 5;
const HISTORY_COPIES = 10;
const NOW = new Date('2034-02-15T05:00:00Z');
const TAG = `ctvlbperf-${randomUUID().slice(0, 8)}`;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const byUser = (rows: readonly RankCandidate[]) => [...rows].sort((a, b) => (a.userId < b.userId ? -1 : 1));
const out = (s: string) => process.stdout.write(`${s}\n`);

(process.env.RUN_PERF ? describe : describe.skip)('CTV leaderboard: gộp SQL so với đọc hết rồi gộp trong Node (real Postgres)', () => {
  let prisma: PrismaService;
  let probe: PrismaClient<Prisma.PrismaClientOptions, 'query'>;
  let statements = 0;
  const userIds: string[] = [];
  const month = monthOf('current', NOW);

  const seedData = async () => {
    const rnd = mulberry32(8102);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const ctvIds: string[] = [];
    for (let from = 0; from < N_CTV; from += 1000) {
      const data = Array.from({ length: Math.min(1000, N_CTV - from) }, (_, i) => ({
        referralCode: `${TAG}${String(from + i).padStart(5, '0')}`.toUpperCase(),
        fullName: `${TAG} ctv ${from + i}`,
        role: 'AFFILIATE' as const,
      }));
      await prisma.user.createMany({ data });
    }
    const created = await prisma.user.findMany({ where: { fullName: { startsWith: `${TAG} ctv` } }, select: { id: true } });
    for (const u of created) ctvIds.push(u.id);
    const buyer = await createUser(prisma, { fullName: `${TAG} buyer` });
    userIds.push(buyer.id, ...ctvIds);

    const monthMs = month.end.getTime() - month.start.getTime();
    const orders: Prisma.OrderCreateManyInput[] = [];
    const commissions: Prisma.CommissionCreateManyInput[] = [];
    let n = 0;
    let groups = 0;
    while (commissions.length < N_COMMISSIONS) {
      const affiliateUserId = ctvIds[Math.floor(N_CTV * rnd() ** 2)]!;
      const grouped = rnd() < 0.12;
      const parts = grouped ? 2 + Math.floor(rnd() * 2) : 1;
      const checkoutGroup = grouped ? `${TAG}-grp-${groups++}` : null;
      const guest = rnd() < 0.12;
      for (let j = 0; j < parts && commissions.length < N_COMMISSIONS; j++, n++) {
        const roll = rnd();
        const orderStatus: OrderStatus = roll < 0.9 ? 'DELIVERED' : roll < 0.95 ? 'RETURNED' : roll < 0.98 ? 'CANCELLED' : 'CONFIRMED';
        const cRoll = rnd();
        const status: CommissionStatus =
          orderStatus === 'CONFIRMED' ? 'PENDING'
          : orderStatus === 'CANCELLED' ? 'REJECTED'
          : cRoll < 0.45 ? 'APPROVED'
          : cRoll < 0.65 ? 'PAID'
          : cRoll < 0.9 ? 'LOCKED'
          : cRoll < 0.95 ? 'REJECTED'
          : 'PENDING';
        const total = Math.round((20_000 + 380_000 * rnd() ** 1.5) / 1000) * 1000;
        const paymentMethod: PaymentMethod = guest ? pick(['COD', 'BANK_TRANSFER', 'VNPAY', 'ZALOPAY'] as const) : 'COD';
        const paymentStatus: PaymentStatus = guest ? pick(['UNPAID', 'UNPAID', 'PAID', 'PAID', 'FAILED', 'REFUNDED'] as const) : 'UNPAID';
        const inMonth = rnd() < 0.94;
        const lockedAt = status === 'PENDING' ? null : new Date(inMonth ? month.start.getTime() + Math.floor(rnd() * monthMs) : month.start.getTime() + (rnd() < 0.5 ? -1 : 1) * Math.floor((0.2 + rnd()) * monthMs));
        const id = `${TAG}-o${n}`;
        orders.push({
          id,
          code: `${TAG}${n}`,
          type: 'RETAIL',
          status: orderStatus,
          subtotal: total,
          total,
          paymentMethod,
          paymentStatus,
          shippingAddress: { recipient: 'Khach IT', phone: '0900000000', street: '1 Duong IT', ward: 'Phuong IT', district: '', province: 'Ha Noi' },
          userId: buyer.id,
          checkoutGroup,
          guestPhone: guest ? `09${String(10_000_000 + n).slice(-8)}` : null,
          ...(orderStatus === 'DELIVERED' ? { deliveredEffectsAt: lockedAt ?? new Date() } : {}),
          ...(orderStatus === 'RETURNED' || orderStatus === 'CANCELLED' ? { reversalEffectsAt: new Date() } : {}),
        });
        commissions.push({
          affiliateUserId,
          orderId: id,
          orderTotal: total,
          commissionableTotal: total,
          rate: 10,
          amount: rnd() < 0.02 ? 0 : Math.round(total / 10),
          status,
          lockedAt,
        });
      }
    }
    for (let i = 0; i < orders.length; i += 2000) await prisma.order.createMany({ data: orders.slice(i, i + 2000) });
    for (let i = 0; i < commissions.length; i += 2000) await prisma.commission.createMany({ data: commissions.slice(i, i + 2000) });
    await prisma.$executeRaw`ANALYZE "commissions"`;
    await prisma.$executeRaw`ANALYZE "orders"`;
  };

  /** Mỗi hoa hồng giao trong tháng được chép HISTORY_COPIES lần về các tháng trước (45, 90... ngày), gán cho CTV khác trên cùng đơn. */
  const seedHistory = async () => {
    const likeCtv = `${TAG} ctv%`;
    return prisma.$executeRaw`
      WITH ctv AS (
        SELECT "id", row_number() OVER (ORDER BY "id") - 1 AS rn FROM "users" WHERE "fullName" LIKE ${likeCtv}
      ), src AS (
        SELECT c.*, ctv.rn FROM "commissions" c JOIN ctv ON ctv."id" = c."affiliateUserId"
        WHERE c."lockedAt" >= ${month.start.toISOString()}::timestamp AND c."lockedAt" < ${month.end.toISOString()}::timestamp
      )
      INSERT INTO "commissions" ("id", "affiliateUserId", "orderId", "orderTotal", "commissionableTotal", "rate", "amount", "status", "lockedAt")
      SELECT gen_random_uuid()::text, other."id", src."orderId", src."orderTotal", src."commissionableTotal", src."rate", src."amount", 'APPROVED',
             src."lockedAt" - (k * interval '45 days')
      FROM src
      CROSS JOIN generate_series(1, ${HISTORY_COPIES}) AS k
      JOIN ctv other ON other.rn = (src.rn + k) % ${N_CTV}`;
  };

  const oldPath = async () => {
    const rows = await probe.commission.findMany({
      where: deliveredCommissionWhere(month),
      select: { affiliateUserId: true, orderId: true, lockedAt: true, commissionableTotal: true, order: { select: { checkoutGroup: true } } },
    });
    const candidates = countPurchases(
      rows.map((c) => ({
        affiliateUserId: c.affiliateUserId,
        orderId: c.orderId,
        checkoutGroup: c.order.checkoutGroup,
        lockedAt: c.lockedAt,
        commissionableTotal: c.commissionableTotal,
      })),
    );
    return { candidates, commissionRows: rows.length, orderRows: new Set(rows.map((r) => r.orderId)).size };
  };

  const timed = async <T>(fn: () => Promise<T>) => {
    const before = statements;
    const t0 = performance.now();
    const value = await fn();
    return { value, ms: performance.now() - t0, queries: statements - before };
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    probe = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } }, log: [{ emit: 'event', level: 'query' }] });
    probe.$on('query', () => {
      statements += 1;
    });
    await probe.$connect();
    const t0 = performance.now();
    await seedData();
    out(`[w81-02] seed: ${N_CTV} CTV, ${N_COMMISSIONS} commissions, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }, 240_000);

  afterAll(async () => {
    await deleteItData(prisma, { userIds });
    await probe?.$disconnect();
    await prisma.$disconnect();
  }, 240_000);

  const scenario = async (label: string) => {
    await oldPath();
    await queryCandidates(probe, month);

    const oldRuns = [] as Awaited<ReturnType<typeof timed<Awaited<ReturnType<typeof oldPath>>>>>[];
    for (let i = 0; i < RUNS; i++) oldRuns.push(await timed(oldPath));
    const newRuns = [] as Awaited<ReturnType<typeof timed<RankCandidate[]>>>[];
    for (let i = 0; i < RUNS; i++) newRuns.push(await timed(() => queryCandidates(probe, month)));

    const oldResult = oldRuns[0]!.value;
    const newResult = newRuns[0]!.value;
    expect(byUser(newResult)).toEqual(byUser(oldResult.candidates));
    for (const r of oldRuns) expect(byUser(r.value.candidates)).toEqual(byUser(oldResult.candidates));
    for (const r of newRuns) expect(byUser(r.value)).toEqual(byUser(newResult));
    expect(oldResult.commissionRows).toBeGreaterThan(15_000);
    expect(newResult.length).toBeGreaterThan(500);

    const svc = new CtvLeaderboardService(probe as unknown as PrismaService);
    const viewer = userIds[1]!;
    await svc.get(viewer, 'current', NOW);
    const svcRuns = [] as number[];
    for (let i = 0; i < RUNS; i++) svcRuns.push((await timed(() => svc.get(viewer, 'current', NOW))).ms);

    const [tableRows] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "commissions" WHERE "affiliateUserId" = ANY(${userIds}::text[])`;
    const fmt = (xs: number[]) => `${median(xs).toFixed(1)} ms (runs: ${xs.map((x) => x.toFixed(0)).join(', ')})`;
    const tag = `[w81-02 ${label}]`;
    out(`${tag} commissions in table (this test): ${Number(tableRows?.n)}; ${N_CTV} CTV; month ${month.key} has ${oldResult.commissionRows} rows matching the filter; ${newResult.length} candidates`);
    out(`${tag} OLD findMany + countPurchases: median ${fmt(oldRuns.map((r) => r.ms))}; rows read into Node: ${oldResult.commissionRows} commissions + ${oldResult.orderRows} order rows; statements: ${oldRuns[0]!.queries}`);
    out(`${tag} NEW SQL aggregation:           median ${fmt(newRuns.map((r) => r.ms))}; rows read into Node: ${newResult.length}; statements: ${newRuns[0]!.queries}`);
    out(`${tag} NEW service.get end-to-end (SQL + users lookup + rank): median ${fmt(svcRuns)}`);

    const plan = await prisma.$queryRaw<{ 'QUERY PLAN': string }[]>(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS) ${candidatesSql(month)}`);
    out(`${tag} EXPLAIN (ANALYZE, BUFFERS):`);
    for (const line of plan.map((p) => p['QUERY PLAN'])) out(`${tag}   ${line}`);
  };

  it('cũ và mới ra cùng kết quả; in số đo (trung vị 5 lần) và kế hoạch EXPLAIN, không rồi có lịch sử các tháng trước', async () => {
    await scenario('A: table = this month');
    const t0 = performance.now();
    const copied = await seedHistory();
    await prisma.$executeRaw`ANALYZE "commissions"`;
    out(`[w81-02] history: +${copied} commissions in earlier months, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    await scenario('B: with history');
  }, 240_000);
});
