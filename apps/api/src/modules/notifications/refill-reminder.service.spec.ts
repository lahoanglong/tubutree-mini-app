import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from './notifications.service';
import { RefillReminderService } from './refill-reminder.service';

/**
 * remindOne (P-T2-423): gửi nhắc Refill lỗi thì xoá dòng SENT để lượt sau thử lại. Xoá cũng lỗi thì dòng SENT còn nguyên và khách mất nhắc
 * vĩnh viễn, nên phải có dấu vết riêng cho lần xoá hỏng.
 */
function setup(o: { notifyFails?: boolean; deleteFails?: boolean } = {}) {
  const tx = { $executeRaw: jest.fn().mockResolvedValue(1), refillReminder: { findFirst: jest.fn().mockResolvedValue(null) }, user: { findMany: jest.fn().mockResolvedValue([]) } };
  const prisma = {
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce([{ id: 'oi1', productId: 'b1', variationId: 'v1', productName: 'Chai', quantity: 1 }])
      .mockResolvedValue([]),
    returnRequestItem: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn().mockResolvedValue({ notifyPromo: true, notifyOrderZalo: true, notifyOrderZaloSource: null, isBlocked: false }), findMany: jest.fn().mockResolvedValue([]) },
    reorderReminder: { count: jest.fn().mockResolvedValue(0), upsert: jest.fn().mockResolvedValue({}) },
    order: { count: jest.fn().mockResolvedValue(0) },
    product: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'b1', slug: 'chai', name: 'Chai' },
        { id: 'r1', slug: 'refill', name: 'Refill' },
      ]),
    },
    refillReminder: { deleteMany: o.deleteFails ? jest.fn().mockRejectedValue(new Error('delete down')) : jest.fn().mockResolvedValue({ count: 1 }) },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const notifications = { notify: o.notifyFails ? jest.fn().mockRejectedValue(new Error('zns down')) : jest.fn().mockResolvedValue(undefined) };
  const svc = new RefillReminderService(prisma as unknown as PrismaService, notifications as unknown as NotificationsService);
  const run = () =>
    (svc as unknown as { remindOne(o: object, p: ReadonlyMap<string, string>, now: Date, zns: boolean): Promise<string> }).remindOne(
      { id: 'o1', userId: 'u1', createdAt: new Date('2026-11-01T00:00:00Z') },
      new Map([['b1', 'r1']]),
      new Date('2026-11-22T02:00:00Z'),
      false,
    );
  return { run, prisma, notifications };
}

describe('RefillReminderService.remindOne: gửi nhắc lỗi (P-T2-423)', () => {
  let error: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  const logged = () => error.mock.calls.map((c) => String(c[0])).join('\n');

  it('gửi lỗi, xoá dòng SENT được: trả FAILED, log có order=o1', async () => {
    const t = setup({ notifyFails: true });
    await expect(t.run()).resolves.toBe('FAILED');
    expect(t.prisma.refillReminder.deleteMany).toHaveBeenCalledWith({ where: { orderId: 'o1', outcome: 'SENT' } });
    expect(logged()).toContain('order=o1');
  });

  it('gửi lỗi VÀ xoá dòng SENT cũng lỗi: vẫn trả FAILED nhưng log riêng nói khách có thể không được nhắc nữa, có orderId và lỗi xoá', async () => {
    const t = setup({ notifyFails: true, deleteFails: true });
    await expect(t.run()).resolves.toBe('FAILED');
    const text = logged();
    expect(text).toContain('delete down');
    expect(text).toContain('o1');
    expect(text).toMatch(/không được nhắc/);
  });

  it('gửi được: trả SENT, không xoá gì', async () => {
    const t = setup();
    await expect(t.run()).resolves.toBe('SENT');
    expect(t.prisma.refillReminder.deleteMany).not.toHaveBeenCalled();
  });
});
