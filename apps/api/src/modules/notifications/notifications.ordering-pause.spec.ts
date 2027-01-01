import { NotificationsService } from './notifications.service';
import { BUY_INVITE_CODES } from './buy-invite-codes';
import { PROMO_CODES } from './notification-categories';
import { invalidateTemplateCache } from './notification-template-cache';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const INVITES = [
  'CART_ABANDONED', 'VOUCHER_EXPIRING', 'REORDER_REMINDER', 'REORDER_REMINDER_REFILL', 'PRICE_DROP_ALERT', 'VIEWED_PRICE_NOTICE',
  'BRAND_FOLLOW_DIGEST', 'FLASH_STARTING', 'RESTOCK_AVAILABLE','TIER_DROP_NOTICE', 'GAME_CHECKIN_REMINDER',
  'GAME_TREE_THIRSTY', 'WELCOME_VOUCHER', 'BIRTHDAY_VOUCHER', 'BIRTHDAY_VOUCHER_FREESHIP', 'WINBACK_VOUCHER', 'MILESTONE_VOUCHER',
  'SECOND_ORDER_VOUCHER', 'TIER_UPGRADE_GIFT', 'STOREFRONT_TRENDING_PRODUCTS',
];
const ABOUT_AN_ORDER = [
  'ORDER_CONFIRMED', 'ORDER_AWAITING_PAYMENT', 'ORDER_CANCELLED', 'ORDER_DELIVERED', 'REFUND_COMPLETED', 'REVIEW_REQUEST',
  'SUBSCRIPTION_ORDER', 'GROUP_BUY_SUCCESS', 'GROUP_BUY_FAILED', 'CASHBACK_PAID', 'POINTS_EXPIRING',
];

const config = (paused: boolean) =>
  ({ get: jest.fn(async (key: string, fallback?: unknown) => (key === 'checkout.ordering_paused' ? paused : fallback)) }) as unknown as SystemConfigService;

const user = { phone: '0900000000', mergedIntoId: null, isBlocked: false, notifyPromo: true, notifyPromoAt: new Date(), notifyGarden: true, notifySocial: true };

function build(paused: boolean, templateCode = 'X') {
  const sendTemplate = jest.fn().mockResolvedValue({ ok: true });
  const create = jest.fn().mockResolvedValue({ id: 'log-1' });
  const prisma = {
    notificationTemplate: { findUnique: jest.fn().mockResolvedValue(null) },
    user: { findUnique: jest.fn().mockResolvedValue(user), findMany: jest.fn().mockResolvedValue([]) },
    accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    notificationLog: {
      create,
      findUnique: jest.fn().mockResolvedValue({ userId: 'u1', templateCode, status: 'PENDING', payload: null }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({}),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
  } as Record<string, unknown>;
  prisma.$transaction = jest.fn((fn: (t: unknown) => unknown) => fn(prisma));
  const svc = new NotificationsService(
    prisma as unknown as PrismaService,
    { sendTemplate } as unknown as ZnsClient,
    { recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService,
    undefined,
    config(paused),
  );
  return { svc, create, sendTemplate };
}

describe('tạm ngưng đặt hàng: tin mời mua tự dừng', () => {
  it.each(INVITES)('%s: đang ngưng thì không lưu, không gửi; tắt công tắc thì như cũ', async (code) => {
    const on = build(true);
    expect(await on.svc.notifyWithOutcome('u1', code, {})).toBe('SKIPPED');
    expect(on.create).not.toHaveBeenCalled();
    const off = build(false);
    expect(await off.svc.notifyWithOutcome('u1', code, {})).toBe('STORED');
    expect(off.create).toHaveBeenCalledTimes(1);
  });

  it.each(ABOUT_AN_ORDER)('%s: tin về đơn đã đặt vẫn gửi khi đang ngưng', async (code) => {
    const { svc, create } = build(true);
    expect(await svc.notifyWithOutcome('u1', code, {})).toBe('STORED');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('ZNS mời mua đã xếp hàng trước khi ngưng: tới lượt gửi thì bỏ', async () => {
    const job = { notificationLogId: 'log-1', templateId: 'zt-1', templateData: {} };
    const on = build(true, 'REORDER_REMINDER');
    expect(await on.svc.deliverZns(job, false)).toBe('SKIPPED');
    expect(on.sendTemplate).not.toHaveBeenCalled();
    const off = build(false, 'REORDER_REMINDER');
    expect(await off.svc.deliverZns(job, false)).toBe('SENT');
    const order = build(true, 'ORDER_CONFIRMED');
    expect(await order.svc.deliverZns(job, false)).toBe('SENT');
  });

  it('nhóm mua chung đóng lúc tạm ngưng: vẫn báo kết quả, bỏ câu mời mua', async () => {
    const tpl = { code: 'GROUP_BUY_FAILED', channel: 'INAPP', zaloTemplateId: null, bodyTemplate: 'Nhóm "{{product}}" đã đóng. Mở nhóm mới nhé' };
    for (const [paused, body] of [[true, 'Nhóm mua chung "Gạo" chưa đủ người trước hạn nên đã đóng.'], [false, 'Nhóm "Gạo" đã đóng. Mở nhóm mới nhé']] as const) {
      const { svc, create } = build(paused);
      invalidateTemplateCache((svc as unknown as { prisma: object }).prisma);
      (svc as unknown as { prisma: { notificationTemplate: { findUnique: jest.Mock } } }).prisma.notificationTemplate.findUnique.mockResolvedValue(tpl);
      await svc.notify('u1', 'GROUP_BUY_FAILED', { product: 'Gạo' });
      expect(create.mock.calls[0][0].data.payload.body).toBe(body);
    }
  });

  it('danh sách đủ, và mọi tin khuyến mãi theo phân nhóm đều nằm trong đó', () => {
    expect([...BUY_INVITE_CODES].sort()).toEqual([...INVITES].sort());
    expect([...PROMO_CODES].filter((c) => !BUY_INVITE_CODES.has(c))).toEqual([]);
  });
});
