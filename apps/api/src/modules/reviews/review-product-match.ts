/**
 * Đánh giá nhập từ sàn mang `variantLabel` = danh sách MỌI lựa chọn của tin trên sàn (nối bằng `|` hoặc `,`), không phải phân loại khách đã mua.
 * Một tin Shopee gộp nhiều sản phẩm của Tubu Tree (hương cam/bạc hà, 100ml/500ml, bộ dùng thử có lau sàn, bồn cầu, rửa chén...) nên đánh giá
 * và ảnh của nó không thể gắn chắc chắn cho MỘT sản phẩm. Hàm này so các lựa chọn đó với tên + phân loại của sản phẩm đã gắn.
 *
 * - `ok`: mọi lựa chọn là dung tích/số lượng/quà hoặc trùng sản phẩm.
 * - `sibling`: có lựa chọn khác hương/loại nhưng cùng dòng hàng (đồ lót ≠ giặt Cam/Bạc Hà): ảnh có thể là của sản phẩm anh em.
 * - `multi`: có lựa chọn thuộc LOẠI hàng khác (lau sàn, bồn cầu, rửa chén...): tin gộp nhiều loại, ảnh nhiều khả năng sai sản phẩm.
 */
export type ReviewMatchLevel = 'ok' | 'sibling' | 'multi';

export interface ReviewMatchInput {
  productName: string;
  variationNames?: readonly string[];
  variantLabel: string | null | undefined;
}

export interface ReviewMatchResult {
  level: ReviewMatchLevel;
  /** Lựa chọn của tin không liên quan tới sản phẩm (nguyên văn, để người duyệt đọc). */
  foreignOptions: string[];
}

const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ');

// Chữ không nói gì về loại hàng: đơn vị, số lượng, quà tặng, tình trạng bán.
const GENERIC = new Set(
  'chai can lit l ml g gr kg goi hop tui lon combo bo tang kem het hang mau moi dung thu le x va cho cua loai size khong ban hsd bao li xi khan hu thuy tinh huong mini'.split(' '),
);
const isUnitToken = (t: string): boolean => /^\d+(ml|l|g|gr|kg)?$/.test(t);

// Chữ chỉ LOẠI hàng (không phải hương/dung tích): lựa chọn mang loại hàng mà sản phẩm không có = tin gộp nhiều loại hàng.
const CATEGORY = new Set('giat lau rua ngam bon cau toilet'.split(' '));

function contentTokens(s: string): Set<string> {
  return new Set(fold(s).split(/\s+/).filter((t) => t && !GENERIC.has(t) && !isUnitToken(t)));
}

export function reviewListingOptions(variantLabel: string | null | undefined): string[] {
  return (variantLabel ?? '')
    .split(/[|,]/)
    .map((o) => o.trim())
    .filter(Boolean);
}

export function assessReviewProductMatch(input: ReviewMatchInput): ReviewMatchResult {
  const options = reviewListingOptions(input.variantLabel);
  if (options.length === 0) return { level: 'ok', foreignOptions: [] };
  const own = contentTokens([input.productName, ...(input.variationNames ?? [])].join(' '));
  const ownCategory = new Set([...own].filter((t) => CATEGORY.has(t)));
  const foreign: string[] = [];
  let multi = false;
  for (const option of options) {
    const t = contentTokens(option);
    if (t.size === 0) continue;
    const shared = [...t].filter((x) => own.has(x)).length;
    if (shared * 2 > t.size) continue;
    foreign.push(option);
    if ([...t].some((x) => CATEGORY.has(x) && !ownCategory.has(x))) multi = true;
  }
  return { level: multi ? 'multi' : foreign.length > 0 ? 'sibling' : 'ok', foreignOptions: foreign };
}
