import type { Prisma } from '@prisma/client';
import { computePointExpiry, LoyaltyExpiryService, nextPointExpiry, type PointExpiryTxn } from './loyalty-expiry.service';
import { LoyaltyService } from './loyalty.service';
import { TierDropNoticeService } from './tier-drop-notice.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

/**
 * W264: điểm Xanh hết hạn quanh 00:00 VN của Sale 12.12. Mốc: 00:00 VN 12/12 = 2026-12-11T17:00:00Z, 00:00 VN 13/12 = 2026-12-12T17:00:00Z.
 * Cron trừ điểm chạy 01:00 VN, cron nhắc 08:00 VN. Lô hết hạn lúc `expiresAt`: bị trừ ở lượt 01:00 VN đầu tiên có `expiresAt <= now`.
 * Máy test chạy TZ=UTC giống PROD.
 */
const END_11 = '2026-12-11T16:59:59.999Z'; // 23:59:59.999 VN 11/12
const START_12 = '2026-12-11T17:00:00.000Z'; // 00:00:00.000 VN 12/12
const END_12 = '2026-12-12T16:59:59.999Z'; // 23:59:59.999 VN 12/12
const START_13 = '2026-12-12T17:00:00.000Z'; // 00:00:00.000 VN 13/12
const CRON_EXPIRE_12 = '2026-12-11T18:00:00.000Z'; // 01:00 VN 12/12
const CRON_EXPIRE_13 = '2026-12-12T18:00:00.000Z'; // 01:00 VN 13/12

const lot = (id: string, delta: number, expiresAt: string | null, createdAt = '2025-12-01T03:00:00.000Z'): PointExpiryTxn => ({
  id,
  delta,
  createdAt: new Date(createdAt),
  expiresAt: expiresAt ? new Date(expiresAt) : null,
});

describe('W264 computePointExpiry / nextPointExpiry: cận 23:59:59.999 và 00:00:00.000 VN', () => {
  const ledger = [lot('end12', 100, END_12), lot('start13', 70, START_13)];

  it('đúng tại expiresAt thì đã hết hạn (<=), sớm 1ms thì chưa', () => {
    expect(computePointExpiry(ledger, new Date('2026-12-12T16:59:59.998Z'), 0).expiredNow).toBe(0);
    expect(computePointExpiry(ledger, new Date(END_12), 0).expiredNow).toBe(100);
    expect(computePointExpiry(ledger, new Date('2026-12-12T17:00:00.000Z'), 0).expiredNow).toBe(170);
  });

  it('cron 01:00 VN ngày 12/12: lô hết hạn cuối ngày 12/12 còn nguyên; cron 01:00 VN ngày 13/12: cả hai lô bị trừ', () => {
    expect(computePointExpiry(ledger, new Date(CRON_EXPIRE_12), 0).expiredNow).toBe(0);
    expect(computePointExpiry(ledger, new Date(CRON_EXPIRE_13), 0).expiredNow).toBe(170);
  });

  it('nextPointExpiry: 23:59:59.999 VN ngày 12/12 và 00:00:00.000 VN ngày 13/12 là hai ngày hết hạn khác nhau, không gộp', () => {
    const r = nextPointExpiry(ledger, new Date(CRON_EXPIRE_12));
    expect(r).toEqual({ amount: 100, expiresAt: new Date(END_12) });
  });

  it('nextPointExpiry: hai lô cùng ngày VN 12/12 (00:00:00.000 và 23:59:59.999) gộp một', () => {
    const r = nextPointExpiry([lot('a', 10, START_12), lot('b', 20, END_12), lot('c', 5, START_13)], new Date('2026-12-05T01:00:00.000Z'));
    expect(r).toEqual({ amount: 30, expiresAt: new Date(START_12) });
  });
});

const config = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
const FAKE = { doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] as Array<'nextTick' | 'setImmediate' | 'queueMicrotask'> };

/**
 * DB giả: sổ điểm theo user (lô STANDARD), ứng viên lọc theo cửa sổ (gt, lte] của SQL, dòng POINTS_EXPIRED ghi vào sổ với createdAt = giờ hệ thống,
 * nên nhiều lượt cron nối nhau có nghĩa (chạy lại không trừ đôi).
 */
function makeExpireSim(ledger: Record<string, PointExpiryTxn[]>, opts: { lastSuccessAt?: () => Date | null; sentLogs?: Date[] } = {}) {
  const decrements: { userId: string; amount: number }[] = [];
  const sent: { userId: string; vars: Record<string, string> }[] = [];
  const queryRaw = jest.fn(async (q: Prisma.Sql) => {
    if (!q.sql.includes("'STANDARD'")) return [];
    const dates = q.values.filter((v): v is Date => v instanceof Date);
    const [gt, lte] = dates.length === 2 ? dates : [undefined, dates[0]!];
    return Object.entries(ledger)
      .filter(([, txns]) => txns.some((t) => t.delta > 0 && t.expiresAt && (!gt || t.expiresAt > gt) && t.expiresAt <= lte))
      .map(([userId]) => ({ userId }))
      .sort((a, b) => a.userId.localeCompare(b.userId));
  });
  const findMany = jest.fn(async (args: { where: { userId: string; lot: string } }) =>
    args.where.lot === 'STANDARD' ? (ledger[args.where.userId] ?? []).map((t) => ({ ...t })) : [],
  );
  const txObj = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    pointsTransaction: {
      findMany,
      create: jest.fn(async (args: { data: { userId: string; delta: number; reason: string } }) => {
        const rows = (ledger[args.data.userId] ??= []);
        rows.push({ id: `exp${rows.length}`, delta: args.data.delta, createdAt: new Date(), expiresAt: null, reason: args.data.reason });
        decrements.push({ userId: args.data.userId, amount: -args.data.delta });
        return {};
      }),
    },
  };
  const prisma = {
    pointsTransaction: { findMany },
    cronRun: { findUnique: jest.fn(async () => (opts.lastSuccessAt?.() ? { lastSuccessAt: opts.lastSuccessAt() } : null)) },
    notificationLog: {
      findFirst: jest.fn(async (args: { where: { sentAt: { gte: Date } } }) => ((opts.sentLogs ?? []).some((d) => d >= args.where.sentAt.gte) ? { id: 'log' } : null)),
    },
    user: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue({ mergedIntoId: null }) },
    $queryRaw: queryRaw,
    $transaction: jest.fn(async (cb: (t: typeof txObj) => Promise<unknown>) => cb(txObj)),
  } as unknown as PrismaService;
  const notifySafe = jest.fn(async (userId: string, _code: string, vars: Record<string, string>) => {
    sent.push({ userId, vars });
    return true;
  });
  const svc = new LoyaltyExpiryService(prisma, config, { notify: notifySafe, notifySafe } as unknown as NotificationsService);
  return { svc, decrements, sent, queryRaw };
}

beforeEach(() => {
  jest.useFakeTimers(FAKE);
});
afterEach(() => {
  jest.useRealTimers();
});

describe('W264 LoyaltyExpiryService.expirePoints (01:00 VN)', () => {
  const ledger = () => ({
    u3: [lot('l3', 40, END_11)],
    u4: [lot('l4', 5, CRON_EXPIRE_12)],
    u5: [lot('l5', 9, '2026-12-11T18:00:00.001Z')],
    u1: [lot('l1', 100, END_12)],
    u2: [lot('l2', 70, START_13)],
  });

  it('01:00 VN ngày 12/12: chỉ lô đã quá hạn (<= now) bị trừ; lô hết hạn cuối ngày 12/12 (23:59:59.999 VN) còn nguyên suốt ngày bán', async () => {
    const { svc, decrements } = makeExpireSim(ledger(), { lastSuccessAt: () => new Date('2026-12-10T18:00:04.000Z') });
    jest.setSystemTime(new Date(CRON_EXPIRE_12));
    await svc.expirePoints();
    expect(decrements).toEqual([
      { userId: 'u3', amount: 40 },
      { userId: 'u4', amount: 5 },
    ]);
  });

  it('01:00 VN ngày 13/12: lô 23:59:59.999 VN ngày 12/12 và lô 00:00:00.000 VN ngày 13/12 cùng bị trừ (cả hai <= now)', async () => {
    const { u1, u2, u5 } = ledger();
    const { svc, decrements } = makeExpireSim({ u1, u2, u5 }, { lastSuccessAt: () => new Date('2026-12-11T18:00:04.000Z') });
    jest.setSystemTime(new Date(CRON_EXPIRE_13));
    await svc.expirePoints();
    expect(decrements.map((d) => d.userId).sort()).toEqual(['u1', 'u2', 'u5']);
    expect(decrements.find((d) => d.userId === 'u1')!.amount).toBe(100);
    expect(decrements.find((d) => d.userId === 'u2')!.amount).toBe(70);
  });

  it('hai đêm liên tiếp + chạy lại trong đêm: mỗi lô trừ đúng một lần, không đêm nào bị bỏ sót hay trừ đôi', async () => {
    let lastOk: Date | null = new Date('2026-12-10T18:00:04.000Z');
    const { svc, decrements } = makeExpireSim(ledger(), { lastSuccessAt: () => lastOk });
    jest.setSystemTime(new Date(CRON_EXPIRE_12));
    await svc.expirePoints();
    jest.setSystemTime(new Date('2026-12-11T18:00:30.000Z'));
    await svc.expirePoints();
    lastOk = new Date('2026-12-11T18:00:04.000Z');
    jest.setSystemTime(new Date(CRON_EXPIRE_13));
    await svc.expirePoints();
    jest.setSystemTime(new Date('2026-12-12T18:00:30.000Z'));
    await svc.expirePoints();
    const total = decrements.reduce<Record<string, number>>((acc, d) => ({ ...acc, [d.userId]: (acc[d.userId] ?? 0) + d.amount }), {});
    expect(total).toEqual({ u3: 40, u4: 5, u5: 9, u1: 100, u2: 70 });
    expect(decrements).toHaveLength(5);
  });
});

describe('W264 LoyaltyExpiryService.remindExpiringPoints (08:00 VN, cửa sổ tới hết ngày VN thứ 7)', () => {
  const ledger = () => ({
    u1: [lot('end12', 100, END_12)],
    u2: [lot('start13', 70, START_13)],
  });

  it('08:00 VN ngày 05/12: cửa sổ tới 23:59:59.999 VN ngày 12/12 gồm lô END_12 (ghi ngày 12/12/2026), loại lô 00:00:00.000 ngày 13/12', async () => {
    const { svc, sent, queryRaw } = makeExpireSim(ledger());
    jest.setSystemTime(new Date('2026-12-05T01:00:00.000Z'));
    await svc.remindExpiringPoints();
    const dates = (queryRaw.mock.calls[0]![0] as Prisma.Sql).values.filter((v): v is Date => v instanceof Date);
    expect(dates).toEqual([new Date('2026-12-05T01:00:00.000Z'), new Date(END_12)]);
    expect(sent).toEqual([{ userId: 'u1', vars: { points: '100', days: '7', date: '12/12/2026' } }]);
  });

  it('08:00 VN ngày 06/12: cửa sổ dịch tới hết ngày 13/12, lô 00:00:00.000 ngày 13/12 được nhắc với ngày 13/12/2026', async () => {
    const { svc, sent } = makeExpireSim(ledger());
    jest.setSystemTime(new Date('2026-12-06T01:00:00.000Z'));
    await svc.remindExpiringPoints();
    expect(sent.map((s) => s.userId).sort()).toEqual(['u1', 'u2']);
    expect(sent.find((s) => s.userId === 'u2')!.vars.date).toBe('13/12/2026');
  });

  it('nhắc cách tuần theo ngày VN: tin gửi 08:00:05 VN ngày 05/12 chặn tới hết 11/12, ngày 12/12 08:00 gửi lại', async () => {
    const sentAt = new Date('2026-12-05T01:00:05.000Z');
    const day = async (iso: string) => {
      const { svc, sent } = makeExpireSim({ u1: [lot('x', 40, '2026-12-14T10:00:00.000Z')] }, { sentLogs: [sentAt] });
      jest.setSystemTime(new Date(iso));
      await svc.remindExpiringPoints();
      return sent.length;
    };
    expect(await day('2026-12-11T01:00:00.000Z')).toBe(0); // ngày thứ 6
    expect(await day('2026-12-11T16:59:59.000Z')).toBe(0); // 23:59:59 VN ngày 11/12
    expect(await day('2026-12-12T01:00:00.000Z')).toBe(1); // ngày thứ 7 (12/12)
  });
});

describe('W264 TierDropNoticeService (03:45 VN ngày 12/12): hạn giữ hạng theo ngày lịch VN', () => {
  const NOW = new Date('2026-12-11T20:45:00.000Z'); // 03:45 VN 12/12
  const TIER = { id: 't2', name: 'Lộc Biếc', minSpending: 1_000_000, minPoints: 0 };

  function build(users: { id: string; tierGraceUntil: Date }[]) {
    const rows = new Map(users.map((u) => [u.id, { ...u, tierDropNoticeFor: null as Date | null, tier: TIER }]));
    const findMany = jest.fn(async ({ where }: { where: { tierGraceUntil: { gt: Date; lt: Date } } }) =>
      [...rows.values()].filter((u) => u.tierGraceUntil > where.tierGraceUntil.gt && u.tierGraceUntil < where.tierGraceUntil.lt).map((u) => ({ ...u })),
    );
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new TierDropNoticeService(
      { user: { findMany, updateMany } } as never,
      { get: jest.fn(async (_k: string, d: unknown) => d) } as never,
      { tierKeepGap: jest.fn().mockResolvedValue({ spendingToKeep: 100_000, pointsToKeep: 0 }) } as never,
      { notify } as never,
    );
    return { svc, notify, findMany };
  }

  it('cận trên: hạn 23:59:59.999 VN ngày 26/12 (= 12/12 + 14 ngày) được báo, 00:00:00.000 VN ngày 27/12 chưa', async () => {
    const { svc, notify, findMany } = build([
      { id: 'in', tierGraceUntil: new Date('2026-12-26T16:59:59.999Z') },
      { id: 'out', tierGraceUntil: new Date('2026-12-26T17:00:00.000Z') },
    ]);
    await svc.sendNotices(NOW);
    expect(findMany.mock.calls[0]![0].where.tierGraceUntil.lt.toISOString()).toBe('2026-12-26T17:00:00.000Z');
    expect(notify.mock.calls.map((c) => c[0])).toEqual(['in']);
    expect(notify.mock.calls[0]![2]).toMatchObject({ date: '26/12/2026' });
  });

  it('ghi ngày hạn theo lịch VN: hạn 00:30 VN ngày 20/12 (= 2026-12-19T17:30Z) in là 20/12/2026, không phải 19/12', async () => {
    const { svc, notify } = build([{ id: 'u', tierGraceUntil: new Date('2026-12-19T17:30:00.000Z') }]);
    await svc.sendNotices(NOW);
    expect(notify.mock.calls[0]![2]).toMatchObject({ date: '20/12/2026' });
  });
});

describe('W264 LoyaltyService.tierKeepGap: mốc tính lại hạng 03:15 VN đầu tiên không sớm hơn hạn giữ hạng', () => {
  const since = async (until: string): Promise<string> => {
    const svc = new LoyaltyService({} as PrismaService, config);
    const spend = jest.spyOn(svc as never, 'spending12m' as never).mockResolvedValue({ spent12m: 0, partialReturns: new Map() } as never);
    jest.spyOn(svc as never, 'tierPoints' as never).mockResolvedValue(0 as never);
    await svc.tierKeepGap('u1', { minSpending: 1, minPoints: 0 }, new Date(until));
    return (spend.mock.calls[0] as unknown as [string, Date])[1].toISOString();
  };

  it('hạn đúng 03:15:00.000 VN ngày 27/12 (= 2026-12-26T20:15Z) → chính lượt 03:15 ngày đó, cửa sổ 12 tháng lùi từ đó', async () => {
    expect(await since('2026-12-26T20:15:00.000Z')).toBe('2025-12-26T20:15:00.000Z');
  });

  it('hạn trễ 1ms sau 03:15 VN → lượt 03:15 VN ngày kế', async () => {
    expect(await since('2026-12-26T20:15:00.001Z')).toBe('2025-12-27T20:15:00.000Z');
  });

  it('hạn 23:59:59.999 VN ngày 26/12 (= 2026-12-26T16:59:59.999Z) → lượt 03:15 VN ngày 27/12 (không phải ngày UTC 26)', async () => {
    expect(await since('2026-12-26T16:59:59.999Z')).toBe('2025-12-26T20:15:00.000Z');
  });

  it('hạn đúng 00:00 VN ngày 12/12 → lượt 03:15 VN cùng ngày 12/12', async () => {
    expect(await since(START_12)).toBe('2025-12-11T20:15:00.000Z');
  });
});
