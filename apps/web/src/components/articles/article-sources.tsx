import { fillCopy } from '@tubutree/app-core/shop-copy';
import { SectionHeader } from '@/components/mini';
import type { ArticleSource } from '@/lib/articles';

const HTTP_URL = /^https?:\/\//i;

/**
 * Nguồn tham khảo cuối bài. Link ra ngoài nên `nofollow` (bài không bảo đảm nội dung trang khác, không chuyển điểm cho họ) và `noopener`; mở tab mới để khách không rời bài.
 * API chỉ lưu link http(s), nhưng đây vẫn lọc lại: dữ liệu sửa tay trong DB không được thành link `javascript:`. Không có nguồn nào hợp lệ thì không vẽ gì.
 */
export function ArticleSources({ items, idPrefix = 'article-sources' }: { items: readonly ArticleSource[]; idPrefix?: string }) {
  const sources = items.filter((s) => s.label.trim() !== '' && HTTP_URL.test(s.url));
  if (sources.length === 0) return null;
  const titleId = `${idPrefix}-title`;
  return (
    <section aria-labelledby={titleId} className="mt-8" data-testid="article-sources">
      <SectionHeader id={titleId} title={fillCopy('guide.sourcesTitle')} as="h2" />
      <ol className="m-0 flex flex-col" style={{ paddingInlineStart: 'var(--space-inline-lg)', gap: 'var(--space-stack-xs)' }}>
        {sources.map((s, i) => (
          <li key={`${i}-${s.url}`} style={{ fontSize: 'var(--type-body-sm-size)', lineHeight: 'var(--type-body-sm-lh)', overflowWrap: 'anywhere' }}>
            <a
              href={s.url}
              target="_blank"
              rel="nofollow noopener"
              className="tubu-hit-44 inline-flex min-h-8 items-center"
              style={{ color: 'var(--color-text-link)', textDecoration: 'underline', textUnderlineOffset: '0.15em' }}
            >
              {s.label}
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}
