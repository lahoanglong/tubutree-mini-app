'use client';

import { useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { bestSellersWithBasis } from '@tubutree/app-core/api/browse';
import type { ProductPage } from '@tubutree/app-core/api/catalog';
import { SCAN_SHOP_COPY, SCAN_SHOP_MAX, scanShopOfferLine, scanShopPicks } from '@tubutree/app-core/commerce/scan-shop';
import { guestQuickAddLogin, useQuickAdd } from '@/app/tai-khoan/yeu-thich/quick-add';
import { ProductCardQuickAddContext, type ProductCardQuickAdd } from '@/components/mini/product-card-quick-add';
import { ProductRail } from '@/components/mini/product-rail';
import { SectionHeader } from '@/components/mini/section-header';
import { Text } from '@/components/mini/text';
import { coreHttp } from '@/lib/core-http';
import { trackScanStep } from '@/lib/scan-funnel';
import { usePublicConfig } from '@/lib/use-public-config';

const QUERY_KEY = ['scan-shop-best-sellers'] as const;
/** Hỏi dư gấp đôi: bảng bán chạy có thể lẫn món gian hàng khác giao, lọc xong vẫn đủ 6. */
const FETCH_LIMIT = SCAN_SHOP_MAX * 2;

/**
 * Kệ mua tiếp cho khách sàn chưa đăng nhập, ngay dưới kết quả quét. API lỗi hay không còn món nào thì không vẽ gì: trang quét vẫn dùng như thường.
 * Không nhắc món khách vừa mua trên sàn: bản lưu đơn sàn không giữ tên món và người cầm mã vận đơn chưa chắc là người mua.
 */
export default function ScanShopShelf() {
  const router = useRouter();
  const cfg = usePublicConfig();
  const guest = useMemo(() => ({ login: guestQuickAddLogin(router) }), [router]);
  const { quickAdd, busyId, notice, feedback } = useQuickAdd(undefined, QUERY_KEY, { guest });
  const listQ = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => bestSellersWithBasis((sort) => coreHttp.get<ProductPage>('/products', { query: { sort, inStock: 'true', limit: FETCH_LIMIT } })),
    staleTime: 60_000,
  });
  const items = useMemo(() => scanShopPicks(listQ.data?.data), [listQ.data]);
  const shown = items.length > 0;
  const added = notice?.ok === true;

  useEffect(() => {
    if (shown) trackScanStep('shelf');
  }, [shown]);
  useEffect(() => {
    if (added) trackScanStep('add');
  }, [added]);

  const value = useMemo<ProductCardQuickAdd>(() => ({ add: (product, origin) => void quickAdd(product, { origin }), busyId }), [quickAdd, busyId]);

  if (!shown && !listQ.isPending) return null;
  const offer = shown && cfg.isLoaded ? scanShopOfferLine(cfg) : null;
  const title = SCAN_SHOP_COPY.title;
  return (
    <div data-testid="scan-shop-shelf" style={{ marginTop: 'var(--space-inline-md)' }}>
      <SectionHeader title={title} />
      {offer && (
        <div data-testid="scan-shop-offer">
          <Text variant="body-sm" tone="secondary" as="p">
            {offer}
          </Text>
        </div>
      )}
      <ProductCardQuickAddContext.Provider value={value}>
        <ProductRail items={items} variant="rail-md" label={title} loading={!shown} skeletonCount={3} showWishlist={false} shelf="scanShop" />
      </ProductCardQuickAddContext.Provider>
      {feedback}
    </div>
  );
}
