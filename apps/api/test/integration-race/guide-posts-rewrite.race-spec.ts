import { PrismaClient } from '@prisma/client';
import { ArticlesService } from '../../src/modules/articles/articles.service';
import type { GuidePost } from '../../src/modules/articles/guide-posts-publish.core';
import { GUIDE_REWRITE_BATCH, applyRewrite, planRewrite, planUndo, snapshotRewrite, undoRewrite, type GuideContent, type GuideRewriteBundle } from '../../src/modules/articles/guide-posts-rewrite.core';

/** Lệnh viết lại, thêm và gộp bài Cẩm nang trên Postgres THẬT. Mọi dòng mang tiền tố `gpr` và được dọn sau. */
const db = new PrismaClient();
const articles = new ArticlesService(db as never, null as never, { isEnabled: async () => false } as never);
const site = new ArticlesService(db as never, { cardsByIds: async () => [], list: async () => ({ data: [] }) } as never, { isEnabled: async () => false } as never);

const words = (seed: string) => Array.from({ length: 640 }, (_, i) => `${seed}q${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`).join(' ');
const post = (slug: string, link: string, over: Partial<GuidePost> = {}): GuidePost => ({
  slug,
  title: `Tiêu đề mới ${slug}`,
  description: `Mô tả mới ${slug}`,
  bodyHtml: `<p>Bài mới nói về từ khoá ${slug} cho người đọc trong nhà.</p><p>${words(slug.slice(-1))}</p><p><a href="/cam-nang/${link}">bài kia</a> và <a href="/san-pham/gpr-mon">món</a></p>`,
  coverImage: `https://anh.vn/${slug}.jpg`,
  coverAlt: 'Ảnh mới',
  focusKeyword: `từ khoá ${slug}`,
  topicSlug: 'gpr-chu-de',
  productSlugs: ['gpr-mon'],
  faq: [{ q: 'Hỏi gì?', a: 'Đáp vậy.' }],
  sources: [{ label: 'Hãng', url: 'https://hang.vn/mon' }],
  warnAck: [],
  ...over,
});

/** Có xuống dòng trong blockquote như bài chuyển từ blog: bộ lọc HTML bỏ đi, nên lùi phải tự trả lại. */
const OLD = '<blockquote>\n<p>Bài cũ dẫn tổ chức ngoài, có chữ bác sĩ.</p>\n</blockquote>';
const PATCH_OLD = '<p>Giữ câu này.</p><p>Bỏ câu này.</p>';
const base = (slug: string, bodyHtml: string): GuideContent => ({ title: `Cũ ${slug}`, description: 'Mô tả cũ', bodyHtml, coverImage: 'https://anh.vn/cu.jpg', coverAlt: null, topicId: 'gpr-t', focusKeyword: null, productIds: ['gpr-p'], faq: [], sources: [] });
const bundle = (over: Partial<GuideRewriteBundle> = {}): GuideRewriteBundle => ({
  posts: [post('gpr-sua', 'gpr-moi'), post('gpr-moi', 'gpr-sua')],
  base: { 'gpr-sua': base('gpr-sua', OLD), 'gpr-va': base('gpr-va', PATCH_OLD), 'gpr-an': base('gpr-an', OLD) },
  patches: [{ slug: 'gpr-va', find: '<p>Bỏ câu này.</p>', replace: '', warnAck: [] }],
  merges: [{ from: 'gpr-an', to: 'gpr-moi' }],
  ...over,
});

const clean = async () => {
  await db.articleRedirect.deleteMany({ where: { fromSlug: { startsWith: 'gpr' } } });
  await db.article.deleteMany({ where: { slug: { startsWith: 'gpr' } } });
  await db.product.deleteMany({ where: { id: { startsWith: 'gpr' } } });
  await db.articleTopic.deleteMany({ where: { id: { startsWith: 'gpr' } } });
};
const live = (slug: string, bodyHtml: string) =>
  db.article.create({
    data: { slug, title: `Cũ ${slug}`, description: 'Mô tả cũ', bodyHtml, coverImage: 'https://anh.vn/cu.jpg', topicId: 'gpr-t', productIds: ['gpr-p'], status: 'PUBLISHED', publishedAt: new Date('2026-12-01T00:00:00Z'), createdById: 'chu', updatedById: 'chu' },
  });
const rows = () => db.article.findMany({ where: { slug: { startsWith: 'gpr' } }, orderBy: { slug: 'asc' } });
const row = (slug: string) => db.article.findUnique({ where: { slug } });
const redirects = () => db.articleRedirect.findMany({ where: { fromSlug: { startsWith: 'gpr' } }, select: { fromSlug: true, article: { select: { slug: true } } } });

beforeEach(async () => {
  await clean();
  await db.articleTopic.create({ data: { id: 'gpr-t', slug: 'gpr-chu-de', name: 'Chủ đề', intro: 'i', isActive: true } as never });
  await db.product.create({
    data: {
      id: 'gpr-p',
      slug: 'gpr-mon',
      pancakeId: 'gpr-p',
      brand: 'X',
      name: 'Món',
      description: 'd',
      basePrice: 1000,
      isActive: true,
      approvalStatus: 'APPROVED',
      variations: { create: { id: 'gpr-v', pancakeId: 'gpr-v', sku: 'gpr-v', name: 'v', retailPrice: 1000, stock: 5, isActive: true, attributes: {} } },
    } as never,
  });
  await live('gpr-sua', OLD);
  await live('gpr-va', PATCH_OLD);
  await live('gpr-an', OLD);
});
afterAll(async () => {
  await clean();
  await db.$disconnect();
});

const content = (a: { title: string; description: string; bodyHtml: string; coverImage: string | null; productIds: string[]; status: string; publishedAt: Date | null }) => ({
  title: a.title,
  description: a.description,
  bodyHtml: a.bodyHtml,
  coverImage: a.coverImage,
  productIds: a.productIds,
  status: a.status,
  publishedAt: a.publishedAt,
});

describe('viết lại Cẩm nang', () => {
  it('chạy thử nêu đủ việc và không ghi gì', async () => {
    const before = await rows();
    const plan = await planRewrite(db, bundle());
    expect(plan.problems).toEqual([]);
    expect(plan.steps.map((s) => [s.slug, s.action])).toEqual([
      ['gpr-moi', 'create'],
      ['gpr-sua', 'update'],
      ['gpr-va', 'patch'],
      ['gpr-an', 'merge'],
    ]);
    expect(await rows()).toEqual(before);
  });

  it('ghi: sửa giữ slug và ngày đăng, thêm bài mới, gộp bài ẩn sang bài mới; chạy lại không đổi gì', async () => {
    await applyRewrite(db, articles, bundle());
    expect(await row('gpr-sua')).toMatchObject({ title: 'Tiêu đề mới gpr-sua', status: 'PUBLISHED', publishedAt: new Date('2026-12-01T00:00:00Z'), createdById: 'chu', updatedById: GUIDE_REWRITE_BATCH, sources: [{ label: 'Hãng', url: 'https://hang.vn/mon' }] });
    expect((await row('gpr-va'))?.bodyHtml).toBe('<p>Giữ câu này.</p>');
    expect(await site.getPublished('gpr-moi')).toMatchObject({ title: 'Tiêu đề mới gpr-moi' });
    expect((await row('gpr-an'))?.status).toBe('DRAFT');
    expect(await redirects()).toEqual([{ fromSlug: 'gpr-an', article: { slug: 'gpr-moi' } }]);

    const after = await rows();
    const again = await planRewrite(db, bundle());
    expect(again.steps.map((s) => s.action)).toEqual(['none', 'none', 'none', 'none']);
    await applyRewrite(db, articles, bundle());
    expect(await rows()).toEqual(after);
  });

  it('lùi: chữ cũ, bài ẩn hiện lại, hết chuyển hướng, bài mới về nháp; nạp lại được', async () => {
    const before = (await rows()).map(content);
    const snap = JSON.parse(JSON.stringify(await snapshotRewrite(db, bundle())));
    await applyRewrite(db, articles, bundle());

    const applied = await rows();
    expect((await planUndo(db, bundle(), snap)).steps.filter((s) => s.action !== 'none')).toHaveLength(4);
    expect(await rows()).toEqual(applied);

    expect((await undoRewrite(db, articles, bundle(), snap)).problems).toEqual([]);
    expect((await rows()).filter((a) => a.slug !== 'gpr-moi').map(content)).toEqual(before);
    expect((await row('gpr-moi'))?.status).toBe('DRAFT');
    expect(await redirects()).toEqual([]);
    expect((await planUndo(db, bundle(), snap)).steps.every((s) => s.action === 'none')).toBe(true);

    await applyRewrite(db, articles, bundle());
    expect((await row('gpr-moi'))?.status).toBe('PUBLISHED');
  });

  it('lùi: bài có người sửa sau khi nạp thì giữ nguyên và báo, bài khác vẫn lùi', async () => {
    const snap = await snapshotRewrite(db, bundle());
    await applyRewrite(db, articles, bundle());
    await db.article.update({ where: { slug: 'gpr-sua' }, data: { title: 'Chủ sửa tay', updatedById: 'chu' } });
    const plan = await undoRewrite(db, articles, bundle(), snap);
    expect(plan.problems).toEqual([expect.stringContaining('gpr-sua: đã có người sửa'), expect.stringContaining('gpr-moi: giữ lại vì gpr-sua có link')]);
    expect(await row('gpr-sua')).toMatchObject({ title: 'Chủ sửa tay' });
    expect((await row('gpr-an'))?.status).toBe('PUBLISHED');
    expect((await row('gpr-moi'))?.status).toBe('PUBLISHED');
  });

  it('lùi: bài đã gộp không hiện lại được thì bài đích ở lại, link cũ vẫn chuyển hướng', async () => {
    const snap = await snapshotRewrite(db, bundle());
    await applyRewrite(db, articles, bundle());
    await db.product.deleteMany({ where: { id: 'gpr-p' } });
    const plan = await undoRewrite(db, articles, bundle(), snap);
    expect(plan.problems).toEqual(expect.arrayContaining([expect.stringContaining('gpr-an: chưa lùi được'), expect.stringContaining('gpr-moi: giữ lại')]));
    expect((await row('gpr-moi'))?.status).toBe('PUBLISHED');
    expect(await redirects()).toEqual([{ fromSlug: 'gpr-an', article: { slug: 'gpr-moi' } }]);
  });

  it.each([
    ['bài đang đăng đã bị sửa sau lúc chủ duyệt', async () => (await db.article.update({ where: { slug: 'gpr-sua' }, data: { bodyHtml: '<p>Khác</p>' } }), bundle()), 'gpr-sua: bài đã đổi'],
    ['bài sẽ ẩn đã bị sửa', async () => (await db.article.update({ where: { slug: 'gpr-an' }, data: { bodyHtml: '<p>Khác</p>' } }), bundle()), 'gpr-an: bài đã đổi'],
    ['đoạn cần bỏ không còn', async () => bundle({ patches: [{ slug: 'gpr-va', find: 'không có', replace: '', warnAck: [] }] }), 'gpr-va: không thấy đúng một đoạn'],
    ['món hết hàng', async () => (await db.variation.updateMany({ where: { productId: 'gpr-p' }, data: { stock: 0 } }), bundle()), 'hết hàng'],
    ['đích gộp không có trong đợt và không đang đăng', async () => bundle({ merges: [{ from: 'gpr-an', to: 'gpr-khong-co' }] }), 'gpr-an: bài đích'],
    ['bài mới trỏ tới bài sắp ẩn', async () => bundle({ posts: [post('gpr-sua', 'gpr-moi'), post('gpr-moi', 'gpr-an')] }), '/cam-nang/gpr-an'],
    ['có chữ cảnh báo chưa ai đọc', async () => bundle({ posts: [post('gpr-sua', 'gpr-moi', { description: 'Hỏi bác sĩ nhé' }), post('gpr-moi', 'gpr-sua')] }), 'bác sĩ'],
    ['slug mới đã có bài người khác soạn', async () => (await db.article.create({ data: { slug: 'gpr-moi', title: 'x', description: 'd', bodyHtml: '<p>x</p>', createdById: 'u1' } }), bundle()), 'gpr-moi: slug đã có'],
  ])('%s: cả lượt không ghi', async (_name, make, reason) => {
    const b = await make();
    const before = await rows();
    await expect(applyRewrite(db, articles, b)).rejects.toThrow(reason);
    expect(await rows()).toEqual(before);
  });
});
