import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyStateLink } from '@/components/articles/empty-state-link';
import { ListingBreadcrumb } from '@/components/layouts/listing-layout';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { fetchArticlePage, fetchArticleTopic, GUIDE_PAGE_SIZE, GUIDE_PATH, topicJsonLd, topicMetadata, type ArticlePage, type ArticleTopicSummary } from '@/lib/articles';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { PAGE_WIDE } from '@/lib/page-frame';
import { ArticleList } from '../../article-list';
import { loadOrEmpty } from '../../server-fetch';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

// Bài mới đăng hay vừa gỡ hiện ra sau tối đa 5 phút (cùng hạn cache công khai của API).
export const revalidate = 300;

// Không dựng sẵn chủ đề nào lúc build; chủ đề đầu tiên dựng khi có người vào rồi giữ theo revalidate.
export function generateStaticParams() {
  return [];
}

const EMPTY: ArticlePage = { data: [], meta: { page: 1, limit: GUIDE_PAGE_SIZE, total: 0 } };

/** null chỉ khi API nói 404 (chủ đề không có hoặc đã tắt). API tạm lỗi thì ném: Next giữ bản đã dựng thay vì báo "không tìm thấy" nhầm. */
async function loadTopic(slug: string): Promise<ArticleTopicSummary | null> {
  try {
    return await fetchArticleTopic(createServerHttp({ revalidate }), slug);
  } catch (e) {
    if (e instanceof ApiNotFoundError) return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const topic = await loadTopic(slug);
  if (!topic) return { title: fillCopy('guide.topicNotFound'), robots: { index: false, follow: true } };
  return topicMetadata(topic);
}

export default async function GuideTopicPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [topic, first] = await Promise.all([
    loadTopic(slug),
    loadOrEmpty(() => fetchArticlePage(createServerHttp({ revalidate }), { page: 1, limit: GUIDE_PAGE_SIZE, topic: slug }), EMPTY),
  ]);
  if (!topic) notFound();
  return (
    <main className={`${PAGE_WIDE} pb-10 md:pt-6`}>
      <JsonLd data={topicJsonLd(topic, first.data)} />
      <ListingBreadcrumb trail={[{ label: fillWebCopy('browse.crumbHome'), href: '/' }, { label: fillCopy('guide.title'), href: GUIDE_PATH }, { label: topic.name }]} />
      <PageHeader title={topic.name} parentHref={GUIDE_PATH} backLabel={fillCopy('guide.backList')} />
      <div className="mt-4 flex flex-col gap-4">
        {topic.intro && (
          <p className="m-0" style={{ fontSize: 'var(--type-body-md-size)', lineHeight: 'var(--type-body-md-lh)', color: 'var(--color-text-secondary)' }}>
            {topic.intro}
          </p>
        )}
        {first.data.length > 0 ? (
          <ArticleList initial={first} topic={topic.slug} />
        ) : (
          <EmptyStateLink heading={fillCopy('guide.topicEmpty')} body={fillCopy('guide.topicEmptyBody')} ctaLabel={fillCopy('guide.backList')} href={GUIDE_PATH} />
        )}
      </div>
    </main>
  );
}
