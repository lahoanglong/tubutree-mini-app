'use client';

import { lazy, Suspense } from 'react';

const View = lazy(() => import('./not-found-view').then((m) => ({ default: m.ProductNotFoundView })));

/** Tách khỏi JS mở trang chi tiết, cùng lý do với `app/not-found-lazy.tsx`. */
export function ProductNotFoundLazy() {
  return (
    <Suspense fallback={null}>
      <View />
    </Suspense>
  );
}
