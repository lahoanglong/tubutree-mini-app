import { useCallback, useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type { ClipCard } from '@tubutree/app-core/api/clips';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Icon } from '../ui/icon';
import '../../css/clips.css';

/** Xem đủ từng này giây thì tính là một lượt xem (cùng mốc `VIDEO_VIEW_3S` của đo lường). */
export const CLIP_VIEW_SECONDS = 3;
/** Còn dưới từng này giây là hết video (video lặp nên không có sự kiện `ended`). */
const END_SLACK_SECONDS = 0.4;

export interface ClipPlayerProps {
  clip: ClipCard;
  /** Ô đang nằm trọn trong màn: chỉ ô này phát. */
  active: boolean;
  /** Dựng thẻ video thật. Ô xa ô đang xem chỉ vẽ ảnh bìa, để cả dải không kéo hàng chục luồng video cùng lúc. */
  mounted: boolean;
  preload: 'auto' | 'metadata';
  muted: boolean;
  onViewed?: () => void;
  onCompleted?: () => void;
}

/**
 * Một ô video của màn lướt. Chỉ phát khi `active` và khách chưa bấm dừng; rời ô, ẩn app (`visibilitychange`) hay rời màn thì dừng hẳn, không để tiếng chạy nền.
 * Bấm vào video để dừng/phát. Dùng thẻ `<video>` của trình duyệt (Mini App không phát YouTube), `muted` + `playsInline` để tự phát được trong webview Zalo.
 */
export function ClipPlayer({ clip, active, mounted, preload, muted, onViewed, onCompleted }: ClipPlayerProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const [userPaused, setUserPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const viewed = useRef(false);
  const completed = useRef(false);
  const live = useRef({ active, userPaused, onViewed, onCompleted });
  live.current = { active, userPaused, onViewed, onCompleted };

  const play = useCallback(() => {
    const p = ref.current?.play() as Promise<void> | undefined;
    // Định dạng không hỗ trợ thì báo hỏng; bị trình duyệt chặn tự phát hay bị ngắt giữa chừng thì ô vẫn có nút bấm để phát.
    p?.catch((e: unknown) => {
      if ((e as { name?: string } | null)?.name === 'NotSupportedError') setFailed(true);
    });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (active && !userPaused) play();
    else el.pause();
  }, [active, userPaused, mounted, play]);

  // Rời ô: về đầu để lần lướt lại bắt đầu từ đầu, và bỏ trạng thái "đã dừng" của khách.
  useEffect(() => {
    if (active) return;
    setUserPaused(false);
    const el = ref.current;
    if (el && el.currentTime > 0) el.currentTime = 0;
  }, [active]);

  useEffect(() => {
    const el = ref.current;
    if (el) el.muted = muted;
  }, [muted, mounted]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') el.pause();
      else if (live.current.active && !live.current.userPaused) play();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      el.pause();
    };
  }, [mounted, play]);

  if (!mounted) return <img className="tubu-clip__media" src={clip.posterUrl} alt="" loading="lazy" decoding="async" onError={hideBrokenImage} />;
  if (failed) {
    return (
      <div className="tubu-clip__failed" role="status" data-testid="clip-failed">
        {fillCopy('clip.failed')}
      </div>
    );
  }

  const onTimeUpdate = () => {
    const el = ref.current;
    if (!el) return;
    const t = el.currentTime;
    if (!viewed.current && t >= CLIP_VIEW_SECONDS) {
      viewed.current = true;
      live.current.onViewed?.();
    }
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : clip.durationSec;
    if (!completed.current && dur > CLIP_VIEW_SECONDS && t >= dur - END_SLACK_SECONDS) {
      completed.current = true;
      live.current.onCompleted?.();
    }
  };

  return (
    <>
      <video
        ref={ref}
        className="tubu-clip__media"
        src={clip.mp4Url}
        poster={clip.posterUrl}
        preload={preload}
        muted={muted}
        loop
        playsInline
        data-testid="clip-video"
        onError={() => setFailed(true)}
        onTimeUpdate={onTimeUpdate}
      />
      <button type="button" className="tubu-clip__tap" data-testid="clip-tap" aria-label={fillCopy('clip.toggleAria')} onClick={() => setUserPaused((v) => !v)} />
      {active && userPaused && (
        <span className="tubu-clip__paused" aria-hidden>
          <Icon icon={Play} size="md" tone="inverse" />
        </span>
      )}
    </>
  );
}
