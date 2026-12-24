import type { Prisma, PrismaClient } from '@prisma/client';

type ImportedData = Omit<Prisma.ArticleUncheckedCreateInput, 'slug' | 'createdById'>;

/**
 * Ghi một bài chuyển từ blog. `prior` là bài cùng slug lúc script đọc DB (undefined = chưa có). Từ lúc đọc tới lúc ghi có thể mất nhiều phút (kiểm ảnh
 * từng bài), nên chỉ ghi khi bài chưa đổi: admin vừa đăng hoặc sửa thì bản của admin thắng.
 */
export async function writeImportedArticle(prisma: PrismaClient, slug: string, prior: { updatedAt: Date } | undefined, data: ImportedData): Promise<void> {
  const { count } = prior
    ? await prisma.article.updateMany({ where: { slug, updatedAt: prior.updatedAt }, data })
    : await prisma.article.createMany({ data: [{ slug, ...data, createdById: null }], skipDuplicates: true });
  if (count === 0) throw new Error('bài vừa đổi trên Web Admin trong lúc script chạy, không ghi đè. Chạy lại để xem bản mới');
}
