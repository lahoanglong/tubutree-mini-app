import { useState, type CSSProperties } from 'react';
import { Page } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { ECO_QUIZ_QUESTIONS, ecoHomeQuizQuery, ecoQuizAnswer, ecoQuizDone, ecoQuizKey, ecoQuizLines, ecoQuizShown, type EcoQuizAnswers, type EcoQuizQuestion } from '@tubutree/app-core/commerce/eco-home-quiz';
import { frequentlyBoughtLines, frequentlyBoughtSummary } from '@tubutree/app-core/commerce/frequently-bought';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { useBundleAdd } from '../components/product/use-bundle-add';
import { Chip } from '../components/ui/chip';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { FrequentlyBoughtTogether } from '../components/ui/frequently-bought-together';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { Text } from '../components/ui/text';
import { usePublicConfig } from '../hooks/use-public-config';
import { useSmartNavigate } from '../lib/smart-nav';
import { coreHttp } from '../services/core-http';
import { fetchActiveFlashSales } from '../services/shop-api';
import { playCartFeedback } from '../utils/cart-feedback';
import { serverNow } from '../utils/server-clock';

const QUIZ_ID = 'eco-quiz';
const PAGE_STYLE: CSSProperties = { background: 'var(--color-bg-canvas)', paddingBottom: 'var(--space-stack-xl)' };
const BODY: CSSProperties = { padding: '0 var(--space-inset-page)', display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-md)' };
const ROW: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-inline-sm)' };
const CHOICES: CSSProperties = { display: 'flex', gap: 'var(--space-inline-sm)', flexShrink: 0 };

/** Một câu có/không: nhãn bên trái, hai chip bên phải. Chạm chip kia để đổi câu trả lời. */
function QuizQuestion({ q, value, onPick }: { q: EcoQuizQuestion; value: boolean | undefined; onPick: (yes: boolean) => void }) {
  const label = fillCopy(`ecoQuiz.q.${q}`);
  return (
    <div role="group" aria-label={label} data-testid={`eco-quiz-q-${q}`} style={ROW}>
      <Text variant="body-md" as="span">
        {label}
      </Text>
      <div style={CHOICES}>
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
 * Bài hỏi "Chọn đồ sạch cho nhà bạn" (cờ `catalog.eco_home_quiz_enabled`; web `/chon-do-sach`): 3 câu có/không, chạm đủ là máy chủ trả bộ 3 món,
 * vẽ bằng khối mua kèm (bỏ tick được) và một nút thêm cả bộ (lệnh lô tất cả-hoặc-không). Đổi câu trả lời thì bộ đổi theo và chọn hết lại.
 */
export default function EcoQuizPage() {
  const config = usePublicConfig();
  const goSmart = useSmartNavigate();
  const on = ecoQuizShown(config.ecoHomeQuizEnabled);
  const [answers, setAnswers] = useState<EcoQuizAnswers>({});
  const done = ecoQuizDone(answers);
  const q = useQuery({ ...ecoHomeQuizQuery(coreHttp, answers), enabled: on && done, staleTime: 60_000 });
  // Giá và phân loại theo Giờ vàng đang chạy như khối mua kèm trang sản phẩm, để tổng trên nút đúng số giỏ sẽ tính.
  const flashQ = useQuery({ queryKey: ['flash-sales', 'active'], queryFn: fetchActiveFlashSales, enabled: on && done });
  const lines = ecoQuizLines(q.data, flashQ.data, serverNow());
  // Món khách bỏ tick, gắn với đúng bộ câu trả lời: đổi câu là bộ mới, chọn hết lại.
  const quizKey = ecoQuizKey(answers);
  const [off, setOff] = useState<{ key: string; keys: ReadonlySet<string> }>({ key: '', keys: new Set() });
  const offKeys = off.key === quizKey ? off.keys : new Set<string>();
  const picked = new Set(lines.filter((l) => !offKeys.has(l.key)).map((l) => l.key));
  const summary = frequentlyBoughtSummary(lines, picked);
  const { add, busyId } = useBundleAdd();

  const toggle = (key: string) => {
    const next = new Set(offKeys);
    if (!next.delete(key)) next.add(key);
    setOff({ key: quizKey, keys: next });
  };

  let result = null;
  if (on && done) {
    if (q.isLoading) result = <Skeleton height={248} radius="var(--radius-card)" />;
    else if (q.isError && !q.data) result = <ErrorState variant="inline" message={fillCopy('ecoQuiz.error')} onRetry={() => void q.refetch()} />;
    else if (lines.length === 0) result = <EmptyState variant="inline" art="basket" heading={fillCopy('ecoQuiz.empty')} ctaLabel={fillCopy('ecoQuiz.browse')} onCta={() => goSmart('/browse')} />;
    else
      result = (
        <FrequentlyBoughtTogether
          title={fillCopy('ecoQuiz.result')}
          lines={lines}
          picked={picked}
          onToggle={toggle}
          onSelectAll={() => setOff({ key: quizKey, keys: new Set() })}
          summary={summary}
          busy={busyId === QUIZ_ID}
          onAdd={() =>
            add({
              id: QUIZ_ID,
              lines: frequentlyBoughtLines(lines, picked),
              errorKey: 'fbt.error',
              successText: fillCopy('fbt.added', { n: summary.count }),
              onDone: () => playCartFeedback(document.querySelector('[data-testid="eco-quiz"] [data-testid="fbt-add"]')),
            })
          }
        />
      );
  }

  return (
    <Page className="page" style={PAGE_STYLE}>
      <PageHeader title={fillCopy('ecoQuiz.title')} subtitle={on ? fillCopy('ecoQuiz.lead') : undefined} />
      <div style={BODY} data-testid="eco-quiz">
        {!config.isSettled ? null : !on ? (
          <EmptyState variant="inline" art="basket" heading={fillCopy('ecoQuiz.off')} ctaLabel={fillCopy('ecoQuiz.browse')} onCta={() => goSmart('/browse')} />
        ) : (
          <>
            {ECO_QUIZ_QUESTIONS.map((k) => (
              <QuizQuestion key={k} q={k} value={answers[k]} onPick={(yes) => setAnswers((a) => ecoQuizAnswer(a, k, yes))} />
            ))}
            <div aria-live="polite" aria-busy={done && q.isFetching} data-testid="eco-quiz-result">
              {result}
            </div>
          </>
        )}
      </div>
    </Page>
  );
}
