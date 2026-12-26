import { articlePlainText, placeTokenSlug, type ArticleNode } from '@tubutree/shared-types';
import { articleShopProducts } from '../api/articles';
import { productTokenSlugs } from './article-product-tokens';

const isTag = (n: ArticleNode, tag: string): boolean => n.type === 'el' && n.tag === tag;

/**
 * Thẻ món đầu bài Cẩm nang (web và Mini App): món còn hàng đầu tiên trong danh sách gắn bài, đặt trước nút `at` ở gốc thân bài, tức ngay sau đoạn văn đầu tiên.
 * null khi bài không gắn món còn hàng, không có đoạn văn nào, hoặc biên tập đã đặt thẻ món trước đề mục đầu (hai thẻ sẽ nằm sát nhau).
 */
export function articleLeadProduct<T extends { inStock: boolean; slug: string }>(nodes: readonly ArticleNode[], attached: readonly T[] | undefined): { product: T; at: number } | null {
  const product = articleShopProducts(attached)[0];
  if (!product) return null;
  const firstH2 = nodes.findIndex((n) => isTag(n, 'h2'));
  if (productTokenSlugs(firstH2 === -1 ? nodes : nodes.slice(0, firstH2)).length > 0) return null;
  const intro = nodes.findIndex((n) => isTag(n, 'p') && productTokenSlugs([n]).length === 0 && placeTokenSlug(n) === null && articlePlainText([n]).trim() !== '');
  return intro === -1 ? null : { product, at: intro + 1 };
}
