'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { clipsFeedQuery } from '@tubutree/app-core/queries/clips';
import { Button } from '@/components/mini';
import { ErrorState } from '@/components/ui/error-state';
import { coreHttp } from '@/lib/core-http';
import { loadErrorText } from '@/lib/error-text';
import { mergeClipPages, VIDEO_PAGE_SIZE, type ClipPage } from '@/lib/clips';
import { CLIP_GRID, ClipCard } from './clip-card';

const STALE_MS = 5 * 60_000;

/** Lưới video của `/cam-nang/video`: trang 1 có sẵn trong HTML máy chủ, "Xem thêm" tải tiếp theo con trỏ của API. */
export function ClipList({ initial }: { initial: ClipPage }) {
  const q = useInfiniteQuery({
    ...clipsFeedQuery(coreHttp, { limit: VIDEO_PAGE_SIZE }),
    initialData: { pages: [initial], pageParams: [null] },
    staleTime: STALE_MS,
    retry: false,
  });
  const items = mergeClipPages(q.data?.pages ?? []);
  return (
    <>
      <ul role="list" className={CLIP_GRID} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((c, i) => (
          <li key={c.id}>
            <ClipCard clip={c} priority={i < 4} />
          </li>
        ))}
      </ul>
      {q.isFetchNextPageError && <ErrorState variant="inline" message={loadErrorText(q.error)} onRetry={() => q.fetchNextPage()} />}
      {!q.isFetchNextPageError && q.hasNextPage && (
        <div className="mt-6 md:mx-auto md:w-80">
          <Button variant="secondary" fullWidth loading={q.isFetchingNextPage} onPress={() => q.fetchNextPage()}>
            {fillCopy('shop.loadMore')}
          </Button>
        </div>
      )}
    </>
  );
}
