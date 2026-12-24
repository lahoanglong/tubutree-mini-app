'use client';

import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { MiniappHiddenDTO, WebToMiniVia } from '@tubutree/shared-types';
import { findCategoryBySlug } from '@tubutree/app-core/browse/category-tree';
import { categoriesQuery } from '@tubutree/app-core/queries/catalog';
import { categorySlugOf } from './category-path';
import { apiFetch } from './client-api';
import { coreHttp } from './core-http';
import { readFirstTouchCookie } from './entry-source';
import { useGuestCartLines } from './guest-cart/use-guest-cart';
import { isExcludedPath } from './mini-app-auto-open';
import { miniAppHandoffLink, needsMiniHiddenList } from './mini-app-handoff';
import { useShellPathname } from './shell-pathname';
import { getStorefrontContext } from './storefront-context';
import { usePublicConfig } from './use-public-config';

export interface MiniHandoff {
  pathname: string;
  search: string;
  /** Đang chờ danh sách hàng ẩn hoặc cây danh mục: chưa biết trang này mở sang Mini App được không. */
  waiting: boolean;
  /** Link của trang đang xem; null thì khách ở lại web. */
  link: (via: WebToMiniVia) => string | null;
}

/** Gom ngữ cảnh của trang đang xem (địa chỉ, giỏ khách, nguồn, mã giới thiệu, hàng ẩn) cho link mở Mini App. Chỉ dùng ở phần tải lười phía máy khách. */
export function useMiniHandoff(): MiniHandoff {
  const cfg = usePublicConfig();
  const pathname = useShellPathname();
  const params = useSearchParams();
  const query = params?.toString();
  const search = params ? (query ? `?${query}` : '') : window.location.search;
  const cart = useGuestCartLines();
  const needed = !isExcludedPath(pathname) && needsMiniHiddenList(pathname, search, cart.length);
  const hidden = useQuery({
    queryKey: ['miniapp-hidden'],
    queryFn: () => apiFetch<MiniappHiddenDTO>('/products/miniapp-hidden', { auth: false }),
    enabled: needed,
    staleTime: 5 * 60_000,
  });
  const categorySlug = categorySlugOf(pathname);
  // Cùng khoá với màn Danh mục đang mở nên không thêm lượt gọi.
  const categories = useQuery({ ...categoriesQuery(coreHttp), staleTime: 60_000, retry: false, enabled: categorySlug !== null });
  return {
    pathname,
    search,
    waiting: needed && (hidden.isPending || (categorySlug !== null && categories.isPending)),
    link: (via) =>
      miniAppHandoffLink({
        pathname,
        search,
        via,
        cart,
        context: getStorefrontContext(),
        firstTouch: readFirstTouchCookie(),
        hidden: hidden.data ?? null,
        foodSlug: cfg.zoneCards?.find((c) => c.key === 'food')?.slug,
        categoryId: categorySlug ? findCategoryBySlug(categories.data, categorySlug)?.id : undefined,
        now: Date.now(),
      }),
  };
}
