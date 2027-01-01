'use client';

import dynamic from 'next/dynamic';
import { lazy, Suspense, type ComponentProps } from 'react';

/** Mã của các khối dưới màn đầu nằm ở chunk riêng để không giành đường truyền và lượt hydrate với nút mua. */

// Khối có sẵn HTML từ máy chủ: không đặt `loading`, không bọc Suspense. Có ranh giới đó thì context đổi lúc chunk chưa về làm React bỏ HTML máy chủ
// (lazy-blocks-hydrate.spec.tsx).
export const PdpRails = dynamic(() => import('./pdp-rails').then((m) => m.PdpRails));
export const PdpBundles = dynamic(() => import('./pdp-bundles').then((m) => m.PdpBundles));
export const PdpCompare = dynamic(() => import('./pdp-compare').then((m) => m.PdpCompare));

// Khối chỉ dựng ở trình duyệt (nguồn mua kèm chốt sau khi biết giỏ): cần Suspense riêng, nếu không lúc nạp chunk cả trang lùi về khung chờ.
const LazyFbt = lazy(() => import('./pdp-fbt').then((m) => ({ default: m.PdpFbt })));
const LazyRail = lazy(() => import('./pdp-feed').then((m) => ({ default: m.Rail })));

export function PdpFbt(props: ComponentProps<typeof LazyFbt>) {
  return (
    <Suspense fallback={null}>
      <LazyFbt {...props} />
    </Suspense>
  );
}

export function Rail(props: ComponentProps<typeof LazyRail>) {
  return (
    <Suspense fallback={null}>
      <LazyRail {...props} />
    </Suspense>
  );
}
