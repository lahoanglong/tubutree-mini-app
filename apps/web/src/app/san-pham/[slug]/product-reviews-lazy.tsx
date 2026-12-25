'use client';

import { lazy, Suspense, type ComponentProps } from 'react';
import { ProductReviewsFallback } from './product-reviews-fallback';

export { ProductReviewsFallback };

const Reviews = lazy(() => import('./product-reviews').then((m) => ({ default: m.ProductReviews })));

/**
 * Đánh giá nằm dưới màn hình đầu của trang chi tiết: tải ở chunk riêng (nội dung chỉ dựng ở trình duyệt vì đọc tham số URL, nên HTML dựng sẵn vốn là khung chờ này),
 * không tính vào JS tải lần đầu của trang. `React.lazy` chứ không phải `next/dynamic`: `next/dynamic` phát thẻ tải trước nên chunk này giành đường truyền với mã của nút mua.
 * Lúc chunk về, giữ đúng khung chờ để khỏi nhảy bố cục.
 */
export function ProductReviews(props: ComponentProps<typeof Reviews>) {
  return (
    <Suspense fallback={<ProductReviewsFallback />}>
      <Reviews {...props} />
    </Suspense>
  );
}
