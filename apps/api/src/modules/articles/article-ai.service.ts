import { BadGatewayException, BadRequestException, GatewayTimeoutException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ARTICLE_PRODUCTS_MAX, ARTICLE_SLUG_MAX, articleClaimReport, articleSlugFromTitle, legacyKeywordOverlap, ARTICLE_UNVERIFIED_MARK, type ArticleBrief } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { AnthropicCallError, AnthropicClient } from '../ai-advisor/anthropic.client';
import { CatalogService } from '../catalog/catalog.service';
import { ingredientNames } from '../catalog/ingredient-names';
import { MINIAPP_RESTRICTED_PRODUCT_WHERE } from '../catalog/miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { assertArticleBrief, finishArticleDraft } from './article-brief';
import { buildArticleDraftMessages, parseArticleDraftReply } from './article-draft-prompt';
import {
  ARTICLE_SEO_POOL_MAX,
  ARTICLE_SEO_SCHEMA,
  buildArticleSeoMessages,
  foldVi,
  parseArticleSeoReply,
  rankByKeyword,
  type ArticleSeoCandidate,
} from './article-seo-prompt';
import { ArticlesService, RESERVED_SLUGS } from './articles.service';

/** Bài 900–1400 chữ cộng phần suy nghĩ của model nằm trong `max_tokens`: chừa dư để JSON không bị cụt. */
export const ARTICLE_AI_MAX_TOKENS = 4500;
/** Apache trước API cắt kết nối ở 60 s: dừng sớm hơn để admin nhận lời báo rõ thay vì lỗi 502 trống. */
export const ARTICLE_AI_TIMEOUT_MS = 50_000;
/** Mỗi lượt soạn chỉ nhận 1–2 sản phẩm (bài nhắc mỗi món một lần). */
export const ARTICLE_AI_PRODUCTS_MAX = 2;
const MAX_CONCURRENT = 1;
/** Số món đang bán còn hàng quét theo bán chạy 30 ngày, trước khi xếp theo từ khoá và cắt còn `ARTICLE_SEO_POOL_MAX`. */
export const ARTICLE_SEO_SCAN_MAX = 200;
const ARTICLE_SEO_TOPICS_MAX = 30;
const SLUG_FALLBACK = 'bai-viet';

export interface ArticleAiDraftInput {
  focusKeyword: string;
  topicId: string;
  productIds: readonly string[];
  brief: ArticleBrief;
}

export interface ArticleSeoDraftInput {
  focusKeyword: string;
  topicId?: string | null;
  brief: ArticleBrief;
}

/** Slug giữ nguyên khi người biên tập xoá dấu ở tiêu đề, nên dấu không được vào slug từ đầu. */
const slugOf = (title: string) => articleSlugFromTitle(title.split(ARTICLE_UNVERIFIED_MARK).join(' '));

/** Nguồn của phiếu điền sẵn vào ô nguồn của bài, giữ thứ tự: chữ "nguồn 1" trong bài khớp dòng 1 ở cuối bài. */
const sourcesOf = (brief: ArticleBrief) => brief.sources.map((s) => ({ label: s.label.trim(), url: s.url.trim() }));

/**
 * AI soạn nháp bài Cẩm nang cho admin. Máy chủ tự gom chủ đề và dữ liệu sản phẩm từ DB (không tin chữ máy khách gửi), gọi Claude qua `AnthropicClient`
 * (khoá và model do client đó chọn) và trả bản nháp kèm báo cáo chữ cấm và cảnh báo trùng từ khoá blog cũ. `draft` không ghi DB (người biên tập xem, sửa rồi
 * lưu); `seoDraft` lưu luôn một bài DRAFT. Cả hai chung cổng một lượt một lúc (tốn tiền, treo kết nối dài). Log và lỗi không mang prompt, lời model hay khoá.
 */
@Injectable()
export class ArticleAiService {
  private readonly logger = new Logger(ArticleAiService.name);
  private inFlight = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: AnthropicClient,
    private readonly catalog: CatalogService,
    private readonly articles: ArticlesService,
  ) {}

  async draft(input: ArticleAiDraftInput) {
    return this.gated(() => this.run(input));
  }

  /**
   * "AI soạn bài SEO": từ khoá và phiếu của người biên tập (chủ đề tuỳ chọn). Máy chủ đưa Claude hàng thật đang bán còn hàng (đã bỏ nhóm Mỹ phẩm và TPBVSK mà Mini App ẩn,
   * vì bài Cẩm nang cũng hiện trong Mini App), Claude chọn món và viết bài; bài được LƯU NGAY ở dạng nháp (không đăng) để người biên tập mở ra sửa.
   */
  async seoDraft(input: ArticleSeoDraftInput, adminId: string) {
    return this.gated(() => this.runSeo(input, adminId));
  }

  private async gated<T>(work: () => Promise<T>): Promise<T> {
    if (!this.client.isConfigured()) throw new ServiceUnavailableException('AI chưa được cấu hình');
    // Giữ cổng trước mọi `await`: hai lượt gọi liền nhau không được cùng thấy cổng trống.
    if (this.inFlight >= MAX_CONCURRENT) throw new ServiceUnavailableException('AI đang soạn bài khác, thử lại sau ít phút');
    this.inFlight += 1;
    try {
      return await work();
    } finally {
      this.inFlight -= 1;
    }
  }

  private async run(input: ArticleAiDraftInput) {
    assertArticleBrief(input.brief);
    const ids = [...new Set(input.productIds.map((s) => s.trim()).filter(Boolean))];
    if (ids.length === 0 || ids.length > Math.min(ARTICLE_AI_PRODUCTS_MAX, ARTICLE_PRODUCTS_MAX)) {
      throw new BadRequestException(`Chọn từ 1 đến ${ARTICLE_AI_PRODUCTS_MAX} sản phẩm để soạn bài.`);
    }
    const topic = await this.prisma.articleTopic.findUnique({ where: { id: input.topicId }, select: { name: true, intro: true } });
    if (!topic) throw new BadRequestException('Không tìm thấy chủ đề');
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: { slug: true, name: true, brand: true, shortDesc: true, description: true, ingredients: true },
    });
    if (products.length !== ids.length) throw new BadRequestException('Không tìm thấy sản phẩm');

    const focusKeyword = input.focusKeyword.trim();
    // Thành phần lưu dạng Json (chuỗi hay danh sách {name}): đổi về một dòng chữ như CopyDraftService.
    const drafts = products.map((p) => ({ ...p, ingredients: ingredientNames(p.ingredients).join(', ') || null }));
    const { system, user } = buildArticleDraftMessages({ focusKeyword, topic, products: drafts, brief: input.brief });
    let text: string;
    try {
      text = await this.client.complete(system, user, ARTICLE_AI_MAX_TOKENS, ARTICLE_AI_TIMEOUT_MS);
    } catch (e) {
      throw this.upstreamError(e);
    }

    const reply = parseArticleDraftReply(text);
    if (!reply) {
      this.logger.warn('Soạn bài: Claude trả JSON không dựng được.');
      throw new BadGatewayException('AI trả bài không đọc được');
    }
    const draft = finishArticleDraft(reply, input.brief);
    const sources = sourcesOf(input.brief);
    return {
      ...draft,
      sources,
      slug: slugOf(draft.title),
      claims: articleClaimReport({ title: draft.title, description: draft.description, bodyHtml: draft.bodyHtml, faq: draft.faq, sources }),
      legacyOverlap: legacyKeywordOverlap(focusKeyword),
    };
  }

  private async runSeo(input: ArticleSeoDraftInput, adminId: string) {
    assertArticleBrief(input.brief);
    const focusKeyword = input.focusKeyword.trim();
    const topicId = input.topicId?.trim() || null;
    const [topics, pool] = await Promise.all([this.seoTopics(topicId), this.seoPool(focusKeyword)]);
    if (pool.length === 0) throw new BadRequestException('Chưa có sản phẩm đang bán còn hàng để gợi ý trong bài.');

    const { system, user } = buildArticleSeoMessages({ focusKeyword, topics, products: pool, brief: input.brief });
    let text: string;
    try {
      text = await this.client.complete(system, user, ARTICLE_AI_MAX_TOKENS, ARTICLE_AI_TIMEOUT_MS, { jsonSchema: ARTICLE_SEO_SCHEMA });
    } catch (e) {
      throw this.upstreamError(e);
    }
    const reply = parseArticleSeoReply(text, pool);
    if (!reply) {
      this.logger.warn('Soạn bài SEO: Claude trả JSON không dựng được.');
      throw new BadGatewayException('AI trả bài không đọc được');
    }
    const draft = finishArticleDraft(reply, input.brief);
    const sources = sourcesOf(input.brief);

    const pickedTopic = topicId ?? (draft.topicName ? (topics.find((t) => foldVi(t.name) === foldVi(draft.topicName!))?.id ?? null) : null);
    const article = await this.articles.create(
      {
        slug: await this.freeSlug(slugOf(draft.title) || SLUG_FALLBACK),
        title: draft.title,
        description: draft.description,
        bodyHtml: draft.bodyHtml,
        productIds: draft.productIds,
        topicId: pickedTopic,
        focusKeyword,
        faq: draft.faq,
        sources,
      },
      adminId,
    );
    return {
      article,
      outline: draft.outline,
      claims: articleClaimReport({ title: draft.title, description: draft.description, bodyHtml: article.bodyHtml, faq: draft.faq, sources }),
      legacyOverlap: legacyKeywordOverlap(focusKeyword),
    };
  }

  /** Chủ đề đã chọn (phải có thật), hoặc các chủ đề đang bật để Claude tự xếp bài vào. */
  private async seoTopics(topicId: string | null): Promise<{ id: string; name: string; intro: string }[]> {
    const select = { id: true, name: true, intro: true } as const;
    if (topicId) {
      const t = await this.prisma.articleTopic.findUnique({ where: { id: topicId }, select });
      if (!t) throw new BadRequestException('Không tìm thấy chủ đề');
      return [t];
    }
    return this.prisma.articleTopic.findMany({ where: { isActive: true }, select, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], take: ARTICLE_SEO_TOPICS_MAX });
  }

  /** Hàng đang bán còn hàng, giá lấy từ thẻ sản phẩm (đã tính giá khuyến mãi), xếp theo từ khoá. Nhóm Mini App ẩn (W83-02) không bao giờ vào. */
  private async seoPool(focusKeyword: string): Promise<ArticleSeoCandidate[]> {
    const rows = await this.prisma.product.findMany({
      where: { AND: [{ ...PUBLIC_PRODUCT_WHERE, variations: { some: { isActive: true, stock: { gt: 0 } } } }, { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE }] },
      select: { id: true, categoryIds: true, shortDesc: true },
      orderBy: [{ soldApp30d: 'desc' }, { id: 'asc' }],
      take: ARTICLE_SEO_SCAN_MAX,
    });
    if (rows.length === 0) return [];
    const categoryIds = [...new Set(rows.flatMap((r) => r.categoryIds))];
    const [cards, categories] = await Promise.all([
      this.catalog.cardsByIds(rows.map((r) => r.id)),
      categoryIds.length > 0 ? this.prisma.category.findMany({ where: { id: { in: categoryIds } }, select: { id: true, name: true } }) : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const cardOf = new Map(cards.map((c) => [c.id, c]));
    const catName = new Map(categories.map((c) => [c.id, c.name]));
    const candidates: ArticleSeoCandidate[] = [];
    for (const r of rows) {
      const card = cardOf.get(r.id);
      const price = card ? (card.salePrice ?? card.basePrice) : 0;
      if (!card || card.inStock === false || !card.slug || !(price > 0)) continue;
      candidates.push({
        id: card.id,
        slug: card.slug,
        name: card.name,
        brand: card.brand ?? null,
        price,
        categoryNames: r.categoryIds.flatMap((id) => (catName.has(id) ? [catName.get(id)!] : [])),
        shortDesc: r.shortDesc ?? null,
      });
    }
    return rankByKeyword(candidates, focusKeyword).slice(0, ARTICLE_SEO_POOL_MAX);
  }

  /** Slug chưa bài nào dùng và không trùng đường dành riêng: thêm "-2", "-3"... khi trùng, vẫn trong `ARTICLE_SLUG_MAX`. Lưu trượt vì slug là đã mất lượt gọi AI. */
  private async freeSlug(base: string): Promise<string> {
    const head = base.slice(0, ARTICLE_SLUG_MAX - 4).replace(/-+$/, '') || SLUG_FALLBACK;
    const [used, redirected] = await Promise.all([
      this.prisma.article.findMany({ where: { slug: { startsWith: head } }, select: { slug: true } }),
      this.prisma.articleRedirect.findMany({ where: { fromSlug: { startsWith: head } }, select: { fromSlug: true } }),
    ]);
    const taken = new Set([...used.map((a) => a.slug), ...redirected.map((r) => r.fromSlug)]);
    RESERVED_SLUGS.forEach((s) => taken.add(s));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n += 1) {
      const slug = `${head}-${n}`;
      if (!taken.has(slug)) return slug;
    }
  }

  /** Lỗi gọi Claude thành lỗi HTTP có lời cho admin; chỉ log loại lỗi. `Error` thường là model dừng sớm (cụt `max_tokens`, từ chối): bài không dùng được. */
  private upstreamError(e: unknown): Error {
    if (!(e instanceof AnthropicCallError)) {
      this.logger.warn('Soạn bài: Claude dừng sớm hoặc lỗi cấu hình.');
      return new BadGatewayException('AI trả bài không đọc được');
    }
    this.logger.warn(`Soạn bài: Claude lỗi (${e.kind}).`);
    if (e.kind === 'busy') return new ServiceUnavailableException('AI đang bận, thử lại sau ít phút');
    if (e.kind === 'timeout') return new GatewayTimeoutException('AI trả lời quá lâu, thử lại sau');
    return new BadGatewayException('AI không trả lời được, thử lại sau');
  }
}
