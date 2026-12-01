import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { ProductCard } from '@/components/mini';

/** Nhãn kệ của lượt chạm thẻ sản phẩm giữa bài (`product_card_click.shelf`), cùng tên với Mini App. */
export const ARTICLE_SLOT_SHELF = 'guide_article';

/**
 * Thẻ sản phẩm chèn giữa bài, chỗ của đoạn `{{product:<slug>}}`: thẻ dòng như danh sách mua nhanh, không tim (khách đang đọc, không phải đang chọn).
 * `position` đếm từ 1 theo thứ tự thẻ trong bài.
 */
export function ArticleProductSlot({ product, position }: { product: ProductCardData; position: number }) {
  return (
    <div style={{ margin: 'var(--space-stack-lg) 0 0' }} data-testid="article-product-slot">
      <ProductCard product={product} variant="line" showWishlist={false} shelf={ARTICLE_SLOT_SHELF} position={position} />
    </div>
  );
}
