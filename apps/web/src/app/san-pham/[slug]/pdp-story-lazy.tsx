'use client';

import { lazy, Suspense, type ComponentProps } from 'react';

const Band = lazy(() => import('./pdp-story-band').then((m) => ({ default: m.PdpStoryBand })));

/**
 * Thân dải câu chuyện ở chunk riêng; HTML vẫn dựng đủ ở máy chủ. `React.lazy` chứ không phải `next/dynamic`: `next/dynamic` phát thẻ tải trước nên chunk
 * của khối dưới trang giành đường truyền với mã của nút mua.
 */
export function PdpStoryBand(props: ComponentProps<typeof Band>) {
  return (
    <Suspense fallback={null}>
      <Band {...props} />
    </Suspense>
  );
}
