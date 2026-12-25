import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { ComboService } from '../../src/modules/storefront/combo.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import type { CouponsService } from '../../src/modules/coupons/coupons.service';
import { createUser, deleteItData, randCode, warmPool } from './helpers';

/** Thêm vào giỏ: gửi lại cùng Idempotency-Key (khách bấm lại sau khi hết giờ chờ) chỉ cộng một lần, trên Postgres thật. */
describe('CartService thêm giỏ: Idempotency-Key (real Postgres)', () => {
  let prisma: PrismaService;
  let cart: CartService;
  const userIds: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const config = new SystemConfigService(prisma);
    const flash = new FlashSaleService(prisma, config, {} as never, {} as never);
    cart = new CartService(prisma, {} as CouponsService, config, flash, new AnalyticsEventsService(prisma), new ComboService(prisma, config));
  });

  afterAll(async () => {
    await prisma.gameActionKey.deleteMany({ where: { userId: { in: userIds } } });
    await deleteItData(prisma, { userIds, productIds });
    await prisma?.$disconnect();
  });

  async function product(stock: number) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: `itck-p-${tag}`, brand: 'IT', slug: `itck-${tag.toLowerCase()}`, name: `SP ${tag}`, description: 'IT', basePrice: 50_000,
        variations: { create: { pancakeId: `itck-v-${tag}`, sku: `ITCK-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 50_000, stock } },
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
  const state = async (userId: string, variationId: string) => ({
    qty: (await prisma.cartItem.findFirst({ where: { cart: { userId }, variationId } }))?.quantity ?? 0,
    keys: await prisma.gameActionKey.count({ where: { userId, action: 'cart-add' } }),
    events: await prisma.analyticsEvent.count({ where: { userId, eventName: 'add_to_cart' } }),
  });
  const add = (u: string, variationId: string, quantity: number, key?: string) => cart.addItem(u, { variationId, quantity }, undefined, key);

  it('hai yêu cầu song song cùng khoá: cộng một lần, cả hai nhận giỏ có đúng số đó', async () => {
    for (let round = 0; round < 10; round++) {
      const v = await product(50);
      const u = await buyer();
      const results = await Promise.all([add(u, v, 2, 'cart-key-AAAA'), add(u, v, 2, 'cart-key-AAAA')]);
      for (const r of results) expect(r.items.map((i) => i.quantity)).toEqual([2]);
      expect(await state(u, v)).toEqual({ qty: 2, keys: 1, events: 1 });
    }
  });

  it('món chỉ còn đủ một lần thêm: lần gửi lại (song song hay sau đó) không báo hết hàng', async () => {
    for (let round = 0; round < 10; round++) {
      const v = await product(1);
      const u = await buyer();
      await Promise.all([add(u, v, 1, 'cart-key-BBBB'), add(u, v, 1, 'cart-key-BBBB')]);
      expect((await add(u, v, 1, 'cart-key-BBBB')).items.map((i) => i.quantity)).toEqual([1]);
      expect(await state(u, v)).toEqual({ qty: 1, keys: 1, events: 1 });
    }
  });

  it('khoá khác, hoặc bản cũ không gửi khoá: mỗi lần vẫn cộng', async () => {
    const v = await product(50);
    const u = await buyer();
    await add(u, v, 1, 'cart-key-CCC1');
    await add(u, v, 1, 'cart-key-CCC2');
    await add(u, v, 1);
    await add(u, v, 1);
    expect(await state(u, v)).toEqual({ qty: 4, keys: 2, events: 4 });
  });

  it('lần bị từ chối không giữ khoá: hàng về thì cùng khoá vẫn thêm được', async () => {
    const v = await product(0);
    const u = await buyer();
    await expect(add(u, v, 1, 'cart-key-DDDD')).rejects.toThrow(BadRequestException);
    await prisma.variation.update({ where: { id: v }, data: { stock: 5 } });
    await add(u, v, 1, 'cart-key-DDDD');
    expect(await state(u, v)).toEqual({ qty: 1, keys: 1, events: 1 });
  });

  it('cùng khoá mà khác số lượng: báo lỗi, giỏ giữ nguyên; khoá của khách khác không liên quan', async () => {
    const v = await product(50);
    const u = await buyer();
    const other = await buyer();
    await add(u, v, 1, 'cart-key-EEEE');
    await expect(add(u, v, 3, 'cart-key-EEEE')).rejects.toThrow(BadRequestException);
    expect((await state(u, v)).qty).toBe(1);
    await add(other, v, 3, 'cart-key-EEEE');
    expect((await state(other, v)).qty).toBe(3);
  });

  it('thêm cả bộ: hai yêu cầu song song cùng khoá cộng một lần, kể cả khi tồn chỉ đủ một lần', async () => {
    for (let round = 0; round < 10; round++) {
      const a = await product(1);
      const b = await product(50);
      const u = await buyer();
      const batch = () => cart.addItemsBatch(u, [{ variationId: a, quantity: 1 }, { variationId: b, quantity: 2 }], 'meal_kit', undefined, 'cart-key-FFFF');
      await Promise.all([batch(), batch()]);
      await batch();
      expect(await state(u, a)).toEqual({ qty: 1, keys: 1, events: 2 });
      expect((await state(u, b)).qty).toBe(2);
    }
  });
});
