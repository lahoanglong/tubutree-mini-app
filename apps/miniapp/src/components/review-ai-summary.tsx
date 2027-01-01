import type { ReviewAiSummary as Summary } from '@tubutree/app-core/commerce/review-filter';
import { fillCopy } from '@tubutree/app-core/shop-copy';

/** Khối tóm tắt ở đầu mục Đánh giá: ý khách khen, chê, kèm số đánh giá AI đã đọc. Bản Mini cùng tên. */
export function ReviewAiSummary({ summary }: { summary: Summary | undefined }) {
  if (!summary) return null;
  const rows = [
    { label: fillCopy('review.ai.praise'), texts: summary.praise, bad: false },
    { label: fillCopy('review.ai.complaint'), texts: summary.complaint, bad: true },
  ].filter((r) => r.texts.length > 0);
  if (rows.length === 0) return null;
  return (
    <div data-testid="review-ai-summary" className="tubu-review-ai">
      <ul className="tubu-review-ai-list">
        {rows.map((r) => (
          <li key={r.label}>
            <span className={r.bad ? 'tubu-review-ai-tag tubu-review-ai-tag-bad' : 'tubu-review-ai-tag'}>{r.label}</span>
            <span>{r.texts.join(' · ')}</span>
          </li>
        ))}
      </ul>
      <p className="tubu-review-ai-basis">{fillCopy('review.ai.basis', { n: summary.basedOn })}</p>
    </div>
  );
}
