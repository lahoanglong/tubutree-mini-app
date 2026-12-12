import Link from 'next/link';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { commentCountLabel } from '@/lib/article-comments';
import { articleCover, articlePath, type ArticleSummary } from '@/lib/articles';
import { formatDate } from '@/lib/format-date';
import { ArticleImage } from './article-image';

/** Kích thước gốc ảnh bìa bài (16:9); `height: auto` + aspect-ratio giữ khung, thuộc tính chỉ để trình duyệt biết tỉ lệ trước khi ảnh về. */
const COVER_W = 1200;
const COVER_H = 675;

const CLAMP = (lines: number) => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden' });

/**
 * Thẻ một bài Cẩm nang: ảnh 16:9, tiêu đề (2 dòng), mô tả ngắn (2 dòng, ẩn ở bản gọn), ngày đăng. Cả thẻ là một link.
 * `compact`: thẻ "Bài khác" cuối trang bài (ảnh nhỏ bên trái, không mô tả) để khối cuối không dài.
 */
export function ArticleCard({ article: a, compact = false, featured = false, priority = false, commentCount = 0 }: { article: ArticleSummary; compact?: boolean; featured?: boolean; priority?: boolean; commentCount?: number }) {
  const cover = articleCover(a);
  const date = fillCopy('guide.published', { date: formatDate(a.publishedAt) });
  const image = cover ? (
    <ArticleImage
      src={cover}
      alt=""
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : undefined}
      decoding="async"
      width={COVER_W}
      height={COVER_H}
      style={{ display: 'block', width: '100%', height: 'auto', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 'var(--radius-media)', background: 'var(--color-bg-media)' }}
    />
  ) : (
    <div aria-hidden="true" style={{ width: '100%', aspectRatio: '16 / 9', borderRadius: 'var(--radius-media)', background: 'var(--color-bg-cover)' }} />
  );
  return (
    <Link
      href={articlePath(a.slug)}
      data-testid="article-card"
      data-featured={featured ? '' : undefined}
      className={`group flex min-h-11 rounded-card ${compact ? 'flex-row items-start gap-3' : featured ? 'flex-col gap-3 md:flex-row md:items-center md:gap-6' : 'flex-col gap-2'}`}
    >
      <div className={compact ? 'w-1/3 flex-none' : featured ? 'w-full md:w-3/5 md:flex-none' : 'w-full'}>{image}</div>
      <div className="flex min-w-0 flex-col gap-1">
        {!compact && a.topic?.name && (
          <span
            data-testid="article-card-topic"
            className="self-start rounded-full px-2.5 py-0.5 font-semibold"
            style={{ fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-brand)', background: 'var(--color-bg-cover)' }}
          >
            {a.topic.name}
          </span>
        )}
        <h3
          className="group-hover:underline"
          style={{ ...CLAMP(2), margin: 0, fontFamily: 'var(--font-ui)', fontSize: 'var(--type-title-sm-size)', lineHeight: 'var(--type-title-sm-lh)', fontWeight: 700, color: 'var(--color-text-primary)' }}
        >
          {a.title}
        </h3>
        {!compact && (
          <p style={{ ...CLAMP(featured ? 3 : 2), margin: 0, fontSize: 'var(--type-body-sm-size)', lineHeight: 'var(--type-body-sm-lh)', color: 'var(--color-text-secondary)' }}>{a.description}</p>
        )}
        <p style={{ margin: 0, fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-tertiary)' }}>
          <time dateTime={a.publishedAt}>{date}</time>
          {commentCount > 0 && <span data-testid="article-card-comments">{` · ${commentCountLabel(commentCount)}`}</span>}
        </p>
      </div>
    </Link>
  );
}

/** Lưới thẻ bài: 1 cột ở điện thoại, 2 cột từ md, 3 cột từ lg. */
export const ARTICLE_GRID = 'grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3';
