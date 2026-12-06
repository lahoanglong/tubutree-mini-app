import { PrismaService } from '../../src/prisma/prisma.service';
import { MerchantService } from '../../src/modules/merchant/merchant.service';
import { StorefrontService } from '../../src/modules/storefront/storefront.service';
import type { OrderStatusService } from '../../src/modules/orders/order-status.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createUser, randCode, warmPool } from './helpers';

/**
 * P-T1-502 trên Postgres THẬT: món Tubu (Product.storefrontId NULL) mà đối tác đã chọn bán lại phải hiện ở resellProducts.
 * `storefrontId <> id` ra NULL với món Tubu nên trước đây bị loại: tab bán lại trống dù addResellProduct đã thành công.
 */
describe('Merchant listMyProducts — món Tubu bán lại (real Postgres)', () => {
  let prisma: PrismaService;
  let merchant: MerchantService;
  let storefront: StorefrontService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const notifications = { notify: jest.fn(), notifySafe: jest.fn() } as unknown as NotificationsService;
    merchant = new MerchantService(prisma, {} as OrderStatusService, notifications);
    storefront = new StorefrontService(prisma, {} as never, {} as never);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function tubuProduct(tag: string) {
    return prisma.product.create({
      data: {
        brand: 'IT',
        slug: `itrs-${tag}`,
        name: `Món Tubu IT ${tag}`,
        description: 'IT',
        basePrice: 70_000,
        variations: { create: { sku: `itrs-${tag}`, name: 'Mặc định', attributes: {}, retailPrice: 70_000, stock: 9 } },
      },
    });
  }

  it('món Tubu (storefrontId NULL) đã thêm bán lại hiện ở resellProducts, resellTotal = 1', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(8).toLowerCase();
    const product = await tubuProduct(tag);
    expect(product.storefrontId).toBeNull();
    await merchant.addResellProduct(owner.id, product.id);
    const res = await merchant.listMyProducts(owner.id);
    expect(res.resellProducts.map((p) => p.id)).toEqual([product.id]);
    expect(res.meta.resellTotal).toBe(1);
  });

  it('món của chính gian hàng đó nằm trong bộ sưu tập KHÔNG tính là bán lại; món của đối tác khác vẫn tính', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const other = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(8).toLowerCase();
    await merchant.listMyProducts(owner.id);
    const myStore = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: owner.id }, include: { collections: true } });
    const otherStore = await prisma.storefront.create({ data: { type: 'MERCHANT', slug: `itrs-o-${tag}`, title: `Shop khác ${tag}`, ownerUserId: other.id, commissionPct: 0.15 } });
    const own = await prisma.product.create({
      data: { storefrontId: myStore.id, fulfilment: 'MERCHANT', approvalStatus: 'APPROVED', brand: 'IT', slug: `itrs-own-${tag}`, name: `Của mình ${tag}`, description: 'IT', basePrice: 50_000, variations: { create: { sku: `itrs-own-${tag}`, name: 'M', attributes: {}, retailPrice: 50_000, stock: 5 } } },
    });
    const foreign = await prisma.product.create({
      data: { storefrontId: otherStore.id, fulfilment: 'MERCHANT', approvalStatus: 'APPROVED', brand: 'IT', slug: `itrs-for-${tag}`, name: `Của shop khác ${tag}`, description: 'IT', basePrice: 60_000, variations: { create: { sku: `itrs-for-${tag}`, name: 'M', attributes: {}, retailPrice: 60_000, stock: 5 } } },
    });
    const col = myStore.collections[0]!;
    await prisma.storefrontItem.createMany({ data: [{ collectionId: col.id, productId: own.id }, { collectionId: col.id, productId: foreign.id, sortOrder: 1 }] });
    const res = await merchant.listMyProducts(owner.id);
    expect(res.resellProducts.map((p) => p.id)).toEqual([foreign.id]);
    expect(res.meta.resellTotal).toBe(1);
  });

  it('P-T4-506: 25 món bán lại, limit 10: ba trang hợp lại đủ 25 món, không trùng, đúng thứ tự sortOrder', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    await merchant.listMyProducts(owner.id);
    const store = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: owner.id }, include: { collections: true } });
    const col = store.collections[0]!;
    const products = await Promise.all(Array.from({ length: 25 }, (_, i) => tubuProduct(`${tag}${String(i).padStart(2, '0')}`)));
    // chèn lệch thứ tự id so với sortOrder để thứ tự mặc định của Postgres không trùng sortOrder
    await prisma.storefrontItem.createMany({ data: products.map((p, i) => ({ collectionId: col.id, productId: p.id, sortOrder: 24 - i })) });
    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const res = await merchant.listMyProducts(owner.id, page, 10);
      expect(res.meta.resellTotal).toBe(25);
      seen.push(...res.resellProducts.map((p) => p.id));
    }
    expect(new Set(seen).size).toBe(25);
    expect(seen).toEqual([...products].reverse().map((p) => p.id));
  });

  it('C-T-RESELL-FOLLOW: món nằm ở hai bộ sưu tập chỉ hiện và chỉ tính một lần', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(8).toLowerCase();
    const product = await tubuProduct(tag);
    await merchant.listMyProducts(owner.id);
    const store = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: owner.id }, include: { collections: true } });
    const second = await prisma.storefrontCollection.create({ data: { storefrontId: store.id, title: 'Bộ hai', sortOrder: 1 } });
    await prisma.storefrontItem.createMany({ data: [{ collectionId: store.collections[0]!.id, productId: product.id }, { collectionId: second.id, productId: product.id }] });
    const res = await merchant.listMyProducts(owner.id);
    expect(res.resellProducts.map((p) => p.id)).toEqual([product.id]);
    expect(res.meta.resellTotal).toBe(1);
  });

  it('C-T-RESELL-FOLLOW: bộ đang 97 món, 6 lệnh thêm song song: đúng 100 món, 3 lệnh bị từ chối vì trần', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    await merchant.listMyProducts(owner.id);
    const store = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: owner.id }, include: { collections: true } });
    const col = store.collections[0]!;
    const filler = await Promise.all(Array.from({ length: 97 }, (_, i) => tubuProduct(`${tag}f${i}`)));
    await prisma.storefrontItem.createMany({ data: filler.map((p, i) => ({ collectionId: col.id, productId: p.id, sortOrder: i })) });
    const extra = await Promise.all(Array.from({ length: 6 }, (_, i) => tubuProduct(`${tag}x${i}`)));
    const settled = await Promise.allSettled(extra.map((p) => merchant.addResellProduct(owner.id, p.id, col.id)));
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(await prisma.storefrontItem.count({ where: { collectionId: col.id } })).toBe(100);
  });

  it('C-T-OWNPRODUCTS-ORDER: 25 sản phẩm tự đăng cùng createdAt, limit 10: ba trang hợp lại đủ 25, không trùng, đúng thứ tự id giảm', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    await merchant.listMyProducts(owner.id);
    const store = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: owner.id } });
    const same = new Date('2026-11-01T00:00:00Z');
    await prisma.product.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        id: `itop-${tag}-${String(i).padStart(2, '0')}`,
        storefrontId: store.id,
        fulfilment: 'MERCHANT' as const,
        approvalStatus: 'APPROVED' as const,
        brand: 'IT',
        slug: `itop-${tag}-${i}`,
        name: `Own ${tag} ${i}`,
        description: 'IT',
        basePrice: 10_000,
        createdAt: same,
      })),
    });
    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const res = await merchant.listMyProducts(owner.id, page, 10);
      expect(res.meta.ownTotal).toBe(25);
      seen.push(...res.ownProducts.map((p) => p.id));
    }
    expect(new Set(seen).size).toBe(25);
    expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => `itop-${tag}-${String(24 - i).padStart(2, '0')}`));
  });

  it('addItem (CTV/storefront) trộn với addResellProduct: bộ 97 món, 6 lệnh song song: đúng 100, 3 lệnh bị từ chối', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    await merchant.listMyProducts(owner.id);
    const store = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: owner.id }, include: { collections: true } });
    const col = store.collections[0]!;
    const filler = await Promise.all(Array.from({ length: 97 }, (_, i) => tubuProduct(`${tag}m${i}`)));
    await prisma.storefrontItem.createMany({ data: filler.map((p, i) => ({ collectionId: col.id, productId: p.id, sortOrder: i })) });
    const extra = await Promise.all(Array.from({ length: 6 }, (_, i) => tubuProduct(`${tag}n${i}`)));
    const settled = await Promise.allSettled(
      extra.map((p, i) => (i % 2 === 0 ? storefront.addItem(owner.id, col.id, { productId: p.id }) : merchant.addResellProduct(owner.id, p.id, col.id))),
    );
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(await prisma.storefrontItem.count({ where: { collectionId: col.id } })).toBe(100);
    const orders = (await prisma.storefrontItem.findMany({ where: { collectionId: col.id }, select: { sortOrder: true } })).map((r) => r.sortOrder);
    expect(new Set(orders).size).toBe(100);
  });

  it('addItem trộn với addResellProduct, bộ còn nhiều chỗ (90 món): 6 lệnh song song đều thành công, không trùng sortOrder (không bị đẩy lỗi "đang bận")', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    await merchant.listMyProducts(owner.id);
    const store = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: owner.id }, include: { collections: true } });
    const col = store.collections[0]!;
    const filler = await Promise.all(Array.from({ length: 90 }, (_, i) => tubuProduct(`${tag}p${i}`)));
    await prisma.storefrontItem.createMany({ data: filler.map((p, i) => ({ collectionId: col.id, productId: p.id, sortOrder: i })) });
    const extra = await Promise.all(Array.from({ length: 6 }, (_, i) => tubuProduct(`${tag}q${i}`)));
    const settled = await Promise.allSettled(
      extra.map((p, i) => (i % 2 === 0 ? storefront.addItem(owner.id, col.id, { productId: p.id }) : merchant.addResellProduct(owner.id, p.id, col.id))),
    );
    expect(settled.map((r) => r.status)).toEqual(Array(6).fill('fulfilled'));
    const orders = (await prisma.storefrontItem.findMany({ where: { collectionId: col.id }, select: { sortOrder: true } })).map((r) => r.sortOrder);
    expect(orders).toHaveLength(96);
    expect(new Set(orders).size).toBe(96);
  });
});
