import { randomInt } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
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
import { ComboService } from '../../src/modules/storefront/combo.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { EventWheelGiftService } from '../../src/modules/event-wheel/event-wheel-gift';
import { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import { CashbackService } from '../../src/modules/cashback/cashback.service';
import { CashbackProviderRegistry } from '../../src/modules/cashback/providers/cashback-provider.registry';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { PendingPaymentExpiryCron } from '../../src/modules/orders/pending-payment-expiry.cron';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

const MIN = 60_000;
const DAY = 86_400_000;

/**
 * Diễn tập 23:59 ngày 31/12: Giá sốc và vòng quay cùng hết hạn. Giờ của CSDL và của tiến trình là giờ thật, nên "hết giờ" được dựng bằng cách lùi
 * `endAt` của đợt; cron nhận `now` tường minh.
 */
describe('Giá sốc và vòng quay hết hạn đêm giao thừa (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let cart: CartService;
  let checkout: CheckoutService;
  let orderStatus: OrderStatusService;
  const created = { userIds: [] as string[], productIds: [] as string[], flashSaleIds: [] as string[] };
  const eventIds: string[] = [];
  const restores: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    const notifications = { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) };
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        AnalyticsEventsService,
        CartService,
        CheckoutService,
        CouponsService,
        ComboService,
        FlashSaleService,
        PricingService,
        LoyaltyService,
        AffiliateService,
        RewardPointsService,
        WalletService,
        CashbackService,
        OrderReversalService,
        EventWheelGiftService,
        { provide: LifecycleService, useValue: {} },
        { provide: NotificationsService, useValue: notifications },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined) } },
        { provide: GomdonOrderService, useValue: { isRecyclingEnabled: jest.fn().mockResolvedValue(false), enqueuePush: jest.fn() } },
        { provide: CashbackProviderRegistry, useValue: { all: () => [] } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    restores.push(
      await pinConfig(prisma, 'shipping.free_threshold', 199_000),
      await pinConfig(prisma, 'shipping.flat_fee_below_threshold', 19_000),
      await pinConfig(prisma, 'shipping.first_order_free_enabled', false),
    );
    cart = moduleRef.get(CartService);
    checkout = moduleRef.get(CheckoutService);
    orderStatus = new OrderStatusService(
      prisma,
      moduleRef.get(LoyaltyService),
      moduleRef.get(AffiliateService),
      notifications as unknown as NotificationsService,
      moduleRef.get(OrderReversalService),
      undefined,
      moduleRef.get(AnalyticsEventsService),
    );
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.seasonalEventGiftClaim.deleteMany({ where: { eventId: { in: eventIds } } });
      await prisma.seasonalEvent.deleteMany({ where: { id: { in: eventIds } } });
      await deleteItData(prisma, created);
      for (const restore of restores) await restore();
    }
    await moduleRef?.close();
  });

  async function product(price: number) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: `itgt-p-${tag}`,
        brand: 'IT',
        slug: `itgt-${tag.toLowerCase()}`,
        name: `SP ${tag}`,
        description: 'IT',
        basePrice: price,
        images: [],
        variations: { create: { pancakeId: `itgt-v-${tag}`, sku: `ITGT-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: price, stock: 50, pancakeStock: 50 } },
      },
      include: { variations: true },
    });
    created.productIds.push(p.id);
    return { productId: p.id, variationId: p.variations[0]!.id };
  }

  async function buyer() {
    const phone = `09${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
    const u = await createUser(prisma, { phone, zaloId: `z-${randCode(10)}` });
    created.userIds.push(u.id);
    const addr = await prisma.address.create({
      data: { userId: u.id, recipient: 'Khach IT', phone, province: 'Ha Noi', district: '', ward: 'Phuong IT', street: '1 Duong IT', provinceCode: '84_VN01', districtCode: '', wardCode: '00001' },
    });
    return { userId: u.id, addressId: addr.id };
  }

  async function sale(variationId: string, flashPrice: number, quota = 5) {
    const row = await prisma.flashSale.create({
      data: { title: `IT ${randCode(6)}`, startAt: new Date(Date.now() - DAY), endAt: new Date(Date.now() + MIN), isActive: true, createdBy: 'it', items: { create: { variationId, flashPrice, quota, perUserLimit: Math.min(2, quota) } } },
    });
    created.flashSaleIds.push(row.id);
    return row.id;
  }

  const endSale = (id: string) => prisma.flashSale.update({ where: { id }, data: { endAt: new Date(Date.now() - 1_000) } });

  it('đặt 23:58 trả tiền 00:02: giữ đúng giá sốc đã đặt, không bị huỷ giữa chừng; giỏ của khách khác về giá thường', async () => {
    const p = await product(100_000);
    const saleId = await sale(p.variationId, 85_000);
    const early = await buyer();
    const late = await buyer();
    await cart.addItem(early.userId, { variationId: p.variationId, quantity: 1 });
    await cart.addItem(late.userId, { variationId: p.variationId, quantity: 1 });
    const stale = await checkout.quote(late.userId, { addressId: late.addressId });
    expect(stale).toMatchObject({ subtotal: 85_000 });

    const placed = (await checkout.placeOrder(early.userId, { addressId: early.addressId, paymentMethod: 'BANK_TRANSFER' } as never, `itgt-${randCode(16)}`)) as { id: string };
    await endSale(saleId);

    const at0002 = new Date(Date.now() + 4 * MIN);
    await new PendingPaymentExpiryCron(prisma, moduleRef.get(SystemConfigService), orderStatus).expireFlashHolds(at0002);
    const waiting = await prisma.order.findUniqueOrThrow({ where: { id: placed.id } });
    expect(waiting).toMatchObject({ status: 'PENDING_PAYMENT', subtotal: 85_000, total: 104_000 });
    expect(waiting.paymentHoldUntil!.getTime()).toBeGreaterThan(at0002.getTime());

    expect((await orderStatus.markPaid(placed.id, { actorType: 'SYSTEM' })).order).toMatchObject({ paymentStatus: 'PAID' });
    const paid = await prisma.order.findUniqueOrThrow({ where: { id: placed.id }, include: { items: true } });
    expect(paid).toMatchObject({ status: 'CONFIRMED', total: 104_000 });
    expect(paid.items[0]).toMatchObject({ unitPrice: 85_000, total: 85_000 });
    expect((await prisma.flashSaleItem.findFirstOrThrow({ where: { flashSaleId: saleId } })).soldCount).toBe(1);

    expect((await cart.getCart(late.userId)).items[0]).toMatchObject({ unitPrice: 100_000 });
    await expect(
      checkout.placeOrder(late.userId, { addressId: late.addressId, paymentMethod: 'COD', expectedTotal: stale.total } as never, `itgt-${randCode(16)}`),
    ).rejects.toThrow('Tổng tiền đơn vừa thay đổi');
    expect(await prisma.order.count({ where: { userId: late.userId } })).toBe(0);
  });

  it('đặt 23:58 suất Giá sốc cuối, sáng hôm sau mới xác nhận tiền: suất không bán lại cho người khác, đơn giữ đúng giá đã đặt', async () => {
    const p = await product(100_000);
    const saleId = await sale(p.variationId, 85_000, 1);
    const early = await buyer();
    const late = await buyer();
    await cart.addItem(early.userId, { variationId: p.variationId, quantity: 1 });
    const placed = (await checkout.placeOrder(early.userId, { addressId: early.addressId, paymentMethod: 'BANK_TRANSFER' } as never, `itgt-${randCode(16)}`)) as { id: string };
    // Đêm trong quá khứ xa: lượt quét chỉ thấy đơn của ca này, không đụng đơn của spec khác trong DB dùng chung.
    await prisma.order.update({
      where: { id: placed.id },
      data: { createdAt: new Date('2001-12-31T23:58:00+07:00'), paymentHoldUntil: new Date('2002-01-01T00:13:00+07:00') },
    });

    const cron = new PendingPaymentExpiryCron(prisma, moduleRef.get(SystemConfigService), orderStatus);
    await cron.expireFlashHolds(new Date('2002-01-01T00:44:00+07:00'));
    await cron.expireFlashHolds(new Date('2002-01-01T08:30:00+07:00'));
    const sold = async () => (await prisma.flashSaleItem.findFirstOrThrow({ where: { flashSaleId: saleId } })).soldCount;
    expect(await sold()).toBe(1);
    await cart.addItem(late.userId, { variationId: p.variationId, quantity: 1 });
    expect(await checkout.quote(late.userId, { addressId: late.addressId })).toMatchObject({ subtotal: 100_000 });

    expect((await orderStatus.markPaid(placed.id, { actorType: 'ADMIN' })).order).toMatchObject({ paymentStatus: 'PAID' });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: placed.id } })).toMatchObject({ status: 'CONFIRMED', subtotal: 85_000, total: 104_000 });
    expect(await sold()).toBe(1);
  });

  it('quà vòng quay trúng trước giờ kết thúc, chưa nhận: sau giờ vẫn theo đơn với giá 0đ', async () => {
    const giftProduct = await product(60_000);
    const main = await product(100_000);
    const u = await buyer();
    const event = await prisma.seasonalEvent.create({
      data: {
        slug: `itgt-${randCode(8).toLowerCase()}`,
        title: 'IT',
        startsAt: new Date(Date.now() - 10 * DAY),
        endsAt: new Date(Date.now() - 1_000),
        prizes: { create: { label: 'Quà IT', type: 'PHYSICAL_GIFT', variationId: giftProduct.variationId, productId: giftProduct.productId, totalQuota: 10, weight: 1 } },
      },
      include: { prizes: true },
    });
    eventIds.push(event.id);
    const claim = await prisma.seasonalEventGiftClaim.create({
      data: {
        eventId: event.id, userId: u.userId, spinId: `itgt-${randCode(12)}`, prizeId: event.prizes[0]!.id, variationId: giftProduct.variationId,
        label: 'Quà IT', status: 'IN_CART', phoneHash: randCode(16), expiresAt: new Date(Date.now() + 5 * DAY),
      },
    });
    await cart.addItem(u.userId, { variationId: main.variationId, quantity: 1 });
    expect(await checkout.quote(u.userId, { addressId: u.addressId })).toMatchObject({ subtotal: 100_000, eventGift: { claimId: claim.id } });
    const placed = (await checkout.placeOrder(u.userId, { addressId: u.addressId, paymentMethod: 'COD', eventGiftClaimId: claim.id } as never, `itgt-${randCode(16)}`)) as { id: string };
    const order = await prisma.order.findUniqueOrThrow({ where: { id: placed.id }, include: { items: true } });
    expect(order.subtotal).toBe(100_000);
    expect(order.items.find((i) => i.variationId === giftProduct.variationId)).toMatchObject({ unitPrice: 0, total: 0, quantity: 1 });
    expect(await prisma.seasonalEventGiftClaim.findUniqueOrThrow({ where: { id: claim.id } })).toMatchObject({ status: 'REDEEMED', orderId: placed.id });
  });
});
