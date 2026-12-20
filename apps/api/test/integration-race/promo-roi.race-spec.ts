import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { PromoRoiService } from '../../src/modules/analytics/promo-roi.service';
import { createOrder, createUser, randCode } from './helpers';

/**
 * Hiệu quả vòng quay trên Postgres thật: sáu câu SQL thô (enum, cột camelCase, ép ::timestamp, ngày VN) chạy đúng và ra đúng số
 * trên một bộ dữ liệu tính tay. Sự kiện đặt ở năm 2040 để đơn của spec khác (tạo lúc chạy) không lọt vào kỳ đo hay kỳ trước.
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
  const config = {
    get: async (key: string, fallback: unknown) => (key === 'loyalty.vnd_per_point_redeem' ? 2 : key === 'shipping.flat_fee_below_threshold' ? 19_000 : fallback),
  } as unknown as SystemConfigService;
  let eventId = '';
  const userIds: string[] = [];
  const orderIds: string[] = [];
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
    const [a, b, c] = await Promise.all([createUser(prisma), createUser(prisma), createUser(prisma)]);
    userIds.push(a.id, b.id, c.id);
    const p = await prisma.product.create({
      data: { pancakeId: `it-roi-p-${tag}`, brand: 'IT', slug: `it-roi-${tag.toLowerCase()}`, name: `Quà ${tag}`, description: 'IT', basePrice: 50_000 },
    });
    productId = p.id;
    const v = await prisma.variation.create({
      data: { pancakeId: `it-roi-v-${tag}`, productId: p.id, sku: `ROI-${tag}`, name: 'Hộp', attributes: {}, retailPrice: 50_000, stock: 5 },
    });
    const code = `QUA${tag}`;

    // A quay: 500 Điểm Xanh và một mã; B quay trúng quà hiện vật. C không quay.
    await prisma.seasonalEventSpin.createMany({
      data: [
        { eventId, userId: a.id, prizeId: 'p-points', prizeLabel: '500 điểm', prizeType: 'POINTS', pointsAmount: 500, requestKey: `it-roi-1-${tag}`, createdAt: at(H) },
        { eventId, userId: a.id, prizeId: 'p-voucher', prizeLabel: 'Mã 20k', prizeType: 'VOUCHER', couponCode: code, requestKey: `it-roi-2-${tag}`, createdAt: at(2 * H), milestoneAt: 3 },
        { eventId, userId: b.id, prizeId: 'p-gift', prizeLabel: 'Hộp quà', prizeType: 'PHYSICAL_GIFT', requestKey: `it-roi-3-${tag}`, createdAt: at(3 * H) },
      ],
    });
    const giftSpin = await prisma.seasonalEventSpin.findUniqueOrThrow({ where: { requestKey: `it-roi-3-${tag}` } });

    const mk = async (data: Parameters<typeof createOrder>[1]) => {
      const o = await createOrder(prisma, data);
      orderIds.push(o.id);
      return o;
    };
    // Kỳ trước [S-3d, S): A 100k, C 100k (đều trả phí giao 19k).
    await mk({ userId: a.id, subtotal: 100_000, shippingFee: 19_000, total: 119_000, createdAt: at(-2 * D) });
    await mk({ userId: c.id, subtotal: 100_000, shippingFee: 19_000, total: 119_000, createdAt: at(-D) });
    // Kỳ đo [S, S+3d).
    await mk({ userId: a.id, subtotal: 250_000, shippingFee: 0, couponCode: code.toLowerCase(), couponDiscount: 20_000, discount: 20_000, total: 230_000, createdAt: at(5 * H) });
    await mk({ userId: a.id, subtotal: 80_000, shippingFee: 0, total: 80_000, fulfiller: 'MERCHANT', createdAt: at(D + H) });
    await mk({ userId: a.id, subtotal: 500_000, shippingFee: 0, total: 500_000, status: 'CANCELLED', createdAt: at(D + 2 * H) });
    await mk({ userId: a.id, subtotal: 300_000, shippingFee: 0, total: 300_000, status: 'PENDING_PAYMENT', createdAt: at(D + 3 * H) });
    const giftOrder = await mk({ userId: b.id, subtotal: 210_000, shippingFee: 0, total: 210_000, createdAt: at(2 * D + H) });
    await mk({ userId: c.id, subtotal: 150_000, shippingFee: 19_000, total: 169_000, createdAt: at(2 * D + 2 * H) });
    // Sau `now`: không thuộc kỳ đo.
    await mk({ userId: b.id, subtotal: 400_000, shippingFee: 0, total: 400_000, createdAt: at(3 * D + H) });

    await prisma.seasonalEventGiftClaim.create({
      data: { eventId, userId: b.id, spinId: giftSpin.id, prizeId: 'p-gift', variationId: v.id, label: 'Hộp quà', status: 'REDEEMED', phoneHash: `it-${tag}`, expiresAt: at(5 * D), orderId: giftOrder.id },
    });
  });

  afterAll(async () => {
    await prisma.seasonalEventGiftClaim.deleteMany({ where: { eventId } });
    await prisma.seasonalEventSpin.deleteMany({ where: { eventId } });
    await prisma.seasonalEvent.deleteMany({ where: { id: eventId } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.variation.deleteMany({ where: { productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await moduleRef.close();
  });

  it('đúng số tính tay: chi phí 4 phần, doanh thu tăng thêm trừ mức tăng chung, tỉ lệ khách mua từ 199k, theo ngày VN', async () => {
    const out = await svc.getSnapshot(eventId, 30, NOW);

    const len = NOW.getTime() - S.getTime();
    expect(out.window).toEqual({ from: S.toISOString(), to: NOW.toISOString(), prevFrom: at(-len).toISOString(), prevTo: S.toISOString(), days: 3 });
    expect(out.assumptions).toEqual({ shipFeeVnd: 19_000, vndPerPoint: 2, marginPct: 30 });
    const w = out.wheel!;
    expect(w).toMatchObject({
      players: 2,
      buyers: 2,
      buyersOver: 2,
      overRatePct: 100,
      overRatePrevPct: 0,
      orders: 3,
      ordersOver: 2,
      giftOrders: 1,
      giftOrdersOver: 1,
      // A 230k + A gian hàng 80k + B 210k; kỳ trước A 100k. Khách không quay 100k → 150k: tăng 1,5 lần.
      revenue: 520_000,
      revenuePrev: 100_000,
      baselineGrowth: 1.5,
      incrementalRevenue: 370_000,
    });
    // Quà 50k + mã 20k + 500 điểm × 2đ + phí giao 2 kiện Tubu miễn phí × 19k (kiện gian hàng tự giao không tính).
    expect(w.cost).toEqual({ gifts: 50_000, giftCount: 1, vouchers: 20_000, voucherOrders: 1, points: 1_000, freeship: 38_000, freeshipOrders: 2, total: 109_000 });
    expect(w.revenuePerCost).toBe(3.4);
    expect(w.profit).toBe(Math.round(370_000 * 0.3 - 109_000));
    const day = (k: number) => new Date(MIDNIGHT + 7 * H + k * D).toISOString().slice(0, 10);
    expect(w.perDay).toEqual([
      { dayKey: day(0), revenue: 230_000, cost: 1_000 + 20_000 + 19_000 },
      { dayKey: day(1), revenue: 80_000, cost: 0 },
      { dayKey: day(2), revenue: 210_000, cost: 50_000 + 19_000 },
    ]);

    expect(out.shop!.current).toMatchObject({ orders: 4, revenue: 670_000, ordersOver: 2, overRatePct: 50, freeship: 38_000, freeshipOrders: 2 });
    expect(out.shop!.current.discounts).toEqual({ coupon: 20_000, combo: 0, tier: 0, points: 0 });
    expect(out.shop!.previous).toMatchObject({ orders: 2, revenue: 200_000, ordersOver: 0, overRatePct: 0, freeship: 0 });
  });

  it('chưa nhập biên lãi: không tính lãi/lỗ; sự kiện chưa bắt đầu: kỳ rỗng, số 0, không quét bảng đơn', async () => {
    const noMargin = await svc.getSnapshot(eventId, null, NOW);
    expect(noMargin.wheel!.profit).toBeNull();

    const before = await svc.getSnapshot(eventId, null, at(-D));
    expect(before.window!.days).toBe(0);
    expect(before.wheel).toMatchObject({ players: 2, orders: 0, revenue: 0, incrementalRevenue: 0, perDay: [] });
    expect(before.wheel!.cost.total).toBe(0);
  });
});
