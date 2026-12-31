import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AdminOrderDeleteService } from '../../src/modules/admin/admin-order-delete.service';
import { ORDER_DELETE_FLAG } from '../../src/modules/orders/order-delete';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { recordCumulativeLatePayment } from '../../src/modules/orders/refund-queue';
import { InvalidOrderTransitionError } from '../../src/modules/orders/order-transition';
import { INCLUDE_DELETED } from '../../src/prisma/soft-delete';
import { createOrder, createUser, setConfig, warmPool } from './helpers';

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
    expect(grouped.find((g) => g.status === 'CANCELLED')).toBeUndefined();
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

  it('webhook đổi trạng thái tới đơn đã xoá không báo "không tìm thấy"', async () => {
    const dead = await order();
    await service.remove(adminId, [dead.id]);
    const n = {} as never;
    const status = new OrderStatusService(prisma, n, n, n, n);

    await expect(status.setStatus(dead.id, 'SHIPPING', { actorType: 'PANCAKE' })).rejects.toThrow(InvalidOrderTransitionError);
  });

  it('đếm đơn cùng lượt đặt khi trả mã vẫn thấy đơn đã xoá', async () => {
    const group = `grp-${Date.now()}`;
    const dead = await order({ checkoutGroup: group });
    await order({ checkoutGroup: group });
    await service.remove(adminId, [dead.id]);

    expect(await prisma.order.count({ where: { checkoutGroup: group } })).toBe(1);
    expect(await prisma.order.count({ where: { checkoutGroup: group, ...INCLUDE_DELETED } })).toBe(2);
  });

  it('ghi cột không liên quan tiền/trạng thái thì vẫn ẩn', async () => {
    const dead = await order();
    await service.remove(adminId, [dead.id]);
    await prisma.order.update({ where: { id: dead.id }, data: { pancakeDeleteStatus: 'DELETED' } });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: dead.id } })).deletedAt).not.toBeNull();
  });
});
