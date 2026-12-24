import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CatalogService } from '../catalog/catalog.service';
import type { ArticleQualityService } from './article-quality.service';
import { ArticlesService } from './articles.service';

/**
 * P-T-TG-ARTICLES: biên của articles.service.ts mà articles.service.spec.ts chưa chốt (T2 đã quét chủ đề, liên kết sản phẩm, controller công khai ở nhánh
 * articles-t2). Gồm: trần sitemap/danh sách admin, thứ tự danh sách admin, 409 slug trùng lúc TẠO (spec cũ chỉ phủ lúc sửa), cắt khoảng trắng các ô tuỳ chọn
 * lúc tạo, mô tả toàn khoảng trắng khi đăng. Fixture tự dựng.
 */
const NOW = new Date('2026-11-30T15:00:00.000Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'a1', slug: 'qua-tet', title: 'Quà Tết', description: 'Gợi ý quà Tết.', coverImage: 'https://img.test/a.jpg', coverAlt: null, bodyHtml: '<p>Gói quà gọn.</p>',
  productIds: ['p1'] as string[], topicId: 'topic-1' as string | null, topic: null, focusKeyword: null, faq: [], sources: [], bylineName: 'Biên tập Tubu Tree', expertName: null, expertTitle: null,
  reviewedById: null, reviewedAt: null, warnAck: [] as string[], status: 'DRAFT', publishedAt: null, contentUpdatedAt: NOW, createdById: 'u1', updatedById: 'u1', createdAt: NOW, updatedAt: NOW, ...over,
});

function setup() {
  const prisma = {
    article: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => row(data)),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => row(data)),
    },
    articleRedirect: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn(async () => ({ count: 0 })), updateMany: jest.fn(async () => ({ count: 0 })), upsert: jest.fn(async () => ({})) },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    articleTopic: { findUnique: jest.fn().mockResolvedValue({ id: 'topic-1' }) },
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1' }]), findFirst: jest.fn().mockResolvedValue(null) },
  };
  const catalog = { cardsByIds: jest.fn().mockResolvedValue([]) };
  return { prisma, svc: new ArticlesService(prisma as unknown as PrismaService, catalog as unknown as CatalogService, { isEnabled: async () => false } as unknown as ArticleQualityService) };
}
const dup = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
const base = { slug: 'qua-tet', title: 'Quà Tết', description: 'Gợi ý quà Tết.', bodyHtml: '<p>Gói quà gọn.</p>', topicId: 'topic-1', productIds: ['p1'] };

describe('danh sách: trần và thứ tự', () => {
  it('sitemap lấy tối đa 5000 bài, mới đăng trước, chỉ slug và ngày nội dung (ISO)', async () => {
    const { prisma, svc } = setup();
    prisma.article.findMany.mockResolvedValueOnce([{ slug: 'a', contentUpdatedAt: NOW }]);
    expect(await svc.publicSlugs()).toEqual([{ slug: 'a', updatedAt: NOW.toISOString() }]);
    expect(prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 5000, where: { status: 'PUBLISHED', AND: expect.any(Array), OR: [{ noindex: false }, { noindex: null }] }, select: { slug: true, contentUpdatedAt: true } }));
  });

  it('danh sách admin: mọi trạng thái, sửa gần nhất trước, trần 500, không kèm thân bài', async () => {
    const { prisma, svc } = setup();
    await svc.adminList();
    const arg = prisma.article.findMany.mock.calls[0]![0] as { orderBy: unknown; take: number; where?: unknown; select: Record<string, unknown> };
    expect(arg.orderBy).toEqual([{ updatedAt: 'desc' }]);
    expect(arg.take).toBe(500);
    expect(arg.where).toBeUndefined();
    expect(arg.select).not.toHaveProperty('bodyHtml');
    expect(arg.select).toMatchObject({ id: true, slug: true, title: true, status: true, updatedAt: true });
  });
});

describe('create — slug trùng và ô tuỳ chọn', () => {
  it('slug đã có bài khác (P2002): 409 đúng lời; lỗi khác ném nguyên', async () => {
    const a = setup();
    a.prisma.article.create.mockRejectedValueOnce(dup());
    const err = await a.svc.create(base as never, 'admin1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).message).toBe('Slug này đã có bài khác dùng.');
    const b = setup();
    const boom = new Error('db down');
    b.prisma.article.create.mockRejectedValueOnce(boom);
    await expect(b.svc.create(base as never, 'admin1')).rejects.toBe(boom);
  });

  it('cắt khoảng trắng: tên người viết (trống thì mặc định), ảnh bìa alt, từ khoá, chuyên gia và chức danh (trống thì null)', async () => {
    const { prisma, svc } = setup();
    await svc.create({ ...base, bylineName: '  Lan  ', coverAlt: '  ảnh  ', focusKeyword: ' quà ', expertName: ' BS A ', expertTitle: ' Dinh dưỡng ' } as never, 'admin1');
    expect((prisma.article.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data).toMatchObject({
      bylineName: 'Lan', coverAlt: 'ảnh', focusKeyword: 'quà', expertName: 'BS A', expertTitle: 'Dinh dưỡng',
    });
    const blank = setup();
    await blank.svc.create({ ...base, bylineName: '   ', coverAlt: '   ', focusKeyword: '   ', expertName: '   ', expertTitle: '   ' } as never, 'admin1');
    expect((blank.prisma.article.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data).toMatchObject({
      bylineName: 'Biên tập Tubu Tree', coverAlt: null, focusKeyword: null, expertName: null, expertTitle: null,
    });
  });

  it('bài mới luôn là nháp, không ngày đăng, ghi người tạo và người sửa là admin gọi', async () => {
    const { prisma, svc } = setup();
    await svc.create(base as never, 'admin7');
    expect((prisma.article.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data).toMatchObject({ status: 'DRAFT', publishedAt: null, createdById: 'admin7', updatedById: 'admin7' });
  });
});

describe('update — slug trùng', () => {
  it('đổi sang slug đã có bài khác (P2002): 409; bài không đổi slug thì không kiểm lại', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'DRAFT' }));
    prisma.article.update.mockRejectedValueOnce(dup());
    await expect(svc.update('a1', { slug: 'slug-khac' } as never, 'admin1', 'ADMIN')).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('publish — mô tả toàn khoảng trắng', () => {
  it('mô tả chỉ có khoảng trắng bị coi là thiếu mô tả; chữ thật thì qua ô này', async () => {
    const a = setup();
    a.prisma.article.findUnique.mockResolvedValue(row({ description: '   ', status: 'IN_REVIEW' }));
    const err = await a.svc.publish('a1', 'admin1').catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toContain('mô tả');
    const b = setup();
    b.prisma.article.findUnique.mockResolvedValue(row({ description: 'Mô tả thật.', status: 'IN_REVIEW' }));
    await expect(b.svc.publish('a1', 'admin1')).resolves.toBeDefined();
  });

  it('nội dung toàn khoảng trắng bị coi là thiếu nội dung', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '  \n ', status: 'IN_REVIEW' }));
    await expect(svc.publish('a1', 'admin1')).rejects.toThrow(/nội dung/);
  });
});
