'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';

export function FlowerThumb({ src, alt }: { src: string; alt: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- ảnh tiệm hoa, chưa qua bộ tối ưu ảnh của web
    <img src={src} alt={alt} loading="lazy" decoding="async" onError={hideBrokenImage} />
  );
}
