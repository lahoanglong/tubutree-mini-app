import { Injectable } from '@nestjs/common';
import { vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';

/** Số từ Google của một kỳ. Bài không có trong `pages` được hiểu là 0 lượt hiện, trừ khi `partial`. */
export interface SearchWindow {
  from: string;
  to: string;
  /** Bảng Trang có thể thiếu trang (bị Google cắt, hoặc xuất khi đang lọc): bài vắng mặt là chưa biết, không phải 0. */
  partial?: boolean;
  /** Theo slug của bài trong Cẩm nang. */
  pages: ReadonlyMap<string, { impressions: number; clicks: number }>;
}

/** Cổng đọc số liệu Google cho bảng sức khoẻ bài viết. */
export abstract class ArticleSearchStats {
  /**
   * Kỳ `days` ngày gần nhất. Search Console trễ 2–3 ngày nên kỳ đủ `days` ngày, kết thúc cách `now` tối đa 4 ngày, vẫn là phủ đủ.
   * Trả null khi dữ liệu đã nhập không phủ đủ kỳ: null chặn đề xuất ẩn bài, 0 thì không.
   */
  abstract window(days: number, now: Date): Promise<SearchWindow | null>;
}

const DAY_MS = 86_400_000;
/** Số của Search Console tới chậm: kỳ kết thúc cách hôm nay chừng này ngày vẫn là kỳ gần nhất. */
const LAG_DAYS = 4;
/** "3 tháng qua" của Google dài tới 92 ngày: kỳ dài hơn mốc chừng này vẫn dùng cho mốc đó. */
const EXTRA_DAYS = 3;
const ARTICLE_PATH = '/cam-nang/';

/** Đọc bảng Trang đã nhập từ Search Console (`SearchStatsService`). */
@Injectable()
export class StoredArticleSearchStats extends ArticleSearchStats {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async window(days: number, now: Date): Promise<SearchWindow | null> {
    const today = new Date(`${vnDateKey(now)}T00:00:00Z`).getTime();
    const recent = await this.prisma.searchStatImport.findMany({
      where: { kind: 'PAGE', toDate: { gte: new Date(today - LAG_DAYS * DAY_MS), lte: new Date(today) } },
      orderBy: [{ toDate: 'desc' }, { fromDate: 'desc' }],
    });
    const found = recent.find((p) => {
      const length = (p.toDate.getTime() - p.fromDate.getTime()) / DAY_MS + 1;
      return length >= days && length <= days + EXTRA_DAYS;
    });
    if (!found) return null;
    const rows = await this.prisma.searchStat.findMany({
      where: { importId: found.id, OR: [{ page: '/' }, { page: { startsWith: ARTICLE_PATH } }] },
      select: { page: true, impressions: true, clicks: true },
    });
    return {
      from: found.fromDate.toISOString().slice(0, 10),
      to: found.toDate.toISOString().slice(0, 10),
      pages: new Map(rows.filter((r) => r.page !== '/').map(({ page, impressions, clicks }) => [page.slice(ARTICLE_PATH.length), { impressions, clicks }])),
      // Bản xuất trọn website luôn có Trang chủ. Thiếu Trang chủ là tệp đã bật bộ lọc hoặc của tên miền khác.
      partial: found.truncated || !rows.some((r) => r.page === '/'),
    };
  }
}
