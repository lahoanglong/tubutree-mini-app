import { PrismaClient } from '@prisma/client';
import { writeImportedArticle } from '../../src/modules/articles/blog-import.write';

/** Ghi bài chuyển từ blog trên Postgres THẬT: admin đăng hoặc sửa bài giữa lúc script đang chạy thì bản của admin phải còn nguyên. */
describe('writeImportedArticle (real Postgres)', () => {
  const prisma = new PrismaClient();
  const slug = 'biw-bai';
  const draft = (bodyHtml: string) => ({
    title: 'Bài',
    description: 'mô tả',
    coverImage: null,
    coverAlt: null,
    bodyHtml,
    productIds: [],
    status: 'DRAFT' as const,
    publishedAt: null,
    contentUpdatedAt: new Date(),
    updatedById: null,
  });
  const read = () => prisma.article.findUniqueOrThrow({ where: { slug } });
  const clean = () => prisma.article.deleteMany({ where: { slug } });

  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await prisma.$disconnect();
  });

  it('chưa có bài thì tạo; chạy lại thì cập nhật đúng bài đó', async () => {
    await writeImportedArticle(prisma, slug, undefined, draft('<p>1</p>'));
    await writeImportedArticle(prisma, slug, await read(), draft('<p>2</p>'));
    expect(await prisma.article.count({ where: { slug } })).toBe(1);
    expect((await read()).bodyHtml).toBe('<p>2</p>');
  });

  it('admin đăng bài sau khi script đọc: không ghi, bài vẫn đăng', async () => {
    await writeImportedArticle(prisma, slug, undefined, draft('<p>1</p>'));
    const prior = await read();
    await prisma.article.update({ where: { slug }, data: { status: 'PUBLISHED', publishedAt: new Date(), bodyHtml: '<p>admin</p>' } });
    await expect(writeImportedArticle(prisma, slug, prior, draft('<p>2</p>'))).rejects.toThrow('vừa đổi');
    expect(await read()).toMatchObject({ status: 'PUBLISHED', bodyHtml: '<p>admin</p>' });
  });

  it('bài được tạo sau khi script đọc: không ghi đè', async () => {
    await writeImportedArticle(prisma, slug, undefined, draft('<p>admin</p>'));
    await expect(writeImportedArticle(prisma, slug, undefined, draft('<p>2</p>'))).rejects.toThrow('vừa đổi');
    expect((await read()).bodyHtml).toBe('<p>admin</p>');
  });
});
