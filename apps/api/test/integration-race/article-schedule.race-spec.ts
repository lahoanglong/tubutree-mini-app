import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ArticleCommentsService } from '../../src/modules/articles/article-comments.service';
import { ArticleTopicsService } from '../../src/modules/articles/article-topics.service';
import { ArticlesService } from '../../src/modules/articles/articles.service';
import { ClipsService } from '../../src/modules/clips/clips.service';
import { resolveContentSource } from '../../src/modules/clips/content-source';

/**
 * Bài Cẩm nang hẹn giờ trên Postgres THẬT: trước mốc thì vắng ở TỪNG lối ra công khai, tới mốc thì tự hiện mà không có gì ghi vào DB.
 * Đồng hồ là `Date` giả (chỉ Date, hẹn giờ của driver DB vẫn chạy thật). Dòng tạo ra mang tiền tố `ahg` và được dọn sau.
 */
const VN_7AM = new Date('2027-01-05T07:00:00+07:00');
const BEFORE = new Date(VN_7AM.getTime() - 1);
const HEN = 'ahgid-hen';

describe('Bài Cẩm nang hẹn giờ (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let articles: ArticlesService;
  let topics: ArticleTopicsService;
  let comments: ArticleCommentsService;
  let clips: ClipsService;

  const at = (d: Date) => jest.setSystemTime(d);
  const slugs = (rows: { slug: string }[]) => rows.map((r) => r.slug).filter((s) => s.startsWith('ahg-'));
  const stored = () => prisma.article.findUniqueOrThrow({ where: { id: HEN } });

  const clean = async () => {
    await prisma.shortVideo.deleteMany({ where: { id: { startsWith: 'ahg' } } });
    await prisma.article.deleteMany({ where: { slug: { startsWith: 'ahg-' } } });
    await prisma.articleTopic.deleteMany({ where: { slug: { startsWith: 'ahg-' } } });
    await prisma.product.deleteMany({ where: { id: { startsWith: 'ahg' } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: 'ahg' } } });
  };

  const make = (key: string, over: Record<string, unknown>) =>
    prisma.article.create({
      data: {
        id: `ahgid-${key}`,
        slug: `ahg-${key}`,
        title: 'Bài thử',
        description: 'Mô tả thử.',
        coverImage: 'https://img.test/a.jpg',
        bodyHtml: '<p>Nội dung thử.</p>',
        topicId: 'ahg-t',
        productIds: ['ahgp1'],
        status: 'PUBLISHED',
        ...over,
      } as never,
    });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    articles = new ArticlesService(prisma as never, { cardsByIds: async () => [], list: async () => ({ data: [] }) } as never, { isEnabled: async () => false } as never);
    topics = new ArticleTopicsService(prisma as never);
    comments = new ArticleCommentsService(prisma as never, { get: async (key: string, dflt: unknown) => (key === 'articles.comments_enabled' ? true : dflt) } as never);
    clips = new ClipsService(prisma as never, { cardsByIds: async () => [] } as never, {} as never);
  });

  beforeEach(async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'],
    });
    at(new Date(VN_7AM.getTime() - 3 * 86_400_000));
    await clean();
    await prisma.product.create({
      data: { id: 'ahgp1', pancakeId: 'ahg-1', brand: 'X', slug: 'ahg-nuoc-rua', name: 'Nước rửa', description: 'd', basePrice: 100000, isActive: true, approvalStatus: 'APPROVED' } as never,
    });
    await prisma.articleTopic.create({ data: { id: 'ahg-t', slug: 'ahg-chu-de', name: 'Chủ đề thử', intro: 'Đoạn mở.', isActive: true } as never });
    await make('dang', { publishedAt: new Date('2026-12-01T00:00:00Z') });
    await make('hen', { focusKeyword: 'xyzhengio', scheduledAt: VN_7AM, publishedAt: VN_7AM, contentUpdatedAt: VN_7AM });
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    if (prisma) await clean();
    await moduleRef?.close();
  });

  const source = (id: string) => resolveContentSource(prisma, { type: 'ARTICLE', id, at: new Date().toISOString() }, new Date()).then((r) => r !== null);

  /** Mỗi lối ra trả true khi bài hẹn giờ lộ ra ở đó. Thêm lối ra mới của bài thì thêm một dòng. */
  const EXITS: Record<string, () => Promise<boolean>> = {
    'trang bài': () => articles.getPublished('ahg-hen').then(() => true, () => false),
    'danh sách': async () => slugs((await articles.listPublished(1, 50)).data).includes('ahg-hen'),
    'tổng số bài của danh sách': async () => (await articles.listPublished(1, 50, 'ahg-chu-de')).meta.total === 2,
    'tìm kiếm': async () => slugs((await articles.listPublished(1, 50, undefined, 'xyzhengio')).data).includes('ahg-hen'),
    'danh sách của chủ đề': async () => slugs((await articles.listPublished(1, 50, 'ahg-chu-de')).data).includes('ahg-hen'),
    'số bài của trang chủ đề': async () => (await topics.getPublic('ahg-chu-de')).articleCount === 2,
    'số bài trong danh sách chủ đề': async () => (await topics.listPublic()).find((t) => t.slug === 'ahg-chu-de')!.articleCount === 2,
    sitemap: async () => slugs(await articles.publicSlugs()).includes('ahg-hen'),
    'bài liên quan của bài khác': async () => slugs((await articles.getPublished('ahg-dang')).related).includes('ahg-hen'),
    'bài liên quan của sản phẩm': async () => slugs(await articles.relatedForProduct('ahg-nuoc-rua')).includes('ahg-hen'),
    'nguồn nội dung của đơn (mã bài)': () => source(HEN),
    'nguồn nội dung của đơn (slug)': () => source('ahg-hen'),
    'bình luận của bài': () => comments.list('ahg-hen', {}).then(() => true, () => false),
    'số bình luận theo slug': async () => 'ahg-hen' in (await comments.counts(['ahg-hen'])).counts,
  };

  it.each(Object.keys(EXITS))('%s: vắng tới 1 ms trước 07:00 giờ Việt Nam, có mặt đúng 07:00', async (name) => {
    at(BEFORE);
    expect(await EXITS[name]!()).toBe(false);
    at(VN_7AM);
    expect(await EXITS[name]!()).toBe(true);
  });

  it('tới giờ tự hiện: không dòng nào đổi giữa hai lần đọc; ngày đăng khách thấy là giờ hẹn và bài đứng đầu danh sách', async () => {
    const before = await stored();
    at(VN_7AM);
    const shown = await articles.getPublished('ahg-hen');
    expect(shown.publishedAt).toBe('2027-01-05T00:00:00.000Z');
    expect(slugs((await articles.listPublished(1, 50)).data)[0]).toBe('ahg-hen');
    expect(await stored()).toEqual(before);
  });

  it('hẹn giờ qua publish: lưu đúng mốc 07:00 Việt Nam ở cả giờ hẹn, ngày đăng và ngày sửa; ghi người duyệt', async () => {
    await prisma.article.update({ where: { id: HEN }, data: { status: 'IN_REVIEW', scheduledAt: null, publishedAt: null } });
    await articles.publish(HEN, 'admin-1', [], undefined, '2027-01-05T07:00:00+07:00');
    expect(await stored()).toMatchObject({ status: 'PUBLISHED', scheduledAt: VN_7AM, publishedAt: VN_7AM, contentUpdatedAt: VN_7AM, reviewedById: 'admin-1' });
    at(BEFORE);
    expect(await EXITS['trang bài']!()).toBe(false);
  });

  it('thích bình luận cũ của bài đã gỡ rồi hẹn giờ lại: 404 tới khi bài hiện', async () => {
    await prisma.user.create({ data: { id: 'ahgu1', phone: '0900000771', referralCode: 'AHGU1', zaloId: 'ahg-z1', phoneVerifiedAt: new Date() } as never });
    await prisma.user.create({ data: { id: 'ahgu2', phone: '0900000772', referralCode: 'AHGU2', zaloId: 'ahg-z2', phoneVerifiedAt: new Date() } as never });
    await prisma.articleComment.create({ data: { id: 'ahg-c1', articleId: HEN, userId: 'ahgu1', body: 'Hay', status: 'PUBLISHED' } });
    at(BEFORE);
    await expect(comments.setLike('ahgu2', 'ahg-c1', true)).rejects.toThrow('Không tìm thấy bình luận.');
    at(VN_7AM);
    await expect(comments.setLike('ahgu2', 'ahg-c1', true)).resolves.toMatchObject({ liked: true });
  });

  it('video chỉ gắn bài hẹn giờ chưa tới: chưa đăng được; bài hiện rồi thì được', async () => {
    await prisma.shortVideo.create({
      data: {
        id: 'ahg-v1', storageKey: 'ahg/1.mp4', mp4Url: 'https://v.test/1.mp4', posterUrl: 'https://v.test/1.jpg', durationSec: 5, width: 9, height: 16, bytes: 1,
        articleId: HEN, createdAt: new Date('2026-12-01T00:00:00Z'),
      },
    });
    at(BEFORE);
    await expect(clips.publish('ahg-v1', 'admin-1')).rejects.toThrow(/Chưa đăng được/);
    at(VN_7AM);
    await expect(clips.publish('ahg-v1', 'admin-1')).resolves.toMatchObject({ status: 'PUBLISHED' });
  });

  it('sửa nội dung bài đã hẹn: rời lịch, về chờ duyệt và không tự hiện khi tới giờ; duyệt lại thì hiện', async () => {
    await articles.update(HEN, { bodyHtml: '<p>Bản sửa chưa ai duyệt.</p>' }, 'admin-2', 'ADMIN');
    expect(await stored()).toMatchObject({ status: 'IN_REVIEW', scheduledAt: null, publishedAt: null, warnAck: [] });
    at(VN_7AM);
    for (const name of Object.keys(EXITS)) expect([name, await EXITS[name]!()]).toEqual([name, false]);
    at(BEFORE);
    await articles.publish(HEN, 'admin-1', [], undefined, VN_7AM.toISOString());
    at(VN_7AM);
    expect(await EXITS['trang bài']!()).toBe(true);
  });

  it('huỷ hẹn: về nháp, xoá giờ hẹn và ngày đăng tương lai; đăng ngay sau đó lấy ngày hôm nay', async () => {
    const now = new Date('2027-01-03T03:00:00Z');
    at(now);
    await articles.unpublish(HEN, 'admin-1');
    expect(await stored()).toMatchObject({ status: 'DRAFT', scheduledAt: null, publishedAt: null, contentUpdatedAt: now });
    await articles.publish(HEN, 'admin-1', []);
    expect((await articles.getPublished('ahg-hen')).publishedAt).toBe(now.toISOString());
  });

  it('đổi giờ sớm hơn: hiện theo giờ mới, ngày đăng theo giờ mới', async () => {
    const earlier = new Date('2027-01-04T19:30:00+07:00');
    await articles.publish(HEN, 'admin-1', [], undefined, earlier.toISOString());
    at(new Date(earlier.getTime() - 1));
    expect(await EXITS['trang bài']!()).toBe(false);
    at(earlier);
    expect((await articles.getPublished('ahg-hen')).publishedAt).toBe('2027-01-04T12:30:00.000Z');
  });

  it('cột giờ lưu UTC, không lệch khi phiên Postgres chạy múi giờ Việt Nam', async () => {
    const rows = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL TimeZone = 'Asia/Ho_Chi_Minh'`);
      return tx.$queryRaw<{ s: string }[]>`SELECT to_char("scheduledAt", 'YYYY-MM-DD HH24:MI') AS s FROM articles WHERE id = ${HEN}`;
    });
    expect(rows[0]!.s).toBe('2027-01-05 00:00');
  });
});
