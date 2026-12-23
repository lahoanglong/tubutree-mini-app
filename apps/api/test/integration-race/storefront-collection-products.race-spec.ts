import { PrismaService } from '../../src/prisma/prisma.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import type { ProductQuery } from '../../src/modules/catalog/dto/product-query.dto';
import { StorefrontService } from '../../src/modules/storefront/storefront.service';
import { createUser, randCode, warmPool } from './helpers';

/** `/products?storefront=&collection=` phải khớp từng món với `/storefront/public/:slug`: web dựng 20 món đầu từ đường kia rồi tải tiếp bằng đường này. */
describe('Món đã bày của gian hàng, phân trang (real Postgres)', () => {
  let prisma: PrismaService;
  let catalog: CatalogService;
  let storefronts: StorefrontService;
  const cfg: Record<string, unknown> = {};

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const config = { get: async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb) } as never;
    catalog = new CatalogService(prisma, config);
    storefronts = new StorefrontService(prisma, config, { getPublicTier: async () => null, commissionEligibleRoles: async () => ['AFFILIATE'] } as never);
  });
  afterEach(() => {
    for (const k of Object.keys(cfg)) delete cfg[k];
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function shop(type: 'CTV' | 'MERCHANT' = 'CTV') {
    const tag = randCode(8).toLowerCase();
    const owner = await createUser(prisma, { role: 'AFFILIATE' });
    const sf = await prisma.storefront.create({
      data: { type, isPartner: type === 'MERCHANT', slug: `itcp-${tag}`, title: tag, ownerUserId: owner.id, isPublished: true, approvedAt: new Date() },
    });
    const products: { id: string; slug: string; pinned: string }[] = [];
    for (let i = 0; i < 9; i++) {
      const p = await prisma.product.create({
        data: {
          brand: 'IT', slug: `itcp-${tag}-${i}`, name: `Món ${tag} ${i}`, description: 'IT', basePrice: 10_000 * (i + 1), soldApp: (i * 5) % 7,
          createdAt: new Date(2026, 0, 1 + ((i * 4) % 9)), storefrontId: type === 'MERCHANT' ? sf.id : null,
          variations: {
            create: [
              { sku: `itcp-${tag}-${i}-a`, name: 'A', attributes: {}, retailPrice: 10_000 * (i + 1), stock: 5 },
              { sku: `itcp-${tag}-${i}-b`, name: 'B', attributes: {}, retailPrice: 500_000 - i, stock: 5 },
            ],
          },
        },
        include: { variations: true },
      });
      products.push({ id: p.id, slug: p.slug, pinned: p.variations.find((v) => v.sku.endsWith('-b'))!.id });
    }
    // Món 3 và 4 có ở cả hai bộ; mọi sortOrder của bộ B bằng nhau để thử tiêu chí phá hoà; món 0 ghim phân loại B (giá khác hẳn đại diện).
    const a = await prisma.storefrontCollection.create({
      data: { storefrontId: sf.id, title: 'A', sortOrder: 0, items: { create: [4, 3, 0, 1].map((n, i) => ({ productId: products[n]!.id, sortOrder: i, variationId: n === 0 ? products[n]!.pinned : null })) } },
    });
    const b = await prisma.storefrontCollection.create({
      data: { storefrontId: sf.id, title: 'B', sortOrder: 1, items: { create: [8, 7, 6, 5, 4, 3, 2].map((n) => ({ productId: products[n]!.id, sortOrder: 0, isPinned: n === 6 })) } },
    });
    return { sf, products, a, b };
  }
  type Card = { slug: string; basePrice: number; salePrice: number | null; pinnedVariationId?: string; sold: number; createdAt?: string };
  const page = async (storefront: string | undefined, collection: string | undefined, over: Partial<ProductQuery> = {}) =>
    (await catalog.list({ page: 1, limit: 100, storefront, collection, ...over } as ProductQuery)) as unknown as { data: Card[]; meta: { total: number } };
  const publicItems = async (slug: string, id?: string) => {
    const seen = new Set<string>();
    return (await storefronts.getPublicBySlug(slug)).collections
      .filter((c) => !id || c.id === id)
      .flatMap((c) => c.items.map((i) => i.product as unknown as Card))
      .filter((p) => !seen.has(p.slug) && seen.add(p.slug));
  };

  it.each(['CTV', 'MERCHANT'] as const)('gian hàng %s: cả gian và từng bộ đúng món, thứ tự, giá phân loại ghim như trang gian hàng', async (type) => {
    const { sf, b } = await shop(type);
    if (type === 'MERCHANT') Object.assign(cfg, { 'zones.food_enabled': true, 'zones.flower_enabled': true });
    for (const id of [undefined, b.id]) {
      const want = await publicItems(sf.slug, id);
      const got = await page(sf.slug, id ?? 'all');
      expect(want).toHaveLength(id ? 7 : 9);
      expect(got.meta.total).toBe(want.length);
      const pick = (p: Card) => [p.slug, p.basePrice, p.salePrice, p.pinnedVariationId];
      expect(got.data.map(pick)).toEqual(want.map(pick));
    }
  });

  it('chia trang không lặp, không sót; mọi kiểu sắp xếp hoà thì theo thứ tự bày', async () => {
    const { sf } = await shop();
    const want = await publicItems(sf.slug);
    const price = (p: Card) => p.salePrice ?? p.basePrice;
    const by: Record<string, (x: Card, y: Card) => number> = {
      price_asc: (x, y) => price(x) - price(y),
      price_desc: (x, y) => price(y) - price(x),
      newest: (x, y) => Date.parse(y.createdAt!) - Date.parse(x.createdAt!),
      best_seller_30d: (x, y) => y.sold - x.sold,
    };
    for (const sort of [undefined, ...Object.keys(by)]) {
      const pages = await Promise.all([1, 2, 3].map((n) => page(sf.slug, 'all', { page: n, limit: 4, sort: sort as ProductQuery['sort'] })));
      const expected = sort ? [...want].sort(by[sort]) : want;
      expect(pages.flatMap((r) => r.data.map((p) => p.slug))).toEqual(expected.map((p) => p.slug));
    }
  });

  it('món ẩn, ngừng bán, chưa duyệt, cấm CTV không ra; tổng khớp', async () => {
    const { sf, products, a } = await shop();
    await prisma.storefrontItem.updateMany({ where: { collectionId: a.id, productId: products[1]!.id }, data: { isHidden: true } });
    await prisma.product.update({ where: { id: products[8]!.id }, data: { isActive: false } });
    await prisma.product.update({ where: { id: products[7]!.id }, data: { approvalStatus: 'PENDING_REVIEW' } });
    await prisma.product.update({ where: { id: products[5]!.id }, data: { affiliateBlocked: true } });
    const got = await page(sf.slug, 'all');
    expect(got.data.map((p) => p.slug)).toEqual((await publicItems(sf.slug)).map((p) => p.slug));
    expect(got.meta.total).toBe(5);
  });

  it('combo: hàng gian hàng đối tác không được giảm nên không ra, như trang gian hàng', async () => {
    const { sf, b } = await shop('MERCHANT');
    await prisma.storefrontCollection.update({ where: { id: b.id }, data: { kind: 'COMBO' } });
    expect(await publicItems(sf.slug, b.id)).toHaveLength(0);
    expect((await page(sf.slug, b.id)).meta.total).toBe(0);
  });

  it('gian hàng chưa đăng hoặc bị gỡ, bộ của gian hàng khác, thiếu storefront: rỗng', async () => {
    const one = await shop();
    const two = await shop();
    expect((await page(one.sf.slug, one.a.id)).meta.total).toBe(4);
    expect((await page(one.sf.slug, two.a.id)).meta.total).toBe(0);
    expect((await page(undefined, one.a.id)).meta.total).toBe(0);
    await prisma.storefront.update({ where: { id: one.sf.id }, data: { isPublished: false } });
    await prisma.storefront.update({ where: { id: two.sf.id }, data: { takenDownAt: new Date() } });
    expect((await page(one.sf.slug, 'all')).meta.total).toBe(0);
    expect((await page(two.sf.slug, two.a.id)).meta.total).toBe(0);
  });

  it('gian hàng khu: khu mở thì đủ món dù danh sách chung ẩn khu; khu đóng thì rỗng như trang sản phẩm', async () => {
    const { sf } = await shop('MERCHANT');
    Object.assign(cfg, { 'zones.enabled': true, 'zones.food_enabled': true, 'zones.flower_enabled': true, 'catalog.zone_storefronts': { food: sf.id } });
    expect((await page(sf.slug, 'all')).meta.total).toBe(9);
    cfg['zones.food_enabled'] = false;
    expect((await page(sf.slug, 'all')).meta.total).toBe(0);
    expect(await publicItems(sf.slug)).toHaveLength(0);
  });

  it('gian hàng CTV bày lẫn hàng khu đang đóng: hai đường bỏ cùng những món đó nên trang 2 không lệch', async () => {
    const zone = await shop('MERCHANT');
    const { sf, a } = await shop('CTV');
    await prisma.storefrontItem.create({ data: { collectionId: a.id, productId: zone.products[0]!.id, isPinned: true } });
    Object.assign(cfg, { 'zones.enabled': true, 'zones.flower_enabled': true, 'catalog.zone_storefronts': { food: zone.sf.id } });
    const closed = (await publicItems(sf.slug)).map((p) => p.slug);
    expect(closed).toHaveLength(9);
    expect((await page(sf.slug, 'all')).data.map((p) => p.slug)).toEqual(closed);
    cfg['zones.food_enabled'] = true;
    const open = (await publicItems(sf.slug)).map((p) => p.slug);
    expect(open).toHaveLength(10);
    expect((await page(sf.slug, 'all')).data.map((p) => p.slug)).toEqual(open);
  });

  it('không có `collection` thì `storefront` vẫn là hàng gian hàng sở hữu như trước', async () => {
    const { sf } = await shop('CTV');
    expect((await page(sf.slug, undefined)).meta.total).toBe(0);
  });
});
