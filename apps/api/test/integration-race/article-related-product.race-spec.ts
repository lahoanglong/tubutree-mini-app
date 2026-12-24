import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ArticlesService } from '../../src/modules/articles/articles.service';

/**
 * "Cẩm nang liên quan" của trang sản phẩm trên Postgres THẬT (tubu-w123): bài gắn rõ trước, bài chỉ nhắc bằng liên kết sau, slug dài hơn cùng tiền tố bị loại,
 * bài NHÁP không bao giờ lọt. Dòng tạo ra mang tiền tố `arp-` và được dọn sau.
 */
describe('ArticlesService.relatedForProduct (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: ArticlesService;

  const article = (slug: string, over: Record<string, unknown>) =>
    prisma.article.create({
      data: { slug: `arp-${slug}`, title: `Bài ${slug}`, description: 'mô tả', bodyHtml: '<p>không link</p>', status: 'PUBLISHED', publishedAt: new Date(), ...over } as never,
    });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    svc = new ArticlesService(prisma as never, {} as never, {} as never);
    await prisma.article.deleteMany({ where: { slug: { startsWith: 'arp-' } } });
    await prisma.product.deleteMany({ where: { id: { startsWith: 'arp' } } });
    await prisma.product.create({ data: { id: 'arp-p1', pancakeId: 'arp-1', brand: 'X', slug: 'arp-nuoc-rua-chen', name: 'Nước rửa chén', description: 'd', basePrice: 100000, isActive: true, approvalStatus: 'APPROVED' } as never });
    await article('gan-ro', { productIds: ['arp-p1'], publishedAt: new Date('2026-11-01') });
    await article('nhac-link', { bodyHtml: '<p><a href="/san-pham/arp-nuoc-rua-chen?ref=A">xem</a></p>', publishedAt: new Date('2026-12-01') });
    await article('slug-dai', { bodyHtml: '<p><a href="/san-pham/arp-nuoc-rua-chen-fuwa3e">xem</a></p>', publishedAt: new Date('2026-12-02') });
    await article('nhap-gan', { productIds: ['arp-p1'], status: 'DRAFT', publishedAt: null });
    await article('nhap-link', { bodyHtml: '<p><a href="/san-pham/arp-nuoc-rua-chen">xem</a></p>', status: 'DRAFT', publishedAt: null });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.article.deleteMany({ where: { slug: { startsWith: 'arp-' } } });
      await prisma.product.deleteMany({ where: { id: { startsWith: 'arp' } } });
    }
    await moduleRef?.close();
  });

  it('gắn rõ trước, nhắc bằng liên kết sau; loại slug dài hơn và mọi bài nháp', async () => {
    const out = await svc.relatedForProduct('arp-nuoc-rua-chen');
    expect(out.map((a) => a.slug)).toEqual(['arp-gan-ro', 'arp-nhac-link']);
  });

  it('sản phẩm không công khai: rỗng', async () => {
    expect(await svc.relatedForProduct('arp-khong-co')).toEqual([]);
  });
});
