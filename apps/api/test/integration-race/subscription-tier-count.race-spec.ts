import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { PricingService } from '../../src/modules/pricing/pricing.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { WalletLedgerService } from '../../src/modules/wallet/wallet-ledger.service';
import { SubscriptionsService } from '../../src/modules/subscriptions/subscriptions.service';
import { createOrder, createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

/**
 * Q10 + W556d: bậc giảm giá định kỳ chỉ đếm gói ACTIVE mới tạo trong 35 ngày, hoặc có đơn trong 79 ngày gần nhất,
 * hoặc đang tạo đơn. Dời nextRunDate hay lastOrderId của đơn cũ không giữ chỗ.
 * Kiểm bằng Postgres thật để chắc mệnh đề OR của Prisma chạy đúng, không chỉ bản giả trong spec đơn vị.
 */
const DAY = 86_400_000;
const TIERS = [{ minActive: 1, pct: 0.12 }, { minActive: 3, pct: 0.14 }, { minActive: 5, pct: 0.15 }];

describe('Bậc giảm định kỳ chỉ đếm gói thật (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let subs: SubscriptionsService;
  let restore: () => Promise<void>;
  const userIds: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        AnalyticsEventsService,
        SubscriptionsService,
        WalletLedgerService,
        { provide: PricingService, useValue: {} },
        { provide: LoyaltyService, useValue: {} },
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    subs = moduleRef.get(SubscriptionsService);
    restore = await pinConfig(prisma, 'subscribe.discount_tiers', TIERS);
  });

  afterAll(async () => {
    await deleteItData(prisma, { userIds, productIds });
    await restore?.();
    await moduleRef?.close();
  });

  async function makeSub(userId: string, over: { nextRunAt?: Date; orderDaysAgo?: number; createdDaysAgo?: number; status?: string }) {
    const tag = randCode(8);
    const product = await prisma.product.create({
      data: { pancakeId: `it-p-${tag}`, brand: 'IT', slug: `it-sp-${tag.toLowerCase()}`, name: `SP ${tag}`, description: 'IT', basePrice: 100_000 },
    });
    productIds.push(product.id);
    const variation = await prisma.variation.create({
      data: { pancakeId: `it-v-${tag}`, productId: product.id, sku: `IT-${tag}`, name: 'M', attributes: {}, retailPrice: 100_000, affiliateRate: 10, stock: 50 },
    });
    const address = await prisma.address.create({
      data: {
        userId, recipient: 'IT', phone: '0900000000', province: 'Ha Noi', district: '', ward: 'P', street: '1 Duong IT',
        provinceCode: '84_VN01', districtCode: '', wardCode: '00001',
      },
    });
    const sub = await prisma.subscription.create({
      data: {
        userId,
        variationId: variation.id,
        addressId: address.id,
        intervalWeeks: 4,
        nextRunAt: over.nextRunAt ?? new Date(Date.now() + 200 * DAY),
        status: over.status ?? 'ACTIVE',
        createdAt: new Date(Date.now() - (over.createdDaysAgo ?? 200) * DAY),
      },
    });
    if (over.orderDaysAgo !== undefined) {
      const order = await createOrder(prisma, { userId, subscriptionId: sub.id, createdAt: new Date(Date.now() - over.orderDaysAgo * DAY) });
      return prisma.subscription.update({ where: { id: sub.id }, data: { lastOrderId: order.id } });
    }
    return sub;
  }

  it('4 gói giữ chỗ cũ dời ngày xa: chỉ bậc thấp nhất khi có gói đang tạo đơn, không có thì 0', async () => {
    const u = await createUser(prisma);
    userIds.push(u.id);
    const created = [];
    for (let i = 0; i < 4; i++) created.push(await makeSub(u.id, {}));
    await expect(subs.effectiveDiscountPct(u.id, undefined, { selfId: created[0].id })).resolves.toBe(0.12);
    await expect(subs.effectiveDiscountPct(u.id, undefined, { floorCount: 1 })).resolves.toBe(0.12);
    await expect(subs.effectiveDiscountPct(u.id)).resolves.toBe(0);
  });

  it('gói cũ có đơn quá 79 ngày trước hoặc kỳ kế gần cũng không đếm; đơn trong 60 ngày thì đếm → 3 gói thật = 14%', async () => {
    const u = await createUser(prisma);
    userIds.push(u.id);
    await makeSub(u.id, { orderDaysAgo: 120, nextRunAt: new Date(Date.now() + 3 * DAY) });
    await makeSub(u.id, { nextRunAt: new Date(Date.now() + 3 * DAY) });
    await makeSub(u.id, { orderDaysAgo: 10 });
    await makeSub(u.id, { orderDaysAgo: 40 });
    await expect(subs.effectiveDiscountPct(u.id)).resolves.toBe(0.12);
    await makeSub(u.id, { orderDaysAgo: 59 });
    await expect(subs.effectiveDiscountPct(u.id)).resolves.toBe(0.14);
  });

  it('gói mới tạo trong 35 ngày chưa ra đơn được đếm; gói PAUSED có đơn gần không đếm', async () => {
    const u = await createUser(prisma);
    userIds.push(u.id);
    await makeSub(u.id, { createdDaysAgo: 2 });
    await makeSub(u.id, { createdDaysAgo: 30 });
    await makeSub(u.id, { orderDaysAgo: 5, status: 'PAUSED' });
    await expect(subs.effectiveDiscountPct(u.id)).resolves.toBe(0.12);
    await makeSub(u.id, { createdDaysAgo: 10 });
    await expect(subs.effectiveDiscountPct(u.id)).resolves.toBe(0.14);
  });
});
