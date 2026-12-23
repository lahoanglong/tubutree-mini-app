import { Injectable, NotFoundException } from '@nestjs/common';
import { ARTICLE_QUALITY_GATE_KEY, articleQualityReport, articleShingles, type ArticleQualityInput, type ArticleQualityPeer, type ArticleQualityReport } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { approvedArticleWhere } from './public-article';

/** Trần số bài đã đăng đem so, bằng trần sitemap. */
const PEERS_MAX = 5000;
/** Đọc thân bài theo lô để lượt đầu sau khi khởi động không nạp cả kho vào bộ nhớ cùng lúc. */
const BODY_BATCH = 200;

/**
 * Cổng chất lượng bài Cẩm nang (`articleQualityReport`), sau cờ `articles.quality_gate_enabled` (mặc định TẮT).
 * Dấu vân tay từng bài được giữ trong bộ nhớ theo `updatedAt`, nên mỗi lượt kiểm chỉ đọc lại thân của bài vừa đổi.
 */
@Injectable()
export class ArticleQualityService {
  private prints = new Map<string, { at: number; shingles: number[] }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async isEnabled(): Promise<boolean> {
    return (await this.config.get<boolean>(ARTICLE_QUALITY_GATE_KEY, false)) === true;
  }

  /** Báo cáo lúc đang soạn. Cờ tắt thì 404 như chưa có tính năng. */
  async check(input: ArticleQualityInput & { id?: string }): Promise<ArticleQualityReport> {
    if (!(await this.isEnabled())) throw new NotFoundException();
    return this.report(input);
  }

  async report(input: ArticleQualityInput & { id?: string }): Promise<ArticleQualityReport> {
    return articleQualityReport(input, await this.peers(input.id));
  }

  private async peers(excludeId: string | undefined): Promise<ArticleQualityPeer[]> {
    const rows = await this.prisma.article.findMany({
      where: approvedArticleWhere,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: PEERS_MAX,
      select: { id: true, slug: true, title: true, focusKeyword: true, updatedAt: true },
    });
    const next = new Map<string, { at: number; shingles: number[] }>();
    const stale: string[] = [];
    for (const r of rows) {
      const known = this.prints.get(r.id);
      if (known && known.at === r.updatedAt.getTime()) next.set(r.id, known);
      else stale.push(r.id);
    }
    for (let i = 0; i < stale.length; i += BODY_BATCH) {
      const bodies = await this.prisma.article.findMany({ where: { id: { in: stale.slice(i, i + BODY_BATCH) } }, select: { id: true, bodyHtml: true, updatedAt: true } });
      for (const b of bodies) next.set(b.id, { at: b.updatedAt.getTime(), shingles: articleShingles(b.bodyHtml) });
    }
    this.prints = next;
    return rows.filter((r) => r.id !== excludeId).map((r) => ({ slug: r.slug, title: r.title, focusKeyword: r.focusKeyword, shingles: next.get(r.id)?.shingles ?? [] }));
  }
}
