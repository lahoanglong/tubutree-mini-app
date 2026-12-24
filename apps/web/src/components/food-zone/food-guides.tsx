import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ArticleCard } from '@/components/articles/article-card';
import { SectionHeader } from '@/components/mini/section-header';
import { fetchArticlePage, GUIDE_PATH, type ArticleSummary } from '@/lib/articles';
import type { createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';

/** Chủ đề Cẩm nang nói về đồ ăn (slug gieo ở migration `article_topics`). Chủ đề khác không hiện ở khu Thực phẩm. */
const FOOD_TOPICS = ['an-sach-rau-cu', 'an-uong-lanh-manh'] as const;
const FOOD_GUIDES_MAX = 3;

/** Tối đa 3 bài mới nhất của các chủ đề đồ ăn. Khối phụ: chủ đề nào lỗi thì bỏ chủ đề đó, không làm hỏng trang bán hàng. */
export async function fetchFoodGuides(http: ReturnType<typeof createServerHttp>): Promise<ArticleSummary[]> {
  const lists = await Promise.all(
    FOOD_TOPICS.map((topic) =>
      fetchArticlePage(http, { page: 1, limit: FOOD_GUIDES_MAX, topic })
        // API vẫn trả bài của chủ đề đã tắt, kèm `topic: null`: chủ đề tắt thì không giới thiệu bài.
        .then((r) => r.data.filter((a) => a.topic?.slug === topic))
        .catch(() => [] as ArticleSummary[]),
    ),
  );
  return lists.flat().sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, FOOD_GUIDES_MAX);
}

/** "Cẩm nang liên quan" cuối trang gốc khu Thực phẩm. Không có bài thì không vẽ gì. */
export function FoodGuides({ items }: { items: readonly ArticleSummary[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="food-guides-title" data-testid="food-guides" className={`${PAGE_WIDE} py-6`}>
      <SectionHeader id="food-guides-title" title={fillCopy('guide.relatedGuides')} as="h2" action={{ to: GUIDE_PATH }} />
      <ul role="list" className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {items.map((a) => (
          <li key={a.slug} className="min-w-0">
            <ArticleCard article={a} compact />
          </li>
        ))}
      </ul>
    </section>
  );
}
