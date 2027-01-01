'use client';

import { lazy, Suspense, type ComponentProps, type ComponentType } from 'react';

/**
 * Khối dưới màn đầu ở chunk riêng để không giành đường truyền và lượt hydrate với nút mua. `React.lazy` + Suspense: máy chủ vẫn dựng đủ HTML, trình duyệt
 * giữ nguyên HTML đó tới khi chunk về, và không phát thẻ tải trước như `next/dynamic` (xem `product-reviews-lazy.tsx`).
 */
function below<P extends object>(load: () => Promise<ComponentType<P>>) {
  const Block = lazy(() => load().then((c) => ({ default: c }))) as unknown as ComponentType<P>;
  return function Below(props: P) {
    return (
      <Suspense fallback={null}>
        <Block {...props} />
      </Suspense>
    );
  };
}

export const PdpRails = below<ComponentProps<typeof import('./pdp-rails').PdpRails>>(() => import('./pdp-rails').then((m) => m.PdpRails));
export const PdpBundles = below<ComponentProps<typeof import('./pdp-bundles').PdpBundles>>(() => import('./pdp-bundles').then((m) => m.PdpBundles));
export const PdpFbt = below<ComponentProps<typeof import('./pdp-fbt').PdpFbt>>(() => import('./pdp-fbt').then((m) => m.PdpFbt));
export const Rail = below<ComponentProps<typeof import('./pdp-feed').Rail>>(() => import('./pdp-feed').then((m) => m.Rail));
export const PdpCompare =below<ComponentProps<typeof import('./pdp-compare').PdpCompare>>(() => import('./pdp-compare').then((m) => m.PdpCompare));
