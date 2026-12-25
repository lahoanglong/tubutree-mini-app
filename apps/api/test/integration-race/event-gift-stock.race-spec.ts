import { Test, type TestingModule } from '@nestjs/testing';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { EventWheelAdminService } from '../../src/modules/event-wheel/event-wheel-admin.service';
import { EventWheelGiftAlertService } from '../../src/modules/event-wheel/event-wheel-gift-alert.service';
import { EventWheelGiftService } from '../../src/modules/event-wheel/event-wheel-gift';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createUser, deleteItData, randCode, warmPool } from './helpers';

/** Quà đã trúng mà kho không đủ (25/12): gom nhóm, điều kiện đang bán và khoá chống trùng tin chạy trên Postgres thật. */
describe('Quà sự kiện: tồn kho so với quà đã trúng (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const userIds: string[] = [];
  const eventIds: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.notificationLog.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.seasonalEventGiftClaim.deleteMany({ where: { eventId: { in: eventIds } } });
      await prisma.seasonalEvent.deleteMany({ where: { id: { in: eventIds } } });
      await deleteItData(prisma, { userIds, productIds });
    }
    await moduleRef?.close();
  });

  async function gift(stock: number) {
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: {
        pancakeId: `itgs-p-${tag}`, fulfilment: 'TUBU', brand: 'IT', slug: `itgs-${tag.toLowerCase()}`, name: `SP ${tag}`, description: 'IT', basePrice: 50_000, approvalStatus: 'APPROVED',
        variations: { create: { pancakeId: `itgs-v-${tag}`, sku: `ITGS-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 50_000, stock } },
      },
      include: { variations: true },
    });
    productIds.push(p.id);
    return { productId: p.id, variationId: p.variations[0]!.id };
  }

  async function newEvent(prizes: { variationId: string; productId: string; label: string }[]) {
    const now = Date.now();
    const event = await prisma.seasonalEvent.create({
      data: {
        slug: `it-egs-${randCode(8).toLowerCase()}`, title: 'IT', startsAt: new Date(now - 86_400_000), endsAt: new Date(now + 86_400_000),
        prizes: { create: prizes.map((p) => ({ ...p, type: 'PHYSICAL_GIFT' as const, weight: 1, totalQuota: 10, claimedCount: 4 })) },
      },
    });
    eventIds.push(event.id);
    return event.id;
  }

  async function claim(eventId: string, variationId: string, over: { status?: 'AVAILABLE' | 'IN_CART' | 'REDEEMED'; expiresAt?: Date } = {}) {
    const user = await createUser(prisma, { zaloId: `zalo_${randCode(10)}`, phone: null });
    userIds.push(user.id);
    await prisma.seasonalEventGiftClaim.create({
      data: { eventId, userId: user.id, spinId: randCode(20), prizeId: 'it', variationId, label: 'Quà IT', status: 'AVAILABLE', phoneHash: randCode(12), expiresAt: new Date(Date.now() + 86_400_000), ...over },
    });
    return user.id;
  }

  it('thống kê: chỉ đếm quà còn hạn chưa theo đơn, cộng cả sự kiện khác cùng món, món ẩn tính là thiếu; giỏ nói quà tạm hết', async () => {
    const [cup, bag] = [await gift(2), await gift(30)];
    const other = await newEvent([]);
    const id = await newEvent([{ ...cup, label: 'Ly' }, { ...bag, label: 'Túi' }]);
    await claim(id, cup.variationId);
    const inCart = await claim(id, cup.variationId, { status: 'IN_CART' });
    await claim(other, cup.variationId);
    await claim(id, cup.variationId, { status: 'REDEEMED' });
    await claim(id, cup.variationId, { expiresAt: new Date(Date.now() - 1000) });
    await claim(id, bag.variationId);
    await prisma.product.update({ where: { id: bag.productId }, data: { isActive: false } });

    const { giftStock } = await new EventWheelAdminService(prisma).stats(id);
    expect(giftStock.map((r) => ({ label: r.label, stock: r.stock, sellable: r.sellable, held: r.held, open: r.open, missing: r.missing }))).toEqual([
      { label: 'Ly', stock: 2, sellable: true, held: 3, open: 6, missing: 1 },
      { label: 'Túi', stock: 30, sellable: false, held: 1, open: 6, missing: 1 },
    ]);

    const cart = new EventWheelGiftService(prisma, { get: async (_k: string, d: unknown) => d } as never);
    expect((await cart.inCart(inCart)).gift).not.toBeNull();
    await prisma.variation.update({ where: { id: cup.variationId }, data: { stock: 0 } });
    expect(await cart.inCart(inCart)).toMatchObject({ gift: null, outOfStock: { label: 'Quà IT' } });
  });

  it('hai lượt quét cùng lúc rồi quét lại trong ngày: mỗi admin một tin cho mỗi món; hôm sau báo lại', async () => {
    const cup = await gift(0);
    const id = await newEvent([{ ...cup, label: 'Ly' }]);
    await claim(id, cup.variationId, { expiresAt: new Date(Date.now() + 5 * 86_400_000) });
    // notifyAdmins báo 20 ADMIN đầu theo id, mà DB dùng chung có thể còn hơn 20 ADMIN của spec khác: id bắt đầu bằng "0" đứng trước mọi cuid.
    const admin = await createUser(prisma, { id: `0-itgs-${randCode(12)}`, role: 'ADMIN', zaloId: `zalo_${randCode(10)}`, phone: null });
    userIds.push(admin.id);
    const alert = new EventWheelGiftAlertService(prisma, new NotificationsService(prisma, {} as never, { recordBestEffort: jest.fn() } as never));
    const now = new Date();
    const mine = async () =>
      (await prisma.notificationLog.findMany({ where: { userId: admin.id, templateCode: 'OPS_HEALTH_ALERT' } })).filter((l) => JSON.stringify(l.payload).includes(cup.variationId));

    await Promise.all([alert.run(now), alert.run(now)]);
    await alert.run(now);
    const sent = await mine();
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.payload)).toContain('1 quà đã trúng chưa giao, kho còn 0, thiếu 1');

    await alert.run(new Date(now.getTime() + 86_400_000));
    expect(await mine()).toHaveLength(2);
  });
});
