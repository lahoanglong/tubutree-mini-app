import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { parseArticleHtml } from '@tubutree/shared-types';
import { fetchProductsBySlugs, type ProductCard } from '@tubutree/app-core/api/catalog';
import { productTokenSlugs } from '@tubutree/app-core/content/article-product-tokens';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ArticleBody, autoInsertedSlugs } from '@/components/articles/article-body';
import { ArticleShare } from '@/components/articles/article-share';
import { ReadLaterButton } from '@/components/articles/read-later-button';
import { ArticleMetaPills } from '@/components/articles/article-meta-pills';
import { ArticleToc } from '@/components/articles/article-toc';
import { ArticleCommentCount } from '@/components/articles/article-comment-count';
import { ArticleComments } from '@/components/articles/article-comments';
import { ArticleCard } from '@/components/articles/article-card';
import { ArticleFaq } from '@/components/articles/article-faq';
import { ArticleImage } from '@/components/articles/article-image';
import { ArticleViewTracker } from '@/components/articles/article-view-tracker';
import { ArticleSources } from '@/components/articles/article-sources';
import { ArticleTetCombos } from '@/components/articles/article-tet-combos';
import { ListingBreadcrumb } from '@/components/layouts/listing-layout';
import { SectionHeader } from '@/components/mini';
import { ArticleProductsRail } from '@/components/articles/article-products-rail';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { loadTetComboLinks } from '@/lib/article-tet-combos';
import { articleHeadings, articleReadingMinutes } from '@/lib/article-reader';
import { READER_COPY } from '@/lib/article-reader-copy';
import { articleCover, articleCrumbs, articleJsonLd, articleMetadata, articlePath, fetchArticle, GUIDE_PATH, topicPath, type ArticleDetail } from '@/lib/articles';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { articleShopProducts } from '@tubutree/app-core/api/articles';
import { formatDate } from '@/lib/format-date';
import { PAGE_NARROW } from '@/lib/page-frame';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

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

/**
 * Thẻ sản phẩm giữa bài theo giá và tồn hiện hành. Sản phẩm ẩn hay ngừng bán không có trong kết quả nên slug đó bị bỏ khỏi bài. Tải lỗi thì lùi về các sản phẩm gắn
 * kèm đã đi cùng bài (cũng chỉ sản phẩm đang bán): thẻ giữa bài là phần phụ, không đáng làm hỏng cả trang đang đọc được.
 */
async function loadSlotProducts(a: ArticleDetail): Promise<Map<string, ProductCard>> {
  const slugs = productTokenSlugs(parseArticleHtml(a.bodyHtml));
  if (slugs.length === 0) return new Map();
  let cards: ProductCard[];
  try {
    cards = await fetchProductsBySlugs(createServerHttp({ revalidate }), slugs);
  } catch {
    cards = a.products;
  }
  return new Map(cards.map((p) => [p.slug, p]));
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

/** Người viết, ngày duyệt và (nếu có) chuyên gia: hai dòng chữ nhỏ dưới tiêu đề, như Mini App. */
function Byline({ a }: { a: ArticleDetail }) {
  const reviewed = a.reviewedAt ? fillWebCopy('guide.reviewed', { date: formatDate(a.reviewedAt) }) : null;
  const who = [a.bylineName, reviewed].filter(Boolean).join(' · ');
  const expert = a.expertName ? (a.expertTitle ? `${a.expertName}, ${a.expertTitle}` : a.expertName) : null;
  if (!who && !expert) return null;
  return (
    <div
      data-testid="article-byline"
      className="mt-2 flex flex-col"
      style={{ gap: 'var(--space-stack-xs)', fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-tertiary)' }}
    >
      {who && <span>{who}</span>}
      {expert && <span>{expert}</span>}
    </div>
  );
}

export default async function GuideArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const a = await loadArticle(slug);
  if (!a) notFound();
  // Slug cũ thường đã 301 ở middleware; lối này đỡ lúc middleware chưa kịp có bảng mới. Dùng 307 vì trình duyệt nhớ 308 vô hạn, mà gộp bài còn hoàn tác được.
  if (a.slug !== slug) redirect(articlePath(a.slug));
  // Hai lần tải độc lập (thẻ sản phẩm giữa bài, link combo Tết) chạy song song: khối combo chỉ có ở bài Tết và không bao giờ ném.
  const [slotProducts, tetCombos] = await Promise.all([loadSlotProducts(a), loadTetComboLinks(createServerHttp({ revalidate }), a.slug)]);
  const cover = articleCover(a);
  // Món do máy chủ gợi ý theo từ khoá (biên tập chưa gắn) không được gọi là "Mua chính hãng" như món biên tập chọn.
  const isSuggested = a.products.length === 0 && (a.suggestedProducts?.length ?? 0) > 0;
  const shopTitle = isSuggested ? fillCopy('guide.suggestedTitle') : fillCopy('guide.shopTitle');
  // Món tự chèn giữa bài chỉ lấy loại còn hàng; khối cuối bài không lặp lại chúng.
  const inBody = articleShopProducts(a.products);
  const shopProducts = articleShopProducts(isSuggested ? (a.suggestedProducts ?? []) : a.products, [...productTokenSlugs(parseArticleHtml(a.bodyHtml)), ...autoInsertedSlugs(a.bodyHtml, inBody)]);
  // "Bài liên quan" chỉ khi mọi bài trong danh sách cùng chủ đề với bài này; có bài khác chủ đề (API chọn vì chung sản phẩm hoặc từ khoá) thì gọi là "Bài khác". API trả 0 đến 3 bài.
  const relatedTitle = a.topic && a.related.length > 0 && a.related.every((r) => r.topic?.slug === a.topic?.slug) ? READER_COPY.relatedTitle : READER_COPY.moreTitle;
  return (
    <main className={`${PAGE_NARROW} pb-10 md:pt-6`}>
      <JsonLd data={articleJsonLd(a)} />
      <ListingBreadcrumb trail={articleCrumbs(a).map((c, i, all) => ({ label: c.name, ...(i < all.length - 1 ? { href: c.href } : {}) }))} />
      <ArticleViewTracker slug={a.slug} />
      <article>
        <PageHeader title={a.title} subtitle={dateLine(a)} parentHref={a.topic ? topicPath(a.topic.slug) : GUIDE_PATH} dense />
        <ArticleMetaPills topic={a.topic ?? null} minutes={articleReadingMinutes(a.bodyHtml)} />
        <Byline a={a} />
        <div className="flex flex-wrap items-center gap-x-4">
          <ArticleShare title={a.title} path={articlePath(a.slug)} />
          <ReadLaterButton slug={a.slug} title={a.title} />
        </div>
        <ArticleCommentCount slug={a.slug} />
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
        <ArticleToc headings={articleHeadings(a.bodyHtml)} />
        <ArticleBody html={a.bodyHtml} products={slotProducts} suggested={inBody} places={a.places} articleSlug={a.slug} />
        <ArticleFaq items={a.faq ?? []} />
        <ArticleSources items={a.sources ?? []} />
        <p
          data-testid="article-disclaimer"
          className="m-0 mt-8"
          style={{ fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-tertiary)' }}
        >
          {fillCopy('guide.disclaimer')}
        </p>
      </article>

      <ArticleComments slug={a.slug} />

      <section aria-label={shopTitle} className="mt-8" data-testid="article-products">
        {shopProducts.length > 0 ? (
          <>
            <SectionHeader title={shopTitle} as="h2" action={{ label: fillCopy('guide.seeProducts'), to: '/san-pham' }} />
            <ArticleProductsRail items={shopProducts} label={shopTitle} shelf="guide.products" articleSlug={a.slug} />
          </>
        ) : (
          <Link href="/san-pham" className="inline-flex min-h-11 items-center font-semibold underline" style={{ color: 'var(--color-text-link)' }}>
            {shopTitle}
          </Link>
        )}
      </section>

      <ArticleTetCombos links={tetCombos} />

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
