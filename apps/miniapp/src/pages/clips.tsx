import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Page, useParams } from 'zmp-ui';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { clipsStartingAt, mergeClipPages, type ClipCard } from '@tubutree/app-core/api/clips';
import { clipQuery, clipsFeedQuery } from '@tubutree/app-core/queries/clips';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../services/core-http';
import { useSmartNavigate } from '../lib/smart-nav';
import { getLoadErrorMessage, isNotFoundError } from '../services/api';
import { ClipSlide } from '../components/clips/clip-slide';
import { HomeQuickAddProvider } from '../components/home/home-quick-add';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import '../css/clips.css';
import '../css/guides.css';

const STALE_MS = 5 * 60_000;
/** Ô nằm trọn từng này trong màn thì tính là đang xem. */
const ACTIVE_RATIO = 0.7;
/** Dựng thẻ video thật cho ô cách ô đang xem tối đa từng này ô; xa hơn chỉ vẽ ảnh bìa. */
const MOUNT_RADIUS = 2;
/** Còn từng này ô nữa là tới cuối thì tải trang kế. */
const LOAD_MORE_AHEAD = 3;

/** Chỉ số ô đang nằm trọn trong màn của vùng cuộn; không có IntersectionObserver (môi trường cũ, test) thì ô đầu. */
function useActiveIndex(feed: React.RefObject<HTMLDivElement | null>, count: number): number {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const root = feed.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio >= ACTIVE_RATIO) setActive(Number((e.target as HTMLElement).dataset.index ?? 0));
        }
      },
      { root, threshold: [ACTIVE_RATIO] },
    );
    root.querySelectorAll('[data-index]').forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [feed, count]);
  return active;
}

function Feed({ clips, onNearEnd }: { clips: readonly ClipCard[]; onNearEnd: () => void }) {
  const feedRef = useRef<HTMLDivElement>(null);
  const active = useActiveIndex(feedRef, clips.length);
  // Âm lượng chung cho cả dải: bật một lần là các video sau cũng có tiếng (lần bấm là cử chỉ của khách nên trình duyệt cho phép).
  const [muted, setMuted] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  useEffect(() => {
    if (active >= clips.length - LOAD_MORE_AHEAD) onNearEnd();
  }, [active, clips.length, onNearEnd]);
  return (
    <div className="tubu-clips" data-testid="clips-screen">
      <div className="tubu-clips-feed" ref={feedRef}>
        {clips.map((c, i) => (
          <ClipSlide
            key={c.id}
            clip={c}
            index={i}
            active={i === active}
            mounted={Math.abs(i - active) <= MOUNT_RADIUS}
            preload={i === active || i === active + 1 ? 'auto' : 'metadata'}
            muted={muted}
            expanded={expandedId === c.id}
            onToggleExpand={() => setExpandedId((cur) => (cur === c.id ? null : c.id))}
            onToggleMute={toggleMute}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Lướt video dọc (`/clips`, và `/clips/:id` bắt đầu từ video đó rồi lướt tiếp). Dải này là cả màn hình nên thanh dưới ẩn; nút lùi nổi do vỏ app dựng.
 * Chưa có video, hay lỗi tải, hiện màn sáng thường có đường đi tiếp thay vì màn đen trống.
 */
export default function ClipsPage() {
  const { id = '' } = useParams<{ id: string }>();
  const goSmart = useSmartNavigate();
  const feedQ = useInfiniteQuery({ ...clipsFeedQuery(coreHttp), staleTime: STALE_MS });
  const firstQ = useQuery({ ...clipQuery(coreHttp, id), enabled: id !== '', retry: false, staleTime: STALE_MS });
  const clips = useMemo(() => clipsStartingAt(firstQ.data, mergeClipPages(feedQ.data?.pages ?? [])), [firstQ.data, feedQ.data]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = feedQ;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  if (clips.length > 0) {
    return (
      <HomeQuickAddProvider>
        <Feed clips={clips} onNearEnd={loadMore} />
      </HomeQuickAddProvider>
    );
  }
  if (feedQ.isPending || (id !== '' && firstQ.isPending)) {
    return (
      <div className="tubu-clips" data-testid="clips-loading" aria-busy="true">
        <div className="tubu-skeleton tubu-clips-wait" aria-hidden />
      </div>
    );
  }
  return (
    <Page className="tubu-guide-page">
      <PageHeader title={fillCopy('clip.title')} />
      <div className="tubu-guide-main">
        {feedQ.isError ? (
          <ErrorState message={getLoadErrorMessage(feedQ.error)} onRetry={() => feedQ.refetch()} retrying={feedQ.isFetching} />
        ) : isNotFoundError(firstQ.error) ? (
          <EmptyState art="search" heading={fillCopy('clip.goneTitle')} body={fillCopy('clip.goneBody')} ctaLabel={fillCopy('guide.seeProducts')} onCta={() => goSmart('/browse')} />
        ) : (
          <EmptyState art="leaf" heading={fillCopy('clip.empty')} body={fillCopy('clip.emptyBody')} ctaLabel={fillCopy('guide.seeProducts')} onCta={() => goSmart('/browse')} />
        )}
      </div>
    </Page>
  );
}
