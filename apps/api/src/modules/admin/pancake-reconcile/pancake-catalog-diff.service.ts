import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { PancakeClient } from '../../integrations/pancake/pancake.client';
import { payloadId } from '../../integrations/pancake/pancake-payload';
import { isRecord, pageProducts } from '../../integrations/pancake/pancake-sync.service';
import { CATALOG_DIFF_WEB_SELECT, buildCatalogDiffReport, diffCatalog, seenVariationsOf, type CatalogDiffFlag, type CatalogDiffReport, type CatalogDiffRow, type PancakeSeenVariation } from './pancake-catalog-diff';

/** Trần số trang đọc: danh mục lớn hơn thì báo lỗi thay vì trả báo cáo thiếu (thiếu trang sẽ hiện sai "chưa có ở Pancake"). */
export const CATALOG_DIFF_MAX_PAGES = 300;
/** Một lần đọc Pancake dùng chung cho mọi người bấm trong khoảng này (đọc cả danh mục là nặng và Pancake giới hạn tốc độ). */
export const CATALOG_DIFF_CACHE_MS = 5 * 60_000;
/** "Đọc lại" bỏ qua bộ nhớ đệm nhưng không quá một lần mỗi khoảng này (Pancake giới hạn tốc độ). */
export const CATALOG_DIFF_REFRESH_MIN_MS = 30_000;
/** Cùng ngưỡng với bước ngừng bán của đồng bộ: quá nửa món web đang bán mà "không thấy trên Pancake" là nghi đọc thiếu, không phải lệch thật. */
export const CATALOG_DIFF_MAX_MISSING_RATIO = 0.5;

/**
 * Đối soát Pancake ↔ web (chỉ đọc): đọc danh mục Pancake bằng cùng đường `fetchProducts` của lượt đồng bộ nhưng KHÔNG ghi gì vào DB, rồi so với
 * biến thể đã gắn của kho Tubu. Đọc dở (lỗi trang, chạm trần trang, ít hơn `total_entries`) là lỗi, không bao giờ trả báo cáo thiếu.
 */
@Injectable()
export class PancakeCatalogDiffService {
  private cache: { at: number; seen: PancakeSeenVariation[] } | null = null;
  private inflight: Promise<{ at: number; seen: PancakeSeenVariation[] }> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: PancakeClient,
  ) {}

  private async readPancake(): Promise<PancakeSeenVariation[]> {
    const products = new Map<string, unknown>();
    let loose = 0;
    let expectedEntries: number | null = null;
    let expectedPages: number | null = null;
    let lastPage = 0;
    for (let page = 1; ; page++) {
      if (page > CATALOG_DIFF_MAX_PAGES) throw new ServiceUnavailableException(`Danh mục Pancake quá ${CATALOG_DIFF_MAX_PAGES} trang, không đối soát hết được.`);
      const res = await this.client.fetchProducts(page);
      if (typeof res.total_entries === 'number') expectedEntries = res.total_entries;
      if (typeof res.total_pages === 'number') expectedPages = res.total_pages;
      const rows = pageProducts(res);
      if (rows.length === 0) break;
      lastPage = page;
      for (const row of rows) {
        const id = isRecord(row) ? (payloadId(row.id) ?? payloadId(row.product_id)) : null;
        if (id) products.set(id, row);
        else products.set(`#${loose++}`, row);
      }
      if (expectedPages !== null && page >= expectedPages) break;
    }
    // Đọc dở không bao giờ thành báo cáo: thiếu trang sẽ hiện thành "không thấy trên Pancake" oan.
    if (products.size === 0) throw new ServiceUnavailableException('Pancake trả danh mục rỗng: không đối soát (nghi sai cửa hàng hoặc khoá).');
    if (expectedPages !== null && lastPage < expectedPages) {
      throw new ServiceUnavailableException(`Pancake báo ${expectedPages} trang nhưng chỉ đọc được ${lastPage}: thử lại sau.`);
    }
    if (expectedEntries !== null && products.size < expectedEntries) {
      throw new ServiceUnavailableException(`Pancake báo ${expectedEntries} sản phẩm nhưng chỉ đọc được ${products.size}: thử lại sau.`);
    }
    return seenVariationsOf([...products.values()]);
  }

  private async pancake(now: number, fresh: boolean): Promise<{ at: number; seen: PancakeSeenVariation[] }> {
    const c = this.cache;
    if (c && (fresh ? now - c.at < CATALOG_DIFF_REFRESH_MIN_MS : now - c.at < CATALOG_DIFF_CACHE_MS)) return c;
    this.inflight ??= this.readPancake()
      .then((seen) => {
        this.cache = { at: now, seen };
        return this.cache;
      })
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }

  /** Mọi dòng lệch, nặng trước (nguồn chung của bảng và CSV). `fresh` bỏ qua bộ nhớ đệm (không quá một lần mỗi 30 giây). */
  async rows(minDrift: number, now = new Date(), fresh = false): Promise<{ rows: CatalogDiffRow[]; pancakeVariations: number; webLinked: number; readAt: Date }> {
    const { at, seen } = await this.pancake(now.getTime(), fresh);
    const web = await this.prisma.variation.findMany({
      where: { pancakeId: { not: null }, product: { fulfilment: 'TUBU' } },
      select: CATALOG_DIFF_WEB_SELECT,
      orderBy: { sku: 'asc' },
    });
    const rows = diffCatalog(seen, web, minDrift);
    const sold = web.filter((v) => v.isActive && v.product.isActive).length;
    const missing = rows.filter((r) => r.flags.includes('MISSING_ON_PANCAKE')).length;
    if (sold > 0 && missing > sold * CATALOG_DIFF_MAX_MISSING_RATIO) {
      throw new ServiceUnavailableException(`${missing}/${sold} món web đang bán "không thấy trên Pancake": nghi đọc thiếu danh mục, không hiện báo cáo. Thử lại sau.`);
    }
    return { rows, pancakeVariations: seen.length, webLinked: web.length, readAt: new Date(at) };
  }

  async report(minDrift: number, flag?: CatalogDiffFlag, now = new Date(), fresh = false): Promise<CatalogDiffReport> {
    const { rows, pancakeVariations, webLinked, readAt } = await this.rows(minDrift, now, fresh);
    return buildCatalogDiffReport(rows, { pancakeVariations, webLinked, minDrift, now: readAt, flag });
  }
}
