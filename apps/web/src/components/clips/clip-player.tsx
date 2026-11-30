'use client';

import { useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { ClipCard } from '@tubutree/app-core/api/clips';

/** Xem đủ từng này giây thì tính là một lượt xem (cùng mốc `VIDEO_VIEW_3S` của Mini App và của đo lường). */
export const CLIP_VIEW_SECONDS = 3;

/**
 * Trình phát của trang `/cam-nang/video/<mã>`. `onViewed` chạy một lần khi video phát qua 3 giây, `onCompleted` khi hết video. Chưa bấm thì chỉ có ảnh bìa và nút phát: thẻ video `preload="none"` nên không tải một byte video nào
 * (trang chỉ để đọc và để Google thấy, nhiều khách không bấm). Bấm là phát có tiếng ngay (đã có lượt chạm của khách), `playsInline` để iOS không bật toàn màn hình.
 */
export function ClipPlayer({ clip, label, onViewed, onCompleted }: { clip: Pick<ClipCard, 'mp4Url' | 'posterUrl'>; label: string; onViewed?: () => void; onCompleted?: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const viewed = useRef(false);

  if (failed) {
    return (
      <div role="status" data-testid="clip-failed" className="mx-auto flex w-full max-w-sm items-center justify-center px-6 text-center text-sm" style={{ aspectRatio: '9 / 16', background: 'var(--color-bg-subtle)', color: 'var(--color-text-secondary)', borderRadius: 'var(--radius-media)' }}>
        {fillCopy('clip.failed')}
      </div>
    );
  }

  const play = () => {
    const el = ref.current;
    if (!el) return;
    setStarted(true);
    // play() trả Promise (trình duyệt cũ thì không): định dạng không hỗ trợ thì báo hỏng, bị chặn hay ngắt giữa chừng thì chỉ giữ thanh điều khiển.
    const p = el.play() as Promise<void> | undefined;
    p?.catch((e: unknown) => {
      if ((e as { name?: string } | null)?.name === 'NotSupportedError') setFailed(true);
    });
  };

  return (
    <div className="relative mx-auto w-full max-w-sm overflow-hidden" style={{ aspectRatio: '9 / 16', background: 'var(--color-bg-media)', borderRadius: 'var(--radius-media)' }}>
      <video
        ref={ref}
        src={clip.mp4Url}
        poster={clip.posterUrl}
        preload="none"
        playsInline
        controls={started}
        aria-label={label}
        className="h-full w-full object-cover"
        onError={() => setFailed(true)}
        onTimeUpdate={(e) => {
          if (!viewed.current && e.currentTarget.currentTime >= CLIP_VIEW_SECONDS) {
            viewed.current = true;
            onViewed?.();
          }
        }}
        onEnded={onCompleted}
      />
      {!started && (
        <button
          type="button"
          onClick={play}
          aria-label={label}
          className="absolute left-1/2 top-1/2 flex h-14 w-14 min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-stone-0/90 text-stone-900 shadow-card transition hover:bg-stone-0"
        >
          <Play className="h-6 w-6" fill="currentColor" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
