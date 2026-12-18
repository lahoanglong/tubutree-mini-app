'use client';

import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { useSizedImage } from '@/lib/image-src';
import { FLOWER_GRID_IMAGE_SIZES, FLOWER_GRID_IMAGE_WIDTH } from '@/lib/image-sizes';

export function FlowerThumb({ src, alt }: { src: string; alt: string }) {
  // Ảnh tiệm hoa qua /img (AVIF/WebP đúng bề rộng); bản đổi cỡ lỗi thì về ảnh gốc một lần, ảnh gốc lỗi thì ẩn.
  const { img, fallBack } = useSizedImage(src, FLOWER_GRID_IMAGE_WIDTH, FLOWER_GRID_IMAGE_SIZES);
  if (!img) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- srcset tự dựng qua /img của API, không dùng bộ tối ưu ảnh của Next
    <img
      src={img.src}
      srcSet={img.srcSet}
      sizes={img.sizes}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={(e) => {
        if (!fallBack()) hideBrokenImage(e);
      }}
    />
  );
}
