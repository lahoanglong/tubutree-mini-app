import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FLOWER_PROOF_COPY,
  FLOWER_PROOF_FEEDBACK_MAX,
  fetchOrderFlowerProof,
  flowerProofStatusText,
  hasFlowerProof,
  isValidFlowerFeedback,
  orderFlowerProofKey,
  submitFlowerProofFeedback,
  wantsFlowerProof,
  type FlowerProofDecision,
} from '@tubutree/app-core/flower-proof';
import { hideBrokenImage } from '@tubutree/app-core/image-fallback';
import { Box } from '../ui/box';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { coreHttp } from '../../services/core-http';
import { haptic } from '../../utils/haptic';
import '../../css/flower-proof.css';

export interface FlowerProofCardProps {
  order: { code: string; status: string; fulfilment?: { kind: string } };
}

/**
 * "Ảnh bó hoa của bạn" ở Chi tiết đơn: ảnh thật gian hàng Hoa chụp trước khi giao, kèm nút "Duyệt hoa" / "Muốn chỉnh". Cùng thẻ với web
 * (`apps/web/src/components/orders/flower-proof-card.tsx`), luật và chữ ở `packages/app-core/src/flower-proof.ts`. Chưa có ảnh thì không vẽ gì.
 */
export function FlowerProofCard({ order }: FlowerProofCardProps) {
  const qc = useQueryClient();
  const key = orderFlowerProofKey(order.code);
  const fieldId = useId();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const q = useQuery({
    queryKey: key,
    queryFn: () => fetchOrderFlowerProof(coreHttp, order.code),
    enabled: wantsFlowerProof(order),
    retry: false,
    staleTime: 30_000,
  });
  const send = useMutation({
    mutationFn: (v: { proofId: string; decision: FlowerProofDecision; feedback?: string }) => submitFlowerProofFeedback(coreHttp, order.code, v.proofId, v.decision, v.feedback),
    // Ảnh mới về hay hoa đã đi (409): đọc lại để thẻ hiện ảnh mới nhất và bỏ nút không còn dùng được.
    onError: () => void qc.invalidateQueries({ queryKey: key }),
    onSuccess: (data) => {
      qc.setQueryData(key, data);
      setEditing(false);
      setText('');
    },
  });
  const data = q.data;
  if (q.isError && !data && (q.error as { status?: number }).status !== 404) {
    return (
      <Box p={4} mt={2} data-testid="flower-proof" style={{ background: 'var(--color-bg-surface)' }}>
        <Text variant="body-sm" tone="secondary" as="div">
          {FLOWER_PROOF_COPY.loadError}
        </Text>
        <div className="tubu-flower-proof__row">
          <Button variant="secondary" loading={q.isFetching} onPress={() => void q.refetch()}>
            {FLOWER_PROOF_COPY.retry}
          </Button>
        </div>
      </Box>
    );
  }
  if (!hasFlowerProof(data)) return null;
  const [latest, ...earlier] = data.proofs;
  const status = flowerProofStatusText(data);

  return (
    <Box p={4} mt={2} data-testid="flower-proof" style={{ background: 'var(--color-bg-surface)' }}>
      <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>
        {FLOWER_PROOF_COPY.title}
      </Text>
      <img className="tubu-flower-proof__img" src={latest!.url} alt={FLOWER_PROOF_COPY.title} loading="lazy" onError={hideBrokenImage} />
      {latest!.note && (
        <div className="tubu-flower-proof__tight">
          <Text variant="caption" tone="secondary" as="div">
            {latest!.note}
          </Text>
        </div>
      )}
      {status === null && !editing && (
        <>
          <div className="tubu-flower-proof__gap">
            <Text variant="caption" tone="secondary" as="div">
              {FLOWER_PROOF_COPY.hint}
            </Text>
          </div>
          <div className="tubu-flower-proof__row">
            <Button
              loading={send.isPending}
              onPress={() => {
                haptic('light');
                send.mutate({ proofId: latest!.id, decision: 'APPROVED' });
              }}
            >
              {FLOWER_PROOF_COPY.approve}
            </Button>
            <Button variant="secondary" disabled={send.isPending} onPress={() => setEditing(true)}>
              {FLOWER_PROOF_COPY.change}
            </Button>
          </div>
        </>
      )}
      {status === null && editing && (
        <div className="tubu-flower-proof__gap">
          <label htmlFor={fieldId} className="tubu-flower-proof__label">
            {FLOWER_PROOF_COPY.feedbackLabel}
          </label>
          <textarea
            id={fieldId}
            className="tubu-flower-proof__field"
            value={text}
            maxLength={FLOWER_PROOF_FEEDBACK_MAX}
            rows={3}
            placeholder={FLOWER_PROOF_COPY.feedbackPlaceholder}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="tubu-flower-proof__row">
            <Button loading={send.isPending} disabled={!isValidFlowerFeedback(text)} onPress={() => send.mutate({ proofId: latest!.id, decision: 'CHANGE_REQUEST', feedback: text })}>
              {FLOWER_PROOF_COPY.send}
            </Button>
            <Button variant="secondary" disabled={send.isPending} onPress={() => setEditing(false)}>
              {FLOWER_PROOF_COPY.cancel}
            </Button>
          </div>
        </div>
      )}
      <div role="status" aria-live="polite">
        {status && (
          <div className="tubu-flower-proof__gap">
            <Text variant="body-sm" tone="secondary" as="div">
              {status}
            </Text>
          </div>
        )}
        {latest!.decision === 'CHANGE_REQUEST' && latest!.feedback && (
          <div className="tubu-flower-proof__tight">
            <Text variant="caption" tone="secondary" as="div">
              “{latest!.feedback}”
            </Text>
          </div>
        )}
        {send.isError && <p className="tubu-flower-proof__error">{FLOWER_PROOF_COPY.error}</p>}
      </div>
      {earlier.length > 0 && (
        <details className="tubu-flower-proof__gap">
          <summary className="tubu-flower-proof__summary">
            {FLOWER_PROOF_COPY.earlier} ({earlier.length})
          </summary>
          <div className="tubu-flower-proof__thumbs">
            {earlier.map((p) => (
              <img key={p.id} className="tubu-flower-proof__thumb" src={p.url} alt={FLOWER_PROOF_COPY.earlier} loading="lazy" onError={hideBrokenImage} />
            ))}
          </div>
        </details>
      )}
    </Box>
  );
}
