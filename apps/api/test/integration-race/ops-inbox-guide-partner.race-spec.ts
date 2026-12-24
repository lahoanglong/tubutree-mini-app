import { PrismaService } from '../../src/prisma/prisma.service';
import { ChodeliPartnerFailedOrders } from '../../src/modules/integrations/chodeli/chodeli-partner-failed-orders';
import { OpsInboxService } from '../../src/modules/ops/ops-inbox.service';

/** Ba thẻ Hôm nay trên Postgres thật: số đếm và mốc cũ nhất đúng với dữ liệu, và hai chỉ mục mới có trong DB sau migrate. */
describe('OpsInboxService: đơn đối tác, bài và bình luận Cẩm nang (real Postgres)', () => {
  let prisma: PrismaService;
  let inbox: OpsInboxService;
  const tag = `itinbox${Date.now().toString(36)}`;
  const min = 60_000;
  const now = Date.now();

  const read = async () => {
    const { items } = await inbox.counts({ role: 'ADMIN' });
    return new Map(items.map((i) => [i.key, i]));
  };
  const cleanup = async () => {
    await prisma.partnerOrderPush.deleteMany({ where: { orderCode: { startsWith: tag } } });
    await prisma.article.deleteMany({ where: { slug: { startsWith: tag } } });
    await prisma.user.deleteMany({ where: { referralCode: tag } });
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const queue = { getFailed: async () => [] } as never;
    inbox = new OpsInboxService(prisma, { countOverdue: async () => 0, countStoresToSettle: async () => 0 } as never, undefined, undefined, new ChodeliPartnerFailedOrders(queue, prisma));
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('chỉ đếm bài chờ duyệt, bình luận chờ duyệt và đơn chưa rõ quá 30 phút chưa ai kiểm', async () => {
    const before = await read();
    const user = await prisma.user.create({ data: { fullName: tag, referralCode: tag } });
    const article = (key: string, status: 'DRAFT' | 'IN_REVIEW') =>
      prisma.article.create({ data: { slug: `${tag}-${key}`, title: key, description: 'd', bodyHtml: '<p>a</p>', status } });
    await article('cho', 'IN_REVIEW');
    const draft = await article('nhap', 'DRAFT');
    const comment = (status: 'PENDING' | 'PUBLISHED' | 'HIDDEN') =>
      prisma.articleComment.create({ data: { articleId: draft.id, userId: user.id, body: 'b', status, createdAt: new Date('2020-01-02T00:00:00Z') } });
    await comment('PENDING');
    await comment('PENDING');
    await comment('PUBLISHED');
    await comment('HIDDEN');
    // updatedAt để Prisma đặt là lúc này, như sau khi bộ quét báo rồi dời mốc: đơn vẫn phải nằm trên thẻ.
    const push = (key: string, ageMs: number, extra: { pushState?: string; ackedAt?: Date; pushInFlightUntil?: Date } = {}) =>
      prisma.partnerOrderPush.create({ data: { orderCode: `${tag}-${key}`, ...extra, createdAt: new Date(now - ageMs) } });
    await push('cu', 60 * min);
    await push('moi', 5 * min);
    await push('dang-gui', 60 * min, { pushInFlightUntil: new Date(now + 60 * min) });
    await push('kiem', 60 * min, { ackedAt: new Date() });
    await push('xong', 60 * min, { pushState: 'CONFIRMED' });

    const after = await read();
    const added = (k: 'articlesInReview' | 'articleCommentsPending' | 'partnerPushFailed') => (after.get(k)?.count ?? 0) - (before.get(k)?.count ?? 0);
    expect(added('articlesInReview')).toBe(1);
    expect(added('articleCommentsPending')).toBe(2);
    expect(added('partnerPushFailed')).toBe(1);
    expect(after.get('articleCommentsPending')?.oldestAt).toBe('2020-01-02T00:00:00.000Z');
  });

  it('migration đã tạo hai chỉ mục', async () => {
    const rows = await prisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname::text FROM pg_indexes WHERE indexname IN ('article_comments_status_createdAt_idx', 'partner_order_pushes_pushState_createdAt_idx')`;
    expect(rows).toHaveLength(2);
  });
});
