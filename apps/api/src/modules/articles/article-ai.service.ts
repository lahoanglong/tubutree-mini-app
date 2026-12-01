import { BadGatewayException, BadRequestException, GatewayTimeoutException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ARTICLE_PRODUCTS_MAX, articleClaimReport, articleSlugFromTitle, legacyKeywordOverlap } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { AnthropicCallError, AnthropicClient } from '../ai-advisor/anthropic.client';
import { ingredientNames } from '../catalog/ingredient-names';
import { buildArticleDraftMessages, parseArticleDraftReply } from './article-draft-prompt';

/** Bài 900–1400 chữ cộng phần suy nghĩ của model nằm trong `max_tokens`: chừa dư để JSON không bị cụt. */
export const ARTICLE_AI_MAX_TOKENS = 4500;
/** Apache trước API cắt kết nối ở 60 s: dừng sớm hơn để admin nhận lời báo rõ thay vì lỗi 502 trống. */
export const ARTICLE_AI_TIMEOUT_MS = 50_000;
/** Mỗi lượt soạn chỉ nhận 1–2 sản phẩm (bài nhắc mỗi món một lần). */
export const ARTICLE_AI_PRODUCTS_MAX = 2;
const MAX_CONCURRENT = 1;

export interface ArticleAiDraftInput {
  focusKeyword: string;
  topicId: string;
  productIds: readonly string[];
}

/**
 * AI soạn nháp bài Cẩm nang cho admin. Máy chủ tự gom chủ đề và dữ liệu sản phẩm từ DB (không tin chữ máy khách gửi), gọi Claude qua `AnthropicClient`
 * (khoá và model do client đó chọn) và trả bản nháp kèm báo cáo chữ cấm và cảnh báo trùng từ khoá blog cũ. Không ghi DB: người biên tập xem, sửa rồi lưu.
 * Một lượt một lúc (tốn tiền, treo kết nối dài). Log và lỗi không mang prompt, lời model hay khoá.
 */
@Injectable()
export class ArticleAiService {
  private readonly logger = new Logger(ArticleAiService.name);
  private inFlight = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: AnthropicClient,
  ) {}

  async draft(input: ArticleAiDraftInput) {
    if (!this.client.isConfigured()) throw new ServiceUnavailableException('AI chưa được cấu hình');
    // Giữ cổng trước mọi `await`: hai lượt gọi liền nhau không được cùng thấy cổng trống.
    if (this.inFlight >= MAX_CONCURRENT) throw new ServiceUnavailableException('AI đang soạn bài khác, thử lại sau ít phút');
    this.inFlight += 1;
    try {
      return await this.run(input);
    } finally {
      this.inFlight -= 1;
    }
  }

  private async run(input: ArticleAiDraftInput) {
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
    const { system, user } = buildArticleDraftMessages({ focusKeyword, topic, products: drafts });
    let text: string;
    try {
      text = await this.client.complete(system, user, ARTICLE_AI_MAX_TOKENS, ARTICLE_AI_TIMEOUT_MS);
    } catch (e) {
      throw this.upstreamError(e);
    }

    const draft = parseArticleDraftReply(text);
    if (!draft) {
      this.logger.warn('Soạn bài: Claude trả JSON không dựng được.');
      throw new BadGatewayException('AI trả bài không đọc được');
    }
    return {
      ...draft,
      slug: articleSlugFromTitle(draft.title),
      claims: articleClaimReport({ title: draft.title, description: draft.description, bodyHtml: draft.bodyHtml, faq: draft.faq }),
      legacyOverlap: legacyKeywordOverlap(focusKeyword),
    };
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
