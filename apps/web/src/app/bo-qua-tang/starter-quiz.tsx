'use client';

import { STARTER_AREAS, STARTER_HOUSEHOLDS, STARTER_QUIZ_COPY, type StarterAnswers, type StarterArea, type StarterHousehold } from '@tubutree/app-core/commerce/starter-quiz';
import { Chip, Text } from '@/components/mini';

/**
 * Bài hỏi "Bộ khởi đầu nhà xanh" (cờ `catalog.green_starter_quiz_enabled`, mặc định tắt). Chỉ thu hai câu trả lời; việc xếp combo nằm ở
 * `pickStarterCombos` và trang vẫn dùng thẻ combo, nút "Thêm cả combo" và số Tiết kiệm sẵn có.
 */
export function StarterQuiz({ answers, onChange, picked, total }: { answers: StarterAnswers; onChange: (next: StarterAnswers) => void; picked: number; total: number }) {
  const toggleArea = (a: StarterArea) => onChange({ ...answers, areas: answers.areas.includes(a) ? answers.areas.filter((x) => x !== a) : [...answers.areas, a] });
  const setHousehold = (h: StarterHousehold) => onChange({ ...answers, household: answers.household === h ? null : h });
  const active = answers.areas.length > 0;
  return (
    <section aria-labelledby="starter-quiz-title" data-testid="starter-quiz" className="rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-4">
      <h2 id="starter-quiz-title" className="text-base font-bold text-[color:var(--color-text-primary)]">
        {STARTER_QUIZ_COPY.title}
      </h2>
      <fieldset className="mt-3">
        <legend className="text-sm font-semibold text-[color:var(--color-text-secondary)]">{STARTER_QUIZ_COPY.areaQuestion}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {STARTER_AREAS.map((a) => (
            <Chip key={a} variant="choice" selected={answers.areas.includes(a)} onPress={() => toggleArea(a)}>
              {STARTER_QUIZ_COPY.areas[a]}
            </Chip>
          ))}
        </div>
      </fieldset>
      <fieldset className="mt-3">
        <legend className="text-sm font-semibold text-[color:var(--color-text-secondary)]">{STARTER_QUIZ_COPY.householdQuestion}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {STARTER_HOUSEHOLDS.map((h) => (
            <Chip key={h} variant="choice" selected={answers.household === h} onPress={() => setHousehold(h)}>
              {STARTER_QUIZ_COPY.households[h]}
            </Chip>
          ))}
        </div>
      </fieldset>
      <div role="status" data-testid="starter-quiz-status" className="mt-3 text-sm">
        {active && picked > 0 && <Text variant="body-sm" tone="secondary">{STARTER_QUIZ_COPY.resultTitle}</Text>}
        {active && picked === 0 && total > 0 && <Text variant="body-sm" tone="secondary">{STARTER_QUIZ_COPY.empty}</Text>}
      </div>
      {active && (
        <button type="button" onClick={() => onChange({ areas: [], household: null })} className="mt-1 min-h-11 text-sm font-semibold underline" style={{ color: 'var(--color-text-link)' }}>
          {STARTER_QUIZ_COPY.reset}
        </button>
      )}
    </section>
  );
}
