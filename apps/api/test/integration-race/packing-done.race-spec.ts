import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AdminService } from '../../src/modules/admin/admin.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { PackingLookupService } from '../../src/modules/staff/packing/packing-lookup.service';
import { createOrder, createUser, randCode, warmPool } from './helpers';

/** Bàn đóng gói làm trọn việc: nút «Đã đóng gói» và hàng đợi `to_pack` dùng chung một luật, đổi trạng thái qua AdminService.updateOrderStatus. */
describe('Đóng gói trọn việc (real Postgres)', () => {
  let prisma: PrismaService;
  let admin: AdminService;
  let lookup: PackingLookupService;
  const notify = jest.fn().mockResolvedValue(undefined);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const notifications = { notify, notifySafe: notify } as never;
    const reversal = new OrderReversalService({ restore: jest.fn() } as never, { release: jest.fn() } as never);
    const status = new OrderStatusService(prisma, {} as never, {} as never, notifications, reversal, undefined, new AnalyticsEventsService(prisma));
    const config = { get: async (key: string, fallback: unknown) => (key === 'packing.photos_enabled' ? true : fallback) } as never;
    admin = new AdminService(prisma, config, {} as never, {} as never, notifications, reversal, status, {} as never, {} as never, {} as never);
    lookup = new PackingLookupService(prisma, config);
    for (const svc of [admin, status]) jest.spyOn((svc as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const HOUR = 3_600_000;

  it('hàng đợi to_pack có đúng những đơn mà Bàn đóng gói cho bấm nút, đơn cũ nhất đứng đầu', async () => {
    const tok = randCode(8);
    const buyer = await createUser(prisma, { fullName: `Dong goi ${tok}` });
    const line = (backorderedQty = 0) => ({ create: [{ variationId: `v-${tok}`, productName: 'Xà phòng', variationName: 'Bánh 100g', unitPrice: 50_000, quantity: 2, total: 100_000, backorderedQty }] });
    const mk = (name: string, ageHours: number, data: Partial<Prisma.OrderUncheckedCreateInput> = {}) =>
      createOrder(prisma, { userId: buyer.id, status: 'CONFIRMED', items: line(), createdAt: new Date(Date.now() - ageHours * HOUR), ...data, code: `ITP${tok}${name}` });
    await mk('NEW', 1);
    await mk('OLD', 900);
    await mk('PAID', 30, { paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' });
    await mk('CREDIT', 5, { type: 'DEALER', paymentMethod: 'BANK_TRANSFER' });
    await mk('SHORT', 40, { type: 'DEALER', paymentMethod: 'BANK_TRANSFER', items: line(1) });
    await mk('UNPAID', 41, { paymentMethod: 'ZALOPAY' });
    await mk('REFUND', 42, { paymentMethod: 'BANK_TRANSFER', paymentStatus: 'REFUNDED' });
    await mk('PARTNER', 43, { fulfiller: 'MERCHANT' });
    await mk('WAIT', 44, { status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER' });
    for (const status of ['PACKED', 'SHIPPING', 'DELIVERED', 'CANCELLED', 'RETURNED'] as const) await mk(status, 45, { status });

    const page = (await admin.listOrders(1, 100, 'CONFIRMED', tok, undefined, undefined, undefined, undefined, undefined, undefined, { queue: 'to_pack', order: 'asc' })) as unknown as { data: { code: string }[] };
    expect(page.data.map((o) => o.code.slice(`ITP${tok}`.length))).toEqual(['OLD', 'PAID', 'CREDIT', 'NEW']);

    const all = await prisma.order.findMany({ where: { userId: buyer.id }, select: { code: true } });
    const packable: string[] = [];
    for (const { code } of all) {
      const r = await lookup.lookup(code);
      if (r.result === 'MATCHED' && r.canPack) packable.push(code);
    }
    expect(packable.sort()).toEqual(page.data.map((o) => o.code).sort());
  });

  it('hai người bấm cùng lúc: đơn sang PACKED một lần, một dòng lịch sử ghi đúng người, đơn rời hàng đợi', async () => {
    const buyer = await createUser(prisma, { role: 'CUSTOMER' });
    const staff = await Promise.all([createUser(prisma, { role: 'STAFF' }), createUser(prisma, { role: 'STAFF' })]);
    const order = await createOrder(prisma, { userId: buyer.id, status: 'CONFIRMED' });
    notify.mockClear();
    const done = await Promise.all(staff.map((s) => admin.updateOrderStatus({ id: s.id, role: 'STAFF', staffPermissions: ['KHO'] }, order.code, 'PACKED')));
    expect(done.map((o) => o.status)).toEqual(['PACKED', 'PACKED']);
    const history = await prisma.orderStatusHistory.findMany({ where: { orderId: order.id } });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ fromStatus: 'CONFIRMED', toStatus: 'PACKED', actorType: 'ADMIN' });
    expect(staff.map((s) => s.id)).toContain(history[0]!.actorId);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(await lookup.lookup(order.code)).toMatchObject({ status: 'PACKED', canPack: false, blockReason: null });
  });

  it('đơn bị huỷ sau khi quét: bấm nút báo lỗi 400, không đổi đơn', async () => {
    const buyer = await createUser(prisma, { role: 'CUSTOMER' });
    const kho = await createUser(prisma, { role: 'STAFF' });
    const order = await createOrder(prisma, { userId: buyer.id, status: 'CONFIRMED' });
    await prisma.order.update({ where: { id: order.id }, data: { status: 'CANCELLED', reversalEffectsAt: new Date() } });
    await expect(admin.updateOrderStatus({ id: kho.id, role: 'STAFF', staffPermissions: ['KHO'] }, order.code, 'PACKED')).rejects.toMatchObject({ status: 400 });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('CANCELLED');
  });
});
