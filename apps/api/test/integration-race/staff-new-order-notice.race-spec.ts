import { createHmac, randomBytes, randomInt } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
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
import { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import { CashbackService } from '../../src/modules/cashback/cashback.service';
import { CashbackProviderRegistry } from '../../src/modules/cashback/providers/cashback-provider.registry';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { OrderCodSwitchService } from '../../src/modules/orders/order-cod-switch.service';
import { ZalopayService } from '../../src/modules/integrations/payment/zalopay.service';
import type { BankTransferService } from '../../src/modules/integrations/payment/bank-transfer.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import { MerchantFulfilmentService } from '../../src/modules/merchant/merchant-fulfilment.service';
import { GuestCheckoutService } from '../../src/modules/checkout/guest/guest-checkout.service';
import { GUEST_BLOCKED_PHONES_KEY, GUEST_COD_MAX_KEY, WEB_GUEST_CHECKOUT_ENABLED_KEY } from '../../src/modules/checkout/guest/guest-checkout.config';
import type { GuestPlaceOrderDto } from '../../src/modules/checkout/guest/dto/guest-checkout.dto';
import type { Env } from '../../src/config/env.validation';
import { createRealUser, pinConfig, randCode, uniquePhone, warmPool } from './helpers';

const TEMPLATE = 'OPS_ORDER_NEW';
const RECIPIENT = 'Khach Bi Mat';
const STREET = '12 Ngo Rieng Tu';

/**
 * Tin trong app báo ADMIN và nhân viên KHO có đơn mới cần chuẩn bị, trên Postgres thật với NotificationsService thật (khoá chống trùng, mẫu tin
 * do migration đưa vào): COD vãng lai, COD có tài khoản, chuyển khoản (chỉ khi tiền về), ZaloPay, đổi sang COD, đơn đối tác tự giao.
 */
describe('Báo nhân viên có đơn web mới (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let checkout: CheckoutService;
  let cart: CartService;
  let guest: GuestCheckoutService;
  let status: OrderStatusService;
  let codSwitch: OrderCodSwitchService;
  let zalopay: ZalopayService;
  let notifications: NotificationsService;
  let adminId = '';
  let khoId = '';
  let cskhId = '';
  let blockedKhoId = '';
  const restores: (() => Promise<void>)[] = [];
  /** Bất kỳ lời gọi nào sang ZNS đều bị ghi lại, không phụ thuộc tên phương thức. */
  const znsCalls: string[] = [];
  const zns = new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => void znsCalls.push(String(name))) });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService, AnalyticsEventsService, CartService, CheckoutService, CouponsService, ComboService, FlashSaleService, PricingService,
        LoyaltyService, AffiliateService, RewardPointsService, WalletService, CashbackService, OrderReversalService,
        {
          provide: NotificationsService,
          useFactory: (p: PrismaService, a: AnalyticsEventsService) => new NotificationsService(p, zns as never, a),
          inject: [PrismaService, AnalyticsEventsService],
        },
        { provide: LifecycleService, useValue: {} },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined) } },
        { provide: GomdonOrderService, useValue: { isRecyclingEnabled: jest.fn().mockResolvedValue(false), enqueuePush: jest.fn() } },
        { provide: CashbackProviderRegistry, useValue: { all: () => [] } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    checkout = moduleRef.get(CheckoutService);
    cart = moduleRef.get(CartService);
    notifications = moduleRef.get(NotificationsService);
    const config = moduleRef.get(SystemConfigService);
    const analytics = moduleRef.get(AnalyticsEventsService);
    status = new OrderStatusService(prisma, moduleRef.get(LoyaltyService), moduleRef.get(AffiliateService), notifications, moduleRef.get(OrderReversalService), undefined, analytics);
    codSwitch = new OrderCodSwitchService(prisma, status, notifications);
    const cfg: Record<string, unknown> = {
      JWT_ACCESS_SECRET: 'it-secret-staff-notice', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30, JWT_REFRESH_REUSE_GRACE_SECONDS: 30,
      ZALOPAY_APP_ID: '1', ZALOPAY_KEY1: 'k1', ZALOPAY_KEY2: 'k2', ZALOPAY_ENDPOINT: 'http://127.0.0.1:9',
    };
    const env = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    zalopay = new ZalopayService(prisma, notifications, env);
    const rbac = new RbacService(prisma, new MerchantFulfilmentService(prisma, {} as never, undefined, config));
    const auth = new AuthService(prisma, new JwtService(), env, {} as never, rbac);
    const bank = { getBankQr: jest.fn(async (code: string, userId: string) => ({ code, userId })) } as unknown as BankTransferService;
    guest = new GuestCheckoutService(prisma, checkout, auth, bank, config, analytics, env, {} as never);

    // DB dùng chung còn hàng chục ADMIN của spec khác, mà chỉ báo tối đa 20 người: khoá tạm họ để người nhận của spec này không bị cắt.
    const others = (await prisma.user.findMany({ where: { isBlocked: false, role: { in: ['ADMIN', 'STAFF'] } }, select: { id: true } })).map((u) => u.id);
    await prisma.user.updateMany({ where: { id: { in: others } }, data: { isBlocked: true } });
    restores.push(async () => void (await prisma.user.updateMany({ where: { id: { in: others } }, data: { isBlocked: false } })));
    adminId = (await createRealUser(prisma, { role: 'ADMIN' })).id;
    khoId = (await createRealUser(prisma, { role: 'STAFF', staffPermissions: ['KHO'] })).id;
    cskhId = (await createRealUser(prisma, { role: 'STAFF', staffPermissions: ['CSKH'] })).id;
    blockedKhoId = (await createRealUser(prisma, { role: 'STAFF', staffPermissions: ['KHO'], isBlocked: true })).id;
    restores.push(await pinConfig(prisma, WEB_GUEST_CHECKOUT_ENABLED_KEY, true));
    restores.push(await pinConfig(prisma, GUEST_COD_MAX_KEY, 500_000));
    restores.push(await pinConfig(prisma, GUEST_BLOCKED_PHONES_KEY, []));
    restores.push(await pinConfig(prisma, 'payment.bank_bin', '970436'));
    restores.push(await pinConfig(prisma, 'payment.bank_account_no', '1234567890'));
  });

  afterAll(async () => {
    for (const restore of restores.reverse()) await restore();
    // Nhóm nhận tin có trần 20 người: để lại ADMIN/KHO thử thì spec khác dùng chung DB có thể bị cắt mất người nhận.
    await prisma?.user.updateMany({ where: { id: { in: [adminId, khoId, cskhId, blockedKhoId] } }, data: { role: 'CUSTOMER', staffPermissions: [] } });
    await moduleRef?.close();
  });

  async function variation(price: number, pancakeStock: number | null, storefrontId: string | null = null) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: storefrontId ? null : `itsn-p-${tag}`,
        storefrontId,
        fulfilment: storefrontId ? 'MERCHANT' : 'TUBU',
        approvalStatus: 'APPROVED',
        approvedAt: new Date(),
        brand: 'IT',
        slug: `itsn-${tag.toLowerCase()}`,
        name: `SP ${tag}`,
        description: 'IT',
        basePrice: price,
        variations: { create: { pancakeId: storefrontId ? null : `itsn-v-${tag}`, sku: `ITSN-${tag}`, name: 'Chai', attributes: {}, retailPrice: price, stock: 20, pancakeStock } },
      },
      include: { variations: true },
    });
    return p.variations[0]!.id;
  }

  const addressOf = (phone: string) => ({
    recipient: RECIPIENT, phone, province: 'Ha Noi', district: '', ward: 'Phuong IT', street: STREET, provinceCode: '84_VN01', districtCode: '', wardCode: '00001',
  });

  async function placeAsMember(variationIds: string[], paymentMethod: 'COD' | 'BANK_TRANSFER') {
    const phone = uniquePhone();
    const u = await createRealUser(prisma, { phone });
    const addr = await prisma.address.create({ data: { userId: u.id, ...addressOf(phone) } });
    for (const variationId of variationIds) await cart.addItem(u.id, { variationId, quantity: 1 });
    const res = await checkout.placeOrder(u.id, { addressId: addr.id, paymentMethod } as never, `itsn-${randCode(16)}`, 'web');
    return { phone, userId: u.id, order: await prisma.order.findUniqueOrThrow({ where: { code: res.code } }) };
  }

  async function placeAsGuest(variationIds: string[]) {
    const phone = uniquePhone();
    const meta = { deviceId: `w_${randomBytes(24).toString('base64url')}`, ip: `10.${randomInt(250)}.${randomInt(250)}.${randomInt(250)}` };
    const lines = variationIds.map((variationId) => ({ variationId, quantity: 1 }));
    const dto = { lines, address: addressOf(phone), paymentMethod: 'COD', trackingKey: randomBytes(32).toString('base64url'), fillMs: 20_000 } as GuestPlaceOrderDto;
    const res = await guest.placeOrder(meta, dto, `itsn-${randCode(16)}`);
    return { phone, order: await prisma.order.findUniqueOrThrow({ where: { code: res.code } }) };
  }

  type Notice = { userId: string; channel: string; payload: { body: string; data: Record<string, string> } };
  async function noticesFor(code: string): Promise<Notice[]> {
    const rows = await prisma.notificationLog.findMany({ where: { templateCode: TEMPLATE, payload: { path: ['data', 'order_code'], equals: code } } });
    return rows as unknown as Notice[];
  }

  /** Đúng một tin cho ADMIN và một cho KHO; CSKH, KHO bị khoá không nhận. Trả tin của KHO. */
  async function expectOneEach(code: string): Promise<Notice> {
    const rows = await noticesFor(code);
    const mine = rows.filter((r) => [adminId, khoId, cskhId, blockedKhoId].includes(r.userId));
    expect(mine.map((r) => r.userId).sort()).toEqual([adminId, khoId].sort());
    expect(mine.every((r) => r.channel === 'INAPP')).toBe(true);
    return mine.find((r) => r.userId === khoId)!;
  }

  const money = (n: number) => n.toLocaleString('vi-VN');

  it('COD vãng lai: ADMIN và KHO mỗi người một tin có mã đơn, tổng tiền, cách trả, số món cần kiểm kho; không lộ tên, SĐT, địa chỉ', async () => {
    const zero = await variation(80_000, 0);
    const { order, phone } = await placeAsGuest([zero, await variation(60_000, 9), await variation(50_000, null)]);
    const notice = await expectOneEach(order.code);
    expect(notice.payload.body).toBe(
      `🛒 Đơn mới ${order.code}: ${money(order.total)}đ, trả khi nhận hàng (COD). Có 1 món Pancake báo tồn 0, cần kiểm kho trước. Vào trang quản trị → Đơn hàng để chuẩn bị hàng.`,
    );
    const raw = JSON.stringify(notice.payload);
    for (const secret of [phone, RECIPIENT, STREET, 'Phuong IT']) expect(raw).not.toContain(secret);
    expect(znsCalls).toEqual([]);
  });

  it('COD có tài khoản, đủ tồn: một tin, không có câu kiểm kho', async () => {
    const { order } = await placeAsMember([await variation(120_000, 5)], 'COD');
    const notice = await expectOneEach(order.code);
    expect(notice.payload.body).toBe(`🛒 Đơn mới ${order.code}: ${money(order.total)}đ, trả khi nhận hàng (COD). Vào trang quản trị → Đơn hàng để chuẩn bị hàng.`);
  });

  it('chuyển khoản: chưa có tiền thì chưa báo; tiền vào (hai lượt cùng lúc) thì đúng một tin', async () => {
    const { order } = await placeAsMember([await variation(150_000, 5)], 'BANK_TRANSFER');
    expect(order.status).toBe('PENDING_PAYMENT');
    expect(await noticesFor(order.code)).toHaveLength(0);
    await Promise.all([status.markPaid(order.id, { actorType: 'SYSTEM' }), status.markPaid(order.id, { actorType: 'SYSTEM' })]);
    const notice = await expectOneEach(order.code);
    expect(notice.payload.body).toContain('chuyển khoản, đã nhận tiền');
  });

  it('khách đổi chuyển khoản sang COD: báo lúc đổi; tiền chuyển khoản về sau không báo lần hai', async () => {
    const { order } = await placeAsMember([await variation(150_000, 5)], 'BANK_TRANSFER');
    await codSwitch.switchToCod(order.id, { actorType: 'CUSTOMER', actorId: order.userId, codMax: 5_000_000 });
    const notice = await expectOneEach(order.code);
    expect(notice.payload.body).toContain('trả khi nhận hàng (COD)');
    expect((await status.markPaid(order.id, { actorType: 'SYSTEM' })).outcome).toBe('PAID');
    await expectOneEach(order.code);
  });

  it('ZaloPay báo đã trả: một tin, callback gửi lại không báo thêm', async () => {
    const { order } = await placeAsMember([await variation(150_000, 5)], 'BANK_TRANSFER');
    const appTransId = `261226_${randCode(10)}`;
    await prisma.order.update({ where: { id: order.id }, data: { paymentMethod: 'ZALOPAY', paymentTxnId: appTransId } });
    const data = JSON.stringify({ app_trans_id: appTransId, amount: order.total });
    const mac = createHmac('sha256', 'k2').update(data).digest('hex');
    await zalopay.handleCallback(data, mac, 1);
    await zalopay.handleCallback(data, mac, 1);
    const notice = await expectOneEach(order.code);
    expect(notice.payload.body).toContain('ZaloPay, đã nhận tiền');
  });

  it('đơn gian hàng tự giao: nhân viên Tubu không nhận tin, chủ gian hàng vẫn có tin riêng', async () => {
    const owner = await createRealUser(prisma, { role: 'DEALER' });
    const store = await prisma.storefront.create({
      data: { type: 'MERCHANT', slug: `itsn-${randCode(8).toLowerCase()}`, title: 'IT', ownerUserId: owner.id, isPublished: true, publishedAt: new Date(), commissionPct: 0.2, shippingFee: 30_000 },
    });
    const { order } = await placeAsMember([await variation(150_000, null, store.id)], 'COD');
    expect(order.fulfiller).toBe('MERCHANT');
    expect(await noticesFor(order.code)).toHaveLength(0);
    expect(await prisma.notificationLog.count({ where: { userId: owner.id, templateCode: 'MERCHANT_ORDER_NEW' } })).toBe(1);
  });

  it('gửi tin nhân viên lỗi: đơn vẫn đặt xong, khách vẫn nhận tin xác nhận', async () => {
    const real = notifications.notify.bind(notifications);
    const spy = jest.spyOn(notifications, 'notify').mockImplementation(async (userId, code, data, opts) => {
      if (code === TEMPLATE) throw new Error('db down');
      return real(userId, code, data, opts);
    });
    try {
      const { order, userId } = await placeAsMember([await variation(120_000, 5)], 'COD');
      expect(order.status).toBe('CONFIRMED');
      expect(spy.mock.calls.filter((c) => c[1] === TEMPLATE).length).toBeGreaterThan(0);
      expect(await prisma.notificationLog.count({ where: { userId, templateCode: 'ORDER_CONFIRMED' } })).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});
