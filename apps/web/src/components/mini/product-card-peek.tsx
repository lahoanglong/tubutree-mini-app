'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Ảnh thứ hai phủ lên khung ảnh thẻ khi chuột rê vào (máy có chuột). Không tải gì trước khi rê, nên danh sách không nặng thêm; món
 * không có ảnh thứ hai (404) thì tự bỏ, thẻ giữ ảnh đầu. Chạm trên điện thoại không kích hoạt.
 */
export function CardPeek({ src }: { src: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const [armed, setArmed] = useState(false);
  const [shown, setShown] = useState(false);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    // Nghe trên cả thẻ: liên kết phủ kín thẻ (`.tubu-tile-link::after`) nằm trên khung ảnh nên chuột không bao giờ "vào" khung ảnh.
    const frame = host.current?.closest<HTMLElement>('[data-ds="product-tile"]') ?? host.current?.parentElement;
    if (!frame) return;
    const enter = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      setArmed(true);
      setShown(true);
    };
    const leave = () => setShown(false);
    frame.addEventListener('pointerenter', enter);
    frame.addEventListener('pointerleave', leave);
    return () => {
      frame.removeEventListener('pointerenter', enter);
      frame.removeEventListener('pointerleave', leave);
    };
  }, []);

  return (
    <span ref={host} aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {armed && !broken && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: shown ? 1 : 0, transition: 'opacity 160ms ease' }}
        />
      )}
    </span>
  );
}
