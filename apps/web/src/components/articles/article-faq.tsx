import { ChevronDown } from 'lucide-react';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { SectionHeader } from '@/components/mini';
import { JsonLd } from '@/components/seo/json-ld';
import type { ArticleFaq as ArticleFaqItem } from '@/lib/articles';
import { faqPageJsonLd } from '@/lib/page-seo';

const QUESTION: React.CSSProperties = {
  fontSize: 'var(--type-body-sm-size)',
  lineHeight: 'var(--type-body-sm-lh)',
  fontWeight: 600,
  color: 'var(--color-text-primary)',
};
const ANSWER: React.CSSProperties = {
  margin: 0,
  padding: 'var(--space-inline-md) 0',
  fontSize: 'var(--type-body-sm-size)',
  lineHeight: 'var(--type-body-sm-lh)',
  color: 'var(--color-text-secondary)',
};

/**
 * Câu hỏi thường gặp cuối bài: mỗi câu một `<details>` (mở được khi chưa chạy JS, trình duyệt cũ vẫn đọc được trả lời), mở một câu thì câu khác đóng như Mini App.
 * Dữ liệu có cấu trúc FAQPage đi cùng, dựng từ đúng mảng đang vẽ nên không khai câu nào khách không đọc được. Không có câu hỏi thì không vẽ gì.
 */
export function ArticleFaq({ items, idPrefix = 'article-faq' }: { items: readonly ArticleFaqItem[]; idPrefix?: string }) {
  if (items.length === 0) return null;
  const titleId = `${idPrefix}-title`;
  return (
    <section aria-labelledby={titleId} className="mt-8" data-testid="article-faq">
      <SectionHeader id={titleId} title={fillCopy('guide.faqTitle')} as="h2" />
      <div>
        {items.map((item, i) => (
          <details key={`${i}-${item.q}`} name={idPrefix} className="group" style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden">
              <span style={QUESTION}>{item.q}</span>
              <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" className="flex-none transition-transform group-open:rotate-180" style={{ color: 'var(--color-text-tertiary)' }} />
            </summary>
            <p style={ANSWER}>{item.a}</p>
          </details>
        ))}
      </div>
      <JsonLd data={faqPageJsonLd(items)} />
    </section>
  );
}
