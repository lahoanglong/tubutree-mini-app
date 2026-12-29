import { randomBytes } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { OrdersService } from '../../src/modules/orders/orders.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { guestZaloId } from '../../src/modules/auth/device-id';
import { GuestCheckoutService } from '../../src/modules/checkout/guest/guest-checkout.service';
import { WEB_GUEST_ORDER_CANCEL_ENABLED_KEY } from '../../src/modules/checkout/guest/guest-checkout.config';
import type { Env } from '../../src/config/env.validation';
import { createOrder, createUser, deleteItData, pinConfig, sleep, summarize, warmPool } from './helpers';

const PHONE = '0912345678';
const REASON = { cancelReasonCode: 'WRONG_ORDER' as const };

/** Khách chưa đăng nhập tự huỷ (cờ web.guest_order_cancel_enabled) chạy chồng với kho đóng gói, đơn về tài khoản, và chính lần bấm thứ hai. */
describe('guest order cancel (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let guest: GuestCheckoutService;
  let restore: (() => Promise<void>) | null = null;
  const release = jest.fn().mockResolvedValue(undefined);
  const userIds: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        LoyaltyService,
        OrderReversalService,
        OrdersService,
        { provide: CartService, useValue: {} },
        { provide: AffiliateService, useValue: { reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined) } },
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined), enqueuePayment: jest.fn().mockResolvedValue(undefined) } },
        { provide: FlashSaleService, useValue: { restore: jest.fn().mockResolvedValue(undefined) } },
        { provide: CouponsService, useValue: { release } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
  });

  afterEach(async () => {
    await restore?.();
    restore = null;
  });

  afterAll(async () => {
    await deleteItData(prisma, { userIds, productIds });
    await moduleRef?.close();
  });

  /** SystemConfigService giữ đệm theo tiến trình: mỗi ca dùng dịch vụ cấu hình mới để đọc đúng giá trị vừa ghim. */
  async function flag(on: boolean) {
    restore = await pinConfig(prisma, WEB_GUEST_ORDER_CANCEL_ENABLED_KEY, on);
    const env = { get: (k: string) => ({ JWT_ACCESS_SECRET: 'it-secret-guest-cancel' })[k] } as unknown as ConfigService<Env, true>;
    guest = new GuestCheckoutService(
      prisma, {} as never, {} as never, {} as never, new SystemConfigService(prisma), {} as never, env, {} as never, undefined, moduleRef.get(OrdersService),
    );
  }

  async function guestOrder() {
    const t = randomBytes(6).toString('hex');
    const user = await createUser(prisma, { role: 'CUSTOMER', zaloId: guestZaloId(`w_${randomBytes(12).toString('hex')}`) });
    userIds.push(user.id);
    const product = await prisma.product.create({
      data: { pancakeId: `itgc-p-${t}`, brand: 'IT', slug: `itgc-${t}`, name: `IT GC ${t}`, description: 'IT', basePrice: 100_000 },
    });
    productIds.push(product.id);
    const variation = await prisma.variation.create({
      data: { pancakeId: `itgc-v-${t}`, productId: product.id, sku: `ITGC-${t}`, name: 'Mặc định', attributes: {}, retailPrice: 100_000, stock: 5 },
    });
    const order = await createOrder(prisma, {
      userId: user.id,
      couponCode: 'ITGC',
      guestTokenHash: randomBytes(32).toString('hex'),
      guestPhone: PHONE,
      items: { create: [{ variationId: variation.id, productName: 'Dầu gội', variationName: 'Mặc định', unitPrice: 50_000, quantity: 2, total: 100_000 }] },
    });
    return { order, variation };
  }
  const cancel = (code: string, phone = PHONE) => guest.cancel({ orderCode: code, phone, ...REASON } as never);
  const statusOf = async (id: string) => (await prisma.order.findUniqueOrThrow({ where: { id } })).status;

  /** Giữ khoá dòng đơn, ghi `data` rồi mới commit: lần huỷ gửi trong lúc đó đã đọc ảnh cũ và phải kiểm lại sau khi có khoá. */
  async function whileLocked(orderId: string, data: { status?: 'PACKING'; userId?: string }, run: () => Promise<unknown>) {
    let started!: () => void;
    const locked = new Promise<void>((r) => (started = r));
    const writer = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`;
      started();
      await sleep(600);
      await tx.order.update({ where: { id: orderId }, data });
    });
    await locked;
    const [result] = await Promise.allSettled([run(), writer]);
    return result!;
  }

  it('đúng mã và SĐT, bấm hai lần chồng nhau: huỷ một lần, hàng về kho và mã giảm giá trả lại một lần, sổ ghi khách huỷ kèm lý do', async () => {
    await flag(true);
    const { order, variation } = await guestOrder();
    const { fulfilled, errors } = summarize(await Promise.allSettled([cancel(order.code), cancel(order.code)]));
    expect(errors).toEqual([]);
    expect(fulfilled.map((r) => r.value.status)).toEqual(['CANCELLED', 'CANCELLED']);
    expect((await prisma.variation.findUniqueOrThrow({ where: { id: variation.id } })).stock).toBe(7);
    const history = await prisma.orderStatusHistory.findMany({ where: { orderId: order.id } });
    expect(history).toEqual([expect.objectContaining({ toStatus: 'CANCELLED', actorType: 'CUSTOMER', reasonCode: 'WRONG_ORDER' })]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('kho đóng gói chen giữa: không huỷ', async () => {
    await flag(true);
    const { order } = await guestOrder();
    const r = await whileLocked(order.id, { status: 'PACKING' }, () => cancel(order.code));
    expect(r).toMatchObject({ status: 'rejected', reason: expect.any(BadRequestException) });
    expect(await statusOf(order.id)).toBe('PACKING');
  });

  it('đơn về tài khoản Zalo chen giữa: người cầm mã và SĐT không huỷ được nữa', async () => {
    await flag(true);
    const { order } = await guestOrder();
    const account = await createUser(prisma, { role: 'CUSTOMER' });
    userIds.push(account.id);
    const r = await whileLocked(order.id, { userId: account.id }, () => cancel(order.code));
    expect(r).toMatchObject({ status: 'rejected', reason: expect.any(NotFoundException) });
    expect(await statusOf(order.id)).toBe('CONFIRMED');
  });

  it('sai SĐT hoặc cờ tắt: 404, đơn giữ nguyên', async () => {
    await flag(true);
    const { order } = await guestOrder();
    await expect(cancel(order.code, '0912345679')).rejects.toBeInstanceOf(NotFoundException);
    await restore?.();
    await flag(false);
    await expect(cancel(order.code)).rejects.toBeInstanceOf(NotFoundException);
    expect(await statusOf(order.id)).toBe('CONFIRMED');
  });
});
