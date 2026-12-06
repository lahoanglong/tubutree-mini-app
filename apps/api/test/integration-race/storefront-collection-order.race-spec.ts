import { PrismaService } from '../../src/prisma/prisma.service';
import { StorefrontService } from '../../src/modules/storefront/storefront.service';
import { createUser, randCode, warmPool } from './helpers';

/**
 * P-T4-508/509 trên Postgres THẬT: thứ tự bộ sưu tập của gian hàng CTV. sortOrder = count làm xoá giữa chừng rồi tạo mới trùng sortOrder;
 * sắp xếp lại đọc ngoài giao dịch nên bộ tạo giữa chừng bị bỏ khỏi thứ tự hoặc trùng.
 */
describe('StorefrontService — thứ tự bộ sưu tập (real Postgres)', () => {
  let prisma: PrismaService;
  let svc: StorefrontService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    svc = new StorefrontService(prisma, { get: async (_k: string, fb?: unknown) => fb } as never, {} as never);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function shop(titles: number) {
    const owner = await createUser(prisma, { role: 'AFFILIATE' });
    const tag = randCode(8).toLowerCase();
    const sf = await prisma.storefront.create({ data: { type: 'CTV', slug: `itco-${tag}`, title: `Shop ${tag}`, ownerUserId: owner.id } });
    for (let i = 0; i < titles; i++) await prisma.storefrontCollection.create({ data: { storefrontId: sf.id, title: `Bộ ${i}`, sortOrder: i } });
    return { owner, sf };
  }
  const orders = async (storefrontId: string) => (await prisma.storefrontCollection.findMany({ where: { storefrontId }, select: { sortOrder: true } })).map((c) => c.sortOrder);

  it('P-T4-508: xoá bộ giữa chừng rồi tạo bộ mới: sortOrder không trùng bộ nào còn lại', async () => {
    const { owner, sf } = await shop(5);
    const middle = await prisma.storefrontCollection.findFirstOrThrow({ where: { storefrontId: sf.id, sortOrder: 1 } });
    await svc.deleteCollection(owner.id, middle.id);
    await svc.createCollection(owner.id, { title: 'Mới' });
    const o = await orders(sf.id);
    expect(o).toHaveLength(5);
    expect(new Set(o).size).toBe(5);
    expect(Math.max(...o)).toBe(5);
  });

  it('P-T4-508: tạo song song 5 bộ trên gian hàng 3 bộ: 8 bộ, 8 sortOrder khác nhau', async () => {
    const { owner, sf } = await shop(3);
    await Promise.all(Array.from({ length: 5 }, (_, i) => svc.createCollection(owner.id, { title: `Song song ${i}` })));
    const o = await orders(sf.id);
    expect(o).toHaveLength(8);
    expect(new Set(o).size).toBe(8);
  });

  it('P-T4-509: sắp xếp lại song song tạo bộ ×3: không bộ nào mất khỏi thứ tự, sortOrder khác nhau', async () => {
    const { owner, sf } = await shop(6);
    const cols = await prisma.storefrontCollection.findMany({ where: { storefrontId: sf.id }, orderBy: { sortOrder: 'asc' } });
    await Promise.all([
      svc.reorderCollections(owner.id, cols.map((c) => c.id).reverse()),
      ...Array.from({ length: 3 }, (_, i) => svc.createCollection(owner.id, { title: `Chen ${i}` })),
    ]);
    const o = await orders(sf.id);
    expect(o).toHaveLength(9);
    expect(new Set(o).size).toBe(9);
  });

  async function templateCategory(tag: string) {
    const cat = await prisma.category.create({ data: { name: `Mẫu ${tag}`, slug: `itco-cat-${tag}` } });
    const p = await prisma.product.create({
      data: {
        brand: 'IT', slug: `itco-p-${tag}`, name: `Món mẫu ${tag}`, description: 'IT', basePrice: 60_000, categoryIds: [cat.id],
        variations: { create: { sku: `itco-${tag}`, name: 'M', attributes: {}, retailPrice: 60_000, stock: 5 } },
      },
    });
    return { cat, p };
  }

  it('C-T-COLLECTION-ORDER-2: applyTemplate song song createCollection trên gian hàng trống (lặp 6 gian hàng): sortOrder luôn khác nhau, mẫu chỉ áp khi bộ còn trống', async () => {
    const { cat } = await templateCategory(randCode(6).toLowerCase());
    const shops = await Promise.all(Array.from({ length: 6 }, () => shop(0)));
    await Promise.all(
      shops.map(async ({ owner, sf }) => {
        await Promise.allSettled([
          svc.applyTemplate(owner.id, cat.id),
          svc.createCollection(owner.id, { title: 'A' }),
          svc.createCollection(owner.id, { title: 'B' }),
        ]);
        const o = await orders(sf.id);
        expect(new Set(o).size).toBe(o.length);
        // mẫu đã áp (còn trống lúc áp) thì nằm ở đầu danh sách: không có bộ nào trước nó
        const tpl = await prisma.storefrontCollection.findFirst({ where: { storefrontId: sf.id, title: { startsWith: 'Mẫu ' } } });
        if (tpl) expect(Math.min(...o)).toBe(tpl.sortOrder);
      }),
    );
  });

  it('C-T-COLLECTION-ORDER-2: sắp xếp lại xen xoá + tạo song song (lặp 6 gian hàng): sortOrder khác nhau, không mất bộ nào ngoài bộ bị xoá', async () => {
    const shops = await Promise.all(Array.from({ length: 6 }, () => shop(6)));
    await Promise.all(
      shops.map(async ({ owner, sf }) => {
        const cols = await prisma.storefrontCollection.findMany({ where: { storefrontId: sf.id }, orderBy: { sortOrder: 'asc' } });
        await Promise.allSettled([
          svc.reorderCollections(owner.id, cols.map((c) => c.id).reverse()),
          svc.deleteCollection(owner.id, cols[2]!.id),
          svc.createCollection(owner.id, { title: 'N1' }),
          svc.createCollection(owner.id, { title: 'N2' }),
        ]);
        const o = await orders(sf.id);
        expect(o).toHaveLength(7);
        expect(new Set(o).size).toBe(7);
      }),
    );
  });

  it('C-T-REORDER-UNIQUE: reorderCollections đơn lẻ trên DB thật: đọc lại đúng thứ tự mảng đảo, sortOrder 0..n-1; id trùng và id lạ không làm lệch', async () => {
    const { owner, sf } = await shop(6);
    const cols = await prisma.storefrontCollection.findMany({ where: { storefrontId: sf.id }, orderBy: { sortOrder: 'asc' } });
    const reversed = cols.map((c) => c.id).reverse();
    await svc.reorderCollections(owner.id, [reversed[0]!, reversed[0]!, 'id-la', ...reversed.slice(1), reversed[2]!]);
    const after = await prisma.storefrontCollection.findMany({ where: { storefrontId: sf.id }, orderBy: { sortOrder: 'asc' } });
    expect(after.map((c) => c.id)).toEqual(reversed);
    expect(after.map((c) => c.sortOrder)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('C-T-REORDER-UNIQUE: reorderCollections không chạm bộ của gian hàng khác (id bộ gian hàng khác trong payload bị bỏ)', async () => {
    const mine = await shop(3);
    const theirs = await shop(2);
    const foreign = await prisma.storefrontCollection.findFirstOrThrow({ where: { storefrontId: theirs.sf.id, sortOrder: 1 } });
    const cols = await prisma.storefrontCollection.findMany({ where: { storefrontId: mine.sf.id }, orderBy: { sortOrder: 'asc' } });
    await svc.reorderCollections(mine.owner.id, [foreign.id, ...cols.map((c) => c.id).reverse()]);
    expect((await prisma.storefrontCollection.findUniqueOrThrow({ where: { id: foreign.id } })).sortOrder).toBe(1);
  });
});
