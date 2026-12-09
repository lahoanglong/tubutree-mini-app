'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchArticlePage } from '@tubutree/app-core/api/articles';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '@/lib/core-http';
import { ArticleCard } from '@/components/articles/article-card';
import { SectionHeader } from '@/components/mini';
import { GUIDE_PATH } from '@/lib/articles';

/** Số bài nổi bật của Trang chủ (3 đến 4 thẻ). */
export const HOME_GUIDES_COUNT = 4;

/**
 * Cẩm nang Sống Xanh ngay trên Trang chủ: 4 bài mới nhất kiểu thẻ ngang (điện thoại một cột, từ md hai cột, từ lg bốn cột) và nút "Xem tất cả" tới /cam-nang.
 * Chưa có bài đã đăng hay lỗi tải thì không vẽ gì (không để tiêu đề trên khoảng trống). Nằm dưới màn đầu, tải lười như lưới Gợi ý.
 */
export function HomeGuides() {
  const q = useQuery({
    queryKey: ['home-guides', HOME_GUIDES_COUNT],
    // Khối phụ của Trang chủ: lỗi tải coi như chưa có bài (không vẽ gì), không để lỗi lan ra làm vỡ trang.
    queryFn: () => fetchArticlePage(coreHttp, { page: 1, limit: HOME_GUIDES_COUNT }).catch(() => ({ data: [], meta: { page: 1, limit: HOME_GUIDES_COUNT, total: 0 } })),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const items = (q.data?.data ?? []).slice(0, HOME_GUIDES_COUNT);
  if (items.length === 0) return null;
  const title = fillCopy('guide.title');
  return (
    <section aria-label={title} data-testid="home-guides" style={{ marginTop: 'var(--space-block)' }}>
      <SectionHeader title={title} action={{ to: GUIDE_PATH }} />
      <ul role="list" className="m-0 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-2 lg:grid-cols-4">
        {items.map((a) => (
          <li key={a.slug} className="min-w-0">
            <ArticleCard article={a} />
          </li>
        ))}
      </ul>
    </section>
  );
}
