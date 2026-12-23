import { PrismaService } from '../../src/prisma/prisma.service';
import { runInClientChannel } from '../../src/common/client-channel';
import { CatalogController } from '../../src/modules/catalog/catalog.controller';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import type { MssFlagsService } from '../../src/modules/integrations/mss/mss-flags';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { deleteItData, randCode, warmPool } from './helpers';

/**
 * GET /products/:slug trả `categoryTrail` (gốc → nhóm sát nhất) trên Postgres thật, qua đúng controller mà khách gọi. Test trang web mock phản hồi API
 * nên từng xanh suốt lúc API không trả danh mục nào; ở đây phản hồi là của chính API, và nhóm trong vệt phải lọc ra lại sản phẩm đó ở GET /products.
 */
describe('GET /products/:slug: categoryTrail (real Postgres)', () => {
  let prisma: PrismaService;
  const tag = randCode(6).toLowerCase();
  const cat = { root: '', leaf: '', other: '', mss: '' };
  const productIds: string[] = [];
  let storefrontId = '';

  const mkProduct = async (suffix: string, categoryIds: string[], extra: { storefrontId?: string } = {}) => {
    const p = await prisma.product.create({
      data: {
        pancakeId: `it-trail-${tag}-${suffix}`,
        brand: 'IT',
        slug: `it-trail-${tag}-${suffix}`,
        name: `IT trail ${tag} ${suffix}`,
        description: 'IT',
        basePrice: 100_000,
        categoryIds,
        variations: { create: { sku: `ITTRAIL-${tag}-${suffix}`, name: 'Hũ', attributes: {}, retailPrice: 100_000, stock: 5 } },
        ...extra,
      },
      select: { id: true, slug: true },
    });
    productIds.push(p.id);
    return p;
  };
  type Detail = Record<string, unknown> & { categoryTrail?: { id: string; name: string }[] };
  const detail = async (svc: CatalogService, slug: string) => JSON.parse(JSON.stringify(await new CatalogController(svc).detail(slug))) as Detail;
  const ids = (d: Detail) => (d.categoryTrail ?? []).map((c) => c.id);
  const listed = async (svc: CatalogService, category: string) => (await svc.list({ page: 1, limit: 50, category })).data.map((x) => x.id);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const mk = async (key: string, parentId: string | null = null) =>
      (await prisma.category.create({ data: { name: `IT ${key} ${tag}`, slug: `it-trail-${key}-${tag}`, parentId } })).id;
    cat.root = await mk('root');
    cat.leaf = await mk('leaf', cat.root);
    cat.other = await mk('other');
    cat.mss = await mk('mss', cat.root);
    storefrontId = (await prisma.storefront.create({ data: { slug: `it-trail-${tag}`, title: 'IT khu', type: 'CTV' } })).id;
  });

  afterAll(async () => {
    await deleteItData(prisma, { productIds });
    await prisma.storefront.deleteMany({ where: { id: storefrontId } });
    await prisma.category.deleteMany({ where: { id: { in: [cat.leaf, cat.mss] } } });
    await prisma.category.deleteMany({ where: { id: { in: [cat.root, cat.other] } } });
    await prisma.$disconnect();
  });

  it('gán cả cha lẫn con, kèm một gốc khác và một id đã xoá: vệt đi tới nhóm sát nhất, chỉ có id, slug và tên, không lộ categoryIds', async () => {
    const p = await mkProduct('deep', ['da-xoa', cat.other, cat.root, cat.leaf]);
    const svc = new CatalogService(prisma);
    const d = await detail(svc, p.slug);
    expect(d.categoryTrail).toEqual([
      { id: cat.root, slug: `it-trail-root-${tag}`, name: `IT root ${tag}` },
      { id: cat.leaf, slug: `it-trail-leaf-${tag}`, name: `IT leaf ${tag}` },
    ]);
    expect(d).not.toHaveProperty('categoryIds');
    for (const id of ids(d)) expect(await listed(svc, id)).toContain(p.id);
  });

  it('chỉ còn id đã xoá, hoặc chưa gán nhóm: phản hồi không có khoá categoryTrail', async () => {
    const gone = await mkProduct('gone', ['da-xoa']);
    const none = await mkProduct('none', []);
    const svc = new CatalogService(prisma);
    expect(await detail(svc, gone.slug)).not.toHaveProperty('categoryTrail');
    expect(await detail(svc, none.slug)).not.toHaveProperty('categoryTrail');
  });

  it('cờ nội dung MSS bật: theo nhóm MSS đã xuất bản như bộ lọc; cờ tắt: theo nhóm Tubu', async () => {
    const p = await mkProduct('mss', [cat.other]);
    await prisma.productMssEnrichment.create({
      data: {
        productId: p.id,
        pancakeProductId: `it-trail-${tag}-mss`,
        state: 'published',
        contentVersion: 1,
        mssUpdatedAt: new Date(),
        sha256: tag,
        categoryOverride: true,
        categoryIds: [cat.mss],
        payload: { v: 1, categoryIds: [cat.mss] },
      },
    });
    const flags = (on: boolean) => ({ isEnabled: async () => on }) as unknown as MssFlagsService;
    const on = new CatalogService(prisma, undefined, flags(true));
    const off = new CatalogService(prisma, undefined, flags(false));
    expect(ids(await detail(on, p.slug))).toEqual([cat.root, cat.mss]);
    expect(await listed(on, cat.mss)).toContain(p.id);
    expect(ids(await detail(off, p.slug))).toEqual([cat.other]);
    expect(await listed(off, cat.other)).toContain(p.id);
  });

  it('món của gian hàng khu mà danh sách chung đang ẩn: không có vệt, vì trang nhóm hàng không có món này', async () => {
    const p = await mkProduct('khu', [cat.leaf], { storefrontId });
    const values = (on: boolean): Record<string, unknown> => ({
      'zones.enabled': on,
      'zones.food_enabled': true,
      'zones.flower_enabled': true,
      'catalog.zone_storefronts': { food: storefrontId },
    });
    const cfg = (on: boolean) => ({ get: async (key: string, fallback: unknown) => values(on)[key] ?? fallback }) as unknown as SystemConfigService;
    const hidden = new CatalogService(prisma, cfg(true));
    expect(await listed(hidden, cat.leaf)).not.toContain(p.id);
    expect(await detail(hidden, p.slug)).not.toHaveProperty('categoryTrail');
    const shown = new CatalogService(prisma, cfg(false));
    expect(await listed(shown, cat.leaf)).toContain(p.id);
    expect(ids(await detail(shown, p.slug))).toEqual([cat.root, cat.leaf]);
  });

  it('Mini App nhận cùng vệt với web', async () => {
    const p = await mkProduct('mini', [cat.leaf]);
    const svc = new CatalogService(prisma);
    const mini = await runInClientChannel({ miniapp: true, hideRestricted: true }, () => detail(svc, p.slug));
    expect(ids(mini)).toEqual([cat.root, cat.leaf]);
  });

  it('cây danh mục đọc một lần cho nhiều trang và cho bộ lọc; bỏ cây đã nhớ (admin đổi nhóm) thì service tính vệt theo cây mới', async () => {
    const a = await mkProduct('qa', [cat.leaf]);
    const b = await mkProduct('qb', [cat.other]);
    const reads = jest.spyOn(prisma.category, 'findMany');
    try {
      const svc = new CatalogService(prisma);
      await detail(svc, a.slug);
      await detail(svc, b.slug);
      await svc.list({ page: 1, limit: 5, category: cat.root });
      expect(reads).toHaveBeenCalledTimes(1);
      await prisma.category.update({ where: { id: cat.leaf }, data: { name: `IT doi ten ${tag}` } });
      svc.invalidateCategoryCache();
      expect((await detail(svc, a.slug)).categoryTrail?.at(-1)?.name).toBe(`IT doi ten ${tag}`);
    } finally {
      reads.mockRestore();
    }
  });
});
