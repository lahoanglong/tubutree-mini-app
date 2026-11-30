import type { Metadata } from 'next';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyStateLink } from '@/components/articles/empty-state-link';
import { TopicTiles } from '@/components/articles/topic-tiles';
import { SectionHeader } from '@/components/mini';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { fetchArticlePage, fetchArticleTopics, GUIDE_PAGE_SIZE, GUIDE_SEO, type ArticlePage, type ArticleTopicSummary } from '@/lib/articles';
import { createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { staticPageJsonLd, staticPageMetadata } from '@/lib/page-seo';
import { ArticleList } from './article-list';
import { loadOrEmpty } from './server-fetch';

// Bài mới đăng hay vừa gỡ hiện ra sau tối đa 5 phút (cùng hạn cache công khai của API).
export const revalidate = 300;

export const metadata: Metadata = staticPageMetadata(GUIDE_SEO);

const EMPTY: ArticlePage = { data: [], meta: { page: 1, limit: 12, total: 0 } };

/** `GET /articles/topics` trả mảng; thân lạ (API đổi dạng) thì coi như chưa có chủ đề thay vì làm hỏng cả trang. */
const topicList = (json: ArticleTopicSummary[]): ArticleTopicSummary[] => (Array.isArray(json) ? json : []);

export default async function GuideListPage() {
  const http = createServerHttp({ revalidate });
  const [first, topics] = await Promise.all([
    loadOrEmpty(() => fetchArticlePage(http, { page: 1, limit: GUIDE_PAGE_SIZE }), EMPTY),
    loadOrEmpty(() => fetchArticleTopics(http), []),
  ]);
  return (
    <main className={`${PAGE_WIDE} pb-10 md:pt-6`}>
      <PageHeader title={fillCopy('guide.title')} subtitle={fillCopy('guide.intro')} backHref="/" backLabel={fillCopy('campaign.backHome')} />
      <div className="mt-4 flex flex-col gap-6">
        <TopicTiles topics={topicList(topics)} />
        {first.data.length > 0 ? (
          <section aria-labelledby="guide-latest-title">
            <SectionHeader id="guide-latest-title" title={fillCopy('guide.latestTitle')} as="h2" />
            <div className="mt-2">
              <ArticleList initial={first} />
            </div>
          </section>
        ) : (
          <EmptyStateLink heading={fillCopy('guide.empty')} body={fillCopy('guide.emptyBody')} ctaLabel={fillCopy('guide.seeProducts')} href="/san-pham" />
        )}
      </div>
      <JsonLd data={staticPageJsonLd({ ...GUIDE_SEO, trail: [{ name: fillCopy('guide.title'), href: GUIDE_SEO.path }] })} />
    </main>
  );
}
