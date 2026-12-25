import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { OrdersService, type RepurchaseInput } from '../../src/modules/orders/orders.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { ComboService } from '../../src/modules/storefront/combo.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createOrder, createUser, deleteItData, randCode, warmPool } from './helpers';

/** "Mua lại cả đơn": gửi lại cùng Idempotency-Key (khách bấm lại sau khi hết giờ chờ) chỉ cộng một lần, trên Postgres thật. */
describe('OrdersService.repurchase: Idempotency-Key (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let orders: OrdersService;
  let cart: CartService;
  const userIds: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService, LoyaltyService, OrderReversalService, OrdersService, CartService, ComboService, AnalyticsEventsService,
        { provide: CouponsService, useValue: {} },
        { provide: FlashSaleService, useValue: { resolveEffective: jest.fn().mockResolvedValue(new Map()) } },
        { provide: AffiliateService, useValue: { getActiveTouch: jest.fn().mockResolvedValue(null) } },
        { provide: NotificationsService, useValue: {} },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    orders = moduleRef.get(OrdersService);
    cart = moduleRef.get(CartService);
  });

  afterAll(async () => {
    await prisma.gameActionKey.deleteMany({ where: { userId: { in: userIds } } });
    await deleteItData(prisma, { userIds, productIds });
    await moduleRef?.close();
  });

  async function product(stock: number) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: `itrk-p-${tag}`, brand: 'IT', slug: `itrk-${tag.toLowerCase()}`, name: `SP ${tag}`, description: 'IT', basePrice: 50_000,
        variations: { create: { pancakeId: `itrk-v-${tag}`, sku: `ITRK-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 50_000, stock } },
      },
      include: { variations: true },
    });
    productIds.push(p.id);
    return p.variations[0]!.id;
  }
  async function buyer() {
    const u = await createUser(prisma, { zaloId: `z-${randCode(10)}` });
    userIds.push(u.id);
    return u.id;
  }
  async function delivered(userId: string, lines: [variationId: string, quantity: number][]) {
    const order = await createOrder(prisma, { userId, status: 'DELIVERED' });
    const ids: string[] = [];
    for (const [variationId, quantity] of lines) {
      const line = await prisma.orderItem.create({
        data: { orderId: order.id, variationId, productName: 'SP IT', variationName: 'Mặc định', unitPrice: 50_000, quantity, total: 50_000 * quantity },
      });
      ids.push(line.id);
    }
    return { code: order.code, ids };
  }
  const again = (userId: string, code: string, key?: string, items?: RepurchaseInput['items']) =>
    orders.repurchase(userId, code, { items, idempotencyKey: key } as RepurchaseInput);
  const qty = async (userId: string, variationId: string) =>
    (await prisma.cartItem.findFirst({ where: { cart: { userId }, variationId } }))?.quantity ?? 0;
  const counts = async (userId: string) => ({
    keys: await prisma.gameActionKey.count({ where: { userId } }),
    events: await prisma.analyticsEvent.count({ where: { userId, eventName: 'add_to_cart' } }),
  });

  it('hai yêu cầu song song cùng khoá: cộng một lần, cả hai nhận cùng kết quả từng dòng', async () => {
    for (let round = 0; round < 10; round++) {
      const [a, b] = [await product(50), await product(50)];
      const u = await buyer();
      const { code, ids } = await delivered(u, [[a, 2], [b, 1]]);
      const res = await Promise.all([again(u, code, 'repurchase-AAAA'), again(u, code, 'repurchase-AAAA')]);
      for (const r of res) {
        expect(r.itemCount).toBe(3);
        expect(r.results).toHaveLength(2);
        expect(r.results).toEqual(
          expect.arrayContaining([
            { orderItemId: ids[0], status: 'added', addedQuantity: 2 },
            { orderItemId: ids[1], status: 'added', addedQuantity: 1 },
          ]),
        );
      }
      expect([await qty(u, a), await qty(u, b)]).toEqual([2, 1]);
      expect(await counts(u)).toEqual({ keys: 1, events: 2 });
    }
  });

  it('kho chỉ đủ một lần: lần gửi lại (song song hay sau đó) nhận đúng kết quả lần đầu, không báo hết hàng', async () => {
    for (let round = 0; round < 10; round++) {
      const [enough, short, empty] = [await product(1), await product(2), await product(0)];
      const u = await buyer();
      const { code, ids } = await delivered(u, [[enough, 1], [short, 3], [empty, 1]]);
      const call = () => again(u, code, 'repurchase-BBBB');
      const all = [...(await Promise.all([call(), call()])), await call()];
      for (const r of all) {
        expect(new Map(r.results.map((l) => [l.orderItemId, l]))).toEqual(
          new Map([
            [ids[0], { orderItemId: ids[0], status: 'added', addedQuantity: 1 }],
            [ids[1], { orderItemId: ids[1], status: 'partial', reason: 'EXCEEDS_STOCK', addedQuantity: 2 }],
            [ids[2], { orderItemId: ids[2], status: 'skipped', reason: 'OUT_OF_STOCK', addedQuantity: 0 }],
          ]),
        );
      }
      expect([await qty(u, enough), await qty(u, short)]).toEqual([1, 2]);
      expect(await counts(u)).toEqual({ keys: 1, events: 2 });
    }
  });

  it('gửi lại sau khi giá đổi: vẫn báo giá mới so với đơn cũ', async () => {
    const v = await product(50);
    const u = await buyer();
    const { code, ids } = await delivered(u, [[v, 1]]);
    await again(u, code, 'repurchase-GGGG');
    await prisma.variation.update({ where: { id: v }, data: { retailPrice: 60_000 } });
    const r = await again(u, code, 'repurchase-GGGG');
    expect(r.results).toEqual([{ orderItemId: ids[0], status: 'added', addedQuantity: 1, priceChange: { from: 50_000, to: 60_000 } }]);
    expect(await qty(u, v)).toBe(1);
  });

  it('khoá khác, hoặc bản cũ không gửi khoá: mỗi lần vẫn cộng', async () => {
    const v = await product(50);
    const u = await buyer();
    const { code } = await delivered(u, [[v, 1]]);
    await again(u, code, 'repurchase-CCC1');
    await again(u, code, 'repurchase-CCC2');
    await again(u, code);
    await again(u, code);
    expect(await qty(u, v)).toBe(4);
    expect(await counts(u)).toEqual({ keys: 2, events: 4 });
  });

  it('lần không thêm được món nào không giữ khoá: hàng về thì cùng khoá vẫn thêm được', async () => {
    const v = await product(0);
    const u = await buyer();
    const { code } = await delivered(u, [[v, 1]]);
    expect((await again(u, code, 'repurchase-DDDD')).results[0]).toMatchObject({ status: 'skipped', reason: 'OUT_OF_STOCK' });
    await prisma.variation.update({ where: { id: v }, data: { stock: 5 } });
    expect((await again(u, code, 'repurchase-DDDD')).results[0]).toMatchObject({ status: 'added', addedQuantity: 1 });
    expect(await qty(u, v)).toBe(1);
    expect(await counts(u)).toEqual({ keys: 1, events: 1 });
  });

  it('cùng khoá mà khác lựa chọn, khác đơn, hay khoá đã dùng để thêm một món: báo lỗi, giỏ giữ nguyên', async () => {
    const v = await product(50);
    const u = await buyer();
    const first = await delivered(u, [[v, 1]]);
    const second = await delivered(u, [[v, 1]]);
    await again(u, first.code, 'repurchase-EEEE');
    await expect(again(u, first.code, 'repurchase-EEEE', [{ orderItemId: first.ids[0]!, quantity: 3 }])).rejects.toThrow(BadRequestException);
    await expect(again(u, second.code, 'repurchase-EEEE')).rejects.toThrow(BadRequestException);
    await cart.addItem(u, { variationId: v, quantity: 1 }, undefined, 'cart-key-EEEE');
    await expect(again(u, first.code, 'cart-key-EEEE')).rejects.toThrow(BadRequestException);
    await expect(cart.addItem(u, { variationId: v, quantity: 1 }, undefined, 'repurchase-EEEE')).rejects.toThrow(BadRequestException);
    expect(await qty(u, v)).toBe(2);
  });

  it('món của lần trước không còn trong giỏ: lần gửi lại không cộng mà nói rõ, để app gửi khoá mới', async () => {
    const v = await product(50);
    const other = await product(50);
    const u = await buyer();
    const { code } = await delivered(u, [[v, 1]]);
    expect(await again(u, code, 'repurchase-FFFF')).not.toHaveProperty('noneLeftInCart');
    expect(await again(u, code, 'repurchase-FFFF')).not.toHaveProperty('noneLeftInCart');
    await prisma.cartItem.deleteMany({ where: { cart: { userId: u } } });
    await cart.addItem(u, { variationId: other, quantity: 1 });
    expect(await again(u, code, 'repurchase-FFFF')).toMatchObject({ noneLeftInCart: true });
    expect(await qty(u, v)).toBe(0);
  });
});
