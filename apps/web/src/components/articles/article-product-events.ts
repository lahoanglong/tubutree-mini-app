import { trackContent } from '@/lib/content-tracker';

/** Hai hàm đo sản phẩm của một bài Cẩm nang, đưa thẳng cho thẻ và đường giỏ nhanh. Không có slug (xem trước ở admin) thì không đo. */
export function articleProductEvents(articleSlug: string | undefined) {
  const send = (kind: 'PRODUCT_TAP' | 'ADD_TO_CART') => (product: { id: string }) => {
    if (articleSlug) trackContent({ kind, contentType: 'ARTICLE', contentId: articleSlug, productId: product.id });
  };
  return { onOpen: send('PRODUCT_TAP'), onAdded: send('ADD_TO_CART') };
}
