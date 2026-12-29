import type { ReactNode } from 'react';
import Link from 'next/link';
import { parseArticleHtml } from '@tubutree/shared-types';
import { articleShopProducts } from '@tubutree/app-core/api/articles';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { productTokenSlugs } from '@tubutree/app-core/content/article-product-tokens';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { SectionHeader } from '@/components/mini';
import { articleHeadings, articleReadingMinutes } from '@/lib/article-reader';
import { articleCover, type ArticleDetail } from '@/lib/articles';
import { formatDate } from '@/lib/format-date';
import { ArticleBody, autoInsertedSlugs } from './article-body';
import { ArticleFaq } from './article-faq';
import { ArticleImage } from './article-image';
import { ArticleMetaPills } from './article-meta-pills';
import { ArticleProductsRail } from './article-products-rail';
import { ArticleSources } from './article-sources';
import { ArticleToc } from './article-toc';

export const articleDateLine = (a: Pick<ArticleDetail, 'publishedAt' | 'updatedAt'>): string => {
  const published = formatDate(a.publishedAt);
  const updated = formatDate(a.updatedAt);
  const parts = [fillCopy('guide.published', { date: published })];
  // Cùng ngày thì không lặp "Cập nhật" (bài mới đăng chưa sửa).
  if (updated !== published && new Date(a.updatedAt).getTime() > new Date(a.publishedAt).getTime()) parts.push(fillCopy('guide.updated', { date: updated }));
  return parts.join(' · ');
};

/** Tên bài và dòng ngày trong thân bài: trang khách và bản xem trước cùng cỡ chữ, để người viết thấy đúng số dòng khách thấy. */
export function ArticleTitle({ article: a }: { article: ArticleDetail }) {
  return (
    <>
      <h1 className="mb-0 mt-3 font-display text-[length:var(--type-title-lg-size)] font-semibold leading-[var(--type-title-lg-lh)] text-stone-900 md:mt-0 md:text-2xl">{a.title}</h1>
      <p className="m-0 text-xs tabular-nums text-stone-600">{articleDateLine(a)}</p>
    </>
  );
}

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

/**
 * Khung một bài Cẩm nang, dùng chung cho trang khách và bản xem trước ở quản trị để hai nơi không lệch nhau. `header` do nơi dùng đưa vào: trang khách dùng
 * `PageHeader` (tràn mép, kèm nút lùi), bản xem trước nằm trong form nên chỉ vẽ tiêu đề. `measured` tắt thì không đo lượt bấm sản phẩm.
 */
export function ArticleView({
  article: a,
  header,
  tools,
  slotProducts,
  measured = true,
}: {
  article: ArticleDetail;
  header: ReactNode;
  tools?: ReactNode;
  slotProducts: ReadonlyMap<string, ProductCard>;
  measured?: boolean;
}) {
  const cover = articleCover(a);
  return (
    <article>
      {header}
      <ArticleMetaPills topic={a.topic ?? null} minutes={articleReadingMinutes(a.bodyHtml)} />
      <Byline a={a} />
      {tools}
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
      {/* Món tự chèn giữa bài chỉ lấy loại còn hàng; khối cuối bài không lặp lại chúng. */}
      <ArticleBody html={a.bodyHtml} products={slotProducts} suggested={articleShopProducts(a.products)} places={a.places} articleSlug={measured ? a.slug : undefined} />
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
  );
}

/** Kệ món cuối bài: món biên tập gắn, hoặc món máy chủ gợi ý khi bài chưa gắn món nào; bỏ món đã có thẻ giữa bài. */
export function ArticleShop({ article: a }: { article: ArticleDetail }) {
  // Món do máy chủ gợi ý theo từ khoá (biên tập chưa gắn) không được gọi là "Mua chính hãng" như món biên tập chọn.
  const isSuggested = a.products.length === 0 && (a.suggestedProducts?.length ?? 0) > 0;
  const title = isSuggested ? fillCopy('guide.suggestedTitle') : fillCopy('guide.shopTitle');
  const items = articleShopProducts(isSuggested ? (a.suggestedProducts ?? []) : a.products, [
    ...productTokenSlugs(parseArticleHtml(a.bodyHtml)),
    ...autoInsertedSlugs(a.bodyHtml, articleShopProducts(a.products)),
  ]);
  return (
    <section aria-label={title} className="mt-8" data-testid="article-products">
      {items.length > 0 ? (
        <>
          <SectionHeader title={title} as="h2" action={{ label: fillCopy('guide.seeProducts'), to: '/san-pham' }} />
          <ArticleProductsRail items={items} label={title} shelf="guide.products" articleSlug={a.slug} />
        </>
      ) : (
        <Link href="/san-pham" className="inline-flex min-h-11 items-center font-semibold underline" style={{ color: 'var(--color-text-link)' }}>
          {title}
        </Link>
      )}
    </section>
  );
}
