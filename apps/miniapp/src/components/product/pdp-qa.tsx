import type { CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'zmp-ui';
import { PRODUCT_QA_LIMIT, productQaVisible, productQuestionsQuery } from '@tubutree/app-core/api/product-questions';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { coreHttp } from '../../services/core-http';
import { haptic } from '../../utils/haptic';
import { Badge } from '../ui/badge';
import { SectionTitle } from '../ui/section-title';
import { Text } from '../ui/text';

const STALE_MS = 5 * 60_000;

const CLAMP_2: CSSProperties = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' };
const ROW: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 'var(--space-stack-xs)',
  width: '100%',
  boxSizing: 'border-box',
  padding: 'var(--space-stack-sm) 0',
  border: 'none',
  borderTop: '1px solid var(--color-border-subtle)',
  background: 'transparent',
  textAlign: 'left',
  fontFamily: 'inherit',
  cursor: 'pointer',
};

/**
 * "Hỏi đáp" của trang sản phẩm: tối đa 3 câu hỏi đã có trả lời (`GET /products/:slug/questions`), chạm một câu mở bài đó trong Cộng đồng.
 * Cờ `catalog.qa_enabled` tắt, API bản cũ, lỗi hay chưa câu nào có trả lời thì không vẽ gì (không giữ chỗ). Không có tên người hỏi:
 * máy chủ không trả và khối cũng không đoán.
 */
export function PdpQa({ slug }: { slug: string }) {
  const navigate = useNavigate();
  const { data } = useQuery({ ...productQuestionsQuery(coreHttp, slug), retry: false, staleTime: STALE_MS });
  if (!productQaVisible(data)) return null;
  const title = fillCopy('pdp.qa.title');

  return (
    <section
      data-pdp-block="qa"
      aria-label={title}
      style={{ marginTop: 'var(--space-stack-sm)', padding: 'var(--space-inset-page)', background: 'var(--color-bg-surface)' }}
    >
      <SectionTitle block>{title}</SectionTitle>
      <div style={{ marginTop: 'var(--space-stack-xs)' }}>
        {data.items.slice(0, PRODUCT_QA_LIMIT).map((q) => (
          <button
            key={q.id}
            type="button"
            className="tubu-press tubu-hit-44"
            data-testid="pdp-qa-item"
            onClick={() => {
              haptic('light');
              navigate(`/feed/${q.id}`);
            }}
            style={ROW}
          >
            <Text variant="body-sm" as="span" style={{ ...CLAMP_2, fontWeight: 600 }}>
              {q.title}
            </Text>
            {q.answer.badge === 'EXPERT' && (
              <Badge tone="brand" size="sm">
                {fillCopy('pdp.qa.expert')}
              </Badge>
            )}
            <Text variant="caption" tone="secondary" as="span" style={CLAMP_2}>
              {q.answer.body}
            </Text>
            {q.answerCount > 1 && (
              <Text variant="caption" tone="tertiary" as="span">
                {fillCopy('pdp.qa.answers', { n: q.answerCount })}
              </Text>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}
