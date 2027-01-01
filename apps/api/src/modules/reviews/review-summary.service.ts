import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { CRON_TZ } from '../../common/cron-tz';
import { startOfVnDay } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { AnthropicCallError, AnthropicClient } from '../ai-advisor/anthropic.client';
import { costMicroUsd, worstCallCost } from '../article-autopilot/article-autopilot.rules';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  MIN_TEXT_REVIEWS,
  needsSummary,
  parseSummary,
  pickForSummary,
  REVIEW_SUMMARY_BUDGET_DEFAULT,
  REVIEW_SUMMARY_BUDGET_KEY,
  REVIEW_SUMMARY_ENABLED_KEY,
  SUMMARY_MAX_TOKENS,
  SUMMARY_SCHEMA,
  summaryPrompt,
} from './review-summary.rules';

const LOCK_KEY = 'cron:review-ai-summary';
const TIMEOUT_MS = 50_000;
/** Một món hỏng liên tục không được ăn hết trần ngày của các món khác. */
const RUNS_PER_PRODUCT_PER_DAY = 2;

/**
 * Soạn sẵn tóm tắt đánh giá (cờ `reviews.ai_summary_enabled`, mặc định tắt). Chỉ cron gọi AI, trang khách chỉ đọc bảng. Tiền được giữ chỗ ở
 * `review_ai_summary_runs` trước khi gọi, nên tiến trình chết giữa chừng cũng không vượt trần ngày.
 */
@Injectable()
export class ReviewSummaryService {
  private readonly logger = new Logger(ReviewSummaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly client: AnthropicClient,
  ) {}

  @Cron('0 25 * * * *', { name: 'review-summary.refresh', timeZone: CRON_TZ })
  @TrackCron()
  async hourly(): Promise<void> {
    if (!(await this.isEnabled()) || !this.client.isConfigured()) return markCronSkipped('NOT_CONFIGURED');
    const r = await runExclusive(this.prisma, LOCK_KEY, () => this.run());
    if (!r.acquired) markCronSkipped('LOCKED');
  }

  async run(now: Date = new Date()): Promise<{ written: number; stop: 'budget' | null }> {
    if (!(await this.isEnabled())) return { written: 0, stop: null };
    const budget = Number(await this.config.get<number>(REVIEW_SUMMARY_BUDGET_KEY, REVIEW_SUMMARY_BUDGET_DEFAULT));
    const limit = Number.isFinite(budget) && budget > 0 ? budget * 1e6 : 0;
    const withText: Prisma.ReviewWhereInput = { isVisible: true, AND: [{ comment: { not: null } }, { comment: { not: '' } }] };
    const groups = await this.prisma.review.groupBy({
      by: ['productId'],
      where: withText,
      having: { productId: { _count: { gte: MIN_TEXT_REVIEWS } } },
      orderBy: { productId: 'asc' },
    });
    let written = 0;
    for (const { productId } of groups) {
      const reviews = (
        await this.prisma.review.findMany({
          where: { ...withText, productId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, rating: true, comment: true },
        })
      ).flatMap((r) => (r.comment?.trim() ? [{ id: r.id, rating: r.rating, comment: r.comment }] : []));
      const row = await this.prisma.reviewSummary.findUnique({ where: { productId }, select: { textCount: true, readIds: true } });
      if (!needsSummary(row, new Set(reviews.map((r) => r.id)))) continue;
      if (!(await this.isEnabled())) break;

      const today = { createdAt: { gte: startOfVnDay(now) } };
      if ((await this.prisma.reviewSummaryRun.count({ where: { ...today, productId } })) >= RUNS_PER_PRODUCT_PER_DAY) continue;
      const read = pickForSummary(reviews);
      const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { name: true } });
      if (!product) continue;
      const prompt = summaryPrompt(product.name, read);
      const model = this.client.modelId();
      const worst = worstCallCost(model, prompt, SUMMARY_MAX_TOKENS);
      const spent = (await this.prisma.reviewSummaryRun.aggregate({ where: today, _sum: { costMicroUsd: true } }))._sum.costMicroUsd ?? 0;
      if (spent + worst > limit) return { written, stop: 'budget' };
      const held = await this.prisma.reviewSummaryRun.create({ data: { productId, costMicroUsd: worst, createdAt: now }, select: { id: true } });

      let cost: number | null = null;
      let text: string;
      try {
        text = await this.client.complete(prompt.system, prompt.user, SUMMARY_MAX_TOKENS, TIMEOUT_MS, {
          jsonSchema: SUMMARY_SCHEMA,
          onUsage: (u) => (cost = costMicroUsd(model, u)),
        });
      } catch (e) {
        // Claude trả mã lỗi HTTP thì không tính tiền; hết giờ hay đứt mạng thì không biết nên giữ mức cao nhất.
        const refused = e instanceof AnthropicCallError && /^Claude \d{3} /.test(e.message);
        await this.prisma.reviewSummaryRun.update({ where: { id: held.id }, data: { costMicroUsd: cost ?? (refused ? 0 : worst) } });
        this.logger.warn(`Tóm tắt đánh giá: gọi AI lỗi (${e instanceof AnthropicCallError ? e.kind : 'error'}).`);
        continue;
      }
      await this.prisma.reviewSummaryRun.update({ where: { id: held.id }, data: { costMicroUsd: cost ?? worst } });
      // Không ý nào đạt thì vẫn ghi dòng rỗng: khỏi gọi lại mỗi giờ cho cùng một bộ đánh giá.
      const data = {
        points: parseSummary(text, read) as unknown as object[],
        readIds: read.map((r) => r.id),
        textCount: reviews.length,
        model,
        generatedAt: now,
      };
      await this.prisma.reviewSummary.upsert({ where: { productId }, create: { productId, ...data }, update: data });
      written += 1;
    }
    return { written, stop: null };
  }

  private async isEnabled(): Promise<boolean> {
    return (await this.config.get<boolean>(REVIEW_SUMMARY_ENABLED_KEY, false)) === true;
  }
}
