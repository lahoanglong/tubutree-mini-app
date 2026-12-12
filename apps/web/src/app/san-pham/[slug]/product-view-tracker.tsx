'use client';

import { useEffect, useRef } from 'react';
import { trackPurchase } from '@/lib/analytics';
import { metaParams, trackMeta } from '@/lib/meta-track';

/**
 * `product_viewed` một lần cho mỗi slug khi trang sản phẩm gắn vào trình duyệt. Các trường do trang server tính từ bản ISR nên đổi phân loại
 * hay tải lại tồn kho không phát lại. Không vẽ gì.
 */
export function ProductViewTracker({ slug, hasVideo, imageCount, inStock, sku = null, price = 0 }: { slug: string; hasVideo: boolean; imageCount: number; inStock: boolean; sku?: string | null; price?: number }) {
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (sent.current === slug) return;
    sent.current = slug;
    trackPurchase('product_viewed', { productSlug: slug, hasVideo, imageCount: Math.min(100, Math.max(0, Math.floor(imageCount))), inStock });
    trackMeta('ViewContent', metaParams([{ sku, unitPrice: price, quantity: 1 }]));
  }, [slug, hasVideo, imageCount, inStock, sku, price]);
  return null;
}
