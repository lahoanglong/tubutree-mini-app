import { Controller, Get, Header, Injectable, Logger, NotFoundException, Optional, Query, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../../../common/decorators/public.decorator';
import { anonymousIpTracker } from '../../../../common/throttle/throttle.config';
import { PrismaService } from '../../../../prisma/prisma.service';
import { CatalogService } from '../../../catalog/catalog.service';
import type { MssEnrichmentPayload } from '../../../catalog/mss-enrichment';
import { MssFlagsService } from '../mss-flags';
import { MssClient, MssRequestError } from '../mss.client';
import { parseMssProductDoc } from './mss-catalog-doc';
import { mssMediaHosts } from './mss-media';
import { toPublicProductDetail } from '../../../catalog/catalog-public';
import { readMssPreviewToken } from './mss-preview-token';
import { withTubuStoryVariations } from './mss-catalog.service';

/** Thân lỗi ổn định cho trang `_preview` của web: hết hạn/sai token và không tìm thấy đều là 404 (không nói sai ở đâu). */
export const MSS_PREVIEW_EXPIRED = { error: 'preview_expired', message: 'Phiên xem trước đã hết hạn, mở lại từ MSS' } as const;
export const MSS_PREVIEW_UNAVAILABLE = { error: 'preview_unavailable', message: 'MSS chưa trả được bản nháp, thử lại sau' } as const;
export const MSS_PREVIEW_NOT_FOUND = { error: 'not_found', message: 'Sản phẩm chưa có trên Tubu hoặc chưa hiện công khai' } as const;

@Injectable()
export class MssPreviewService {
  private readonly logger = new Logger(MssPreviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: MssFlagsService,
    private readonly client: MssClient,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /**
   * Trang sản phẩm dựng từ dữ liệu Tubu (giá, tồn, biến thể, đánh giá) cộng nội dung NHÁP của MSS, đúng dạng `GET /products/:slug`.
   * Bản nháp lấy trực tiếp từ MSS theo token, không lưu ở đâu. Token sai dạng/hết hạn thì 404 mà không gọi MSS; chữ ký token do MSS kiểm.
   */
  async product(token: unknown) {
    const claims = readMssPreviewToken(token);
    if (!claims || !this.flags.configured()) throw new NotFoundException(MSS_PREVIEW_EXPIRED);
    // Tra sản phẩm TRƯỚC khi gọi MSS: Tubu không kiểm được chữ ký token, nên token tự dựng đúng dạng với mã sản phẩm bịa không được đổi thành
    // một lời gọi đã ký sang MSS (đốt hạn mức khoá của Tubu bên đó).
    const product = await this.prisma.product.findUnique({ where: { pancakeId: claims.pid }, select: { slug: true } });
    if (!product) throw new NotFoundException(MSS_PREVIEW_NOT_FOUND);
    let data: unknown;
    try {
      const res = await this.client.request('GET', `/catalog/preview?token=${encodeURIComponent(token as string)}`, { op: 'GET catalog/preview' });
      data = res.data;
    } catch (err) {
      if (err instanceof MssRequestError && (err.status === 401 || err.status === 404 || err.status === 410)) throw new NotFoundException(MSS_PREVIEW_EXPIRED);
      this.logger.warn(`Không lấy được bản nháp MSS: ${err instanceof MssRequestError ? err.kind : err instanceof Error ? err.message : err}`);
      throw new ServiceUnavailableException(MSS_PREVIEW_UNAVAILABLE);
    }
    const parsed = parseMssProductDoc(data, { mediaHosts: mssMediaHosts(), preview: true });
    // Bản MSS trả phải đúng sản phẩm của token: MSS lỗi trả nhầm sản phẩm thì không hiện nội dung của sản phẩm khác.
    if (!parsed.ok || parsed.doc.pancakeProductId !== claims.pid) throw new ServiceUnavailableException(MSS_PREVIEW_UNAVAILABLE);
    const payload = await this.withStoryVariations(await this.withCategories(parsed.doc.payload, parsed.doc.categorySlugs), claims.pid);
    const catalog = this.moduleRef?.get(CatalogService, { strict: false });
    if (!catalog) throw new ServiceUnavailableException(MSS_PREVIEW_UNAVAILABLE);
    let pdp: Awaited<ReturnType<CatalogService['getBySlug']>>;
    try {
      pdp = await catalog.getBySlug(product.slug, { enrichment: payload });
    } catch (err) {
      // Sản phẩm có trên Tubu nhưng đang ẩn hay chờ duyệt: PDP công khai trả 404, người soạn cần biết đúng lý do thay vì "hết hạn".
      if (err instanceof NotFoundException) throw new NotFoundException(MSS_PREVIEW_NOT_FOUND);
      throw err;
    }
    // Cùng bộ lọc trường công khai với GET /products/:slug: trang xem trước không lộ cột nội bộ.
    return { ...toPublicProductDetail(pdp), preview: { version: claims.ver, expiresAt: new Date(claims.exp * 1000).toISOString() } };
  }

  /** Như lượt kéo: mã biến thể Pancake trong câu chuyện đổi sang id biến thể Tubu, để bấm vòng cung biến thể chọn đúng phân loại. */
  private async withStoryVariations(payload: MssEnrichmentPayload, pancakeProductId: string): Promise<MssEnrichmentPayload> {
    if (!payload.storyConfig) return payload;
    const rows = await this.prisma.variation.findMany({
      where: { product: { pancakeId: pancakeProductId }, pancakeId: { not: null } },
      select: { id: true, pancakeId: true },
    });
    return withTubuStoryVariations(payload, new Map(rows.map((v) => [v.pancakeId!, v.id])));
  }

  private async withCategories(payload: MssEnrichmentPayload, slugs: string[] | null): Promise<MssEnrichmentPayload> {
    if (slugs === null) return payload;
    const rows = slugs.length ? await this.prisma.category.findMany({ where: { slug: { in: slugs } }, select: { id: true } }) : [];
    return { ...payload, categoryIds: slugs.length > 0 && rows.length === 0 ? null : rows.map((r) => r.id) };
  }
}

/**
 * Bản xem trước cho người soạn ở MSS (hợp đồng mục 1.5). Công khai nhưng chỉ mở bằng token MSS ký; không lưu bộ đệm, không cho máy tìm
 * kiếm lập chỉ mục. Trang web `/san-pham/_preview` gọi đường này từ máy chủ.
 */
@Controller('mss/preview')
export class MssPreviewController {
  constructor(private readonly preview: MssPreviewService) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 60, getTracker: anonymousIpTracker } })
  @Get('product')
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  product(@Query('token') token: string) {
    return this.preview.product(token);
  }
}
