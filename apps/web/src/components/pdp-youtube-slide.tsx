'use client';

import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { youtubeEmbedUrl } from '@tubutree/app-core/video-url';
import { useSizedImage } from '@/lib/image-src';
import { PDP_MAIN_IMAGE_SIZES } from '@/lib/image-sizes';
import { trackPdpAction } from '@/components/analytics/funnel';

/**
 * Ô video YouTube của thư viện ảnh PDP (chỉ web; Mini App không nhúng YouTube, xem `pdpMedia`). Cùng khung vuông với ảnh nên không làm trang nhảy.
 * Chưa bấm thì chỉ có ảnh đầu của sản phẩm làm poster và nút phát: không tải một byte nào từ YouTube (không iframe, không ảnh thumbnail của YouTube).
 * Bấm thì dựng khung nhúng `youtube-nocookie.com` tự phát. Rời ô thì gỡ khung nhúng để video dừng.
 */
export default function PdpYoutubeSlide({ id, poster, name, active, pdpSlug }: { id: string; poster: string | null; name: string; active: boolean; pdpSlug?: string }) {
  const [started, setStarted] = useState(false);
  const { img } = useSizedImage(poster, 600, PDP_MAIN_IMAGE_SIZES);
  const playing = started && active;
  const frame = useRef<HTMLIFrameElement>(null);
  // Rời ô thì về lại poster: quay lại không tự phát lại từ đầu.
  useEffect(() => {
    if (!active) setStarted(false);
  }, [active]);
  // Nút phát biến mất khi khung nhúng thay chỗ: chuyển tiêu điểm vào khung để người dùng bàn phím không rơi về đầu trang.
  useEffect(() => {
    if (playing) frame.current?.focus();
  }, [playing]);

  if (playing) {
    return (
      <iframe
        ref={frame}
        src={youtubeEmbedUrl(id)}
        title={fillCopy('pdp.videoPlayAria', { name })}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        className="h-full w-full border-0"
        data-testid="pdp-youtube-frame"
      />
    );
  }

  return (
    <div className="relative h-full w-full bg-[var(--color-bg-subtle)]">
      {/* eslint-disable-next-line @next/next/no-img-element -- ảnh đã có srcSet cỡ sẵn từ useSizedImage, giống các ô ảnh của thư viện */}
      {img && <img src={img.src} srcSet={img.srcSet} sizes={PDP_MAIN_IMAGE_SIZES} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" onError={hideBrokenImage} />}
      <button
        type="button"
        onClick={() => {
          if (pdpSlug) trackPdpAction('video_play', pdpSlug);
          setStarted(true);
        }}
        aria-label={fillCopy('pdp.videoPlayAria', { name })}
        data-testid="pdp-youtube-play"
        className="absolute left-1/2 top-1/2 flex h-14 w-14 min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--color-bg-overlay-light)] text-[color:var(--color-text-primary)] shadow-card transition hover:bg-[var(--color-bg-surface)]"
      >
        <Play className="h-6 w-6" fill="currentColor" aria-hidden="true" />
      </button>
    </div>
  );
}
