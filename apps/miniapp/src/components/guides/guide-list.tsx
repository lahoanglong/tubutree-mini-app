import { useState, type ReactNode } from 'react';
import { useNavigate } from 'zmp-ui';
import { useQueries } from '@tanstack/react-query';
import { ARTICLE_PAGE_SIZE, hasMoreArticles, mergeArticlePages } from '@tubutree/app-core/api/articles';
import { articlePageQuery } from '@tubutree/app-core/queries/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../../services/core-http';
import { getLoadErrorMessage } from '../../services/api';
import { Button } from '../ui/button';
import { ErrorState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { GuideCard } from './guide-card';
import '../../css/guides.css';

const STALE_MS = 5 * 60_000;
const SKELETON_ROWS = 3;

/** Danh sách bài của Cẩm nang (cả kho hoặc một chủ đề): "Xem thêm" tải từng trang 12 bài, bài trùng giữa hai trang được bỏ. */
export function GuideList({ topic, empty, q }: { topic?: string; empty: ReactNode; q?: string }) {
  const navigate = useNavigate();
  const [pages, setPages] = useState(1);
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, i) => ({
      ...articlePageQuery(coreHttp, { page: i + 1, limit: ARTICLE_PAGE_SIZE, ...(topic ? { topic } : {}), ...(q ? { q } : {}) }),
      staleTime: STALE_MS,
    })),
  });
  const first = results[0];
  const last = results[results.length - 1];
  if (first?.isPending) {
    return (
      <div data-testid="guide-list-loading" aria-hidden>
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} className="tubu-guide-row">
            <Skeleton width={88} height={88} radius="var(--radius-media)" style={{ flex: '0 0 auto' }} />
            <div className="tubu-guide-row__text">
              <Skeleton width="90%" height={16} />
              <Skeleton width="70%" height={12} />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (first?.isError) return <ErrorState variant="inline" message={getLoadErrorMessage(first.error)} onRetry={() => first.refetch()} retrying={first.isFetching} />;
  const data = results.map((r) => r.data);
  const items = mergeArticlePages(data);
  if (items.length === 0) return <>{empty}</>;
  return (
    <>
      <ul className="tubu-guide-list">
        {items.map((a) => (
          <li key={a.slug}>
            <GuideCard article={a} onOpen={() => navigate(`/guides/${encodeURIComponent(a.slug)}`)} />
          </li>
        ))}
      </ul>
      {last?.isError && <ErrorState variant="inline" message={getLoadErrorMessage(last.error)} onRetry={() => last.refetch()} retrying={last.isFetching} />}
      {(hasMoreArticles(data) || last?.isPending) && !last?.isError && (
        <Button variant="secondary" fullWidth loading={last?.isPending} onPress={() => setPages((n) => n + 1)}>
          {fillCopy('shop.loadMore')}
        </Button>
      )}
    </>
  );
}
