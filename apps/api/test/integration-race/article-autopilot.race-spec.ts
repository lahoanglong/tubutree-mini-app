import { PrismaService } from '../../src/prisma/prisma.service';
import { ArticleAutopilotService } from '../../src/modules/article-autopilot/article-autopilot.service';
import { goodReply, KEYWORD } from '../../src/modules/article-autopilot/article-autopilot.fixtures';
import { AnthropicCallError } from '../../src/modules/ai-advisor/anthropic.client';
import { ArticleIdeasService } from '../../src/modules/article-ideas/article-ideas.service';
import { ArticleHealthService } from '../../src/modules/articles/article-health.service';
import { ArticleQualityService } from '../../src/modules/articles/article-quality.service';
import { ArticlesService } from '../../src/modules/articles/articles.service';
import { publicArticleWhere } from '../../src/modules/articles/public-article';

/**
 * Máy tự soạn bài Cẩm nang trên Postgres THẬT, AI giả: cờ tắt thì không làm gì; đủ 2 bài một tuần, một tin; không bài nào hiện với khách khi chưa ai duyệt;
 * duyệt xong thì tới giờ mới hiện; trần tiền không vượt kể cả hai lượt cùng lúc; bài hỏng không được lưu.
 */
const NOW = new Date('2027-01-05T23:40:00.000Z'); // 06:40 thứ Tư 06/01 giờ VN
const TAG = 'itauto';
const USAGE = { inputTokens: 3000, outputTokens: 4000 };

describe('ArticleAutopilotService (real Postgres)', () => {
  let prisma: PrismaService;
  let articles: ArticlesService;
  let config: Record<string, unknown>;
  const complete = jest.fn();
  const notify = jest.fn();
  let configured = true;
  // notifyAdmins báo tối đa 20 admin, DB chung có thể còn hơn 20 admin của spec khác: xét tin của một người nhận bất kỳ.
  const toOneAdmin = () => notify.mock.calls.filter((c) => c[0] === notify.mock.calls[0]![0]);

  const make = () => {
    const cfg = { get: async (key: string, dflt: unknown) => config[key] ?? dflt } as never;
    const client = { isConfigured: () => configured, modelId: () => 'claude-sonnet-5-5', complete } as never;
    const health = new ArticleHealthService(prisma, cfg, { window: async () => null } as never);
    return new ArticleAutopilotService(prisma, cfg, client, new ArticleIdeasService(prisma, {} as never), new ArticleQualityService(prisma, cfg), health, { notify } as never);
  };
  const answer = (over: Parameters<typeof goodReply>[0] = {}) => async (_s: string, user: string, _m: number, _t: number, opts: { onUsage: (u: typeof USAGE) => void }) => {
    opts.onUsage(USAGE);
    // Mỗi ý tưởng một bài: AI giả viết đúng từ khoá và món nó nhận được.
    const data = JSON.parse(user.slice(user.indexOf('{'), user.lastIndexOf('</du_lieu>'))) as { tuKhoaChinh: string; mon: { slug: string }[] };
    return goodReply({ keyword: data.tuKhoaChinh, title: `Mẹo ${data.tuKhoaChinh}`, slug: data.mon[0]!.slug, ...over });
  };

  const cleanup = async () => {
    await prisma.articleAiRun.deleteMany({});
    await prisma.articleIdea.deleteMany({});
    await prisma.article.deleteMany({ where: { productIds: { has: `${TAG}-p` } } });
    await prisma.articleTopic.deleteMany({ where: { id: TAG } });
    await prisma.product.deleteMany({ where: { id: { startsWith: TAG } } });
    await prisma.user.deleteMany({ where: { id: TAG } });
  };
  const idea = (keyword: string, over: Record<string, unknown> = {}) =>
    prisma.articleIdea.create({ data: { keyword, dedupeKey: keyword, cluster: 'NHA_SACH', sources: ['EDITORIAL'], productIds: [`${TAG}-p`], ...over } as never });
  const mine = () => prisma.article.findMany({ where: { productIds: { has: `${TAG}-p` } }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    articles = new ArticlesService(prisma as never, { cardsByIds: async () => [] } as never, { isEnabled: async () => false } as never);
  });
  beforeEach(async () => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'] });
    await cleanup();
    config = { 'articles.auto_draft_enabled': true };
    configured = true;
    complete.mockReset().mockImplementation(answer());
    notify.mockReset().mockResolvedValue(undefined);
    await prisma.user.create({ data: { id: TAG, role: 'ADMIN', referralCode: TAG } as never });
    await prisma.articleTopic.create({ data: { id: TAG, slug: `${TAG}-nha-sach`, name: 'Nhà sạch thử', intro: 'x', isActive: true } as never });
    await prisma.product.create({
      data: {
        id: `${TAG}-p`, brand: 'IT', slug: `${TAG}-nuoc-lau`, name: 'Nước lau thử 500ml', description: 'Lau mặt bếp.', basePrice: 1000, isActive: true, approvalStatus: 'APPROVED', images: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'],
        variations: { create: [{ name: 'Mặc định', sku: `${TAG}-sku`, retailPrice: 1000, stock: 5, isActive: true, attributes: {} }] },
      } as never,
    });
    await idea(KEYWORD, { pinned: true });
    await idea('lau kính cửa sổ');
    await idea('dọn tủ quần áo');
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('cờ tắt: không gọi AI, không ghi gì', async () => {
    config = {};
    expect(await make().run(NOW)).toEqual({ created: 0, stop: null });
    expect(complete).not.toHaveBeenCalled();
    expect(await prisma.articleAiRun.count()).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('soạn đúng 2 bài chờ duyệt, một tin; chạy lại trong tuần không thêm; khách không thấy bài nào dù để bao lâu', async () => {
    const svc = make();
    expect(await svc.run(NOW)).toEqual({ created: 2, stop: null });
    expect(await svc.run(new Date(NOW.getTime() + 86_400_000))).toEqual({ created: 0, stop: null });
    const rows = await mine();
    expect(rows.map((a) => [a.status, a.scheduledAt, a.publishedAt])).toEqual([['IN_REVIEW', null, null], ['IN_REVIEW', null, null]]);
    expect(rows[0]).toMatchObject({ focusKeyword: KEYWORD, coverImage: 'https://cdn.example/a.jpg', topicId: 'topic-nha-sach-tre-nho' });
    expect(rows[0]!.faq).toHaveLength(3);
    const farFuture = new Date(NOW.getTime() + 400 * 86_400_000);
    expect(await prisma.article.count({ where: { AND: [publicArticleWhere(farFuture), { productIds: { has: `${TAG}-p` } }] } })).toBe(0);
    expect(await prisma.articleIdea.count({ where: { status: 'WRITING', articleId: { not: null } } })).toBe(2);

    const sent = toOneAdmin();
    expect(new Set(sent.map((c) => (c[3] as { dedupeKey: string }).dedupeKey)).size).toBe(1);
    expect(sent[0]![2]).toMatchObject({ title: 'Bài Cẩm nang máy soạn', summary: expect.stringContaining('2 bài chờ duyệt') });
    expect((await prisma.articleAiRun.findMany()).map((r) => [r.status, r.costMicroUsd])).toEqual([['DONE', 46_000], ['DONE', 46_000]]);
  });

  it('ADMIN duyệt theo giờ gợi ý thì bài vào lịch: trước giờ chưa hiện, tới giờ tự hiện, rời danh sách chờ', async () => {
    const svc = make();
    await svc.run(NOW);
    const [first] = (await svc.view(NOW)).items;
    expect(first).toMatchObject({ blocks: [], products: ['Nước lau thử 500ml'] });
    expect(first!.slot.toISOString()).toBe('2027-01-08T01:00:00.000Z');
    await articles.publish(first!.id, TAG, first!.warnAck, first!.updatedAt.toISOString(), first!.slot.toISOString());
    const seen = (at: Date) => prisma.article.count({ where: { AND: [publicArticleWhere(at), { id: first!.id }] } });
    expect(await seen(new Date(first!.slot.getTime() - 1))).toBe(0);
    expect(await seen(first!.slot)).toBe(1);
    const after = await svc.view(NOW);
    expect(after.items.map((i) => i.id)).not.toContain(first!.id);
    // Ngày vừa hẹn không gợi ý lại cho bài sau.
    expect(after.items[0]!.slot.toISOString()).toBe('2027-01-12T01:00:00.000Z');
  });

  it('bài hỏng cả hai lần thì không lưu, ý tưởng đó nghỉ, máy thử ý tưởng kế; tối đa 6 lượt một tuần', async () => {
    complete.mockImplementation(answer({ extra: '<p>Nước này diệt khuẩn cả nhà.</p>' }));
    expect(await make().run(NOW)).toEqual({ created: 0, stop: 'NO_IDEA' });
    expect(await mine()).toEqual([]);
    expect(complete).toHaveBeenCalledTimes(6);
    const runs = await prisma.articleAiRun.findMany();
    expect(runs).toHaveLength(3);
    expect(runs.every((r) => r.status === 'REJECTED' && r.costMicroUsd === 92_000)).toBe(true);
  });

  it('bản đầu hỏng, bản sửa đạt thì lưu bản sửa', async () => {
    complete.mockImplementationOnce(answer({ extra: '<p>Nước này diệt khuẩn cả nhà.</p>' }));
    expect(await make().run(NOW)).toEqual({ created: 2, stop: null });
    expect(complete).toHaveBeenCalledTimes(3);
    expect((await mine()).some((a) => a.bodyHtml.includes('diệt khuẩn'))).toBe(false);
  });

  it('trần tiền: không đủ chỗ thì không gọi AI; hai lượt cùng lúc không cùng lọt qua trần', async () => {
    config['articles.auto_draft_monthly_budget_usd'] = 0.05;
    expect(await make().run(NOW)).toEqual({ created: 0, stop: 'BUDGET' });
    expect(complete).not.toHaveBeenCalled();
    config['articles.auto_draft_monthly_budget_usd'] = 5;
    await make().run(NOW);
    const [a] = await mine();
    await prisma.article.update({ where: { id: a!.id }, data: { status: 'PUBLISHED', publishedAt: NOW } });
    await prisma.articleAiRun.deleteMany({});
    complete.mockReset().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 200));
      return JSON.stringify({ titles: ['Bếp bám dầu lâu ngày, xử lý thế nào'] });
    });
    // Một lượt gợi ý tiêu đề giữ chỗ khoảng 0,05 USD: trần chỉ đủ một lượt.
    config['articles.auto_draft_monthly_budget_usd'] = 0.07;
    const both = await Promise.allSettled([make().suggestTitles(a!.id, NOW), make().suggestTitles(a!.id, NOW)]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('chưa có khoá AI: báo admin cần đặt gì; AI lỗi thì dừng lượt, hết giờ vẫn tính tiền mức cao nhất, bị từ chối thì không', async () => {
    configured = false;
    expect(await make().run(NOW)).toEqual({ created: 0, stop: 'NO_KEY' });
    expect(toOneAdmin()[0]![2]).toMatchObject({ summary: expect.stringContaining('ANTHROPIC_API_KEY') });
    expect((await make().view(NOW)).notice).toContain('ANTHROPIC_API_KEY');
    configured = true;
    complete.mockRejectedValueOnce(new AnthropicCallError('Claude quá thời gian chờ.', 'timeout'));
    expect(await make().run(NOW)).toEqual({ created: 0, stop: 'AI_ERROR' });
    complete.mockRejectedValueOnce(new AnthropicCallError('Claude 529 overloaded_error', 'busy'));
    expect(await make().run(NOW)).toEqual({ created: 0, stop: 'AI_ERROR' });
    const cost = async (note: string) => (await prisma.articleAiRun.findFirstOrThrow({ where: { note } })).costMicroUsd;
    expect(await cost('AI trả lời quá lâu.')).toBeGreaterThan(80_000);
    expect(await cost('AI đang bận.')).toBe(0);
  });

  it('có người nhận viết ý tưởng trong lúc máy soạn thì bài của máy không đè lên', async () => {
    complete.mockImplementationOnce(async (...args: Parameters<ReturnType<typeof answer>>) => {
      await prisma.articleIdea.updateMany({ where: { keyword: KEYWORD }, data: { status: 'DROPPED' } });
      return answer()(...args);
    });
    await make().run(NOW);
    expect((await mine()).map((a) => a.focusKeyword)).not.toContain(KEYWORD);
    expect(await prisma.articleIdea.findUnique({ where: { dedupeKey: KEYWORD } })).toMatchObject({ status: 'DROPPED', articleId: null });
  });
});
