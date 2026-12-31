import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AdminOrderDeleteService } from '../../src/modules/admin/admin-order-delete.service';
import { ORDER_DELETE_FLAG } from '../../src/modules/orders/order-delete';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { recordCumulativeLatePayment } from '../../src/modules/orders/refund-queue';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { PancakeProcessor } from '../../src/modules/integrations/pancake/pancake.processor';
import { pancakeDedupeKey } from '../../src/modules/integrations/pancake/pancake-webhook-dedupe';
import type { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import type { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import type { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { createOrder, createUser, randCode, setConfig, warmPool } from './helpers';

/**
 * Xoá mềm đơn đã huỷ trên Postgres THẬT: middleware ẩn đơn khỏi danh sách/đếm nhưng tra theo khoá duy nhất vẫn thấy, trigger hiện lại
 * đơn có biến động tiền, và không đơn nào ngoài "đã huỷ, chưa thu tiền" bị xoá.
 */
describe('Admin xoá đơn đã huỷ (real Postgres)', () => {
  let prisma: PrismaService;
  let service: AdminOrderDeleteService;
  let adminId: string;
  let userId: string;
  const orderIds: string[] = [];

  const order = async (data: Record<string, unknown> = {}) => {
    const o = await createOrder(prisma, { userId, status: 'CANCELLED', ...data });
    orderIds.push(o.id);
    return o;
  };
  const visible = () => prisma.order.count({ where: { userId } });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    await setConfig(prisma, ORDER_DELETE_FLAG, true);
    adminId = (await createUser(prisma, { role: 'ADMIN' })).id;
    userId = (await createUser(prisma)).id;
    service = new AdminOrderDeleteService(prisma, new SystemConfigService(prisma));
  });

  afterAll(async () => {
    if (!prisma) return;
    await setConfig(prisma, ORDER_DELETE_FLAG, false);
    await prisma.adminAuditLog.deleteMany({ where: { actorId: adminId } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, adminId] } } });
    await prisma.$disconnect();
  });

  it('chỉ xoá đơn đã huỷ chưa thu tiền; đơn còn lại giữ nguyên và có lý do', async () => {
    const dead = await order();
    const live = await order({ status: 'CONFIRMED' });
    const paid = await order({ paymentStatus: 'PAID', paymentMethod: 'BANK_TRANSFER' });
    const before = await visible();

    const res = await service.remove(adminId, [dead.id, live.id, paid.id]);

    expect(res.deleted.map((d) => d.id)).toEqual([dead.id]);
    expect(res.skipped.map((s) => s.reason)).toEqual(['Chỉ xoá đơn đã huỷ', 'Đơn đã có tiền']);
    expect(await visible()).toBe(before - 1);
    expect(await prisma.order.findFirst({ where: { code: dead.code } })).toBeNull();
    // Tra theo khoá duy nhất (idempotency, webhook) vẫn thấy.
    expect(await prisma.order.findUnique({ where: { code: dead.code } })).not.toBeNull();
    const grouped = await prisma.order.groupBy({ by: ['status'], where: { userId }, _count: { _all: true } });
    // Còn đúng đơn "đã huỷ nhưng đã thu tiền".
    expect(grouped.find((g) => g.status === 'CANCELLED')?._count._all).toBe(1);
    expect(await prisma.adminAuditLog.count({ where: { action: 'ORDER_DELETE', targetIds: { has: dead.id } } })).toBe(1);
  });

  it('trong giao dịch tương tác cũng ẩn', async () => {
    const dead = await order();
    await service.remove(adminId, [dead.id]);
    expect(await prisma.$transaction((tx) => tx.order.findFirst({ where: { id: dead.id } }))).toBeNull();
  });

  it('bấm hai lần chỉ xoá một lần, khôi phục đưa đơn về', async () => {
    const dead = await order();
    const [a, b] = await Promise.all([service.remove(adminId, [dead.id]), service.remove(adminId, [dead.id])]);
    expect(a.deleted.length + b.deleted.length).toBe(1);

    await service.restore(adminId, dead.id);

    expect(await prisma.order.findFirst({ where: { id: dead.id } })).not.toBeNull();
    await expect(service.restore(adminId, dead.id)).rejects.toThrow('Đã xoá');
  });

  it('đơn đã xoá mà tiền về thì tự hiện lại', async () => {
    const dead = await order({ paymentMethod: 'BANK_TRANSFER' });
    await service.remove(adminId, [dead.id]);

    await prisma.order.update({ where: { id: dead.id }, data: { paymentUnlinkedAt: new Date() } });

    expect((await prisma.order.findUniqueOrThrow({ where: { id: dead.id } })).deletedAt).toBeNull();
  });

  it('chuyển khoản trễ tạo khoản hoàn thì đơn hiện lại cho khách', async () => {
    const dead = await order({ paymentMethod: 'BANK_TRANSFER' });
    await service.remove(adminId, [dead.id]);

    const row = await prisma.order.findUniqueOrThrow({ where: { id: dead.id } });
    const amount = await recordCumulativeLatePayment(
      { prisma, logger: { warn: () => undefined, log: () => undefined } },
      row,
      { reportedTotal: row.total, source: 'PANCAKE' },
    );

    expect(amount).toBe(row.total);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: dead.id } })).deletedAt).toBeNull();
    await prisma.orderCustomerRefund.deleteMany({ where: { orderId: dead.id } });
  });

  const statusService = () => {
    const done = jest.fn().mockResolvedValue(undefined);
    const notifications = { notify: done, notifySafe: done } as unknown as NotificationsService;
    const loyalty = { creditOrderPoints: done, reverseOrderPoints: done, refundRedeemedPoints: done } as unknown as LoyaltyService;
    const affiliate = { lockCommissionsForOrder: done, grantReferralReward: done, reverseCommissionsForOrder: done } as unknown as AffiliateService;
    const reversal = new OrderReversalService({ restore: done } as unknown as FlashSaleService, new CouponsService(prisma));
    return {
      notifications,
      status: new OrderStatusService(prisma, loyalty, affiliate, notifications, reversal, undefined, new AnalyticsEventsService(prisma)),
    };
  };

  async function webhook(body: Record<string, unknown>) {
    const { notifications, status } = statusService();
    const proc = new PancakeProcessor(prisma, notifications, status, { alert: jest.fn().mockResolvedValue(undefined) } as never);
    const event = await prisma.pancakeWebhookEvent.create({
      data: { eventType: 'orders', dedupeKey: pancakeDedupeKey('orders', body), rawPayload: body as object, status: 'RECEIVED' },
    });
    await proc.process({ data: { eventId: event.id } } as never);
    return prisma.pancakeWebhookEvent.findUniqueOrThrow({ where: { id: event.id } });
  }

  const deletedPushed = async (data: Record<string, unknown> = {}) => {
    const pancakeOrderId = `it-del-${randCode(8)}`;
    const dead = await order({ pancakeOrderId, ...data });
    expect((await service.remove(adminId, [dead.id])).deleted).toHaveLength(1);
    return { ...dead, pancakeOrderId };
  };
  const reload = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });

  it('webhook Pancake "đã huỷ" hay "đã xoá" tới đơn đã xoá: xử lý xong, đơn vẫn ẩn', async () => {
    const dead = await deletedPushed();
    for (const s of [6, 7]) {
      const event = await webhook({ type: 'orders', id: dead.pancakeOrderId, status: s, note: `Order code: ${dead.code}` });
      expect(event.status).not.toBe('FAILED');
    }
    expect((await reload(dead.id)).deletedAt).not.toBeNull();
  });

  it('webhook Pancake "đã gửi hàng" tới đơn đã xoá: không lỗi, đơn hiện lại để xử lý', async () => {
    const dead = await deletedPushed();
    const event = await webhook({ type: 'orders', id: dead.pancakeOrderId, status: 2, note: `Order code: ${dead.code}` });

    expect(event.status).not.toBe('FAILED');
    const after = await reload(dead.id);
    expect(after.deletedAt).toBeNull();
    expect(after.pancakeAttention).not.toBeNull();
  });

  it('webhook mang tiền chuyển khoản tới đơn đã xoá: ghi khoản hoàn, đơn hiện lại', async () => {
    const dead = await deletedPushed({ paymentMethod: 'BANK_TRANSFER' });
    const event = await webhook({ type: 'orders', id: dead.pancakeOrderId, status: 6, bank_payment: dead.total, note: `Order code: ${dead.code}` });

    expect(event.status).not.toBe('FAILED');
    expect((await reload(dead.id)).deletedAt).toBeNull();
    expect(await prisma.orderCustomerRefund.count({ where: { orderId: dead.id } })).toBe(1);
    await prisma.orderCustomerRefund.deleteMany({ where: { orderId: dead.id } });
  });

  it('huỷ đơn còn lại của lượt tách kiện vẫn trả mã giảm giá nằm ở đơn đã xoá', async () => {
    const group = `grp-${randCode(8)}`;
    const coupon = await prisma.coupon.create({
      data: { code: `ITDEL${randCode(6)}`.toUpperCase(), type: 'AMOUNT', value: 10_000, startAt: new Date(), endAt: new Date(Date.now() + 864e5), usageLimit: 5, usedCount: 1, scope: 'PUBLIC' },
    });
    const holder = await order({ checkoutGroup: group, couponCode: coupon.code });
    const sibling = await order({ checkoutGroup: group, status: 'CONFIRMED' });
    await prisma.couponRedemption.create({ data: { couponId: coupon.id, userId, orderId: holder.id } });
    expect((await service.remove(adminId, [holder.id])).deleted).toHaveLength(1);

    await statusService().status.setStatus(sibling.id, 'CANCELLED', { actorType: 'ADMIN' });

    expect(await prisma.couponRedemption.count({ where: { couponId: coupon.id } })).toBe(0);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(0);
    await prisma.coupon.delete({ where: { id: coupon.id } });
  });

  it('đơn chuyển khoản huỷ chưa đủ 7 ngày không nằm trong lượt xoá hết; đủ 7 ngày thì có', async () => {
    const fresh = await order({ paymentMethod: 'BANK_TRANSFER' });
    const old = await order({ paymentMethod: 'BANK_TRANSFER' });
    await prisma.orderStatusHistory.create({
      data: { orderId: old.id, fromStatus: 'PENDING_PAYMENT', toStatus: 'CANCELLED', actorType: 'SYSTEM', createdAt: new Date(Date.now() - 8 * 864e5) },
    });

    const ids = (await service.overview()).deletable.map((o) => o.id);

    expect(ids).toContain(old.id);
    expect(ids).not.toContain(fresh.id);
    expect((await service.remove(adminId, [fresh.id])).deleted).toHaveLength(1);
  });

  it('ghi cột không liên quan tiền/trạng thái thì vẫn ẩn', async () => {
    const dead = await order();
    await service.remove(adminId, [dead.id]);
    await prisma.order.update({ where: { id: dead.id }, data: { pancakeDeleteStatus: 'DELETED' } });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: dead.id } })).deletedAt).not.toBeNull();
  });
});
