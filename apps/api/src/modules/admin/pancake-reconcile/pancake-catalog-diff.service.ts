import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { PancakeClient } from '../../integrations/pancake/pancake.client';
import { pageProducts } from '../../integrations/pancake/pancake-sync.service';
import { CATALOG_DIFF_WEB_SELECT, buildCatalogDiffReport, diffCatalog, seenVariationsOf, type CatalogDiffFlag, type CatalogDiffReport, type CatalogDiffRow, type PancakeSeenVariation } from './pancake-catalog-diff';

/** Trần số trang đọc: danh mục lớn hơn thì báo lỗi thay vì trả báo cáo thiếu (thiếu trang sẽ hiện sai "chưa có ở Pancake"). */
export const CATALOG_DIFF_MAX_PAGES = 300;
/** Một lần đọc Pancake dùng chung cho mọi người bấm trong khoảng này (đọc cả danh mục là nặng và Pancake giới hạn tốc độ). */
export const CATALOG_DIFF_CACHE_MS = 5 * 60_000;

/**
 * Đối soát Pancake ↔ web (chỉ đọc): đọc danh mục Pancake bằng cùng đường `fetchProducts` của lượt đồng bộ nhưng KHÔNG ghi gì vào DB, rồi so với
 * biến thể đã gắn của kho Tubu. Đọc dở (lỗi trang, chạm trần trang, ít hơn `total_entries`) là lỗi, không bao giờ trả báo cáo thiếu.
 */
@Injectable()
export class PancakeCatalogDiffService {
  private cache: { at: number; seen: PancakeSeenVariation[] } | null = null;
  private inflight: Promise<PancakeSeenVariation[]> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: PancakeClient,
  ) {}

  private async readPancake(): Promise<PancakeSeenVariation[]> {
    const products: unknown[] = [];
    let expected: number | null = null;
    for (let page = 1; ; page++) {
      if (page > CATALOG_DIFF_MAX_PAGES) throw new ServiceUnavailableException(`Danh mục Pancake quá ${CATALOG_DIFF_MAX_PAGES} trang, không đối soát hết được.`);
      const res = await this.client.fetchProducts(page);
      if (typeof res.total_entries === 'number') expected = res.total_entries;
      const rows = pageProducts(res);
      if (rows.length === 0) break;
      products.push(...rows);
      if (typeof res.total_pages === 'number' && page >= res.total_pages) break;
    }
    if (expected !== null && products.length < expected) {
      throw new ServiceUnavailableException(`Pancake báo ${expected} sản phẩm nhưng chỉ đọc được ${products.length}: thử lại sau.`);
    }
    return seenVariationsOf(products);
  }

  private async pancake(now: number): Promise<PancakeSeenVariation[]> {
    if (this.cache && now - this.cache.at < CATALOG_DIFF_CACHE_MS) return this.cache.seen;
    this.inflight ??= this.readPancake()
      .then((seen) => {
        this.cache = { at: now, seen };
        return seen;
      })
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }

  /** Mọi dòng lệch, nặng trước (nguồn chung của bảng và CSV). */
  async rows(minDrift: number, now = new Date()): Promise<{ rows: CatalogDiffRow[]; pancakeVariations: number; webLinked: number }> {
    const seen = await this.pancake(now.getTime());
    const web = await this.prisma.variation.findMany({
      where: { pancakeId: { not: null }, product: { fulfilment: 'TUBU' } },
      select: CATALOG_DIFF_WEB_SELECT,
      orderBy: { sku: 'asc' },
    });
    return { rows: diffCatalog(seen, web, minDrift), pancakeVariations: seen.length, webLinked: web.length };
  }

  async report(minDrift: number, flag?: CatalogDiffFlag, now = new Date()): Promise<CatalogDiffReport> {
    const { rows, pancakeVariations, webLinked } = await this.rows(minDrift, now);
    return buildCatalogDiffReport(rows, { pancakeVariations, webLinked, minDrift, now, flag });
  }
}
