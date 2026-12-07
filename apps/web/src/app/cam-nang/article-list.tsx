'use client';

import { useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Button } from '@/components/mini';
import { ErrorState } from '@/components/ui/error-state';
import { ARTICLE_GRID, ArticleCard } from '@/components/articles/article-card';
import { coreHttp } from '@/lib/core-http';
import { fetchCommentCounts } from '@/lib/article-comments';
import { loadErrorText } from '@/lib/error-text';
import { useArticleCommentsEnabled } from '@/lib/use-public-config';
import { fetchArticlePage, GUIDE_PAGE_SIZE, hasMoreArticles, mergeArticlePages, type ArticlePage } from '@/lib/articles';

const STALE_MS = 5 * 60_000;

/** Lưới bài Cẩm nang (cả kho, hoặc một chủ đề khi có `topic`): trang 1 có sẵn trong HTML máy chủ, "Xem thêm" tải từng trang 12 bài. */
export function ArticleList({ initial, topic }: { initial: ArticlePage; topic?: string }) {
  const [pages, setPages] = useState(1);
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, i) => ({
      queryKey: ['articles', 'page', topic ?? null, i + 1],
      // wave-preflight-ignore mock-api-fallback: trang 1 do máy chủ dựng sẵn (initialData), các trang sau chỉ gọi khi bấm "Xem thêm"
      queryFn: () => fetchArticlePage(coreHttp, { page: i + 1, limit: GUIDE_PAGE_SIZE, ...(topic ? { topic } : {}) }),
      staleTime: STALE_MS,
      retry: false,
      ...(i === 0 ? { initialData: initial } : {}),
    })),
  });
  const data = results.map((r) => r.data);
  const items = mergeArticlePages(data);
  const last = results[results.length - 1];
  const slugs = items.map((a) => a.slug);
  const commentsOn = useArticleCommentsEnabled();
  // Số bình luận là phần phụ: cờ tắt (cấu hình công khai không có khoá, không gọi API) hay lỗi thì thẻ không hiện số, không báo lỗi.
  const countsQ = useQuery({
    queryKey: ['article-comments-counts', slugs],
    queryFn: () => fetchCommentCounts(coreHttp, slugs).catch((): Record<string, number> => ({})),
    enabled: commentsOn && slugs.length > 0,
    staleTime: STALE_MS,
    retry: false,
  });
  return (
    <>
      <ul role="list" className={ARTICLE_GRID} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((a, i) => (
          <li key={a.slug}>
            <ArticleCard article={a} priority={i < 2} commentCount={countsQ.data?.[a.slug] ?? 0} />
          </li>
        ))}
      </ul>
      {last?.isError && <ErrorState variant="inline" message={loadErrorText(last.error)} onRetry={() => last.refetch()} />}
      {!last?.isError && (hasMoreArticles(data) || last?.isPending) && (
        <div className="mt-6 md:mx-auto md:w-80">
          <Button variant="secondary" fullWidth loading={last?.isPending} onPress={() => setPages((n) => n + 1)}>
            {fillCopy('shop.loadMore')}
          </Button>
        </div>
      )}
    </>
  );
}
