import { BadGatewayException, BadRequestException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { articleClaimReport, articlePlainText, parseArticleHtml } from '@tubutree/shared-types';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { CRON_TZ } from '../../common/cron-tz';
import { notifyAdmins } from '../../common/notify-admins';
import { startOfVnMonth, vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { AnthropicCallError, AnthropicClient } from '../ai-advisor/anthropic.client';
import { ArticleIdeasService, freeSlug, type ArticleIdeaView } from '../article-ideas/article-ideas.service';
import { AUTO_DRAFT_BUDGET_DEFAULT, AUTO_DRAFT_BUDGET_KEY, AUTO_DRAFT_KEY } from '../articles/article-health.rules';
import { ArticleHealthService } from '../articles/article-health.service';
import { ArticleQualityService } from '../articles/article-quality.service';
import { ARTICLE_SEO_SCHEMA } from '../articles/article-seo-prompt';
import { ARTICLE_BYLINE_DEFAULT } from '../articles/dto/article.dto';
import { approvedArticleWhere, publicArticleWhere } from '../articles/public-article';
import { MINIAPP_RESTRICTED_PRODUCT_WHERE } from '../catalog/miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { NotificationsService } from '../notifications/notifications.service';
import { clipText, OPS_NOTICE_MAX } from '../ops/ops-alert-line';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  buildDraftPrompt,
  buildTitlesPrompt,
  cleanTitles,
  costMicroUsd,
  DRAFT_MAX_TOKENS,
  draftProblems,
  DRAFTS_PER_WEEK,
  finishDraft,
  httpsImage,
  nameNeedsProof,
  nextSlots,
  REJECTED_REST_DAYS,
  RUNS_PER_WEEK,
  TITLES_MAX_TOKENS,
  TITLES_SCHEMA,
  WAITING_MAX,
  weekKeyOf,
  worstCallCost,
  writableIdeas,
  type AutopilotProduct,
  type AutopilotTopic,
  type DraftBrief,
  type FinishedDraft,
} from './article-autopilot.rules';

const LOCK_KEY = 'cron:article-autopilot';
const BUDGET_LOCK = 'article-autopilot-budget';
const DRAFT_TIMEOUT_MS = 180_000;
/** Apache trước API cắt kết nối ở 60 s. */
const TITLES_TIMEOUT_MS = 45_000;
const DEAD_RUN_MS = 30 * 60_000;
const DAY_MS = 86_400_000;
const IDEAS_SCAN = 1000;
const NOTICE_TITLE = 'Bài Cẩm nang máy soạn';
const WHERE_TO_GO = 'Vào Admin › Cẩm nang › Lịch đăng.';

/** Vì sao lượt chạy không soạn đủ bài. */
export type AutopilotStop = 'NO_KEY' | 'BUDGET' | 'WAITING' | 'NO_IDEA' | 'TRIES' | 'AI_ERROR';
const STOP_TEXT: Record<Exclude<AutopilotStop, 'AI_ERROR'>, string> = {
  NO_KEY: 'Chưa có khoá AI nên chưa soạn được bài. Cần đặt ANTHROPIC_API_KEY trong tệp .env của API rồi khởi động lại.',
  BUDGET: 'Tiền AI tháng này sắp chạm trần nên máy tạm nghỉ. Đổi trần ở tab Cấu hình.',
  WAITING: `Đang có ${WAITING_MAX} bài chờ duyệt nên máy tạm nghỉ.`,
  NO_IDEA: 'Hết ý tưởng có món đang bán. Thêm ý tưởng ở tab Ý tưởng.',
  TRIES: 'Tuần này máy soạn nhiều lần chưa đạt nên nghỉ tới tuần sau.',
};

export interface AutopilotRunResult {
  created: number;
  stop: AutopilotStop | null;
}

export interface AutopilotItem {
  id: string;
  title: string;
  description: string;
  coverImage: string | null;
  updatedAt: Date;
  products: string[];
  /** Lý do chưa duyệt được; phải sửa bài trước. */
  blocks: string[];
  /** Điều người duyệt cần xem, và các mã gửi lại trong `warnAck` khi duyệt. */
  warnings: string[];
  warnAck: string[];
  /** Giờ đăng gợi ý, chưa bài nào hẹn. */
  slot: Date;
}

interface Answer {
  text: string | null;
  cost: number;
  problem: string | null;
}

/**
 * Máy tự soạn bài Cẩm nang (cờ `articles.auto_draft_enabled`, mặc định TẮT). Mỗi sáng bù cho đủ 2 bài một tuần, bài luôn dừng ở "chờ duyệt": không có
 * đường nào trong lớp này đặt bài thành PUBLISHED, chỉ `ArticlesService.publish` do ADMIN bấm. Mỗi lượt gọi AI giữ chỗ số tiền cao nhất có thể tốn trong
 * `article_ai_runs` trước khi gọi, nên tổng tháng không vượt trần kể cả khi tiến trình chết giữa chừng.
 */
@Injectable()
export class ArticleAutopilotService {
  private readonly logger = new Logger(ArticleAutopilotService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly client: AnthropicClient,
    private readonly ideas: ArticleIdeasService,
    private readonly quality: ArticleQualityService,
    private readonly health: ArticleHealthService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  @Cron('0 40 6 * * *', { name: 'article-autopilot.weekly', timeZone: CRON_TZ })
  @TrackCron()
  async daily(): Promise<void> {
    if (!(await this.isEnabled())) return markCronSkipped('NOT_CONFIGURED');
    const r = await runExclusive(this.prisma, LOCK_KEY, () => this.run());
    if (!r.acquired) markCronSkipped('LOCKED');
  }

  async isEnabled(): Promise<boolean> {
    return (await this.config.get<boolean>(AUTO_DRAFT_KEY, false)) === true;
  }

  async run(now: Date = new Date()): Promise<AutopilotRunResult> {
    if (!(await this.isEnabled())) return { created: 0, stop: null };
    await this.prisma.articleAiRun.updateMany({
      where: { status: 'RUNNING', createdAt: { lt: new Date(now.getTime() - DEAD_RUN_MS) } },
      data: { status: 'FAILED', note: 'Lượt chạy dừng giữa chừng.', finishedAt: now },
    });
    const weekKey = weekKeyOf(now);
    let created = 0;
    let stop: AutopilotStop | null = null;
    // Mỗi vòng thêm một dòng vào sổ hoặc dừng, nên không quá RUNS_PER_WEEK vòng.
    while (stop === null && (await this.isEnabled())) {
      const week = await this.prisma.articleAiRun.findMany({ where: { kind: 'DRAFT', weekKey }, select: { status: true } });
      if (week.filter((r) => r.status === 'DONE').length >= DRAFTS_PER_WEEK) break;
      if (week.length >= RUNS_PER_WEEK) stop = 'TRIES';
      else if (!this.client.isConfigured()) stop = 'NO_KEY';
      else if ((await this.waitingIds()).length >= WAITING_MAX) stop = 'WAITING';
      else {
        const next = await this.nextBrief(now);
        if (!next) stop = 'NO_IDEA';
        else {
          const outcome = await this.draftOne(next.idea, next.brief, weekKey, now);
          if (outcome === 'DONE') created += 1;
          else if (outcome !== 'REJECTED' && outcome !== 'TAKEN') stop = outcome;
        }
      }
    }
    await this.report(weekKey, stop, now);
    return { created, stop };
  }

  /** Màn duyệt: tình trạng, tiền đã dùng và các bài máy soạn đang chờ. */
  async view(now: Date = new Date()) {
    const [enabled, budgetUsd, spent, ids, lastRun] = await Promise.all([
      this.isEnabled(),
      this.budgetUsd(),
      this.spentMicroUsd(now),
      this.waitingIds(),
      this.prisma.articleAiRun.findFirst({ where: { kind: 'DRAFT', weekKey: weekKeyOf(now) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { status: true, note: true } }),
    ]);
    const items = await this.items(ids, now);
    const least = worstCallCost(this.client.modelId(), buildDraftPrompt({ keyword: '', cluster: '', topics: [], products: [] }), DRAFT_MAX_TOKENS);
    const notice = !enabled
      ? null
      : !this.client.isConfigured()
        ? STOP_TEXT.NO_KEY
        : ids.length >= WAITING_MAX
          ? STOP_TEXT.WAITING
          : spent + least > budgetUsd * 1e6
            ? STOP_TEXT.BUDGET
            : lastRun && (lastRun.status === 'FAILED' || lastRun.status === 'REJECTED')
              ? clipText(`Lượt soạn gần nhất chưa đạt: ${lastRun.note ?? 'lỗi không rõ'}`, 300)
              : null;
    return { enabled, budgetUsd, spentUsd: Math.round(spent / 1e4) / 100, perWeek: DRAFTS_PER_WEEK, notice, items };
  }

  /** Ba tiêu đề thay thế cho một bài đang đăng ít người đọc. Chỉ gợi ý: ADMIN chọn rồi lưu qua `PATCH admin/articles/:id`. */
  async suggestTitles(articleId: string, now: Date = new Date()): Promise<{ titles: string[]; updatedAt: Date }> {
    if (!(await this.isEnabled())) throw new NotFoundException();
    const a = await this.prisma.article.findFirst({
      where: { AND: [{ id: articleId }, publicArticleWhere(now)] },
      select: { id: true, title: true, description: true, focusKeyword: true, bodyHtml: true, warnAck: true, updatedAt: true },
    });
    if (!a) throw new BadRequestException('Bài này chưa đăng nên chưa cần đổi tiêu đề.');
    if (!this.client.isConfigured()) throw new ServiceUnavailableException(STOP_TEXT.NO_KEY);
    const headings = parseArticleHtml(a.bodyHtml).flatMap((n) => (n.type === 'el' && n.tag === 'h2' ? [articlePlainText([n]).trim()] : []));
    const prompt = buildTitlesPrompt({ ...a, headings });
    const runId = await this.reserve(null, { kind: 'TITLES', weekKey: weekKeyOf(now), articleId }, worstCallCost(this.client.modelId(), prompt, TITLES_MAX_TOKENS), now);
    if (!runId) throw new ServiceUnavailableException(STOP_TEXT.BUDGET);
    const answer = await this.ask(prompt, TITLES_MAX_TOKENS, TITLES_TIMEOUT_MS, TITLES_SCHEMA);
    const titles = answer.text === null ? [] : cleanTitles(answer.text, a);
    await this.finish(runId, titles.length > 0 ? 'DONE' : answer.problem ? 'FAILED' : 'REJECTED', answer.cost, answer.problem);
    if (titles.length === 0) throw new BadGatewayException(answer.problem ?? 'AI chưa ra tiêu đề nào dùng được. Bấm lại để thử.');
    return { titles, updatedAt: a.updatedAt };
  }

  private async nextBrief(now: Date): Promise<{ idea: ArticleIdeaView; brief: DraftBrief } | null> {
    const [{ data: ideas }, rejected, topics] = await Promise.all([
      this.ideas.list({ page: 1, limit: IDEAS_SCAN }, now),
      this.prisma.articleAiRun.findMany({
        where: { kind: 'DRAFT', status: 'REJECTED', createdAt: { gte: new Date(now.getTime() - REJECTED_REST_DAYS * DAY_MS) } },
        select: { ideaId: true },
      }),
      this.prisma.articleTopic.findMany({ where: { isActive: true }, select: { id: true, slug: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], take: 30 }),
    ]);
    // Bài không có chủ đề thì không đăng được.
    if (topics.length === 0) return null;
    const products = await this.sellable(ideas.flatMap((i) => i.products.map((p) => p.id)));
    const idea = writableIdeas(ideas, new Set(products.keys()), new Set(rejected.flatMap((r) => r.ideaId ?? [])), now)[0];
    if (!idea) return null;
    return { idea, brief: { keyword: idea.keyword, cluster: idea.cluster, topics: topics satisfies AutopilotTopic[], products: idea.products.flatMap((p) => products.get(p.id) ?? []) } };
  }

  /** Món đang bán còn hàng, có ảnh chụp thật, không thuộc nhóm Mini App phải ẩn (bài cũng hiện trong Mini App). */
  private async sellable(ids: readonly string[]): Promise<Map<string, AutopilotProduct>> {
    const rows = await this.prisma.product.findMany({
      where: {
        AND: [
          { ...PUBLIC_PRODUCT_WHERE, id: { in: [...new Set(ids)] }, imageIllustrative: false, variations: { some: { isActive: true, stock: { gt: 0 } } } },
          { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE },
        ],
      },
      select: { id: true, slug: true, name: true, brand: true, shortDesc: true, description: true, images: true },
    });
    return new Map(rows.filter((p) => p.images.some(httpsImage) && !nameNeedsProof(p.name)).map((p) => [p.id, { ...p, price: 0, categoryNames: [] }]));
  }

  private async draftOne(idea: ArticleIdeaView, brief: DraftBrief, weekKey: string, now: Date): Promise<'DONE' | 'REJECTED' | 'TAKEN' | 'BUDGET' | 'AI_ERROR'> {
    const model = this.client.modelId();
    let runId: string | null = null;
    let spent = 0;
    let best: FinishedDraft | null = null;
    let fix: { previous: string; problems: string[] } | undefined;
    let hard: string[] = ['AI trả bài không đọc được hoặc không nhắc món nào.'];
    try {
      for (let call = 0; call < 2; call += 1) {
        const prompt = buildDraftPrompt(brief, fix);
        const held = await this.reserve(runId, { kind: 'DRAFT', weekKey, ideaId: idea.id }, spent + worstCallCost(model, prompt, DRAFT_MAX_TOKENS), now);
        if (!held) {
          if (best) break;
          // Chưa được sửa lần nào thì chưa thể nói ý tưởng này hỏng: FAILED không bắt nó nghỉ như REJECTED.
          if (runId) await this.finish(runId, 'FAILED', spent, 'Hết trần tiền trước lượt sửa.');
          return 'BUDGET';
        }
        runId = held;
        const answer = await this.ask(prompt, DRAFT_MAX_TOKENS, DRAFT_TIMEOUT_MS, ARTICLE_SEO_SCHEMA);
        spent += answer.cost;
        if (answer.text === null) {
          // Bản đầu đã đạt mà lượt sửa lỗi thì vẫn dùng bản đầu.
          if (best) break;
          await this.finish(runId, 'FAILED', spent, answer.problem);
          this.logger.error(`Soạn bài Cẩm nang: ${answer.problem}`);
          return 'AI_ERROR';
        }
        const draft = finishDraft(answer.text, brief);
        if (!draft) {
          fix = undefined;
          continue;
        }
        const problems = draftProblems(draft, await this.quality.report({ slug: '', ...draft, focusKeyword: idea.keyword }));
        if (problems.hard.length === 0) best = draft;
        else if (!best) hard = problems.hard;
        if (problems.hard.length + problems.soft.length === 0) break;
        fix = { previous: answer.text, problems: [...problems.hard, ...problems.soft] };
      }
      if (!best) {
        await this.finish(runId!, 'REJECTED', spent, `"${idea.keyword}": ${hard[0]}`);
        return 'REJECTED';
      }
      return (await this.save(runId!, idea, best, spent)) ? 'DONE' : 'TAKEN';
    } catch (e) {
      this.logger.error(`Soạn bài Cẩm nang: không lưu được (${(e as Error).name}).`);
      // Không biết lượt đang dở tốn bao nhiêu thì giữ nguyên số đã giữ chỗ.
      if (runId) await this.prisma.articleAiRun.updateMany({ where: { id: runId, status: 'RUNNING' }, data: { status: 'FAILED', note: 'Không lưu được bài.', finishedAt: new Date() } });
      return 'AI_ERROR';
    }
  }

  /** Bài, ý tưởng và sổ đổi cùng lúc. Trạng thái luôn là IN_REVIEW, không ngày đăng. False khi ý tưởng đã có người nhận hoặc bỏ trong lúc AI viết. */
  private async save(runId: string, idea: ArticleIdeaView, d: FinishedDraft, spent: number): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "article_ideas" WHERE "id" = ${idea.id} FOR UPDATE`;
      const cur = await tx.articleIdea.findUnique({ where: { id: idea.id }, select: { status: true, articleId: true } });
      if (!cur || cur.articleId || (cur.status !== 'IDEA' && cur.status !== 'APPROVED')) {
        await tx.articleAiRun.update({ where: { id: runId }, data: { status: 'FAILED', costMicroUsd: spent, note: 'Ý tưởng vừa có người nhận viết hoặc bỏ.', finishedAt: new Date() } });
        return false;
      }
      const article = await tx.article.create({
        data: {
          slug: await freeSlug(tx, idea.keyword),
          title: d.title,
          description: d.description,
          coverImage: d.coverImage,
          coverAlt: d.coverAlt,
          bodyHtml: d.bodyHtml,
          productIds: d.productIds,
          topicId: d.topic?.id ?? null,
          focusKeyword: idea.keyword,
          faq: d.faq.map((f) => ({ q: f.q, a: f.a })),
          bylineName: ARTICLE_BYLINE_DEFAULT,
          status: 'IN_REVIEW',
        },
        select: { id: true },
      });
      await tx.articleIdea.update({ where: { id: idea.id }, data: { status: 'WRITING', articleId: article.id } });
      await tx.articleAiRun.update({ where: { id: runId }, data: { status: 'DONE', costMicroUsd: spent, articleId: article.id, finishedAt: new Date() } });
      return true;
    });
  }

  private async ask(prompt: { system: string; user: string }, maxTokens: number, timeoutMs: number, jsonSchema: Record<string, unknown>): Promise<Answer> {
    const model = this.client.modelId();
    let cost: number | null = null;
    try {
      const text = await this.client.complete(prompt.system, prompt.user, maxTokens, timeoutMs, { jsonSchema, onUsage: (u) => (cost = costMicroUsd(model, u)) });
      return { text, cost: cost ?? worstCallCost(model, prompt, maxTokens), problem: null };
    } catch (e) {
      const call = e instanceof AnthropicCallError ? e : null;
      // Claude trả mã lỗi HTTP thì không tính tiền. Hết giờ hay đứt mạng thì không biết: tính mức cao nhất.
      const refused = call !== null && /^Claude \d{3} /.test(call.message);
      const problem = call?.kind === 'busy' ? 'AI đang bận.' : call?.kind === 'timeout' ? 'AI trả lời quá lâu.' : call && refused ? `AI từ chối (${call.message}).` : 'AI không trả lời được.';
      return { text: null, cost: cost ?? (refused ? 0 : worstCallCost(model, prompt, maxTokens)), problem };
    }
  }

  /** Ghi (hoặc nâng) số tiền giữ chỗ của một lượt. Null khi cộng vào sẽ vượt trần tháng. */
  private async reserve(runId: string | null, run: { kind: 'DRAFT' | 'TITLES'; weekKey: string; ideaId?: string; articleId?: string }, cost: number, now: Date): Promise<string | null> {
    const limit = (await this.budgetUsd()) * 1e6;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${BUDGET_LOCK}))`;
      const others = await tx.articleAiRun.aggregate({ where: { createdAt: { gte: startOfVnMonth(now) }, ...(runId ? { id: { not: runId } } : {}) }, _sum: { costMicroUsd: true } });
      if ((others._sum.costMicroUsd ?? 0) + cost > limit) return null;
      const row = runId
        ? await tx.articleAiRun.update({ where: { id: runId }, data: { costMicroUsd: cost }, select: { id: true } })
        : await tx.articleAiRun.create({ data: { ...run, costMicroUsd: cost, createdAt: now }, select: { id: true } });
      return row.id;
    });
  }

  private async finish(id: string, status: 'DONE' | 'REJECTED' | 'FAILED', cost: number, note: string | null): Promise<void> {
    await this.prisma.articleAiRun.update({ where: { id }, data: { status, costMicroUsd: cost, note: note?.slice(0, 300) ?? null, finishedAt: new Date() } });
  }

  private async budgetUsd(): Promise<number> {
    const v = Number(await this.config.get<number>(AUTO_DRAFT_BUDGET_KEY, AUTO_DRAFT_BUDGET_DEFAULT));
    return Number.isFinite(v) && v > 0 ? v : 0;
  }

  private async spentMicroUsd(now: Date): Promise<number> {
    const r = await this.prisma.articleAiRun.aggregate({ where: { createdAt: { gte: startOfVnMonth(now) } }, _sum: { costMicroUsd: true } });
    return r._sum.costMicroUsd ?? 0;
  }

  /** Bài máy soạn còn chờ duyệt, cũ trước. */
  private async waitingIds(): Promise<string[]> {
    const runs = await this.prisma.articleAiRun.findMany({ where: { kind: 'DRAFT', status: 'DONE', articleId: { not: null } }, select: { articleId: true } });
    const rows = await this.prisma.article.findMany({ where: { id: { in: runs.flatMap((r) => r.articleId ?? []) }, status: 'IN_REVIEW' }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return rows.map((r) => r.id);
  }

  private async items(ids: readonly string[], now: Date): Promise<AutopilotItem[]> {
    if (ids.length === 0) return [];
    const [articles, live] = await Promise.all([
      this.prisma.article.findMany({ where: { id: { in: [...ids] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.article.findMany({ where: { ...approvedArticleWhere, publishedAt: { gt: now } }, select: { publishedAt: true } }),
    ]);
    const products = await this.prisma.product.findMany({ where: { id: { in: articles.flatMap((a) => a.productIds) } }, select: { id: true, name: true } });
    const slots = nextSlots(new Set(live.map((a) => vnDateKey(a.publishedAt!))), articles.length, now);
    return Promise.all(
      articles.map(async (a, i): Promise<AutopilotItem> => {
        const input = { ...a, faq: a.faq as unknown as { q: string; a: string }[], sources: a.sources as unknown as { label: string; url: string }[] };
        const claims = articleClaimReport(input);
        const quality = await this.quality.report(input);
        return {
          id: a.id,
          title: a.title,
          description: a.description,
          coverImage: a.coverImage,
          updatedAt: a.updatedAt,
          products: a.productIds.flatMap((id) => products.find((p) => p.id === id)?.name ?? []),
          blocks: [...claims.block.map((b) => `Câu cần sửa: "${b.sentence}"`), ...quality.block.map((b) => b.message)],
          warnings: [...claims.warn.map((w) => `Có chữ "${w}".`), ...quality.warn.map((w) => w.message)],
          warnAck: [...claims.warn, ...quality.warn.map((w) => w.code)],
          slot: slots[i]!,
        };
      }),
    );
  }

  /** Một tin cho mỗi kết quả trong tuần; chạy lại không gửi trùng. */
  private async report(weekKey: string, stop: AutopilotStop | null, now: Date): Promise<void> {
    const runs = await this.prisma.articleAiRun.findMany({ where: { kind: 'DRAFT', weekKey, status: 'DONE' }, select: { articleId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const articles = await this.prisma.article.findMany({ where: { id: { in: runs.flatMap((r) => r.articleId ?? []) }, status: 'IN_REVIEW' }, select: { title: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const stopText = stop && stop !== 'AI_ERROR' ? STOP_TEXT[stop] : null;
    if (articles.length === 0 && !stopText) return;
    const lowViews = (await this.health.board(now)).items.filter((r) => r.reasons.some((x) => x.code === 'LOW_VIEWS')).length;
    const low = lowViews > 0 ? ` ${lowViews} bài ít người đọc, nên đổi tiêu đề ở tab Sức khoẻ.` : '';
    const tail = `${low} ${WHERE_TO_GO}`;
    const lead = articles.length > 0 ? `${articles.length} bài chờ duyệt: ${articles.map((a) => a.title).join('; ')}.` : stopText!;
    const room = OPS_NOTICE_MAX - NOTICE_TITLE.length - 2 - tail.length;
    const summary = `${clipText(lead, Math.max(room, 40))}${tail}`;
    await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      {
        template: 'OPS_HEALTH_ALERT',
        subject: 'bài Cẩm nang máy soạn',
        dedupeKey: `article-autopilot:${weekKey}:${articles.length > 0 ? `done${runs.length}` : stop}`,
        data: () => ({ title: NOTICE_TITLE, summary }),
      },
    );
  }
}
