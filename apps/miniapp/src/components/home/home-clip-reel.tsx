import { useMemo, useState } from 'react';
import { useNavigate } from 'zmp-ui';
import { clipLabel, type ClipCard } from '@tubutree/app-core/api/clips';
import { markReelSeen, readReelSeen } from '@tubutree/app-core/commerce/story-reel';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { haptic } from '../../utils/haptic';
import { reelSeenStorage } from '../../utils/reel-seen-storage';
import { StoryReelStrip } from '../ui/story-reel-strip';

/**
 * Dải "Video mẹo" của Trang chủ, thế chỗ vòng Câu chuyện khi có đủ video: cùng khung và số đo (`StoryReelStrip`), vòng là ảnh bìa video.
 * Chạm một vòng mở màn lướt `/clips/<mã>` bắt đầu từ video đó. "Đã xem" nhớ theo phiên, cùng nơi với vòng Câu chuyện.
 */
export function HomeClipReel({ clips }: { clips: readonly ClipCard[] }) {
  const navigate = useNavigate();
  const store = useMemo(() => reelSeenStorage(), []);
  const [seen, setSeen] = useState(() => readReelSeen(store));
  const items = useMemo(
    () => clips.map((c) => ({ slug: c.id, name: clipLabel(c) || fillCopy('clip.title'), thumbnail: c.posterUrl, seen: seen.has(c.id) })),
    [clips, seen],
  );
  return (
    <StoryReelStrip
      kind="clip"
      items={items}
      onOpen={(id) => {
        haptic('light');
        setSeen((prev) => markReelSeen(store, prev, id));
        navigate(`/clips/${encodeURIComponent(id)}`);
      }}
    />
  );
}
