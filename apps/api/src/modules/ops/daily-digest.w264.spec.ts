import { Logger } from '@nestjs/common';
import { RunLease } from '../../common/cron-leader/run-lease';
import { digestDayFor, digestDayRange } from './daily-digest';
import { DailyDigestService, DIGEST_STATE_KEY } from './daily-digest.service';

/**
 * W264: bản tin 08:00 VN gửi chủ shop tóm tắt "hôm qua theo giờ VN". Sale 12.12 = [00:00 VN 12/12, 00:00 VN 13/12) = [2026-12-11T17:00Z, 2026-12-12T17:00Z),
 * bản tin của ngày đó gửi 08:00 VN ngày 13/12 (2026-12-13T01:00Z). Khoá ngày dùng ngày VN, không dùng ngày UTC hay giờ máy.
 */
describe('W264 digestDayFor / digestDayRange', () => {
  it.each([
    ['23:59:59.999 VN 11/12 vẫn là ngày 11/12 → tóm tắt ngày 10/12', '2026-12-11T16:59:59.999Z', '2026-12-10'],
    ['00:00:00.000 VN 12/12 → tóm tắt ngày 11/12', '2026-12-11T17:00:00.000Z', '2026-12-11'],
    ['08:00 VN 12/12 → tóm tắt ngày 11/12', '2026-12-12T01:00:00.000Z', '2026-12-11'],
    ['23:59:59.999 VN 12/12 → tóm tắt ngày 11/12', '2026-12-12T16:59:59.999Z', '2026-12-11'],
    ['00:00:00.000 VN 13/12 → tóm tắt ngày 12/12 (ngày sale)', '2026-12-12T17:00:00.000Z', '2026-12-12'],
    ['08:00 VN 13/12 → tóm tắt ngày 12/12 (ngày sale)', '2026-12-13T01:00:00.000Z', '2026-12-12'],
    ['10:30 VN 13/12 (lượt gửi bù cuối) → ngày 12/12', '2026-12-13T03:30:00.000Z', '2026-12-12'],
  ])('%s', (_label, now, day) => {
    expect(digestDayFor(new Date(now))).toBe(day);
  });

  it('khoảng của ngày sale 2026-12-12 là [2026-12-11T17:00Z, 2026-12-12T17:00Z), đúng 24 giờ', () => {
    const { start, end } = digestDayRange('2026-12-12');
    expect(start.toISOString()).toBe('2026-12-11T17:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-12T17:00:00.000Z');
  });
});

function setup() {
  const rows = new Map<string, { detail?: unknown; lastOkAt?: Date }>();
  const prisma = {
    opsHealthState: {
      findUnique: jest.fn(async ({ where }: { where: { key: string } }) => rows.get(where.key) ?? null),
      upsert: jest.fn(async ({ where, create, update }: { where: { key: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        rows.set(where.key, { ...(rows.get(where.key) ?? create), ...update });
      }),
    },
    $queryRaw: jest.fn(async () => []),
    order: { aggregate: jest.fn(async () => ({ _count: { _all: 0 }, _sum: { total: null } })), findMany: jest.fn(async () => []) },
    variation: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
  };
  const email = { isReady: () => true, blockLifted: async () => true, sendDigest: jest.fn(async (_digest: unknown) => 'SENT' as const) };
  const counter = { countForDay: jest.fn(async () => 0) };
  jest.spyOn(RunLease, 'tryAcquire').mockResolvedValue({ release: jest.fn(async () => undefined) } as unknown as RunLease);
  const svc = new DailyDigestService(prisma as never, email as never, counter as never, { get: async (_key: string, fallback: unknown) => fallback } as never);
  return { svc, prisma, email, counter, rows };
}

describe('W264 DailyDigestService.run quanh 12/12', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('08:00 VN ngày 13/12: bản tin của ngày 12/12, truy vấn đơn lấy đúng [0h VN 12/12, 0h VN 13/12), bộ đếm lỗi 5xx theo khoá 2026-12-12', async () => {
    const { svc, prisma, email, counter } = setup();
    await expect(svc.run(new Date('2026-12-13T01:00:00.000Z'))).resolves.toBe('SENT');
    expect(email.sendDigest.mock.calls[0]![0]).toMatchObject({ day: '2026-12-12' });
    expect(counter.countForDay).toHaveBeenCalledWith('2026-12-12');
    const ordersSql = (prisma.$queryRaw as jest.Mock).mock.calls[0]![0] as { values: unknown[] };
    expect(ordersSql.values).toEqual(expect.arrayContaining(['2026-12-11T17:00:00.000Z', '2026-12-12T17:00:00.000Z']));
  });

  it('nửa đêm giữa hai bản tin: bản tin ngày 11/12 gửi lúc 08:00 VN 12/12 không chặn bản tin ngày 12/12 lúc 08:00 VN 13/12; lượt bù 08:30 cùng ngày thì chặn', async () => {
    const { svc, email, rows } = setup();
    await expect(svc.run(new Date('2026-12-12T01:00:00.000Z'))).resolves.toBe('SENT');
    expect(rows.get(DIGEST_STATE_KEY)).toMatchObject({ detail: { day: '2026-12-11' } });
    await expect(svc.run(new Date('2026-12-12T01:30:00.000Z'))).resolves.toBe('ALREADY_SENT');
    await expect(svc.run(new Date('2026-12-13T01:00:00.000Z'))).resolves.toBe('SENT');
    expect(rows.get(DIGEST_STATE_KEY)).toMatchObject({ detail: { day: '2026-12-12' } });
    expect(email.sendDigest).toHaveBeenCalledTimes(2);
  });
});
