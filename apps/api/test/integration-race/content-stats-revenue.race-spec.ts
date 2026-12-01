import { PrismaService } from '../../src/prisma/prisma.service';
import { ContentEventsService } from '../../src/modules/clips/content-events.service';
import { PILOT_CLEANUP_ACTION } from '../../src/modules/admin/golive/golive-pilot';
import { createOrder, createUser, randCode, warmPool } from './helpers';

/**
 * "Hiệu quả" của Cẩm nang dùng đúng luật Doanh thu của admin (REVENUE_ORDER_SQL) trên Postgres THẬT: chỉ đơn đã thu tiền (không huỷ/trả/hoàn,
 * không treo chờ thanh toán, không phải đơn thử đã dọn), trừ phần đã hoàn của lần trả một phần; một lần thanh toán tách nhiều đơn giao là MỘT đơn.
 * Mã nội dung ngẫu nhiên và khoảng ngày năm 2017 không spec nào dùng nên không phụ thuộc dữ liệu có sẵn.
 */
describe('ContentEventsService.stats theo luật Doanh thu (real Postgres)', () => {
  let prisma: PrismaService;
  let svc: ContentEventsService;
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const auditIds: string[] = [];
  // 05:00Z = 12:00 giờ VN ngày 20/02/2017.
  const DAY = new Date('2017-02-20T05:00:00Z');
  const videoId = `it${randCode(10).toLowerCase()}`;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    svc = new ContentEventsService(prisma);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$transaction([
        prisma.adminAuditLog.deleteMany({ where: { id: { in: auditIds } } }),
        prisma.returnRequest.deleteMany({ where: { orderId: { in: orderIds } } }),
        prisma.order.deleteMany({ where: { id: { in: orderIds } } }),
        prisma.user.deleteMany({ where: { id: { in: userIds } } }),
      ]);
    }
    await prisma?.$disconnect();
  });

  it('đếm đơn đã thu theo checkoutGroup, doanh thu trừ hoàn một phần; huỷ, trả, hoàn, chờ thanh toán và đơn thử đã dọn không vào số', async () => {
    const buyer = await createUser(prisma, { role: 'CUSTOMER', createdAt: DAY });
    userIds.push(buyer.id);
    const mk = async (over: Partial<Parameters<typeof createOrder>[1]>) => {
      const o = await createOrder(prisma, { userId: buyer.id, createdAt: DAY, contentSourceType: 'VIDEO', contentSourceId: videoId, ...over });
      orderIds.push(o.id);
      return o;
    };
    const group = `grp-${randCode(8)}`;
    await mk({ status: 'CONFIRMED', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', total: 30_000, subtotal: 30_000, checkoutGroup: group });
    await mk({ status: 'CONFIRMED', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', total: 20_000, subtotal: 20_000, checkoutGroup: group });
    await mk({ status: 'DELIVERED', paymentMethod: 'COD', paymentStatus: 'UNPAID', total: 40_000, subtotal: 40_000 });
    const partial = await mk({ status: 'DELIVERED', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', total: 100_000, subtotal: 100_000 });
    await prisma.returnRequest.create({ data: { orderId: partial.id, userId: buyer.id, reason: 'IT', status: 'APPROVED', refundAmount: 30_000 } });
    await prisma.returnRequest.create({ data: { orderId: partial.id, userId: buyer.id, reason: 'IT', status: 'REQUESTED', refundAmount: 99_000 } });

    await mk({ status: 'CANCELLED', paymentMethod: 'ZALOPAY', paymentStatus: 'REFUNDED', total: 11_000, subtotal: 11_000 });
    await mk({ status: 'CANCELLED', paymentMethod: 'COD', paymentStatus: 'UNPAID', total: 12_000, subtotal: 12_000 });
    await mk({ status: 'RETURNED', paymentMethod: 'COD', paymentStatus: 'REFUNDED', total: 13_000, subtotal: 13_000 });
    await mk({ status: 'DELIVERED', paymentMethod: 'ZALOPAY', paymentStatus: 'REFUNDED', total: 14_000, subtotal: 14_000 });
    await mk({ status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', total: 15_000, subtotal: 15_000 });
    await mk({ status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID', total: 16_000, subtotal: 16_000 });
    const pilot = await mk({ status: 'DELIVERED', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', total: 17_000, subtotal: 17_000 });
    const log = await prisma.adminAuditLog.create({
      data: { actorId: buyer.id, action: PILOT_CLEANUP_ACTION, targetType: 'ORDER', targetIds: [pilot.code], payload: { archived: [pilot.code] } },
      select: { id: true },
    });
    auditIds.push(log.id);

    const out = await svc.stats('2017-02-20', '2017-02-20');
    const row = out.items.find((r) => r.contentType === 'VIDEO' && r.contentId === videoId);
    // 1 lần thanh toán tách 2 đơn (50.000) + COD đã giao kho Tubu (40.000) + đơn trả một phần (100.000 - 30.000) = 3 đơn, 160.000
    expect(row).toMatchObject({ orders: 3, revenue: 50_000 + 40_000 + 70_000 });
  });
});
