'use client';

import type { PageResponse } from '@tubutree/app-core/api/catalog';
import { fetchStorefrontProducts, type StorefrontProductsQuery } from '@tubutree/app-core/api/storefront';
import type { ProductCard } from './api';
import { coreHttp } from './core-http';

/**
 * Một trang món của gian hàng `/s/[slug]`. Bỏ các trường chỉ `/products` mới có (nổi bật, được yêu thích, bên giao, dữ kiện xanh): 20 món đầu do trang dựng
 * sẵn không có chúng, giữ lại thì từ món 21 thẻ bỗng mang nhãn khác.
 */
export async function fetchStorefrontProductsPage(slug: string, q: StorefrontProductsQuery): Promise<PageResponse<ProductCard>> {
  const res = await fetchStorefrontProducts(coreHttp, slug, q);
  return { meta: res.meta, data: res.data.map((p) => ({ ...p, isFeatured: false, isLoved: undefined, fulfiller: undefined, ecoFacts: undefined })) };
}
