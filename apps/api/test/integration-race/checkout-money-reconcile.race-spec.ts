import { randomInt } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Order } from '@prisma/client';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { CheckoutService } from '../../src/modules/checkout/checkout.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { PricingService } from '../../src/modules/pricing/pricing.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { GomdonOrderService } from '../../src/modules/integrations/gomdon/gomdon-order.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { RewardPointsService } from '../../src/modules/wallet/reward-points.service';
import { WalletService } from '../../src/modules/wallet/wallet.service';
import { WalletLedgerService } from '../../src/modules/wallet/wallet-ledger.service';
import { ComboService } from '../../src/modules/storefront/combo.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import { CashbackService } from '../../src/modules/cashback/cashback.service';
import { CashbackProviderRegistry } from '../../src/modules/cashback/providers/cashback-provider.registry';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { OrderReturnsService } from '../../src/modules/orders/order-returns.service';
import { OrdersService } from '../../src/modules/orders/orders.service';
import { createRealUser, createUser, deleteItData, pinConfig, randCode, setConfig, summarize, warmPool } from './helpers';

const PRICE = 100_000;
const DISCOUNT = 20_000;
const WALLET_START = 300_000;
const STOCK = 100;
const CASHBACK_REWARD = 12_000;
const CASHBACK_REJECT_REWARD = 8_000;
const RETURN_REASON = 'Không còn nhu cầu dùng nữa';

/**
 * Đối soát tiền chéo module trên Postgres thật: mã giảm giá (CouponRedemption + usedCount), Ví (số dư + sổ), hoàn đơn
 * (huỷ / trả cả đơn) và cashback (cashbackPending → Ví). Mỗi module đã có spec riêng; chỗ lệch chỉ lộ khi nối cả chuỗi
 * đặt đơn → đảo, vì mỗi module tự đúng ở sổ của mình mà tổng tiền khách và bộ đếm mã vẫn có thể trôi.
 *
 * Mỗi ca dựng lượt dùng mã của một khách khác trước để usedCount khởi điểm là 1: khởi điểm 0 che mất lỗi hoàn mã hai lần
 * (updateMany chỉ trừ khi `usedCount > 0` nên 1 → 0 → vẫn 0), khởi điểm 1 thì trừ đôi ra 0 và lệch với 1.
 */
describe('Đối soát tiền: mã giảm giá + Ví + hoàn đơn + cashback (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let checkout: CheckoutService;
  let cart: CartService;
  let orders: OrdersService;
  let returns: OrderReturnsService;
  let cashback: CashbackService;
  let admin: { id: string };
  const CONFIG_KEYS = ['loyalty.vnd_per_point_redeem', 'loyalty.max_redeem_pct', 'returns.window_days', 'cashback.hold_days'];
  let savedConfig: { key: string; value: unknown }[] = [];
  let restoreRedeem: (() => Promise<void>) | undefined;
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
        OrderReturnsService,
        OrdersService,
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined) } },
        { provide: GomdonOrderService, useValue: { isRecyclingEnabled: jest.fn().mockResolvedValue(false), enqueuePush: jest.fn() } },
        { provide: LifecycleService, useValue: { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) } },
        { provide: CashbackProviderRegistry, useValue: { all: () => [] } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    checkout = moduleRef.get(CheckoutService);
    cart = moduleRef.get(CartService);
    orders = moduleRef.get(OrdersService);
    returns = moduleRef.get(OrderReturnsService);
    cashback = moduleRef.get(CashbackService);
    savedConfig = await prisma.systemConfig.findMany({ where: { key: { in: CONFIG_KEYS } } });
    // Phải có trước lần get() đầu (SystemConfigService cache 60s).
    restoreRedeem = await pinConfig(prisma, 'loyalty.vnd_per_point_redeem', 1000);
    await setConfig(prisma, 'loyalty.max_redeem_pct', 0.2);
    await setConfig(prisma, 'returns.window_days', 7);
    await setConfig(prisma, 'cashback.hold_days', 30);
    admin = await createUser(prisma, { role: 'ADMIN' });
    created.userIds.push(admin.id);
  });

  afterAll(async () => {
    await restoreRedeem?.();
    if (prisma) {
      // Mã PUBLIC còn hiệu lực làm đầy danh sách xem trước của khách spec sau; lượt dùng trỏ đơn/khách nên xoá trước.
      await prisma.couponRedemption.deleteMany({ where: { couponId: { in: created.couponIds } } });
      await deleteItData(prisma, created);
      await prisma.coupon.deleteMany({ where: { id: { in: created.couponIds } } });
      await prisma.systemConfig.deleteMany({ where: { key: { in: CONFIG_KEYS.filter((k) => !savedConfig.some((c) => c.key === k)) } } });
      for (const c of savedConfig) await setConfig(prisma, c.key, c.value as never);
    }
    await moduleRef?.close();
  });

  type Customer = Awaited<ReturnType<typeof customer>>;

  /** Khách có Ví WALLET_START khớp sổ (dòng OPENING) và một địa chỉ. */
  async function customer() {
    const u = await createRealUser(prisma, { role: 'CUSTOMER', walletBalance: WALLET_START });
    created.userIds.push(u.id);
    await prisma.walletTransaction.create({
      data: { userId: u.id, delta: WALLET_START, balanceAfter: WALLET_START, type: 'OPENING', refType: 'IT', refId: `open-${u.id}` },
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
    return { u, addr };
  }

  async function variation() {
    const tag = randCode(8);
    const product = await prisma.product.create({
      data: { pancakeId: `itmr-p-${tag}`, brand: 'IT', slug: `itmr-sp-${tag.toLowerCase()}`, name: `SP ${tag}`, description: 'IT', basePrice: PRICE },
    });
    created.productIds.push(product.id);
    return prisma.variation.create({
      data: { pancakeId: `itmr-v-${tag}`, productId: product.id, sku: `ITMR-${tag}`, name: 'Chai', attributes: {}, retailPrice: PRICE, stock: STOCK },
    });
  }

  async function coupon() {
    const c = await prisma.coupon.create({
      data: {
        code: `ITMR-${randCode(10)}`,
        type: 'AMOUNT',
        value: DISCOUNT,
        minOrder: null,
        startAt: new Date(Date.now() - 3_600_000),
        endAt: new Date(Date.now() + 30 * 864e5),
        scope: 'PUBLIC',
        perUserLimit: 1,
        usageLimit: 50,
      },
    });
    created.couponIds.push(c.id);
    return c;
  }

  /** Đặt một đơn trả bằng Ví (có mã nếu truyền `code`) rồi trả đơn mới nhất của khách. */
  async function placeWithWallet(c: Customer, v: { id: string }, code: string | null, exclude: string[] = []) {
    await cart.addItem(c.u.id, { variationId: v.id, quantity: 1 });
    if (code) await cart.applyCoupon(c.u.id, code);
    await checkout.placeOrder(c.u.id, { addressId: c.addr.id, paymentMethod: 'WALLET' } as never);
    return prisma.order.findFirstOrThrow({ where: { userId: c.u.id, id: { notIn: exclude } }, orderBy: { createdAt: 'desc' } });
  }

  /** Dựng bối cảnh chung: khách, biến thể, mã, và lượt dùng mã của khách khác để usedCount khởi điểm là 1. */
  async function scenario() {
    const c = await customer();
    const v = await variation();
    const cp = await coupon();
    const other = await customer();
    await placeWithWallet(other, v, cp.code);
    const base = await prisma.coupon.findUniqueOrThrow({ where: { id: cp.id }, select: { usedCount: true } });
    expect(base.usedCount).toBe(1);
    const stock = (await prisma.variation.findUniqueOrThrow({ where: { id: v.id } })).stock;
    return { c, v, cp, stock };
  }

  async function books(c: Customer, couponId: string, variationId: string) {
    const [user, couponRow, redemptions, ledger, stock] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: c.u.id }, select: { walletBalance: true, cashbackPending: true } }),
      prisma.coupon.findUniqueOrThrow({ where: { id: couponId }, select: { usedCount: true } }),
      prisma.couponRedemption.count({ where: { couponId, userId: c.u.id } }),
      prisma.walletTransaction.findMany({ where: { userId: c.u.id, type: { not: 'OPENING' } }, orderBy: { createdAt: 'asc' }, select: { type: true, delta: true, refId: true } }),
      prisma.variation.findUniqueOrThrow({ where: { id: variationId }, select: { stock: true } }),
    ]);
    return { wallet: user.walletBalance, cashbackPending: user.cashbackPending, usedCount: couponRow.usedCount, redemptions, ledger, stock: stock.stock };
  }

  /** Bất biến sổ: số dư Ví = tổng sổ và không âm; cashbackPending = tổng thưởng cashback đang CONFIRMED. */
  async function invariants(userId: string) {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { walletBalance: true, cashbackPending: true } });
    const wallet = await prisma.walletTransaction.aggregate({ where: { userId }, _sum: { delta: true } });
    const confirmed = await prisma.cashbackTransaction.aggregate({ where: { userId, status: 'CONFIRMED' }, _sum: { userReward: true } });
    expect(u.walletBalance).toBe(wallet._sum.delta ?? 0);
    expect(u.walletBalance).toBeGreaterThanOrEqual(0);
    expect(u.cashbackPending).toBe(confirmed._sum.userReward ?? 0);
    return u;
  }

  function expectNoErrors(s: { errors: string[] }) {
    expect(s.errors.filter((e) => e.includes('40P01'))).toEqual([]);
    expect(s.errors).toEqual([]);
  }

  async function deliver(order: Order) {
    await prisma.order.update({ where: { id: order.id }, data: { status: 'DELIVERED', deliveredAt: new Date(), deliveredEffectsAt: new Date() } });
  }

  async function requestFullReturn(c: Customer, order: Order) {
    const items = await prisma.orderItem.findMany({ where: { orderId: order.id } });
    return returns.request(c.u.id, order.code, {
      reasonCode: 'OTHER',
      reason: RETURN_REASON,
      items: items.map((i) => ({ orderItemId: i.id, quantity: i.quantity })),
    });
  }

  it('(A) đặt đơn trả Ví có mã: Ví trừ đúng tổng đơn, một dòng sổ, một lượt dùng mã, usedCount +1', async () => {
    const { c, v, cp, stock } = await scenario();
    const before = await books(c, cp.id, v.id);

    const order = await placeWithWallet(c, v, cp.code);

    expect(order.subtotal).toBe(PRICE);
    expect(order.discount).toBe(DISCOUNT);
    expect(order.couponCode).toBe(cp.code);
    expect(order.paymentStatus).toBe('PAID');
    expect(order.total).toBe(PRICE - DISCOUNT + order.shippingFee);
    const after = await books(c, cp.id, v.id);
    expect(after.wallet).toBe(WALLET_START - order.total);
    expect(after.wallet).toBe(before.wallet - order.total);
    expect(after.ledger).toEqual([{ type: 'ORDER_PAY', delta: -order.total, refId: order.id }]);
    expect(after.redemptions).toBe(1);
    expect(await prisma.couponRedemption.count({ where: { couponId: cp.id, orderId: order.id } })).toBe(1);
    expect(after.usedCount).toBe(2);
    expect(after.stock).toBe(stock - 1);
    await invariants(c.u.id);
  });

  it('(B) huỷ đơn: Ví về đúng ban đầu, hoàn một lần, mã được gỡ một lần, usedCount về cũ; huỷ lần hai không đổi gì; dùng lại mã được', async () => {
    const { c, v, cp, stock } = await scenario();
    const order = await placeWithWallet(c, v, cp.code);

    await orders.cancel(c.u.id, order.code);

    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('CANCELLED');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('REFUNDED');
    const cancelled = await books(c, cp.id, v.id);
    expect(cancelled.wallet).toBe(WALLET_START);
    expect(cancelled.ledger).toEqual([
      { type: 'ORDER_PAY', delta: -order.total, refId: order.id },
      { type: 'ORDER_REFUND', delta: order.total, refId: order.id },
    ]);
    expect(cancelled.redemptions).toBe(0);
    expect(cancelled.usedCount).toBe(1);
    expect(cancelled.stock).toBe(stock);
    await invariants(c.u.id);

    await orders.cancel(c.u.id, order.code);
    expect(await books(c, cp.id, v.id)).toEqual(cancelled);

    const again = await placeWithWallet(c, v, cp.code, [order.id]);
    expect(again.discount).toBe(DISCOUNT);
    const reused = await books(c, cp.id, v.id);
    expect(reused.wallet).toBe(WALLET_START - again.total);
    expect(reused.redemptions).toBe(1);
    expect(reused.usedCount).toBe(2);
    await invariants(c.u.id);
  });

  it('(C) huỷ song song hai lần: hoàn và gỡ mã đúng một lần, usedCount không trừ đôi', async () => {
    for (let round = 0; round < 5; round++) {
      const { c, v, cp, stock } = await scenario();
      const order = await placeWithWallet(c, v, cp.code);

      const s = summarize(await Promise.allSettled([orders.cancel(c.u.id, order.code), orders.cancel(c.u.id, order.code)]));
      expectNoErrors(s);

      const after = await books(c, cp.id, v.id);
      expect(after.wallet).toBe(WALLET_START);
      expect(after.ledger.filter((l) => l.type === 'ORDER_REFUND')).toEqual([{ type: 'ORDER_REFUND', delta: order.total, refId: order.id }]);
      expect(after.redemptions).toBe(0);
      expect(after.usedCount).toBe(1);
      expect(after.stock).toBe(stock);
      await invariants(c.u.id);
    }
  });

  it('(D) trả cả đơn đã giao: Ví về đúng ban đầu, hoàn một lần, mã gỡ một lần, usedCount về cũ; duyệt lại không đổi gì', async () => {
    const { c, v, cp } = await scenario();
    const order = await placeWithWallet(c, v, cp.code);
    await deliver(order);
    const req = await requestFullReturn(c, order);

    await returns.review(admin.id, req.id, { approve: true });

    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('RETURNED');
    expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('APPROVED');
    const returned = await books(c, cp.id, v.id);
    expect(returned.wallet).toBe(WALLET_START);
    expect(returned.ledger).toEqual([
      { type: 'ORDER_PAY', delta: -order.total, refId: order.id },
      { type: 'ORDER_REFUND', delta: order.total, refId: order.id },
    ]);
    expect(returned.redemptions).toBe(0);
    expect(returned.usedCount).toBe(1);
    await invariants(c.u.id);

    await expect(returns.review(admin.id, req.id, { approve: true })).rejects.toThrow('Yêu cầu đã được xử lý.');
    expect(await books(c, cp.id, v.id)).toEqual(returned);
  });

  it('(E) duyệt trả cả đơn song song hai lần: đúng một lần thắng, hoàn và gỡ mã một lần', async () => {
    for (let round = 0; round < 5; round++) {
      const { c, v, cp } = await scenario();
      const order = await placeWithWallet(c, v, cp.code);
      await deliver(order);
      const req = await requestFullReturn(c, order);

      const s = summarize(await Promise.allSettled([returns.review(admin.id, req.id, { approve: true }), returns.review(admin.id, req.id, { approve: true })]));

      expect(s.errors.filter((e) => e.includes('40P01'))).toEqual([]);
      expect(s.fulfilled).toHaveLength(1);
      expect(s.errors).toEqual(['BadRequestException: Yêu cầu đã được xử lý.']);
      const after = await books(c, cp.id, v.id);
      expect(after.wallet).toBe(WALLET_START);
      expect(after.ledger.filter((l) => l.type === 'ORDER_REFUND')).toEqual([{ type: 'ORDER_REFUND', delta: order.total, refId: order.id }]);
      expect(after.redemptions).toBe(0);
      expect(after.usedCount).toBe(1);
      await invariants(c.u.id);
    }
  });

  /**
   * Cashback là hoa hồng của SÀN NGOÀI (AccessTrade...) gắn theo `merchantOrderId` của sàn, không có khoá nào trỏ tới đơn Tubu:
   * trả đơn Tubu không thu hồi cashback. Ca ghim đúng điều đó (hai sổ độc lập) rồi đối soát đường cashbackPending → Ví.
   */
  it('(F) trả cả đơn không đụng cashback; settle chuyển cashbackPending sang Ví đúng một lần (kể cả song song); admin từ chối khoản đã duyệt trừ đúng thưởng', async () => {
    const { c, v, cp } = await scenario();
    const row = (data: { status: 'PENDING' | 'CONFIRMED'; userReward: number; confirmedAt: Date | null }) =>
      prisma.cashbackTransaction.create({
        data: { userId: c.u.id, provider: 'it', merchantOrderId: `IT-${randCode(10)}`, orderAmount: 500_000, commission: 50_000, postbackPayload: {}, ...data },
      });
    const settled = await row({ status: 'CONFIRMED', userReward: CASHBACK_REWARD, confirmedAt: new Date(Date.now() - 400 * 864e5) });
    const waiting = await row({ status: 'PENDING', userReward: 5_000, confirmedAt: null });
    const toReject = await row({ status: 'CONFIRMED', userReward: CASHBACK_REJECT_REWARD, confirmedAt: new Date() });
    await prisma.user.update({ where: { id: c.u.id }, data: { cashbackPending: CASHBACK_REWARD + CASHBACK_REJECT_REWARD } });
    await invariants(c.u.id);

    const order = await placeWithWallet(c, v, cp.code);
    await deliver(order);
    await returns.review(admin.id, (await requestFullReturn(c, order)).id, { approve: true });

    const returned = await books(c, cp.id, v.id);
    expect(returned.wallet).toBe(WALLET_START);
    expect(returned.cashbackPending).toBe(CASHBACK_REWARD + CASHBACK_REJECT_REWARD);
    expect(returned.redemptions).toBe(0);
    expect(returned.usedCount).toBe(1);
    await invariants(c.u.id);

    expect(summarize(await Promise.allSettled([cashback.settleConfirmed(), cashback.settleConfirmed()])).errors).toEqual([]);

    const paid = await books(c, cp.id, v.id);
    expect(paid.wallet).toBe(WALLET_START + CASHBACK_REWARD);
    expect(paid.cashbackPending).toBe(CASHBACK_REJECT_REWARD);
    expect(paid.ledger.filter((l) => l.type === 'CASHBACK')).toEqual([{ type: 'CASHBACK', delta: CASHBACK_REWARD, refId: settled.id }]);
    expect((await prisma.cashbackTransaction.findUniqueOrThrow({ where: { id: settled.id } })).status).toBe('PAID');
    expect((await prisma.cashbackTransaction.findUniqueOrThrow({ where: { id: waiting.id } })).status).toBe('PENDING');
    expect((await prisma.cashbackTransaction.findUniqueOrThrow({ where: { id: toReject.id } })).status).toBe('CONFIRMED');
    await invariants(c.u.id);

    await cashback.settleConfirmed();
    expect(await books(c, cp.id, v.id)).toEqual(paid);

    await cashback.adminReview(admin.id, toReject.id, 'REJECTED', 'it');
    const rejected = await books(c, cp.id, v.id);
    expect(rejected.cashbackPending).toBe(0);
    expect(rejected.wallet).toBe(paid.wallet);
    await invariants(c.u.id);

    await expect(cashback.adminReview(admin.id, toReject.id, 'REJECTED', 'it')).rejects.toThrow('Giao dịch đã ở trạng thái này.');
    await expect(cashback.adminReview(admin.id, settled.id, 'REJECTED', 'it')).rejects.toThrow('Giao dịch đã trả về Ví');
    expect(await books(c, cp.id, v.id)).toEqual(rejected);
    await invariants(c.u.id);
  });
});
