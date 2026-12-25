import { PendingPaymentExpiryCron } from './pending-payment-expiry.cron';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { OrderStatusService } from './order-status.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

/**
 * W264: cron huỷ/nhắc đơn chuyển khoản tính bằng mili-giây tuyệt đối (createdAt + TTL giờ), không có mốc "đầu ngày", nên đi qua 00:00 VN ngày 12/12
 * (2026-12-11T17:00:00Z) không được làm lệch cửa sổ. Chỉ phần HIỂN THỊ hạn thanh toán cho khách dùng ngày VN.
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
    expect(where.OR).toContainEqual({ type: 'RETAIL', createdAt: { lt: new Date('2026-12-10T17:00:00.000Z') } });
  });

  it('cửa sổ nhắc 2 giờ trước hạn đi xuyên nửa đêm vẫn đúng: now 01:00 VN 12/12 → đơn tạo từ 01:00 VN 11/12 (loại trừ) tới 03:00 VN 11/12 (gồm)', async () => {
    const { cron, prisma } = make();
    await cron.expireStale(new Date('2026-12-11T18:00:00.000Z'));
    const where = prisma.order.findMany.mock.calls[1][0].where;
    expect(where.createdAt).toEqual({ gt: new Date('2026-12-10T18:00:00.000Z'), lte: new Date('2026-12-10T20:00:00.000Z') });
  });

  it('hạn ghi trong tin nhắc là giờ VN: đơn đặt 23:30 VN ngày 11/12 hết hạn 23:30 ngày 12/12; đơn đặt 23:30 VN ngày 12/12 với hạn 2 giờ hết hạn 01:30 ngày 13/12', async () => {
    const a = make({ due: [{ userId: 'u1', code: 'A', total: 100000, createdAt: new Date('2026-12-11T16:30:00.000Z') }] });
    await a.cron.expireStale(new Date('2026-12-12T15:00:00.000Z'));
    expect(a.notifications.notifySafe.mock.calls[0][2].deadline).toBe('23:30 12/12/2026');

    const b = make({ ttl: 2, due: [{ userId: 'u2', code: 'B', total: 100000, createdAt: new Date('2026-12-12T16:30:00.000Z') }] });
    await b.cron.expireStale(new Date('2026-12-12T17:30:00.000Z'));
    expect(b.notifications.notifySafe.mock.calls[0][2].deadline).toBe('01:30 13/12/2026');
  });
});
