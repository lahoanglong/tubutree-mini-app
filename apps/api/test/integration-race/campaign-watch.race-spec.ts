import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/prisma/prisma.service';
import { loadCampaignWatch, CAMPAIGN_WATCH_ENABLED_KEY } from '../../src/modules/admin/campaign-watch';
import { PILOT_CLEANUP_ACTION } from '../../src/modules/admin/golive/golive-pilot';
import { ServerErrorWindow } from '../../src/modules/ops/server-error-window';
import { createOrder, createUser, deleteItData, randCode, warmPool } from './helpers';

/**
 * W265: mọi số của trang admin "Theo dõi 12.12" (`loadCampaignWatch`) đối chiếu với dữ liệu mẫu đã biết trên Postgres THẬT.
 * Spec mock `$queryRaw` ở campaign-watch.spec.ts chỉ thấy hình câu truy vấn, không thấy sai kiểu/sai điều kiện thật.
 * Dùng ngày VN 12/12/2031 (xa mọi đơn của spec khác) nên các số theo ngày/giờ chỉ gồm dòng của spec này; riêng "hàng sắp hết" là toàn kho nên đo chênh lệch trước/sau.
 */
describe('w265: trang Theo dõi 12.12 đúng số trên DB thật', () => {
  let prisma: PrismaService;
  const tag = randCode(6);
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const productIds: string[] = [];
  const eventIds: string[] = [];
  const auditIds: string[] = [];

  // 00:00 giờ VN ngày 12/12/2031 = 17:00 UTC hôm trước.
  const dayStartUtc = Date.UTC(2031, 11, 12) - 7 * 3_600_000;
  const at = (hourVn: number, minute = 0) => new Date(dayStartUtc + hourVn * 3_600_000 + minute * 60_000);
  const NOW = at(13, 30);
  const config = { get: async <T,>(key: string, fallback?: T): Promise<T> => (key === CAMPAIGN_WATCH_ENABLED_KEY ? (true as T) : (fallback as T)) };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });

  afterAll(async () => {
    await prisma.analyticsEvent.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.adminAuditLog.deleteMany({ where: { id: { in: auditIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.variation.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await deleteItData(prisma, { userIds });
    await prisma?.$disconnect();
  });

  async function variation(name: string, suffix: string, stock: number, over: { isActive?: boolean; fulfilment?: 'TUBU' | 'MERCHANT' } = {}) {
    const p = await prisma.product.create({
      data: { pancakeId: `it-w265-p-${tag}-${suffix}`, brand: 'IT', slug: `it-w265-${tag}-${suffix}`, name, description: 'IT', basePrice: 100_000, fulfilment: over.fulfilment ?? 'TUBU' },
    });
    productIds.push(p.id);
    const v = await prisma.variation.create({
      data: { pancakeId: `it-w265-v-${tag}-${suffix}`, productId: p.id, sku: `W265-${tag}-${suffix}`, name: 'Chai', attributes: {}, retailPrice: 100_000, salePrice: 100_000, stock, isActive: over.isActive ?? true },
    });
    return { p, v };
  }

  it('thanh toán cổng, đơn theo giờ, món bán nhiều, hàng sắp hết, lỗi khách, lỗi máy chủ: từng số khớp dữ liệu mẫu', async () => {
    const user = await createUser(prisma);
    userIds.push(user.id);
    const mk = async (createdAt: Date, over: Record<string, unknown>) => {
      const o = await createOrder(prisma, { userId: user.id, createdAt, total: 100_000, ...over } as never);
      orderIds.push(o.id);
      return o;
    };
    const itemOf = async (orderId: string, variationId: string, productName: string, quantity: number, isGift = false) =>
      prisma.orderItem.create({
        data: { orderId, variationId, productName, variationName: 'Chai', unitPrice: 100_000, quantity, total: 100_000 * quantity, isGift },
      });

    const X = await variation(`IT-W265-X-${tag}`, 'x', 50);
    const Y = await variation(`IT-W265-Y-${tag}`, 'y', 50);
    const Z = await variation(`IT-W265-Z-${tag}`, 'z', 50);
    const G = await variation(`IT-W265-G-${tag}`, 'g', 50);

    // 5 đơn cổng trong 1 giờ qua (12:30–13:30): 2 trả được tiền, 2 không thu được tiền (huỷ khi UNPAID; paymentStatus FAILED), 1 còn đang chờ trả.
    const a1 = await mk(at(12, 55), { paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', status: 'CONFIRMED' });
    const a2 = await mk(at(13, 10), { paymentMethod: 'VNPAY', paymentStatus: 'PAID', status: 'CONFIRMED' });
    const a3 = await mk(at(13, 0), { paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID', status: 'CANCELLED' });
    const a4 = await mk(at(13, 5), { paymentMethod: 'VNPAY', paymentStatus: 'FAILED', status: 'CANCELLED' });
    const a5 = await mk(at(13, 20), { paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID', status: 'PENDING_PAYMENT' });
    // Sáng nay (ngoài 1 giờ qua): 1 huỷ chưa trả, 1 đã trả.
    const b1 = await mk(at(9, 0), { paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID', status: 'CANCELLED' });
    const b2 = await mk(at(9, 30), { paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', status: 'CONFIRMED' });
    // Không tính vào thanh toán cổng: COD / chuyển khoản huỷ chưa trả; đơn cổng của HÔM QUA; đơn cổng đã dọn khỏi sổ thử Giờ G.
    await mk(at(10, 0), { paymentMethod: 'COD', paymentStatus: 'UNPAID', status: 'CANCELLED' });
    await mk(at(11, 0), { paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', status: 'CANCELLED' });
    await mk(new Date(dayStartUtc - 30 * 60_000), { paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID', status: 'CANCELLED' });
    const pilot = await mk(at(12, 40), { paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID', status: 'CANCELLED' });
    const audit = await prisma.adminAuditLog.create({
      data: { actorId: user.id, action: PILOT_CLEANUP_ACTION, targetType: 'ORDER', targetIds: [pilot.code], payload: {} },
    });
    auditIds.push(audit.id);

    // Dòng hàng: X bán trong a1 (3), a2 (2), a5 (1) = 6 cái / 3 đơn; Y trong a2 (4); không tính: đơn huỷ a3 (X), đơn lỗi thanh toán a4 (Z), dòng quà (G).
    await itemOf(a1.id, X.v.id, X.p.name, 3);
    await itemOf(a2.id, X.v.id, X.p.name, 2);
    await itemOf(a5.id, X.v.id, X.p.name, 1);
    await itemOf(a2.id, Y.v.id, Y.p.name, 4);
    await itemOf(a3.id, X.v.id, X.p.name, 50);
    await itemOf(a4.id, Z.v.id, Z.p.name, 40);
    await itemOf(a1.id, G.v.id, G.p.name, 9, true);
    await itemOf(b1.id, Z.v.id, Z.p.name, 30);
    await itemOf(b2.id, Y.v.id, Y.p.name, 0 + 1);

    const before = await loadCampaignWatch(prisma, config, NOW, new ServerErrorWindow(at(0)));
    if (!before.enabled) throw new Error('phải bật');

    // Hàng sắp hết (≤ 5, đang bán, kho Tubu): 3 món đếm (0, 3, 5), 1 món hết hàng; không đếm: tồn 6, tắt bán, gian hàng đối tác.
    await variation(`IT-W265-L0-${tag}`, 'l0', 0);
    await variation(`IT-W265-L3-${tag}`, 'l3', 3);
    await variation(`IT-W265-L5-${tag}`, 'l5', 5);
    await variation(`IT-W265-L6-${tag}`, 'l6', 6);
    await variation(`IT-W265-Loff-${tag}`, 'loff', 0, { isActive: false });
    await variation(`IT-W265-Lmer-${tag}`, 'lmer', 0, { fulfilment: 'MERCHANT' });

    // Lỗi khách báo về (5 phút qua = 13:25–13:30): 3 ở /gio-hang, 1 không có đường dẫn, 1 cũ hơn 5 phút (không tính).
    const ev = async (receivedAt: Date, props: Record<string, unknown>) => {
      const e = await prisma.analyticsEvent.create({
        data: { eventId: randomUUID(), eventName: 'client_error', occurredAt: receivedAt, receivedAt, platform: 'web', props: props as never },
      });
      eventIds.push(e.id);
    };
    await ev(at(13, 26), { route: '/gio-hang' });
    await ev(at(13, 27), { route: '/gio-hang' });
    await ev(at(13, 29), { route: '/gio-hang' });
    await ev(at(13, 28), {});
    await ev(at(13, 20), { route: '/gio-hang' });

    // Lỗi máy chủ trong bộ nhớ: máy chủ khởi động 00:00, đã đủ 5 phút.
    const sw = new ServerErrorWindow(at(0));
    sw.record('POST /api/checkout/place-order', 500, at(13, 27));
    sw.record('POST /api/checkout/place-order', 503, at(13, 28));
    sw.record('GET /api/products/:slug', 500, at(13, 10));

    const r = await loadCampaignWatch(prisma, config, NOW, sw);
    if (!r.enabled) throw new Error('phải bật');

    // Thanh toán cổng: 1 giờ qua 5 đơn / 2 lỗi (40%); cả ngày 7 đơn / 3 lỗi (42,9%). Đơn COD, chuyển khoản, hôm qua, đã dọn sổ thử: không tính.
    expect(r.paymentFailure.lastHour).toEqual({ attempts: 5, failed: 2, failedPct: 40 });
    expect(r.paymentFailure.today).toEqual({ attempts: 7, failed: 3, failedPct: 42.9 });

    // Đơn theo giờ (không tính đơn huỷ/lỗi thanh toán): 09h 1 (b2), 12h 1 (a1), 13h 2 (a2, a5).
    const byHour = new Map(r.hourly.map((h) => [h.hour, h]));
    expect(r.hourly).toHaveLength(24);
    expect([byHour.get(9)?.orders, byHour.get(12)?.orders, byHour.get(13)?.orders]).toEqual([1, 1, 2]);
    expect(r.hourlyTotal).toEqual({ orders: 4, amount: 400_000 });
    expect(r.peakHour).toBe(13);

    // Món bán nhiều: X 6 cái / 3 đơn, Y 5 cái / 2 đơn (a2 4 + b2 1). Không có Z (đơn lỗi/huỷ) và G (quà).
    expect(r.topProducts).toEqual([
      { name: X.p.name, quantity: 6, orders: 3 },
      { name: Y.p.name, quantity: 5, orders: 2 },
    ]);

    expect(r.lowStock.count - before.lowStock.count).toBe(3);
    expect(r.lowStock.outOfStock - before.lowStock.outOfStock).toBe(1);
    expect(r.lowStock.threshold).toBe(5);
    const mine = r.lowStock.items.filter((i) => i.productName.includes(`-${tag}`));
    expect(mine.map((i) => i.stock).every((s) => s <= 5)).toBe(true);
    expect(mine.some((i) => i.productName.includes('L6') || i.productName.includes('Loff') || i.productName.includes('Lmer'))).toBe(false);

    expect(r.clientErrors).toEqual({
      windowMinutes: 5,
      total: 4,
      routes: [{ route: '/gio-hang', count: 3 }, { route: '(không rõ đường dẫn)', count: 1 }],
    });

    expect(r.serverErrors.partial).toBe(false);
    expect(JSON.stringify(r.serverErrors)).toContain('POST /api/checkout/place-order');
    expect(JSON.stringify(r.serverErrors)).not.toContain('GET /api/products/:slug');
    expect(() => JSON.stringify(r)).not.toThrow();
  });
});
