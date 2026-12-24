import { PrismaClient } from '@prisma/client';
import { ArticlesService } from '../../src/modules/articles/articles.service';

/**
 * "Bài liên quan" của trang bài trên Postgres THẬT: chỉ bài đạt điểm, đúng thứ tự, bài nháp không lọt, và số câu SQL mỗi lượt xem có trần.
 * Dòng tạo ra mang tiền tố `ars-` và được dọn sau.
 */
describe('ArticlesService.getPublished: bài liên quan (real Postgres)', () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  const sql: string[] = [];
  prisma.$on('query', (e) => sql.push(e.query));
  const svc = new ArticlesService(prisma as never, { cardsByIds: async () => [], list: async () => ({ data: [] }) } as never);

  const clean = async () => {
    await prisma.article.deleteMany({ where: { slug: { startsWith: 'ars-' } } });
    await prisma.articleTopic.deleteMany({ where: { slug: { startsWith: 'ars-' } } });
  };
  const article = (slug: string, title: string, day: number, over: Record<string, unknown> = {}) =>
    prisma.article.create({
      data: { slug: `ars-${slug}`, title, description: 'mô tả', bodyHtml: '<p>x</p>', status: 'PUBLISHED', publishedAt: new Date(Date.UTC(2026, 10, day)), ...over } as never,
    });
  const related = async (slug: string) => (await svc.getPublished(`ars-${slug}`)).related.map((r) => r.slug);

  beforeAll(async () => {
    await clean();
    const gift = await prisma.articleTopic.create({ data: { slug: 'ars-qua-bieu', name: 'Quà biếu', intro: 'x' } });
    const home = await prisma.articleTopic.create({ data: { slug: 'ars-nha-sach', name: 'Nhà sạch', intro: 'x' } });
    await article('qua-bo-me', 'Quà Tết cho bố mẹ', 1, { topicId: gift.id, productIds: ['ars-p1', 'ars-p2'] });
    await article('qua-ca-phe', 'Quà Tết cà phê', 2, { topicId: gift.id });
    await article('banh-mam', 'Bánh mâm hạt', 3, { productIds: ['ars-p1', 'ars-p2'] });
    await article('qua-nhap', 'Quà Tết cho bé', 4, { topicId: gift.id, status: 'DRAFT', publishedAt: null });
    await article('nuot-nham', 'Nuốt nhầm nước rửa chén', 5, { topicId: gift.id, productIds: ['ars-p1', 'ars-p2'] });
    await article('thong-gio', 'Thông gió khi dọn nhà', 6, { topicId: home.id });
    await article('le-loi', 'Chăm cây trong phòng', 7);
  });
  afterAll(async () => {
    await clean();
    await prisma.$disconnect();
  });

  it('bài quà: bài cùng chủ đề và chung cụm từ trước, bài chung hai sản phẩm sau; không có bài nháp, bài tai nạn, bài lạ', async () => {
    expect(await related('qua-bo-me')).toEqual(['ars-qua-ca-phe', 'ars-banh-mam']);
  });

  it('không có bài gần nghĩa: rỗng', async () => {
    expect(await related('le-loi')).toEqual([]);
  });

  it('nhiều nhất 5 câu SQL mỗi lượt xem (bài và chủ đề, ứng viên, bài được chọn và chủ đề của chúng)', async () => {
    sql.length = 0;
    await related('qua-bo-me');
    expect(sql.length).toBeLessThanOrEqual(5);
  });
});
