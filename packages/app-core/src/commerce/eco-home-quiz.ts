import type { ProductCard } from '../api/catalog';
import { fillTemplate } from '../copy-template';
import type { FlashPriceItem } from '../flash-price';
import type { HttpClient } from '../http';
import { addOneCardPricing } from './add-one-pricing';
import { inCartQuantity } from './flash-line';
import { productCardView, type ProductCardView } from './product-card-view';

/**
 * Bài hỏi "Chọn đồ sạch cho nhà bạn" (cờ `catalog.eco_home_quiz_enabled`; Mini App `/eco-quiz`, web `/chon-do-sach`): 3 câu có/không, máy chủ chọn bộ
 * tối đa 3 món (`GET /eco-home-quiz`), màn vẽ một `ComboCard` với một nút thêm cả bộ (lệnh lô tất cả-hoặc-không có sẵn). Chữ, khoá truy vấn và cách dựng bộ
 * đều ở đây, không ở `shop-copy`: chỉ trang nạp lười của bài hỏi dùng, đặt vào bảng chữ chung là thêm byte vào gói đầu Mini App.
 */
export type EcoQuizQuestion = 'kids' | 'skin' | 'cook';
export const ECO_QUIZ_QUESTIONS: readonly EcoQuizQuestion[] = ['kids', 'skin', 'cook'];
export const ECO_QUIZ_SIZE = 3;
/** Ít hơn 2 món bán được thì không gọi là bộ: màn hiện câu trống và lối xem sản phẩm. */
const ECO_QUIZ_MIN = 2;

export type EcoQuizAnswers = Partial<Record<EcoQuizQuestion, boolean>>;

export const ecoQuizDone = (a: EcoQuizAnswers): a is Record<EcoQuizQuestion, boolean> => ECO_QUIZ_QUESTIONS.every((q) => typeof a[q] === 'boolean');

export const ecoQuizAnswer = (a: EcoQuizAnswers, q: EcoQuizQuestion, yes: boolean): EcoQuizAnswers => ({ ...a, [q]: yes });

const bit = (v: boolean | undefined) => (v ? '1' : '0');

/** Khoá của một bộ câu trả lời, vd "101". */
export const ecoQuizKey = (a: EcoQuizAnswers) => ECO_QUIZ_QUESTIONS.map((q) => bit(a[q])).join('');

export const fetchEcoHomeQuiz = (http: HttpClient, a: EcoQuizAnswers) =>
  http.get<ProductCard[]>('/eco-home-quiz', { query: { kids: bit(a.kids), skin: bit(a.skin), cook: bit(a.cook) } });

/** Tiền tố `bundles`: "Thêm cả bộ" bị từ chối vì tồn kho thì `useBundleAdd` của Mini App tải lại cả bộ này cùng các combo khác. */
export const ecoHomeQuizQuery = (http: HttpClient, a: EcoQuizAnswers) => ({
  queryKey: ['bundles', 'eco-home-quiz', ecoQuizKey(a)] as const,
  queryFn: () => fetchEcoHomeQuiz(http, a),
  staleTime: 60_000,
});

/** Cờ chỉ bật khi ĐÚNG boolean true. */
export const ecoQuizShown = (flag: unknown): boolean => flag === true;

export const ECO_QUIZ_COPY = {
  title: 'Chọn đồ sạch cho nhà bạn',
  lead: '3 câu, chạm là xong',
  'q.kids': 'Nhà có trẻ nhỏ?',
  'q.skin': 'Có ai da nhạy cảm?',
  'q.cook': 'Hay nấu ăn ở nhà?',
  yes: 'Có',
  no: 'Không',
  result: 'Bộ {n} món hợp với nhà bạn',
  added: 'Đã thêm {n} món vào giỏ',
  empty: 'Chưa đủ món phù hợp lúc này',
  browse: 'Xem sản phẩm',
  error: 'Chưa tải được gợi ý',
  off: 'Bài hỏi này chưa mở',
} as const;

export type EcoQuizCopyKey = keyof typeof ECO_QUIZ_COPY;

/** Trần ký tự khi điền giá trị xấu nhất (n = 3): câu hỏi và hai chip Có/Không vừa một hàng ở khổ 375. */
export const ECO_QUIZ_COPY_MAX: Record<EcoQuizCopyKey, number> = {
  title: 28,
  lead: 24,
  'q.kids': 22,
  'q.skin': 22,
  'q.cook': 22,
  yes: 6,
  no: 6,
  result: 24,
  added: 30,
  empty: 32,
  browse: 16,
  error: 28,
  off: 28,
};

export function ecoQuizCopy(key: EcoQuizCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(ECO_QUIZ_COPY[key], vars, key);
}

export interface EcoQuizView {
  title: string;
  /** Thẻ món theo `ComboCard`, giá là giá một đơn vị khách trả (Giờ vàng thắng khi còn hạn, còn suất và rẻ hơn). */
  items: ProductCardView[];
  /** Đúng thứ "Thêm cả bộ" gửi lên giỏ, cùng thứ tự `items`. */
  lines: { variationId: string; quantity: number }[];
  /** Tổng các món, đúng số giỏ tính khi thêm cả bộ. Không có giảm riêng của bộ. */
  total: number;
}

/**
 * Bộ của bài hỏi: giữ thứ tự máy chủ, bỏ món hết hàng hay không có phân loại để thêm, tối đa `ECO_QUIZ_SIZE` món, mỗi món một đơn vị. Giá và phân loại theo
 * cùng luật nút thêm một món (`addOneCardPricing`; `flash` nên đã trộn `perUserLeft` để khách hết suất thấy giá thường). Món đang Giờ vàng mà phân loại đó đã có
 * trong giỏ thì bỏ: thêm một đơn vị có thể vượt suất và giỏ tính giá thường cho cả dòng, tổng trên nút sẽ lệch. Dưới `ECO_QUIZ_MIN` món thì null.
 */
export function ecoQuizView(
  cards: readonly ProductCard[] | null | undefined,
  flash: readonly FlashPriceItem[] | null | undefined,
  now: number,
  cartLines?: readonly { variationId: string; quantity: number }[] | null,
): EcoQuizView | null {
  const items: ProductCardView[] = [];
  const lines: EcoQuizView['lines'] = [];
  let total = 0;
  for (const c of Array.isArray(cards) ? cards : []) {
    if (items.length >= ECO_QUIZ_SIZE) break;
    if (c.inStock === false) continue;
    const pricing = addOneCardPricing(c, flash ?? [], now);
    if (!pricing.variationId || !(pricing.price > 0)) continue;
    if (pricing.isFlash && inCartQuantity(cartLines, pricing.variationId) > 0) continue;
    items.push({ ...productCardView({ product: c, flash: null, variant: 'line', now, showBrand: false }), price: pricing.price, compareAt: pricing.compareAt });
    lines.push({ variationId: pricing.variationId, quantity: 1 });
    total += pricing.price;
  }
  if (items.length < ECO_QUIZ_MIN) return null;
  return { title: ecoQuizCopy('result', { n: items.length }), items, lines, total };
}
