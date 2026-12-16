import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { HOME_CLIPS_MIN, playableClips } from '@tubutree/app-core/api/clips';
import { HOME_SETTLING_HEIGHTS } from '@tubutree/app-core/home-layout';
import { homeClipsQuery } from '@tubutree/app-core/queries/clips';
import { coreHttp } from '../../services/core-http';
import { HomeClipReel } from './home-clip-reel';
import { useReelUnavailable } from './home-best-seller-query';
import { HomeStoryReel } from './home-story-reel';

const STALE_MS = 5 * 60_000;

/**
 * Khối `stories` của Trang chủ: đủ video đã đăng (`HOME_CLIPS_MIN`) thì "Video mẹo", không thì vòng Câu chuyện như cũ. Không thêm khối, vẫn một ô.
 * Chờ danh sách video thì giữ khung cao đúng khối thật (không nhấp nháy giữa hai dải) khi vòng Câu chuyện có đủ món để thế chỗ, không thì không giữ; lỗi hay API cũ chưa có endpoint thì về vòng Câu chuyện ngay (không thử lại).
 */
export function HomeStories() {
  const q = useQuery({ ...homeClipsQuery(coreHttp), staleTime: STALE_MS, retry: false });
  const clips = useMemo(() => playableClips(q.data ?? []), [q.data]);
  const reelUnavailable = useReelUnavailable();
  if (q.isPending) return reelUnavailable ? null : <div aria-hidden data-testid="home-stories-wait" style={{ height: HOME_SETTLING_HEIGHTS.stories }} />;
  return clips.length >= HOME_CLIPS_MIN ? <HomeClipReel clips={clips} /> : <HomeStoryReel />;
}
