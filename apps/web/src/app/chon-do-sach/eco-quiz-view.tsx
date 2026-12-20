'use client';

import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ECO_QUIZ_QUESTIONS, ecoHomeQuizQuery, ecoQuizAnswer, ecoQuizDone, ecoQuizKey, ecoQuizLines, ecoQuizShown, type EcoQuizAnswers, type EcoQuizQuestion } from '@tubutree/app-core/commerce/eco-home-quiz';
import { frequentlyBoughtLines, frequentlyBoughtSummary } from '@tubutree/app-core/commerce/frequently-bought';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { EmptyState } from '@/components/empty-state';
import { Chip, FrequentlyBoughtTogether, Skeleton, Text } from '@/components/mini';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { playCartFeedback } from '@/lib/cart-feedback';
import { coreHttp } from '@/lib/core-http';
import { useBundleAdd, withSlugs } from '@/lib/use-bundle-add';
import { useRunningFlash } from '@/lib/use-flash-sales';
import { usePublicConfig } from '@/lib/use-public-config';

const QUIZ_ID = 'eco-quiz';

/** Một câu có/không: nhãn bên trái, hai chip bên phải (cùng `QuizQuestion` của Mini App). Chạm chip kia để đổi câu trả lời. */
function QuizQuestion({ q, value, onPick }: { q: EcoQuizQuestion; value: boolean | undefined; onPick: (yes: boolean) => void }) {
  const label = fillCopy(`ecoQuiz.q.${q}`);
  return (
    <div role="group" aria-label={label} data-testid={`eco-quiz-q-${q}`} className="flex items-center justify-between gap-2">
      <Text variant="body-md" as="span">
        {label}
      </Text>
      <div className="flex shrink-0 gap-2">
        <Chip variant="choice" selected={value === true} onPress={() => onPick(true)}>
          {fillCopy('ecoQuiz.yes')}
        </Chip>
        <Chip variant="choice" selected={value === false} onPress={() => onPick(false)}>
          {fillCopy('ecoQuiz.no')}
        </Chip>
      </div>
    </div>
  );
}

/**
 * Bài hỏi "Chọn đồ sạch cho nhà bạn" (cờ `catalog.eco_home_quiz_enabled`; Mini App `/eco-quiz`, cùng luật và chữ): 3 câu có/không, chạm đủ là máy chủ trả
 * bộ 3 món, vẽ bằng khối mua kèm (bỏ tick được) và một nút thêm cả bộ (lệnh lô tất cả-hoặc-không; khách chưa đăng nhập theo luật giỏ khách của `useBundleAdd`).
 * Web không có thông báo nổi nên kết quả thêm đọc ở vùng `role="status"` dưới khối.
 */
export default function EcoQuizView() {
  const config = usePublicConfig();
  const on = ecoQuizShown(config.ecoHomeQuizEnabled);
  const [answers, setAnswers] = useState<EcoQuizAnswers>({});
  const done = ecoQuizDone(answers);
  const query = ecoHomeQuizQuery(coreHttp, answers);
  const q = useQuery({ ...query, enabled: on && done, staleTime: 60_000 });
  // Giá và phân loại theo Giờ vàng đang chạy như khối mua kèm trang sản phẩm, để tổng trên nút đúng số giỏ sẽ tính.
  const { flash, now } = useRunningFlash();
  const lines = ecoQuizLines(q.data, flash, now);
  // Món khách bỏ tick, gắn với đúng bộ câu trả lời: đổi câu là bộ mới, chọn hết lại.
  const quizKey = ecoQuizKey(answers);
  const [off, setOff] = useState<{ key: string; keys: ReadonlySet<string> }>({ key: '', keys: new Set() });
  const offKeys = off.key === quizKey ? off.keys : new Set<string>();
  const picked = new Set(lines.filter((l) => !offKeys.has(l.key)).map((l) => l.key));
  const summary = frequentlyBoughtSummary(lines, picked);
  const { add, busyId, result } = useBundleAdd([query.queryKey]);
  const root = useRef<HTMLDivElement>(null);
  // Câu báo thuộc đúng bộ câu trả lời lúc bấm thêm: đổi câu là bộ mới, không hiện "Đã thêm" của bộ cũ.
  const [addedFor, setAddedFor] = useState('');
  const status = result?.id === QUIZ_ID && addedFor === quizKey ? result : null;

  const toggle = (key: string) => {
    const next = new Set(offKeys);
    if (!next.delete(key)) next.add(key);
    setOff({ key: quizKey, keys: next });
  };

  let body = null;
  if (on && done) {
    if (q.isLoading) body = <Skeleton height={248} radius="var(--radius-card)" />;
    else if (q.isError && !q.data) body = <ErrorState variant="inline" message={fillCopy('ecoQuiz.error')} onRetry={() => void q.refetch()} />;
    else if (lines.length === 0) body = <EmptyState title={fillCopy('ecoQuiz.empty')} actionHref="/san-pham" actionLabel={fillCopy('ecoQuiz.browse')} />;
    else
      body = (
        <>
          <FrequentlyBoughtTogether
            title={fillCopy('ecoQuiz.result')}
            lines={lines}
            picked={picked}
            onToggle={toggle}
            onSelectAll={() => setOff({ key: quizKey, keys: new Set() })}
            summary={summary}
            busy={busyId === QUIZ_ID}
            onAdd={() => {
              setAddedFor(quizKey);
              add({
                id: QUIZ_ID,
                lines: withSlugs(frequentlyBoughtLines(lines, picked), lines),
                errorKey: 'fbt.error',
                successText: fillCopy('fbt.added', { n: summary.count }),
                onDone: () => playCartFeedback(root.current?.querySelector('[data-testid="fbt-add"]') ?? null),
              });
            }}
          />
          {/* Vùng báo luôn có mặt: vùng live vừa gắn cùng chữ thường không được đọc ra. */}
          <div role="status" data-testid="eco-quiz-status" className={status ? 'tubu-fbt-status' : 'sr-only'}>
            {status && (
              <p role={status.ok ? undefined : 'alert'} className={status.ok ? 'text-success-fg' : 'text-danger-fg'}>
                {status.text}
              </p>
            )}
          </div>
        </>
      );
  }

  return (
    <div ref={root}>
      <PageHeader title={fillCopy('ecoQuiz.title')} subtitle={on ? fillCopy('ecoQuiz.lead') : undefined} />
      <div data-testid="eco-quiz" className="mt-4 flex flex-col gap-4">
        {!config.isLoaded && config.isPending ? null : !on ? (
          <EmptyState title={fillCopy('ecoQuiz.off')} actionHref="/san-pham" actionLabel={fillCopy('ecoQuiz.browse')} />
        ) : (
          <>
            {ECO_QUIZ_QUESTIONS.map((k) => (
              <QuizQuestion key={k} q={k} value={answers[k]} onPick={(yes) => setAnswers((a) => ecoQuizAnswer(a, k, yes))} />
            ))}
            <div aria-live="polite" aria-busy={done && q.isFetching} data-testid="eco-quiz-result" className="flex flex-col gap-4">
              {body}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
