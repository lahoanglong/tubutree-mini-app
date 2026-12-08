'use client';

import dynamic from 'next/dynamic';
import { ProductReviewsFallback } from './product-reviews-fallback';

export { ProductReviewsFallback };

/**
 * Đánh giá nằm dưới màn hình đầu của trang chi tiết: tải ở chunk riêng (nội dung chỉ dựng ở trình duyệt vì đọc tham số URL, nên HTML dựng sẵn vốn là khung chờ này),
 * không tính vào JS tải lần đầu của trang. Lúc chunk về, giữ đúng khung chờ để khỏi nhảy bố cục.
 */
export const ProductReviews = dynamic(() => import('./product-reviews').then((m) => m.ProductReviews), { loading: () => <ProductReviewsFallback /> });
