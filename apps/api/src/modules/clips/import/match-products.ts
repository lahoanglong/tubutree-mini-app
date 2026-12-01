export interface MatchableProduct {
  id: string;
  name: string;
  brand: string | null;
}

const MAX_SUGGESTIONS = 3;

/** Từ nối, đơn vị và từ bao bì: trùng những từ này không nói gì về sản phẩm. Từ có dấu như "gội" thành "goi" sau khi bỏ dấu nên không đưa "goi" vào đây. */
const STOP_WORDS = new Set(['va', 'la', 'cua', 'cho', 'co', 'voi', 'the', 'mot', 'cac', 'nhung', 'de', 'khi', 'tu', 'trong', 'nay', 'combo', 'set', 'chai', 'hop', 'tui', 'ml', 'kg', 'gr']);

/** Chữ thường, bỏ dấu (đ thành d), mọi ký tự ngoài chữ và số thành khoảng trắng. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const tokens = (text: string): string[] => normalize(text).split(' ').filter(Boolean);

/** Từ đủ nghĩa để so khớp: từ hai ký tự trở lên, không chứa số (500ml, 3in1), không phải từ nối. */
const isMeaningful = (word: string): boolean => word.length >= 2 && !/\d/.test(word) && !STOP_WORDS.has(word);

/**
 * Gợi ý tối đa 3 sản phẩm cho tiêu đề video: tên thương hiệu phải có trong tiêu đề (nguyên từ) và tên sản phẩm phải trùng
 * ít nhất một từ đủ nghĩa. Nhiều từ trùng hơn xếp trước, hoà thì giữ thứ tự danh sách.
 */
export function suggestProducts(title: string, products: readonly MatchableProduct[]): string[] {
  const titleTokens = tokens(title);
  if (titleTokens.length === 0) return [];
  const titleText = ` ${titleTokens.join(' ')} `;
  const titleWords = new Set(titleTokens);

  const scored: { id: string; score: number; order: number }[] = [];
  const seen = new Set<string>();
  products.forEach((product, order) => {
    if (seen.has(product.id)) return;
    const brand = tokens(product.brand ?? '');
    if (brand.length === 0 || !titleText.includes(` ${brand.join(' ')} `)) return;
    const brandWords = new Set(brand);
    const shared = new Set(tokens(product.name).filter((w) => !brandWords.has(w) && isMeaningful(w) && titleWords.has(w)));
    if (shared.size === 0) return;
    seen.add(product.id);
    scored.push({ id: product.id, score: shared.size, order });
  });

  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, MAX_SUGGESTIONS)
    .map((s) => s.id);
}
