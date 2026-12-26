import type { Metadata } from 'next';
import { cache } from 'react';
import { playableClips } from '@tubutree/app-core/api/clips';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyStateLink } from '@/components/articles/empty-state-link';
import { TopicPills } from '@/components/articles/topic-pills';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { fetchClips, VIDEO_PAGE_SIZE } from '@/lib/clips';
import { fetchArticlePage, fetchArticleTopics, GUIDE_PAGE_SIZE, GUIDE_SEO, guideListJsonLd, type ArticlePage, type ArticleTopicSummary } from '@/lib/articles';
import { createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { staticPageMetadata } from '@/lib/page-seo';
import { ArticleSearch } from './article-search';
import { loadOrEmpty } from './server-fetch';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

// Bài mới đăng hay vừa gỡ hiện ra sau tối đa 5 phút (cùng hạn cache công khai của API).
export const revalidate = 300;

/** Chưa có bài nào thì không cho Google lập chỉ mục trang rỗng (link "Cẩm nang" ở chân trang có từ trước khi nhập bài). */
export async function generateMetadata(): Promise<Metadata> {
  const first = await firstPage();
  const base = staticPageMetadata(GUIDE_SEO);
  return first.data.length > 0 ? base : { ...base, robots: { index: false, follow: true } };
}

const EMPTY: ArticlePage = { data: [], meta: { page: 1, limit: 12, total: 0 } };

/** `GET /articles/topics` trả mảng; thân lạ (API đổi dạng) thì coi như chưa có chủ đề thay vì làm hỏng cả trang. */
const topicList = (json: ArticleTopicSummary[]): ArticleTopicSummary[] => (Array.isArray(json) ? json : []);

/** Trang 1 của danh sách, dùng chung cho `generateMetadata` và trang (một lần gọi API mỗi lượt dựng). */
const firstPage = cache(
  (): Promise<ArticlePage> => loadOrEmpty(() => fetchArticlePage(createServerHttp({ revalidate }), { page: 1, limit: GUIDE_PAGE_SIZE }), EMPTY),
);

/** Có video đang đăng không (cùng lời gọi với trang `/cam-nang/video` nên dùng chung bộ nhớ đệm). Lỗi thì coi như không có: mục Video là phần phụ, không đáng chặn cả trang bài viết. */
const hasVideo = (): Promise<boolean> =>
  fetchClips(createServerHttp({ revalidate }), { limit: VIDEO_PAGE_SIZE }).then(
    (p) => Array.isArray(p?.items) && playableClips(p.items).length > 0,
    () => false,
  );

export default async function GuideListPage() {
  const [first, topics, video] = await Promise.all([firstPage(), loadOrEmpty(() => fetchArticleTopics(createServerHttp({ revalidate })), []), hasVideo()]);
  return (
    <main className={`${PAGE_WIDE} pb-10 md:pt-6`}>
      <PageHeader title={fillCopy('guide.title')} subtitle={fillWebCopy('guide.intro')} backHref="/" backLabel={fillCopy('campaign.backHome')} />
      <div className="mt-4 flex flex-col gap-3">
        <TopicPills topics={topicList(topics)} hasVideo={video} />
        {first.data.length > 0 ? (
          <section aria-labelledby="guide-latest-title">
            <h2 id="guide-latest-title" className="sr-only">
              {fillCopy('guide.latestTitle')}
            </h2>
            <ArticleSearch initial={first} />
          </section>
        ) : (
          <EmptyStateLink heading={fillCopy('guide.empty')} body={fillCopy('guide.emptyBody')} ctaLabel={fillCopy('guide.seeProducts')} href="/san-pham" />
        )}
      </div>
      <JsonLd data={guideListJsonLd(first.data)} />
    </main>
  );
}
