import { randomBytes, randomInt } from 'node:crypto';
import { HttpException, ValidationPipe } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, type TestingModule } from '@nestjs/testing';
import { FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_FLAG } from '@tubutree/shared-types';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { ZONE_HCM_EXCLUDED_WARDS_KEY } from '../../src/modules/catalog/zone-storefronts';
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
import { deliveryConfirmDeadline } from '../../src/modules/orders/delivery-confirm-deadline';
import { CustomerRefundsService } from '../../src/modules/orders/customer-refunds.service';
import { moveAccountRows } from '../../src/modules/auth/account-merge-core';
import { OrdersService } from '../../src/modules/orders/orders.service';
import { ORDER_PAYMENT_REMINDER_TEMPLATE, PendingPaymentExpiryCron } from '../../src/modules/orders/pending-payment-expiry.cron';
import { FLASH_HOLD_BANK_TRANSFER_GRACE_MS } from '../../src/modules/orders/pending-payment-ttl';
import { holdPastNight } from '../../src/modules/orders/night-transfer-hold';
import { AdminService } from '../../src/modules/admin/admin.service';
import { MerchantFulfilmentService } from '../../src/modules/merchant/merchant-fulfilment.service';
import { buildFlowerReconciliation } from '../../src/modules/flower-partner/flower-reconcile';
import { AuthService } from '../../src/modules/auth/auth.service';
import { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import { BankTransferService } from '../../src/modules/integrations/payment/bank-transfer.service';
import { GuestCheckoutService } from '../../src/modules/checkout/guest/guest-checkout.service';
import { WEB_GUEST_CHECKOUT_ENABLED_KEY } from '../../src/modules/checkout/guest/guest-checkout.config';
import { GuestPlaceOrderDto } from '../../src/modules/checkout/guest/dto/guest-checkout.dto';
import type { Env } from '../../src/config/env.validation';
import { createUser, orderNotices, pinConfig, randCode, setConfig, uniquePhone, warmPool } from './helpers';

const FLAG = 'checkout.partner_transfer_enabled';
const SLUGS = 'checkout.partner_transfer_slugs';
const HOUR = 3_600_000;

/**
 * Chuyển khoản trước cho đơn chỉ gồm một đối tác trong danh sách cho phép (cờ checkout.partner_transfer_enabled), trên Postgres thật với các service
 * tiền là bản thật: trả đủ, trả thiếu, trả trễ, huỷ sau khi trả, đơn trộn hai nơi giao, bảng tiền phải trả đối tác, và cờ tắt như trước.
 */
describe('Chuyển khoản trước cho đơn hoa (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let config: SystemConfigService;
  let checkout: CheckoutService;
  let cart: CartService;
  let orders: OrdersService;
  let admin: AdminService;
  let fulfilment: MerchantFulfilmentService;
  let cron: PendingPaymentExpiryCron;
  let guest: GuestCheckoutService;
  let store: { id: string; ownerUserId: string };
  let otherStore: { id: string; ownerUserId: string };
  let adminId = '';
  const notify = jest.fn().mockResolvedValue(true);
  const restores: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService, AnalyticsEventsService, CartService, CheckoutService, CouponsService, PricingService, LoyaltyService, AffiliateService,
        RewardPointsService, WalletService, WalletLedgerService, CashbackService, ComboService, FlashSaleService, OrderReversalService,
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
    config = moduleRef.get(SystemConfigService);
    checkout = moduleRef.get(CheckoutService);
    cart = moduleRef.get(CartService);
    const loyalty = moduleRef.get(LoyaltyService);
    const affiliate = moduleRef.get(AffiliateService);
    const reversal = moduleRef.get(OrderReversalService);
    const notifications = moduleRef.get(NotificationsService);
    const status = new OrderStatusService(prisma, loyalty, affiliate, notifications, reversal, undefined, moduleRef.get(AnalyticsEventsService));
    orders = new OrdersService(prisma, loyalty, cart, notifications, config, affiliate, reversal, undefined, status);
    fulfilment = new MerchantFulfilmentService(prisma, status, notifications, config);
    admin = new AdminService(prisma, config, loyalty, affiliate, notifications, reversal, status, {} as never, {} as never, {} as never, fulfilment);
    cron = new PendingPaymentExpiryCron(prisma, config, status);
    const cfg: Record<string, unknown> = { JWT_ACCESS_SECRET: 'it-secret-partner-transfer', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30, JWT_REFRESH_REUSE_GRACE_SECONDS: 30 };
    const env = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    const auth = new AuthService(prisma, new JwtService(), env, {} as never, new RbacService(prisma, fulfilment));
    guest = new GuestCheckoutService(prisma, checkout, auth, new BankTransferService(prisma, config), config, moduleRef.get(AnalyticsEventsService), env, {} as never);
    restores.push(await pinConfig(prisma, WEB_GUEST_CHECKOUT_ENABLED_KEY, true));
    restores.push(await pinConfig(prisma, 'payment.bank_bin', '970436'));
    restores.push(await pinConfig(prisma, 'payment.bank_account_no', '1234567890'));

    adminId = (await createUser(prisma, { role: 'ADMIN' })).id;
    store = await shop(FLOWER_STOREFRONT_SLUG);
    otherStore = await shop(`itpt-${randCode(8).toLowerCase()}`);
    restores.push(await pinConfig(prisma, FLOWER_ZONE_FLAG, true));
    restores.push(await pinConfig(prisma, ZONE_HCM_EXCLUDED_WARDS_KEY, ['84_VN7926740']));
    restores.push(await pinConfig(prisma, FLAG, true));
    restores.push(await pinConfig(prisma, SLUGS, [FLOWER_STOREFRONT_SLUG]));
    await setConfig(prisma, 'merchant.settlement_hold_days', 7);
  });

  afterAll(async () => {
    for (const restore of restores.reverse()) await restore();
    // Đơn đã trỏ tới gian hàng nên không xoá: trả lại slug cho spec khác.
    if (store) await prisma.storefront.update({ where: { id: store.id }, data: { slug: `it-hoa-${randCode(8).toLowerCase()}` } });
    await moduleRef?.close();
  });

  beforeEach(async () => {
    notify.mockClear();
    await config.set(FLAG, true as never, 'it');
    await config.set(SLUGS, [FLOWER_STOREFRONT_SLUG] as never, 'it');
  });

  async function shop(slug: string) {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const s = await prisma.storefront.create({
      data: { type: 'MERCHANT', slug, title: slug, ownerUserId: owner.id, isPublished: true, publishedAt: new Date(), commissionPct: 0.2, shippingFee: 30_000 },
    });
    return { id: s.id, ownerUserId: owner.id };
  }

  async function variation(price: number, storefrontId: string | null) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: storefrontId ? null : `itpt-p-${tag}`,
        storefrontId,
        fulfilment: storefrontId ? 'MERCHANT' : 'TUBU',
        approvalStatus: 'APPROVED',
        approvedAt: new Date(),
        brand: 'IT',
        slug: `itpt-${tag.toLowerCase()}`,
        name: `SP ${tag}`,
        description: 'IT',
        basePrice: price,
        variations: { create: { pancakeId: storefrontId ? null : `itpt-v-${tag}`, sku: `ITPT-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: price, stock: 10 } },
      },
      include: { variations: true },
    });
    return p.variations[0]!.id;
  }

  async function buyer(variationIds: string[]) {
    const phone = `09${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
    const u = await createUser(prisma, { phone, walletBalance: 0 });
    const addr = await prisma.address.create({
      data: { userId: u.id, recipient: 'Khach IT', phone, province: 'TP. Ho Chi Minh', provinceCode: '84_VN79', district: '', districtCode: '', ward: 'Phuong Ben Nghe', wardCode: '84_VN79_IT', street: '1 IT' },
    });
    for (const id of variationIds) await cart.addItem(u.id, { variationId: id, quantity: 1 });
    return { userId: u.id, addressId: addr.id };
  }

  const vnDay = (offset: number) => new Date(Date.now() + 7 * HOUR + offset * 24 * HOUR).toISOString().slice(0, 10);
  const flower = () => ({ recipientName: 'Lan', recipientPhone: '0912345678', deliveryDate: vnDay(1), deliverySlot: '08:00-10:00' });
  const slotStart = (f: { deliveryDate: string; deliverySlot: string }) => new Date(`${f.deliveryDate}T${f.deliverySlot.slice(0, 5)}:00+07:00`).getTime();
  const messageOf = (e: unknown) => (e instanceof HttpException ? ((e.getResponse() as { message?: string }).message ?? e.message) : String(e));
  const told = (userId: string, template: string) => notify.mock.calls.filter((c) => c[0] === userId && c[1] === template);
  const read = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
  const refunds = (orderId: string) => prisma.orderCustomerRefund.findMany({ where: { orderId } });
  const walletOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).walletBalance;
  const shopRow = async (orderId: string) => (await fulfilment.listOrders(store.ownerUserId, undefined, 1, 100)).data.find((o) => o.id === orderId);

  async function placed(price = 650_000, f = flower()) {
    const variationId = await variation(price, store.id);
    const b = await buyer([variationId]);
    const res = await checkout.placeOrder(b.userId, { addressId: b.addressId, paymentMethod: 'BANK_TRANSFER', flower: f } as never, `itpt-${randCode(16)}`);
    const order = await prisma.order.findFirstOrThrow({ where: { code: res.code } });
    return { ...b, variationId, order };
  }

  it('chưa trả: chờ tiền, hạn sớm hơn khung giao cả khi cộng ân hạn, tiệm không được báo và không thấy đơn', async () => {
    const f = flower();
    const { order, userId } = await placed(650_000, f);
    expect(order).toMatchObject({ status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER', fulfiller: 'MERCHANT', total: 680_000 });
    expect(order.paymentHoldUntil!.getTime()).toBeGreaterThan(Date.now());
    expect(order.paymentHoldUntil!.getTime() + FLASH_HOLD_BANK_TRANSFER_GRACE_MS).toBeLessThan(slotStart(f));
    expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toHaveLength(0);
    expect(told(userId, 'ORDER_AWAITING_PAYMENT')).toHaveLength(1);
    expect(orderNotices(notify.mock.calls, order.code).staff).toEqual([]);
    expect(await shopRow(order.id)).toBeUndefined();
    await expect(fulfilment.accept(store.ownerUserId, order.id)).rejects.toThrow('Không tìm thấy');
  });

  it('trả đủ: đơn xác nhận, tiệm được báo đúng một lần, bảng tiền Tubu trả tiệm = hàng + phí giao − phí sàn', async () => {
    const { order } = await placed();
    await Promise.all([admin.confirmOrderPayment(adminId, order.id, { amount: 680_000 }), admin.confirmOrderPayment(adminId, order.id, { amount: 680_000 })]);
    expect(await read(order.id)).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'PAID' });
    expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toHaveLength(1);
    expect(await shopRow(order.id)).toBeDefined();
    const { staff } = orderNotices(notify.mock.calls, order.code);
    expect(staff.length).toBeGreaterThan(0);
    expect(new Set(staff).size).toBe(staff.length);

    await fulfilment.accept(store.ownerUserId, order.id);
    await fulfilment.ship(store.ownerUserId, order.id, { carrier: 'Tiệm giao', trackingCode: 'IT1' });
    await fulfilment.deliver(store.ownerUserId, order.id);
    await prisma.order.update({ where: { id: order.id }, data: { deliveredAt: new Date(Date.now() - 10 * 24 * HOUR) } });
    const line = (await fulfilment.statementFor(store.id)).lines.find((l) => l.orderId === order.id)!;
    expect(line).toMatchObject({ goodsAmount: 650_000, shippingFee: 30_000, commissionAmount: 130_000, codCollected: 0, netAmount: 550_000 });
    expect(buildFlowerReconciliation([await read(order.id)]).totals).toMatchObject({ codCollected: 0, netAmount: 550_000 });
  });

  it('trả tiền muộn hơn lúc đặt: hạn xác nhận của tiệm tính từ lúc nhận tiền', async () => {
    const { order } = await placed();
    await prisma.order.update({ where: { id: order.id }, data: { createdAt: new Date(Date.now() - 20 * 24 * HOUR) } });
    await admin.confirmOrderPayment(adminId, order.id);
    const overdue = async () => (await fulfilment.overdueOrders(await fulfilment.slaConfig(), new Date())).some((o) => o.id === order.id);
    const row = (await shopRow(order.id))!;
    expect(row.sla.state).toBeNull();
    expect('paidAt' in row || 'paymentHoldUntil' in row).toBe(false);
    expect(await overdue()).toBe(false);
    await prisma.order.update({ where: { id: order.id }, data: { paidAt: new Date(Date.now() - 19 * 24 * HOUR) } });
    expect((await shopRow(order.id))!.sla.state).toBe('CONFIRM_OVERDUE');
    expect(await overdue()).toBe(true);
  });

  it('trả thiếu: không xác nhận được, tiệm chưa được báo; khách huỷ rồi ghi số đã nhận thì vào danh sách chờ hoàn đúng số đó', async () => {
    const { order, userId } = await placed();
    await expect(admin.confirmOrderPayment(adminId, order.id, { amount: 500_000 })).rejects.toThrow('chưa xác nhận thanh toán được');
    expect(await read(order.id)).toMatchObject({ status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID' });
    await orders.cancel(userId, order.code);
    expect(await refunds(order.id)).toHaveLength(0);
    await admin.confirmOrderPayment(adminId, order.id, { amount: 500_000 });
    expect(await refunds(order.id)).toEqual([expect.objectContaining({ amount: 500_000, status: 'PENDING', method: 'MANUAL_TRANSFER', kind: 'LATE_PAYMENT' })]);
    expect(notify.mock.calls.filter((c) => c[0] === store.ownerUserId)).toHaveLength(0);
  });

  it('trả trễ: còn ân hạn thì chưa huỷ; quá ân hạn thì tự huỷ, trả tồn, không báo tiệm; tiền về sau vào danh sách chờ hoàn', async () => {
    const { order, userId, variationId } = await placed();
    // Khung 08:00 nên hạn trả là 06:00 sáng: hệ thống chờ tới trưa.
    const hold = holdPastNight(order.paymentHoldUntil!.getTime());
    await cron.expireFlashHolds(new Date(hold + FLASH_HOLD_BANK_TRANSFER_GRACE_MS - 1_000));
    expect((await read(order.id)).status).toBe('PENDING_PAYMENT');
    await cron.expireFlashHolds(new Date(hold + FLASH_HOLD_BANK_TRANSFER_GRACE_MS + 1_000));
    expect((await read(order.id)).status).toBe('CANCELLED');
    expect((await prisma.variation.findUniqueOrThrow({ where: { id: variationId } })).stock).toBe(10);
    const last = await prisma.orderStatusHistory.findFirstOrThrow({ where: { orderId: order.id, toStatus: 'CANCELLED' } });
    expect(last.note).not.toContain('Giờ vàng');
    expect(await shopRow(order.id)).toBeUndefined();

    await admin.confirmOrderPayment(adminId, order.id);
    expect(await read(order.id)).toMatchObject({ status: 'CANCELLED', paymentStatus: 'UNPAID' });
    expect(await refunds(order.id)).toEqual([expect.objectContaining({ amount: 680_000, status: 'PENDING', kind: 'LATE_PAYMENT' })]);
    expect(notify.mock.calls.filter((c) => c[0] === store.ownerUserId)).toHaveLength(0);
    expect(await walletOf(userId)).toBe(0);
  });

  it.each(['tiệm huỷ', 'khách huỷ'])('huỷ sau khi trả (%s): đủ tiền vào danh sách chờ hoàn, không tự cộng Ví, admin được báo, tiệm không được trả', async (who) => {
    const { order, userId } = await placed();
    await admin.confirmOrderPayment(adminId, order.id);
    if (who === 'tiệm huỷ') await fulfilment.cancel(store.ownerUserId, order.id, 'Hết hoa');
    else await orders.cancel(userId, order.code);
    expect(await read(order.id)).toMatchObject({ status: 'CANCELLED', paymentStatus: 'REFUNDED' });
    expect(await refunds(order.id)).toEqual([expect.objectContaining({ amount: 680_000, status: 'PENDING', method: 'MANUAL_TRANSFER', kind: 'CANCEL', bankAccountNo: null })]);
    expect(await walletOf(userId)).toBe(0);
    // DB dùng chung với spec khác có thể đã quá số admin tối đa mỗi tin (notify-admins): không trông vào đúng admin của spec này.
    const alerted = notify.mock.calls.filter((c) => c[1] === 'OPS_REFUND_ALERT' && c[2].order_code === order.code).map((c) => c[0]);
    expect(alerted.length).toBeGreaterThan(0);
    expect(new Set(alerted).size).toBe(alerted.length);
    expect(told(store.ownerUserId, 'MERCHANT_ORDER_CANCELLED')).toHaveLength(who === 'khách huỷ' ? 1 : 0);
    expect((await fulfilment.statementFor(store.id)).lines.some((l) => l.orderId === order.id)).toBe(false);
  });

  it('khách tự chọn Ví lúc huỷ: giữ lựa chọn của khách, cộng Ví ngay một lần', async () => {
    const { order, userId } = await placed();
    await admin.confirmOrderPayment(adminId, order.id);
    await orders.cancel(userId, order.code, { refundMethod: 'WALLET' } as never);
    expect(await walletOf(userId)).toBe(680_000);
    expect((await refunds(order.id)).filter((r) => r.status === 'PENDING')).toHaveLength(0);
  });

  it('khách chưa đăng nhập, tiệm huỷ sau khi trả: khoản chờ hoàn có SĐT; đăng nhập xong khoản đi theo đơn và khách chọn được nơi nhận', async () => {
    const { order, userId } = await placed();
    await prisma.order.update({ where: { id: order.id }, data: { guestPhone: '0912345678' } });
    await admin.confirmOrderPayment(adminId, order.id);
    await fulfilment.cancel(store.ownerUserId, order.id, 'Hết hoa');
    const [row] = await refunds(order.id);
    expect(row).toMatchObject({ userId, phone: '0912345678', amount: 680_000, status: 'PENDING' });

    const member = await createUser(prisma, { walletBalance: 0 });
    await prisma.$transaction((tx) => moveAccountRows(tx, userId, member.id));
    const mine = new CustomerRefundsService(prisma);
    await expect(mine.chooseDestination(userId, row!.id, { refundMethod: 'WALLET' })).rejects.toThrow('Không tìm thấy khoản hoàn tiền');
    await mine.chooseDestination(member.id, row!.id, { refundMethod: 'WALLET' });
    expect(await walletOf(member.id)).toBe(680_000);
    expect(await walletOf(userId)).toBe(0);
    await expect(mine.chooseDestination(member.id, row!.id, { refundMethod: 'WALLET' })).rejects.toThrow();
    expect(await walletOf(member.id)).toBe(680_000);
  });

  it('khách chưa đăng nhập, tiền về sau khi đơn đã tự huỷ: khoản chờ hoàn có SĐT để admin gọi', async () => {
    const { order } = await placed();
    await prisma.order.update({ where: { id: order.id }, data: { guestPhone: '0912345678' } });
    await cron.expireFlashHolds(new Date(holdPastNight(order.paymentHoldUntil!.getTime()) + FLASH_HOLD_BANK_TRANSFER_GRACE_MS + 1_000));
    await admin.confirmOrderPayment(adminId, order.id);
    expect(await refunds(order.id)).toEqual([expect.objectContaining({ kind: 'LATE_PAYMENT', amount: 680_000, status: 'PENDING', phone: '0912345678' })]);
  });

  describe('khách chưa đăng nhập, từ đặt tới nhận lại tiền (service đặt đơn khách vãng lai và trang QR là bản thật)', () => {
    const key = () => randomBytes(32).toString('base64url');

    async function guestPlaced() {
      const phone = uniquePhone();
      const trackingKey = key();
      const variationId = await variation(650_000, store.id);
      const address = { recipient: 'Khach IT', phone, province: 'TP. Ho Chi Minh', provinceCode: '84_VN79', district: '', districtCode: '', ward: 'Phuong Ben Nghe', wardCode: '84_VN79_IT', street: '1 IT' };
      const body = { lines: [{ variationId, quantity: 1 }], address, paymentMethod: 'BANK_TRANSFER', trackingKey, fillMs: 20_000, flower: flower() };
      const dto = (await new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }).transform(body, { type: 'body', metatype: GuestPlaceOrderDto })) as GuestPlaceOrderDto;
      const meta = { deviceId: `w_${randomBytes(24).toString('base64url')}`, ip: `10.9.${randomInt(0, 250)}.${randomInt(0, 250)}` };
      const { code } = await guest.placeOrder(meta, dto, `itpt-${randCode(16)}`);
      return { phone, trackingKey, order: await prisma.order.findUniqueOrThrow({ where: { code } }) };
    }

    it('đặt, xem hạn trả, trả đủ, tiệm huỷ, Tubu gọi rồi chuyển khoản lại: mỗi bước trang theo dõi nói đúng và không lộ SĐT hay tài khoản', async () => {
      const { phone, trackingKey, order } = await guestPlaced();
      const track = () => guest.track(order.code, trackingKey);
      expect(order).toMatchObject({ status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', fulfiller: 'MERCHANT', guestPhone: phone, total: 680_000 });
      expect(await track()).toMatchObject({ status: 'PENDING_PAYMENT', refundStatus: null, paymentDeadline: order.paymentHoldUntil!.toISOString() });
      expect(await guest.bankQr(order.code, trackingKey)).toMatchObject({ memo: order.code, paymentDeadline: order.paymentHoldUntil!.toISOString() });
      expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toHaveLength(0);

      await admin.confirmOrderPayment(adminId, order.id, { amount: 680_000 });
      expect(await track()).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'PAID', refundStatus: null, paymentDeadline: null });
      expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toHaveLength(1);

      await fulfilment.cancel(store.ownerUserId, order.id, 'Hết hoa');
      expect(await track()).toMatchObject({ status: 'CANCELLED', refundStatus: 'WAITING_CALL' });
      const alert = notify.mock.calls.find((c) => c[1] === 'OPS_REFUND_ALERT' && c[2].order_code === order.code)!;
      expect(alert[2].message).toContain('phải gọi khách hỏi tài khoản nhận');

      const queue = new CustomerRefundsService(prisma);
      const row = (await queue.list('OPEN', 1, 20, undefined, { q: order.code })).data[0]!;
      expect(row).toMatchObject({ mustCall: true, phone, amount: 680_000 });
      await queue.claim(adminId, row.id, { bankName: 'Vietcombank', accountNumber: '0099887766', accountName: 'KHACH IT' });
      expect((await track()).refundStatus).toBe('SENDING');
      await queue.markPaid(adminId, row.id, { bankRef: `FT${randCode(10)}` });
      const done = await track();
      expect(done.refundStatus).toBe('DONE');
      const shown = JSON.stringify(done);
      for (const secret of [phone, '0099887766', 'KHACH IT', 'Vietcombank', row.id]) expect(shown).not.toContain(secret);
      expect(await refunds(order.id)).toHaveLength(1);
      expect(await walletOf(order.userId)).toBe(0);
    });

    it('không trả đúng hạn: đơn tự huỷ, trang không hứa hoàn; tiền về sau thì trang báo đang chờ hoàn', async () => {
      const { trackingKey, order } = await guestPlaced();
      await cron.expireFlashHolds(new Date(holdPastNight(order.paymentHoldUntil!.getTime()) + FLASH_HOLD_BANK_TRANSFER_GRACE_MS + 1_000));
      expect(await guest.track(order.code, trackingKey)).toMatchObject({ status: 'CANCELLED', refundStatus: null, paymentDeadline: null });
      await admin.confirmOrderPayment(adminId, order.id);
      expect((await guest.track(order.code, trackingKey)).refundStatus).toBe('WAITING_CALL');
    });
  });

  it('nhắc trước hạn: khách có tài khoản được nhắc đúng một lần', async () => {
    const { order, userId } = await placed();
    const real = new NotificationsService(prisma, {} as never, moduleRef.get(AnalyticsEventsService));
    const reminder = new PendingPaymentExpiryCron(prisma, config, {} as never, real);
    await prisma.notificationTemplate.upsert({
      where: { code: ORDER_PAYMENT_REMINDER_TEMPLATE },
      create: { id: 'nt-order-payment-reminder', code: ORDER_PAYMENT_REMINDER_TEMPLATE, channel: 'INAPP', bodyTemplate: '{{order_code}} {{deadline}}' },
      update: {},
    });
    const hold = order.paymentHoldUntil!.getTime();
    // Đơn đặt từ hôm trước để cả ba mốc đều đã qua nửa thời gian chờ, bất kể test chạy giờ nào.
    await prisma.order.update({ where: { id: order.id }, data: { createdAt: new Date(hold - 10 * HOUR) } });
    const mine = () => prisma.notificationLog.count({ where: { userId, templateCode: ORDER_PAYMENT_REMINDER_TEMPLATE } });
    await reminder.remindBeforeExpiry(new Date(hold - 90 * 60_000));
    expect(await mine()).toBe(0);
    await reminder.remindBeforeExpiry(new Date(hold - 50 * 60_000));
    await reminder.remindBeforeExpiry(new Date(hold - 40 * 60_000));
    expect(await mine()).toBe(1);
  });

  /** Lý do chặn từng cách trả ở báo giá và ở đặt đơn cho cùng một giỏ. */
  async function reasons(variationIds: string[], f?: object) {
    const b = await buyer(variationIds);
    const q = await checkout.quote(b.userId, { addressId: b.addressId } as never);
    const ask = async (method: string): Promise<[string | null, string | null]> => {
      const placedReason = await checkout
        .placeOrder(b.userId, { addressId: b.addressId, paymentMethod: method, ...(f ? { flower: f } : {}) } as never, `itpt-${randCode(16)}`)
        .then(() => null, messageOf);
      return [q.blockedPaymentMethods[method] ?? null, placedReason];
    };
    return { zalopay: await ask('ZALOPAY'), transfer: await ask('BANK_TRANSFER') };
  }

  it('đơn trộn hai nơi giao, đối tác ngoài danh sách: vẫn chặn, báo giá và đặt đơn cùng một câu', async () => {
    const hoa = await variation(650_000, store.id);
    const tubu = await variation(60_000, null);
    const khac = await variation(650_000, otherStore.id);
    for (const lines of [[hoa, tubu], [hoa, khac]]) {
      const r = await reasons(lines, flower());
      expect(r.transfer[0]).toContain('nhiều nơi giao');
      expect(r.transfer[1]).toBe(r.transfer[0]);
    }
    const other = await reasons([khac]);
    expect(other.transfer[0]).toContain('nhà cung cấp tự giao');
    expect(other.transfer[1]).toBe(other.transfer[0]);
    const only = await reasons([hoa], flower());
    expect(only.transfer).toEqual([null, null]);
    expect(only.zalopay[0]).toContain('nhà cung cấp tự giao');
    expect(only.zalopay[1]).toBe(only.zalopay[0]);
  });

  it.each([
    ['cờ tắt', false, [FLOWER_STOREFRONT_SLUG]],
    ['danh sách rỗng', true, []],
  ])('%s: chuyển khoản vẫn bị chặn đúng câu cũ, COD vẫn báo tiệm ngay', async (_name, on, slugs) => {
    await config.set(FLAG, on as never, 'it');
    await config.set(SLUGS, slugs as never, 'it');
    const hoa = await variation(450_000, store.id);
    const old = 'Hàng do nhà cung cấp tự giao chỉ thanh toán được khi nhận hàng (COD) hoặc bằng Ví Tubu.';
    // clock-guard-ignore: flower() chỉ là đầu vào, giá trị mong đợi là câu cố định
    expect((await reasons([hoa], flower())).transfer).toEqual([old, old]);
    const b = await buyer([hoa]);
    const res = await checkout.placeOrder(b.userId, { addressId: b.addressId, paymentMethod: 'COD', flower: flower() } as never, `itpt-${randCode(16)}`);
    expect(await prisma.order.findFirstOrThrow({ where: { code: res.code } })).toMatchObject({ status: 'CONFIRMED', paymentHoldUntil: null });
    expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toHaveLength(1);
  });

  describe('đơn hoa COD của Mini App khi chuyển khoản trước đang bật', () => {
    async function placedInMini() {
      const b = await buyer([await variation(450_000, store.id)]);
      const res = await checkout.placeOrder(
        b.userId,
        { addressId: b.addressId, paymentMethod: 'COD', flower: flower() } as never,
        `itpt-${randCode(16)}`,
        'miniapp',
        undefined,
        null,
        { configured: true },
      );
      return prisma.order.findFirstOrThrow({ where: { code: res.code } });
    }

    it('chờ xác nhận tới hạn đặt của ngày giao, không theo hạn chuyển khoản; quá hạn thì tự huỷ, không nhắc chuyển khoản, không báo tiệm', async () => {
      const order = await placedInMini();
      expect(order).toMatchObject({ status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'COD', fulfiller: 'MERCHANT' });
      expect(order.paymentHoldUntil).toEqual(deliveryConfirmDeadline(order.shippingAddress));
      expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toHaveLength(0);

      await cron.expireFlashHolds(new Date(order.paymentHoldUntil!.getTime() + 24 * HOUR));
      expect((await read(order.id)).status).toBe('CANCELLED');
      const last = await prisma.orderStatusHistory.findFirstOrThrow({ where: { orderId: order.id, toStatus: 'CANCELLED' } });
      expect(last.note).toContain('Zalo');
      expect(last.note).not.toContain('chuyển khoản');
      expect(notify.mock.calls.filter((c) => c[0] === store.ownerUserId)).toHaveLength(0);
      expect(await refunds(order.id)).toHaveLength(0);
    });

    it('admin xác nhận tay: tiệm nhận báo đơn mới đúng một lần dù bấm hai lần cùng lúc, đơn vẫn chưa trả tiền', async () => {
      const order = await placedInMini();
      const actor = { id: adminId, role: 'ADMIN' } as never;
      await Promise.allSettled([1, 2].map(() => admin.updateOrderStatus(actor, order.id, 'CONFIRMED' as never)));
      expect(await read(order.id)).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'UNPAID', paymentMethod: 'COD' });
      expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toEqual([[store.ownerUserId, 'MERCHANT_ORDER_NEW', { order_code: order.code, total: order.total.toLocaleString('vi-VN') }]]);
    });

    it('xác nhận muộn hơn lúc đặt: hạn của tiệm tính từ lúc xác nhận, ở danh sách của tiệm, danh sách quá hạn và số đếm', async () => {
      const order = await placedInMini();
      await prisma.order.update({ where: { id: order.id }, data: { createdAt: new Date(Date.now() - 20 * 24 * HOUR) } });
      const before = await fulfilment.countOverdue();
      await admin.updateOrderStatus({ id: adminId, role: 'ADMIN' } as never, order.id, 'CONFIRMED' as never);
      const sla = await fulfilment.slaConfig();
      const overdue = async () => (await fulfilment.overdueOrders(sla, new Date())).some((o) => o.id === order.id);
      const confirmed = await prisma.orderStatusHistory.findFirstOrThrow({ where: { orderId: order.id, toStatus: 'CONFIRMED' } });

      const row = (await shopRow(order.id))!;
      expect(row.sla).toEqual({ state: null, dueAt: new Date(confirmed.createdAt.getTime() + sla.confirmHours * HOUR) });
      expect('codConfirmedAt' in row).toBe(false);
      expect(await overdue()).toBe(false);
      expect(await fulfilment.countOverdue()).toBe(before);

      await prisma.orderStatusHistory.update({ where: { id: confirmed.id }, data: { createdAt: new Date(Date.now() - 19 * 24 * HOUR) } });
      expect((await shopRow(order.id))!.sla.state).toBe('CONFIRM_OVERDUE');
      expect(await overdue()).toBe(true);
      expect(await fulfilment.countOverdue()).toBe(before + 1);
      const late = (await fulfilment.adminOverview()).overdue.find((o) => o.id === order.id)!;
      expect(late.sla).toEqual({ state: 'CONFIRM_OVERDUE', dueAt: (await shopRow(order.id))!.sla.dueAt });
    });

    it('admin bấm thẳng "Đã đóng gói" khi đơn còn chờ xác nhận: tiệm vẫn nhận báo đơn mới, hạn gửi tính từ lúc bấm', async () => {
      const order = await placedInMini();
      await prisma.order.update({ where: { id: order.id }, data: { createdAt: new Date(Date.now() - 20 * 24 * HOUR) } });
      await admin.updateOrderStatus({ id: adminId, role: 'ADMIN' } as never, order.id, 'PACKED' as never);
      const sla = await fulfilment.slaConfig();
      const packed = await prisma.orderStatusHistory.findFirstOrThrow({ where: { orderId: order.id, toStatus: 'PACKED' } });

      expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toHaveLength(1);
      expect((await shopRow(order.id))!.sla).toEqual({ state: null, dueAt: new Date(packed.createdAt.getTime() + sla.shipHours * HOUR) });
      expect((await fulfilment.overdueOrders(sla, new Date())).some((o) => o.id === order.id)).toBe(false);
    });

    it('đã xác nhận mà tiệm để quá giờ: vẫn vào danh sách quá hạn dù đơn có hạn giữ và chưa có ngày trả tiền', async () => {
      const order = await placedInMini();
      await prisma.order.update({ where: { id: order.id }, data: { status: 'CONFIRMED', createdAt: new Date(Date.now() - 19 * 24 * HOUR) } });
      expect((await shopRow(order.id))!.sla.state).toBe('CONFIRM_OVERDUE');
      const overdue = await fulfilment.overdueOrders(await fulfilment.slaConfig(), new Date());
      expect(overdue.some((o) => o.id === order.id)).toBe(true);
    });
  });

  it('tắt cờ khi đơn đã đặt: đơn đó vẫn trả được, tiệm được báo, huỷ vẫn vào danh sách chờ hoàn', async () => {
    const { order } = await placed();
    await config.set(FLAG, false as never, 'it');
    await admin.confirmOrderPayment(adminId, order.id);
    expect(told(store.ownerUserId, 'MERCHANT_ORDER_NEW')).toHaveLength(1);
    await fulfilment.cancel(store.ownerUserId, order.id, 'Hết hoa');
    expect(await refunds(order.id)).toEqual([expect.objectContaining({ amount: 680_000, status: 'PENDING' })]);
  });
});
