import { ZONE_CATEGORY_TREE, zoneCategoryId } from '@tubutree/shared-types';
import { PrismaService } from '../../src/prisma/prisma.service';
import { applyZoneCategoryPlan, undoZoneCategoryPlan, type ZoneCategoryAssign } from '../../src/modules/catalog/zone-category-plan';
import { randCode } from './helpers';

/** Ghi danh mục khu trên Postgres THẬT: tạo cây một lần, chỉ gán món chưa có danh mục, không đụng cột khác, gỡ lại đúng phần đã ghi. */
describe('Phân loại hàng khu (real Postgres)', () => {
  let prisma: PrismaService;
  const tag = randCode(6).toLowerCase();
  const shops = { food: `it-food-${tag}`, flower: `it-flower-${tag}` };
  const storefronts: string[] = [];
  const slug = (n: string) => `it-${n}-${tag}`;
  const product = (storefrontId: string, n: string, over: { categoryIds?: string[]; isActive?: boolean } = {}) =>
    prisma.product.create({ data: { storefrontId, fulfilment: 'MERCHANT', brand: 'IT', slug: slug(n), name: `IT ${n}`, description: 'gốc', basePrice: 9000, ...over } });
  const entry = (n: string, group: string, zone: 'food' | 'flower' = 'food', name = `IT ${n}`): ZoneCategoryAssign => ({ zone, slug: slug(n), name, group });
  const catsOf = async (n: string) => (await prisma.product.findUniqueOrThrow({ where: { slug: slug(n) }, select: { categoryIds: true } })).categoryIds;
  const rows = () => prisma.product.findMany({ where: { storefrontId: { in: storefronts } }, orderBy: { slug: 'asc' } });
  const zoneCats = () => prisma.category.findMany({ where: { id: { startsWith: 'cat-zone-' } } });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    for (const s of Object.values(shops)) storefronts.push((await prisma.storefront.create({ data: { type: 'MERCHANT', isPartner: true, slug: s, title: 'IT' }, select: { id: true } })).id);
    const [food, flower] = storefronts as [string, string];
    await product(food, 'muoi');
    await product(food, 'da-gan', { categoryIds: ['cat-food'] });
    await product(food, 'an', { isActive: false });
    await product(food, 'doi-ten');
    await product(flower, 'bo');
  });
  afterAll(async () => {
    await prisma.product.deleteMany({ where: { storefrontId: { in: storefronts } } });
    await prisma.storefront.deleteMany({ where: { id: { in: storefronts } } });
    await prisma.category.deleteMany({ where: { id: { startsWith: 'cat-zone-' }, parentId: { not: null } } });
    await prisma.category.deleteMany({ where: { id: { startsWith: 'cat-zone-' } } });
    await prisma.$disconnect();
  });

  const plan = () => [entry('muoi', 'gia-vi'), entry('da-gan', 'gia-vi'), entry('an', 'gia-vi'), entry('doi-ten', 'gia-vi', 'food', 'Tên lúc duyệt'), entry('bo', 'bo-hoa', 'flower'), entry('khong-co', 'gia-vi')];

  it('sai gian hàng: ném và không để lại danh mục nào', async () => {
    await expect(applyZoneCategoryPlan(prisma, plan(), { ...shops, flower: 'khong-co-gian' })).rejects.toThrow('khong-co-gian');
    expect(await zoneCats()).toEqual([]);
  });

  it('chỉ gán món chưa có danh mục, đúng tên đã duyệt, đang bán; mọi cột khác giữ nguyên', async () => {
    const before = await rows();
    const r = await applyZoneCategoryPlan(prisma, plan(), shops);
    expect(r.assigned).toEqual({ [zoneCategoryId('food', 'gia-vi')]: [slug('muoi')], [zoneCategoryId('flower', 'bo-hoa')]: [slug('bo')] });
    expect(Object.fromEntries(r.skipped.map((s) => [s.slug, s.reason]))).toEqual({
      [slug('da-gan')]: 'ALREADY_CATEGORIZED',
      [slug('an')]: 'NOT_IN_STOREFRONT_OR_HIDDEN',
      [slug('khong-co')]: 'NOT_IN_STOREFRONT_OR_HIDDEN',
      [slug('doi-ten')]: 'RENAMED',
    });
    expect(await catsOf('da-gan')).toEqual(['cat-food']);
    const cats = await zoneCats();
    expect(cats.filter((c) => c.parentId === null).map((c) => c.id).sort()).toEqual([ZONE_CATEGORY_TREE.flower.id, ZONE_CATEGORY_TREE.food.id].sort());
    expect(cats).toHaveLength(2 + ZONE_CATEGORY_TREE.food.groups.length + ZONE_CATEGORY_TREE.flower.groups.length);
    const rest = (xs: Awaited<ReturnType<typeof rows>>) => xs.map((x) => ({ ...x, categoryIds: null, updatedAt: null }));
    expect(rest(await rows())).toEqual(rest(before));
  });

  it('chạy lại: không ghi dòng nào, tên danh mục admin đã sửa được giữ', async () => {
    const id = zoneCategoryId('food', 'gia-vi');
    await prisma.category.update({ where: { id }, data: { name: 'Gia vị (admin sửa)' } });
    const before = await rows();
    expect((await applyZoneCategoryPlan(prisma, plan(), shops)).assigned).toEqual({});
    expect(await rows()).toEqual(before);
    expect((await prisma.category.findUniqueOrThrow({ where: { id } })).name).toBe('Gia vị (admin sửa)');
  });

  it('gỡ lại: chỉ món vẫn mang đúng một danh mục đã ghi; món admin sửa sau đó giữ nguyên', async () => {
    const giaVi = zoneCategoryId('food', 'gia-vi');
    const boHoa = zoneCategoryId('flower', 'bo-hoa');
    await prisma.product.update({ where: { slug: slug('bo') }, data: { categoryIds: ['cat-food'] } });
    expect(await undoZoneCategoryPlan(prisma, { [giaVi]: [slug('muoi')], [boHoa]: [slug('bo')] })).toBe(1);
    expect(await catsOf('muoi')).toEqual([]);
    expect(await catsOf('bo')).toEqual(['cat-food']);
  });

  it('gỡ món đang bị đồng bộ tắt tạm: `updatedAt` giữ nguyên (đồng bộ Chợ Deli so mốc này để biết món do nó tắt mà bật lại)', async () => {
    const giaVi = zoneCategoryId('food', 'gia-vi');
    const { updatedAt } = await prisma.product.update({ where: { slug: slug('an') }, data: { categoryIds: [giaVi] } });
    expect(await undoZoneCategoryPlan(prisma, { [giaVi]: [slug('an')] })).toBe(1);
    const row = await prisma.product.findUniqueOrThrow({ where: { slug: slug('an') } });
    expect(row.categoryIds).toEqual([]);
    expect(row.updatedAt).toEqual(updatedAt);
  });

  it('hai lượt ghi cùng lúc: một danh mục mỗi món, không lỗi trùng khoá', async () => {
    const one = [entry('muoi', 'gia-vi')];
    await Promise.all([applyZoneCategoryPlan(prisma, one, shops), applyZoneCategoryPlan(prisma, one, shops)]);
    expect(await catsOf('muoi')).toEqual([zoneCategoryId('food', 'gia-vi')]);
  });
});
