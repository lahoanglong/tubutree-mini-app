import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ArticlesService } from '../../src/modules/articles/articles.service';
import { resolveContentSource } from '../../src/modules/clips/content-source';

/**
 * Hẹn giờ đăng gặp gộp bài và chuyển hướng slug cũ, trên Postgres THẬT. Tới giờ hẹn không có gì ghi vào DB, nên slug cũ phải đổi đích ngay trong câu đọc.
 * Đồng hồ là `Date` giả (chỉ Date). Dòng tạo ra mang tiền tố `ars-` và được dọn sau mỗi ca.
 */
const T = new Date('2027-01-05T07:00:00+07:00');
const BEFORE = new Date(T.getTime() - 1);
const START = new Date(T.getTime() - 3 * 86_400_000);

describe('ArticlesService: hẹn giờ và chuyển hướng (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: ArticlesService;
  let topicId: string;

  const at = (d: Date) => jest.setSystemTime(d);
  const article = (name: string, over: Record<string, unknown> = {}) =>
    prisma.article.create({
      data: {
        slug: `ars-${name}`,
        title: `Bài ${name}`,
        description: 'Mô tả ngắn.',
        bodyHtml: `<p>Thân bài ${name}.</p>`,
        coverImage: 'https://img.test/a.jpg',
        topicId,
        productIds: ['ars-p1'],
        status: 'PUBLISHED',
        publishedAt: new Date('2026-12-01'),
        ...over,
      } as never,
    });
  const schedule = (id: string) => svc.publish(id, 'x', [], undefined, T.toISOString());
  const clean = () => prisma.article.deleteMany({ where: { slug: { startsWith: 'ars-' } } });
  const failed = async (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: { getStatus?: () => number }) => e.getStatus?.() ?? e,
    );

  /** Một slug dẫn tới đâu ở cả ba lối đọc: bảng 301 của web, trang bài (Mini App và lối dự phòng của web), nguồn nội dung của đơn. Ba lối phải khớp nhau. */
  const leadsTo = async (name: string): Promise<string | null> => {
    const slug = `ars-${name}`;
    const table = (await svc.publicRedirects()).find((r) => r.from === slug)?.to ?? null;
    const page = await svc.getPublished(slug).then(
      (a) => a.slug,
      () => null,
    );
    const source = await resolveContentSource(prisma, { type: 'ARTICLE', id: slug, at: new Date().toISOString() }, new Date());
    const sold = source ? (await prisma.article.findUniqueOrThrow({ where: { id: source.id } })).slug : null;
    expect({ slug, sold }).toEqual({ slug, sold: page });
    expect({ slug, table }).toEqual({ slug, table: page === slug ? null : page });
    return page?.replace('ars-', '') ?? null;
  };
  /** A từng mang slug `a0`, rồi `a`, rồi gộp vào B. */
  const mergedPair = async () => {
    const [a, b] = [await article('a0'), await article('b')];
    await svc.update(a.id, { slug: 'ars-a' }, 'x', 'ADMIN');
    await svc.merge(a.id, b.id, 'x');
    return { a, b };
  };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    svc = new ArticlesService(prisma as never, { cardsByIds: async () => [], list: async () => ({ data: [] }) } as never, { isEnabled: async () => false } as never);
    await clean();
    topicId = (await prisma.articleTopic.upsert({ where: { slug: 'ars-chu-de' }, create: { slug: 'ars-chu-de', name: 'Chủ đề', intro: 'Mở.' }, update: {} })).id;
  });
  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'],
    });
    at(START);
  });
  afterEach(async () => {
    jest.useRealTimers();
    await clean();
  });
  afterAll(async () => {
    if (prisma) await prisma.articleTopic.deleteMany({ where: { slug: 'ars-chu-de' } });
    await moduleRef?.close();
  });

  describe('bài hẹn giờ chưa tới không làm đích gộp', () => {
    it('gộp vào bài đang hẹn: 400 và không đổi gì; tới giờ thì gộp được', async () => {
      const a = await article('a');
      const s = await article('s', { status: 'IN_REVIEW', publishedAt: null });
      await schedule(s.id);
      at(BEFORE);
      expect(await failed(svc.merge(a.id, s.id, 'x'))).toBe(400);
      expect(await leadsTo('a')).toBe('a');
      at(T);
      await svc.merge(a.id, s.id, 'x');
      expect(await leadsTo('a')).toBe('s');
    });

    it('bài đang hẹn mà chưa từng đăng thì cũng không gộp đi được: chưa có link cũ nào', async () => {
      const b = await article('b');
      const s = await article('s', { status: 'IN_REVIEW', publishedAt: null });
      await schedule(s.id);
      expect(await failed(svc.merge(s.id, b.id, 'x'))).toBe(400);
      expect(await prisma.article.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: 'PUBLISHED', scheduledAt: T });
    });
  });

  describe('link cũ không dẫn sớm tới bài hẹn giờ', () => {
    it('bài đích bị gỡ rồi hẹn đăng lại: link cũ 404 tới 1 ms trước giờ, đúng giờ thì sống lại', async () => {
      const { a, b } = await mergedPair();
      await svc.unpublish(b.id, 'x');
      await schedule(b.id);
      at(BEFORE);
      expect([await leadsTo('a'), await leadsTo('a0'), await leadsTo('b')]).toEqual([null, null, null]);
      expect((await svc.adminGet(a.id)).redirectTo).toMatchObject({ slug: 'ars-b', live: false });
      at(T);
      expect([await leadsTo('a'), await leadsTo('a0'), await leadsTo('b')]).toEqual(['b', 'b', 'b']);
      expect((await svc.adminGet(a.id)).redirectTo).toMatchObject({ slug: 'ars-b', live: true });
    });
  });

  describe('đăng lại bài đã gộp kèm giờ hẹn', () => {
    it('trước giờ mọi slug cũ vẫn sang bài đích; đúng giờ thì quay về, không dòng nào đổi trong DB', async () => {
      const { a } = await mergedPair();
      await schedule(a.id);
      const rows = () => prisma.articleRedirect.findMany({ where: { fromSlug: { startsWith: 'ars-' } }, orderBy: { fromSlug: 'asc' } });
      const before = await rows();
      at(BEFORE);
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual(['b', 'b']);
      expect((await svc.adminGet(a.id)).redirectTo).toMatchObject({ slug: 'ars-b', live: true });
      at(T);
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual(['a', 'a']);
      expect((await svc.adminGet(a.id)).redirectTo).toBeNull();
      expect(await rows()).toEqual(before);
    });

    it('đích gộp bị gỡ trong lúc chờ: slug cũ vẫn quay về khi bài hiện', async () => {
      const { a, b } = await mergedPair();
      await schedule(a.id);
      await svc.unpublish(b.id, 'x');
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual([null, null]);
      at(T);
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual(['a', 'a']);
    });

    it('huỷ hẹn: slug cũ ở nguyên bài đích, và vẫn gộp sang bài khác được', async () => {
      const { a } = await mergedPair();
      const c = await article('c');
      await schedule(a.id);
      await svc.unpublish(a.id, 'x');
      at(T);
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual(['b', 'b']);
      await svc.merge(a.id, c.id, 'x');
      expect(await leadsTo('a')).toBe('c');
    });

    it('sửa slug lúc đang hẹn: link cũ vẫn sang bài đích, không về bài chưa hiện', async () => {
      const { a } = await mergedPair();
      await schedule(a.id);
      await svc.update(a.id, { slug: 'ars-a2' }, 'x', 'ADMIN');
      expect([await leadsTo('a'), await leadsTo('a0'), await leadsTo('a2')]).toEqual(['b', 'b', null]);
      await schedule(a.id);
      at(T);
      expect([await leadsTo('a'), await leadsTo('a0'), await leadsTo('a2')]).toEqual(['a2', 'a2', 'a2']);
    });

    it('bài đã hiện theo lịch rồi bị gỡ: slug của nó 404 như bài gỡ, không quay lại bài đích cũ', async () => {
      const { a } = await mergedPair();
      await schedule(a.id);
      at(T);
      await svc.unpublish(a.id, 'x');
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual([null, null]);
    });

    it('bài đã hiện theo lịch rồi gộp sang bài thứ ba: mọi slug của nó đi theo, bài rời lịch', async () => {
      const { a } = await mergedPair();
      const c = await article('c');
      await schedule(a.id);
      at(T);
      await svc.merge(a.id, c.id, 'x');
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual(['c', 'c']);
      expect(await prisma.article.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: 'DRAFT', scheduledAt: null });
    });

    it('bài đã hiện theo lịch lấy lại được slug cũ của chính nó', async () => {
      const { a } = await mergedPair();
      await schedule(a.id);
      expect(await failed(svc.update(a.id, { slug: 'ars-a0' }, 'x', 'ADMIN'))).toBe(409);
      at(T);
      expect(await failed(svc.update(a.id, { slug: 'ars-a0' }, 'x', 'ADMIN'))).toBeNull();
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual(['a0', 'a0']);
    });

    it('bài đích cũ gộp tiếp sau khi bài đã hiện theo lịch: không kéo slug của bài đi theo', async () => {
      const { a, b } = await mergedPair();
      const c = await article('c');
      await schedule(a.id);
      at(T);
      await svc.merge(b.id, c.id, 'x');
      expect([await leadsTo('a'), await leadsTo('a0'), await leadsTo('b')]).toEqual(['a', 'a', 'c']);
    });
  });

  describe('sau khi bài đã hiện theo lịch, hai admin làm cùng lúc', () => {
    /** Dịch vụ mà giữa lúc đọc bài và lúc ghi có người khác chen vào. */
    const interrupted = (between: () => Promise<unknown>) => {
      const article = new Proxy(prisma.article, {
        get: (d, k) =>
          k === 'findUnique'
            ? async (args: never) => {
                const cur = await prisma.article.findUnique(args);
                await between();
                return cur;
              }
            : Reflect.get(d, k),
      });
      const db = new Proxy(prisma, {
        get: (t, k) => {
          if (k === 'article') return article;
          const v: unknown = Reflect.get(t, k);
          return typeof v === 'function' ? v.bind(t) : v;
        },
      });
      return new ArticlesService(db as never, { cardsByIds: async () => [] } as never, { isEnabled: async () => false } as never);
    };

    it('gỡ bài chen với gộp bài: lần gỡ thua (409), link cũ vẫn sang bài giữ lại', async () => {
      const { a } = await mergedPair();
      const c = await article('c');
      await schedule(a.id);
      at(T);
      expect(await failed(interrupted(() => svc.merge(a.id, c.id, 'x')).unpublish(a.id, 'y'))).toBe(409);
      expect([await leadsTo('a'), await leadsTo('a0')]).toEqual(['c', 'c']);
    });

    it('gỡ bài chen với đổi slug: lần gỡ thua (409), link cũ vẫn mở ra bài', async () => {
      const { a } = await mergedPair();
      await schedule(a.id);
      at(T);
      expect(await failed(interrupted(() => svc.update(a.id, { slug: 'ars-a2' }, 'x', 'ADMIN')).unpublish(a.id, 'y'))).toBe(409);
      expect([await leadsTo('a'), await leadsTo('a0'), await leadsTo('a2')]).toEqual(['a2', 'a2', 'a2']);
    });

    it('bài đích cũ không lấy được slug đang mở ra bài đã hiện lại', async () => {
      const { a, b } = await mergedPair();
      await schedule(a.id);
      at(T);
      expect(await failed(svc.update(b.id, { slug: 'ars-a0' }, 'x', 'ADMIN'))).toBe(409);
      expect([await leadsTo('a0'), await leadsTo('b')]).toEqual(['a', 'b']);
    });

    it('gộp bài đang hẹn (từng hiện): rời lịch, không giữ ngày nào ở tương lai', async () => {
      const { a } = await mergedPair();
      const c = await article('c');
      await schedule(a.id);
      await svc.merge(a.id, c.id, 'x');
      const row = await prisma.article.findUniqueOrThrow({ where: { id: a.id } });
      expect(row).toMatchObject({ status: 'DRAFT', scheduledAt: null, publishedAt: null });
      expect(row.contentUpdatedAt.getTime()).toBeLessThanOrEqual(START.getTime());
    });
  });

  describe('bài từng đăng (chưa gộp) được hẹn đăng lại', () => {
    it('huỷ hẹn rồi đổi slug và đăng: link khách đã lưu vẫn mở ra bài', async () => {
      const a = await article('a');
      await svc.unpublish(a.id, 'x');
      await schedule(a.id);
      expect((await svc.adminGet(a.id)).redirectTo).toBeNull();
      await svc.unpublish(a.id, 'x');
      await svc.update(a.id, { slug: 'ars-a2' }, 'x', 'ADMIN');
      expect([await leadsTo('a'), await leadsTo('a2')]).toEqual([null, null]);
      await svc.publish(a.id, 'x');
      expect([await leadsTo('a'), await leadsTo('a2')]).toEqual(['a2', 'a2']);
    });

    it('huỷ hẹn rồi đổi slug đi, về, đi tiếp: link khách đã lưu vẫn còn, và bài vẫn gộp được', async () => {
      const [a, b] = [await article('a'), await article('b')];
      await svc.unpublish(a.id, 'x');
      await schedule(a.id);
      await svc.unpublish(a.id, 'x');
      for (const slug of ['ars-a2', 'ars-a', 'ars-a3']) await svc.update(a.id, { slug }, 'x', 'ADMIN');
      expect(await failed(svc.create({ slug: 'ars-a', title: 'Bài khác', description: 'Mô tả.', bodyHtml: '<p>Thân.</p>' } as never, 'x'))).toBe(409);
      await svc.publish(a.id, 'x');
      expect([await leadsTo('a'), await leadsTo('a3')]).toEqual(['a3', 'a3']);
      await svc.merge(a.id, b.id, 'x');
      expect([await leadsTo('a'), await leadsTo('a3')]).toEqual(['b', 'b']);
    });

    it('bài hẹn giờ chưa từng đăng đổi slug: không giữ chỗ slug khách chưa từng thấy', async () => {
      const s = await article('s', { status: 'IN_REVIEW', publishedAt: null });
      await schedule(s.id);
      await svc.update(s.id, { slug: 'ars-s2' }, 'x', 'ADMIN');
      expect(await prisma.articleRedirect.count({ where: { fromSlug: 'ars-s' } })).toBe(0);
    });
  });
});
