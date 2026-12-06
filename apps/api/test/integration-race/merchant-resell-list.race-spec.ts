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

  async function seedCollection(owner: { id: string }, size: number, tag: string, gap = 1) {
    await merchant.listMyProducts(owner.id);
    const store = await prisma.storefront.findFirstOrThrow({ where: { ownerUserId: owner.id }, include: { collections: true } });
    const col = store.collections[0]!;
    const filler = await Promise.all(Array.from({ length: size }, (_, i) => tubuProduct(`${tag}s${i}`)));
    await prisma.storefrontItem.createMany({ data: filler.map((p, i) => ({ collectionId: col.id, productId: p.id, sortOrder: i * gap })) });
    return { col, filler };
  }
  const orderOf = async (collectionId: string) => (await prisma.storefrontItem.findMany({ where: { collectionId }, select: { sortOrder: true } })).map((r) => r.sortOrder);

  it('C-T-SORTORDER: bộ 98 món, createProduct + addItem + addResellProduct song song (6 lệnh): đúng 100 món, sortOrder không trùng', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    // sortOrder có khoảng trống (0,2,4..): count (98) sẽ rơi trúng một số chẵn có sẵn, max+1 thì không, nên ca này phân biệt hai cách.
    const { col } = await seedCollection(owner, 98, tag, 2);
    const extra = await Promise.all(Array.from({ length: 4 }, (_, i) => tubuProduct(`${tag}x${i}`)));
    const dto = (n: number) => ({ name: `Own ${tag} ${n}`, description: 'Mô tả đủ dài cho sản phẩm', basePrice: 50_000, images: ['https://example.com/a.jpg'] });
    await Promise.allSettled([
      merchant.createProduct(owner.id, dto(1)),
      merchant.createProduct(owner.id, dto(2)),
      storefront.addItem(owner.id, col.id, { productId: extra[0]!.id }),
      storefront.addItem(owner.id, col.id, { productId: extra[1]!.id }),
      merchant.addResellProduct(owner.id, extra[2]!.id, col.id),
      merchant.addResellProduct(owner.id, extra[3]!.id, col.id),
    ]);
    const orders = await orderOf(col.id);
    expect(orders).toHaveLength(100);
    expect(new Set(orders).size).toBe(100);
  });

  it('C-T-SORTORDER: xoá món giữa bộ rồi thêm món mới: sortOrder món mới không trùng món cuối (max+1, không phải count)', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    const { col } = await seedCollection(owner, 5, tag);
    const middle = await prisma.storefrontItem.findFirstOrThrow({ where: { collectionId: col.id, sortOrder: 1 } });
    await storefront.removeItem(owner.id, middle.id);
    const extra = await tubuProduct(`${tag}n`);
    await storefront.addItem(owner.id, col.id, { productId: extra.id });
    const orders = await orderOf(col.id);
    expect(orders).toHaveLength(5);
    expect(new Set(orders).size).toBe(5);
    expect(Math.max(...orders)).toBe(5);
  });

  it('C-T-SORTORDER: xoá và thêm song song nhiều lệnh: sortOrder vẫn không trùng', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    const { col } = await seedCollection(owner, 20, tag);
    const items = await prisma.storefrontItem.findMany({ where: { collectionId: col.id }, orderBy: { sortOrder: 'asc' } });
    const extra = await Promise.all(Array.from({ length: 6 }, (_, i) => tubuProduct(`${tag}y${i}`)));
    await Promise.all([
      ...[2, 5, 9].map((i) => storefront.removeItem(owner.id, items[i]!.id)),
      ...extra.map((p, i) => (i % 2 ? merchant.addResellProduct(owner.id, p.id, col.id) : storefront.addItem(owner.id, col.id, { productId: p.id }))),
    ]);
    const orders = await orderOf(col.id);
    expect(orders).toHaveLength(23);
    expect(new Set(orders).size).toBe(23);
  });

  it('C-T-SORTORDER: sắp xếp lại giữa lúc thêm: không món nào mất, sortOrder không trùng', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    const { col } = await seedCollection(owner, 10, tag);
    const items = await prisma.storefrontItem.findMany({ where: { collectionId: col.id }, orderBy: { sortOrder: 'asc' } });
    const extra = await Promise.all(Array.from({ length: 3 }, (_, i) => tubuProduct(`${tag}z${i}`)));
    await Promise.all([
      storefront.reorderItems(owner.id, col.id, items.map((x) => x.id).reverse()),
      ...extra.map((p) => storefront.addItem(owner.id, col.id, { productId: p.id })),
    ]);
    const orders = await orderOf(col.id);
    expect(orders).toHaveLength(13);
    expect(new Set(orders).size).toBe(13);
  });

  it('P-T4-510: addItem (CTV) bấm đúp cùng món: đúng 1 dòng, cả hai lệnh trả cùng id', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    const { col } = await seedCollection(owner, 3, tag);
    const p = await tubuProduct(`${tag}d`);
    const [a, b] = await Promise.all([storefront.addItem(owner.id, col.id, { productId: p.id }), storefront.addItem(owner.id, col.id, { productId: p.id })]);
    expect(a.id).toBe(b.id);
    expect(await prisma.storefrontItem.count({ where: { collectionId: col.id, productId: p.id } })).toBe(1);
    expect(await prisma.storefrontItem.count({ where: { collectionId: col.id } })).toBe(4);
  });

  it('C-T-ADDITEM-HIDDEN: món đã có trong bộ nhưng đang ẩn: addItem bỏ ẩn, vẫn đúng 1 dòng', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    const { col } = await seedCollection(owner, 2, tag);
    const p = await tubuProduct(`${tag}h`);
    const first = await storefront.addItem(owner.id, col.id, { productId: p.id });
    await storefront.updateItem(owner.id, first.id, { isHidden: true });
    const again = await storefront.addItem(owner.id, col.id, { productId: p.id });
    expect(again.id).toBe(first.id);
    expect(again.isHidden).toBe(false);
    expect((await prisma.storefrontItem.findUniqueOrThrow({ where: { id: first.id } })).isHidden).toBe(false);
    expect(await prisma.storefrontItem.count({ where: { collectionId: col.id, productId: p.id } })).toBe(1);
  });

  it('C-T-REORDER-UNIQUE: reorderItems đơn lẻ trên DB thật: đọc lại đúng thứ tự mảng đảo, sortOrder 0..n-1; id trùng và id lạ không làm lệch', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    const { col } = await seedCollection(owner, 6, tag, 3);
    const items = await prisma.storefrontItem.findMany({ where: { collectionId: col.id }, orderBy: { sortOrder: 'asc' } });
    const reversed = items.map((x) => x.id).reverse();
    await storefront.reorderItems(owner.id, col.id, [reversed[0]!, reversed[0]!, 'id-la', ...reversed.slice(1), reversed[2]!]);
    const after = await prisma.storefrontItem.findMany({ where: { collectionId: col.id }, orderBy: { sortOrder: 'asc' } });
    expect(after.map((x) => x.id)).toEqual(reversed);
    expect(after.map((x) => x.sortOrder)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('C-T-REORDER-UNIQUE: reorderItems không chạm món của bộ khác (id món của bộ khác trong payload bị bỏ)', async () => {
    const owner = await createUser(prisma, { role: 'DEALER' });
    const tag = randCode(6).toLowerCase();
    const { col } = await seedCollection(owner, 3, tag);
    const other = await prisma.storefrontCollection.create({ data: { storefrontId: col.storefrontId, title: 'Bộ khác', sortOrder: 5 } });
    const foreignProduct = await tubuProduct(`${tag}f`);
    const foreign = await prisma.storefrontItem.create({ data: { collectionId: other.id, productId: foreignProduct.id, sortOrder: 7 } });
    const items = await prisma.storefrontItem.findMany({ where: { collectionId: col.id }, orderBy: { sortOrder: 'asc' } });
    await storefront.reorderItems(owner.id, col.id, [foreign.id, ...items.map((x) => x.id).reverse()]);
    expect((await prisma.storefrontItem.findUniqueOrThrow({ where: { id: foreign.id } })).sortOrder).toBe(7);
  });
});
