'use client';

import { useQuery } from '@tanstack/react-query';
import { commentCountLabel, fetchCommentCounts } from '@/lib/article-comments';
import { coreHttp } from '@/lib/core-http';

/** Dòng "N bình luận" ở đầu bài, bấm nhảy tới khối bình luận. 0 bình luận, cờ tắt hoặc lỗi mạng thì không vẽ gì. */
export function ArticleCommentCount({ slug }: { slug: string }) {
  const q = useQuery({ queryKey: ['article-comments-counts', slug], queryFn: () => fetchCommentCounts(coreHttp, [slug]), staleTime: 60_000, retry: false });
  const label = commentCountLabel(q.data?.[slug] ?? 0);
  if (!label) return null;
  return (
    <a href="#binh-luan" className="inline-flex min-h-11 items-center text-sm font-semibold text-stone-700 underline-offset-2 hover:underline">
      {label}
    </a>
  );
}
