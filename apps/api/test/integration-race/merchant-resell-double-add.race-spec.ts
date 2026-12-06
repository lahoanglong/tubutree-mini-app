import { PrismaService } from '../../src/prisma/prisma.service';
import { MerchantService } from '../../src/modules/merchant/merchant.service';
import type { OrderStatusService } from '../../src/modules/orders/order-status.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createUser, randCode, warmPool } from './helpers';

/**
 * P-T4-505 trên Postgres THẬT: bấm đúp "Bán lại" (hai lệnh cùng lúc) chỉ được tạo MỘT dòng storefront_items
 * (không có unique (collectionId, productId), nên findFirst rồi create không atomic tạo hai dòng trùng).
 */
describe('Merchant addResellProduct — bấm đúp (real Postgres)', () => {
  let prisma: PrismaService;
  let merchant: MerchantService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const notifications = { notify: jest.fn(), notifySafe: jest.fn() } as unknown as NotificationsService;
    merchant = new MerchantService(prisma, {} as OrderStatusService, notifications);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function tubuProduct(tag: string) {
    return prisma.product.create({
      data: {
        brand: 'IT',
        slug: `itda-${tag}`,
        name: `Món Tubu IT ${tag}`,
        description: 'IT',
        basePrice: 70_000,
        variations: { create: { sku: `itda-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 70_000, stock: 9 } },
      },
    });
  }

  it('hai lệnh thêm cùng món vào cùng bộ sưu tập song song: đúng 1 dòng, cả hai trả về dòng đó, resellTotal = 1', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const product = await tubuProduct(randCode(8).toLowerCase());
    await merchant.listMyProducts(owner.id);
    const settled = await Promise.allSettled([merchant.addResellProduct(owner.id, product.id), merchant.addResellProduct(owner.id, product.id)]);
    expect(settled.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await prisma.storefrontItem.count({ where: { productId: product.id } })).toBe(1);
    const ids = settled.map((r) => (r as PromiseFulfilledResult<{ id: string }>).value.id);
    expect(new Set(ids).size).toBe(1);
    expect((await merchant.listMyProducts(owner.id)).meta.resellTotal).toBe(1);
  });

  it('nhiều món thêm song song vào cùng bộ: sortOrder không trùng', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    const products = await Promise.all([0, 1, 2, 3].map((i) => tubuProduct(`${tag}${i}`)));
    await merchant.listMyProducts(owner.id);
    await Promise.all(products.map((p) => merchant.addResellProduct(owner.id, p.id)));
    const rows = await prisma.storefrontItem.findMany({ where: { productId: { in: products.map((p) => p.id) } }, select: { sortOrder: true } });
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((r) => r.sortOrder)).size).toBe(4);
  });
});
