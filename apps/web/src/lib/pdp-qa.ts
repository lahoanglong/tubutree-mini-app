import { PRODUCT_QA_LIMIT, productQaVisible, type ProductQuestionItem, type ProductQuestions } from '@tubutree/app-core/api/product-questions';

/**
 * Các câu hỏi mà khối "Hỏi đáp" của trang sản phẩm thật sự vẽ: tối đa `PRODUCT_QA_LIMIT`, bỏ câu thiếu tiêu đề hoặc thiếu chữ trả lời.
 * Khối và JSON-LD cùng đọc từ đây để chữ khai cho công cụ tìm kiếm luôn là chữ khách đang thấy. Cờ tắt, API bản cũ hay chưa có câu nào: rỗng.
 */
export function shownProductQuestions(q: ProductQuestions | null | undefined): ProductQuestionItem[] {
  if (!productQaVisible(q)) return [];
  return q.items.filter((i) => i.title.trim() !== '' && i.answer?.body?.trim()).slice(0, PRODUCT_QA_LIMIT);
}

/** Đường vào khung soạn của Cộng đồng với món đã chọn sẵn (`FeedView` đọc `hoi` và `hoiTen`). */
export const askProductHref = (slug: string, name: string): string => `/cong-dong?hoi=${encodeURIComponent(slug)}&hoiTen=${encodeURIComponent(name)}`;
