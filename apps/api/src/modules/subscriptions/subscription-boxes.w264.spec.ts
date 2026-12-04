import { SubscriptionBoxesService } from './subscription-boxes.service';
import { resumeNextRunAt } from './subscription-box-rules';
import type { SubscriptionsService } from './subscriptions.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { PricingService } from '../pricing/pricing.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { WalletLedgerService } from '../wallet/wallet-ledger.service';
import type { NotificationsService } from '../notifications/notifications.service';

/**
 * W264: hộp định kỳ hẹn "12/12" (0h VN = 2026-12-11T17:00:00Z) phải ra đơn ở cron 03:00 VN ngày 12/12 (2026-12-11T20:00:00Z), đúng một đơn cho cả
 * hộp, không sớm/muộn một ngày. Máy test chạy TZ=UTC giống PROD.
 */
const D11 = '2026-12-10T17:00:00.000Z';
const D12 = '2026-12-11T17:00:00.000Z';
const D13 = '2026-12-12T17:00:00.000Z';
const CRON_11 = '2026-12-10T20:00:00.000Z';
const CRON_12 = '2026-12-11T20:00:00.000Z';
const CRON_13 = '2026-12-12T20:00:00.000Z';
const WEEK = 7 * 864e5;

const FAKE = { doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] as Array<'nextTick' | 'setImmediate' | 'queueMicrotask'> };
const at = (iso: string) => jest.setSystemTime(new Date(iso));

interface Member {
  id: string;
  boxId: string;
  userId: string;
  intervalWeeks: number;
  retryCount: number;
  status: string;
  nextRunAt: Date;
}
const member = (id: string, boxId: string, nextRunAt: string, over: Partial<Member> = {}): Member => ({
  id,
  boxId,
  userId: 'u1',
  intervalWeeks: 4,
  retryCount: 0,
  status: 'ACTIVE',
  nextRunAt: new Date(nextRunAt),
  ...over,
});

/** Bảng subscriptions giả trong bộ nhớ (áp đúng `where` như DB); placeBoxOrder thay bằng bản ghi lại lời gọi vì đường ghi đơn không phải thứ đang kiểm. */
function makeSim(rows: Member[]) {
  const placed: { boxId: string; cycleAt: Date; onlyIds: string[]; orderedSince: Date }[] = [];
  const find = (id: string) => rows.find((r) => r.id === id)!;
  const prisma = {
    subscription: {
      findMany: jest.fn(async (args: { where: { status: string; nextRunAt: { lt: Date } }; take: number }) =>
        rows
          .filter((r) => r.status === args.where.status && r.nextRunAt < args.where.nextRunAt.lt)
          .sort((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime() || a.id.localeCompare(b.id))
          .slice(0, args.take)
          .map((r) => ({ id: r.id, boxId: r.boxId, nextRunAt: r.nextRunAt })),
      ),
      updateMany: jest.fn(async (args: { where: { id: string; status: string; nextRunAt: Date }; data: { nextRunAt: Date } }) => {
        const hit = rows.filter((r) => r.id === args.where.id && r.status === args.where.status && r.nextRunAt.getTime() === args.where.nextRunAt.getTime());
        for (const r of hit) r.nextRunAt = args.data.nextRunAt;
        return { count: hit.length };
      }),
    },
    $queryRaw: jest.fn(async (_s: TemplateStringsArray, boxId: string, statuses: string[]) =>
      rows
        .filter((r) => r.boxId === boxId && statuses.includes(r.status))
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((r) => ({ ...r })),
    ),
    order: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
  } as unknown as PrismaService;
  const config = { get: async <T>(_k: string, fb?: T): Promise<T> => (_k === 'subscriptions.box_enabled' ? (true as unknown as T) : (fb as T)) } as unknown as SystemConfigService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const svc = new SubscriptionBoxesService(
    prisma,
    config,
    {} as PricingService,
    {} as LoyaltyService,
    { notify, notifySafe: notify } as unknown as NotificationsService,
    { record: jest.fn(), recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService,
    {} as WalletLedgerService,
    { addWeeks: (from: Date, weeks: number) => new Date(from.getTime() + weeks * WEEK), afterOrderPlaced: jest.fn() } as unknown as SubscriptionsService,
  );
  jest
    .spyOn(svc as unknown as { placeBoxOrder: (tx: unknown, a: { boxId: string; cycleAt: Date; onlyIds: string[]; orderedSince: Date }) => Promise<unknown> }, 'placeBoxOrder')
    .mockImplementation(async (_tx, a) => {
      placed.push({ boxId: a.boxId, cycleAt: a.cycleAt, onlyIds: a.onlyIds, orderedSince: a.orderedSince });
      return { placed: null, notices: { skipped: [], detached: [] } };
    });
  return { svc, rows, placed, find, prisma };
}

beforeEach(() => {
  jest.useFakeTimers(FAKE);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('W264 subscription-boxes.processDueBoxes quanh 00:00 VN ngày 12/12', () => {
  it('hộp hẹn 12/12 KHÔNG ra đơn ở cron 03:00 ngày 11/12', async () => {
    const { svc, placed, prisma } = makeSim([member('m1', 'B1', D12), member('m2', 'B1', D12)]);
    at(CRON_11);
    await svc.processDueBoxes();
    expect(placed).toHaveLength(0);
    const where = (prisma.subscription.findMany as jest.Mock).mock.calls[0]![0].where;
    expect(where.nextRunAt.lt.toISOString()).toBe(D12);
  });

  it('hộp hẹn 12/12 ra ĐÚNG MỘT đơn cho cả hộp ở cron 03:00 ngày 12/12; kỳ sau neo 0h VN + chu kỳ; chạy lại không ra đơn thứ hai', async () => {
    const { svc, placed, find } = makeSim([member('m1', 'B1', D12), member('m2', 'B1', D12)]);
    at(CRON_12);
    await svc.processDueBoxes();
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ boxId: 'B1', onlyIds: ['m1', 'm2'] });
    expect(placed[0]!.cycleAt.toISOString()).toBe(D12);
    // Khoá chống trùng đơn dùng 0h VN của NGÀY CHẠY làm mốc "đã có đơn hôm nay".
    expect(placed[0]!.orderedSince.toISOString()).toBe(D12);
    expect(find('m1').nextRunAt.getTime()).toBe(new Date(D12).getTime() + 4 * WEEK);
    expect(find('m2').nextRunAt.getTime()).toBe(new Date(D12).getTime() + 4 * WEEK);

    at('2026-12-11T20:00:45.000Z');
    await svc.processDueBoxes();
    expect(placed).toHaveLength(1);
  });

  it('hộp hẹn 13/12 chưa bị lấy ở cron ngày 12/12, được lấy ở cron ngày 13/12', async () => {
    const { svc, placed } = makeSim([member('m1', 'B2', D13), member('m2', 'B2', D13)]);
    at(CRON_12);
    await svc.processDueBoxes();
    expect(placed).toHaveLength(0);
    at(CRON_13);
    await svc.processDueBoxes();
    expect(placed.map((p) => p.cycleAt.toISOString())).toEqual([D13]);
  });

  it('chuỗi cron 11/12 → 12/12 → 13/12 với ba hộp hẹn 11/12, 12/12, 13/12: mỗi hộp đúng một đơn ở đúng ngày', async () => {
    const { svc, placed } = makeSim([
      member('a1', 'BA', D11), member('a2', 'BA', D11),
      member('b1', 'BB', D12), member('b2', 'BB', D12),
      member('c1', 'BC', D13), member('c2', 'BC', D13),
    ]);
    at(CRON_11);
    await svc.processDueBoxes();
    expect(placed.map((p) => p.boxId)).toEqual(['BA']);
    at(CRON_12);
    await svc.processDueBoxes();
    expect(placed.map((p) => p.boxId)).toEqual(['BA', 'BB']);
    at(CRON_13);
    await svc.processDueBoxes();
    expect(placed.map((p) => p.boxId)).toEqual(['BA', 'BB', 'BC']);
  });

  it('cận 16:59:59.999Z thuộc 12/12, 17:00:00.000Z thuộc 13/12 (cận trên loại trừ)', async () => {
    const { svc, placed } = makeSim([member('x1', 'BX', '2026-12-12T16:59:59.999Z'), member('y1', 'BY', '2026-12-12T17:00:00.000Z')]);
    at(CRON_12);
    await svc.processDueBoxes();
    expect(placed.map((p) => p.boxId)).toEqual(['BX']);
  });

  it('món lệch ngày trong cùng hộp: món đến hạn đi cùng đơn, món hẹn 13/12 ở lại', async () => {
    const { svc, placed, find } = makeSim([member('m1', 'B1', D12), member('m2', 'B1', D13)]);
    at(CRON_12);
    await svc.processDueBoxes();
    expect(placed[0]!.onlyIds).toEqual(['m1']);
    expect(find('m2').nextRunAt.toISOString()).toBe(D13);
  });
});

describe('W264 subscription-box-rules.resumeNextRunAt quanh 12/12 (hạn 4 tuần)', () => {
  const todayVn = new Date(D12);
  const base = { intervalWeeks: 4, cronHourVn: 3 };

  it('23:59:59.999 VN 11/12: kỳ hẹn 12/12 giữ nguyên', () => {
    const now = new Date('2026-12-11T16:59:59.999Z');
    expect(resumeNextRunAt({ ...base, nextRunAt: new Date(D12), now, todayVn: new Date(D11) }).toISOString()).toBe(D12);
  });

  it('02:59:59.999 VN 12/12: kỳ hẹn 12/12 giữ nguyên (cron 03:00 sắp chạy)', () => {
    const now = new Date('2026-12-11T19:59:59.999Z');
    expect(resumeNextRunAt({ ...base, nextRunAt: new Date(D12), now, todayVn }).toISOString()).toBe(D12);
  });

  it('03:00:00.000 VN 12/12: cron đã bỏ qua hộp tạm dừng → dời một chu kỳ từ 0h VN 12/12', () => {
    const now = new Date(CRON_12);
    expect(resumeNextRunAt({ ...base, nextRunAt: new Date(D12), now, todayVn }).getTime()).toBe(todayVn.getTime() + 4 * WEEK);
  });

  it('23:59:59.999 VN 12/12: kỳ hẹn 13/12 giữ nguyên', () => {
    const now = new Date('2026-12-12T16:59:59.999Z');
    expect(resumeNextRunAt({ ...base, nextRunAt: new Date(D13), now, todayVn }).toISOString()).toBe(D13);
  });
});
