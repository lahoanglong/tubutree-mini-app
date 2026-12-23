import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SearchZeroResultsService } from '../../src/modules/catalog/search-synonyms-zero-results.service';
import { ArticleIdeasService } from '../../src/modules/article-ideas/article-ideas.service';
import { ARTICLE_IDEA_SEEDS } from '../../src/modules/article-ideas/article-idea.seeds';
import type { ArticleIdeaListQuery } from '../../src/modules/article-ideas/dto/article-idea.dto';

/**
 * Hàng đợi chủ đề bài viết trên Postgres THẬT: nạp hai lần và hai lượt cùng lúc không sinh trùng, cụm có số điện thoại không vào bảng, lượt tìm không cộng dồn,
 * nối sản phẩm còn hàng, trạng thái "đã đăng" suy ra từ bài, bấm viết hai lần chỉ ra một bài.
 */
describe('ArticleIdeasService (real Postgres)', () => {
  let prisma: PrismaService;
  let svc: ArticleIdeasService;
  const tag = `itidea${Date.now().toString(36)}`;
  const now = new Date();
  const list = (q: Partial<ArticleIdeaListQuery> = {}) => svc.list({ page: 1, limit: 100, ...q } as ArticleIdeaListQuery, now);
  const search = (q: string, who: string, eventName = 'search_zero_result', resultsCount = 0) =>
    prisma.analyticsEvent.create({
      data: { eventId: randomUUID(), eventName, platform: 'web', anonymousId: `${tag}-${who}`, occurredAt: new Date(now.getTime() - 3_600_000), props: { q, resultsCount } },
    });
  const product = async (key: string, name: string, stock: number) => {
    const p = await prisma.product.create({
      data: {
        brand: 'IT',
        slug: `${tag}-${key}`,
        name,
        description: 'd',
        basePrice: 1000,
        isActive: true,
        approvalStatus: 'APPROVED',
        variations: { create: [{ name: 'Mặc định', sku: `${tag}-${key}`, retailPrice: 1000, stock, isActive: true, attributes: {} }] },
      },
    });
    return p.id;
  };

  const cleanup = async () => {
    await prisma.articleIdea.deleteMany({});
    await prisma.article.deleteMany({ where: { OR: [{ slug: { startsWith: 'itidea' } }, { createdById: tag }] } });
    await prisma.analyticsEvent.deleteMany({ where: { anonymousId: { startsWith: tag } } });
    await prisma.product.deleteMany({ where: { slug: { startsWith: tag } } });
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    svc = new ArticleIdeasService(prisma, new SearchZeroResultsService(prisma));
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  let stockedId = '';
  it('nạp lần đầu: đủ nguồn, gộp cụm khác dấu, bỏ cụm có số điện thoại và cụm một người gõ, nối sản phẩm còn hàng trước', async () => {
    await product('het', 'Quạt trầm zeta hết hàng', 0);
    stockedId = await product('con', 'Quạt trầm zeta', 5);
    await search('quạt trầm zeta', 'a');
    await search('quat tram zeta', 'b');
    await search('gọi 0912 345 678', 'a');
    await search('gọi 0912 345 678', 'b');
    await search('địa chỉ nhà riêng', 'a');
    const r = await svc.sync(now);
    expect(r.created).toBeGreaterThanOrEqual(ARTICLE_IDEA_SEEDS.length);

    const rows = await prisma.articleIdea.findMany();
    const mine = rows.filter((x) => x.dedupeKey === 'quat tram zeta');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ searchCount: 2, sources: ['ZERO_RESULT'], status: 'IDEA' });
    expect(mine[0]?.productIds[0]).toBe(stockedId);
    expect(rows.flatMap((x) => [x.keyword, x.dedupeKey, ...x.aliases]).join('|')).not.toMatch(/0912|345|riêng|rieng/);
    expect(rows.some((x) => x.sources.includes('LEGACY_BLOG'))).toBe(true);
  });

  it('nạp lần hai không sinh dòng mới, không đổi số; có thêm lượt tìm thì thay số chứ không cộng dồn', async () => {
    const before = await prisma.articleIdea.count();
    expect(await svc.sync(now)).toMatchObject({ created: 0, updated: 0 });
    await search('quạt trầm zeta', 'c');
    expect(await svc.sync(now)).toMatchObject({ created: 0, updated: 1 });
    expect(await prisma.articleIdea.count()).toBe(before);
    expect(await prisma.articleIdea.findUnique({ where: { dedupeKey: 'quat tram zeta' } })).toMatchObject({ searchCount: 3 });
  });

  it('hai lượt nạp cùng lúc trên bảng trống chỉ ra một bộ', async () => {
    const before = await prisma.articleIdea.count();
    await prisma.articleIdea.deleteMany({});
    const [a, b] = await Promise.all([svc.sync(now), svc.sync(now)]);
    expect(a.created + b.created).toBe(before);
    expect(await prisma.articleIdea.count()).toBe(before);
  });

  it('thêm tay: trùng gần giống báo 409, số điện thoại báo 400', async () => {
    await expect(svc.create({ keyword: 'Quat tram ZETA' }, tag)).rejects.toMatchObject({ status: 409 });
    await expect(svc.create({ keyword: 'gọi 0912.345.678' }, tag)).rejects.toMatchObject({ status: 400 });
  });

  it('bỏ rồi nạp lại vẫn là đã bỏ', async () => {
    const idea = await prisma.articleIdea.findUniqueOrThrow({ where: { dedupeKey: 'quat tram zeta' } });
    await svc.setStatus(idea.id, 'DROPPED', tag);
    await svc.sync(now);
    expect((await prisma.articleIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe('DROPPED');
    await svc.setStatus(idea.id, 'IDEA', tag);
  });

  it('chưa duyệt không viết được; duyệt rồi bấm hai lần cùng lúc chỉ ra một bài nháp trống', async () => {
    const idea = await prisma.articleIdea.findUniqueOrThrow({ where: { dedupeKey: 'quat tram zeta' } });
    await expect(svc.startDraft(idea.id, tag)).rejects.toMatchObject({ status: 409 });
    await svc.setStatus(idea.id, 'APPROVED', tag);
    const [a, b] = await Promise.all([svc.startDraft(idea.id, tag), svc.startDraft(idea.id, tag)]);
    expect(a.articleId).toBe(b.articleId);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(await prisma.article.findMany({ where: { createdById: tag } })).toEqual([
      expect.objectContaining({ status: 'DRAFT', bodyHtml: '', slug: 'quat-tram-zeta', title: 'Quạt trầm zeta', focusKeyword: 'quạt trầm zeta', productIds: expect.arrayContaining([stockedId]) }),
    ]);
    await expect(svc.setStatus(idea.id, 'DROPPED', tag)).rejects.toMatchObject({ status: 409 });
  });

  it('"đã đăng" theo trạng thái bài gắn kèm; gỡ bài thì về "đang viết"', async () => {
    const idea = await prisma.articleIdea.findUniqueOrThrow({ where: { dedupeKey: 'quat tram zeta' } });
    const has = async (status: 'WRITING' | 'PUBLISHED') => (await list({ status })).data.some((d) => d.id === idea.id && d.status === status);
    expect(await has('WRITING')).toBe(true);
    await prisma.article.update({ where: { id: idea.articleId ?? '' }, data: { status: 'PUBLISHED' } });
    expect([await has('WRITING'), await has('PUBLISHED')]).toEqual([false, true]);
    const { counts } = await list();
    expect(counts.PUBLISHED).toBe(1);
    await prisma.article.update({ where: { id: idea.articleId ?? '' }, data: { status: 'DRAFT' } });
    expect(await has('WRITING')).toBe(true);
  });

  it('danh sách: đánh dấu đã có bài và trùng blog cũ, ghim lên đầu, điểm giảm dần, phân trang không sót', async () => {
    await prisma.article.create({ data: { slug: `${tag}-tay`, title: 'x', description: '', bodyHtml: '', focusKeyword: 'rửa tay đúng cách', createdById: tag } });
    const all = await list({ status: 'IDEA' });
    expect(all.data.find((d) => d.keyword === 'rửa tay đúng cách')?.covering?.slug).toBe(`${tag}-tay`);
    expect(all.data.find((d) => d.keyword === 'nước rửa chén sinh học')?.legacyOverlap).toContain('nước rửa chén sinh học');
    const last = all.data[all.data.length - 1];
    if (!last) throw new Error('danh sách rỗng');
    await svc.update(last.id, { pinned: true });
    const p1 = await list({ status: 'IDEA', limit: 10 });
    const p2 = await list({ status: 'IDEA', limit: 10, page: 2 });
    expect(p1.data[0]?.id).toBe(last.id);
    const rest = p1.data.slice(1).map((d) => d.score);
    expect(rest).toEqual([...rest].sort((x, y) => y - x));
    expect(new Set([...p1.data, ...p2.data].map((d) => d.id)).size).toBe(20);
    expect(p1.meta.total).toBe(all.meta.total);
  });

  it('gắn bài đã có: ý tưởng sang đang viết, gỡ ra thì về đã duyệt và bài còn nguyên', async () => {
    const idea = await prisma.articleIdea.findUniqueOrThrow({ where: { dedupeKey: 'cach dung rua tay' } });
    const art = await prisma.article.findUniqueOrThrow({ where: { slug: `${tag}-tay` } });
    await svc.link(idea.id, art.id, tag);
    expect(await prisma.articleIdea.findUnique({ where: { id: idea.id } })).toMatchObject({ status: 'WRITING', articleId: art.id });
    await svc.setStatus(idea.id, 'APPROVED', tag);
    expect(await prisma.articleIdea.findUnique({ where: { id: idea.id } })).toMatchObject({ status: 'APPROVED', articleId: null });
    expect(await prisma.article.count({ where: { id: art.id } })).toBe(1);
  });
});
