import type { HttpClient } from '../http';
import { fetchClip, fetchClips, fetchHomeClips, type ClipPageQuery } from '../api/clips';

export const clipsQuery = (http: HttpClient, q: ClipPageQuery = {}) => ({
  queryKey: ['clips', 'page', q.topic ?? null, q.product ?? null, q.cursor ?? null, q.limit ?? null] as const,
  queryFn: () => fetchClips(http, q),
});

export const clipQuery = (http: HttpClient, id: string) => ({
  queryKey: ['clips', 'detail', id] as const,
  queryFn: () => fetchClip(http, id),
});

export const homeClipsQuery = (http: HttpClient) => ({
  queryKey: ['clips', 'home'] as const,
  queryFn: () => fetchHomeClips(http),
});

/** Lướt vô hạn: mỗi trang theo con trỏ của API. Dùng với `useInfiniteQuery`/`useSuspenseInfiniteQuery` của TanStack v5. */
export const clipsFeedQuery = (http: HttpClient, q: Pick<ClipPageQuery, 'topic' | 'product' | 'limit'> = {}) => ({
  queryKey: ['clips', 'feed', q.topic ?? null, q.product ?? null, q.limit ?? null] as const,
  queryFn: ({ pageParam }: { pageParam: string | null }) => fetchClips(http, { ...q, cursor: pageParam }),
  initialPageParam: null as string | null,
  getNextPageParam: (last: { nextCursor: string | null }): string | null => last.nextCursor,
});
