import { SubscriptionUpcomingService, subscriptionUpcomingDedupeKey } from './subscription-upcoming.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';

jest.mock('../../common/cron-leader/run-exclusive', () => ({
  runExclusive: jest.fn(async (_p: unknown, _k: string, fn: () => Promise<unknown>) => ({ acquired: true, value: await fn() })),
}));

/**
 * W264: nhắc 09:00 VN "ngày mai Tubu tự đặt đơn" phải chọn đúng các gói mà cron 03:00 VN của ngày mai sẽ lấy: nextRunAt trong [0h VN ngày mai, 0h VN ngày kia).
 * Mốc 12/12: 0h VN = 2026-12-11T17:00:00Z; cron nhắc 09:00 VN ngày 11/12 = 2026-12-11T02:00:00Z.
 */
const D11 = '2026-12-10T17:00:00.000Z';
const D12 = '2026-12-11T17:00:00.000Z';
const D13 = '2026-12-12T17:00:00.000Z';
const D14 = '2026-12-13T17:00:00.000Z';
const NUDGE_11 = new Date('2026-12-11T02:00:00.000Z'); // 09:00 VN 11/12
const NUDGE_12 = new Date('2026-12-12T02:00:00.000Z'); // 09:00 VN 12/12

const VARIATION = { id: 'v1', isActive: true, product: { name: 'Nước giặt Tubu', isActive: true, approvalStatus: 'APPROVED' } };

interface SubRow {
  id: string;
  userId: string;
  variationId: string;
  nextRunAt: Date;
}
const sub = (id: string, nextRunAt: string): SubRow => ({ id, userId: 'u1', variationId: 'v1', nextRunAt: new Date(nextRunAt) });

/** findMany áp đúng bộ lọc nextRunAt {gte, lt} như DB để thấy gói nào lọt cửa sổ. */
function setup(rows: SubRow[]) {
  // Các dòng này đều là gói lẻ (boxId null): lượt quét hộp (boxId: { not: null }) không thấy dòng nào.
  const findMany = jest.fn(async (args: { where: { boxId: null | { not: null }; nextRunAt: { gte: Date; lt: Date } } }) =>
    args.where.boxId === null ? rows.filter((r) => r.nextRunAt >= args.where.nextRunAt.gte && r.nextRunAt < args.where.nextRunAt.lt) : [],
  );
  const prisma = {
    notificationTemplate: { findUnique: jest.fn().mockResolvedValue({ id: 'nt' }) },
    subscription: { findMany },
    variation: { findMany: jest.fn().mockResolvedValue([VARIATION]) },
  } as unknown as PrismaService;
  const notifySafe = jest.fn().mockResolvedValue(true);
  const svc = new SubscriptionUpcomingService(prisma, { notifySafe } as unknown as NotificationsService);
  return { svc, findMany, notifySafe };
}

const remindedIds = (notifySafe: jest.Mock) => notifySafe.mock.calls.map((c) => (c[4] as string).replace('sub=', ''));

describe('W264 SubscriptionUpcomingService quanh 00:00 VN ngày 12/12', () => {
  const rows = [sub('due11', D11), sub('due12', D12), sub('due12-late', '2026-12-12T16:59:59.999Z'), sub('due13', D13), sub('due14', D14)];

  it('09:00 VN ngày 11/12: nhắc đúng các gói hẹn 12/12 (kể cả 23:59:59.999 VN), không nhắc gói hẹn 11/12 hay 13/12', async () => {
    const { svc, findMany, notifySafe } = setup(rows);
    await expect(svc.nudgeUpcoming(NUDGE_11)).resolves.toEqual({ due: 2, sent: 2, notSellable: 0, failed: 0 });
    expect(remindedIds(notifySafe)).toEqual(['due12', 'due12-late']);
    const range = findMany.mock.calls[0]![0].where.nextRunAt;
    expect(range.gte.toISOString()).toBe(D12);
    expect(range.lt.toISOString()).toBe(D13);
  });

  it('09:00 VN ngày 12/12: nhắc gói hẹn 13/12; gói hẹn 12/12 (ra đơn sáng nay lúc 03:00) không bị nhắc lần hai', async () => {
    const { svc, notifySafe } = setup(rows);
    await svc.nudgeUpcoming(NUDGE_12);
    expect(remindedIds(notifySafe)).toEqual(['due13']);
  });

  it('tin của gói hẹn 12/12 ghi ngày 12/12/2026 và khoá chống trùng theo ngày VN 2026-12-12', async () => {
    const { svc, notifySafe } = setup([sub('due12', D12)]);
    await svc.nudgeUpcoming(NUDGE_11);
    expect(notifySafe).toHaveBeenCalledWith(
      'u1',
      'SUBSCRIPTION_UPCOMING',
      { product: 'Nước giặt Tubu', date: '12/12/2026' },
      { dedupeKey: 'sub_upcoming:due12:2026-12-12' },
      'sub=due12',
    );
  });

  it('khoá chống trùng: 16:59:59.999Z là ngày 12/12 VN, 17:00:00.000Z là ngày 13/12 VN', () => {
    expect(subscriptionUpcomingDedupeKey('s', new Date('2026-12-11T16:59:59.999Z'))).toBe('sub_upcoming:s:2026-12-11');
    expect(subscriptionUpcomingDedupeKey('s', new Date(D12))).toBe('sub_upcoming:s:2026-12-12');
    expect(subscriptionUpcomingDedupeKey('s', new Date('2026-12-12T16:59:59.999Z'))).toBe('sub_upcoming:s:2026-12-12');
    expect(subscriptionUpcomingDedupeKey('s', new Date(D13))).toBe('sub_upcoming:s:2026-12-13');
  });

  it('cửa sổ nhắc ăn khớp cận cron ra đơn: mọi gói được nhắc 09:00 ngày 11/12 đều nhỏ hơn mốc cắt của cron 03:00 ngày 12/12 (0h VN 13/12)', async () => {
    const { svc, findMany } = setup(rows);
    await svc.nudgeUpcoming(NUDGE_11);
    const reminderUpperBound = findMany.mock.calls[0]![0].where.nextRunAt.lt;
    expect(reminderUpperBound.toISOString()).toBe(D13);
  });
});
