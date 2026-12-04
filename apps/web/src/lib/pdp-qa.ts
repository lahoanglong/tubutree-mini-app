import { safeReturnPath } from '@/lib/return-to';

export { shownProductQuestions } from '@tubutree/app-core/api/product-questions';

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
