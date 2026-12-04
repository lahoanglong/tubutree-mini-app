import type { HttpClient } from '../http';

/** Số câu hỏi hiện ở khối "Hỏi đáp" của trang sản phẩm (API chặn ở 5). */
export const PRODUCT_QA_LIMIT = 3;

export interface ProductQuestionAnswer {
  body: string;
  /** `EXPERT` khi nhân viên Tubu trả lời; null với khách. */
  badge: 'EXPERT' | null;
  createdAt: string;
}

export interface ProductQuestionItem {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  answerCount: number;
  answer: ProductQuestionAnswer;
}

/** `GET /products/:slug/questions`. Cờ `catalog.qa_enabled` tắt thì `enabled: false` và không có câu nào. */
export interface ProductQuestions {
  enabled: boolean;
  /** Số câu đang hiện (= `items.length`). */
  total: number;
  items: ProductQuestionItem[];
}

export const fetchProductQuestions = (http: HttpClient, slug: string, limit: number = PRODUCT_QA_LIMIT): Promise<ProductQuestions> =>
  http.get<ProductQuestions>(`/products/${encodeURIComponent(slug)}/questions?limit=${limit}`, { anonymous: true });

export const productQuestionsQuery = (http: HttpClient, slug: string, limit: number = PRODUCT_QA_LIMIT) => ({
  queryKey: ['product-questions', slug, limit] as const,
  queryFn: () => fetchProductQuestions(http, slug, limit),
});

/**
 * Khối có hiện không. Cờ tắt, API bản cũ (404 hay thân lạ) hoặc chưa câu nào có trả lời: không vẽ gì, kể cả nút "Đặt câu hỏi" (khối rỗng là
 * khối thừa; khách muốn hỏi vẫn vào được Cộng đồng).
 */
export function productQaVisible(q: ProductQuestions | null | undefined): q is ProductQuestions {
  return !!q && q.enabled === true && Array.isArray(q.items) && q.items.length > 0;
}

/**
 * Các câu hỏi mà khối "Hỏi đáp" thật sự vẽ: bỏ câu thiếu tiêu đề hoặc thiếu chữ trả lời, rồi mới cắt còn `PRODUCT_QA_LIMIT`. Web và Mini dùng
 * chung để hai nơi hiện cùng một danh sách. Cờ tắt, API bản cũ hay chưa có câu nào: rỗng.
 */
export function shownProductQuestions(q: ProductQuestions | null | undefined): ProductQuestionItem[] {
  if (!productQaVisible(q)) return [];
  return q.items.filter((i) => i.title.trim() !== '' && i.answer?.body?.trim()).slice(0, PRODUCT_QA_LIMIT);
}
