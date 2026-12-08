'use client';

import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { ProductCard } from '@/components/mini';
import { useQuickAdd } from '@/app/tai-khoan/yeu-thich/quick-add';

/** Nhãn kệ của lượt chạm thẻ sản phẩm giữa bài (`product_card_click.shelf`), cùng tên với Mini App. */
export const ARTICLE_SLOT_SHELF = 'guide_article';

/**
 * Thẻ sản phẩm chèn giữa bài, chỗ của đoạn `{{product:<slug>}}`: thẻ dòng như danh sách mua nhanh, không tim (khách đang đọc, không phải đang chọn), một nút "Thêm"
 * thêm giỏ ngay (đường giỏ nhanh chung: một phân loại còn hàng thì thêm thẳng, nhiều thì mở bảng chọn, hết hàng thì báo), thẻ vẫn mở trang sản phẩm.
 * `position` đếm từ 1 theo thứ tự thẻ trong bài.
 */
export function ArticleProductSlot({ product, position }: { product: ProductCardData; position: number }) {
  const { quickAdd, busyId, feedback } = useQuickAdd('pdp', ['article-product-slot', product.slug]);
  return (
    <div style={{ margin: 'var(--space-stack-lg) 0 0' }} data-testid="article-product-slot">
      <ProductCard
        product={product}
        variant="line"
        showWishlist={false}
        shelf={ARTICLE_SLOT_SHELF}
        position={position}
        addLabel="Thêm"
        onAdd={busyId === product.id ? undefined : () => void quickAdd(product)}
      />
      {feedback}
    </div>
  );
}
