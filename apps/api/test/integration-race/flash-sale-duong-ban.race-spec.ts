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
import { buildPancakeOrderBody } from '../../src/modules/integrations/pancake/pancake-order-body';
import { CatalogSyncBusyError, PancakeSyncService } from '../../src/modules/integrations/pancake/pancake-sync.service';
import type { PancakeClient } from '../../src/modules/integrations/pancake/pancake.client';
import { GomdonOrderService } from '../../src/modules/integrations/gomdon/gomdon-order.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { RewardPointsService } from '../../src/modules/wallet/reward-points.service';
import { WalletService } from '../../src/modules/wallet/wallet.service';
import { ComboService } from '../../src/modules/storefront/combo.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { applyFlashSale, applyUndo, UNDO_END_MS, FLASH_CLI_CREATE_ACTION, FLASH_CLI_UNDO_ACTION, flashPriceOf, planFlashSale, planUndo, type FlashSpec } from '../../src/modules/flash-sale/create-flash-sale.cli';
import { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import { CashbackService } from '../../src/modules/cashback/cashback.service';
import { CashbackProviderRegistry } from '../../src/modules/cashback/providers/cashback-provider.registry';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

const DAY = 86_400_000;
const COVER = 'https://img.test/anh-dau.jpg';

/** Đợt tạo bằng script thật, rồi đi hết đường bán: danh sách, giỏ, báo giá, đơn, nội dung gửi Pancake, hết suất, hết giờ, đồng bộ giá, hoàn tác. */
describe('Giờ vàng tạo bằng script: đúng giá trên cả đường bán (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let flash: FlashSaleService;
  let cart: CartService;
  let checkout: CheckoutService;
  let adminId: string;
  const created = { userIds: [] as string[], productIds: [] as string[], flashSaleIds: [] as string[] };
  const eventIds: string[] = [];
  const restores: (() => Promise<void>)[] = [];

  beforeAll(async () => {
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
        { provide: LifecycleService, useValue: {} },
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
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
    flash = moduleRef.get(FlashSaleService);
    cart = moduleRef.get(CartService);
    checkout = moduleRef.get(CheckoutService);
    const admin = await createUser(prisma, { role: 'ADMIN' });
    adminId = admin.id;
    created.userIds.push(admin.id);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.adminAuditLog.deleteMany({ where: { actorId: adminId } });
      await prisma.seasonalEvent.deleteMany({ where: { id: { in: eventIds } } });
      await prisma.couponRedemption.deleteMany({ where: { coupon: { code: { startsWith: 'ITFS' } } } });
      await prisma.coupon.deleteMany({ where: { code: { startsWith: 'ITFS' } } });
      await deleteItData(prisma, created);
      for (const restore of restores) await restore();
    }
    await moduleRef?.close();
  });

  async function product(standing: number, opts: { retail?: number; stock?: number } = {}) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: `itfs-p-${tag}`,
        brand: 'IT',
        slug: `itfs-${tag.toLowerCase()}`,
        name: `SP ${tag}`,
        description: 'IT',
        basePrice: standing,
        images: [COVER],
        variations: {
          create: {
            pancakeId: `itfs-v-${tag}`,
            sku: `ITFS-${tag}`,
            name: 'Mặc định',
            attributes: {},
            retailPrice: opts.retail ?? standing,
            salePrice: opts.retail ? standing : null,
            stock: opts.stock ?? 50,
            pancakeStock: opts.stock ?? 50,
          },
        },
      },
      include: { variations: true },
    });
    created.productIds.push(p.id);
    return { tag, productId: p.id, variationId: p.variations[0]!.id, standing };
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

  const specOf = (items: { variationId: string; standing: number; quota?: number }[], over: Partial<FlashSpec> = {}): FlashSpec => ({
    title: `IT ${randCode(6)}`,
    startAt: 'now',
    endAt: new Date(Date.now() + 7 * DAY).toISOString(),
    discountPct: 15,
    items: items.map((it) => ({ variationId: it.variationId, standingPrice: it.standing, flashPrice: flashPriceOf(it.standing, 15), quota: it.quota ?? 8, perUserLimit: 2 })),
    ...over,
  });

  async function runSale(spec: FlashSpec) {
    const plan = await planFlashSale(prisma, spec, { adminId });
    expect(plan.problems).toEqual([]);
    const id = await applyFlashSale(prisma, spec, plan);
    created.flashSaleIds.push(id);
    return id;
  }

  const lineOf = async (userId: string, variationId: string) => (await cart.getCart(userId)).items.find((i) => i.variationId === variationId)!;

  async function syncPrice(p: { tag: string }, retail: number, sale: number | null) {
    const row = {
      id: `itfs-p-${p.tag}`,
      name: `SP ${p.tag}`,
      variations: [{ id: `itfs-v-${p.tag}`, sku: `ITFS-${p.tag}`, retail_price: retail, sale_price: sale ?? undefined, remain_quantity: 50, fields: {}, images: [] }],
    };
    for (let attempt = 0; ; attempt++) {
      const client = {
        isConfigured: () => true,
        fetchProducts: jest.fn().mockResolvedValueOnce({ success: true, data: [row], total_pages: 1, total_entries: 1 }).mockResolvedValue({ success: true, data: [], total_pages: 1, total_entries: 1 }),
      } as unknown as PancakeClient;
      try {
        return await new PancakeSyncService(prisma, client, { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) } as unknown as LifecycleService).syncProducts('2026-11-14T00:00:00.000Z');
      } catch (e) {
        if (!(e instanceof CatalogSyncBusyError) || attempt >= 20) throw e;
        await new Promise((r) => setTimeout(r, 10));
      }
    }
  }

  it('chạy thử không ghi gì; tạo thật đúng giá, suất, thứ tự, nhật ký; danh sách công khai có ảnh đầu khi thiếu ảnh đại diện', async () => {
    const a = await product(275_000, { retail: 317_000, stock: 20 });
    const b = await product(60_000);
    const spec = specOf([{ ...a }, { ...b, quota: 20 }]);
    await planFlashSale(prisma, spec, { adminId });
    expect(await prisma.flashSaleItem.count({ where: { variationId: { in: [a.variationId, b.variationId] } } })).toBe(0);

    const id = await runSale(spec);
    const rows = await prisma.flashSaleItem.findMany({ where: { flashSaleId: id }, orderBy: { sortOrder: 'asc' } });
    expect(rows.map((r) => [r.variationId, r.flashPrice, r.quota, r.perUserLimit])).toEqual([
      [a.variationId, 233_000, 8, 2],
      [b.variationId, 51_000, 20, 2],
    ]);
    expect(await prisma.adminAuditLog.count({ where: { action: FLASH_CLI_CREATE_ACTION, targetIds: { has: id } } })).toBe(1);
    const listed = (await flash.listActive()).filter((i) => i.saleId === id);
    expect(listed.map((i) => [i.variationId, i.flashPrice, i.thumbnail])).toEqual([
      [a.variationId, 233_000, COVER],
      [b.variationId, 51_000, COVER],
    ]);
    // Chạy lại cùng tệp không tạo đợt thứ hai.
    expect((await planFlashSale(prisma, spec, { adminId })).problems.join()).toContain('trùng giờ');
  });

  it('giá hoặc tồn đổi giữa lúc xem trước và lúc ghi: không ghi gì', async () => {
    const a = await product(100_000);
    const priced = specOf([a]);
    const plan = await planFlashSale(prisma, priced, { adminId });
    await prisma.variation.update({ where: { id: a.variationId }, data: { retailPrice: 110_000 } });
    await expect(applyFlashSale(prisma, priced, plan)).rejects.toThrow('vừa đổi');
    await prisma.variation.update({ where: { id: a.variationId }, data: { retailPrice: 100_000, stock: 7 } });
    await expect(applyFlashSale(prisma, priced, plan)).rejects.toThrow();
    expect(await prisma.flashSaleItem.count({ where: { variationId: a.variationId } })).toBe(0);
    expect(await prisma.flashSale.count({ where: { title: priced.title } })).toBe(0);
  });

  it('suất ăn vào quà vòng quay thì dừng', async () => {
    const a = await product(275_000, { stock: 20 });
    const event = await prisma.seasonalEvent.create({
      data: {
        slug: `itfs-${randCode(8).toLowerCase()}`,
        title: 'IT',
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + DAY),
        prizes: { create: { label: 'Quà', type: 'PHYSICAL_GIFT', variationId: a.variationId, productId: a.productId, totalQuota: 10, weight: 1 } },
      },
    });
    eventIds.push(event.id);
    expect((await planFlashSale(prisma, specOf([{ ...a, quota: 10 }]), { adminId })).problems).toEqual([]);
    expect((await planFlashSale(prisma, specOf([{ ...a, quota: 11 }]), { adminId })).problems.join()).toContain('vượt tồn 20');
  });

  it('giỏ, báo giá, đơn và nội dung gửi Pancake cùng một giá; mã giảm không chồng lên hàng Giờ vàng; đủ 199.000đ theo giá flash thì miễn phí giao', async () => {
    const a = await product(275_000, { retail: 317_000, stock: 20 });
    const plain = await product(100_000);
    const id = await runSale(specOf([a]));
    const u = await buyer();
    await cart.addItem(u.userId, { variationId: a.variationId, quantity: 1 });
    expect(await lineOf(u.userId, a.variationId)).toMatchObject({ unitPrice: 233_000 });
    expect(await checkout.quote(u.userId, { addressId: u.addressId })).toMatchObject({ subtotal: 233_000, shippingFee: 0, total: 233_000 });

    await cart.addItem(u.userId, { variationId: plain.variationId, quantity: 1 });
    const code = `ITFS${randCode(8)}`;
    await prisma.coupon.create({
      data: { code, type: 'PERCENT', value: 10, startAt: new Date(Date.now() - DAY), endAt: new Date(Date.now() + DAY), perUserLimit: 1, scope: 'USER_GROUP', scopeMeta: { userId: u.userId } },
    });
    await cart.applyCoupon(u.userId, code);
    // 10% của 100.000đ hàng thường, không phải của 333.000đ.
    expect(await checkout.quote(u.userId, { addressId: u.addressId })).toMatchObject({ subtotal: 333_000, discount: 10_000, shippingFee: 0, total: 323_000 });

    const placed = (await checkout.placeOrder(u.userId, { addressId: u.addressId, paymentMethod: 'COD' } as never, `itfs-${randCode(16)}`)) as { id: string };
    const order = await prisma.order.findUniqueOrThrow({ where: { id: placed.id }, include: { items: true } });
    expect(order).toMatchObject({ subtotal: 333_000, discount: 10_000, total: 323_000 });
    expect(order.items.find((i) => i.variationId === a.variationId)).toMatchObject({ unitPrice: 233_000, quantity: 1, total: 233_000 });
    expect((await prisma.flashSaleItem.findFirstOrThrow({ where: { flashSaleId: id } })).soldCount).toBe(1);

    const variations = await prisma.variation.findMany({ where: { id: { in: order.items.map((i) => i.variationId) } } });
    const { body } = buildPancakeOrderBody(order as never, {
      recipient: { name: 'Khach IT', phone: '0900000000', street: '1', ward: 'P', district: '', province: 'Ha Noi', provinceCode: '84_VN01', districtCode: '', wardCode: '00001' } as never,
      variations: new Map(variations.map((v) => [v.id, { pancakeId: v.pancakeId, retailPrice: v.retailPrice }])),
      onDealerCredit: false,
    });
    const line = body.items.find((i) => i.variation_id === `itfs-v-${a.tag}`)!;
    // Giá flash trừ 84.000đ; 10.000đ của mã chia vào hai dòng theo tỉ lệ giá (233.000 / 333.000 là 6.996đ hoặc 6.997đ khi nhận 1đ lẻ).
    expect(line.variation_info?.retail_price).toBe(317_000);
    expect([84_000 + 6_996, 84_000 + 6_997]).toContain(line.discount_each_product);
    expect(body.items.reduce((s, i) => s + (i.variation_info!.retail_price! - i.discount_each_product!) * i.quantity, 0)).toBe(323_000);
    expect(body).toMatchObject({ total_discount: 0, shipping_fee: 0, cod: 323_000 });
  });

  it('giá flash dưới 199.000đ thì tính phí giao dù giá thường đủ ngưỡng', async () => {
    const a = await product(220_000);
    const u = await buyer();
    await cart.addItem(u.userId, { variationId: a.variationId, quantity: 1 });
    expect(await checkout.quote(u.userId, { addressId: u.addressId })).toMatchObject({ subtotal: 220_000, shippingFee: 0 });
    await runSale(specOf([a]));
    expect(await checkout.quote(u.userId, { addressId: u.addressId })).toMatchObject({ subtotal: 187_000, shippingFee: 19_000, total: 206_000 });
  });

  it('hết suất, quá giới hạn mỗi khách và hết giờ đều về giá đang bán', async () => {
    const a = await product(100_000);
    const id = await runSale(specOf([{ ...a, quota: 2 }]));
    const first = await buyer();
    await cart.addItem(first.userId, { variationId: a.variationId, quantity: 3 });
    expect((await lineOf(first.userId, a.variationId)).unitPrice).toBe(100_000);
    await prisma.cartItem.updateMany({ where: { cart: { userId: first.userId } }, data: { quantity: 2 } });
    expect((await lineOf(first.userId, a.variationId)).unitPrice).toBe(85_000);
    await checkout.placeOrder(first.userId, { addressId: first.addressId, paymentMethod: 'COD' } as never, `itfs-${randCode(16)}`);

    const second = await buyer();
    await cart.addItem(second.userId, { variationId: a.variationId, quantity: 1 });
    expect((await lineOf(second.userId, a.variationId)).unitPrice).toBe(100_000);
    expect((await flash.listActive()).some((i) => i.saleId === id)).toBe(false);

    const b = await product(100_000);
    const other = await runSale(specOf([b]));
    await cart.addItem(second.userId, { variationId: b.variationId, quantity: 1 });
    expect((await lineOf(second.userId, b.variationId)).unitPrice).toBe(85_000);
    await prisma.flashSale.update({ where: { id: other }, data: { startAt: new Date(Date.now() - 2_000), endAt: new Date(Date.now() - 1_000) } });
    expect((await lineOf(second.userId, b.variationId)).unitPrice).toBe(100_000);
  });

  it('đồng bộ Pancake đổi giá đang bán mà không đụng giá flash; giá thường rớt dưới giá flash thì khách trả giá thấp hơn', async () => {
    const a = await product(275_000, { retail: 317_000 });
    const id = await runSale(specOf([a]));
    const before = await prisma.flashSaleItem.findFirstOrThrow({ where: { flashSaleId: id } });
    const u = await buyer();
    await cart.addItem(u.userId, { variationId: a.variationId, quantity: 1 });

    expect(await syncPrice(a, 320_000, 290_000)).toBe(1);
    expect(await prisma.variation.findUniqueOrThrow({ where: { id: a.variationId } })).toMatchObject({ retailPrice: 320_000, salePrice: 290_000 });
    expect(await prisma.flashSaleItem.findFirstOrThrow({ where: { flashSaleId: id } })).toEqual(before);
    expect((await lineOf(u.userId, a.variationId)).unitPrice).toBe(233_000);

    expect(await syncPrice(a, 320_000, 200_000)).toBe(1);
    expect(await prisma.flashSaleItem.findFirstOrThrow({ where: { flashSaleId: id } })).toEqual(before);
    expect((await lineOf(u.userId, a.variationId)).unitPrice).toBe(200_000);
    expect((await flash.listActive()).some((i) => i.saleId === id)).toBe(false);
  });

  it('hoàn tác: đợt đang chạy thì tắt và giá về ngay, đợt chưa bắt đầu thì xoá', async () => {
    const a = await product(100_000);
    const running = await runSale(specOf([a]));
    const u = await buyer();
    await cart.addItem(u.userId, { variationId: a.variationId, quantity: 1 });
    const off = await planUndo(prisma, running);
    expect(off.mode).toBe('TURN_OFF');
    await applyUndo(prisma, off);
    expect((await lineOf(u.userId, a.variationId)).unitPrice).toBe(100_000);
    expect((await planUndo(prisma, running)).mode).toBe('ALREADY_OFF');
    const ended = await prisma.flashSale.findUniqueOrThrow({ where: { id: running } });
    expect(ended.endAt.getTime()).toBeLessThanOrEqual(Date.now() + UNDO_END_MS);
    // Qua giờ kết thúc mới thì cùng món vào được đợt đã sửa.
    await prisma.flashSale.update({ where: { id: running }, data: { startAt: new Date(Date.now() - 2_000), endAt: new Date(Date.now() - 1_000) } });
    await runSale(specOf([a]));

    const b = await product(100_000);
    const later = await runSale(specOf([b], { startAt: new Date(Date.now() + DAY).toISOString() }));
    const del = await planUndo(prisma, later);
    expect(del.mode).toBe('DELETE');
    await applyUndo(prisma, del);
    expect(await prisma.flashSale.findUnique({ where: { id: later } })).toBeNull();
    expect(await prisma.adminAuditLog.count({ where: { action: FLASH_CLI_UNDO_ACTION, targetIds: { hasSome: [running, later] } } })).toBe(2);
  });
});
