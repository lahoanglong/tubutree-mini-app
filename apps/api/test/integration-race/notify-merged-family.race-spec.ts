import { Test, type TestingModule } from '@nestjs/testing';
import { mergedFamilies } from '../../src/common/merged-family';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { NotificationsService, type ZnsSendJobData } from '../../src/modules/notifications/notifications.service';
import { claimProactiveSlot } from '../../src/modules/notifications/notification-proactive-cap';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { ViewedPriceNoticeService, VIEWED_PRICE_NOTICE_TEMPLATE } from '../../src/modules/lifecycle/viewed-price-notice.service';
import { RemarketingService } from '../../src/modules/lifecycle/remarketing.service';
import type { ZnsClient } from '../../src/modules/integrations/zns/zns.client';
import { createUser, randCode, warmPool, uniquePhone } from './helpers';

/**
 * C-T-NOTIFY-FOLLOW trên Postgres THẬT: notification_logs của tài khoản nguồn đã gộp nằm lại ở id nguồn, nên mọi chỗ chống gửi trùng/trần phải tra theo cả họ
 * đã gộp về đích: khoá + so log ZNS lúc gửi, giành lượt tin chủ động, tin đóng đơn, món đã báo giá, tin nhắc giỏ.
 */
describe('tin gửi khách theo họ tài khoản đã gộp (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: NotificationsService;
  const send = jest.fn().mockResolvedValue({ ok: true });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    svc = new NotificationsService(prisma, { sendTemplate: send } as unknown as ZnsClient, { recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService);
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  beforeEach(() => send.mockClear());

  const pair = async () => {
    const target = await createUser(prisma, { phone: uniquePhone() });
    const source = await createUser(prisma, { phone: uniquePhone() });
    await prisma.user.update({ where: { id: source.id }, data: { mergedIntoId: target.id } });
    return { target, source };
  };
  const znsLog = (userId: string, key: string, status: string) =>
    prisma.notificationLog.create({ data: { userId, templateCode: 'IT_FAMILY', channel: 'ZNS', payload: { data: { n: '1' }, dedupeKey: key }, status } });
  const jobOf = (logId: string): ZnsSendJobData => ({ notificationLogId: logId, templateId: 'zt', templateData: { n: '1' } });

  it('1a: log SENT cùng khoá ở NGUỒN, log PENDING ở ĐÍCH: gửi ZNS của đích bị bỏ qua, không gọi Zalo', async () => {
    const { target, source } = await pair();
    const key = `it-fam-a:${randCode(8)}`;
    await znsLog(source.id, key, 'SENT');
    const mine = await znsLog(target.id, key, 'PENDING');
    expect(await svc.deliverZns(jobOf(mine.id), false)).toBe('SKIPPED');
    expect(send).not.toHaveBeenCalled();
  });

  it('1b: log PENDING mang id NGUỒN (xếp trước khi gộp), log SENT cùng khoá ở ĐÍCH: bỏ qua, không gọi Zalo', async () => {
    const { target, source } = await pair();
    const key = `it-fam-b:${randCode(8)}`;
    await znsLog(target.id, key, 'SENT');
    const mine = await znsLog(source.id, key, 'PENDING');
    expect(await svc.deliverZns(jobOf(mine.id), false)).toBe('SKIPPED');
    expect(send).not.toHaveBeenCalled();
  });

  it('1c: không có log nào khác: vẫn gửi bình thường (không chặn nhầm)', async () => {
    const { target } = await pair();
    const mine = await znsLog(target.id, `it-fam-c:${randCode(8)}`, 'PENDING');
    expect(await svc.deliverZns(jobOf(mine.id), false)).toBe('SENT');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('3: hết lượt trong ngày vì bộ đếm ở nguồn, tin chủ động kém ưu tiên đang chờ ở NGUỒN: tin ưu tiên của đích giành được lượt đó', async () => {
    const { target, source } = await pair();
    const dayKey = '2026-11-17';
    await prisma.$executeRaw`INSERT INTO "notification_proactive_counters" ("userId", "dayKey", "count") VALUES (${source.id}, ${dayKey}::date, 1)`;
    const old = await prisma.notificationLog.create({
      data: { userId: source.id, templateCode: 'COMMUNITY_POST_LIKED', channel: 'ZNS', status: 'PENDING', payload: { data: {}, proactive: { dayKey, group: 'social' } } },
    });
    const slot = await prisma.$transaction((tx) =>
      claimProactiveSlot(tx, { userId: target.id, userIds: [target.id, source.id], dayKey, group: 'restock', templateCode: 'RESTOCK_AVAILABLE', limits: { perDay: 1, perWeek: 4 }, releasedPayload: () => undefined }),
    );
    expect(slot).toEqual({ ok: true, preempted: { id: old.id, templateCode: 'COMMUNITY_POST_LIKED' } });
    expect((await prisma.notificationLog.findUniqueOrThrow({ where: { id: old.id } })).status).toBe('FAILED');
  });

  it('4a: tin đóng đơn đã gửi cho NGUỒN trước khi gộp: closureNoticeSent của đích thấy, không gửi bù lần hai', async () => {
    const { target, source } = await pair();
    const code = `IT${randCode(6)}`;
    await prisma.notificationLog.create({ data: { userId: source.id, templateCode: 'ORDER_CANCELLED', channel: 'INAPP', payload: { data: { order_code: code } }, status: 'SENT' } });
    const check = (OrderStatusService.prototype as unknown as { closureNoticeSent: (this: unknown, u: string, c: string, s: Date) => Promise<boolean> }).closureNoticeSent;
    expect(await check.call({ prisma }, target.id, code, new Date(Date.now() - 60_000))).toBe(true);
    expect(await check.call({ prisma }, target.id, `${code}X`, new Date(Date.now() - 60_000))).toBe(false);
  });

  it('4b: món đã báo giá cho NGUỒN: seenProducts của đích có món đó', async () => {
    const { target, source } = await pair();
    await prisma.notificationLog.create({ data: { userId: source.id, templateCode: VIEWED_PRICE_NOTICE_TEMPLATE, channel: 'INAPP', payload: { data: { product_id: 'prod-x' } }, status: 'SENT' } });
    const seen = (ViewedPriceNoticeService.prototype as unknown as { seenProducts: (this: unknown, ids: string[], families: Awaited<ReturnType<typeof mergedFamilies>>, now: Date) => Promise<Map<string, Set<string>>> }).seenProducts;
    const out = await seen.call({ prisma }, [target.id], await mergedFamilies(prisma, [target.id]), new Date());
    expect([...(out.get(target.id) ?? [])]).toEqual(['prod-x']);
  });

  it("4b': seenProducts([nguồn, đích]) (dòng xem ở cả hai): log báo ở NGUỒN được ghi nhận về ĐÍCH", async () => {
    const { target, source } = await pair();
    await prisma.notificationLog.create({ data: { userId: source.id, templateCode: VIEWED_PRICE_NOTICE_TEMPLATE, channel: 'INAPP', payload: { data: { product_id: 'prod-y' } }, status: 'SENT' } });
    const seen = (ViewedPriceNoticeService.prototype as unknown as { seenProducts: (this: unknown, ids: string[], families: Awaited<ReturnType<typeof mergedFamilies>>, now: Date) => Promise<Map<string, Set<string>>> }).seenProducts;
    const out = await seen.call({ prisma }, [target.id], await mergedFamilies(prisma, [source.id, target.id]), new Date());
    expect([...(out.get(target.id) ?? [])]).toEqual(['prod-y']);
  });

  it('4c: tin nhắc giỏ trong ngày đã gửi cho NGUỒN: danh sách trần có cả id đích', async () => {
    const { target, source } = await pair();
    await prisma.notificationLog.create({ data: { userId: source.id, templateCode: 'CART_ABANDONED', channel: 'INAPP', payload: { data: {} }, status: 'SENT' } });
    const capped = (RemarketingService.prototype as unknown as { recentCartAbandonUserIds: (this: unknown, nowMs: number) => Promise<string[]> }).recentCartAbandonUserIds;
    const ids = await capped.call({ prisma }, Date.now());
    expect(ids).toEqual(expect.arrayContaining([source.id, target.id]));
  });
});
