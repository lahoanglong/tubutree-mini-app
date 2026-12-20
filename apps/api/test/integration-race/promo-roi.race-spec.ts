import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { PromoRoiService } from '../../src/modules/analytics/promo-roi.service';
import { createOrder, createUser, randCode } from './helpers';

/**
 * Hiệu quả vòng quay trên Postgres thật: sáu câu SQL thô (enum, cột camelCase, ép ::timestamp, ngày VN) ra đúng số trên một bộ dữ liệu
 * tính tay, gồm các ca dễ tính sai: đơn tách theo nơi giao kèm mã, mã FREESHIP vòng quay, quà mất do đơn huỷ sau khi gửi, đơn có trước
 * lượt quay đầu, đơn đạt ngưỡng shop vốn đã miễn phí giao. Sự kiện đặt ở năm 2040 để đơn của spec khác không lọt vào kỳ đo hay kỳ trước.
 */
describe('PromoRoiService (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: PromoRoiService;
  const tag = randCode(6);
  const H = 3_600_000;
  const D = 24 * H;
  // 01/03/2040 00:00 giờ VN, lệch thêm vài phút ngẫu nhiên (dưới 1 giờ) để hai lần chạy song song không đè kỳ đo của nhau.
  const MIDNIGHT = Date.parse('2040-02-29T17:00:00Z');
  const S = new Date(MIDNIGHT + (parseInt(tag, 36) % 60) * 60_000);
  // 04/03/2040 00:00 giờ VN: kỳ đo gồm đúng 3 ngày VN.
  const NOW = new Date(MIDNIGHT + 3 * D);
  const at = (ms: number) => new Date(S.getTime() + ms);
  const SHOP_FREE = 300_000;
  const config = {
    get: async (key: string, fallback: unknown) =>
      ({ 'loyalty.vnd_per_point_redeem': 2, 'shipping.flat_fee_below_threshold': 19_000, 'shipping.free_threshold': SHOP_FREE })[key] ?? fallback,
  } as unknown as SystemConfigService;
  let eventId = '';
  const userIds: string[] = [];
  const orderIds: string[] = [];
  const couponCodes: string[] = [];
  let productId = '';

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    svc = new PromoRoiService(prisma, config);

    const event = await prisma.seasonalEvent.create({
      data: { slug: `it-roi-${tag.toLowerCase()}`, title: `ROI ${tag}`, startsAt: S, endsAt: at(5 * D), giftClaimExpireDays: 2, freeshipThresholdVnd: 199_000 },
    });
    eventId = event.id;
    const [a, b, c, n] = await Promise.all([createUser(prisma), createUser(prisma), createUser(prisma), createUser(prisma)]);
    userIds.push(a.id, b.id, c.id, n.id);
    const p = await prisma.product.create({
      data: { pancakeId: `it-roi-p-${tag}`, brand: 'IT', slug: `it-roi-${tag.toLowerCase()}`, name: `Quà ${tag}`, description: 'IT', basePrice: 50_000 },
    });
    productId = p.id;
    const v = await prisma.variation.create({
      data: { pancakeId: `it-roi-v-${tag}`, productId: p.id, sku: `ROI-${tag}`, name: 'Hộp', attributes: {}, retailPrice: 50_000, stock: 5 },
    });
    const amountCode = `QUA${tag}A`;
    const shipCode = `QUA${tag}F`;
    couponCodes.push(amountCode, shipCode);
    const coupon = (code: string, type: 'AMOUNT' | 'FREESHIP') =>
      prisma.coupon.create({ data: { code, type, value: type === 'AMOUNT' ? 20_000 : 0, startAt: S, endAt: at(40 * D), scope: 'USER_GROUP', scopeMeta: { userId: a.id } } });
    await coupon(amountCode, 'AMOUNT');
    await coupon(shipCode, 'FREESHIP');

    // A: 500 Điểm Xanh, một mã giảm tiền, một mã FREESHIP. B: hai quà hiện vật. N: quay SAU đơn đầu của mình. C không quay.
    const spin = (userId: string, i: number, createdAt: Date, extra: Record<string, unknown>) => ({
      eventId,
      userId,
      prizeId: `p-${i}`,
      prizeLabel: `giải ${i}`,
      requestKey: `it-roi-${i}-${tag}`,
      createdAt,
      prizeType: 'PHYSICAL_GIFT' as const,
      ...extra,
    });
    await prisma.seasonalEventSpin.createMany({
      data: [
        spin(a.id, 1, at(H), { prizeType: 'POINTS', pointsAmount: 500 }),
        spin(a.id, 2, at(2 * H), { prizeType: 'VOUCHER', couponCode: amountCode, milestoneAt: 3 }),
        spin(a.id, 3, at(2 * H + 30 * 60_000), { prizeType: 'VOUCHER', couponCode: shipCode, milestoneAt: 5 }),
        spin(b.id, 4, at(3 * H), {}),
        spin(b.id, 5, at(4 * H), { milestoneAt: 3 }),
        spin(n.id, 6, at(2 * D), { prizeType: 'POINTS', pointsAmount: 0 }),
      ],
    });
    const spinOf = (i: number) => prisma.seasonalEventSpin.findUniqueOrThrow({ where: { requestKey: `it-roi-${i}-${tag}` } });

    const mk = async (data: Parameters<typeof createOrder>[1]) => {
      const o = await createOrder(prisma, data);
      orderIds.push(o.id);
      return o;
    };
    // Kỳ trước: A 100k, C 100k (đều trả phí giao 19k).
    await mk({ userId: a.id, subtotal: 100_000, shippingFee: 19_000, total: 119_000, createdAt: at(-2 * D) });
    await mk({ userId: c.id, subtotal: 100_000, shippingFee: 19_000, total: 119_000, createdAt: at(-D) });
    // Ngày 0: A đặt một lần tách hai kiện, mã giảm 10% chia 20k cho kiện Tubu (mang mã) và 10k cho kiện gian hàng (không mang mã).
    const group = `IT${tag}G1`;
    await mk({ userId: a.id, code: group, checkoutGroup: group, subtotal: 250_000, couponCode: amountCode.toLowerCase(), couponDiscount: 20_000, discount: 20_000, shippingFee: 19_000, total: 249_000, createdAt: at(5 * H) });
    await mk({ userId: a.id, checkoutGroup: group, fulfiller: 'MERCHANT', subtotal: 100_000, couponDiscount: 10_000, discount: 10_000, shippingFee: 0, total: 90_000, createdAt: at(5 * H) });
    // Ngày 1: A dùng mã FREESHIP vòng quay (miễn 19k); đơn huỷ và chờ thanh toán không tính; N đặt 300k TRƯỚC khi quay (không thuộc vòng quay).
    await mk({ userId: a.id, subtotal: 150_000, couponCode: shipCode, shippingFee: 0, total: 150_000, createdAt: at(D + H) });
    await mk({ userId: a.id, subtotal: 500_000, shippingFee: 0, total: 500_000, status: 'CANCELLED', createdAt: at(D + 2 * H) });
    await mk({ userId: a.id, subtotal: 300_000, shippingFee: 0, total: 300_000, status: 'PENDING_PAYMENT', createdAt: at(D + 3 * H) });
    await mk({ userId: n.id, subtotal: 300_000, shippingFee: 0, total: 300_000, createdAt: at(D + 4 * H) });
    // B: quà đầu theo đơn bị huỷ sau khi đã gửi (quà mất, vẫn là chi phí); quà sau theo đơn 210k (dưới ngưỡng shop 300k: miễn phí giao nhờ sự kiện).
    const lost = await mk({ userId: b.id, subtotal: 120_000, shippingFee: 19_000, total: 139_000, status: 'CANCELLED', createdAt: at(D + 5 * H) });
    const giftOrder = await mk({ userId: b.id, subtotal: 210_000, shippingFee: 0, total: 210_000, createdAt: at(2 * D + H) });
    // Ngày 2: C 150k; N đặt 120k SAU khi quay.
    await mk({ userId: c.id, subtotal: 150_000, shippingFee: 19_000, total: 169_000, createdAt: at(2 * D + 2 * H) });
    await mk({ userId: n.id, subtotal: 120_000, shippingFee: 19_000, total: 139_000, createdAt: at(2 * D + 3 * H) });
    // Sau `now`: không thuộc kỳ đo.
    await mk({ userId: b.id, subtotal: 400_000, shippingFee: 0, total: 400_000, createdAt: at(3 * D + H) });

    const claim = async (i: number, orderId: string, status: 'REDEEMED' | 'CANCELLED') =>
      prisma.seasonalEventGiftClaim.create({
        data: { eventId, userId: b.id, spinId: (await spinOf(i)).id, prizeId: `p-${i}`, variationId: v.id, label: 'Hộp quà', status, phoneHash: `it-${tag}`, expiresAt: at(5 * D), orderId },
      });
    await claim(4, lost.id, 'CANCELLED');
    await claim(5, giftOrder.id, 'REDEEMED');
  });

  afterAll(async () => {
    await prisma.seasonalEventGiftClaim.deleteMany({ where: { eventId } });
    await prisma.seasonalEventSpin.deleteMany({ where: { eventId } });
    await prisma.seasonalEvent.deleteMany({ where: { id: eventId } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.coupon.deleteMany({ where: { code: { in: couponCodes } } });
    await prisma.variation.deleteMany({ where: { productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await moduleRef.close();
  });

  it('đúng số tính tay: chỉ đơn sau lượt quay đầu, chi phí đủ bốn phần, miễn phí giao chỉ phần do vòng quay, theo ngày VN', async () => {
    const out = await svc.getSnapshot(eventId, 30, NOW);

    const len = NOW.getTime() - S.getTime();
    expect(out.window).toEqual({ from: S.toISOString(), to: NOW.toISOString(), prevFrom: at(-len).toISOString(), prevTo: S.toISOString(), days: 3 });
    expect(out.assumptions).toEqual({ shipFeeVnd: 19_000, vndPerPoint: 2, shopFreeThresholdVnd: SHOP_FREE, marginPct: 30 });
    const w = out.wheel!;
    expect(w).toMatchObject({
      players: 3,
      // A, B, N (kiện Tubu sau khi quay); đơn 300k của N có trước lượt quay, kiện gian hàng 100k của A: không tính.
      buyers: 3,
      buyersOver: 2,
      overRatePct: 66.7,
      overRatePrevPct: 0,
      orders: 4,
      ordersOver: 2,
      giftOrders: 1,
      giftOrdersOver: 1,
      // Giá trị hàng Tubu trước mã và điểm: A 250k + 150k, B 210k, N 120k; kỳ trước A 100k. Khách không quay 100k → 150k.
      revenue: 730_000,
      revenuePrev: 100_000,
      baselineGrowth: 1.5,
      incrementalRevenue: 580_000,
      reliable: true,
    });
    // Quà 2 × 50k (một quà mất) + mã 20k + 10k cả nhóm đơn tách (một lần dùng mã; mã FREESHIP chỉ ở dòng miễn phí giao) + 500 điểm × 2đ
    // + miễn phí giao: đơn quà dưới ngưỡng shop 19k, mã FREESHIP 19k.
    expect(w.cost).toEqual({ gifts: 100_000, giftCount: 2, vouchers: 30_000, voucherOrders: 1, points: 1_000, freeship: 38_000, freeshipOrders: 2, total: 169_000 });
    expect(w.revenuePerCost).toBe(3.4);
    expect(w.profit).toBe(Math.round(580_000 * 0.3 - 169_000));
    const day = (k: number) => new Date(MIDNIGHT + 7 * H + k * D).toISOString().slice(0, 10);
    expect(w.perDay).toEqual([
      { dayKey: day(0), revenue: 250_000, cost: 1_000 + 30_000 },
      { dayKey: day(1), revenue: 150_000, cost: 19_000 + 50_000 },
      { dayKey: day(2), revenue: 330_000, cost: 50_000 + 19_000 },
    ]);

    // Cả shop: mọi đơn hợp lệ, mọi nơi giao (kể cả đơn trước lượt quay của N).
    expect(out.shop!.current).toMatchObject({ orders: 7, revenue: 1_280_000, ordersOver: 3, overRatePct: 42.9, freeship: 57_000, freeshipOrders: 3 });
    expect(out.shop!.current.discounts).toEqual({ coupon: 30_000, combo: 0, tier: 0, points: 0 });
    expect(out.shop!.previous).toMatchObject({ orders: 2, revenue: 200_000, ordersOver: 0, overRatePct: 0, freeship: 0 });
  });

  it('chưa nhập biên lãi: không tính lãi/lỗ; ngày đầu (dưới 2 ngày): số tăng thêm chưa đáng tin; chưa bắt đầu: kỳ rỗng, số 0', async () => {
    const noMargin = await svc.getSnapshot(eventId, null, NOW);
    expect(noMargin.wheel!.profit).toBeNull();

    const early = await svc.getSnapshot(eventId, 30, at(12 * H));
    expect(early.wheel).toMatchObject({ reliable: false, profit: null, revenuePerCost: null });

    const before = await svc.getSnapshot(eventId, null, at(-D));
    expect(before.window!.days).toBe(0);
    expect(before.wheel).toMatchObject({ players: 3, orders: 0, revenue: 0, incrementalRevenue: 0, perDay: [], reliable: false });
    expect(before.wheel!.cost.total).toBe(0);
  });
});
