'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { ProductCard } from '@/components/mini';
import { guestQuickAddLogin, useQuickAdd } from '@/app/tai-khoan/yeu-thich/quick-add';
import { articleProductEvents } from './article-product-events';

/** Nhãn kệ của lượt chạm thẻ sản phẩm giữa bài (`product_card_click.shelf`), cùng tên với Mini App. */
export const ARTICLE_SLOT_SHELF = 'guide_article';

/**
 * Thẻ sản phẩm chèn giữa bài, chỗ của đoạn `{{product:<slug>}}`: thẻ dòng như danh sách mua nhanh, không tim (khách đang đọc, không phải đang chọn), một nút "Thêm"
 * thêm giỏ ngay (đường giỏ nhanh chung: một phân loại còn hàng thì thêm thẳng, nhiều thì mở bảng chọn, hết hàng thì báo), thẻ vẫn mở trang sản phẩm.
 * `position` đếm từ 1 theo thứ tự thẻ trong bài.
 */
export function ArticleProductSlot({ product, position, hint, articleSlug }: { product: ProductCardData; position: number; hint?: string; articleSlug?: string }) {
  const router = useRouter();
  const events = articleProductEvents(articleSlug);
  // Cẩm nang là trang công khai, phần lớn người đọc chưa đăng nhập: cùng đường giỏ khách với Trang chủ (cờ giỏ khách bật thì vào giỏ trình duyệt, tắt thì nhớ món rồi sang đăng nhập).
  const guest = useMemo(() => ({ login: guestQuickAddLogin(router) }), [router]);
  const { quickAdd, feedback } = useQuickAdd('pdp', ['article-product-slot', product.slug], { guest, onAdded: events.onAdded });
  return (
    <div style={{ margin: 'var(--space-stack-lg) 0 0' }} data-testid="article-product-slot">
      {hint && (
        <p data-testid="article-slot-hint" className="m-0" style={{ fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', fontWeight: 700, color: 'var(--color-text-secondary)', margin: '0 0 var(--space-stack-xs)' }}>
          {hint}
        </p>
      )}
      <ProductCard
        product={product}
        variant="line"
        showWishlist={false}
        shelf={ARTICLE_SLOT_SHELF}
        position={position}
        onOpen={() => events.onOpen(product)}
        addLabel="Thêm"
        onAdd={product.inStock === false ? undefined : () => void quickAdd(product)}
      />
      {feedback}
    </div>
  );
}
