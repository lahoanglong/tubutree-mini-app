import { useState, type CSSProperties } from 'react';
import { Page } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { ECO_QUIZ_QUESTIONS, ecoHomeQuizQuery, ecoQuizAnswer, ecoQuizCopy, ecoQuizDone, ecoQuizShown, ecoQuizView, type EcoQuizAnswers, type EcoQuizQuestion } from '@tubutree/app-core/commerce/eco-home-quiz';
import { useBundleAdd } from '../components/product/use-bundle-add';
import { Chip } from '../components/ui/chip';
import { ComboCard } from '../components/ui/combo-card';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { Text } from '../components/ui/text';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { useFlashAllowance } from '../hooks/use-flash-allowance';
import { usePublicConfig } from '../hooks/use-public-config';
import { useSmartNavigate } from '../lib/smart-nav';
import { useCartKey } from '../services/cart-key';
import { coreHttp } from '../services/core-http';
import { fetchActiveFlashSales, getCart } from '../services/shop-api';
import { serverNow } from '../utils/server-clock';

const QUIZ_ID = 'eco-quiz';
const PAGE_STYLE: CSSProperties = { background: 'var(--color-bg-canvas)', paddingBottom: 'var(--space-stack-xl)' };
const BODY: CSSProperties = { padding: '0 var(--space-inset-page)', display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-md)' };
const ROW: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-inline-sm)' };
const CHOICES: CSSProperties = { display: 'flex', gap: 'var(--space-inline-sm)', flexShrink: 0 };

/** Một câu có/không: nhãn bên trái, hai chip bên phải. Chạm chip kia để đổi câu trả lời. */
function QuizQuestion({ q, value, onPick }: { q: EcoQuizQuestion; value: boolean | undefined; onPick: (yes: boolean) => void }) {
  const label = ecoQuizCopy(`q.${q}`);
  return (
    <div role="group" aria-label={label} data-testid={`eco-quiz-q-${q}`} style={ROW}>
      <Text variant="body-md" as="span">
        {label}
      </Text>
      <div style={CHOICES}>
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
 * Bài hỏi "Chọn đồ sạch cho nhà bạn" (cờ `catalog.eco_home_quiz_enabled`; web `/chon-do-sach`): 3 câu có/không, chạm đủ là máy chủ trả bộ tối đa 3 món,
 * vẽ bằng một `ComboCard` có đúng một nút thêm cả bộ (lệnh lô tất cả-hoặc-không). Đổi câu trả lời thì bộ đổi theo.
 */
export default function EcoQuizPage() {
  const config = usePublicConfig();
  const goSmart = useSmartNavigate();
  const on = ecoQuizShown(config.ecoHomeQuizEnabled);
  const [answers, setAnswers] = useState<EcoQuizAnswers>({});
  const done = ecoQuizDone(answers);
  const q = useQuery({ ...ecoHomeQuizQuery(coreHttp, answers), enabled: on && done });
  // Giá và phân loại theo Giờ vàng đang chạy, suất khách còn lại và giỏ hiện có như các nút thêm nhanh, để tổng trên nút đúng số giỏ sẽ tính.
  const phase = useAuthPhase();
  const flashQ = useQuery({ queryKey: ['flash-sales', 'active'], queryFn: fetchActiveFlashSales, enabled: on && done });
  const cartQ = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: on && done && phase === 'authenticated' });
  const slugs = new Set((q.data ?? []).map((c) => c.slug));
  const flash = useFlashAllowance(
    flashQ.data,
    (flashQ.data ?? []).filter((f) => slugs.has(f.productSlug)).map((f) => f.variationId),
  );
  const view = ecoQuizView(q.data, flash, serverNow(), cartQ.data?.items);
  const { add, busyId } = useBundleAdd();
  const browse = () => goSmart('/browse');

  let result = null;
  if (on && done) {
    if (q.isLoading) result = <Skeleton height={168} radius="var(--radius-card)" />;
    else if (q.isError && !q.data) result = <ErrorState variant="inline" message={ecoQuizCopy('error')} onRetry={() => void q.refetch()} />;
    else if (!view) result = <EmptyState variant="inline" art="basket" heading={ecoQuizCopy('empty')} ctaLabel={ecoQuizCopy('browse')} onCta={browse} />;
    else
      result = (
        <ComboCard
          title={view.title}
          items={view.items}
          pct={0}
          total={view.total}
          comboTotal={view.total}
          busy={busyId === QUIZ_ID}
          onAddAll={() => add({ id: QUIZ_ID, lines: view.lines, errorKey: 'shop.comboError', successText: ecoQuizCopy('added', { n: view.lines.length }) })}
        />
      );
  }

  return (
    <Page className="page" style={PAGE_STYLE}>
      <PageHeader title={ecoQuizCopy('title')} subtitle={on ? ecoQuizCopy('lead') : undefined} />
      <div style={BODY} data-testid="eco-quiz">
        {!config.isSettled ? null : !on ? (
          <EmptyState variant="inline" art="basket" heading={ecoQuizCopy('off')} ctaLabel={ecoQuizCopy('browse')} onCta={browse} />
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
