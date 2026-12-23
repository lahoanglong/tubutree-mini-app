'use client';

import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { HomeQuickAddProvider } from '@/components/home/home-quick-add';
import { ProductCard } from '@/components/mini';
import { RailCell, RailShell } from '@/components/mini/product-rail';
import { articleProductEvents } from './article-product-events';

/** Số món tối đa của kệ cuối bài (yêu cầu: gọn, không kéo dài trang). */
export const ARTICLE_RAIL_MAX = 4;

/**
 * Kệ ngang sản phẩm gợi ý ở cuối mỗi bài Cẩm nang: tối đa `ARTICLE_RAIL_MAX` món, thẻ gọn có nút ＋ thêm giỏ MỘT chạm trên ảnh (cùng đường giỏ nhanh dùng chung với Trang chủ:
 * một phân loại còn hàng thì thêm thẳng, nhiều thì mở bảng chọn, hết hàng thì báo; khách chưa đăng nhập đi giỏ khách). Không tim (khách đang đọc, không phải đang chọn), thẻ vẫn mở trang
 * sản phẩm. Vị trí thẻ đếm từ 1 cho `product_card_click`. `items` đã được nơi gọi lọc món hết hàng và món đã chèn giữa bài.
 */
export function ArticleProductsRail({ items, label, shelf, articleSlug }: { items: readonly ProductCardData[]; label: string; shelf: string; articleSlug: string }) {
  const shown = items.slice(0, ARTICLE_RAIL_MAX);
  if (shown.length === 0) return null;
  const events = articleProductEvents(articleSlug);
  return (
    <HomeQuickAddProvider onAdded={events.onAdded}>
      <RailShell label={label}>
        {shown.map((p, i) => (
          <RailCell key={p.id} variant="rail-md">
            <div data-testid="article-rail-item" className="h-full">
              <ProductCard product={p} variant="rail-md" showWishlist={false} shelf={shelf} position={i + 1} onOpen={() => events.onOpen(p)} />
            </div>
          </RailCell>
        ))}
      </RailShell>
    </HomeQuickAddProvider>
  );
}
