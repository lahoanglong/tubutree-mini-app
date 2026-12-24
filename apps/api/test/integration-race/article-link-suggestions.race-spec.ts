import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ArticlesService } from '../../src/modules/articles/articles.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';

/**
 * Gợi ý liên kết trên Postgres THẬT: các bộ lọc bài nháp, chủ đề tắt, hết hàng, giá lỗi, ngừng bán chạy đúng ở DB; gọi xong bài không đổi.
 * Dòng tạo ra mang tiền tố `als-` và được dọn sau.
 */
describe('ArticlesService.linkSuggestions (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: ArticlesService;

  const clean = async () => {
    await prisma.article.deleteMany({ where: { OR: [{ slug: { startsWith: 'als-' } }, { id: 'als-caffeine' }] } });
    await prisma.articleTopic.deleteMany({ where: { slug: { startsWith: 'als-' } } });
    await prisma.product.deleteMany({ where: { id: { startsWith: 'als-' } } });
  };
  const product = (id: string, name: string, over: Record<string, unknown> = {}, variation: Record<string, unknown> = {}) =>
    prisma.product.create({
      data: {
        id: `als-${id}`,
        pancakeId: `als-${id}`,
        slug: `als-${id}`,
        brand: 'Zuvex',
        name,
        description: 'd',
        basePrice: 90000,
        isActive: true,
        approvalStatus: 'APPROVED',
        soldExternal: 900000,
        ...over,
        variations: { create: { sku: `als-${id}`, name: 'Gói', attributes: {}, retailPrice: 90000, stock: 5, isActive: true, ...variation } },
      } as never,
    });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    svc = new ArticlesService(prisma as never, new CatalogService(prisma), { isEnabled: async () => false } as never);
    await clean();
    const on = await prisma.articleTopic.create({ data: { slug: 'als-bat', name: 'Quắn tròn', intro: 'i', isActive: true } });
    const off = await prisma.articleTopic.create({ data: { slug: 'als-tat', name: 'Loằng ngoằng', intro: 'i', isActive: false } });
    const article = (slug: string, focusKeyword: string, over: Record<string, unknown> = {}) =>
      prisma.article.create({
        data: { slug: `als-${slug}`, title: `Bài ${slug}`, description: 'd', focusKeyword, bodyHtml: '<p>x</p>', status: 'PUBLISHED', publishedAt: new Date(), topicId: on.id, ...over } as never,
      });
    await article('dang', 'vỏ quýt khô');
    await article('nhap', 'lá sả tươi', { status: 'DRAFT', publishedAt: null });
    await article('chu-de-tat', 'hạt é ngâm', { topicId: off.id });
    await product('con', 'Bột nghệ Zuvex 500g');
    await product('het', 'Bột gừng Zuvex 500g', {}, { stock: 0 });
    await product('an', 'Bột quế Zuvex 500g', { isActive: false });
    await product('gia-loi', 'Bột riềng Zuvex 500g', {}, { retailPrice: 0 });
    await prisma.article.create({
      data: {
        id: 'als-bai',
        slug: 'als-bai',
        title: 'Bài đang soạn',
        description: 'd',
        status: 'DRAFT',
        bodyHtml: '<p>Phơi vỏ quýt khô, lá sả tươi, hạt é ngâm.</p><p>Trộn bột nghệ, bột gừng, bột quế, bột riềng.</p><p>Quắn tròn hay loằng ngoằng.</p>',
      },
    });
  }, 60000);

  afterAll(async () => {
    if (prisma) await clean();
    await moduleRef?.close();
  });

  it('chỉ gợi ý bài đã đăng, chủ đề đang bật, sản phẩm công khai còn hàng có giá thật; bài không bị ghi', async () => {
    const before = await prisma.article.findUniqueOrThrow({ where: { id: 'als-bai' } });
    const out = await svc.linkSuggestions('als-bai');
    expect(out.map((s) => s.href).sort()).toEqual(['/cam-nang/als-chu-de-tat', '/cam-nang/als-dang', '/cam-nang/chu-de/als-bat', '/san-pham/als-con']);
    expect(await prisma.article.findUniqueOrThrow({ where: { id: 'als-bai' } })).toEqual(before);
  });

  it('bài có chỗ chọn tay tới nhóm hàng: hiện khi nhóm còn món bán, hết hàng thì bỏ qua', async () => {
    const slug = 'caffeine-moi-ngay-bao-nhieu-la-vua-moc-cua-efsa';
    const bodyHtml = '<p>Một gói cà phê hòa tan hay một ly pha sẵn có thể chứa lượng caffeine khác nhau.</p>';
    await prisma.article.create({ data: { id: 'als-caffeine', slug, title: 'Caffeine', description: 'd', status: 'DRAFT', bodyHtml } });
    await product('ly', 'Gạo rang Zuvex 500g', { categoryIds: ['cat-coffee'] });
    // Migration nạp sẵn vài món cà phê: ẩn tạm để nhóm chỉ còn món của ca này.
    const seeded = await prisma.product.findMany({ where: { categoryIds: { has: 'cat-coffee' }, id: { not: 'als-ly' }, isActive: true }, select: { id: true } });
    const setSeeded = (isActive: boolean) => prisma.product.updateMany({ where: { id: { in: seeded.map((p) => p.id) } }, data: { isActive } });
    const hrefs = async () => (await svc.linkSuggestions('als-caffeine')).map((s) => s.href);
    await setSeeded(false);
    try {
      expect(await hrefs()).toContain('/san-pham?category=cat-coffee');
      await prisma.productVariation.updateMany({ where: { productId: 'als-ly' }, data: { stock: 0 } });
      expect(await hrefs()).not.toContain('/san-pham?category=cat-coffee');
    } finally {
      await setSeeded(true);
    }
  });
});
