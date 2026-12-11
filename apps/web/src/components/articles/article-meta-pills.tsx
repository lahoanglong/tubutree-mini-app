import Link from 'next/link';
import { READER_COPY } from '@/lib/article-reader-copy';
import { topicPath } from '@/lib/articles';

/**
 * Hàng gọn dưới tiêu đề bài: pill chủ đề (liên kết về trang chủ đề, cao 44px) và thời lượng đọc. Thời lượng chỉ nằm ở đây, không lặp ở dòng ngày.
 * Dựng ở máy chủ; hàng tự xuống dòng nên không tràn ngang ở 360px.
 */
export function ArticleMetaPills({ topic, minutes }: { topic: { slug: string; name: string } | null; minutes: number }) {
  return (
    <div data-testid="article-meta" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      {topic && (
        <Link
          href={topicPath(topic.slug)}
          data-testid="article-topic-pill"
          className="tubu-press inline-flex min-h-11 max-w-full items-center rounded-full border px-4 text-sm font-medium"
          style={{ borderColor: 'var(--color-border-subtle)', background: 'var(--color-bg-surface)', color: 'var(--color-text-brand)' }}
        >
          <span className="truncate">{topic.name}</span>
        </Link>
      )}
      <span data-testid="article-reading-time" className="tabular-nums" style={{ fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-tertiary)' }}>
        {READER_COPY.minutes(minutes)}
      </span>
    </div>
  );
}
