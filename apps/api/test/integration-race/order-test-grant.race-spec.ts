import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { CheckoutService } from '../../src/modules/checkout/checkout.service';
import { ORDERING_PAUSED_KEY } from '../../src/modules/checkout/ordering-pause';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { PricingService } from '../../src/modules/pricing/pricing.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { GomdonOrderService } from '../../src/modules/integrations/gomdon/gomdon-order.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { RewardPointsService } from '../../src/modules/wallet/reward-points.service';
import { WalletService } from '../../src/modules/wallet/wallet.service';
import { ComboService } from '../../src/modules/storefront/combo.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { CashbackService } from '../../src/modules/cashback/cashback.service';
import { CashbackProviderRegistry } from '../../src/modules/cashback/providers/cashback-provider.registry';
import { pancakePushGate } from '../../src/modules/integrations/pancake/pancake-order.service';
import { EventWheelGiftService } from '../../src/modules/event-wheel/event-wheel-gift';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { findUnqueuedStaffOrderNotices } from '../../src/modules/orders/staff-order-zalo';
import { findOrdersWithoutWaybill } from '../../src/modules/orders/waybill-reminder';
import { DEFAULT_WAREHOUSE_SCHEDULE } from '../../src/modules/system-config/shipping-eta';
import { createOrder, createUser, randCode, setConfig, summarize, uniquePhone, warmPool } from './helpers';

/**
 * Quyền đặt thử lúc tạm ngưng đặt hàng (03/01): chạy trên Postgres thật, từ giỏ tới đơn, cả huỷ đơn và các lượt quét SQL `NOT "isTest"`.
 */
describe('Quyền đặt thử (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let checkout: CheckoutService;
  let cart: CartService;
  let config: SystemConfigService;
  let orderStatus: OrderStatusService;
  const pancakePush = jest.fn().mockResolvedValue(undefined);
  const notify = jest.fn().mockResolvedValue(true);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        AnalyticsEventsService,
        CartService,
        CheckoutService,
        PricingService,
        LoyaltyService,
        AffiliateService,
        RewardPointsService,
        WalletService,
        CashbackService,
        OrderReversalService,
        EventWheelGiftService,
        { provide: CouponsService, useValue: { validateAndCompute: jest.fn(), redeem: jest.fn(), release: jest.fn().mockResolvedValue(undefined) } },
        { provide: NotificationsService, useValue: { notify, notifySafe: notify } },
        { provide: PancakeOrderService, useValue: { enqueuePush: pancakePush } },
        { provide: GomdonOrderService, useValue: { isRecyclingEnabled: jest.fn().mockResolvedValue(false), enqueuePush: jest.fn() } },
        { provide: ComboService, useValue: { computeForStorefront: jest.fn().mockResolvedValue({ total: 0, perLine: {} }), computeWithGroups: jest.fn().mockResolvedValue({ total: 0, perLine: {}, groups: [] }) } },
        { provide: FlashSaleService, useValue: { resolveEffective: jest.fn().mockResolvedValue(new Map()), consumeQuota: jest.fn(), restore: jest.fn().mockResolvedValue(undefined) } },
        { provide: CashbackProviderRegistry, useValue: { all: () => [] } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    checkout = moduleRef.get(CheckoutService);
    cart = moduleRef.get(CartService);
    config = moduleRef.get(SystemConfigService);
    orderStatus = new OrderStatusService(
      prisma,
      moduleRef.get(LoyaltyService),
      moduleRef.get(AffiliateService),
      moduleRef.get(NotificationsService),
      moduleRef.get(OrderReversalService),
      undefined,
      moduleRef.get(AnalyticsEventsService),
    );
  });

  afterAll(async () => {
    await setPause(false);
    await moduleRef?.close();
  });

  beforeEach(() => {
    pancakePush.mockClear();
    notify.mockClear();
  });

  /** SystemConfigService nhớ giá trị 60 giây; ghi thẳng DB rồi xoá bộ nhớ đệm của nó. */
  async function setPause(on: boolean) {
    await setConfig(prisma, ORDERING_PAUSED_KEY, on);
    (config as unknown as { cache: Map<string, unknown> }).cache.clear();
  }

  async function product(stock = 40) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: { pancakeId: `ittg-p-${tag}`, fulfilment: 'TUBU', brand: 'IT', slug: `ittg-${tag.toLowerCase()}`, name: `SP ${tag}`, description: 'IT', basePrice: 100_000 },
    });
    return prisma.variation.create({
      data: { pancakeId: `ittg-v-${tag}`, productId: p.id, sku: `ITTG-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 100_000, stock },
    });
  }

  async function person(data: Parameters<typeof createUser>[1] = {}, grant: 'active' | 'expired' | 'revoked' | 'none' = 'none') {
    const phone = uniquePhone();
    const u = await createUser(prisma, { phone, walletBalance: 500_000, ...data });
    if (grant !== 'none') {
      await prisma.orderTestGrant.create({
        data: {
          phone,
          grantedBy: 'admin-it',
          expiresAt: new Date(Date.now() + (grant === 'expired' ? -3_600_000 : 7 * 864e5)),
          revokedAt: grant === 'revoked' ? new Date() : null,
        },
      });
    }
    const addr = await prisma.address.create({
      data: { userId: u.id, recipient: 'Khach IT', phone, province: 'Ha Noi', district: '', ward: 'Phuong IT', street: '1 Duong IT', provinceCode: '84_VN01', districtCode: '', wardCode: '00001', isDefault: true },
    });
    return { u, addr, phone };
  }

  const place = (userId: string, addressId: string, extra: Record<string, unknown> = {}, key = `ittg-${randCode(10)}`) =>
    checkout.placeOrder(userId, { addressId, paymentMethod: 'COD', ...extra } as never, key);
  const stockOf = async (id: string) => (await prisma.variation.findUniqueOrThrow({ where: { id } })).stock;

  it('1. Khoá bật, số được cấp: thêm giỏ và đặt COD ra đơn thử, không điểm, không Pancake, vai vẫn CUSTOMER', async () => {
    await setPause(true);
    const v = await product();
    const { u, addr } = await person({}, 'active');
    await cart.addItem(u.id, { variationId: v.id, quantity: 2 });
    const order = await place(u.id, addr.id);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.isTest).toBe(true);
    expect(row.note?.startsWith('[ĐƠN THỬ]')).toBe(true);
    expect(row.pointsEarned).toBe(0);
    expect(row.status).toBe('CONFIRMED');
    expect(await stockOf(v.id)).toBe(38);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).role).toBe('CUSTOMER');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).walletBalance).toBe(500_000);
    expect(await prisma.pointsTransaction.count({ where: { userId: u.id } })).toBe(0);
    // Checkout vẫn xếp việc đẩy; cổng thật của worker (pushOrder) phải trả TEST nên đơn không tới kho.
    for (const [id] of pancakePush.mock.calls as [string][]) {
      const queued = await prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
      expect(pancakePushGate(queued)).toBe('TEST');
    }
  });

  it('2. Khoá bật, khách thường: thêm giỏ bị 409; giỏ có từ trước rồi khoá bật thì đặt cũng 409; không ra đơn, kho không đổi', async () => {
    await setPause(false);
    const v = await product();
    const { u, addr } = await person();
    await cart.addItem(u.id, { variationId: v.id, quantity: 1 });
    await setPause(true);
    await expect(place(u.id, addr.id)).rejects.toMatchObject({ response: { code: 'ORDERING_PAUSED' } });
    const other = await person();
    await expect(cart.addItem(other.u.id, { variationId: v.id, quantity: 1 })).rejects.toMatchObject({ response: { code: 'ORDERING_PAUSED' } });
    expect(await prisma.order.count({ where: { userId: { in: [u.id, other.u.id] } } })).toBe(0);
    expect(await stockOf(v.id)).toBe(40);
  });

  it('3. Cấp hết hạn, thu hồi, số chưa xác minh, tài khoản bị khoá: đều bị từ chối như khách thường', async () => {
    await setPause(true);
    const v = await product();
    const cases: Array<[string, Awaited<ReturnType<typeof person>>]> = [
      ['hết hạn', await person({}, 'expired')],
      ['đã thu hồi', await person({}, 'revoked')],
      ['số chưa xác minh', await person({ phoneVerifiedAt: null }, 'active')],
      ['bị khoá', await person({ isBlocked: true }, 'active')],
    ];
    for (const [label, p] of cases) {
      await expect(cart.addItem(p.u.id, { variationId: v.id, quantity: 1 })).rejects.toMatchObject({ response: { code: 'ORDERING_PAUSED' } });
      expect([label, await prisma.order.count({ where: { userId: p.u.id } })]).toEqual([label, 0]);
    }
    expect(await stockOf(v.id)).toBe(40);
  });

  it('4. Người được cấp đặt bằng Ví, chuyển khoản, Điểm Xanh, gói quà bị từ chối; giỏ, kho, ví giữ nguyên', async () => {
    await setPause(true);
    const v = await product();
    const { u, addr } = await person({}, 'active');
    await cart.addItem(u.id, { variationId: v.id, quantity: 1 });
    for (const extra of [{ paymentMethod: 'WALLET' }, { paymentMethod: 'BANK_TRANSFER' }, { pointsToUse: 100 }, { giftWrap: true }]) {
      await expect(place(u.id, addr.id, extra)).rejects.toMatchObject({ status: 400 });
    }
    expect(await prisma.order.count({ where: { userId: u.id } })).toBe(0);
    expect(await stockOf(v.id)).toBe(40);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).walletBalance).toBe(500_000);
    expect(await prisma.cartItem.count({ where: { cart: { userId: u.id } } })).toBe(1);
  });

  it('5. Khoá TẮT: người được cấp vẫn ra đơn thử, khách thường ra đơn thật', async () => {
    await setPause(false);
    const v = await product();
    const tester = await person({}, 'active');
    const plain = await person();
    await cart.addItem(tester.u.id, { variationId: v.id, quantity: 1 });
    await cart.addItem(plain.u.id, { variationId: v.id, quantity: 1 });
    const a = await place(tester.u.id, tester.addr.id);
    const b = await place(plain.u.id, plain.addr.id);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: a.id } })).isTest).toBe(true);
    const real = await prisma.order.findUniqueOrThrow({ where: { id: b.id } });
    expect(real.isTest).toBe(false);
    expect(real.note ?? '').not.toContain('[ĐƠN THỬ]');
  });

  it('6. STAFF và ADMIN có số trùng quyền cấp: khoá bật vẫn đặt như cũ, đơn thật', async () => {
    await setPause(true);
    const v = await product();
    for (const role of ['STAFF', 'ADMIN'] as const) {
      const p = await person({ role }, 'active');
      await cart.addItem(p.u.id, { variationId: v.id, quantity: 1 });
      const o = await place(p.u.id, p.addr.id);
      expect([role, (await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).isTest]).toEqual([role, false]);
    }
  });

  it('7. Hai lần bấm đặt chồng nhau cùng giỏ: đúng 1 đơn thử, kho trừ 1 lần', async () => {
    await setPause(true);
    const v = await product();
    const { u, addr } = await person({}, 'active');
    await cart.addItem(u.id, { variationId: v.id, quantity: 2 });
    const res = summarize(await Promise.allSettled([place(u.id, addr.id, {}, `ittg-a-${randCode(10)}`), place(u.id, addr.id, {}, `ittg-b-${randCode(10)}`)]));
    const orders = await prisma.order.findMany({ where: { userId: u.id } });
    console.log('[thu] 2 lần bấm: fulfilled=%d rejected=%d orders=%d errors=%j', res.fulfilled.length, res.rejected.length, orders.length, res.errors);
    expect(orders).toHaveLength(1);
    expect(orders[0]!.isTest).toBe(true);
    expect(await stockOf(v.id)).toBe(38);
  });

  it('8. Trần 5 đơn thử đang mở: đơn thứ 6 bị chặn, huỷ một đơn thì đặt tiếp được, kho trả về khi huỷ', async () => {
    await setPause(true);
    const v = await product();
    const { u, addr } = await person({}, 'active');
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      await cart.addItem(u.id, { variationId: v.id, quantity: 1 });
      ids.push((await place(u.id, addr.id)).id);
    }
    expect(await stockOf(v.id)).toBe(35);
    await cart.addItem(u.id, { variationId: v.id, quantity: 1 });
    await expect(place(u.id, addr.id)).rejects.toMatchObject({ status: 400 });
    expect(await prisma.order.count({ where: { userId: u.id } })).toBe(5);

    await orderStatus.setStatus(ids[0]!, 'CANCELLED', { actorType: 'ADMIN', actorId: 'admin-it' });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: ids[0] } })).status).toBe('CANCELLED');
    expect(await stockOf(v.id)).toBe(36);
    const sixth = await place(u.id, addr.id);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: sixth.id } })).isTest).toBe(true);
  });

  it('9. Đơn thử chỉ huỷ được: đóng gói, giao, trả bị chặn và trạng thái không đổi', async () => {
    await setPause(true);
    const v = await product();
    const { u, addr } = await person({}, 'active');
    await cart.addItem(u.id, { variationId: v.id, quantity: 1 });
    const o = await place(u.id, addr.id);
    for (const to of ['PACKED', 'SHIPPING', 'DELIVERED', 'RETURNED'] as const) {
      await expect(orderStatus.setStatus(o.id, to, { actorType: 'ADMIN', actorId: 'admin-it' })).rejects.toMatchObject({ status: 400 });
    }
    expect((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('CONFIRMED');
  });

  it('11. Người được cấp đang có quà vòng quay, trang thanh toán vẫn gửi mã quà: ra đơn thử không kèm quà, quà vẫn còn cho khách', async () => {
    await setPause(true);
    const main = await product();
    const giftVar = await product();
    const { u, addr } = await person({}, 'active');
    const event = await prisma.seasonalEvent.create({
      data: {
        slug: `ittg-${randCode(8).toLowerCase()}`,
        title: 'IT',
        startsAt: new Date(Date.now() - 864e5),
        endsAt: new Date(Date.now() + 864e5),
        prizes: { create: { label: 'Quà IT', type: 'PHYSICAL_GIFT', variationId: giftVar.id, productId: giftVar.productId, totalQuota: 10, weight: 1 } },
      },
      include: { prizes: true },
    });
    const claim = await prisma.seasonalEventGiftClaim.create({
      data: { eventId: event.id, userId: u.id, spinId: `ittg-${randCode(12)}`, prizeId: event.prizes[0]!.id, variationId: giftVar.id, label: 'Quà IT', status: 'IN_CART', phoneHash: randCode(16), expiresAt: new Date(Date.now() + 5 * 864e5) },
    });
    await cart.addItem(u.id, { variationId: main.id, quantity: 1 });
    const placed = await place(u.id, addr.id, { eventGiftClaimId: claim.id });
    const order = await prisma.order.findUniqueOrThrow({ where: { id: placed.id }, include: { items: true } });
    expect(order.isTest).toBe(true);
    expect(order.items.map((i) => i.variationId)).toEqual([main.id]);
    expect(await stockOf(giftVar.id)).toBe(40);
    expect(await prisma.seasonalEventGiftClaim.findUniqueOrThrow({ where: { id: claim.id } })).toMatchObject({ status: 'IN_CART', orderId: null });
  });

  it('10. Các lượt quét SQL `NOT "isTest"` chạy được trên DB thật và bỏ đơn thử, giữ đơn thật', async () => {
    const { u } = await person();
    const old = new Date(Date.now() - 5 * 864e5);
    const real = await createOrder(prisma, { userId: u.id, createdAt: old, updatedAt: old });
    const test = await createOrder(prisma, { userId: u.id, createdAt: old, updatedAt: old, isTest: true });
    const now = new Date();

    const notices = await findUnqueuedStaffOrderNotices(prisma, new Date(now.getTime() - 7 * 864e5), now);
    const noticeIds = new Set(notices.map((n) => n.orderId));
    expect(noticeIds.has(real.id)).toBe(true);
    expect(noticeIds.has(test.id)).toBe(false);

    const waybill = await findOrdersWithoutWaybill(prisma, 1, DEFAULT_WAREHOUSE_SCHEDULE, now);
    const codes = new Set(waybill.map((w) => w.code));
    expect(codes.has(real.code)).toBe(true);
    expect(codes.has(test.code)).toBe(false);

    // Hai câu của MSS (đối soát và ghi hàng chờ), chạy nguyên văn như trong mã.
    const cutoff = new Date(now.getTime() - 30 * 864e5);
    const missing = await prisma.$queryRaw<{ id: string }[]>`
      SELECT o."id" FROM "orders" o JOIN "users" u ON u."id" = o."userId"
      WHERE o."createdAt" > ${cutoff} AND o."backendRoute" <> 'MSS' AND NOT o."isTest" AND u."metadata"->>'anonymizedAt' IS NULL
        AND NOT EXISTS (SELECT 1 FROM "mss_order_mirror_outbox" m WHERE m."orderId" = o."id")
        AND o."userId" = ${u.id}`;
    expect(missing.map((r) => r.id)).toEqual([real.id]);
    for (const o of [test, real]) {
      await prisma.$executeRaw`
        INSERT INTO "mss_order_mirror_outbox" ("id", "orderId", "orderCode", "sequence", "status", "attempts", "nextAttemptAt", "sentSequence", "createdAt", "updatedAt")
        SELECT ${`ob-${randCode(8)}`}, o."id", o."code", 1, 'PENDING', 0, (now() AT TIME ZONE 'UTC'), 0, (now() AT TIME ZONE 'UTC'), (now() AT TIME ZONE 'UTC') FROM "orders" o WHERE o."id" = ${o.id} AND NOT o."isTest"`;
    }
    expect(await prisma.mssOrderMirrorOutbox.count({ where: { orderId: test.id } })).toBe(0);
    expect(await prisma.mssOrderMirrorOutbox.count({ where: { orderId: real.id } })).toBe(1);
  });
});
