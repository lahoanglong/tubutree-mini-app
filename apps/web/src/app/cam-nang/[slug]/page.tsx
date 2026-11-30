import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ArticleBody } from '@/components/articles/article-body';
import { ArticleCard } from '@/components/articles/article-card';
import { ArticleImage } from '@/components/articles/article-image';
import { ArticleViewTracker } from '@/components/articles/article-view-tracker';
import { ProductGrid, SectionHeader } from '@/components/mini';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { articleCover, articleJsonLd, articleMetadata, fetchArticle, GUIDE_PATH, type ArticleDetail } from '@/lib/articles';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { formatDate } from '@/lib/format-date';
import { PAGE_NARROW } from '@/lib/page-frame';
import { GRID_BRAND } from '@/lib/product-grid';

// Admin gỡ bài (về nháp) hay sửa bài không làm mới được trang này: hạn 5 phút, cùng cache công khai của API.
export const revalidate = 300;

// Không dựng sẵn bài nào lúc build; bài đầu tiên dựng khi có người vào rồi giữ theo revalidate.
export function generateStaticParams() {
  return [];
}

/** null chỉ khi API nói 404 (bài nháp, đã gỡ, không có). API tạm lỗi thì ném: Next giữ bản đã dựng thay vì báo "không tìm thấy" nhầm. */
async function loadArticle(slug: string): Promise<ArticleDetail | null> {
  try {
    return await fetchArticle(createServerHttp({ revalidate }), slug);
  } catch (e) {
    if (e instanceof ApiNotFoundError) return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const a = await loadArticle(slug);
  if (!a) return { title: fillCopy('guide.notFound'), robots: { index: false, follow: true } };
  return articleMetadata(a);
}

const dateLine = (a: ArticleDetail): string => {
  const published = formatDate(a.publishedAt);
  const updated = formatDate(a.updatedAt);
  const parts = [fillCopy('guide.published', { date: published })];
  // Cùng ngày thì không lặp "Cập nhật" (bài mới đăng chưa sửa).
  if (updated !== published && new Date(a.updatedAt).getTime() > new Date(a.publishedAt).getTime()) parts.push(fillCopy('guide.updated', { date: updated }));
  return parts.join(' · ');
};

export default async function GuideArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const a = await loadArticle(slug);
  if (!a) notFound();
  const cover = articleCover(a);
  const shopTitle = fillCopy('guide.shopTitle');
  const relatedTitle = fillCopy('guide.relatedTitle');
  return (
    <main className={`${PAGE_NARROW} pb-10 md:pt-6`}>
      <JsonLd data={articleJsonLd(a)} />
      <ArticleViewTracker slug={a.slug} />
      <article>
        <PageHeader title={a.title} subtitle={dateLine(a)} backHref={GUIDE_PATH} backLabel={fillCopy('guide.backList')} dense />
        {cover && (
          <ArticleImage
            src={cover}
            alt={a.coverAlt || ''}
            loading="eager"
            fetchPriority="high"
            decoding="async"
            className="mt-3"
            style={{ display: 'block', width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 'var(--radius-media)', background: 'var(--color-bg-media)' }}
          />
        )}
        <ArticleBody html={a.bodyHtml} />
      </article>

      <section aria-label={shopTitle} className="mt-8" data-testid="article-products">
        {a.products.length > 0 ? (
          <>
            <SectionHeader title={shopTitle} as="h2" action={{ label: fillCopy('guide.seeProducts'), to: '/san-pham' }} />
            <ProductGrid items={a.products} variant="grid" className={GRID_BRAND} shelf="guide.products" />
          </>
        ) : (
          <Link href="/san-pham" className="inline-flex min-h-11 items-center font-semibold underline" style={{ color: 'var(--color-text-link)' }}>
            {shopTitle}
          </Link>
        )}
      </section>

      {a.related.length > 0 && (
        <section aria-label={relatedTitle} className="mt-8" data-testid="article-related">
          <SectionHeader title={relatedTitle} as="h2" action={{ to: GUIDE_PATH }} />
          <ul role="list" className="flex flex-col gap-4" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {a.related.map((r) => (
              <li key={r.slug}>
                <ArticleCard article={r} compact />
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
