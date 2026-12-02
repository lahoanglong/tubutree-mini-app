import Link from 'next/link';
import { SectionHeader } from '@/components/mini';
import { tetCopy, type TetComboLink } from '@/lib/article-tet-combos';

/**
 * Link nội bộ từ bài Tết tới các combo Tết đang bán, kèm một lối sang trang Bộ quà tặng ở đầu khối (không thêm nút nào khác). Dựng ở máy chủ, không có
 * mã chạy ở trình duyệt. Không có combo nào đang bán thì không vẽ gì: khối này là phần phụ của bài.
 */
export function ArticleTetCombos({ links, idPrefix = 'article-tet-combos' }: { links: readonly TetComboLink[]; idPrefix?: string }) {
  if (links.length === 0) return null;
  const titleId = `${idPrefix}-title`;
  return (
    <section aria-labelledby={titleId} className="mt-8" data-testid="article-tet-combos">
      <SectionHeader id={titleId} title={tetCopy('title')} as="h2" action={{ label: tetCopy('seeAll'), to: '/bo-qua-tang' }} />
      <ul role="list" className="m-0 flex flex-col" style={{ listStyle: 'none', padding: 0 }}>
        {links.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-3">
            <Link href={l.href} className="inline-flex min-h-11 min-w-0 items-center font-semibold underline" style={{ color: 'var(--color-text-link)', textUnderlineOffset: '0.15em' }}>
              {l.title}
            </Link>
            <span className="flex-none tabular-nums" style={{ fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-tertiary)' }}>
              {tetCopy('pct', { pct: l.pct })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
