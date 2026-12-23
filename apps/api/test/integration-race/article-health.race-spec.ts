import { ArticleHealthService } from '../../src/modules/articles/article-health.service';
import { HEALTH_CONFIG_KEYS } from '../../src/modules/articles/article-health.rules';
import type { ArticleSearchStats, SearchWindow } from '../../src/modules/articles/article-search-stats';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createOrder, createUser, pinConfig, randCode } from './helpers';

const DAY_MS = 86_400_000;
const NOW = new Date('2017-06-30T05:00:00Z');
const ago = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);

/** Bảng sức khoẻ bài viết trên Postgres thật: kỳ đo theo từng bài, luật doanh thu, nguồn Google cắm ngoài. */
describe('ArticleHealthService.board', () => {
  let prisma: PrismaService;
  const tag = `ith${randCode(8).toLowerCase()}`;
  const articleIds: string[] = [];
  const orderIds: string[] = [];
  const userIds: string[] = [];

  const search = (pages: Record<string, { impressions: number; clicks: number }> | null): ArticleSearchStats => ({
    window: async (days): Promise<SearchWindow | null> => (pages ? { from: `kỳ ${days}`, to: '2017-06-30', pages: new Map(Object.entries(pages)) } : null),
  });
  const board = async (pages: Parameters<typeof search>[0] = null) => {
    const out = await new ArticleHealthService(prisma, new SystemConfigService(prisma), search(pages)).board(NOW);
    return { ...out, by: new Map(out.items.filter((r) => articleIds.includes(r.id)).map((r) => [r.id, r])) };
  };
  const mkArticle = async (key: string, over: Record<string, unknown> = {}) => {
    const at = (over.publishedAt as Date | undefined) ?? ago(200);
    const a = await prisma.article.create({
      data: { slug: `${tag}-${key}`, title: `Bài ${key}`, description: 'x', bodyHtml: '<p>x</p>', status: 'PUBLISHED', productIds: ['p1'], focusKeyword: `${tag} ${key}`, publishedAt: at, contentUpdatedAt: at, reviewedAt: at, createdAt: at, ...over },
    });
    articleIds.push(a.id);
    return a;
  };
  const events = (contentId: string, kind: 'ARTICLE_VIEW' | 'PRODUCT_TAP' | 'ADD_TO_CART', n: number, at: Date, contentType: 'ARTICLE' | 'VIDEO' = 'ARTICLE', platform = 'web') =>
    prisma.contentEvent.createMany({ data: Array.from({ length: n }, () => ({ kind, contentType, contentId, sessionId: tag, platform, createdAt: at })) });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    // Web đã đo lượt bấm từ 150 ngày trước; Mini App mới đo từ 40 ngày trước.
    await events(`${tag}-moc`, 'PRODUCT_TAP', 1, ago(150));
    await events(`${tag}-moc`, 'PRODUCT_TAP', 1, ago(40), 'ARTICLE', 'miniapp');
  });

  afterAll(async () => {
    await prisma.$transaction([
      prisma.contentEvent.deleteMany({ where: { sessionId: tag } }),
      prisma.returnRequest.deleteMany({ where: { orderId: { in: orderIds } } }),
      prisma.order.deleteMany({ where: { id: { in: orderIds } } }),
      prisma.user.deleteMany({ where: { id: { in: userIds } } }),
      prisma.article.deleteMany({ where: { id: { in: articleIds } } }),
    ]);
    await prisma.$disconnect();
  });

  it('chỉ liệt kê bài đang đăng, kể cả bài chưa có sự kiện nào', async () => {
    const quiet = await mkArticle('im');
    const draft = await mkArticle('nhap', { status: 'DRAFT' });
    const { by } = await board();
    expect(by.has(draft.id)).toBe(false);
    expect(by.get(quiet.id)).toMatchObject({ views: 0, productTaps: 0, addToCarts: 0, orders: 0, revenue: 0, google: null, ageDays: 200, milestone: 90, windowDays: 90 });
  });

  it('kỳ đo theo mốc của từng bài: sự kiện trước kỳ và của video trùng mã không tính', async () => {
    const mid = await mkArticle('56', { publishedAt: ago(60) });
    await events(mid.id, 'ARTICLE_VIEW', 60, ago(50));
    await events(mid.id, 'ARTICLE_VIEW', 5, ago(58));
    await events(mid.id, 'ARTICLE_VIEW', 7, ago(3));
    await events(mid.id, 'ARTICLE_VIEW', 9, ago(3), 'VIDEO');
    await events(mid.id, 'PRODUCT_TAP', 2, ago(3));
    await events(mid.id, 'ADD_TO_CART', 1, ago(3));
    const { by } = await board();
    expect(by.get(mid.id)).toMatchObject({ milestone: 56, windowDays: 56, views: 67, productTaps: 2, addToCarts: 1, verdict: 'KEEP' });
  });

  it('kỳ đo bắt đầu đúng 00:00 giờ Việt Nam, không phải 00:00 UTC', async () => {
    const a = await mkArticle('nua-dem', { publishedAt: ago(40) });
    await events(a.id, 'ARTICLE_VIEW', 1, new Date('2017-06-02T16:59:59Z'));
    await events(a.id, 'ARTICLE_VIEW', 10, new Date('2017-06-02T17:00:00Z'));
    expect((await board()).by.get(a.id)).toMatchObject({ windowDays: 28, views: 10 });
  });

  it('nơi nào chưa đo lượt bấm đủ kỳ thì lượt xem ở đó không được tính là "không ai bấm"', async () => {
    const mini90 = await mkArticle('mini-90');
    const mini28 = await mkArticle('mini-28', { publishedAt: ago(35) });
    const web90 = await mkArticle('web-90');
    await events(mini90.id, 'ARTICLE_VIEW', 60, ago(3), 'ARTICLE', 'miniapp');
    await events(mini28.id, 'ARTICLE_VIEW', 60, ago(3), 'ARTICLE', 'miniapp');
    await events(web90.id, 'ARTICLE_VIEW', 60, ago(3));
    const { by } = await board();
    expect(by.get(mini90.id)).toMatchObject({ views: 60, verdict: 'NOT_ENOUGH_DATA', reasons: [{ code: 'TAPS_UNMEASURED' }] });
    expect(by.get(mini28.id)).toMatchObject({ verdict: 'REFRESH', reasons: [{ code: 'NO_PRODUCT_TAP' }] });
    expect(by.get(web90.id)).toMatchObject({ verdict: 'REFRESH', reasons: [{ code: 'NO_PRODUCT_TAP' }] });
  });

  it('bài nhập từ blog giữ ngày đăng gốc: tuổi tính từ ngày vào hệ thống', async () => {
    const moved = await mkArticle('blog', { publishedAt: ago(900), createdAt: ago(10), contentUpdatedAt: ago(700), reviewedAt: null });
    const { by } = await board({});
    expect(by.get(moved.id)).toMatchObject({ ageDays: 10, milestone: null, windowDays: 28, verdict: 'NOT_ENOUGH_DATA' });
  });

  it('sửa bài hoặc đăng lại thì đo lại từ mốc đó', async () => {
    const edited = await mkArticle('sua', { contentUpdatedAt: ago(30) });
    const again = await mkArticle('dang-lai', { reviewedAt: ago(4) });
    const { by } = await board({});
    expect(by.get(edited.id)).toMatchObject({ ageDays: 200, unchangedDays: 30, milestone: 28 });
    expect(by.get(again.id)).toMatchObject({ unchangedDays: 4, verdict: 'NOT_ENOUGH_DATA' });
  });

  it('đơn và doanh thu cùng luật với Hiệu quả: đơn huỷ và đơn ngoài kỳ không tính, thanh toán tách đơn là 1', async () => {
    const a = await mkArticle('don');
    const buyer = await createUser(prisma, { role: 'CUSTOMER', createdAt: ago(200) });
    userIds.push(buyer.id);
    const mk = async (over: Partial<Parameters<typeof createOrder>[1]>) => {
      const o = await createOrder(prisma, { userId: buyer.id, createdAt: ago(5), contentSourceType: 'ARTICLE', contentSourceId: a.id, status: 'CONFIRMED', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', total: 10_000, subtotal: 10_000, ...over });
      orderIds.push(o.id);
      return o;
    };
    const group = `grp-${randCode(8)}`;
    const partlyReturned = await mk({ checkoutGroup: group });
    await prisma.returnRequest.create({ data: { orderId: partlyReturned.id, userId: buyer.id, reason: 'x', status: 'APPROVED', refundAmount: 3_000, shippingRefund: 1_000 } });
    await mk({ checkoutGroup: group });
    await mk({ status: 'CANCELLED' });
    await mk({ createdAt: ago(95) });
    const { by } = await board();
    expect(by.get(a.id)).toMatchObject({ orders: 1, revenue: 16_000 });

    const old = await mkArticle('don-cu', { contentUpdatedAt: ago(30) });
    await mk({ contentSourceId: old.id, createdAt: ago(60) });
    const rival = await mkArticle('trung-don-cu', { focusKeyword: `${tag} don-cu` });
    await events(rival.id, 'ARTICLE_VIEW', 80, ago(3));
    const kept = (await board()).by;
    expect(kept.get(old.id)).toMatchObject({ orders: 0, revenue: 0, verdict: 'MERGE', mergeInto: null });
    expect(kept.get(rival.id)!.mergeInto).toBe(old.id);

    const seen = await mkArticle('trung-don', { focusKeyword: `${tag} don` });
    await events(seen.id, 'ARTICLE_VIEW', 80, ago(3));
    const merged = (await board()).by;
    expect(merged.get(seen.id)).toMatchObject({ verdict: 'MERGE', mergeInto: a.id });
    expect(merged.get(a.id)).toMatchObject({ verdict: 'MERGE', mergeInto: null });
  });

  it('có dữ liệu Google: bài vắng trong bảng là 0 lượt hiện và có thể bị đề xuất ẩn; không có dữ liệu thì không bao giờ', async () => {
    const dead = await mkArticle('vang');
    const seen = await mkArticle('hien');
    const withGoogle = await board({ [seen.slug]: { impressions: 1_000, clicks: 1 } });
    expect(withGoogle.google).toBe(true);
    expect(withGoogle.by.get(dead.id)).toMatchObject({ google: { impressions: 0, clicks: 0 }, verdict: 'HIDE' });
    expect(withGoogle.by.get(seen.id)).toMatchObject({ google: { impressions: 1_000, clicks: 1 }, verdict: 'REFRESH' });

    const without = await board(null);
    expect(without.google).toBe(false);
    expect(without.items.filter((r) => r.verdict === 'HIDE')).toEqual([]);
  });

  it('ngưỡng đọc từ cấu hình', async () => {
    const a = await mkArticle('nguong');
    await events(a.id, 'ARTICLE_VIEW', 20, ago(3));
    expect((await board()).by.get(a.id)!.verdict).toBe('NOT_ENOUGH_DATA');
    const restore = await pinConfig(prisma, HEALTH_CONFIG_KEYS.minViews, 20);
    try {
      const out = await board();
      expect(out.thresholds.minViews).toBe(20);
      expect(out.by.get(a.id)!.verdict).toBe('REFRESH');
    } finally {
      await restore();
    }
  });

  // Đo tay trên máy dev, không chạy ở CI vì giờ chạy phụ thuộc máy: ARTICLE_HEALTH_PERF=1.
  (process.env.ARTICLE_HEALTH_PERF ? it : it.skip)('500 bài, 300.000 sự kiện, 5.000 đơn: dưới 300 ms', async () => {
    const id = `${tag}p`;
    const buyer = await createUser(prisma, { role: 'CUSTOMER' });
    userIds.push(buyer.id);
    try {
      await prisma.$executeRaw`
        INSERT INTO articles (id, slug, title, description, "bodyHtml", status, "focusKeyword", "productIds", "publishedAt", "contentUpdatedAt", "createdAt", "updatedAt")
        SELECT ${id} || i, ${id} || '-' || i, 'Bài đo ' || i, 'x', repeat('nội dung ', 2000), 'PUBLISHED', 'cách làm sạch món đồ số ' || i, ARRAY['p1'], ${ago(200)}, ${ago(200)}, ${ago(200)}, ${ago(200)}
        FROM generate_series(1, 500) i`;
      await prisma.$executeRaw`
        INSERT INTO content_events (id, kind, "contentType", "contentId", "sessionId", platform, "createdAt")
        SELECT ${id} || 'e' || i, (CASE WHEN i % 10 = 0 THEN 'PRODUCT_TAP' ELSE 'ARTICLE_VIEW' END)::"ContentEventKind", 'ARTICLE', ${id} || (1 + i % 500), ${tag}, 'web', ${NOW}::timestamp - (i % 180) * interval '1 day'
        FROM generate_series(1, 300000) i`;
      const o = await createOrder(prisma, { userId: buyer.id, createdAt: ago(5), contentSourceType: 'ARTICLE', contentSourceId: `${id}1`, status: 'CONFIRMED', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID', total: 10_000, subtotal: 10_000 });
      orderIds.push(o.id);
      const cols = await prisma.$queryRaw<{ c: string }[]>`SELECT quote_ident(column_name) AS c FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'orders' AND is_generated = 'NEVER' AND column_name NOT IN ('id', 'code', 'contentSourceId')`;
      const list = cols.map((c) => c.c).join(', ');
      await prisma.$executeRawUnsafe(
        `INSERT INTO orders (id, code, "contentSourceId", ${list}) SELECT $1 || 'o' || i, $1 || 'o' || i, $1 || (1 + i % 500), ${list} FROM orders, generate_series(1, 5000) i WHERE id = $2`,
        id,
        o.id,
      );
      await prisma.$executeRawUnsafe('ANALYZE articles, content_events, orders');
      const service = new ArticleHealthService(prisma, new SystemConfigService(prisma), search({}));
      const ms: number[] = [];
      for (let i = 0; i < 10; i++) {
        const t0 = performance.now();
        const out = await service.board(NOW);
        ms.push(Math.round(performance.now() - t0));
        expect(out.items.length).toBeGreaterThanOrEqual(500);
      }
      process.stdout.write(`\n[article-health perf] ms từng lượt: ${ms.join(', ')}\n`);
      expect(Math.max(...ms)).toBeLessThan(300);
    } finally {
      await prisma.$executeRaw`DELETE FROM orders WHERE id LIKE ${`${id}o%`}`;
      await prisma.$executeRaw`DELETE FROM articles WHERE id LIKE ${`${id}%`}`;
    }
  });
});
