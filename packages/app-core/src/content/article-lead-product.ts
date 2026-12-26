import { placeTokenSlug, type ArticleNode } from '@tubutree/shared-types';
import { articleShopProducts } from '../api/articles';
import { productTokenSlugs } from './article-product-tokens';

const isTag = (n: ArticleNode, tag: string): boolean => n.type === 'el' && n.tag === tag;

/** Có chữ khách đọc được không. `articlePlainText` tính cả chữ thay thế của ảnh nên không dùng được ở đây. */
const hasText = (n: ArticleNode): boolean => (n.type === 'text' ? n.text.trim() !== '' : n.children.some(hasText));

/**
 * Thẻ món đầu bài Cẩm nang (web và Mini App): món còn hàng đầu tiên trong danh sách gắn bài, đặt trước nút `at` ở gốc thân bài, tức ngay sau đoạn văn đầu tiên.
 * null khi bài không gắn món còn hàng, phần mở đầu (tới hết mục đầu nếu bài mở bằng đề mục) không có đoạn văn, hoặc biên tập đã đặt thẻ món trong phần đó (hai thẻ sẽ nằm sát nhau).
 */
export function articleLeadProduct<T extends { inStock: boolean; slug: string }>(nodes: readonly ArticleNode[], attached: readonly T[] | undefined): { product: T; at: number } | null {
  const product = articleShopProducts(attached)[0];
  if (!product) return null;
  const intro = nodes.findIndex((n) => isTag(n, 'p') && productTokenSlugs([n]).length === 0 && placeTokenSlug(n) === null && hasText(n));
  if (intro === -1 || nodes.slice(0, intro).filter((n) => isTag(n, 'h2')).length > 1) return null;
  const nextH2 = nodes.findIndex((n, i) => i > intro && isTag(n, 'h2'));
  if (productTokenSlugs(nextH2 === -1 ? nodes : nodes.slice(0, nextH2)).length > 0) return null;
  return { product, at: intro + 1 };
}
