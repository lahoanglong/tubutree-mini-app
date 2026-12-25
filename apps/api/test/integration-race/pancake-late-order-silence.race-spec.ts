import type { Job } from 'bullmq';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PancakeProcessor } from '../../src/modules/integrations/pancake/pancake.processor';
import { MssOrderEventRecorder } from '../../src/modules/integrations/mss/mss-order-event.recorder';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createOrder, createUser, randCode, uniquePhone, warmPool } from './helpers';

const DAY = 86_400_000;
const REOPENED_KEY = 'pancake.webhook_reopened_at';

/**
 * Đơn đặt hơn 7 ngày trước mà nay Pancake mới báo trạng thái: đơn vẫn đổi trạng thái và làm đủ việc sau giao, nhưng khách không nhận tin
 * nào (trong app, ZNS, Zalo qua MSS), kể cả tin do cron gửi bù. NotificationsService, OrderStatusService và bộ ghi MSS là bản thật.
 */
describe('Webhook Pancake của đơn cũ không gửi tin khách (real Postgres)', () => {
  let prisma: PrismaService;
  let processor: PancakeProcessor;
  let orderStatus: OrderStatusService;
  let variationId: string;
  let config: SystemConfigService;
  const grantReferralReward = jest.fn();
  const creditOrderPoints = jest.fn();

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    config = new SystemConfigService(prisma);
    await config.set(REOPENED_KEY, '', 'it');
    const tag = randCode(8);
    const product = await prisma.product.create({
      data: {
        brand: 'IT',
        slug: `it-late-${tag.toLowerCase()}`,
        name: `Hàng IT ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        variations: { create: { sku: `ITLATE-${tag}`, name: 'Chai', attributes: {}, retailPrice: 100_000, stock: 50 } },
      },
      include: { variations: true },
    });
    variationId = product.variations[0]!.id;
    const recorder = new MssOrderEventRecorder(
      { isEnabled: async () => true, snapshot: async () => ({ orderEventsRolloutPct: 100, shortOrderLinks: false }) } as never,
      { assertCapability: async () => true } as never,
      { circuit: { isTripped: () => false } } as never,
      { enqueue: jest.fn() } as never,
      { get: () => 'test-secret' } as never,
    );
    await recorder.refreshGate();
    const analytics = new AnalyticsEventsService(prisma);
    const notifications = new NotificationsService(prisma, { sendTemplate: jest.fn().mockResolvedValue({ ok: true }) } as never, analytics);
    const loyalty = { creditOrderPoints, reverseOrderPoints: jest.fn().mockResolvedValue(undefined), pointsExpiresAt: async () => new Date() };
    const affiliate = {
      lockCommissionsForOrder: jest.fn().mockResolvedValue(0),
      grantReferralReward,
      reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
    };
    const reversal = new OrderReversalService({ restore: jest.fn() } as never, { release: jest.fn() } as never);
    orderStatus = new OrderStatusService(
      prisma,
      loyalty as never,
      affiliate as never,
      notifications,
      reversal,
      undefined,
      analytics,
      undefined,
      undefined,
      undefined,
      recorder,
      undefined,
      config,
    );
    processor = new PancakeProcessor(prisma, notifications, orderStatus, undefined, config);
  });

  beforeEach(() => {
    grantReferralReward.mockReset().mockResolvedValue(undefined);
    creditOrderPoints.mockReset().mockResolvedValue(true);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function placed(daysAgo: number, over: Partial<Prisma.OrderUncheckedCreateInput> = {}, role: 'CUSTOMER' | 'ADMIN' = 'CUSTOMER') {
    const user = await createUser(prisma, { role, phone: uniquePhone(), notifyOrderZalo: true });
    const order = await createOrder(prisma, {
      userId: user.id,
      status: 'CONFIRMED',
      paymentMethod: 'COD',
      platform: 'web',
      orderZaloConsent: true,
      orderZaloConsentAt: new Date(),
      createdAt: new Date(Date.now() - daysAgo * DAY),
      ...over,
    });
    // Bộ ghi MSS bỏ đơn không có món.
    await prisma.orderItem.create({ data: { orderId: order.id, variationId, productName: 'Nước giặt IT', variationName: 'Chai', unitPrice: 100_000, quantity: 1, total: 100_000 } });
    return prisma.order.update({ where: { id: order.id }, data: { pancakeOrderId: `pc-${order.code}` } });
  }

  async function deliver(order: { code: string }, payload: Record<string, unknown>) {
    const ev = await prisma.pancakeWebhookEvent.create({
      data: { eventType: 'orders', rawPayload: { id: `pc-${order.code}`, ...payload } as object, status: 'RECEIVED' },
    });
    await processor.process({ data: { eventId: ev.id } } as Job<{ eventId: string }>);
  }

  const noticesOf = async (userId: string) =>
    (await prisma.notificationLog.findMany({ where: { userId }, select: { templateCode: true } })).map((r) => r.templateCode);
  const zaloOf = async (orderId: string) =>
    (await prisma.mssOrderEventOutbox.findMany({ where: { orderId }, select: { eventType: true } })).map((r) => r.eventType);
  const fresh = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });

  it('đơn đặt hôm qua: Đã gửi hàng rồi Đã nhận vẫn báo khách trong app và Zalo như cũ', async () => {
    const o = await placed(1);
    await deliver(o, { status: 2 });
    await deliver(o, { status: 3 });
    expect((await fresh(o.id)).status).toBe('DELIVERED');
    expect(await noticesOf(o.userId)).toEqual(expect.arrayContaining(['ORDER_SHIPPING', 'ORDER_DELIVERED']));
    expect((await zaloOf(o.id)).sort()).toEqual(['order.delivered', 'order.shipping']);
    expect((await fresh(o.id)).reviewInvitedAt).toBeNull();
  });

  it('đơn đặt 20 ngày trước: đổi trạng thái, làm việc sau giao, không tin nào và không mời đánh giá muộn', async () => {
    const o = await placed(20);
    await deliver(o, { status: 2 });
    await deliver(o, { status: 3 });
    const after = await fresh(o.id);
    expect(after.status).toBe('DELIVERED');
    expect(after.deliveredEffectsAt).not.toBeNull();
    expect(creditOrderPoints).toHaveBeenCalledWith(o.id);
    expect(await noticesOf(o.userId)).toEqual([]);
    expect(await zaloOf(o.id)).toEqual([]);
    expect(after.reviewInvitedAt).not.toBeNull();
  });

  it('đơn cũ bị kho huỷ: huỷ và không báo khách', async () => {
    const o = await placed(20);
    await deliver(o, { status: 6 });
    expect((await fresh(o.id)).status).toBe('CANCELLED');
    expect(await noticesOf(o.userId)).toEqual([]);
    expect(await zaloOf(o.id)).toEqual([]);
  });

  it('đơn cũ chuyển khoản được Pancake ghi nhận tiền: lật đã trả, không báo khách', async () => {
    const o = await placed(20, { status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' });
    await deliver(o, { status: 1, bank_payment: o.total });
    expect(await fresh(o.id)).toMatchObject({ paymentStatus: 'PAID', status: 'CONFIRMED' });
    expect(await noticesOf(o.userId)).toEqual([]);
    expect(await zaloOf(o.id)).toEqual([]);
  });

  it('việc sau giao lỗi lần đầu, cron chạy lại: vẫn im với đơn cũ, vẫn báo với đơn mới', async () => {
    const old = await placed(20);
    const recent = await placed(1);
    creditOrderPoints.mockRejectedValue(new Error('tạm lỗi'));
    for (const o of [old, recent]) {
      await deliver(o, { status: 3 }).catch(() => undefined);
      expect(await fresh(o.id)).toMatchObject({ status: 'DELIVERED', deliveredEffectsAt: null });
    }
    creditOrderPoints.mockResolvedValue(true);
    await orderStatus.resyncDeliveredEffects(old.id);
    await orderStatus.resyncDeliveredEffects(recent.id);
    expect(await noticesOf(old.userId)).toEqual([]);
    expect(await noticesOf(recent.userId)).toContain('ORDER_DELIVERED');
  });

  it('cron chạy lại phần đảo sau huỷ: im với đơn cũ do Pancake huỷ, vẫn báo khi người của shop huỷ', async () => {
    const byPancake = await placed(20);
    await deliver(byPancake, { status: 6 });
    const byAdmin = await placed(20);
    await prisma.order.update({ where: { id: byAdmin.id }, data: { status: 'CANCELLED' } });
    await prisma.orderStatusHistory.create({ data: { orderId: byAdmin.id, fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', actorType: 'ADMIN' } });
    for (const o of [byPancake, byAdmin]) {
      await prisma.order.update({ where: { id: o.id }, data: { reversalEffectsAt: null } });
      await orderStatus.resyncReversalEffects(o.id);
    }
    expect(await noticesOf(byPancake.userId)).toEqual([]);
    expect(await noticesOf(byAdmin.userId)).toContain('ORDER_CANCELLED');
  });

  it('người của shop tự đổi trạng thái đơn cũ vẫn báo khách: luật chỉ dành cho trạng thái tới muộn từ Pancake', async () => {
    const o = await placed(20);
    await orderStatus.setStatus(o.id, 'SHIPPING', { actorType: 'ADMIN' });
    expect(await noticesOf(o.userId)).toContain('ORDER_SHIPPING');
    expect(await zaloOf(o.id)).toEqual(['order.shipping']);
  });

  it('chủ đơn cũ cũng là ADMIN: tin khách bị chặn, báo động vận hành về chính đơn đó vẫn tới', async () => {
    const o = await placed(20, {}, 'ADMIN');
    // Báo động chỉ gửi tối đa 20 người, mà DB dùng chung có thể đã có nhiều ADMIN của spec khác: tạm khoá họ để chủ đơn chắc chắn nằm trong số người nhận.
    const others = (await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'STAFF'] }, isBlocked: false, id: { not: o.userId } }, select: { id: true } })).map((u) => u.id);
    await prisma.user.updateMany({ where: { id: { in: others } }, data: { isBlocked: true } });
    try {
      await deliver(o, { status: 2 });
      await deliver(o, { status: 4 });
    } finally {
      await prisma.user.updateMany({ where: { id: { in: others } }, data: { isBlocked: false } });
      await prisma.user.update({ where: { id: o.userId }, data: { role: 'CUSTOMER' } });
    }
    const got = await noticesOf(o.userId);
    expect(got).toContain('OPS_PANCAKE_ALERT');
    expect(got.filter((t) => !t.startsWith('OPS_'))).toEqual([]);
  });

  describe('đã đặt mốc mở lại webhook', () => {
    const reopened = (daysAgo: number) => config.set(REOPENED_KEY, new Date(Date.now() - daysAgo * DAY).toISOString(), 'it');
    const paidByTransfer = { status: 'SHIPPING', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID', total: 100_000, subtotal: 100_000 } as const;
    const walletOf = async (userId: string) => (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).walletBalance;

    afterEach(() => config.set(REOPENED_KEY, '', 'it'));

    it('đơn chuyển khoản đặt sau mốc, ngày 12 hàng hoàn về kho: huỷ, tiền vào Ví và khách được báo', async () => {
      await reopened(30);
      const o = await placed(12, paidByTransfer);
      await deliver(o, { status: 5 });
      expect(await fresh(o.id)).toMatchObject({ status: 'CANCELLED', paymentStatus: 'REFUNDED' });
      expect(await walletOf(o.userId)).toBe(100_000);
      expect(await noticesOf(o.userId)).toContain('ORDER_CANCELLED');
      expect(await zaloOf(o.id)).toEqual(['order.cancelled']);
    });

    it('đơn đặt sau mốc, ngày 8 mới giao: có tin "Đã giao" trong app và Zalo, vẫn được mời đánh giá', async () => {
      await reopened(30);
      const o = await placed(8, { status: 'SHIPPING' });
      await deliver(o, { status: 3 });
      expect(await noticesOf(o.userId)).toContain('ORDER_DELIVERED');
      expect(await zaloOf(o.id)).toEqual(['order.delivered']);
      expect((await fresh(o.id)).reviewInvitedAt).toBeNull();
    });

    it('đơn đặt sau mốc, việc sau giao và phần đảo chạy lại bằng cron: vẫn báo khách', async () => {
      await reopened(30);
      const late = await placed(8, { status: 'SHIPPING' });
      creditOrderPoints.mockRejectedValue(new Error('tạm lỗi'));
      await deliver(late, { status: 3 }).catch(() => undefined);
      expect(await noticesOf(late.userId)).toEqual([]);
      creditOrderPoints.mockResolvedValue(true);
      await orderStatus.resyncDeliveredEffects(late.id);
      expect(await noticesOf(late.userId)).toContain('ORDER_DELIVERED');

      const closed = await placed(12);
      await prisma.order.update({ where: { id: closed.id }, data: { status: 'CANCELLED' } });
      await prisma.orderStatusHistory.create({ data: { orderId: closed.id, fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', actorType: 'PANCAKE' } });
      await orderStatus.resyncReversalEffects(closed.id);
      expect(await noticesOf(closed.userId)).toContain('ORDER_CANCELLED');
    });

    it('đơn đặt trước mốc và đã quá 7 ngày: vẫn im, kể cả giao ngày 8 và hoàn kho ngày 12', async () => {
      await reopened(1);
      const delivered = await placed(8, { status: 'SHIPPING' });
      await deliver(delivered, { status: 3 });
      const returned = await placed(12, paidByTransfer);
      await deliver(returned, { status: 5 });
      expect(await walletOf(returned.userId)).toBe(100_000);
      for (const o of [delivered, returned]) {
        expect(await noticesOf(o.userId)).toEqual([]);
        expect(await zaloOf(o.id)).toEqual([]);
      }
    });

    it('đơn đặt trước mốc nhưng chưa quá 7 ngày: vẫn báo như trước khi có mốc', async () => {
      await reopened(1);
      const o = await placed(3);
      await deliver(o, { status: 2 });
      expect(await noticesOf(o.userId)).toContain('ORDER_SHIPPING');
    });
  });
});
