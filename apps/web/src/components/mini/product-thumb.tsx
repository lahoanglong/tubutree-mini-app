'use client';

// Nguồn: apps/miniapp/src/components/ui/product-thumb.tsx
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LeafGlyph } from './product-image';
import { useSizedImage } from '@/lib/image-src';

export interface ProductThumbProps {
  src?: string | null;
  alt: string;
  size?: number;
}

/**
 * Ảnh sản phẩm dạng ô vuông cho dòng hàng (giỏ, thanh toán, vòng Story). Sản phẩm chưa có ảnh (hay gặp với hàng Pancake chưa có
 * thumbnail) hoặc ảnh tải lỗi (kể cả lỗi trước khi React hydrate ở SSR) hiện lá xanh thay cho icon ảnh vỡ kèm chữ alt.
 */
/** Khung dòng món dùng chung: ảnh 64px bên trái, nội dung bên phải chiếm hết bề ngang còn lại. Đặt trong một hàng flex. */
export function ThumbLine({ src, size, className, children }: { src?: string | null; size?: number; className?: string; children: ReactNode }) {
  return (
    <>
      <ProductThumb src={src ?? null} alt="" size={size} />
      <div className={className}>{children}</div>
    </>
  );
}

export function ProductThumb({ src, alt, size = 64 }: ProductThumbProps) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => setFailed(false), [src]);
  const { img, fallBack } = useSizedImage(src, size);
  useEffect(() => {
    const el = ref.current;
    if (el && el.complete && el.naturalWidth === 0 && !fallBack()) setFailed(true);
  }, [src, img?.src, fallBack]);
  const showImage = Boolean(img) && !failed;
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 'var(--radius-media)',
        overflow: 'hidden',
        background: 'var(--color-bg-subtle)',
        flex: '0 0 auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={ref}
          src={img?.src}
          srcSet={img?.srcSet}
          sizes={img?.sizes}
          alt={alt}
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          onError={() => fallBack() || setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ) : (
        <LeafGlyph size={Math.round(size * 0.5)} />
      )}
    </div>
  );
}

/** Một hàng ảnh món để xem, không bấm được; tên món đọc qua `alt`. */
export function ProductThumbRow({ items, size = 76, testId }: { items: readonly { id: string; name: string; src: string }[]; size?: number; testId?: string }) {
  if (items.length === 0) return null;
  return (
    <div data-testid={testId} style={{ display: 'flex', gap: 'var(--space-inline-sm)', overflow: 'hidden' }}>
      {items.map((t) => (
        <ProductThumb key={t.id} src={t.src} alt={t.name} size={size} />
      ))}
    </div>
  );
}

/** Vài ảnh món xếp chồng nửa ô, cho dòng tóm tắt giỏ. Ảnh trang trí: tên món không đọc ở đây. */
export function ProductThumbStack({ items, size, itemTestId }: { items: readonly { id: string; src: string | null }[]; size: number; itemTestId?: string }) {
  return (
    <span aria-hidden style={{ display: 'flex', flex: '0 0 auto' }}>
      {items.map((t, i) => (
        <span
          key={t.id}
          data-testid={itemTestId}
          style={{ marginLeft: i === 0 ? 0 : -size / 2, borderRadius: 'var(--radius-media)', boxShadow: '0 0 0 1px var(--color-bg-surface)' }}
        >
          <ProductThumb src={t.src} alt="" size={size} />
        </span>
      ))}
    </span>
  );
}
