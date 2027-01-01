import type { ReviewAiSummary as Summary } from '@tubutree/app-core/commerce/review-filter';
import { fillCopy } from '@tubutree/app-core/shop-copy';

/** Khối tóm tắt ở đầu mục Đánh giá: ý khách khen, chê, kèm số đánh giá AI đã đọc. Bản Mini cùng tên. */
export function ReviewAiSummary({ summary }: { summary: Summary | undefined }) {
  if (!summary) return null;
  const rows = [
    ...summary.praise.map((text) => ({ label: fillCopy('review.ai.praise'), text, bad: false })),
    ...summary.complaint.map((text) => ({ label: fillCopy('review.ai.complaint'), text, bad: true })),
  ];
  if (rows.length === 0) return null;
  return (
    <div data-testid="review-ai-summary" className="tubu-review-ai">
      <ul className="tubu-review-ai-list">
        {rows.map((r) => (
          <li key={r.text}>
            <span className={r.bad ? 'tubu-review-ai-tag tubu-review-ai-tag-bad' : 'tubu-review-ai-tag'}>{r.label}</span>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      <p className="tubu-review-ai-basis">{fillCopy('review.ai.basis', { n: summary.basedOn })}</p>
    </div>
  );
}
