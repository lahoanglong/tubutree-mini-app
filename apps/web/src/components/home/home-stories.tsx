'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { BestSellersPage } from '@tubutree/app-core/api/browse';
import { clipLabel, HOME_CLIPS_MIN, playableClips, type ClipCard } from '@tubutree/app-core/api/clips';
import { markReelSeen, readReelSeen, reelItems } from '@tubutree/app-core/commerce/story-reel';
import { HOME_SETTLING_HEIGHTS } from '@tubutree/app-core/home-layout';
import { homeClipsQuery } from '@tubutree/app-core/queries/clips';
import { homeBestSellerQuery } from '@tubutree/app-core/queries/home';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { StoryReelStrip } from '@/components/mini';
import { coreHttp } from '@/lib/core-http';
import { HomeStoryReel, sessionStore } from './home-story-reel';

const STALE_MS = 5 * 60_000;

/** Dải "Video mẹo" của Trang chủ web: vòng là ảnh bìa video, chạm mở trang video `/cam-nang/video/<mã>` (web không có màn lướt toàn màn như Mini). */
function HomeClipReel({ clips }: { clips: readonly ClipCard[] }) {
  const router = useRouter();
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    setSeen(readReelSeen(sessionStore()));
  }, []);
  const items = useMemo(
    () => clips.map((c) => ({ slug: c.id, name: clipLabel(c) || fillCopy('clip.title'), thumbnail: c.posterUrl, seen: seen.has(c.id) })),
    [clips, seen],
  );
  return (
    <StoryReelStrip
      kind="clip"
      items={items}
      onOpen={(id) => {
        setSeen((prev) => markReelSeen(sessionStore(), prev, id));
        router.push(`/cam-nang/video/${encodeURIComponent(id)}`);
      }}
    />
  );
}

/**
 * Khối `stories` của Trang chủ: đủ video đã đăng (`HOME_CLIPS_MIN`) thì "Video mẹo", không thì vòng Câu chuyện như cũ; vẫn một ô, không thêm khối.
 * Chờ danh sách video thì giữ khung cao đúng khối thật khi có vòng Câu chuyện để thế chỗ (`reserve`, và kệ Bán chạy chưa về hay đủ món), nếu không thì không chiếm chỗ. Lỗi hay API cũ chưa có
 * endpoint thì về vòng Câu chuyện, không thử lại.
 */
export function HomeStories({ initialBestSellers, reserve = true }: { initialBestSellers?: BestSellersPage; reserve?: boolean }) {
  const q = useQuery({ ...homeClipsQuery(coreHttp), staleTime: STALE_MS, retry: false });
  const clips = useMemo(() => playableClips(q.data ?? []), [q.data]);
  const best = useQuery({ ...homeBestSellerQuery(coreHttp), ...(initialBestSellers ? { initialData: initialBestSellers, staleTime: STALE_MS } : {}) });
  const reelUnavailable = !best.isPending && reelItems(best.data?.data).length === 0;
  if (q.isPending) return reserve && !reelUnavailable ? <div aria-hidden data-testid="home-stories-wait" style={{ height: HOME_SETTLING_HEIGHTS.stories }} /> : null;
  return clips.length >= HOME_CLIPS_MIN ? <HomeClipReel clips={clips} /> : <HomeStoryReel initialBestSellers={initialBestSellers} />;
}
