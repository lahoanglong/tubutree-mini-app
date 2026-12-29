import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { parseArticleHtml } from '@tubutree/shared-types';
import { fetchProductsBySlugs, type ProductCard } from '@tubutree/app-core/api/catalog';
import { productTokenSlugs } from '@tubutree/app-core/content/article-product-tokens';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ArticleShare } from '@/components/articles/article-share';
import { ReadLaterButton } from '@/components/articles/read-later-button';
import { ArticleCommentCount } from '@/components/articles/article-comment-count';
import { ArticleComments } from '@/components/articles/article-comments';
import { ArticleCard } from '@/components/articles/article-card';
import { ArticleShop, ArticleView, articleDateLine } from '@/components/articles/article-view';
import { ArticleViewTracker } from '@/components/articles/article-view-tracker';
import { ArticleTetCombos } from '@/components/articles/article-tet-combos';
import { ListingBreadcrumb } from '@/components/layouts/listing-layout';
import { SectionHeader } from '@/components/mini';
import { JsonLd } from '@/components/seo/json-ld';
import { PageHeader } from '@/components/ui/page-header';
import { loadTetComboLinks, loadTetPageOpen } from '@/lib/article-tet-combos';
import { READER_COPY } from '@/lib/article-reader-copy';
import { articleCrumbs, articleJsonLd, articleMetadata, articlePath, fetchArticle, GUIDE_PATH, topicPath, type ArticleDetail } from '@/lib/articles';
import { ApiNotFoundError, createServerHttp } from '@/lib/core-http-server';
import { PAGE_NARROW } from '@/lib/page-frame';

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

export default async function GuideArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const a = await loadArticle(slug);
  if (!a) notFound();
  // Slug cũ thường đã 301 ở middleware; lối này đỡ lúc middleware chưa kịp có bảng mới. Dùng 307 vì trình duyệt nhớ 308 vô hạn, mà gộp bài còn hoàn tác được.
  if (a.slug !== slug) redirect(articlePath(a.slug));
  // Các lần tải độc lập chạy song song. Combo Tết và cờ trang Tết chỉ đọc ở bài Tết và không bao giờ ném.
  const http = createServerHttp({ revalidate });
  const [slotProducts, tetCombos, tetOpen] = await Promise.all([loadSlotProducts(a), loadTetComboLinks(http, a.slug), loadTetPageOpen(http, a.slug)]);
  // "Bài liên quan" chỉ khi mọi bài trong danh sách cùng chủ đề với bài này; có bài khác chủ đề (API chọn vì chung sản phẩm hoặc từ khoá) thì gọi là "Bài khác". API trả 0 đến 3 bài.
  const relatedTitle = a.topic && a.related.length > 0 && a.related.every((r) => r.topic?.slug === a.topic?.slug) ? READER_COPY.relatedTitle : READER_COPY.moreTitle;
  return (
    <main className={`${PAGE_NARROW} pb-10 md:pt-6`}>
      <JsonLd data={articleJsonLd(a)} />
      <ListingBreadcrumb trail={articleCrumbs(a).map((c, i, all) => ({ label: c.name, ...(i < all.length - 1 ? { href: c.href } : {}) }))} />
      <ArticleViewTracker slug={a.slug} />
      <ArticleView
        article={a}
        slotProducts={slotProducts}
        header={
          <>
            <PageHeader title={fillCopy('guide.title')} titleAs="p" parentHref={a.topic ? topicPath(a.topic.slug) : GUIDE_PATH} className="md:hidden" />
            <h1 className="mb-0 mt-3 font-display text-[length:var(--type-title-lg-size)] font-semibold leading-[var(--type-title-lg-lh)] text-stone-900 md:mt-0 md:text-2xl">{a.title}</h1>
            <p className="m-0 text-xs tabular-nums text-stone-600">{articleDateLine(a)}</p>
          </>
        }
        tools={
          <>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <ArticleShare title={a.title} path={articlePath(a.slug)} />
              <ReadLaterButton slug={a.slug} title={a.title} />
            </div>
            <ArticleCommentCount slug={a.slug} />
          </>
        }
      />

      <ArticleComments slug={a.slug} />

      <ArticleShop article={a} />

      <ArticleTetCombos links={tetCombos} tetOpen={tetOpen} />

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
