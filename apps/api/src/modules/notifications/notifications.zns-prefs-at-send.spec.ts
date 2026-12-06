import { NotificationsService } from './notifications.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';

function setup(templateCode: string, user: Record<string, unknown>) {
  const sendTemplate = jest.fn().mockResolvedValue({ ok: true });
  const executeRaw = jest.fn().mockResolvedValue(1);
  const prisma = {
    notificationLog: {
      findUnique: jest.fn().mockResolvedValue({ userId: 'u1', templateCode, status: 'PENDING', payload: null }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({}),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ phone: '0900000000', mergedIntoId: null, isBlocked: false, notifyPromo: true, notifyGarden: true, notifySocial: true, ...user }) },
    accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    $executeRaw: executeRaw,
  } as Record<string, unknown>;
  prisma.$transaction = jest.fn((fn: (t: unknown) => unknown) => fn(prisma));
  const svc = new NotificationsService(
    prisma as unknown as PrismaService,
    { sendTemplate } as unknown as ZnsClient,
    { recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService,
  );
  return { svc, sendTemplate, executeRaw };
}

const job = { notificationLogId: 'log-1', templateId: 'zt-1', templateData: {} };

describe('deliverZns: tuỳ chọn nhận tin kiểm lại lúc gửi', () => {
  it('khách tắt khuyến mãi sau khi job được xếp: không gọi Zalo, đóng log FAILED có lý do, trả SKIPPED', async () => {
    const { svc, sendTemplate, executeRaw } = setup('REORDER_REMINDER', { notifyPromo: false });
    expect(await svc.deliverZns(job, false)).toBe('SKIPPED');
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(JSON.stringify(executeRaw.mock.calls)).toContain('Khách đã tắt nhóm tin');
  });

  it('khách còn bật khuyến mãi: vẫn gửi', async () => {
    const { svc, sendTemplate } = setup('REORDER_REMINDER', { notifyPromo: true });
    expect(await svc.deliverZns(job, false)).toBe('SENT');
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it('tin giao dịch vẫn gửi dù khách tắt khuyến mãi', async () => {
    const { svc, sendTemplate } = setup('ORDER_CONFIRMED', { notifyPromo: false });
    expect(await svc.deliverZns(job, false)).toBe('SENT');
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });
  it('nhóm Vườn Xanh: tắt notifyGarden → không gửi', async () => {
    const { svc, sendTemplate } = setup('GAME_TREE_THIRSTY', { notifyGarden: false });
    expect(await svc.deliverZns(job, false)).toBe('SKIPPED');
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it('tài khoản khoá + tin tiếp thị: không gửi, lý do là khoá chứ không phải khách tắt tin; tin giao dịch vẫn gửi', async () => {
    const a = setup('REORDER_REMINDER', { isBlocked: true });
    expect(await a.svc.deliverZns(job, false)).toBe('SKIPPED');
    expect(a.sendTemplate).not.toHaveBeenCalled();
    expect(JSON.stringify(a.executeRaw.mock.calls)).toContain('Tài khoản đã bị khoá');
    const b = setup('ORDER_CONFIRMED', { isBlocked: true });
    expect(await b.svc.deliverZns(job, false)).toBe('SENT');
  });
});
