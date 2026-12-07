import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { ProductQuestions } from '@tubutree/app-core/api/product-questions';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { Badge } from '@/components/mini/badge';
import { askProductHref, shownProductQuestions } from '@/lib/pdp-qa';
import { pdpBand, pdpSectionTitle } from './pdp-ui';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

const qaCopy = () => ({
  title: fillCopy('pdp.qa.title'),
  expert: fillCopy('pdp.qa.expert'),
  ask: fillWebCopy('pdp.qa.ask'),
  answers: (n: number) => fillCopy('pdp.qa.answers', { n }),
});

const BODY_SM = 'text-[length:var(--type-body-sm-size)] leading-[var(--type-body-sm-lh)]';
const CAPTION = 'text-[length:var(--type-caption-size)] leading-[var(--type-caption-lh)]';

/**
 * "Hỏi đáp" ở trang sản phẩm: tối đa 3 câu hỏi đã có trả lời (dựng từ bài Hỏi đáp của Cộng đồng có gắn món này), mỗi câu là MỘT liên kết mở bài đầy đủ (cả hàng bấm được như Mini App: tiêu đề, nhãn, câu trả lời
 * cắt 2 dòng bằng CSS, chữ đủ vẫn nằm trong HTML). Thành phần máy chủ, không thêm JS; không hiện tên người hỏi hay người trả lời,
 * chỉ nhãn "Chuyên gia Tubu" khi nhân viên trả lời. Cờ tắt, API bản cũ hay chưa câu nào có trả lời thì không vẽ gì (khối rỗng là khối thừa).
 * Một hành động chính duy nhất: "Đặt câu hỏi".
 */
export function PdpQa({ data, productSlug, productName }: { data: ProductQuestions | undefined; productSlug: string; productName: string }) {
  const items = shownProductQuestions(data);
  if (items.length === 0) return null;
  const PDP_QA_COPY = qaCopy();
  return (
    <section data-pdp-block="qa" data-section="pdp-qa" data-testid="pdp-qa" aria-labelledby="pdp-qa-title" className={`${pdpBand} min-w-0`}>
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h2 id="pdp-qa-title" className={`${pdpSectionTitle} min-w-0`}>
          {PDP_QA_COPY.title}
        </h2>
        <Link
          href={askProductHref(productSlug, productName)}
          data-testid="pdp-qa-ask"
          className={`${BODY_SM} inline-flex min-h-11 flex-none items-center gap-0.5 font-semibold text-[color:var(--color-text-brand)] underline-offset-2 hover:underline`}
        >
          {PDP_QA_COPY.ask}
          <ChevronRight aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
        </Link>
      </div>
      <ul role="list" className="m-0 list-none p-0">
        {items.map((q) => (
          <li key={q.id} data-testid="pdp-qa-item" className="border-t border-[var(--color-border-subtle)] first:border-t-0 first:[&>a]:pt-0">
            <Link href={`/cong-dong/${encodeURIComponent(q.id)}`} className="flex min-h-11 w-full flex-col items-start gap-1 py-3">
              <span className={`${BODY_SM} line-clamp-2 font-semibold text-[color:var(--color-text-primary)]`}>{q.title}</span>
              {q.answer.badge === 'EXPERT' && (
                <Badge tone="brand" size="sm">
                  {PDP_QA_COPY.expert}
                </Badge>
              )}
              <p className={`${CAPTION} m-0 line-clamp-2 text-[color:var(--color-text-secondary)]`}>{q.answer.body}</p>
              {q.answerCount > 1 && <span className={`${CAPTION} text-[color:var(--color-text-tertiary)]`}>{PDP_QA_COPY.answers(q.answerCount)}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
