import type { ProductCard } from '../api/catalog';
import type { FlashPriceItem } from '../flash-price';
import type { HttpClient } from '../http';
import { pickFbtPartners, type FbtLine } from './frequently-bought';

/**
 * Bài hỏi "Chọn đồ sạch cho nhà bạn" (cờ `catalog.eco_home_quiz_enabled`), dùng chung Mini App và web: 3 câu có/không, máy chủ chọn bộ 3 món
 * (`GET /eco-home-quiz`), màn vẽ kết quả bằng khối `FrequentlyBoughtTogether` và thêm cả bộ bằng lệnh lô tất cả-hoặc-không có sẵn.
 */
export type EcoQuizQuestion = 'kids' | 'skin' | 'cook';
export const ECO_QUIZ_QUESTIONS: readonly EcoQuizQuestion[] = ['kids', 'skin', 'cook'];
export const ECO_QUIZ_SIZE = 3;

export type EcoQuizAnswers = Partial<Record<EcoQuizQuestion, boolean>>;

export const ecoQuizDone = (a: EcoQuizAnswers): a is Record<EcoQuizQuestion, boolean> => ECO_QUIZ_QUESTIONS.every((q) => typeof a[q] === 'boolean');

export const ecoQuizAnswer = (a: EcoQuizAnswers, q: EcoQuizQuestion, yes: boolean): EcoQuizAnswers => ({ ...a, [q]: yes });

const bit = (v: boolean | undefined) => (v ? '1' : '0');

/** Khoá cache của một bộ câu trả lời, vd "101". */
export const ecoQuizKey = (a: EcoQuizAnswers) => ECO_QUIZ_QUESTIONS.map((q) => bit(a[q])).join('');

export const fetchEcoHomeQuiz = (http: HttpClient, a: EcoQuizAnswers) =>
  http.get<ProductCard[]>('/eco-home-quiz', { query: { kids: bit(a.kids), skin: bit(a.skin), cook: bit(a.cook) } });

export const ecoHomeQuizQuery = (http: HttpClient, a: EcoQuizAnswers) => ({
  queryKey: ['eco-home-quiz', ecoQuizKey(a)] as const,
  queryFn: () => fetchEcoHomeQuiz(http, a),
});

/** Dòng của khối mua kèm: giá theo cùng luật nút thêm nhanh (Giờ vàng thắng khi rẻ hơn), bỏ món hết hàng, giữ thứ tự máy chủ. */
export function ecoQuizLines(cards: readonly ProductCard[] | null | undefined, flash?: readonly FlashPriceItem[], now?: number): FbtLine[] {
  return pickFbtPartners({ currentProductId: '', candidates: cards, flash, now, limit: ECO_QUIZ_SIZE });
}

/** Cờ chỉ bật khi ĐÚNG boolean true. */
export const ecoQuizShown = (flag: unknown): boolean => flag === true;
