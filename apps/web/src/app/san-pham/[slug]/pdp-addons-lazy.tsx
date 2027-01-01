'use client';

import { lazy, Suspense, type ComponentProps } from 'react';

// Hai khối chỉ dựng ở trình duyệt (nguồn mua kèm chốt sau khi biết giỏ): cần Suspense riêng, nếu không lúc nạp chunk cả trang lùi về khung chờ.
// Khối có sẵn HTML từ máy chủ thì ngược lại, xem `pdp-below-lazy.tsx`.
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
