import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CatalogService } from '../catalog/catalog.service';
import type { ArticleQualityService } from './article-quality.service';
import { ArticlesService, assertArticleSlug, normalizeCover, normalizeFaq, normalizeProductIds, normalizeSources } from './articles.service';

const NOW = new Date('2026-11-30T15:00:00.000Z');
const TOPIC = { slug: 'me-va-be', name: 'Mẹ & bé', isActive: true };
/** Điều kiện công khai: đã đăng và giờ hẹn (nếu có) đã tới. */
const LIVE = { status: 'PUBLISHED', AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: expect.any(Date) } }] }] };
const row = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  slug: 'qua-tet-cho-bo-me',
  title: 'Quà Tết cho bố mẹ',
  description: 'Gợi ý quà Tết.',
  coverImage: 'https://img.test/a.jpg',
  coverAlt: null,
  bodyHtml: '<p>Gói quà gọn.</p>',
  productIds: ['p1'] as string[],
  topicId: 'topic-me-va-be' as string | null,
  topic: TOPIC as typeof TOPIC | null,
  focusKeyword: null as string | null,
  faq: [] as unknown,
  sources: [] as unknown,
  bylineName: 'Biên tập Tubu Tree',
  expertName: null as string | null,
  expertTitle: null as string | null,
  reviewedById: null as string | null,
  reviewedAt: null as Date | null,
  warnAck: [] as string[],
  status: 'DRAFT',
  publishedAt: null as Date | null,
  scheduledAt: null as Date | null,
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
      update: jest.fn(async ({ data }: { data: Record<string, unknown>; where?: unknown }) => row(data)),
    },
    articleRedirect: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn(async () => ({ count: 0 })), updateMany: jest.fn(async () => ({ count: 0 })), upsert: jest.fn(async () => ({})) },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    articleTopic: { findUnique: jest.fn().mockResolvedValue({ id: 'topic-me-va-be' }) },
    product: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
  };
  const catalog = { cardsByIds: jest.fn().mockResolvedValue([]), list: jest.fn().mockResolvedValue({ data: [] }) };
  const svc = new ArticlesService(prisma as unknown as PrismaService, catalog as unknown as CatalogService, { isEnabled: async () => false } as unknown as ArticleQualityService);
  return { prisma, catalog, svc };
}

const base = { slug: 'qua-tet-cho-bo-me', title: 'Quà Tết cho bố mẹ', description: 'Gợi ý quà Tết.', bodyHtml: '<p>Gói quà gọn.</p>' };

describe('linkSuggestions: gợi ý liên kết trong thân bài (chỉ đọc)', () => {
  function linkSetup(body: string) {
    const s = setup();
    const cur = row({ bodyHtml: body, productIds: ['p-chai'] });
    s.prisma.article.findUnique.mockResolvedValue({ ...cur, topic: { slug: 'me-va-be' } });
    s.prisma.article.findMany.mockResolvedValue([{ slug: 'nam-moc', title: 'Nấm mốc trong nhà', focusKeyword: 'nấm mốc', bodyHtml: '<p>x</p>', topic: null }]);
    const products = [
      { id: 'p-chai', slug: 'chai', name: 'Nước rửa chén Fuwa3e 500ml', brand: 'Fuwa3e', soldExternal: 1, soldApp: 1 },
      { id: 'p-sieu', slug: 'sieu', name: 'Nước rửa chén Fuwa3e 1L', brand: 'Fuwa3e', soldExternal: 99, soldApp: 1 },
      { id: 'p-het', slug: 'het', name: 'Nước lau sàn Fuwa3e 1L', brand: 'Fuwa3e', soldExternal: 5, soldApp: 0 },
    ];
    s.prisma.product.findMany.mockImplementation((async (a: { where?: unknown }) => (a.where ? products.slice(0, 2).map((p) => ({ id: p.id })) : products)) as never);
    const topicMany = jest.fn().mockResolvedValue([{ slug: 'song-xanh', name: 'Sống xanh' }]);
    Object.assign(s.prisma.articleTopic, { findMany: topicMany });
    Object.assign(s.catalog, { generalShelfWhere: jest.fn().mockResolvedValue({ OR: [{ storefrontId: null }, { storefrontId: { notIn: ['sf-hoa'] } }] }) });
    return { ...s, topicMany };
  }

  it('gộp bài đã đăng, chủ đề đang bật và sản phẩm còn hàng; món gắn kèm được ưu tiên; không ghi gì', async () => {
    const { svc, prisma, topicMany } = linkSetup('<p>Lau nấm mốc bằng nước rửa chén, đừng dùng nước lau sàn. Sống xanh hơn.</p>');
    const out = await svc.linkSuggestions('a1');
    expect(out.map((s) => s.href)).toEqual(['/cam-nang/nam-moc', '/san-pham/chai', '/cam-nang/chu-de/song-xanh']);
    expect(prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ...LIVE, id: { not: 'a1' } }, take: expect.any(Number) }));
    expect(topicMany).toHaveBeenCalledWith(expect.objectContaining({ where: { isActive: true, articles: { some: LIVE } } }));
    expect(prisma.article.update).not.toHaveBeenCalled();
    expect(prisma.article.create).not.toHaveBeenCalled();
  });

  it('sản phẩm phải công khai, có phân loại còn tồn, không thuộc nhóm Mini App ẩn và không thuộc khu đang ẩn', async () => {
    const { svc, prisma } = linkSetup('<p>x</p>');
    await svc.linkSuggestions('a1');
    const call = (prisma.product.findMany.mock.calls as unknown as [{ where?: { AND: unknown[] }; take: number }][]).map((c) => c[0]).find((a) => a.where)!;
    expect(call.where!.AND).toEqual([
      expect.objectContaining({ isActive: true, approvalStatus: 'APPROVED', variations: { some: expect.objectContaining({ isActive: true, stock: { gt: 0 } }) } }),
      { NOT: expect.anything() },
      { OR: [{ storefrontId: null }, { storefrontId: { notIn: ['sf-hoa'] } }] },
    ]);
  });

  it('bài đã đổi slug: chỗ chọn tay và luật cấm vẫn theo slug cũ', async () => {
    const { svc, prisma } = linkSetup('');
    const bodyHtml = '<p>Loại nước giặt cho bé ít cặn.</p><p>Cất nước giặt đóng nắp kín, ở nơi bé không với tới, kể cả loại dành cho bé.</p>';
    prisma.article.findUnique.mockResolvedValue({ ...row({ slug: 'giat-do-cho-be', bodyHtml, productIds: [] }), topic: null } as never);
    prisma.article.findMany.mockResolvedValue([{ slug: 'cat-giu-chat-tay-rua-khi-nha-co-tre-nho', title: 'Cất giữ', focusKeyword: null, bodyHtml: '<p>x</p>', topic: null }] as never);
    const banned = { id: 'p-be', slug: 'nuoc-giat-cho-be-pineboo-500ml-3952e8', name: 'Nước giặt cho bé Pineboo 500ml', brand: 'Pineboo', soldExternal: 9, soldApp: 0, categoryIds: [] };
    prisma.product.findMany.mockImplementation((async () => [banned]) as never);
    const hrefs = async () => (await svc.linkSuggestions('a1')).map((s) => s.href);
    expect(await hrefs()).toContain(`/san-pham/${banned.slug}`);
    prisma.articleRedirect.findMany.mockResolvedValue([{ fromSlug: 'giat-quan-ao-cho-be-co-can-nuoc-giat-rieng' }] as never);
    expect(await hrefs()).toEqual(['/cam-nang/cat-giu-chat-tay-rua-khi-nha-co-tre-nho']);
    expect(prisma.articleRedirect.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { ownerId: 'a1' } }));
  });

  it('không có bài: 404', async () => {
    const { svc } = setup();
    await expect(svc.linkSuggestions('khong-co')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('gợi ý sản phẩm theo ngữ cảnh bài (bài chưa gắn sản phẩm)', () => {
  const published = (over: Record<string, unknown>) => row({ status: 'PUBLISHED', publishedAt: NOW, ...over });
  it('chưa gắn sản phẩm mà có từ khoá chính: tìm trong kho theo từ khoá, đánh dấu là gợi ý, tối đa 3 thẻ', async () => {
    const { prisma, catalog, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(published({ productIds: [], focusKeyword: 'nước rửa chén enzyme' }));
    catalog.list.mockResolvedValue({ data: [{ id: 's1' }, { id: 's2' }, { id: 's3' }, { id: 's4' }] });
    const a = await svc.getPublished('qua-tet-cho-bo-me');
    expect(catalog.list).toHaveBeenCalledWith(expect.objectContaining({ q: 'nước rửa chén enzyme', page: 1, limit: 3, inStock: true }));
    expect(a.products).toEqual([]);
    expect(a.suggestedProducts).toEqual([{ id: 's1' }, { id: 's2' }, { id: 's3' }]);
    expect(catalog.cardsByIds).not.toHaveBeenCalled();
  });
  it('đã gắn sản phẩm: giữ đúng sản phẩm biên tập chọn, không tìm, không đánh dấu gợi ý', async () => {
    const { prisma, catalog, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(published({ productIds: ['p1'], focusKeyword: 'rửa rau' }));
    catalog.cardsByIds.mockResolvedValue([{ id: 'p1' }]);
    const a = await svc.getPublished('qua-tet-cho-bo-me');
    expect(catalog.list).not.toHaveBeenCalled();
    expect(a.products).toEqual([{ id: 'p1' }]);
    expect(a.suggestedProducts).toEqual([]);
  });
  it('không có từ khoá hoặc từ khoá rỗng: không tìm (không đoán bừa theo tiêu đề)', async () => {
    for (const focusKeyword of [null, '', '   ']) {
      const { prisma, catalog, svc } = setup();
      prisma.article.findFirst.mockResolvedValue(published({ productIds: [], focusKeyword }));
      const a = await svc.getPublished('qua-tet-cho-bo-me');
      expect(catalog.list).not.toHaveBeenCalled();
      expect(a.products).toEqual([]);
      expect(a.suggestedProducts).toEqual([]);
    }
  });
  it('tìm lỗi: trang bài vẫn mở, không có thẻ gợi ý (không bao giờ ném)', async () => {
    const { prisma, catalog, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(published({ productIds: [], focusKeyword: 'rửa rau' }));
    catalog.list.mockRejectedValue(new Error('db down'));
    const a = await svc.getPublished('qua-tet-cho-bo-me');
    expect(a.products).toEqual([]);
    expect(a.suggestedProducts).toEqual([]);
  });
  it('tìm không ra gì: không đánh dấu gợi ý', async () => {
    const { prisma, catalog, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(published({ productIds: [], focusKeyword: 'xyz' }));
    catalog.list.mockResolvedValue({ data: [] });
    const a = await svc.getPublished('qua-tet-cho-bo-me');
    expect(a.suggestedProducts).toEqual([]);
  });
});

describe('ArticlesService công khai', () => {
  it('danh sách và sitemap chỉ đọc bài PUBLISHED, mới đăng trước', async () => {
    const { prisma, svc } = setup();
    prisma.article.findMany.mockResolvedValue([row({ status: 'PUBLISHED', publishedAt: NOW })]);
    prisma.article.count.mockResolvedValue(1);
    const page = await svc.listPublished(2, 12);
    expect(prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ...LIVE }, skip: 12, take: 12, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }] }));
    expect(page.meta).toEqual({ page: 2, limit: 12, total: 1 });
    expect(page.data[0]).toEqual({
      slug: 'qua-tet-cho-bo-me',
      title: 'Quà Tết cho bố mẹ',
      description: 'Gợi ý quà Tết.',
      coverImage: 'https://img.test/a.jpg',
      coverAlt: null,
      publishedAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      topic: { slug: 'me-va-be', name: 'Mẹ & bé' },
    });
    await svc.publicSlugs();
    expect(prisma.article.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { ...LIVE, OR: [{ noindex: false }, { noindex: null }] } }));
  });

  it('lọc theo chủ đề: where có topic.slug, count dùng cùng điều kiện', async () => {
    const { prisma, svc } = setup();
    await svc.listPublished(1, 12, 'me-va-be');
    const where = { ...LIVE, topic: { slug: 'me-va-be' } };
    expect(prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(prisma.article.count).toHaveBeenCalledWith({ where });
  });

  it('lọc theo danh sách slug (khối bài Tết của /tet): một câu đọc, vẫn chỉ bài đã đăng', async () => {
    const { prisma, svc } = setup();
    await svc.listPublished(1, 12, undefined, undefined, ' qua-tet-ca-phe,,qua-tet-cho-bo-me ');
    const where = { status: 'PUBLISHED', slug: { in: ['qua-tet-ca-phe', 'qua-tet-cho-bo-me'] } };
    expect(prisma.article.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(prisma.article.count).toHaveBeenCalledWith({ where });
  });

  describe('tìm theo từ khoá (q)', () => {
    const rows = [
      { ...row({ id: 'a1', status: 'PUBLISHED', publishedAt: NOW, title: 'Cách rửa rau củ sạch', description: 'Ngâm nước muối loãng.' }), focusKeyword: 'rửa rau' },
      { ...row({ id: 'a2', status: 'PUBLISHED', publishedAt: NOW, title: 'Quà Tết cho bố mẹ', description: 'Gợi ý quà.' }), focusKeyword: null },
      { ...row({ id: 'a3', status: 'PUBLISHED', publishedAt: NOW, title: 'Nước giặt cho bé', description: 'Chọn loại dịu nhẹ.' }), focusKeyword: 'nước giặt' },
    ];
    const run = async (q: string, page = 1, limit = 12) => {
      const { prisma, svc } = setup();
      prisma.article.findMany.mockResolvedValue(rows);
      const res = await svc.listPublished(page, limit, undefined, q);
      return { res, prisma };
    };

    it('không dấu, hoa thường lẫn lộn vẫn ra bài có dấu ("RUA RAU" → Cách rửa rau củ sạch)', async () => {
      const { res } = await run('RUA   rau');
      expect(res.data.map((a) => a.title)).toEqual(['Cách rửa rau củ sạch']);
      expect(res.meta.total).toBe(1);
    });

    it('đ ↔ d: "nuoc giat" tìm được "Nước giặt"; khớp MỌI từ (không từ nào lạ)', async () => {
      expect((await run('nuoc giat')).res.data.map((a) => a.title)).toEqual(['Nước giặt cho bé']);
      expect((await run('rua giat')).res.data).toEqual([]);
    });

    it('tìm cả trong tên chủ đề ("Mẹ & bé") và từ khoá chính; không khớp thì trang rỗng, total 0', async () => {
      expect((await run('me be')).res.meta.total).toBe(3);
      const none = (await run('khong-co-bai-nay')).res;
      expect(none.data).toEqual([]);
      expect(none.meta.total).toBe(0);
    });

    it('chia trang theo kết quả khớp và chỉ đọc bài PUBLISHED; q chỉ khoảng trắng thì như không tìm', async () => {
      const p2 = await run('me be', 2, 2);
      expect(p2.res.data).toHaveLength(1);
      expect(p2.res.meta).toEqual({ page: 2, limit: 2, total: 3 });
      expect(p2.prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ...LIVE } }));
      const { prisma, svc } = setup();
      await svc.listPublished(1, 12, undefined, '   ');
      expect(prisma.article.count).toHaveBeenCalled();
    });
  });

  it('bài thuộc chủ đề đã tắt không trả chủ đề (khỏi link sang trang 404)', async () => {
    const { prisma, svc } = setup();
    prisma.article.findMany.mockResolvedValue([row({ status: 'PUBLISHED', publishedAt: NOW, topic: { ...TOPIC, isActive: false } }), row({ id: 'a2', status: 'PUBLISHED', topic: null })]);
    const page = await svc.listPublished(1, 12);
    expect(page.data.map((a) => a.topic)).toEqual([null, null]);
  });

  it('bài nháp hay không có: 404', async () => {
    const { prisma, svc } = setup();
    await expect(svc.getPublished('nhap')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.article.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'nhap', ...LIVE } }));
  });

  it.each(['IN_REVIEW', 'DRAFT'])('bản ghi %s không bao giờ lộ ra công khai: 404 dù truy vấn trả về nó', async (status) => {
    const { prisma, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(row({ status }));
    await expect(svc.getPublished('qua-tet-cho-bo-me')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('bài đã đăng kèm thẻ sản phẩm (tối đa 4, qua cardsByIds lọc hàng ngừng bán), 3 bài khác và các trường mới', async () => {
    const { prisma, catalog, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(
      row({
        status: 'PUBLISHED',
        publishedAt: NOW,
        productIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        faq: [{ q: 'Chọn quà gì?', a: 'Chọn món gọn.' }],
        sources: [{ label: 'Bộ Y tế', url: 'https://moh.gov.vn/' }],
        expertName: 'Nguyễn A',
        expertTitle: 'Chuyên gia dinh dưỡng',
        reviewedAt: NOW,
      }),
    );
    catalog.cardsByIds.mockResolvedValue([{ id: 'p1' }]);
    const a = await svc.getPublished('qua-tet-cho-bo-me');
    expect(catalog.cardsByIds).toHaveBeenCalledWith(['p1', 'p2', 'p3', 'p4']);
    expect(a.products).toEqual([{ id: 'p1' }]);
    expect(a.bodyHtml).toBe('<p>Gói quà gọn.</p>');
    expect(prisma.article.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ...LIVE, id: { not: 'a1' } } }));
    expect(a).toMatchObject({
      topic: { slug: 'me-va-be', name: 'Mẹ & bé' },
      faq: [{ q: 'Chọn quà gì?', a: 'Chọn món gọn.' }],
      sources: [{ label: 'Bộ Y tế', url: 'https://moh.gov.vn/' }],
      bylineName: 'Biên tập Tubu Tree',
      expertName: 'Nguyễn A',
      expertTitle: 'Chuyên gia dinh dưỡng',
      reviewedAt: NOW.toISOString(),
    });
    expect(a).not.toHaveProperty('warnAck');
    expect(a).not.toHaveProperty('reviewedById');
  });

  it('bản nháp và bài hẹn giờ chưa tới không bao giờ lọt vào bài liên quan: mọi truy vấn đều lọc bài công khai', async () => {
    const { prisma, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW, productIds: [] }));
    prisma.article.findMany.mockResolvedValue([row({ id: 'r1', slug: 'cung-chu-de', status: 'PUBLISHED', publishedAt: NOW })]);
    await svc.getPublished('qua-tet-cho-bo-me');
    expect(prisma.article.findMany).toHaveBeenCalledTimes(2);
    for (const [arg] of prisma.article.findMany.mock.calls) expect((arg as { where: unknown }).where).toMatchObject(LIVE);
  });

  it('faq và nguồn hỏng trong DB không làm trang lỗi: bỏ phần tử sai kiểu', async () => {
    const { prisma, svc } = setup();
    prisma.article.findFirst.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW, faq: [{ q: 'ok', a: 'ok' }, { q: 1 }, 'x'], sources: [{ label: 'A', url: 'javascript:alert(1)' }, null] }));
    const a = await svc.getPublished('qua-tet-cho-bo-me');
    expect(a.faq).toEqual([{ q: 'ok', a: 'ok' }]);
    expect(a.sources).toEqual([]);
  });
});

describe('ArticlesService.relatedForProduct', () => {
  it('sản phẩm không công khai (ẩn/ngừng bán/chưa duyệt): [] và không đọc bài', async () => {
    const { prisma, svc } = setup();
    await expect(svc.relatedForProduct('slug-an')).resolves.toEqual([]);
    expect(prisma.product.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'slug-an', isActive: true, approvalStatus: 'APPROVED' } }));
    expect(prisma.article.findMany).not.toHaveBeenCalled();
  });

  it('sản phẩm công khai: tối đa 3 bài PUBLISHED chứa id sản phẩm, mới nhất trước', async () => {
    const { prisma, svc } = setup();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1' });
    prisma.article.findMany.mockResolvedValue([row({ status: 'PUBLISHED', publishedAt: NOW })]);
    const list = await svc.relatedForProduct('nuoc-rua-chen');
    expect(prisma.article.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ...LIVE, OR: [{ productIds: { has: 'p1' } }, { bodyHtml: { contains: '/san-pham/nuoc-rua-chen' } }] },
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      }),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ slug: 'qua-tet-cho-bo-me', topic: { slug: 'me-va-be' } });
  });

  it('bài gắn rõ đứng trước bài chỉ nhắc bằng liên kết; slug dài hơn cùng tiền tố bị loại; trần 3; không lộ thân bài hay productIds', async () => {
    const { prisma, svc } = setup();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1' });
    const mention = (slug: string, href: string, at: number) => ({ ...row({ status: 'PUBLISHED', publishedAt: new Date(NOW.getTime() - at) }), slug, productIds: [], bodyHtml: `<p><a href="${href}">x</a></p>` });
    prisma.article.findMany.mockResolvedValue([
      mention('nhac-moi', '/san-pham/nuoc-rua-chen', 1),
      { ...row({ status: 'PUBLISHED', publishedAt: new Date(NOW.getTime() - 5) }), slug: 'gan-ro', productIds: ['p1'], bodyHtml: '<p>khong link</p>' },
      mention('slug-dai', '/san-pham/nuoc-rua-chen-fuwa3e', 2),
      mention('nhac-cu', '/san-pham/nuoc-rua-chen?ref=A', 3),
      mention('nhac-cu-hon', '/san-pham/nuoc-rua-chen', 4),
    ]);
    const list = await svc.relatedForProduct('nuoc-rua-chen');
    expect(list.map((a) => a.slug)).toEqual(['gan-ro', 'nhac-moi', 'nhac-cu']);
    for (const a of list) {
      expect(a).not.toHaveProperty('bodyHtml');
      expect(a).not.toHaveProperty('productIds');
    }
  });
});

describe('ArticlesService admin: soạn', () => {
  it('lưu thân bài đã làm sạch; luôn là nháp, không có ngày đăng', async () => {
    const { prisma, svc } = setup();
    await svc.create({ ...base, bodyHtml: '<p onclick="x()">Chào<script>alert(1)</script></p>' }, 'u1');
    const data = prisma.article.create.mock.calls[0]![0].data;
    expect(data.bodyHtml).toBe('<p>Chào</p>');
    expect(data.status).toBe('DRAFT');
    expect(data.publishedAt).toBeNull();
    expect(data.createdById).toBe('u1');
  });

  it('lưu nháp được cả khi có câu bị chặn (chỉ chặn lúc đăng)', async () => {
    const { prisma, svc } = setup();
    await svc.create({ ...base, bodyHtml: '<p>Giúp chữa nứt da tay.</p>' }, 'u1');
    expect(prisma.article.create).toHaveBeenCalledTimes(1);
  });

  it('lưu chủ đề, từ khoá, FAQ, nguồn và tên người viết; mặc định "Biên tập Tubu Tree"', async () => {
    const { prisma, svc } = setup();
    await svc.create(
      {
        ...base,
        topicId: 'topic-me-va-be',
        focusKeyword: '  vệ sinh bình sữa ',
        faq: [{ q: ' Rửa mấy lần? ', a: ' Sau mỗi cữ. ' }],
        sources: [{ label: ' Bộ Y tế ', url: 'https://moh.gov.vn/a' }],
        expertName: ' ',
      },
      'u1',
    );
    const data = prisma.article.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      topicId: 'topic-me-va-be',
      focusKeyword: 'vệ sinh bình sữa',
      faq: [{ q: 'Rửa mấy lần?', a: 'Sau mỗi cữ.' }],
      sources: [{ label: 'Bộ Y tế', url: 'https://moh.gov.vn/a' }],
      bylineName: 'Biên tập Tubu Tree',
      expertName: null,
    });
  });

  it('chủ đề không có: 400', async () => {
    const { prisma, svc } = setup();
    prisma.articleTopic.findUnique.mockResolvedValue(null);
    await expect(svc.create({ ...base, topicId: 'x' }, 'u1')).rejects.toThrow('Không tìm thấy chủ đề');
    expect(prisma.article.create).not.toHaveBeenCalled();
  });

  it('sửa bài nháp: không chạy bộ lọc; ngày sửa chỉ đổi khi nội dung khách thấy đổi', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ publishedAt: null }));
    await svc.update('a1', { bodyHtml: '<p>Giúp chữa nứt da tay.</p>' }, 'u2', 'ADMIN');
    let data = prisma.article.update.mock.calls[0]![0].data;
    expect(data.contentUpdatedAt).toBeInstanceOf(Date);
    expect(data).not.toHaveProperty('status');

    await svc.update('a1', { focusKeyword: 'từ khoá mới' }, 'u2', 'ADMIN');
    data = prisma.article.update.mock.calls[1]![0].data;
    expect(data.contentUpdatedAt).toBeUndefined();

    await svc.update('a1', { faq: [{ q: 'Hỏi?', a: 'Đáp.' }] }, 'u2', 'ADMIN');
    data = prisma.article.update.mock.calls[2]![0].data;
    expect(data.contentUpdatedAt).toBeInstanceOf(Date);
  });

  it('sửa bài đang đăng không đụng ngày đăng đầu và trạng thái', async () => {
    const { prisma, svc } = setup();
    const first = new Date('2026-11-01T00:00:00.000Z');
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: first }));
    await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'ADMIN');
    const data = prisma.article.update.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('publishedAt');
    expect(data).not.toHaveProperty('status');
    expect(data.contentUpdatedAt).toBeInstanceOf(Date);
  });

  it('đổi đường dẫn bài cũng đặt lại ngày sửa: số liệu Google của đường dẫn cũ không nói về bài nữa', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: new Date('2026-11-01T00:00:00.000Z') }));
    await svc.update('a1', { slug: 'qua-tet-cho-ong-ba' }, 'u2', 'ADMIN');
    expect(prisma.article.update.mock.calls[0]![0].data.contentUpdatedAt).toBeInstanceOf(Date);
  });

  it('nhân viên sửa bài đang đăng: 403, không ghi (bài đã đăng chỉ ADMIN sửa)', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW }));
    await expect(svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'STAFF')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.article.update).not.toHaveBeenCalled();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'IN_REVIEW', publishedAt: null }));
    await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'STAFF');
    expect(prisma.article.update).toHaveBeenCalledTimes(1);
  });

  it('sửa bài đang đăng mà thêm câu bị chặn: 400, không ghi', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW }));
    await expect(svc.update('a1', { title: 'Quà Tết tốt nhất' }, 'u2', 'ADMIN')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('sửa bài đang đăng mà thêm chữ cảnh báo chưa xác nhận: 400 nêu từ và bảo tích xác nhận rồi lưu; chữ đã xác nhận thì được', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW, warnAck: ['vi khuẩn'] }));
    const err = await svc.update('a1', { bodyHtml: '<p>Rau có an toàn không?</p>' }, 'u2', 'ADMIN').catch((e: Error) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toContain('an toàn');
    expect((err as Error).message).toMatch(/xác nhận/);
    expect((err as Error).message).not.toMatch(/Đăng lại/);
    expect(prisma.article.update).not.toHaveBeenCalled();
    await svc.update('a1', { bodyHtml: '<p>Rau còn vi khuẩn từ đất.</p>' }, 'u2', 'ADMIN');
    expect(prisma.article.update).toHaveBeenCalledTimes(1);
  });

  describe('ADMIN xác nhận chữ cảnh báo ngay khi sửa bài đang đăng (warnAck)', () => {
    const imported = () => row({ status: 'PUBLISHED', publishedAt: NOW, bodyHtml: '<p>Công thức tự nhiên cho cả nhà.</p>', warnAck: [] as string[] });

    it('bài nhập từ blog có chữ cảnh báo mà warnAck rỗng: sửa chính tả không kèm xác nhận thì 400, kèm warnAck phủ đủ thì lưu và ghi warnAck', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(imported());
      await expect(svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'ADMIN')).rejects.toThrow(/tự nhiên/);
      expect(prisma.article.update).not.toHaveBeenCalled();
      await svc.update('a1', { title: 'Quà Tết cho ông bà', warnAck: [' Tự Nhiên '] }, 'u2', 'ADMIN');
      const data = prisma.article.update.mock.calls[0]![0].data;
      expect(data.warnAck).toEqual(['tự nhiên']);
      expect(data.title).toBe('Quà Tết cho ông bà');
      expect(data).not.toHaveProperty('status');
    });

    it('warnAck không phủ hết chữ cảnh báo của bản sửa: 400 nêu từ còn thiếu, không ghi', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(imported());
      await expect(svc.update('a1', { bodyHtml: '<p>Công thức tự nhiên, dịu nhẹ và an toàn.</p>', warnAck: ['tự nhiên'] }, 'u2', 'ADMIN')).rejects.toThrow(/an toàn/);
      expect(prisma.article.update).not.toHaveBeenCalled();
    });

    it('warnAck không cứu được chữ CHẶN', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(imported());
      await expect(svc.update('a1', { title: 'Quà Tết tốt nhất', warnAck: ['tự nhiên', 'tốt nhất'] }, 'u2', 'ADMIN')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.article.update).not.toHaveBeenCalled();
    });

    it('nhân viên vẫn 403 trên bài đang đăng dù gửi warnAck', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(imported());
      await expect(svc.update('a1', { title: 'x', warnAck: ['tự nhiên'] }, 'u2', 'STAFF')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.article.update).not.toHaveBeenCalled();
    });

    it('chữ đã bỏ khỏi bài thì rơi khỏi warnAck đã lưu', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW, bodyHtml: '<p>Rau có vi khuẩn.</p>', warnAck: ['vi khuẩn', 'an toàn'] }));
      await svc.update('a1', { title: 'Quà Tết mới' }, 'u2', 'ADMIN');
      expect(prisma.article.update.mock.calls[0]![0].data.warnAck).toEqual(['vi khuẩn']);
    });

    it('bài chưa đăng: warnAck gửi kèm bị bỏ qua (xác nhận chỉ có giá trị lúc đăng)', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '<p>Công thức tự nhiên.</p>' }));
      await svc.update('a1', { title: 'x', warnAck: ['tự nhiên'] }, 'u2', 'ADMIN');
      expect(prisma.article.update.mock.calls[0]![0].data).not.toHaveProperty('warnAck');
    });
  });

  describe('nhân viên sửa bài chờ duyệt', () => {
    it('bài IN_REVIEW do nhân viên sửa quay về DRAFT để ADMIN không đăng bản chưa ai duyệt', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status: 'IN_REVIEW' }));
      await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'STAFF');
      expect(prisma.article.update.mock.calls[0]![0].data.status).toBe('DRAFT');
    });

    it('ADMIN sửa bài IN_REVIEW: giữ nguyên trạng thái; nhân viên sửa bài DRAFT: không đụng trạng thái', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status: 'IN_REVIEW' }));
      await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'ADMIN');
      expect(prisma.article.update.mock.calls[0]![0].data).not.toHaveProperty('status');
      prisma.article.findUnique.mockResolvedValue(row({ status: 'DRAFT' }));
      await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'STAFF');
      expect(prisma.article.update.mock.calls[1]![0].data).not.toHaveProperty('status');
    });
  });

  describe('nhân viên ghi: điều kiện ghi chặn bài đã đăng (không chỉ kiểm lúc đọc)', () => {
    const PUBLISHED_RACE = Object.assign(new Error('not found'), { code: 'P2025' });

    it('where của lệnh ghi khoá đúng status và giờ hẹn đã đọc, kể cả khi kèm expectedUpdatedAt, cho cả nhân viên lẫn ADMIN', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status: 'DRAFT' }));
      await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'STAFF');
      expect(prisma.article.update.mock.calls[0]![0].where).toStrictEqual({ id: 'a1', status: 'DRAFT', scheduledAt: null });
      await svc.update('a1', { title: 'Quà Tết cho ông bà', expectedUpdatedAt: NOW.toISOString() }, 'u2', 'STAFF');
      expect(prisma.article.update.mock.calls[1]![0].where).toStrictEqual({ id: 'a1', updatedAt: NOW, status: 'DRAFT', scheduledAt: null });
      await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'ADMIN');
      expect(prisma.article.update.mock.calls[2]![0].where).toStrictEqual({ id: 'a1', status: 'DRAFT', scheduledAt: null });
    });

    it('nhân viên sửa bài IN_REVIEW (đẩy về DRAFT): ghi chỉ khớp khi bài vẫn IN_REVIEW, nên bài vừa đổi trạng thái thì thua bằng 409', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status: 'IN_REVIEW' }));
      await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'STAFF');
      const call = prisma.article.update.mock.calls[0]![0];
      expect(call.where).toStrictEqual({ id: 'a1', status: 'IN_REVIEW', scheduledAt: null });
      expect(call.data.status).toBe('DRAFT');
      prisma.article.update.mockRejectedValueOnce(PUBLISHED_RACE);
      await expect(svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'STAFF')).rejects.toBeInstanceOf(ConflictException);
    });

    it('ADMIN đăng bài giữa lúc nhân viên đọc và ghi (không gửi expectedUpdatedAt): lệnh ghi không khớp dòng nào → 409, không âm thầm sửa bài đã đăng', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status: 'IN_REVIEW' }));
      prisma.article.update.mockRejectedValueOnce(PUBLISHED_RACE);
      const err = await svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'STAFF').catch((e: Error) => e);
      expect(err).toBeInstanceOf(ConflictException);
    });

    it('ADMIN gặp P2025 (bài vừa được hẹn giờ hoặc đổi trạng thái) dù không gửi expectedUpdatedAt: cũng 409', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      prisma.article.update.mockRejectedValueOnce(PUBLISHED_RACE);
      await expect(svc.update('a1', { title: 'Quà Tết cho ông bà' }, 'u2', 'ADMIN')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('kiểm phiên bản (expectedUpdatedAt)', () => {
    const STALE = 'Bài vừa được người khác sửa. Tải lại để xem bản mới rồi duyệt lại.';

    it('khác updatedAt của bài: 409 đúng lời, không ghi', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      const stale = await svc.update('a1', { title: 'x', expectedUpdatedAt: '2026-11-30T14:00:00.000Z' }, 'u2', 'ADMIN').catch((e: Error) => e);
      expect(stale).toBeInstanceOf(ConflictException);
      expect((stale as Error).message).toBe(STALE);
      expect(prisma.article.update).not.toHaveBeenCalled();
    });

    it('trùng updatedAt thì ghi, và khoá luôn updatedAt trong điều kiện ghi để hai người không đè nhau', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      await svc.update('a1', { title: 'x', expectedUpdatedAt: NOW.toISOString() }, 'u2', 'ADMIN');
      expect(prisma.article.update.mock.calls[0]![0].where).toMatchObject({ id: 'a1', updatedAt: NOW });
    });

    it('không gửi expectedUpdatedAt thì điều kiện ghi không khoá updatedAt (máy khách cũ)', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      await svc.update('a1', { title: 'x' }, 'u2', 'ADMIN');
      expect(prisma.article.update.mock.calls[0]![0].where).not.toHaveProperty('updatedAt');
    });

    it('người khác chen vào giữa lúc đọc và lúc ghi (Prisma P2025): cũng 409', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      prisma.article.update.mockRejectedValueOnce(Object.assign(new Error('not found'), { code: 'P2025' }));
      await expect(svc.update('a1', { title: 'x', expectedUpdatedAt: NOW.toISOString() }, 'u2', 'ADMIN')).rejects.toThrow(STALE);
    });

    it('ngày giờ sai khuôn: 400', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      await expect(svc.update('a1', { title: 'x', expectedUpdatedAt: 'hôm qua' }, 'u2', 'ADMIN')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.article.update).not.toHaveBeenCalled();
    });

    it('nhân viên bị 403 trên bài đang đăng trước khi bàn tới phiên bản', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW }));
      await expect(svc.update('a1', { title: 'x', expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }, 'u2', 'STAFF')).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  it('sửa bài đang đăng: chữ chặn trong FAQ cũng chặn', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW }));
    await expect(svc.update('a1', { faq: [{ q: 'Có điều trị được không?', a: 'Không.' }] }, 'u2', 'ADMIN')).rejects.toThrow(/Câu hỏi thường gặp: "Có điều trị được không\?"/);
  });

  it('bài đang đăng không được xoá hết nội dung', async () => {
    const { svc, prisma } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW }));
    await expect(svc.update('a1', { bodyHtml: '  ' }, 'u2', 'ADMIN')).rejects.toBeInstanceOf(BadRequestException);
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
    await expect(svc.update('x', { title: 'a' }, 'u1', 'ADMIN')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ArticlesService.submit', () => {
  it('nháp thành chờ duyệt', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row());
    await svc.submit('a1', 'staff-1');
    expect(prisma.article.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'a1', status: 'DRAFT' }, data: expect.objectContaining({ status: 'IN_REVIEW', updatedById: 'staff-1' }) }));
  });

  it('ADMIN vừa đăng hoặc hẹn giờ xen giữa lúc gửi duyệt: 409, không kéo bài về chờ duyệt', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row());
    prisma.article.update.mockRejectedValueOnce(Object.assign(new Error('nf'), { code: 'P2025' }));
    await expect(svc.submit('a1', 'staff-1')).rejects.toBeInstanceOf(ConflictException);
  });

  it.each(['IN_REVIEW', 'PUBLISHED'])('bài %s không gửi duyệt lại được: 400, không ghi', async (status) => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status }));
    await expect(svc.submit('a1', 'staff-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('còn câu bị chặn: 400 nêu câu và ô chứa nó, không ghi (không đẩy việc chặn sang ADMIN)', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '<p>Giúp chữa ho nhanh.</p>' }));
    const err = await svc.submit('a1', 'staff-1').catch((e: Error) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toMatch(/gửi duyệt/);
    expect((err as Error).message).toContain('Nội dung: "Giúp chữa ho nhanh."');
    prisma.article.findUnique.mockResolvedValue(row({ title: 'Mẹo <chữa ho> cho bé' }));
    await expect(svc.submit('a1', 'staff-1')).rejects.toThrow(/Tiêu đề/);
    prisma.article.findUnique.mockResolvedValue(row({ faq: [{ q: 'Có điều trị được không?', a: 'Không.' }] }));
    await expect(svc.submit('a1', 'staff-1')).rejects.toThrow(/Câu hỏi thường gặp/);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('chữ CẢNH BÁO không cản gửi duyệt (ADMIN xác nhận lúc đăng)', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '<p>Công thức tự nhiên.</p>' }));
    await svc.submit('a1', 'staff-1');
    expect(prisma.article.update).toHaveBeenCalledTimes(1);
  });

  it('bài chưa có nội dung: 400; bài không có: 404', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '' }));
    await expect(svc.submit('a1', 'staff-1')).rejects.toBeInstanceOf(BadRequestException);
    prisma.article.findUnique.mockResolvedValue(null);
    await expect(svc.submit('x', 'staff-1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ArticlesService.publish', () => {
  it('thiếu chủ đề: 400 nêu đúng chỗ thiếu', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ topicId: null }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/chủ đề/);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('thiếu ảnh bìa, mô tả, sản phẩm: 400 liệt kê hết một lần', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ coverImage: null, description: '', productIds: [] }));
    const err = await svc.publish('a1', 'admin-1', []).catch((e: Error) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toMatch(/ảnh bìa/);
    expect((err as Error).message).toMatch(/mô tả/);
    expect((err as Error).message).toMatch(/sản phẩm/);
  });

  it('bài chưa có nội dung: 400', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: ' ' }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/nội dung/);
  });

  it('có chữ "chữa" trong thân bài: 400 nêu chữ đó', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '<p>Giúp chữa ho</p>' }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/chữa/);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('chữ chặn trong FAQ, chú thích ảnh hoặc chữ thay thế ảnh bìa cũng không đăng được', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ faq: [{ q: 'Có điều trị được không?', a: 'Không.' }] }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/Câu hỏi thường gặp/);
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '<figure><img src="https://a.b/c.jpg" alt="x"><figcaption>Giúp khỏi hẳn mẩn đỏ</figcaption></figure>' }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/khỏi hẳn/);
    prisma.article.findUnique.mockResolvedValue(row({ coverAlt: 'Diệt khuẩn 99%' }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/Chữ thay thế ảnh/);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('chữ cảnh báo chưa xác nhận: 400 nêu từ; xác nhận đủ thì đăng, ghi người duyệt, ngày duyệt, warnAck', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '<p>còn vi khuẩn</p>' }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow('Còn chữ cần xác nhận: vi khuẩn');
    expect(prisma.article.update).not.toHaveBeenCalled();

    await svc.publish('a1', 'admin-1', ['vi khuẩn']);
    const call = prisma.article.update.mock.calls[0]![0];
    expect(call.where).toEqual({ id: 'a1', status: 'DRAFT', slug: 'qua-tet-cho-bo-me' });
    expect(call.data).toMatchObject({ status: 'PUBLISHED', reviewedById: 'admin-1', warnAck: ['vi khuẩn'] });
    expect(call.data.reviewedAt).toBeInstanceOf(Date);
    expect(call.data.publishedAt).toBeInstanceOf(Date);
    expect(call.data.contentUpdatedAt).toBe(call.data.publishedAt);
  });

  it('đăng lại bài đã từng đăng: giữ ngày đăng đầu, không đổi ngày sửa', async () => {
    const { prisma, svc } = setup();
    const first = new Date('2026-11-01T00:00:00.000Z');
    prisma.article.findUnique.mockResolvedValue(row({ status: 'DRAFT', publishedAt: first }));
    await svc.publish('a1', 'admin-1', []);
    const data = prisma.article.update.mock.calls[0]![0].data;
    expect(data.publishedAt).toBe(first);
    expect(data).not.toHaveProperty('contentUpdatedAt');
  });

  describe('trạng thái bị đổi giữa lúc đọc và lúc ghi (không gửi expectedUpdatedAt)', () => {
    it.each(['DRAFT', 'IN_REVIEW', 'PUBLISHED'])('where của lệnh ghi khoá đúng status đã đọc (%s)', async (status) => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status }));
      await svc.publish('a1', 'admin-1', []);
      expect(prisma.article.update.mock.calls[0]![0].where).toEqual({ id: 'a1', status, slug: 'qua-tet-cho-bo-me' });
    });

    it('nhân viên sửa bài IN_REVIEW (về DRAFT) xen giữa: lệnh ghi không khớp dòng nào (P2025) → 409, không đăng đè bản chưa duyệt', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ status: 'IN_REVIEW' }));
      prisma.article.update.mockRejectedValueOnce(Object.assign(new Error('nf'), { code: 'P2025' }));
      const err = await svc.publish('a1', 'admin-1', []).catch((e: Error) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toBe('Bài vừa được người khác sửa. Tải lại để xem bản mới rồi duyệt lại.');
    });

    it('lỗi khác P2025 giữ nguyên lỗi gốc', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      const boom = new Error('db down');
      prisma.article.update.mockRejectedValueOnce(boom);
      await expect(svc.publish('a1', 'admin-1', [])).rejects.toBe(boom);
    });
  });

  it('xác nhận không phân biệt hoa thường; từ xác nhận thừa không được lưu', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '<p>còn vi khuẩn</p>' }));
    await svc.publish('a1', 'admin-1', [' Vi Khuẩn ', 'an toàn']);
    expect(prisma.article.update.mock.calls[0]![0].data.warnAck).toEqual(['vi khuẩn']);
  });

  it('đăng lại bài đang đăng: giữ ngày đăng đầu, cập nhật người duyệt', async () => {
    const { prisma, svc } = setup();
    const first = new Date('2026-11-01T00:00:00.000Z');
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: first, bodyHtml: '<p>còn vi khuẩn</p>', warnAck: [] }));
    await svc.publish('a1', 'admin-2', ['vi khuẩn']);
    const data = prisma.article.update.mock.calls[0]![0].data;
    expect(data.publishedAt).toBe(first);
    expect(data.reviewedById).toBe('admin-2');
  });

  it('bài không có: 404', async () => {
    const { svc } = setup();
    await expect(svc.publish('x', 'admin-1', [])).rejects.toBeInstanceOf(NotFoundException);
  });

  it('chữ trong < > của tiêu đề hay FAQ và cụm gõ nối/không dấu cũng không đăng được', async () => {
    const { prisma, svc } = setup();
    for (const over of [{ title: 'Mẹo <chữa ho> cho bé' }, { faq: [{ q: 'Dùng thế nào?', a: 'Dùng đều <sẽ khỏi hẳn bệnh>' }] }, { title: 'Sản phẩm kháng-khuẩn' }, { description: 'Meo chua benh dieu tri ho' }]) {
      prisma.article.findUnique.mockResolvedValue(row(over));
      await expect(svc.publish('a1', 'admin-1', [])).rejects.toBeInstanceOf(BadRequestException);
    }
    prisma.article.findUnique.mockResolvedValue(row({ bodyHtml: '<p>Dùng nó &lt;chữa khỏi ho&gt; cho bé</p>' }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/Nội dung/);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('tên người viết hay chức danh chuyên gia có lời hứa: không đăng được; "Bác sĩ dinh dưỡng" thì được', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ bylineName: 'Chuyên gia điều trị mụn' }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/Tên người viết/);
    prisma.article.findUnique.mockResolvedValue(row({ expertName: 'Nguyễn An', expertTitle: 'Số 1 Việt Nam' }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow(/Chuyên gia/);
    expect(prisma.article.update).not.toHaveBeenCalled();
    prisma.article.findUnique.mockResolvedValue(row({ expertName: 'Nguyễn An', expertTitle: 'Bác sĩ dinh dưỡng' }));
    await svc.publish('a1', 'admin-1', []);
    expect(prisma.article.update).toHaveBeenCalledTimes(1);
  });

  it('nhãn nguồn tham khảo có chữ y tế: phải được xác nhận mới đăng', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ sources: [{ label: 'Hướng dẫn điều trị tiểu đường', url: 'https://moh.gov.vn/' }] }));
    await expect(svc.publish('a1', 'admin-1', [])).rejects.toThrow('Còn chữ cần xác nhận: điều trị, tiểu đường');
    await svc.publish('a1', 'admin-1', ['điều trị', 'tiểu đường']);
    expect(prisma.article.update.mock.calls[0]![0].data.warnAck).toEqual(['điều trị', 'tiểu đường']);
  });

  describe('kiểm phiên bản (expectedUpdatedAt)', () => {
    const STALE = 'Bài vừa được người khác sửa. Tải lại để xem bản mới rồi duyệt lại.';

    it('bài đã đổi sau lúc ADMIN mở: 409 đúng lời, không đăng', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      const err = await svc.publish('a1', 'admin-1', [], '2026-11-30T14:59:59.000Z').catch((e: Error) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toBe(STALE);
      expect(prisma.article.update).not.toHaveBeenCalled();
    });

    it('đúng phiên bản thì đăng, và khoá updatedAt trong điều kiện ghi', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      await svc.publish('a1', 'admin-1', [], NOW.toISOString());
      expect(prisma.article.update.mock.calls[0]![0].where).toEqual({ id: 'a1', updatedAt: NOW, status: 'DRAFT', slug: 'qua-tet-cho-bo-me' });
    });

    it('không gửi thì như cũ; chen ngang lúc ghi (P2025) cũng 409; sai khuôn 400', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row());
      await svc.publish('a1', 'admin-1', []);
      expect(prisma.article.update.mock.calls[0]![0].where).toEqual({ id: 'a1', status: 'DRAFT', slug: 'qua-tet-cho-bo-me' });
      prisma.article.update.mockRejectedValueOnce(Object.assign(new Error('nf'), { code: 'P2025' }));
      await expect(svc.publish('a1', 'admin-1', [], NOW.toISOString())).rejects.toThrow(STALE);
      await expect(svc.publish('a1', 'admin-1', [], 'xx')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('phiên bản được kiểm trước lỗi thiếu ô: lời báo thiếu ô của bản cũ không còn đúng', async () => {
      const { prisma, svc } = setup();
      prisma.article.findUnique.mockResolvedValue(row({ topicId: null }));
      await expect(svc.publish('a1', 'admin-1', [], '2020-01-01T00:00:00.000Z')).rejects.toBeInstanceOf(ConflictException);
    });
  });
});

describe('hẹn giờ đăng', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const inMs = (ms: number) => new Date(Date.now() + ms);
  const scheduled = (over: Record<string, unknown> = {}) => {
    const at = inMs(DAY);
    return row({ status: 'PUBLISHED', scheduledAt: at, publishedAt: at, contentUpdatedAt: at, reviewedById: 'admin-1', ...over });
  };

  it('mốc tương lai: PUBLISHED, scheduledAt = publishedAt = ngày sửa = mốc hẹn, ghi người duyệt', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'IN_REVIEW' }));
    const at = inMs(DAY);
    await svc.publish('a1', 'admin-1', [], undefined, at.toISOString());
    expect(prisma.article.update.mock.calls[0]![0].data).toMatchObject({ status: 'PUBLISHED', scheduledAt: at, publishedAt: at, contentUpdatedAt: at, reviewedById: 'admin-1' });
  });

  it('hẹn lại bài từng đăng rồi gỡ: ngày đăng khách thấy là mốc hẹn mới', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ publishedAt: NOW }));
    const at = inMs(DAY);
    await svc.publish('a1', 'admin-1', [], undefined, at.toISOString());
    expect(prisma.article.update.mock.calls[0]![0].data.publishedAt).toEqual(at);
  });

  it('mọi kiểm tra lúc đăng áp dụng ngay lúc hẹn: thiếu chủ đề, chữ chặn, chữ cảnh báo chưa xác nhận', async () => {
    const { prisma, svc } = setup();
    const at = inMs(DAY).toISOString();
    for (const over of [{ topicId: null }, { title: 'Mẹo điều trị ho' }, { bodyHtml: '<p>còn vi khuẩn</p>' }]) {
      prisma.article.findUnique.mockResolvedValue(row(over));
      await expect(svc.publish('a1', 'admin-1', [], undefined, at)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it.each([
    ['đã qua', -HOUR, /đã qua/],
    ['quá 1 năm', 400 * DAY, /1 năm/],
  ])('mốc %s: 400, không đăng ngay', async (_n, ms, message) => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row());
    await expect(svc.publish('a1', 'admin-1', [], undefined, inMs(ms).toISOString())).rejects.toThrow(message);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it.each([
    ['đăng thường', {}],
    ['hẹn giờ đã tới', { scheduledAt: new Date(Date.now() - DAY) }],
  ])('bài đang hiện (%s) không hẹn được, tránh làm bài biến mất với khách', async (_n, over) => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', publishedAt: NOW, ...over }));
    await expect(svc.publish('a1', 'admin-1', [], undefined, inMs(DAY).toISOString())).rejects.toThrow(/đang hiện với khách/);
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('đổi giờ bài đang hẹn: dùng lại xác nhận chữ cảnh báo đã lưu', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(scheduled({ bodyHtml: '<p>còn vi khuẩn</p>', warnAck: ['vi khuẩn'] }));
    const at = inMs(3 * DAY);
    await svc.publish('a1', 'admin-1', [], undefined, at.toISOString());
    expect(prisma.article.update.mock.calls[0]![0].data).toMatchObject({ scheduledAt: at, publishedAt: at, warnAck: ['vi khuẩn'] });
  });

  it('đăng ngay bài chờ duyệt còn sót mốc hẹn cũ: xoá mốc để bài hiện ngay', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row({ status: 'IN_REVIEW', scheduledAt: inMs(DAY) }));
    await svc.publish('a1', 'admin-1', []);
    expect(prisma.article.update.mock.calls[0]![0].data.scheduledAt).toBeNull();
  });

  it('bấm đăng bài đang hẹn mà không gửi giờ: giữ nguyên lịch, không lộ sớm', async () => {
    const { prisma, svc } = setup();
    const cur = scheduled();
    prisma.article.findUnique.mockResolvedValue(cur);
    await svc.publish('a1', 'admin-1', []);
    const data = prisma.article.update.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('scheduledAt');
    expect(data.publishedAt).toBe(cur.scheduledAt);
  });

  it.each([
    ['tiêu đề', { title: 'Quà Tết cho ông bà' }],
    ['slug', { slug: 'qua-tet-moi' }],
  ])('ADMIN sửa %s bài đang hẹn: về chờ duyệt, rời lịch, phải xác nhận chữ lại', async (_n, dto) => {
    const { prisma, svc } = setup();
    const cur = scheduled({ warnAck: ['vi khuẩn'] });
    prisma.article.findUnique.mockResolvedValue(cur);
    await svc.update('a1', dto, 'admin-1', 'ADMIN');
    const { where, data } = prisma.article.update.mock.calls[0]![0];
    expect(where).toStrictEqual({ id: 'a1', status: 'PUBLISHED', scheduledAt: cur.scheduledAt, ...('slug' in dto ? { slug: cur.slug } : {}) });
    expect(data).toMatchObject({ status: 'IN_REVIEW', scheduledAt: null, publishedAt: null, warnAck: [] });
    expect((data.contentUpdatedAt as Date).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('lưu lại bài đang hẹn mà không đổi gì: giữ lịch', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(scheduled());
    await svc.update('a1', { title: 'Quà Tết cho bố mẹ' }, 'admin-1', 'ADMIN');
    const data = prisma.article.update.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('status');
    expect(data).not.toHaveProperty('scheduledAt');
  });

  it('nhân viên không sửa được bài đang hẹn: 403', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(scheduled());
    await expect(svc.update('a1', { title: 'x' }, 'u2', 'STAFF')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ArticlesService.unpublish', () => {
  it('bài đang đăng hoặc chờ duyệt về nháp; giữ ngày đăng đầu và người duyệt cũ', async () => {
    const { prisma, svc } = setup();
    for (const status of ['PUBLISHED', 'IN_REVIEW']) {
      prisma.article.findUnique.mockResolvedValue(row({ status, publishedAt: NOW }));
      await svc.unpublish('a1', 'admin-1');
    }
    for (const call of prisma.article.update.mock.calls) {
      expect(call[0].data).toEqual({ status: 'DRAFT', scheduledAt: null, updatedById: 'admin-1' });
    }
    expect(prisma.article.update).toHaveBeenCalledTimes(2);
  });

  it('huỷ hẹn bài chưa tới giờ: bỏ luôn ngày đăng vì mốc đó chưa từng xảy ra', async () => {
    const { prisma, svc } = setup();
    const at = new Date(Date.now() + 86_400_000);
    prisma.article.findUnique.mockResolvedValue(row({ status: 'PUBLISHED', scheduledAt: at, publishedAt: at }));
    await svc.unpublish('a1', 'admin-1');
    expect(prisma.article.update.mock.calls[0]![0].data).toEqual({ status: 'DRAFT', scheduledAt: null, publishedAt: null, contentUpdatedAt: expect.any(Date), updatedById: 'admin-1' });
  });

  it('bài đã là nháp: 400; không có: 404', async () => {
    const { prisma, svc } = setup();
    prisma.article.findUnique.mockResolvedValue(row());
    await expect(svc.unpublish('a1', 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
    prisma.article.findUnique.mockResolvedValue(null);
    await expect(svc.unpublish('x', 'admin-1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ArticlesService.claimsCheck (mở rộng)', () => {
  it('quét cả người viết, chuyên gia (CHẶN) và nhãn nguồn (CẢNH BÁO)', () => {
    const { svc } = setup();
    const r = svc.claimsCheck({ title: 'Mẹo', description: 'x', bodyHtml: '<p>ok</p>', bylineName: 'Chữa bệnh tại nhà', expertTitle: 'Bác sĩ', sources: [{ label: 'Viện dinh dưỡng' }] });
    expect(r.block).toEqual([{ field: 'byline', sentence: 'Chữa bệnh tại nhà' }]);
    expect(r.warn).toEqual(['viện']);
  });
});

describe('ArticlesService.claimsCheck', () => {
  it('trả {block, warn} theo bộ lọc 2 mức, quét cả FAQ', () => {
    const { svc } = setup();
    const r = svc.claimsCheck({ title: 'Mẹo', description: 'x', bodyHtml: '<p>Rau có vi khuẩn. Giúp chữa ho.</p>', faq: [{ q: 'An toàn không?', a: 'Có.' }] });
    expect(r.block).toEqual([{ field: 'body', sentence: 'Giúp chữa ho.' }]);
    expect(r.warn).toEqual(['vi khuẩn', 'an toàn']);
  });
});

describe('luật nhập liệu', () => {
  it('slug: chữ thường không dấu, số, gạch nối; chặn slug trùng đường dẫn API', () => {
    expect(assertArticleSlug('qua-tet-2027')).toBe('qua-tet-2027');
    for (const bad of ['Qua-Tet', 'quà-tết', 'a--b', '-a', 'a b', 'public-slugs', 'topics', 'for-product', 'video', 'chu-de']) expect(() => assertArticleSlug(bad)).toThrow(BadRequestException);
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

  it('FAQ: cắt khoảng trắng, bỏ cặp rỗng, tối đa 8 cặp, câu hỏi ≤ 200, trả lời ≤ 1000', () => {
    expect(normalizeFaq([{ q: ' a? ', a: ' b ' }, { q: '', a: 'x' }, { q: 'y', a: '  ' }])).toEqual([{ q: 'a?', a: 'b' }]);
    expect(normalizeFaq(undefined)).toEqual([]);
    expect(() => normalizeFaq(Array.from({ length: 9 }, (_, i) => ({ q: `q${i}`, a: 'a' })))).toThrow(BadRequestException);
    expect(() => normalizeFaq([{ q: 'q'.repeat(201), a: 'a' }])).toThrow(BadRequestException);
    expect(() => normalizeFaq([{ q: 'q', a: 'a'.repeat(1001) }])).toThrow(BadRequestException);
  });

  it('nguồn: tối đa 10, nhãn ≤ 120, URL chỉ http(s)', () => {
    expect(normalizeSources([{ label: ' WHO ', url: 'https://who.int/x' }])).toEqual([{ label: 'WHO', url: 'https://who.int/x' }]);
    expect(normalizeSources(undefined)).toEqual([]);
    for (const url of ['javascript:alert(1)', '/tuong-doi', 'mailto:a@b.c', 'ftp://x.y']) {
      expect(() => normalizeSources([{ label: 'x', url }])).toThrow(BadRequestException);
    }
    expect(() => normalizeSources([{ label: 'x'.repeat(121), url: 'https://a.b/' }])).toThrow(BadRequestException);
    expect(() => normalizeSources(Array.from({ length: 11 }, () => ({ label: 'x', url: 'https://a.b/' })))).toThrow(BadRequestException);
  });
});
