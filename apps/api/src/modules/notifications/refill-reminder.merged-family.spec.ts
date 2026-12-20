import { RefillReminderService } from './refill-reminder.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from './notifications.service';

const NOW = new Date('2026-12-07T03:00:00Z');
const ORDER = { id: 'o1', userId: 'target', createdAt: new Date('2026-11-10T00:00:00Z'), deliveredKey: '2026-11-12 00:00:00' };

function setup(recentRows: { id: string }[]) {
  const findFirst = jest.fn().mockResolvedValue(recentRows[0] ?? null);
  const txUserFindMany = jest.fn(async ({ where }: { where: { id?: { in: string[] }; mergedIntoId?: { in: string[] } } }) =>
    where.id ? where.id.in.map((id) => ({ id, mergedIntoId: null })) : [{ id: 'source', mergedIntoId: 'target' }],
  );
  const tx = { $executeRaw: jest.fn().mockResolvedValue(1), user: { findMany: txUserFindMany }, refillReminder: { findFirst } };
  let call = 0;
  const prisma = {
    $queryRaw: jest.fn(async () => (call++ === 0 ? [{ id: 'oi1', productId: 'bottle', variationId: 'v1', productName: 'Chai', quantity: 1 }] : [])),
    returnRequestItem: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn().mockResolvedValue({ notifyPromo: true, notifyOrderZalo: false, notifyOrderZaloSource: null, isBlocked: false }) },
    reorderReminder: { count: jest.fn().mockResolvedValue(0), upsert: jest.fn().mockResolvedValue({}) },
    order: { count: jest.fn().mockResolvedValue(0) },
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'bottle', slug: 'b', name: 'Chai' }, { id: 'refill', slug: 'r', name: 'Refill' }]) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
    refillReminder: { deleteMany: jest.fn() },
  } as unknown as PrismaService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const svc = new RefillReminderService(prisma, { notify, notifyWithOutcome: notify } as unknown as NotificationsService);
  const run = () => (svc as unknown as { remindOne: (o: unknown, p: Map<string, string>, n: Date, z: boolean) => Promise<string> }).remindOne(ORDER, new Map([['bottle', 'refill']]), NOW, false);
  return { run, notify, findFirst };
}

describe('Refill: trần 7 ngày tính cả họ tài khoản đã gộp', () => {
  it('khách đích đã nhận Refill ở tài khoản NGUỒN trong 7 ngày → CAPPED, không gửi lần hai', async () => {
    const { run, notify, findFirst } = setup([{ id: 'r-source' }]);
    expect(await run()).toBe('CAPPED');
    expect(notify).not.toHaveBeenCalled();
    expect([...(findFirst.mock.calls[0]![0] as { where: { userId: { in: string[] } } }).where.userId.in].sort()).toEqual(['source', 'target']);
  });

  it('không có dòng SENT nào trong họ → gửi như thường', async () => {
    const { run, notify } = setup([]);
    expect(await run()).toBe('SENT');
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
