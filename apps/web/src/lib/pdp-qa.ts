import { PRODUCT_QA_LIMIT, productQaVisible, type ProductQuestionItem, type ProductQuestions } from '@tubutree/app-core/api/product-questions';
import { safeReturnPath } from '@/lib/return-to';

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

/**
 * Nơi quay lại sau đăng nhập khi khách chưa đăng nhập bấm "Đặt câu hỏi": giữ `hoi` và `hoiTen` (cắt như `FeedView` khi đọc) để khung soạn mở với món đã gắn.
 * `safeReturnPath` bỏ cả đường dẫn quá 512 ký tự (tên tiếng Việt mã hoá dài gấp ~9 lần), nên quá dài thì bớt tên, rồi bớt món, không để đăng nhập mất luôn nơi quay lại.
 */
export function communityReturnTo(slug: string | null | undefined, name?: string | null): string {
  const s = slug?.trim().slice(0, 200);
  if (!s) return '/cong-dong';
  const n = name?.trim().slice(0, 160);
  const candidates = [n ? askProductHref(s, n) : null, `/cong-dong?hoi=${encodeURIComponent(s)}`];
  return candidates.find((c): c is string => c !== null && safeReturnPath(c) !== null) ?? '/cong-dong';
}
