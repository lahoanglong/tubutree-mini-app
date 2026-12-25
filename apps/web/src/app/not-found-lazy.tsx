'use client';

import { lazy, Suspense } from 'react';

const View = lazy(() => import('./not-found-view').then((m) => ({ default: m.NotFoundView })));

/** Next tải mã của trang 404 kèm MỌI trang; thân nằm ở chunk riêng thì chỉ trang 404 thật mới tải. HTML của trang 404 vẫn đủ chữ từ máy chủ. */
export function NotFoundLazy() {
  return (
    <Suspense fallback={null}>
      <View />
    </Suspense>
  );
}
