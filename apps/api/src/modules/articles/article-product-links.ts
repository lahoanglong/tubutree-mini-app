/**
 * Bài Cẩm nang nhắc một sản phẩm bằng liên kết trong thân bài (`<a href="/san-pham/<slug>">`) dù chưa gắn sản phẩm đó ở khối "Mua chính hãng" (`productIds`).
 * Trang sản phẩm dùng chiều ngược lại này để hiện "Cẩm nang liên quan": bài gắn rõ (`productIds`) đứng trước, bài chỉ nhắc theo liên kết đứng sau.
 * Chỉ nhận liên kết nội bộ đúng ranh giới slug ("dau-goi" không khớp "dau-goi-be"); thân bài đã qua `sanitizeArticleHtml` nên chỉ còn `href` an toàn.
 */
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Đường dẫn con để dò thô trong DB (LIKE); khớp chính xác (ranh giới slug) kiểm lại bằng `articleLinksToProduct`. */
export const productLinkNeedle = (slug: string): string => `/san-pham/${slug}`;

export function articleLinksToProduct(bodyHtml: string, slug: string): boolean {
  if (!slug || !bodyHtml) return false;
  // Sau slug phải là hết giá trị href (dấu nháy), ? # / hoặc khoảng trắng: không phải thêm chữ số/gạch của slug dài hơn.
  return new RegExp(`href\\s*=\\s*["'](?:https?://[^"'/]+)?/san-pham/${escapeRe(slug)}(?=["'?#/\\s])`, 'i').test(bodyHtml);
}
