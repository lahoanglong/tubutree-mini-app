'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchProducts } from '@tubutree/app-core/api/catalog';
import { suggestedRailQuery } from '@tubutree/app-core/queries/catalog';
import { Heading, ProductGrid } from '@/components/mini';
import { coreHttp } from '@/lib/core-http';
import { PAGE_WIDE } from '@/lib/page-frame';

/**
 * Kệ "Có thể bạn thích" dưới màn rỗng hoặc không tìm thấy (giỏ trống, sản phẩm không còn; bản web của `suggested-rail.tsx`). Là phần phụ: đang tải, lỗi hay hết hàng thì không vẽ gì,
 * để màn bên trên không nhảy và không thêm khối lỗi thứ hai.
 */
/** `priorityCount`: số ảnh đầu tải ưu tiên (không lười, fetchpriority cao) khi kệ nằm trong màn đầu và ảnh là phần tử LCP (giỏ trống). */
export function SuggestedRail({ flush = false, title = 'Có thể bạn thích', limit, priorityCount = 0 }: { flush?: boolean; title?: string; limit?: number; priorityCount?: number } = {}) {
  const base = suggestedRailQuery(coreHttp);
  const q = useQuery({
    queryKey: limit ? [...base.queryKey, limit] : base.queryKey,
    queryFn: limit ? () => fetchProducts(coreHttp, { limit, sort: 'best_seller' }) : base.queryFn,
    staleTime: 60_000,
  });
  const items = (q.data?.data ?? []).filter((p) => p.inStock !== false);
  if (items.length === 0) return null;
  // `flush`: đặt trong khung đã có đệm ngang (cột kết quả của trang Danh mục); không thêm đệm và bề rộng tối đa lần nữa kẻo lùi vào hai lần.
  // Còn lại dùng khung PAGE_WIDE (L12-22): ở 1280px dải bắt đầu thẳng hàng với phần còn lại của trang, không phải một khung max-w-5xl riêng.
  // Tiêu đề giữ Heading như Mini App (cách đỉnh kệ 16px, cách lưới 8px): SectionHeader cao 44px và căn giữa nên đẩy tiêu đề xuống 10px ở điện thoại.
  return (
    <section aria-label={title} className={flush ? 'pt-6' : `${PAGE_WIDE} pt-4 max-md:pb-4`}>
      <Heading variant="title-sm" as="h2" style={{ marginBottom: 'var(--space-stack-sm)' }}>
        {title}
      </Heading>
      <ProductGrid items={items} variant="grid" shelf="suggested" priorityCount={priorityCount} />
    </section>
  );
}
