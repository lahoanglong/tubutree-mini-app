import { NotificationsService } from './notifications.service';
import { isSuppressedWhileDeletionPending } from './notification-categories';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';

const MARKETING_CODES = [
  'CART_ABANDONED',
  'VOUCHER_EXPIRING',
  'REORDER_REMINDER',
  'POINTS_EXPIRING',
  'GAME_CHECKIN_REMINDER',
  'GAME_TREE_THIRSTY',
  'GAME_WATER_GIFT',
];
const TRANSACTIONAL_CODES = ['ORDER_CONFIRMED', 'ORDER_CANCELLED', 'ORDER_SHIPPED', 'RETURN_APPROVED', 'ACCOUNT_DELETION_REQUESTED'];

function setup(opts: { pending: boolean }) {
  let seq = 0;
  const create = jest.fn().mockImplementation(async () => ({ id: `log-${++seq}` }));
  const findPending = jest.fn().mockResolvedValue(opts.pending ? { id: 'adr-1' } : null);
  const prisma = {
    notificationTemplate: {
      findUnique: jest.fn().mockResolvedValue({ code: 'X', channel: 'ZNS', bodyTemplate: 'x', zaloTemplateId: 'zt-1' }),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000000', isBlocked: false, notifyPromo: true, notifyGarden: true, notifySocial: true }), findMany: jest.fn().mockResolvedValue([]) },
    accountDeletionRequest: { findFirst: findPending },
    notificationLog: { create, count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({}) },
  } as unknown as PrismaService;
  const sendTemplate = jest.fn().mockResolvedValue({ ok: true });
  const analytics = { recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
  const svc = new NotificationsService(prisma, { sendTemplate } as unknown as ZnsClient, analytics);
  return { svc, create, sendTemplate, findPending };
}

describe('tin gửi khách khi có yêu cầu xoá tài khoản đang chờ', () => {
  describe('có yêu cầu PENDING', () => {
    it.each(MARKETING_CODES)('%s bị bỏ: không ghi tin trong app, không gọi Zalo', async (code) => {
      const { svc, create, sendTemplate } = setup({ pending: true });
      await svc.notify('u1', code, { x: '1' });
      expect(create).not.toHaveBeenCalled();
      expect(sendTemplate).not.toHaveBeenCalled();
    });

    it.each(TRANSACTIONAL_CODES)('%s vẫn gửi cả tin trong app lẫn ZNS và không tốn thêm truy vấn', async (code) => {
      const { svc, create, sendTemplate, findPending } = setup({ pending: true });
      await svc.notify('u1', code, { x: '1' });
      expect(create.mock.calls.map((c) => c[0].data.channel)).toEqual(['INAPP', 'ZNS']);
      expect(sendTemplate).toHaveBeenCalledTimes(1);
      expect(findPending).not.toHaveBeenCalled();
    });

    it('hỏi đúng yêu cầu PENDING của đúng khách', async () => {
      const { svc, findPending } = setup({ pending: true });
      await svc.notify('u1', 'CART_ABANDONED', { x: '1' });
      expect(findPending).toHaveBeenCalledTimes(1);
      expect(findPending.mock.calls[0][0].where).toEqual({ userId: 'u1', status: 'PENDING' });
    });

    it('sendHeldZns: tin tiếp thị trả PREFS, không gửi ZNS', async () => {
      const { svc, create, sendTemplate } = setup({ pending: true });
      await expect(svc.sendHeldZns('u1', 'CART_ABANDONED', { x: '1' }, 'zt-1', 'k1')).resolves.toBe('PREFS');
      expect(create).not.toHaveBeenCalled();
      expect(sendTemplate).not.toHaveBeenCalled();
    });

    it('sendHeldZns: tin đơn hàng vẫn DISPATCHED', async () => {
      const { svc, sendTemplate } = setup({ pending: true });
      await expect(svc.sendHeldZns('u1', 'ORDER_CONFIRMED', { x: '1' }, 'zt-1', 'k1')).resolves.toBe('DISPATCHED');
      expect(sendTemplate).toHaveBeenCalledTimes(1);
    });
  });

  describe('không có yêu cầu PENDING (hoặc đã xử lý xong)', () => {
    it.each(MARKETING_CODES)('%s gửi như trước', async (code) => {
      const { svc, create, sendTemplate } = setup({ pending: false });
      await svc.notify('u1', code, { x: '1' });
      expect(create.mock.calls.map((c) => c[0].data.channel)).toEqual(['INAPP', 'ZNS']);
      expect(sendTemplate).toHaveBeenCalledTimes(1);
    });
  });

  describe('isSuppressedWhileDeletionPending', () => {
    it.each(MARKETING_CODES)('%s: có', (code) => {
      expect(isSuppressedWhileDeletionPending(code)).toBe(true);
    });
    it.each(TRANSACTIONAL_CODES)('%s: không', (code) => {
      expect(isSuppressedWhileDeletionPending(code)).toBe(false);
    });
  });
});
