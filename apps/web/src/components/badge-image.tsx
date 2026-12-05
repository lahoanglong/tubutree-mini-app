'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';

export function BadgeImage({ src, className, testId }: { src: string; className: string; testId: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- ảnh huy hiệu do chủ cấu hình, tên miền gov.vn hoặc trong site; kích thước cố định
  return <img src={src} alt="" width={96} height={36} className={className} data-testid={testId} onError={hideBrokenImage} />;
}
