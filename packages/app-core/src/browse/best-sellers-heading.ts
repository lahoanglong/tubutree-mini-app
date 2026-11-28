import type { BestSellersPage } from '../api/browse';
import { fillBootCopy } from '../shop-copy-boot';

// Kệ Bán chạy nhất của Trang chủ chỉ cần phần này; tab, số hạng và link của trang Bán chạy nhất ở `best-sellers.ts` (gói lười của Mini).

/**
 * Dòng thước đo dưới tiêu đề. Chỉ ghi "30 ngày qua" khi mọi trang đã tải đều xếp theo 30 ngày: có trang nào lùi về tổng lượt bán (API cũ trả 400 cho
 * `best_seller_30d`) thì bảng đang trộn hoặc hoàn toàn theo tổng, và câu "30 ngày" sẽ sai. Thiếu dữ liệu hay thiếu `basis` (cache cũ) coi như 30 ngày.
 */
export function bestSellersBasisCopy(pages: readonly Partial<BestSellersPage>[] | undefined): string {
  return pages?.some((p) => p.basis === 'total') ? fillBootCopy('rank.basisAll') : fillBootCopy('rank.basis');
}

const isCuratedCard = (p: object): boolean => (p as { curated?: unknown }).curated === true;

/**
 * Bảng Bán chạy nhất đang là kệ "Tubu chọn cho bạn": khi chưa đủ số bán thật, API đặt các món admin ghim (kệ `best_sellers`) lên đầu trang 1 và đánh dấu
 * `curated: true` trên từng thẻ đó; phần sau là bảng xếp hạng thường. Dấu nằm trên thẻ (không ở trang) để mọi đường dữ liệu giữ được nó, kể cả nơi chỉ giữ
 * mảng thẻ (kệ Danh mục) hay đã đảo thứ tự (ảnh trước). API cũ không gửi dấu thì không bao giờ là kệ chọn tay.
 */
export function isCuratedShelf(items: readonly object[] | undefined): boolean {
  return Boolean(items?.some(isCuratedCard));
}

/**
 * Thẻ vẽ ở kệ/trang Bán chạy nhất: kệ chọn tay thì chỉ các món ghim (giữ thứ tự), dưới `minItems` món ghim thì không vẽ gì (như kệ thiếu món hôm nay);
 * không phải kệ chọn tay thì nguyên danh sách.
 */
export function curatedShelfItems<T extends object>(items: readonly T[], minItems = 1): T[] {
  if (!isCuratedShelf(items)) return [...items];
  const picks = items.filter(isCuratedCard);
  return picks.length >= minItems ? picks : [];
}

/** Cơ sở của bảng đang hiện: `days30`/`total` như `BestSellersBasis`, thêm `curated` cho kệ chọn tay. */
export type BestSellersHeadingBasis = 'days30' | 'total' | 'curated';

export interface BestSellersHeading {
  basis: BestSellersHeadingBasis;
  title: string;
  /** Dòng thước đo dưới tiêu đề; kệ chọn tay không có số bán nên không có dòng này. */
  subtitle: string | undefined;
  /** Vẽ số hạng (#1, #2…) hay không: kệ chọn tay không phải bảng xếp hạng. */
  ranked: boolean;
}

/**
 * Tiêu đề, dòng thước đo và có xếp hạng hay không của mọi nơi vẽ Bán chạy nhất (kệ Trang chủ, kệ Danh mục, trang Bán chạy nhất; web và Mini).
 * `items` là các thẻ đang hiện; `pages` là các trang đã tải (có `basis`) khi nơi gọi có, để chọn đúng câu thước đo như `bestSellersBasisCopy`.
 */
export function bestSellersHeading(items: readonly object[] | undefined, pages?: readonly Partial<BestSellersPage>[]): BestSellersHeading {
  if (isCuratedShelf(items)) return { basis: 'curated', title: fillBootCopy('rank.curatedTitle'), subtitle: undefined, ranked: false };
  const total = pages?.some((p) => p.basis === 'total') ?? false;
  return { basis: total ? 'total' : 'days30', title: fillBootCopy('rank.title'), subtitle: bestSellersBasisCopy(pages), ranked: true };
}
