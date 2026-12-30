'use client';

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
import { Button, Text } from '@/components/mini';
import { coreHttp } from '@/lib/core-http';

export interface FlowerProofCardProps {
  order: { code: string; status: string; fulfilment?: { kind: string } };
  className?: string;
}

/**
 * "Ảnh bó hoa của bạn" ở Chi tiết đơn: ảnh thật gian hàng Hoa chụp trước khi giao, kèm nút "Duyệt hoa" / "Muốn chỉnh". Cùng thẻ với Mini App
 * (`apps/miniapp/src/components/orders/flower-proof-card.tsx`), luật và chữ ở `packages/app-core/src/flower-proof.ts`. Chưa có ảnh thì không vẽ gì.
 */
export function FlowerProofCard({ order, className }: FlowerProofCardProps) {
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
      <section data-testid="flower-proof" className={className}>
        <Text variant="body-sm" tone="secondary" as="div">
          {FLOWER_PROOF_COPY.loadError}
        </Text>
        <div className="mt-2">
          <Button variant="secondary" loading={q.isFetching} onPress={() => void q.refetch()}>
            {FLOWER_PROOF_COPY.retry}
          </Button>
        </div>
      </section>
    );
  }
  if (!hasFlowerProof(data)) return null;
  const [latest, ...earlier] = data.proofs;
  const status = flowerProofStatusText(data);

  return (
    <section data-testid="flower-proof" aria-label={FLOWER_PROOF_COPY.title} className={className}>
      <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>
        {FLOWER_PROOF_COPY.title}
      </Text>
      {/* eslint-disable-next-line @next/next/no-img-element -- ảnh Cloudinary do gian hàng tải, kích thước chưa biết */}
      <img src={latest!.url} alt={FLOWER_PROOF_COPY.title} loading="lazy" onError={hideBrokenImage} className="mt-2 max-h-96 w-full rounded-card object-cover" />
      {latest!.note && (
        <div className="mt-1">
          <Text variant="caption" tone="secondary" as="div">
            {latest!.note}
          </Text>
        </div>
      )}
      {status === null && !editing && (
        <>
          <div className="mt-2">
            <Text variant="caption" tone="secondary" as="div">
              {FLOWER_PROOF_COPY.hint}
            </Text>
          </div>
          <div className="mt-2 flex gap-[var(--space-inline-sm)]">
            <Button loading={send.isPending} onPress={() => send.mutate({ proofId: latest!.id, decision: 'APPROVED' })}>
              {FLOWER_PROOF_COPY.approve}
            </Button>
            <Button variant="secondary" disabled={send.isPending} onPress={() => setEditing(true)}>
              {FLOWER_PROOF_COPY.change}
            </Button>
          </div>
        </>
      )}
      {status === null && editing && (
        <div className="mt-2">
          <label htmlFor={fieldId} className="text-sm font-semibold">
            {FLOWER_PROOF_COPY.feedbackLabel}
          </label>
          <textarea
            id={fieldId}
            value={text}
            maxLength={FLOWER_PROOF_FEEDBACK_MAX}
            rows={3}
            placeholder={FLOWER_PROOF_COPY.feedbackPlaceholder}
            onChange={(e) => setText(e.target.value)}
            className="mt-1 w-full rounded-card border border-stone-300 p-2 text-sm"
          />
          <div className="mt-2 flex gap-[var(--space-inline-sm)]">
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
          <div className="mt-2">
            <Text variant="body-sm" tone="secondary" as="div">
              {status}
            </Text>
          </div>
        )}
        {latest!.decision === 'CHANGE_REQUEST' && latest!.feedback && (
          <div className="mt-1">
            <Text variant="caption" tone="secondary" as="div">
              “{latest!.feedback}”
            </Text>
          </div>
        )}
        {send.isError && <p className="mt-1 text-xs text-danger-fg">{FLOWER_PROOF_COPY.error}</p>}
      </div>
      {earlier.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-stone-600">{FLOWER_PROOF_COPY.earlier} ({earlier.length})</summary>
          <div className="mt-1 flex gap-2 overflow-x-auto">
            {earlier.map((p) => (
              // eslint-disable-next-line @next/next/no-img-element -- như trên
              <img key={p.id} src={p.url} alt={FLOWER_PROOF_COPY.earlier} loading="lazy" onError={hideBrokenImage} className="h-20 w-20 flex-none rounded-card object-cover" />
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
