import { randomInt } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { AdminService } from '../../src/modules/admin/admin.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { CashbackService } from '../../src/modules/cashback/cashback.service';
import { CashbackProviderRegistry } from '../../src/modules/cashback/providers/cashback-provider.registry';
import { CheckoutService } from '../../src/modules/checkout/checkout.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { GomdonOrderService } from '../../src/modules/integrations/gomdon/gomdon-order.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { PancakeProcessor } from '../../src/modules/integrations/pancake/pancake.processor';
import { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import { findPointsLotDrift } from '../../src/modules/loyalty/points-reconcile';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { OrdersService } from '../../src/modules/orders/orders.service';
import { PricingService } from '../../src/modules/pricing/pricing.service';
import { ComboService } from '../../src/modules/storefront/combo.service';
import { RewardPointsService } from '../../src/modules/wallet/reward-points.service';
import { WalletLedgerService } from '../../src/modules/wallet/wallet-ledger.service';
import { WalletService } from '../../src/modules/wallet/wallet.service';
import { createRealUser, createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';
import { lotsOf, SEED_EXPIRES_AT } from './w42-helpers';

const PRICE = 100_000;
const DISCOUNT = 20_000;
const WALLET_START = 300_000;
const LOTS = { STANDARD: 4_000, CONVERTED: 5_000, MARKETPLACE: 3_000 } as const;
const ALL_POINTS = LOTS.STANDARD + LOTS.CONVERTED + LOTS.MARKETPLACE;

type Placed = { id: string; code: string; pancakeOrderId: string };

/**
 * Một đơn dùng cùng lúc mã giảm giá, cả ba lô Điểm Xanh và Ví, đặt qua CheckoutService thật rồi huỷ bằng từng lối. Ba lối đi hai
 * đường mã khác nhau (OrdersService.cancel; OrderStatusService.setStatus), nên lối nào cũng phải trả khách về đúng như chưa đặt.
 *
 * Đơn khách mua trên Shopee, TikTok không dùng mã, điểm hay Ví của Tubu: huỷ ở sàn chỉ thu hồi điểm đã tích, có ở external-claims.race-spec.
 */
describe('Huỷ đơn trả đủ mã, điểm, Ví ở cả ba lối (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let cart: CartService;
  let checkout: CheckoutService;
  let orders: OrdersService;
  let loyalty: LoyaltyService;
  let admin: AdminService;
  let adminId: string;
  let processor: { onStatusUpdated(data: Record<string, unknown>): Promise<void> };
  const notify = jest.fn().mockResolvedValue(true);
  const restore: (() => Promise<void>)[] = [];
  const created = { userIds: [] as string[], productIds: [] as string[], couponIds: [] as string[] };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        AnalyticsEventsService,
        CartService,
        CheckoutService,
        CouponsService,
        PricingService,
        LoyaltyService,
        AffiliateService,
        RewardPointsService,
        WalletService,
        WalletLedgerService,
        CashbackService,
        ComboService,
        FlashSaleService,
        OrderReversalService,
        OrderStatusService,
        OrdersService,
        { provide: NotificationsService, useValue: { notify, notifySafe: notify } },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined) } },
        { provide: GomdonOrderService, useValue: { isRecyclingEnabled: jest.fn().mockResolvedValue(false), enqueuePush: jest.fn() } },
        { provide: LifecycleService, useValue: { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) } },
        { provide: CashbackProviderRegistry, useValue: { all: () => [] } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    cart = moduleRef.get(CartService);
    checkout = moduleRef.get(CheckoutService);
    orders = moduleRef.get(OrdersService);
    loyalty = moduleRef.get(LoyaltyService);
    const status = moduleRef.get(OrderStatusService);
    const none = {} as never;
    admin = new AdminService(
      prisma,
      moduleRef.get(SystemConfigService),
      moduleRef.get(LoyaltyService),
      moduleRef.get(AffiliateService),
      moduleRef.get(NotificationsService),
      moduleRef.get(OrderReversalService),
      status,
      none,
      none,
      none,
    );
    processor = new PancakeProcessor(prisma, moduleRef.get(NotificationsService), status) as unknown as typeof processor;
    restore.push(await pinConfig(prisma, 'loyalty.vnd_per_point_redeem', 1));
    restore.push(await pinConfig(prisma, 'loyalty.max_redeem_pct', 0.5));
    adminId = (await createUser(prisma, { role: 'ADMIN' })).id;
    created.userIds.push(adminId);
  });

  afterAll(async () => {
    for (const r of restore.reverse()) await r();
    if (prisma) {
      await prisma.couponRedemption.deleteMany({ where: { couponId: { in: created.couponIds } } });
      await deleteItData(prisma, created);
      await prisma.coupon.deleteMany({ where: { id: { in: created.couponIds } } });
    }
    await moduleRef?.close();
  });

  async function customer() {
    const u = await createRealUser(prisma, {
      role: 'CUSTOMER',
      walletBalance: WALLET_START,
      pointsBalance: LOTS.STANDARD,
      pointsConvertedBalance: LOTS.CONVERTED,
      pointsMarketplaceBalance: LOTS.MARKETPLACE,
    });
    created.userIds.push(u.id);
    await prisma.walletTransaction.create({
      data: { userId: u.id, delta: WALLET_START, balanceAfter: WALLET_START, type: 'OPENING', refType: 'IT', refId: `open-${u.id}` },
    });
    await prisma.pointsTransaction.createMany({
      data: (['STANDARD', 'CONVERTED', 'MARKETPLACE'] as const).map((lot) => ({
        userId: u.id,
        delta: LOTS[lot],
        lot,
        reason: `IT_SEED_${lot}`,
        refType: 'IT',
        expiresAt: lot === 'CONVERTED' ? null : SEED_EXPIRES_AT(),
      })),
    });
    const addr = await prisma.address.create({
      data: {
        userId: u.id,
        recipient: 'Khach IT',
        phone: `09${String(randomInt(0, 100_000_000)).padStart(8, '0')}`,
        province: 'Ha Noi',
        district: '',
        ward: 'Phuong IT',
        street: '1 Duong IT',
        provinceCode: '84_VN01',
        districtCode: '',
        wardCode: '00001',
      },
    });
    return { id: u.id, addressId: addr.id };
  }

  async function variation() {
    const tag = randCode(8);
    const product = await prisma.product.create({
      data: { pancakeId: `ithd-p-${tag}`, brand: 'IT', slug: `ithd-sp-${tag.toLowerCase()}`, name: `SP ${tag}`, description: 'IT', basePrice: PRICE },
    });
    created.productIds.push(product.id);
    return prisma.variation.create({
      data: { pancakeId: `ithd-v-${tag}`, productId: product.id, sku: `ITHD-${tag}`, name: 'Chai', attributes: {}, retailPrice: PRICE, stock: 50 },
    });
  }

  /** Mã mỗi khách một lượt, cả chương trình hai lượt: trả thiếu thì không đặt lại được, trả hai lần thì usedCount lệch lượt của khách kia. */
  async function coupon() {
    const c = await prisma.coupon.create({
      data: {
        code: `ITHD-${randCode(10)}`,
        type: 'AMOUNT',
        value: DISCOUNT,
        startAt: new Date(Date.now() - 3_600_000),
        endAt: new Date(Date.now() + 30 * 864e5),
        scope: 'PUBLIC',
        perUserLimit: 1,
        usageLimit: 2,
      },
    });
    created.couponIds.push(c.id);
    return c;
  }

  async function place(c: { id: string; addressId: string }, variationId: string, code: string, pointsToUse: number): Promise<Placed> {
    await cart.addItem(c.id, { variationId, quantity: 1 });
    await cart.applyCoupon(c.id, code);
    const placed = (await checkout.placeOrder(c.id, { addressId: c.addressId, paymentMethod: 'WALLET', pointsToUse } as never)) as { id: string };
    return (await prisma.order.update({
      where: { id: placed.id },
      data: { pancakeOrderId: `pk-ithd-${randCode(10)}` },
      select: { id: true, code: true, pancakeOrderId: true },
    })) as Placed;
  }

  async function books(userId: string, couponId: string, variationId: string) {
    const [user, lots, used, mine, v] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { walletBalance: true } }),
      lotsOf(prisma, userId),
      prisma.coupon.findUniqueOrThrow({ where: { id: couponId }, select: { usedCount: true } }),
      prisma.couponRedemption.count({ where: { couponId, userId } }),
      prisma.variation.findUniqueOrThrow({ where: { id: variationId }, select: { stock: true } }),
    ]);
    return { ...user, ...lots, ...used, mine, ...v };
  }

  const WAYS: { name: string; actor: string; cancel: (userId: string, o: Placed) => Promise<unknown> }[] = [
    { name: 'khách tự huỷ', actor: 'CUSTOMER', cancel: (userId, o) => orders.cancel(userId, o.code, { cancelReasonCode: 'CHANGED_MIND' }) },
    { name: 'nhân viên huỷ', actor: 'ADMIN', cancel: (_userId, o) => admin.updateOrderStatus({ id: adminId, role: 'ADMIN' }, o.id, 'CANCELLED', 'Khách nhờ huỷ') },
    { name: 'Pancake báo huỷ', actor: 'PANCAKE', cancel: (_userId, o) => processor.onStatusUpdated({ id: o.pancakeOrderId, status: 6 }) },
  ];

  it.each(WAYS)('$name: mã dùng lại được, từng lô điểm và Ví về đúng số cũ, huỷ lặp không trả thêm', async ({ actor, cancel }) => {
    const [c, other, v, cp] = [await customer(), await customer(), await variation(), await coupon()];
    await place(other, v.id, cp.code, 0);
    const before = await books(c.id, cp.id, v.id);
    expect(before).toMatchObject({ usedCount: 1, mine: 0, walletBalance: WALLET_START });

    const order = await place(c, v.id, cp.code, ALL_POINTS);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row).toMatchObject({
      status: 'CONFIRMED',
      paymentStatus: 'PAID',
      couponCode: cp.code,
      couponDiscount: DISCOUNT,
      pointsUsed: ALL_POINTS,
      pointsUsedConverted: LOTS.CONVERTED,
      pointsUsedMarketplace: LOTS.MARKETPLACE,
    });
    expect(row.total).toBeGreaterThan(0);
    expect(await books(c.id, cp.id, v.id)).toEqual({
      walletBalance: WALLET_START - row.total,
      pointsBalance: 0,
      pointsConvertedBalance: 0,
      pointsMarketplaceBalance: 0,
      usedCount: 2,
      mine: 1,
      stock: before.stock - 1,
    });

    notify.mockClear();
    // reverseOrderPoints chạy sau commit và bù được lô STANDARD: nhìn số dư lúc nó bắt đầu mới biết giao dịch huỷ đã tự trả đủ, máy chủ tắt giữa chừng khách không mất điểm.
    const afterCommit: unknown[] = [];
    const reverseOrderPoints = loyalty.reverseOrderPoints.bind(loyalty);
    const spy = jest.spyOn(loyalty, 'reverseOrderPoints').mockImplementation(async (id) => {
      afterCommit.push(await lotsOf(prisma, c.id));
      return reverseOrderPoints(id);
    });
    try {
      await cancel(c.id, order);
      await cancel(c.id, order);
    } finally {
      spy.mockRestore();
    }
    expect(afterCommit[0]).toEqual({ pointsBalance: LOTS.STANDARD, pointsConvertedBalance: LOTS.CONVERTED, pointsMarketplaceBalance: LOTS.MARKETPLACE });

    expect(await books(c.id, cp.id, v.id)).toEqual(before);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: 'CANCELLED', paymentStatus: 'REFUNDED' });
    const closed = await prisma.orderStatusHistory.findMany({ where: { orderId: order.id, toStatus: 'CANCELLED' }, select: { actorType: true } });
    expect(closed).toEqual([{ actorType: actor }]);
    expect(await findPointsLotDrift(prisma, [c.id])).toEqual([]);

    const told = notify.mock.calls.filter(([to, template]) => to === c.id && template === 'ORDER_CANCELLED');
    expect(told).toHaveLength(1);
    expect(told[0]![2].refund_note).toContain('12.000 Điểm Xanh');

    await place(c, v.id, cp.code, ALL_POINTS);
    expect(await books(c.id, cp.id, v.id)).toMatchObject({ usedCount: 2, mine: 1, pointsBalance: 0, pointsConvertedBalance: 0, pointsMarketplaceBalance: 0 });
  });
});
