import { Injectable } from '@nestjs/common';

/** Số từ Google của một kỳ. Bài không có trong `pages` được hiểu là 0 lượt hiện, nên chỉ trả kỳ khi bảng Trang đã nhập đủ. */
export interface SearchWindow {
  from: string;
  to: string;
  /** Theo slug của bài trong Cẩm nang. */
  pages: ReadonlyMap<string, { impressions: number; clicks: number }>;
}

/**
 * Cổng đọc số liệu Google cho bảng sức khoẻ bài viết. Nguồn thật là bảng nhập từ Search Console (nhánh feat/tubu-nhap-so-lieu-google-23-12):
 * khi nhánh đó vào main thì viết một lớp đọc bảng ấy và thay `NoArticleSearchStats` trong ArticlesModule.
 */
export abstract class ArticleSearchStats {
  /**
   * Kỳ `days` ngày gần nhất. Search Console trễ 2–3 ngày nên kỳ đủ `days` ngày, kết thúc cách `now` tối đa 4 ngày, vẫn là phủ đủ.
   * Trả null khi dữ liệu đã nhập không phủ đủ kỳ: null chặn đề xuất ẩn bài, 0 thì không.
   */
  abstract window(days: number, now: Date): Promise<SearchWindow | null>;
}

@Injectable()
export class NoArticleSearchStats extends ArticleSearchStats {
  async window(): Promise<null> {
    return null;
  }
}
