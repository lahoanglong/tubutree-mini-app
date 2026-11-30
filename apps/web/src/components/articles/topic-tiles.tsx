import Link from 'next/link';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { SectionHeader } from '@/components/mini';
import { topicPath, type ArticleTopicSummary } from '@/lib/articles';

/**
 * Dải chủ đề đầu trang Cẩm nang: lưới 2 cột như Mini App (mỗi ô: tên tối đa 2 dòng và số bài), 3 cột từ md, 5 cột từ lg. Chỉ chủ đề đã có bài đăng (chủ đề rỗng không có
 * trang đáng vào); không còn chủ đề nào thì không vẽ gì, danh sách bài bên dưới vẫn đủ dùng.
 */
export function TopicTiles({ topics }: { topics: readonly ArticleTopicSummary[] }) {
  const shown = topics.filter((t) => t.articleCount > 0);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="guide-topics-title" data-testid="guide-topics">
      <SectionHeader id="guide-topics-title" title={fillCopy('guide.topicsTitle')} as="h2" />
      <ul role="list" className="m-0 grid list-none grid-cols-2 p-0 md:grid-cols-3 lg:grid-cols-5" style={{ gap: 'var(--space-inline-sm)' }}>
        {shown.map((t) => (
          <li key={t.slug}>
            <Link
              href={topicPath(t.slug)}
              data-testid="guide-topic-tile"
              className="flex min-h-14 w-full flex-col justify-center"
              style={{
                gap: 'var(--space-stack-xs)',
                padding: 'var(--space-inline-md)',
                border: '1px solid var(--color-border-subtle)',
                borderRadius: 'var(--radius-card)',
                background: 'var(--color-bg-surface)',
              }}
            >
              <span
                style={{
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  fontSize: 'var(--type-label-size)',
                  lineHeight: 'var(--type-label-lh)',
                  fontWeight: 600,
                  color: 'var(--color-text-primary)',
                }}
              >
                {t.name}
              </span>
              <span style={{ fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-tertiary)', fontVariantNumeric: 'tabular-nums' }}>
                {fillCopy('guide.topicCount', { n: t.articleCount })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
