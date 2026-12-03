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
  'chai can lit l ml g gr kg goi hop tui lon combo bo tang kem het hang mau moi dung thu le x va cho cua loai size khong ban hsd bao li xi khan hu thuy tinh huong mini thung loc mua date refill fuwa tubu tree mot hai ba bon nam sau bay tam chin muoi'.split(' '),
);
const isUnitToken = (t: string): boolean => /^x?\d+(ml|l|g|gr|kg)?x?$/.test(t);

// Loại hàng nhận diện trên chữ CÓ DẤU (đã chuẩn hoá NFC, chữ thường): bỏ dấu thì "lâu" (thơm lâu), "bốn", "cầu vồng" trùng "lau", "bồn cầu".
// Tin gõ không dấu vẫn nhận các cụm không nhập nhằng. Mỗi loại là một khoá; lựa chọn mang loại mà sản phẩm không có = tin gộp nhiều loại hàng.
const L = '(?<![\\p{L}\\p{N}])';
const R = '(?![\\p{L}\\p{N}])';
const CATEGORY_PATTERNS: readonly [key: string, re: RegExp][] = [
  ['giat', new RegExp(`${L}(giặt|giat)${R}`, 'u')],
  ['lau', new RegExp(`${L}lau${R}`, 'u')],
  ['rua', new RegExp(`${L}(rửa|rua)${R}`, 'u')],
  ['ngam', new RegExp(`${L}(ngâm|ngam)${R}`, 'u')],
  ['boncau', new RegExp(`${L}(bồn cầu|bon cau|toilet)${R}`, 'u')],
];

function categoriesOf(text: string): Set<string> {
  const t = text.normalize('NFC').toLowerCase();
  return new Set(CATEGORY_PATTERNS.filter(([, re]) => re.test(t)).map(([k]) => k));
}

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
  const ownText = [input.productName, ...(input.variationNames ?? [])].join(' ');
  const own = contentTokens(ownText);
  const ownCategory = categoriesOf(input.productName);
  const foreign: string[] = [];
  let multi = false;
  for (const option of options) {
    // Loại hàng khác của sản phẩm kể cả khi lựa chọn viết đủ tên ("Nước rửa chén Fuwa3e hương Cam" trùng chữ Nước, Fuwa3e, Cam với nước giặt Cam).
    const otherCategory = [...categoriesOf(option)].some((c) => !ownCategory.has(c));
    const t = contentTokens(option);
    if (!otherCategory && t.size === 0) continue;
    const shared = [...t].filter((x) => own.has(x)).length;
    if (!otherCategory && shared * 2 > t.size) continue;
    foreign.push(option);
    if (otherCategory) multi = true;
  }
  return { level: multi ? 'multi' : foreign.length > 0 ? 'sibling' : 'ok', foreignOptions: foreign };
}
