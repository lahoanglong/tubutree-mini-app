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
  const notify = o.notifyFails ? jest.fn().mockRejectedValue(new Error('zns down')) : jest.fn().mockResolvedValue('STORED');
  const notifications = { notify, notifyWithOutcome: notify };
  const svc = new RefillReminderService(prisma as unknown as PrismaService, notifications as unknown as NotificationsService);
  const run = () =>
    (svc as unknown as { remindOne(o: object, p: ReadonlyMap<string, string>, now: Date, zns: boolean): Promise<string> }).remindOne(
      { id: 'o1', userId: 'u1', createdAt: new Date('2026-11-01T00:00:00Z') },
      new Map([['b1', 'r1']]),
      new Date('2026-11-22T02:00:00Z'),
      false,
    );
  return { run, prisma, notifications, svc };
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


describe('RefillReminderService.remindOne → cầu MSS nhắn Zalo (cờ mss.refill_zalo_enabled)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const withBridge = (o: { notifyFails?: boolean; forward?: jest.Mock; notifyOutcome?: string; zns?: boolean } = {}) => {
    const t = setup({ notifyFails: o.notifyFails });
    if (!o.notifyFails) t.notifications.notify.mockResolvedValue(o.notifyOutcome ?? 'STORED');
    t.prisma.user.findUnique.mockResolvedValue({
      notifyPromo: true,
      notifyOrderZalo: true,
      notifyOrderZaloSource: null,
      isBlocked: false,
      phone: '0901234567',
      phoneVerifiedAt: new Date('2026-10-01T00:00:00Z'),
    });
    const bridge = { forward: o.forward ?? jest.fn().mockResolvedValue('sent') };
    const svc = new RefillReminderService(t.prisma as unknown as PrismaService, t.notifications as unknown as NotificationsService, undefined, bridge);
    const mss = { mssSent: 0, mssMissed: 0 };
    const run = () =>
      (
        svc as unknown as {
          remindOne(o: object, p: ReadonlyMap<string, string>, now: Date, zns: boolean, smart: boolean, m: typeof mss): Promise<string>;
        }
      ).remindOne({ id: 'o1', userId: 'u1', createdAt: new Date('2026-11-01T00:00:00Z') }, new Map([['b1', 'r1']]), new Date('2026-11-22T02:00:00Z'), o.zns ?? false, false, mss);
    return { ...t, bridge, run, mss };
  };

  it('tin trong app không được lưu (đã gửi rồi, khách chờ xoá tài khoản, tắt nhóm tin): không chuyển MSS', async () => {
    const t = withBridge({ notifyOutcome: 'SKIPPED' });
    await expect(t.run()).resolves.toBe('SENT');
    expect(t.bridge.forward).not.toHaveBeenCalled();
  });

  it('cờ ZNS Refill cũng bật: chỉ một tin Zalo (ZNS), không chuyển MSS', async () => {
    const t = withBridge({ zns: true });
    await expect(t.run()).resolves.toBe('SENT');
    expect(t.bridge.forward).not.toHaveBeenCalled();
  });

  it('số liệu lượt: đếm tin MSS đã nhận và tin MSS bị lỡ (lỗi, tạm ngưng, dữ liệu hỏng); cờ tắt hay không SĐT không tính là lỡ', async () => {
    const ok = withBridge();
    await ok.run();
    expect(ok.mss).toEqual({ mssSent: 1, mssMissed: 0 });
    for (const r of ['failed', 'paused', 'invalid']) {
      const t = withBridge({ forward: jest.fn().mockResolvedValue(r) });
      await t.run();
      expect(t.mss).toEqual({ mssSent: 0, mssMissed: 1 });
    }
    for (const r of ['flag_off', 'not_configured', 'no_phone', 'unverified_phone']) {
      const t = withBridge({ forward: jest.fn().mockResolvedValue(r) });
      await t.run();
      expect(t.mss).toEqual({ mssSent: 0, mssMissed: 0 });
    }
  });

  it('tin trong app gửi xong: chuyển MSS đúng SĐT đã xác minh, tên chai, gói Refill, slug, số ngày và khoá chống trùng của tin', async () => {
    const t = withBridge();
    await expect(t.run()).resolves.toBe('SENT');
    expect(t.bridge.forward).toHaveBeenCalledTimes(1);
    expect(t.bridge.forward).toHaveBeenCalledWith({
      phone: '0901234567',
      phoneVerified: true,
      dedupeKey: 'refill21d:o1',
      refillName: 'Refill',
      bottleName: 'Chai',
      refillSlug: 'refill',
      cycleDays: 21,
      promoConsentAt: null,
    });
  });

  it('tin trong app gửi lỗi: không chuyển MSS (lượt sau thử lại cả hai)', async () => {
    const t = withBridge({ notifyFails: true });
    await expect(t.run()).resolves.toBe('FAILED');
    expect(t.bridge.forward).not.toHaveBeenCalled();
  });

  it('MSS lỗi (kể cả cổng ném ngoài ý muốn): đơn vẫn SENT, dòng nhắc không bị xoá', async () => {
    const t = withBridge({ forward: jest.fn().mockRejectedValue(new Error('boom')) });
    await expect(t.run()).resolves.toBe('SENT');
    expect(t.prisma.refillReminder.deleteMany).not.toHaveBeenCalled();
  });

  it('không có cổng MSS (module chưa nạp): như cũ', async () => {
    const t = setup();
    await expect(t.run()).resolves.toBe('SENT');
  });
});

describe('RefillReminderService.remindOne: chu kỳ theo dung tích (cờ smart)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const run = (t: ReturnType<typeof setup>, variationName: string, deliveredAt: string, now: string, smart = true) =>
    (t.svc as unknown as { remindOne(o: object, p: ReadonlyMap<string, string>, now: Date, zns: boolean, smart: boolean): Promise<string> }).remindOne(
      { id: 'o1', userId: 'u1', createdAt: new Date('2026-11-01T00:00:00Z'), deliveredAt: new Date(deliveredAt) },
      new Map([['b1', 'r1']]),
      new Date(now),
      false,
      smart,
    );
  const withVariation = (t: ReturnType<typeof setup>, variationName: string) => {
    t.prisma.$queryRaw.mockReset().mockResolvedValueOnce([{ id: 'oi1', productId: 'b1', variationId: 'v1', productName: 'Nước rửa chén', variationName, quantity: 1 }]).mockResolvedValue([]);
  };

  it('chai 500ml giao 22 ngày trước: tới hạn, gửi kèm số ngày và variation_id của chai', async () => {
    const t = setup();
    withVariation(t, '500ml');
    expect(await run(t, '500ml', '2026-11-01T02:00:00Z', '2026-11-23T02:00:00Z')).toBe('SENT');
    expect(t.notifications.notify).toHaveBeenCalledWith('u1', 'REORDER_REMINDER_REFILL', expect.objectContaining({ days: '21', variation_id: 'v1', product_slug: 'refill' }), expect.anything());
  });

  it('can 3,8L giao 22 ngày trước: chưa tới hạn (45 ngày), không gửi, không ghi dòng nào', async () => {
    const t = setup();
    withVariation(t, 'Can 3,8L');
    expect(await run(t, 'Can 3,8L', '2026-11-01T02:00:00Z', '2026-11-23T02:00:00Z')).toBe('NOT_YET');
    expect(t.notifications.notify).not.toHaveBeenCalled();
    expect(t.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('can 3,8L giao 47 ngày trước: tới hạn, tin nói 45 ngày', async () => {
    const t = setup();
    withVariation(t, 'Can 3,8L');
    expect(await run(t, 'Can 3,8L', '2026-11-01T02:00:00Z', '2026-12-18T02:00:00Z')).toBe('SENT');
    expect(t.notifications.notify).toHaveBeenCalledWith('u1', 'REORDER_REMINDER_REFILL', expect.objectContaining({ days: '45' }), expect.anything());
  });

  it('quá hạn bù (hơn 7 ngày sau hạn): ghi LAPSED, không gửi', async () => {
    const t = setup();
    withVariation(t, '500ml');
    (t.prisma as unknown as { $executeRaw: jest.Mock }).$executeRaw = jest.fn().mockResolvedValue(1);
    expect(await run(t, '500ml', '2026-11-01T02:00:00Z', '2026-12-10T02:00:00Z')).toBe('LAPSED');
    expect(t.notifications.notify).not.toHaveBeenCalled();
    expect((t.prisma as unknown as { $executeRaw: jest.Mock }).$executeRaw).toHaveBeenCalled();
  });

  it('cờ tắt: không xét chu kỳ, đúng như cũ, vẫn có days=21 và không có variation_id', async () => {
    const t = setup();
    withVariation(t, 'Can 3,8L');
    expect(await run(t, 'Can 3,8L', '2026-11-01T02:00:00Z', '2026-11-23T02:00:00Z', false)).toBe('SENT');
    const data = (t.notifications.notify.mock.calls[0] as unknown[])[2] as Record<string, string>;
    expect(data.days).toBe('21');
    expect(data).not.toHaveProperty('variation_id');
  });
});
