'use client';

import { useEffect, useRef, useState } from 'react';
import { LeafGlyph } from '@/components/mini/product-image';
import { useSizedImage } from '@/lib/image-src';
import { FLOWER_GRID_IMAGE_SIZES, FLOWER_GRID_IMAGE_WIDTH } from '@/lib/image-sizes';

export function FlowerThumb({ src, alt }: { src: string; alt: string }) {
  // Ảnh tiệm hoa qua /img (AVIF/WebP đúng bề rộng); bản đổi cỡ lỗi thì về ảnh gốc một lần, ảnh gốc lỗi thì vẽ lá.
  const { img, fallBack } = useSizedImage(src, FLOWER_GRID_IMAGE_WIDTH, FLOWER_GRID_IMAGE_SIZES);
  // Gắn với đúng `src` đã lỗi: đổi `src` thì ảnh mới được thử lại ngay, không cần effect xoá cờ.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement>(null);
  const onBroken = () => {
    if (!fallBack()) setFailedSrc(src);
  };
  // Ảnh trong HTML dựng sẵn có thể đã lỗi trước khi React hydrate; sự kiện lỗi đó không phát lại nên `onError` không chạy.
  useEffect(() => {
    const el = ref.current;
    if (el && el.complete && el.naturalWidth === 0) onBroken();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);
  if (!img) return null;
  if (failedSrc === src) {
    return (
      <span role="img" aria-label={alt} style={{ display: 'flex', width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' }}>
        <LeafGlyph size="40%" />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- srcset tự dựng qua /img của API, không dùng bộ tối ưu ảnh của Next
    <img ref={ref} src={img.src} srcSet={img.srcSet} sizes={img.sizes} alt={alt} loading="lazy" decoding="async" onError={onBroken} />
  );
}
