'use client';

import { useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Button, EmptyState } from '@/components/mini';
import { ErrorState } from '@/components/ui/error-state';
import { ARTICLE_GRID, ArticleCard } from '@/components/articles/article-card';
import { coreHttp } from '@/lib/core-http';
import { fetchCommentCounts } from '@/lib/article-comments';
import { loadErrorText } from '@/lib/error-text';
import { useArticleCommentsEnabled } from '@/lib/use-public-config';
import { fetchArticlePage, GUIDE_PAGE_SIZE, hasMoreArticles, mergeArticlePages, type ArticlePage } from '@/lib/articles';

const STALE_MS = 5 * 60_000;

/** Lưới bài Cẩm nang (cả kho, hoặc một chủ đề khi có `topic`): trang 1 có sẵn trong HTML máy chủ, "Xem thêm" tải từng trang 12 bài. */
export function ArticleList({ initial, topic, q, skipFirst = 0 }: { initial: ArticlePage; topic?: string; q?: string; skipFirst?: number }) {
  const [pages, setPages] = useState(1);
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, i) => ({
      queryKey: ['articles', 'page', topic ?? null, i + 1, q ?? null],
      // wave-preflight-ignore mock-api-fallback: trang 1 do máy chủ dựng sẵn (initialData), các trang sau chỉ gọi khi bấm "Xem thêm"
      queryFn: () => fetchArticlePage(coreHttp, { page: i + 1, limit: GUIDE_PAGE_SIZE, ...(topic ? { topic } : {}), ...(q ? { q } : {}) }),
      staleTime: STALE_MS,
      retry: false,
      // Trang 1 của danh sách thường do máy chủ dựng sẵn; kết quả tìm kiếm thì tải theo từ khoá.
      ...(i === 0 && !q ? { initialData: initial } : {}),
    })),
  });
  const data = results.map((r) => r.data);
  // `skipFirst`: bài đầu đã được vẽ riêng làm bài nổi bật; chỉ bỏ khi hiển thị (dữ liệu trang vẫn nguyên để bộ nhớ đệm trang 1 không bị cắt).
  const items = mergeArticlePages(data).slice(skipFirst);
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
  // LCP: ảnh ưu tiên duy nhất của trang là bài nổi bật (skipFirst > 0) hoặc, khi không có bài nổi bật, ảnh đầu danh sách; các ảnh còn lại tải lười để không tranh băng thông với ảnh LCP.
  const noMatch = q && last && !last.isPending && !last.isError && pages === 1 && items.length === 0;
  if (noMatch) {
    return (
      <div data-testid="guide-search-empty">
        <EmptyState art="search" heading={fillCopy('guide.searchEmpty', { q })} body={fillCopy('guide.searchEmptyBody')} />
        <ArticleList initial={initial} />
      </div>
    );
  }
  return (
    <>
      <ul role="list" className={ARTICLE_GRID} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((a, i) => (
          <li key={a.slug}>
            <ArticleCard article={a} priority={skipFirst === 0 && i === 0} commentCount={countsQ.data?.[a.slug] ?? 0} />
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
