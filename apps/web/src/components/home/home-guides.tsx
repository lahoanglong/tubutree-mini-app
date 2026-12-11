'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchArticlePage } from '@tubutree/app-core/api/articles';
import { HOME_GUIDES_COUNT } from '@tubutree/app-core/home-layout';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '@/lib/core-http';
import { MD_UP, useMediaQuery } from '@/lib/use-media-query';
import { ArticleCard } from '@/components/articles/article-card';
import { SectionHeader } from '@/components/mini';
import { GUIDE_PATH } from '@/lib/articles';

export { HOME_GUIDES_COUNT };

/**
 * Cẩm nang Sống Xanh ngay trên Trang chủ: `HOME_GUIDES_COUNT` bài mới nhất (điện thoại hai bài), ảnh 16:9 (lưới hai cột, từ lg bốn cột) và nút "Xem tất cả" tới /cam-nang.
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
  // Điện thoại chỉ vẽ một hàng hai bài: giữ số nút DOM của Trang chủ dưới trần E2E; từ md đủ `HOME_GUIDES_COUNT` bài.
  const wide = useMediaQuery(MD_UP);
  const items = (q.data?.data ?? []).slice(0, wide ? HOME_GUIDES_COUNT : 2);
  if (items.length === 0) return null;
  const title = fillCopy('guide.homeTitle');
  return (
    <section aria-label={title} data-testid="home-guides" style={{ marginTop: 'var(--space-block)' }}>
      <SectionHeader title={title} action={{ to: GUIDE_PATH }} />
      <ul role="list" className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-4 p-0 lg:grid-cols-4">
        {items.map((a) => (
          <li key={a.slug} className="min-w-0">
            <ArticleCard article={a} />
          </li>
        ))}
      </ul>
    </section>
  );
}
