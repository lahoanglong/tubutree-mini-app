'use client';

import Link from 'next/link';
import { useScrollHints } from '@/components/mini/use-scroll-hints';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { topicPath, type ArticleTopicSummary } from '@/lib/articles';
import { VIDEO_PATH } from '@/lib/clips';

const PILL = 'tubu-press inline-flex min-h-11 flex-none items-center gap-1.5 rounded-full border px-4 text-sm font-medium whitespace-nowrap';

const PILL_LINK = `${PILL} border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-[color:var(--color-text-primary)]`;

/**
 * Hàng pill đầu trang Cẩm nang: "Bài mới" đang chọn (tên của danh sách bên dưới), "Video" khi có video đang đăng, rồi từng chủ đề đã có bài kèm số bài, vuốt ngang ở điện thoại.
 * Mỗi pill là một liên kết (chỉ mục SEO giữ nguyên, không lọc bằng JS). Không có chủ đề lẫn video thì không vẽ gì.
 */
export function TopicPills({ topics, hasVideo }: { topics: readonly ArticleTopicSummary[]; hasVideo: boolean }) {
  const shown = topics.filter((t) => t.articleCount > 0);
  const hints = useScrollHints<HTMLUListElement>();
  if (shown.length === 0 && !hasVideo) return null;
  return (
    <nav aria-label="Chủ đề Cẩm nang" data-testid="guide-topics">
      <ul {...hints} role="list" className="tubu-scroll-fade m-0 flex list-none snap-x gap-2 overflow-x-auto p-0 pb-1 [scrollbar-width:none] lg:flex-wrap lg:overflow-visible">
        <li className="flex-none snap-start">
          <span aria-current="page" className={`${PILL} border-[var(--color-text-brand)] bg-[var(--color-text-brand)] text-white`}>
            {fillCopy('guide.latestTitle')}
          </span>
        </li>
        {hasVideo && (
          <li className="flex-none snap-start">
            <Link href={VIDEO_PATH} data-testid="guide-video-pill" className={PILL_LINK}>
              {fillWebCopy('guide.pillVideo')}
            </Link>
          </li>
        )}
        {shown.map((t) => (
          <li key={t.slug} className="flex-none snap-start">
            <Link href={topicPath(t.slug)} data-testid="guide-topic-pill" className={PILL_LINK}>
              {t.name}
              <span className="text-caption tabular-nums text-[color:var(--color-text-tertiary)]">{t.articleCount}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
