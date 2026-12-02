import Link from 'next/link';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { SectionHeader } from '@/components/mini/section-header';
import { articleCover, articlePath, type ArticleSummary } from '@/lib/articles';
import { ArticleImage } from './article-image';

/** Số bài tối đa ở khối này; cùng con số với Mini App (`RelatedGuides`) và với API (`RELATED_ARTICLES`). */
export const RELATED_ARTICLES_MAX = 3;

/**
 * "Cẩm nang liên quan" ở trang sản phẩm: tối đa 3 bài đã đăng có gắn sản phẩm này, mỗi bài một dòng (ảnh nhỏ, tiêu đề 2 dòng). Khối phụ nên không có bài thì
 * không vẽ gì (không khối rỗng, không lời báo); không có nút nổi, cả dòng là một link như Mini App.
 */
export function RelatedArticles({ items }: { items: readonly ArticleSummary[] | undefined }) {
  const shown = (items ?? []).slice(0, RELATED_ARTICLES_MAX);
  if (shown.length === 0) return null;
  return (
    <section data-pdp-block="guides" aria-labelledby="pdp-guides-title" className="px-4 pt-3 md:mt-8 md:px-0 md:pt-0" data-testid="related-articles">
      <SectionHeader id="pdp-guides-title" title={fillCopy('guide.relatedGuides')} as="h2" />
      <ul role="list" className="m-0 list-none p-0">
        {shown.map((a) => {
          const cover = articleCover(a);
          return (
            <li key={a.slug}>
              <Link
                href={articlePath(a.slug)}
                className="flex min-h-14 items-center gap-3 py-2"
                style={{ borderBottom: '1px solid var(--color-border-subtle)' }}
              >
                {cover && (
                  <ArticleImage
                    src={cover}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="flex-none"
                    style={{ width: '3.5rem', height: '3.5rem', objectFit: 'cover', borderRadius: 'var(--radius-media)', background: 'var(--color-bg-media)' }}
                  />
                )}
                <span
                  style={{
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    fontSize: 'var(--type-body-sm-size)',
                    lineHeight: 'var(--type-body-sm-lh)',
                    fontWeight: 600,
                    color: 'var(--color-text-primary)',
                  }}
                >
                  {a.title}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
