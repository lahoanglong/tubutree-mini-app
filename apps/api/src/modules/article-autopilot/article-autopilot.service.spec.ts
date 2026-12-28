import { articleQualityReport, type ArticleQualityInput } from '@tubutree/shared-types';
import { AnthropicCallError } from '../ai-advisor/anthropic.client';
import { BRIEF, goodReply, KEYWORD } from './article-autopilot.fixtures';
import { buildDraftPrompt, DRAFT_MAX_TOKENS, worstCallCost } from './article-autopilot.rules';
import { ArticleAutopilotService } from './article-autopilot.service';

/** Luật chính của việc tự soạn bài trên Prisma giả giữ dữ liệu trong bộ nhớ. Khoá, đồng thời và lịch đăng thật nằm ở `test/integration-race/article-autopilot.race-spec.ts`. */
const NOW = new Date('2027-01-05T23:40:00.000Z');
const USAGE = { inputTokens: 3000, outputTokens: 4000 };
const BAD = { extra: '<p>Nước này diệt khuẩn cả nhà.</p>' };
type Row = Record<string, unknown>;

function setup(over: { config?: Row; configured?: boolean; waiting?: number } = {}) {
  const config: Row = { 'articles.auto_draft_enabled': true, ...over.config };
  const runs: Row[] = [];
  const articles: Row[] = [];
  const ideas = ['a', 'b', 'c'].map((id) => ({
    id, keyword: KEYWORD, cluster: 'NHA_SACH', status: 'IDEA', articleId: null as string | null, article: null, covering: null, products: [{ id: 'p1', name: 'x', inStock: true }],
  }));
  for (let i = 0; i < (over.waiting ?? 0); i += 1) {
    articles.push({ id: `w${i}`, title: `Bài ${i}`, status: 'IN_REVIEW' });
    runs.push({ id: `rw${i}`, kind: 'DRAFT', weekKey: '2026-12-21', status: 'DONE', articleId: `w${i}`, costMicroUsd: 0 });
  }
  const match = (r: Row, w: Row = {}) => ['kind', 'weekKey', 'status'].every((k) => w[k] === undefined || r[k] === w[k]);
  const patch = (rows: Row[]) => async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(rows.find((r) => r.id === where.id)!, data);
  const prisma = {
    $transaction: (fn: (tx: unknown) => unknown) => fn(prisma),
    $executeRaw: async () => 1,
    $queryRaw: async () => [],
    user: { findMany: async () => [{ id: 'admin' }] },
    articleAiRun: {
      findMany: async ({ where }: { where: Row }) => runs.filter((r) => match(r, where)),
      updateMany: async () => ({ count: 0 }),
      update: patch(runs),
      create: async ({ data }: { data: Row }) => (runs.push({ id: `r${runs.length}`, status: 'RUNNING', ...data }), runs.at(-1)),
      aggregate: async ({ where }: { where: { id?: { not: string } } }) => ({ _sum: { costMicroUsd: runs.filter((r) => r.id !== where.id?.not).reduce((s, r) => s + (r.costMicroUsd as number), 0) } }),
    },
    article: {
      findMany: async ({ where }: { where: { id?: { in: string[] }; status?: string } }) => articles.filter((a) => (!where.id || where.id.in?.includes(a.id as string)) && (!where.status || a.status === where.status)),
      findUnique: async () => null,
      findFirst: async () => null,
      create: async ({ data }: { data: Row }) => (articles.push({ id: `bai${articles.length}`, ...data }), articles.at(-1)),
    },
    articleIdea: { findUnique: async ({ where }: { where: { id: string } }) => ideas.find((i) => i.id === where.id), update: patch(ideas) },
    articleRedirect: { findMany: async () => [] },
    articleTopic: { findMany: async () => BRIEF.topics },
    product: { findMany: async () => BRIEF.products },
  };
  const complete = jest.fn(async (_s: string, _u: string, _m: number, _t: number, o: { onUsage: (u: typeof USAGE) => void }): Promise<string> => (o.onUsage(USAGE), goodReply()));
  const notify = jest.fn(async (..._args: unknown[]) => undefined);
  const svc = new ArticleAutopilotService(
    prisma as never,
    { get: async (k: string, d: unknown) => config[k] ?? d } as never,
    { isConfigured: () => over.configured ?? true, modelId: () => 'claude-sonnet-5-5', complete } as never,
    { list: async () => ({ data: ideas }) } as never,
    { report: async (i: ArticleQualityInput) => articleQualityReport(i, []) } as never,
    { board: async () => ({ items: [] }) } as never,
    { notify } as never,
  );
  const reply = (r: Parameters<typeof goodReply>[0]) => async (...a: Parameters<typeof complete>) => (a[4].onUsage(USAGE), goodReply(r));
  return { svc, runs, articles, ideas, complete, notify, config, reply };
}

describe('ArticleAutopilotService', () => {
  it('cờ tắt: không gọi AI, không ghi, không nhắn; gợi ý tiêu đề coi như không có', async () => {
    const t = setup({ config: { 'articles.auto_draft_enabled': false } });
    expect(await t.svc.run(NOW)).toEqual({ created: 0, stop: null });
    expect([t.complete.mock.calls.length, t.runs.length, t.notify.mock.calls.length]).toEqual([0, 0, 0]);
    await expect(t.svc.suggestTitles('a')).rejects.toMatchObject({ status: 404 });
  });

  it('soạn đúng 2 bài một tuần, bài nào cũng chờ duyệt và không có ngày đăng; chạy lại không thêm', async () => {
    const t = setup();
    expect(await t.svc.run(NOW)).toEqual({ created: 2, stop: null });
    expect(await t.svc.run(NOW)).toEqual({ created: 0, stop: null });
    expect(t.articles).toHaveLength(2);
    for (const a of t.articles) {
      expect(a.status).toBe('IN_REVIEW');
      expect(a.publishedAt ?? a.scheduledAt ?? null).toBeNull();
    }
    expect(t.ideas.map((i) => i.status)).toEqual(['WRITING', 'WRITING', 'IDEA']);
    expect(t.runs.map((r) => [r.status, r.costMicroUsd])).toEqual([['DONE', 46_000], ['DONE', 46_000]]);
    expect(new Set(t.notify.mock.calls.map((c) => (c[3] as { dedupeKey: string }).dedupeKey)).size).toBe(1);
    expect(t.notify.mock.calls[0]![2]).toMatchObject({ summary: expect.stringContaining('2 bài chờ duyệt') });
  });

  it('bản đầu có câu cấm thì sửa một lần; vẫn cấm thì không lưu bài và tính đủ tiền hai lượt', async () => {
    const fixed = setup();
    fixed.complete.mockImplementationOnce(fixed.reply(BAD));
    await fixed.svc.run(NOW);
    expect(fixed.articles.some((a) => (a.bodyHtml as string).includes('diệt khuẩn'))).toBe(false);
    expect(fixed.complete.mock.calls[1]![1]).toContain('diệt khuẩn');

    const bad = setup();
    bad.complete.mockImplementation(bad.reply(BAD));
    expect((await bad.svc.run(NOW)).created).toBe(0);
    expect(bad.articles).toEqual([]);
    expect(bad.runs[0]).toMatchObject({ status: 'REJECTED', costMicroUsd: 92_000 });
    expect(bad.runs.length).toBeLessThanOrEqual(6);
  });

  it('dừng khi hết trần tiền, chưa có khoá, hoặc đã có 6 bài chờ: không gọi AI và báo rõ việc cần làm', async () => {
    for (const [over, stop, text] of [
      [{ config: { 'articles.auto_draft_monthly_budget_usd': 0.05 } }, 'BUDGET', 'chạm trần'],
      [{ configured: false }, 'NO_KEY', 'ANTHROPIC_API_KEY'],
      [{ waiting: 6 }, 'WAITING', '6 bài chờ duyệt'],
    ] as const) {
      const t = setup(over);
      expect(await t.svc.run(NOW)).toEqual({ created: 0, stop });
      expect(t.complete).not.toHaveBeenCalled();
      expect(t.notify.mock.calls[0]![2]).toMatchObject({ summary: expect.stringContaining(text) });
    }
  });

  it('hết trần trước lượt sửa: dừng vì tiền, ý tưởng không bị coi là hỏng', async () => {
    // Đủ giữ chỗ cho bản đầu, không đủ cho bản sửa sau khi bản đầu đã tốn 0,046 USD.
    const first = worstCallCost('claude-sonnet-5-5', buildDraftPrompt(BRIEF), DRAFT_MAX_TOKENS) / 1e6;
    const t = setup({ config: { 'articles.auto_draft_monthly_budget_usd': first + 0.02 } });
    t.complete.mockImplementation(t.reply(BAD));
    expect(await t.svc.run(NOW)).toEqual({ created: 0, stop: 'BUDGET' });
    expect(t.complete).toHaveBeenCalledTimes(1);
    expect(t.runs[0]).toMatchObject({ status: 'FAILED', costMicroUsd: 46_000 });
    expect(t.articles).toEqual([]);
  });

  it('ý tưởng bị bỏ trong lúc AI viết: không lưu bài đó, không tính là đã soạn, chuyển ý tưởng kế', async () => {
    const t = setup();
    t.complete.mockImplementationOnce(async (...a) => {
      t.ideas[0]!.status = 'DROPPED';
      return t.reply({})(...a);
    });
    expect(await t.svc.run(NOW)).toEqual({ created: 2, stop: null });
    expect(t.runs.map((r) => r.status)).toEqual(['FAILED', 'DONE', 'DONE']);
    expect(t.ideas[0]).toMatchObject({ status: 'DROPPED', articleId: null });
  });

  it('AI hết giờ thì dừng, giữ mức tiền cao nhất; AI từ chối thì không tính tiền', async () => {
    for (const [error, free] of [[new AnthropicCallError('Claude quá thời gian chờ.', 'timeout'), false], [new AnthropicCallError('Claude 529 overloaded_error', 'busy'), true]] as const) {
      const t = setup();
      t.complete.mockRejectedValue(error);
      expect(await t.svc.run(NOW)).toEqual({ created: 0, stop: 'AI_ERROR' });
      expect(t.complete).toHaveBeenCalledTimes(1);
      expect(t.runs[0]).toMatchObject({ status: 'FAILED' });
      expect((t.runs[0]!.costMicroUsd as number) === 0).toBe(free);
    }
  });
});
