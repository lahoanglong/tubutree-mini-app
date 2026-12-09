import Link from 'next/link';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { topicPath, type ArticleTopicSummary } from '@/lib/articles';

const PILL = 'tubu-press inline-flex min-h-11 flex-none items-center gap-1.5 rounded-full border px-4 text-sm font-medium whitespace-nowrap';

/**
 * Hàng pill chủ đề đầu trang Cẩm nang (kiểu tạp chí sáng gọn): "Tất cả" đang chọn rồi từng chủ đề đã có bài kèm số bài, vuốt ngang ở điện thoại. Mỗi pill là một liên kết tới trang chủ đề
 * (chỉ mục SEO giữ nguyên, không lọc bằng JS). Không còn chủ đề nào có bài thì không vẽ gì.
 */
export function TopicPills({ topics }: { topics: readonly ArticleTopicSummary[] }) {
  const shown = topics.filter((t) => t.articleCount > 0);
  if (shown.length === 0) return null;
  return (
    <nav aria-label="Chủ đề Cẩm nang" data-testid="guide-topics">
      <ul role="list" className="m-0 flex list-none snap-x gap-2 overflow-x-auto p-0 pb-1 [scrollbar-width:none]">
        <li className="flex-none snap-start">
          <span aria-current="page" className={`${PILL} border-[var(--color-text-brand)] bg-[var(--color-text-brand)] text-white`}>
            {fillWebCopy('guide.pillAll')}
          </span>
        </li>
        {shown.map((t) => (
          <li key={t.slug} className="flex-none snap-start">
            <Link href={topicPath(t.slug)} data-testid="guide-topic-pill" className={`${PILL} border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-[color:var(--color-text-primary)]`}>
              {t.name}
              <span className="text-caption tabular-nums text-[color:var(--color-text-tertiary)]">{t.articleCount}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
