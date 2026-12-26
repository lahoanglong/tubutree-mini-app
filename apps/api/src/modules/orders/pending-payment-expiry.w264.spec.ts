import { PendingPaymentExpiryCron } from './pending-payment-expiry.cron';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { OrderStatusService } from './order-status.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

/**
 * W264: cận huỷ/nhắc đơn trả trước tính bằng mili-giây tuyệt đối (createdAt + TTL giờ), nên đi qua 00:00 VN ngày 12/12 (2026-12-11T17:00:00Z) không
 * được làm lệch cửa sổ. Giờ VN chỉ dùng để giữ đơn chuyển khoản có hạn ban đêm tới 12:00 và để ghi hạn cho khách.
 */
function make(opts: { due?: unknown[]; ttl?: number } = {}) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
  const findMany = jest.fn().mockResolvedValue([]).mockResolvedValueOnce([]).mockResolvedValueOnce(opts.due ?? []);
  const prisma = {
    order: { findMany },
    notificationTemplate: { findUnique: jest.fn().mockResolvedValue({ id: 'tpl' }) },
    notificationLog: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const systemConfig = { get: jest.fn(async (_k: string, fallback: unknown) => opts.ttl ?? fallback) };
  const notifications = { notifySafe: jest.fn().mockResolvedValue(true) };
  const cron = new PendingPaymentExpiryCron(
    prisma as unknown as PrismaService,
    systemConfig as unknown as SystemConfigService,
    { setStatus: jest.fn() } as unknown as OrderStatusService,
    notifications as unknown as NotificationsService,
  );
  return { cron, prisma, notifications };
}

describe('W264 PendingPaymentExpiryCron quanh 00:00 VN ngày 12/12', () => {
  it('cận huỷ là đúng now − 24 giờ (mili-giây), không bị cắt theo ngày VN hay ngày UTC', async () => {
    const { cron, prisma } = make();
    await cron.expireStale(new Date('2026-12-11T17:00:00.000Z')); // 00:00:00 VN 12/12
    const where = prisma.order.findMany.mock.calls[0][0].where;
    expect(where.OR[0]).toMatchObject({ type: 'RETAIL', createdAt: { lt: new Date('2026-12-10T17:00:00.000Z') } });
  });

  it('cận nhắc 2 giờ trước hạn đi xuyên nửa đêm vẫn đúng: now 01:00 VN 12/12 → đơn tạo tới 03:00 VN 11/12', async () => {
    const { cron, prisma } = make();
    await cron.expireStale(new Date('2026-12-11T18:00:00.000Z'));
    const where = prisma.order.findMany.mock.calls[1][0].where;
    expect(where.createdAt).toEqual({ lte: new Date('2026-12-10T20:00:00.000Z') });
  });

  it('hạn ghi trong tin nhắc là giờ VN: hạn ban ngày giữ nguyên, hạn ban đêm ghi 12:00 trưa kế tiếp', async () => {
    const deadlineOf = async (created: string, now: string, ttl?: number) => {
      const t = make({ ttl, due: [{ userId: 'u1', code: 'A', total: 100000, createdAt: new Date(created) }] });
      await t.cron.expireStale(new Date(now));
      return t.notifications.notifySafe.mock.calls[0][2].deadline;
    };
    expect(await deadlineOf('2026-12-11T20:29:00+07:00', '2026-12-12T19:00:00+07:00')).toBe('20:29 12/12/2026');
    expect(await deadlineOf('2026-12-11T20:30:00+07:00', '2026-12-13T10:00:00+07:00')).toBe('12:00 13/12/2026');
    expect(await deadlineOf('2026-12-11T23:30:00+07:00', '2026-12-13T10:00:00+07:00')).toBe('12:00 13/12/2026');
    expect(await deadlineOf('2026-12-12T23:30:00+07:00', '2026-12-13T10:00:00+07:00', 2)).toBe('12:00 13/12/2026');
  });
});
