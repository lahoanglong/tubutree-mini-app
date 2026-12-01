import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CatalogService } from '../catalog/catalog.service';
import { ArticlesService, assertArticleSlug, normalizeCover, normalizeProductIds } from './articles.service';

const NOW = new Date('2026-11-30T15:00:00.000Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  slug: 'qua-tet-cho-bo-me',
  title: 'Quà Tết cho bố mẹ',
  description: 'Gợi ý quà Tết.',
  coverImage: 'https://img.test/a.jpg',
  coverAlt: null,
  bodyHtml: '<p>Gói quà gọn.</p>',
  productIds: [] as string[],
  status: 'DRAFT',
  publishedAt: null as Date | null,
  contentUpdatedAt: NOW,
  createdById: 'u1',
  updatedById: 'u1',
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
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
    product: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const catalog = { cardsByIds: jest.fn().mockResolvedValue([]) };
  const svc = new ArticlesService(prisma as unknown as PrismaService, catalog as unknown as CatalogService);
  return { prisma, catalog, svc };
}

const base = { slug: 'qua-tet-cho-bo-me', title: 'Quà Tết cho bố mẹ', description: 'Gợi ý quà Tết.', bodyHtml: '<p>Gói quà gọn.</p>' };

describe('ArticlesService công khai', () => {
  it('danh sách và sitemap chỉ đọc bài PUBLISHED, mới đăng trước', async () => {
    const { prisma, svc } = setup();
    prisma.article.findMany.mockResolvedValue([row({ status: 'PUBLISHED', publishedAt: NOW })]);
    prisma.article.count.mockResolvedValue(1);
    const page = await svc.listPublished(2, 12);
    expect(prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'PUBLISHED' }, skip: 12, take: 12, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }] }));
    expect(page.meta).toEqual({ page: 2, limit: 12, total: 1 });
    expect(page.data[0]).toEqual({
      slug: 'qua-tet-cho-bo-me',
      title: 'Quà Tết cho bố mẹ',
      description: 'Gợi ý quà Tết.',
      coverImage: 'https://img.test/a.jpg',
      coverAlt: null,
      publishedAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    await svc.publicSlugs();
    expect(prisma.article.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { status: 'PUBLISHED' } }));
  });

  it('bài nháp hay không có: 404', async () => {
    const { prisma, svc } = setup();
    await expect(svc.getPublished('nhap')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.article.findFirst).toHaveBeenCalledWith({ where: { slug: 'nhap', status: 'PUBLISHED' } });
  });

  it('bài đã đăng kèm thẻ sản phẩm (tối đa 4, qua cardsByIds lọc hàng ngừng bán) và 3 bài khác', async () => {
    const { prisma, catalog, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW, productIds: ['p1', 'p2', 'p3', 'p4', 'p5'] }));
    catalog.cardsByIds.mockResolvedValue([{ id: 'p1' }]);
    const a = await svc.getPublished('qua-tet-cho-bo-me');
    expect(catalog.cardsByIds).toHaveBeenCalledWith(['p1', 'p2', 'p3', 'p4']);
    expect(a.products).toEqual([{ id: 'p1' }]);
    expect(a.bodyHtml).toBe('<p>Gói quà gọn.</p>');
    expect(prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'PUBLISHED', id: { not: 'a1' } }, take: 3 }));
  });
});

describe('ArticlesService admin', () => {
  it('lưu thân bài đã làm sạch; nháp không có ngày đăng', async () => {
    const { prisma, svc } = setup();
    await svc.create({ ...base, bodyHtml: '<p onclick="x()">Chào<script>alert(1)</script></p>' }, 'u1');
    const data = prisma.article.create.mock.calls[0]![0].data;
    expect(data.bodyHtml).toBe('<p>Chào</p>');
    expect(data.status).toBe('DRAFT');
    expect(data.publishedAt).toBeNull();
    expect(data.createdById).toBe('u1');
  });

  it('đăng bài có câu bị chặn: 400 nêu đúng câu; lưu nháp cùng nội dung thì được', async () => {
    const { prisma, svc } = setup();
    const bad = { ...base, bodyHtml: '<p>Gói quà gọn. Hãy hỏi bác sĩ trước khi chọn.</p>' };
    await expect(svc.create({ ...bad, status: 'PUBLISHED' }, 'u1')).rejects.toThrow(/Nội dung: "Hãy hỏi bác sĩ trước khi chọn\."/);
    expect(prisma.article.create).not.toHaveBeenCalled();
    await svc.create(bad, 'u1');
    expect(prisma.article.create).toHaveBeenCalledTimes(1);
  });

  it('đăng lần đầu đặt ngày đăng và ngày sửa bằng nhau; sửa sau giữ nguyên ngày đăng, chỉ đổi ngày sửa khi nội dung đổi', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row());
    await svc.update('a1', { status: 'PUBLISHED' }, 'u2');
    let data = prisma.article.update.mock.calls[0]![0].data;
    expect(data.publishedAt).toBeInstanceOf(Date);
    expect(data.contentUpdatedAt).toBe(data.publishedAt);

    const first = new Date('2026-11-01T00:00:00.000Z');
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: first }));
    await svc.update('a1', { status: 'PUBLISHED' }, 'u2');
    data = prisma.article.update.mock.calls[1]![0].data;
    expect(data.publishedAt).toBe(first);
    expect(data.contentUpdatedAt).toBeUndefined();

    await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2');
    data = prisma.article.update.mock.calls[2]![0].data;
    expect(data.publishedAt).toBe(first);
    expect(data.contentUpdatedAt).toBeInstanceOf(Date);
  });

  it('sửa bài đang đăng mà thêm câu bị chặn: 400, không ghi', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW }));
    await expect(svc.update('a1', { title: 'Quà Tết tốt nhất' }, 'u2')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('sản phẩm gắn kèm phải có thật; slug trùng thành 409', async () => {
    const { prisma, svc } = setup();
    prisma.product.findMany.mockResolvedValue([{ id: 'p1' }]);
    await expect(svc.create({ ...base, productIds: ['p1', 'p9'] }, 'u1')).rejects.toThrow('Không tìm thấy sản phẩm: p9');
    prisma.article.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(svc.create(base, 'u1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('sửa bài không có: 404', async () => {
    const { svc } = setup();
    await expect(svc.update('x', { title: 'a' }, 'u1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('luật nhập liệu', () => {
  it('slug: chữ thường không dấu, số, gạch nối; chặn slug trùng đường dẫn API', () => {
    expect(assertArticleSlug('qua-tet-2027')).toBe('qua-tet-2027');
    for (const bad of ['Qua-Tet', 'quà-tết', 'a--b', '-a', 'a b', 'public-slugs']) expect(() => assertArticleSlug(bad)).toThrow(BadRequestException);
  });

  it('ảnh đại diện: chỉ http(s), rỗng là bỏ ảnh', () => {
    expect(normalizeCover('https://img.test/a.jpg')).toBe('https://img.test/a.jpg');
    expect(normalizeCover('')).toBeNull();
    expect(normalizeCover(null)).toBeNull();
    for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AA', '/anh.jpg']) expect(() => normalizeCover(bad)).toThrow(BadRequestException);
  });

  it('sản phẩm: bỏ trùng, giữ thứ tự, tối đa 4', () => {
    expect(normalizeProductIds(['a', 'b', 'a', ' c ', '', 'd', 'e'])).toEqual(['a', 'b', 'c', 'd']);
  });
});
