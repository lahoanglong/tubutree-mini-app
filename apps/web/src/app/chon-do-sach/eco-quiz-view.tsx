'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ECO_QUIZ_QUESTIONS, ecoHomeQuizQuery, ecoQuizAnswer, ecoQuizCopy, ecoQuizDone, ecoQuizKey, ecoQuizShown, ecoQuizView, type EcoQuizAnswers, type EcoQuizQuestion } from '@tubutree/app-core/commerce/eco-home-quiz';
import { EmptyState } from '@/components/empty-state';
import { Chip, ComboCard, Skeleton, Text } from '@/components/mini';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { useAuthPhase } from '@/lib/auth-phase';
import { useCartKey } from '@/lib/cart-key';
import { coreHttp } from '@/lib/core-http';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { getCart } from '@/lib/shop-client';
import { comboBundleLines, useBundleAdd } from '@/lib/use-bundle-add';
import { useFlashAllowance } from '@/lib/use-flash-allowance';
import { useRunningFlash } from '@/lib/use-flash-sales';
import { usePublicConfig } from '@/lib/use-public-config';

const QUIZ_ID = 'eco-quiz';

/** Một câu có/không: nhãn bên trái, hai chip bên phải (cùng `QuizQuestion` của Mini App). Chạm chip kia để đổi câu trả lời. */
function QuizQuestion({ q, value, onPick }: { q: EcoQuizQuestion; value: boolean | undefined; onPick: (yes: boolean) => void }) {
  const label = ecoQuizCopy(`q.${q}`);
  return (
    <div role="group" aria-label={label} data-testid={`eco-quiz-q-${q}`} className="flex items-center justify-between gap-2">
      <Text variant="body-md" as="span">
        {label}
      </Text>
      <div className="flex shrink-0 gap-2">
        <Chip variant="choice" selected={value === true} onPress={() => onPick(true)}>
          {ecoQuizCopy('yes')}
        </Chip>
        <Chip variant="choice" selected={value === false} onPress={() => onPick(false)}>
          {ecoQuizCopy('no')}
        </Chip>
      </div>
    </div>
  );
}

/**
 * Bài hỏi "Chọn đồ sạch cho nhà bạn" (cờ `catalog.eco_home_quiz_enabled`; Mini App `/eco-quiz`, cùng luật và chữ): 3 câu có/không, chạm đủ là máy chủ trả
 * bộ tối đa 3 món, vẽ bằng một `ComboCard` có đúng một nút thêm cả bộ (lệnh lô tất cả-hoặc-không; khách chưa đăng nhập theo luật giỏ khách của `useBundleAdd`).
 * Web không có thông báo nổi nên kết quả thêm đọc ở vùng `role="status"` dưới thẻ.
 */
export default function EcoQuizView() {
  const config = usePublicConfig();
  const on = ecoQuizShown(config.ecoHomeQuizEnabled);
  const [answers, setAnswers] = useState<EcoQuizAnswers>({});
  const done = ecoQuizDone(answers);
  const query = ecoHomeQuizQuery(coreHttp, answers);
  const q = useQuery({ ...query, enabled: on && done });
  // Giá và phân loại theo Giờ vàng đang chạy, suất khách còn lại và giỏ hiện có (giỏ máy chủ hay giỏ khách) như khối mua kèm, để tổng trên nút đúng số giỏ sẽ tính.
  const { flash: running, now } = useRunningFlash();
  const slugs = new Set((q.data ?? []).map((c) => c.slug));
  const flash = useFlashAllowance(
    running,
    running.filter((f) => slugs.has(f.productSlug)).map((f) => f.variationId),
  );
  const phase = useAuthPhase();
  const cart = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: on && done && phase === 'authenticated' });
  const guestLines = useGuestCartLines();
  const view = ecoQuizView(q.data, flash, now, phase === 'authenticated' ? cart.data?.items : guestLines);
  const { add, busyId, result } = useBundleAdd([query.queryKey]);
  // Câu báo thuộc đúng bộ câu trả lời lúc bấm thêm: đổi câu là bộ mới, không hiện "Đã thêm" của bộ cũ.
  const quizKey = ecoQuizKey(answers);
  const [addedFor, setAddedFor] = useState('');
  const status = result?.id === QUIZ_ID && addedFor === quizKey ? result : null;

  let body = null;
  if (on && done) {
    if (q.isLoading) body = <Skeleton height={168} radius="var(--radius-card)" />;
    else if (q.isError && !q.data) body = <ErrorState variant="inline" message={ecoQuizCopy('error')} onRetry={() => void q.refetch()} />;
    else if (!view) body = <EmptyState title={ecoQuizCopy('empty')} actionHref="/san-pham" actionLabel={ecoQuizCopy('browse')} />;
    else
      body = (
        <ComboCard
          title={view.title}
          items={view.items}
          pct={0}
          total={view.total}
          comboTotal={view.total}
          busy={busyId === QUIZ_ID}
          onAddAll={() => {
            setAddedFor(quizKey);
            add({ id: QUIZ_ID, lines: comboBundleLines(view), errorKey: 'shop.comboError', successText: ecoQuizCopy('added', { n: view.lines.length }) });
          }}
        />
      );
  }

  return (
    <div>
      <PageHeader title={ecoQuizCopy('title')} subtitle={on ? ecoQuizCopy('lead') : undefined} />
      <div data-testid="eco-quiz" className="mt-4 flex flex-col gap-4">
        {!config.isLoaded && config.isPending ? null : !on ? (
          <EmptyState title={ecoQuizCopy('off')} actionHref="/san-pham" actionLabel={ecoQuizCopy('browse')} />
        ) : (
          <>
            {ECO_QUIZ_QUESTIONS.map((k) => (
              <QuizQuestion key={k} q={k} value={answers[k]} onPick={(yes) => setAnswers((a) => ecoQuizAnswer(a, k, yes))} />
            ))}
            <div aria-live="polite" aria-busy={done && q.isFetching} data-testid="eco-quiz-result">
              {body}
            </div>
            {/* Vùng báo luôn có mặt: vùng live vừa gắn cùng chữ thường không được đọc ra. */}
            <div role="status" data-testid="eco-quiz-status" className={status ? 'text-sm' : 'sr-only'}>
              {status && (
                <p role={status.ok ? undefined : 'alert'} className={status.ok ? 'text-success-fg' : 'text-danger-fg'}>
                  {status.text}
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
