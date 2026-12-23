import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ArticlesService } from '../../src/modules/articles/articles.service';
import { resolveContentSource } from '../../src/modules/clips/content-source';

/** Gộp bài, chuyển hướng slug cũ và ẩn khỏi Google trên Postgres THẬT. Dòng tạo ra mang tiền tố `ard-` và được dọn sau mỗi ca. */
describe('ArticlesService: gộp bài, chuyển hướng, noindex (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: ArticlesService;
  let topicId: string;

  const catalog = { cardsByIds: async () => [], list: async () => ({ data: [] }) };
  const article = (name: string, over: Record<string, unknown> = {}) =>
    prisma.article.create({
      data: {
        slug: `ard-${name}`,
        title: `Bài ${name}`,
        description: 'Mô tả ngắn.',
        bodyHtml: `<p>Thân bài ${name}.</p>`,
        coverImage: 'https://img.test/a.jpg',
        topicId,
        productIds: ['ard-p1'],
        status: 'PUBLISHED',
        publishedAt: new Date('2026-12-01'),
        ...over,
      } as never,
    });
  const clean = async () => {
    await prisma.article.deleteMany({ where: { slug: { startsWith: 'ard-' } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: 'ard-' } } });
    await prisma.contentEvent.deleteMany({ where: { sessionId: { startsWith: 'ard-' } } });
  };
  const map = async () => Object.fromEntries((await svc.publicRedirects()).filter((r) => r.from.startsWith('ard-')).map((r) => [r.from, r.to]));
  const failed = async (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: { getStatus?: () => number }) => e.getStatus?.(),
    );

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    svc = new ArticlesService(prisma as never, catalog as never, { isEnabled: async () => false } as never);
    await clean();
    topicId = (await prisma.articleTopic.upsert({ where: { slug: 'ard-chu-de' }, create: { slug: 'ard-chu-de', name: 'Chủ đề', intro: 'Mở.' }, update: {} })).id;
  });
  afterEach(clean);
  afterAll(async () => {
    if (prisma) await prisma.articleTopic.deleteMany({ where: { slug: 'ard-chu-de' } });
    await moduleRef?.close();
  });

  it('gộp A vào B: A về nháp, slug A ra đúng bài B; bình luận và số liệu của A còn nguyên', async () => {
    const a = await article('a');
    const b = await article('b');
    await prisma.user.create({ data: { id: 'ard-u1', referralCode: 'ARDU1' } });
    await prisma.articleComment.create({ data: { articleId: a.id, userId: 'ard-u1', body: 'hay' } });
    await prisma.contentEvent.create({ data: { kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: a.id, sessionId: 'ard-s', platform: 'web' } });

    const merged = await svc.merge(a.id, b.id, 'admin1');
    expect(merged.status).toBe('DRAFT');
    expect(merged.redirectTo).toEqual({ slug: 'ard-b', title: 'Bài b', live: true });
    expect(await map()).toEqual({ 'ard-a': 'ard-b' });
    expect((await svc.getPublished('ard-a')).slug).toBe('ard-b');
    expect(await prisma.articleRedirect.findUniqueOrThrow({ where: { fromSlug: 'ard-a' } })).toMatchObject({ articleId: b.id, createdById: 'admin1', createdAt: expect.any(Date) });
    expect(await prisma.articleComment.count({ where: { articleId: a.id, status: 'PUBLISHED' } })).toBe(1);
    expect(await prisma.contentEvent.count({ where: { contentId: a.id } })).toBe(1);
    expect((await svc.publicSlugs()).map((s) => s.slug)).not.toContain('ard-a');
  });

  it('chuỗi A → B → C rút về một bước', async () => {
    const [a, b, c] = [await article('a'), await article('b'), await article('c')];
    await svc.merge(a.id, b.id, 'x');
    await svc.merge(b.id, c.id, 'x');
    expect(await map()).toEqual({ 'ard-a': 'ard-c', 'ard-b': 'ard-c' });
  });

  it('chặn: gộp vào chính nó, vào bài chưa đăng, vào bài đã gộp (vòng lặp), bài chưa từng đăng, bài không có', async () => {
    const [a, b] = [await article('a'), await article('b')];
    const draft = await article('nhap', { status: 'DRAFT', publishedAt: null });
    expect(await failed(svc.merge(a.id, a.id, 'x'))).toBe(400);
    expect(await failed(svc.merge(a.id, draft.id, 'x'))).toBe(400);
    expect(await failed(svc.merge(draft.id, a.id, 'x'))).toBe(400);
    expect(await failed(svc.merge(a.id, 'khong-co', 'x'))).toBe(404);
    await svc.merge(a.id, b.id, 'x');
    expect(await failed(svc.merge(b.id, a.id, 'x'))).toBe(400);
    expect(await map()).toEqual({ 'ard-a': 'ard-b' });
  });

  it('A → B, đăng lại A rồi B → A: không tự trỏ vào mình, không vòng', async () => {
    const [a, b] = [await article('a'), await article('b')];
    await svc.merge(a.id, b.id, 'x');
    await svc.publish(a.id, 'x');
    expect(await map()).toEqual({});
    expect((await svc.getPublished('ard-a')).slug).toBe('ard-a');
    await svc.merge(b.id, a.id, 'x');
    expect(await map()).toEqual({ 'ard-b': 'ard-a' });
  });

  it('đăng lại bài đã gộp: lấy lại cả slug cũ hơn của chính nó, slug cũ của bài đích ở nguyên', async () => {
    const [a, b] = [await article('a'), await article('b')];
    await svc.update(a.id, { slug: 'ard-a2' }, 'x', 'ADMIN');
    await svc.update(b.id, { slug: 'ard-b2' }, 'x', 'ADMIN');
    await svc.merge(a.id, b.id, 'x');
    expect(await map()).toEqual({ 'ard-a': 'ard-b2', 'ard-a2': 'ard-b2', 'ard-b': 'ard-b2' });
    await svc.publish(a.id, 'x', []);
    expect(await map()).toEqual({ 'ard-a': 'ard-a2', 'ard-b': 'ard-b2' });
    await svc.update(a.id, { slug: 'ard-a' }, 'x', 'ADMIN');
    expect(await map()).toEqual({ 'ard-a2': 'ard-a', 'ard-b': 'ard-b2' });
  });

  it('đơn đặt sau khi gộp hoặc đổi slug vẫn tính cho bài đang sống ở link khách đã đọc; đích bị gỡ thì không tính', async () => {
    const [a, b] = [await article('a'), await article('b')];
    const source = () => resolveContentSource(prisma, { type: 'ARTICLE', id: 'ard-a', at: new Date().toISOString() }, new Date());
    await svc.update(a.id, { slug: 'ard-a2' }, 'x', 'ADMIN');
    expect(await source()).toEqual({ type: 'ARTICLE', id: a.id });
    await svc.merge(a.id, b.id, 'x');
    expect(await source()).toEqual({ type: 'ARTICLE', id: b.id });
    await svc.unpublish(b.id, 'x');
    expect(await source()).toBeNull();
  });

  it('hai người cùng lúc gộp A → B và B → A: đúng một việc thành, luôn còn một bài đang đăng', async () => {
    const [a, b] = [await article('a'), await article('b')];
    const out = await Promise.allSettled([svc.merge(a.id, b.id, 'x'), svc.merge(b.id, a.id, 'y')]);
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.article.count({ where: { slug: { startsWith: 'ard-' }, status: 'PUBLISHED' } })).toBe(1);
    expect(Object.keys(await map())).toHaveLength(1);
  });

  it('gỡ bài đích sau khi gộp: ngừng chuyển hướng, slug cũ 404; đăng lại đích thì chuyển hướng sống lại', async () => {
    const [a, b] = [await article('a'), await article('b')];
    await svc.merge(a.id, b.id, 'x');
    await svc.unpublish(b.id, 'x');
    expect(await map()).toEqual({});
    expect(await failed(svc.getPublished('ard-a'))).toBe(404);
    expect((await svc.adminGet(a.id)).redirectTo).toEqual({ slug: 'ard-b', title: 'Bài b', live: false });
    await svc.publish(b.id, 'x');
    expect(await map()).toEqual({ 'ard-a': 'ard-b' });
  });

  it('đổi slug bài đã đăng hai lần: cả hai slug cũ đi thẳng tới slug mới nhất; đổi về slug đầu thì không tự trỏ', async () => {
    const a = await article('a');
    await svc.update(a.id, { slug: 'ard-a2' }, 'x', 'ADMIN');
    await svc.update(a.id, { slug: 'ard-a3' }, 'x', 'ADMIN');
    expect(await map()).toEqual({ 'ard-a': 'ard-a3', 'ard-a2': 'ard-a3' });
    await svc.update(a.id, { slug: 'ard-a' }, 'x', 'ADMIN');
    expect(await map()).toEqual({ 'ard-a2': 'ard-a', 'ard-a3': 'ard-a' });
    expect((await svc.getPublished('ard-a')).slug).toBe('ard-a');
  });

  it('gỡ về nháp, đổi slug rồi đăng lại: link cũ vẫn sang link mới; bài chưa từng đăng đổi slug thì không tạo gì', async () => {
    const a = await article('a');
    await svc.unpublish(a.id, 'x');
    await svc.update(a.id, { slug: 'ard-moi' }, 'x', 'ADMIN');
    expect(await map()).toEqual({});
    await svc.publish(a.id, 'x');
    expect(await map()).toEqual({ 'ard-a': 'ard-moi' });
    const n = await article('nhap', { status: 'DRAFT', publishedAt: null });
    await svc.update(n.id, { slug: 'ard-nhap-2' }, 'x', 'STAFF');
    expect(await prisma.articleRedirect.count({ where: { fromSlug: 'ard-nhap' } })).toBe(0);
  });

  it('bài đã gộp (nháp) đổi slug: link cũ vẫn sang bài đích', async () => {
    const [a, b] = [await article('a'), await article('b')];
    await svc.merge(a.id, b.id, 'x');
    await svc.update(a.id, { slug: 'ard-a2' }, 'x', 'ADMIN');
    expect(await map()).toEqual({ 'ard-a': 'ard-b' });
  });

  it('bài khác không lấy được slug đang chuyển hướng (tạo mới và đổi slug đều 409)', async () => {
    const [a, b] = [await article('a'), await article('b')];
    await svc.update(a.id, { slug: 'ard-a2' }, 'x', 'ADMIN');
    expect(await failed(svc.update(b.id, { slug: 'ard-a' }, 'x', 'ADMIN'))).toBe(409);
    expect(await failed(svc.create({ slug: 'ard-a', title: 't', description: 'd', bodyHtml: '<p>x</p>' }, 'x'))).toBe(409);
  });

  it('bài đang đăng luôn thắng chuyển hướng trùng slug (dòng ghi thẳng bằng script)', async () => {
    const [a, b] = [await article('a'), await article('b')];
    await prisma.articleRedirect.create({ data: { fromSlug: a.slug, articleId: b.id } });
    expect(await map()).toEqual({});
    expect((await svc.getPublished(a.slug)).slug).toBe('ard-a');
  });

  it('noindex: vẫn đọc được và có trong danh sách kèm cờ, nhưng không có trong slug của sitemap; cột NULL coi như không ẩn', async () => {
    const a = await article('a');
    await article('null', { noindex: null });
    await svc.update(a.id, { noindex: true }, 'x', 'ADMIN');
    expect((await svc.getPublished('ard-a')).noindex).toBe(true);
    const listed = (await svc.listPublished(1, 50, 'ard-chu-de')).data;
    expect(listed.find((r) => r.slug === 'ard-a')?.noindex).toBe(true);
    const slugs = (await svc.publicSlugs()).map((s) => s.slug);
    expect(slugs).toContain('ard-null');
    expect(slugs).not.toContain('ard-a');
  });
});
