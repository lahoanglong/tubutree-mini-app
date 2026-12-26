'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createAdminQuiz,
  listAdminQuizzes,
  pageRange,
  QUIZ_CATEGORY_KEYS,
  QUIZ_DIFFICULTY_OPTIONS,
  updateAdminQuiz,
  type AdminQuiz,
  type AdminQuizInput } from '@/lib/admin-client';
import { categoryLabel } from '@/components/game/game-utils';
import { AdminPagination } from './admin-pagination';
import { SideDrawer } from './side-drawer';
import { BTN_PRIMARY, BTN_XS_SECONDARY, INPUT_CLASS, ListSkeleton, LoadError } from './ui';
import { actionErrorText } from '@/lib/admin-error-text';

const OPTION_SLOTS = 4;
const QUERY_KEY = ['admin-game-quiz'];

interface FormState {
  question: string;
  options: string[];
  correctSlot: number;
  category: string;
  difficulty: number;
  explanation: string;
}

const BLANK: FormState = { question: '', options: ['', '', '', ''], correctSlot: 0, category: 'nature', difficulty: 1, explanation: '' };

const fromQuiz = (q: AdminQuiz): FormState => ({
  question: q.question,
  options: Array.from({ length: OPTION_SLOTS }, (_, i) => q.options[i] ?? ''),
  correctSlot: q.correct,
  category: q.category,
  difficulty: q.difficulty,
  explanation: q.explanation ?? '',
});

/** Ô đáp án để trống bị bỏ qua; vị trí đáp án đúng đếm lại trên danh sách đã bỏ ô trống. */
function toInput(f: FormState): AdminQuizInput {
  const filled = f.options.map((o, slot) => ({ text: o.trim(), slot })).filter((o) => o.text !== '');
  return {
    question: f.question.trim(),
    options: filled.map((o) => o.text),
    correct: filled.findIndex((o) => o.slot === f.correctSlot),
    category: f.category,
    difficulty: f.difficulty,
    explanation: f.explanation.trim(),
  };
}

function problemOf(f: FormState): string | null {
  const input = toInput(f);
  if (!input.question) return 'Nhập câu hỏi.';
  if (input.options.length < 2) return 'Cần ít nhất 2 đáp án.';
  if (input.correct < 0) return 'Chọn đáp án đúng trong các đáp án đã nhập.';
  if (new Set(input.options.map((o) => o.toLowerCase())).size !== input.options.length) return 'Các đáp án không được trùng nhau.';
  return null;
}

/** Câu đố hằng ngày của Vườn Xanh: xem, thêm, sửa. Không xoá được vì khách đã trả lời các câu này. */
export function GameQuizAdmin({ adding, onCloseAdd }: { adding: boolean; onCloseAdd: () => void }) {
  const [page, setPage] = useState(1);
  const listTopRef = useRef<HTMLUListElement>(null);
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    if (adding) setAdded(null);
  }, [adding]);
  const q = useQuery({ queryKey: [...QUERY_KEY, page], queryFn: () => listAdminQuizzes(page), placeholderData: (prev) => prev });
  const rows = q.data?.data ?? [];
  const range = q.data ? pageRange(q.data.meta, q.data.meta.total, rows.length) : null;

  return (
    <section aria-labelledby="quiz-h" className="space-y-2">
      <h2 id="quiz-h" className="sr-only">Câu đố hằng ngày</h2>
      {adding && (
        <QuizForm
          title="Thêm câu đố"
          submitLabel="Thêm câu đố"
          note="Câu mới vào vòng xoay ngay khi lưu nên có thể làm bộ câu của hôm nay đổi. Câu đố không xoá được."
          initial={BLANK}
          save={(f) => createAdminQuiz(toInput(f))}
          onDone={(question) => {
            onCloseAdd();
            setPage(1);
            setAdded(question);
          }}
          onCancel={onCloseAdd}
        />
      )}
      {/* Danh sách sắp theo mã nên câu mới rơi vào trang bất kỳ; câu báo này tránh việc thêm lại câu trùng. */}
      {added && !adding && (
        <p role="status" className="break-words text-xs text-success-fg">
          Đã thêm câu đố: {added}
        </p>
      )}
      {q.isLoading && <ListSkeleton label="Đang tải danh sách câu đố" rows={3} className="h-20" />}
      {q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được danh sách câu đố.</LoadError>}
      {q.data && rows.length === 0 && <p className="text-sm text-stone-500">Chưa có câu đố nào.</p>}
      <ul ref={listTopRef} className="scroll-mt-24 space-y-2">
        {rows.map((r) => (
          <QuizRow key={r.id} item={r} />
        ))}
      </ul>
      {range && q.data!.meta.total > 0 && (
        <AdminPagination page={page} totalPages={range.totalPages} total={q.data!.meta.total} noun="câu đố" onPageChange={setPage} scrollTargetRef={listTopRef} />
      )}
    </section>
  );
}

function QuizRow({ item }: { item: AdminQuiz }) {
  const [editing, setEditing] = useState(false);
  const diff = QUIZ_DIFFICULTY_OPTIONS.find((d) => d.value === item.difficulty);
  return (
    <li data-quiz={item.id} className="flex items-start justify-between gap-2 rounded-card border border-stone-200 bg-stone-0 px-3 py-2 text-xs text-stone-600">
      <div className="min-w-0">
        <p className="break-words text-sm font-medium text-stone-900">{item.question}</p>
        <p className="break-words">
          Đúng: <span className="font-semibold text-success-fg">{item.options[item.correct]}</span> · Sai: {item.options.filter((_, i) => i !== item.correct).join(', ')}
        </p>
        <p className="text-stone-500">
          {categoryLabel(item.category)} · {diff?.label ?? `Độ khó ${item.difficulty}`} · thưởng {item.waterReward} nước
        </p>
        {item.explanation && <p className="truncate text-stone-500">{item.explanation}</p>}
      </div>
      <button type="button" onClick={() => setEditing(true)} className={`${BTN_XS_SECONDARY} shrink-0`} aria-label={`Sửa câu đố: ${item.question}`}>
        Sửa
      </button>
      {editing && (
        <QuizForm
          title="Sửa câu đố"
          submitLabel="Lưu"
          note="Câu đố không xoá được; câu cần bỏ thì sửa lại nội dung."
          initial={fromQuiz(item)}
          save={(f) => updateAdminQuiz(item.id, toInput(f))}
          onDone={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      )}
    </li>
  );
}

function QuizForm({
  title,
  submitLabel,
  note,
  initial,
  save,
  onDone,
  onCancel,
}: {
  title: string;
  submitLabel: string;
  note: string;
  initial: FormState;
  save: (f: FormState) => Promise<unknown>;
  onDone: (question: string) => void;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const [f, setF] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const problem = problemOf(f);
  const submit = useMutation({
    mutationFn: () => save(f),
    onSuccess: () => {
      setErr(null);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      onDone(f.question.trim());
    },
    onError: (e) => setErr(actionErrorText(e)),
  });
  const water = QUIZ_DIFFICULTY_OPTIONS.find((d) => d.value === f.difficulty)?.water;

  return (
    <SideDrawer
      title={title}
      dirty={!submit.isPending && JSON.stringify(f) !== JSON.stringify(initial)}
      onClose={() => {
        if (!submit.isPending) onCancel();
      }}
    >
    <form
      aria-label={title}
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) submit.mutate();
      }}
    >
      <label className="block text-xs text-stone-600">
        <span className="mb-1 block">Câu hỏi</span>
        <textarea name="question" rows={2} maxLength={300} value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} className={INPUT_CLASS} />
      </label>
      <fieldset className="space-y-1">
        <legend className="text-xs text-stone-600">Đáp án (2 đến 4, chọn nút tròn ở đáp án đúng)</legend>
        {f.options.map((o, slot) => (
          <div key={slot} className="flex items-center gap-2">
            <input
              type="radio"
              name="correct"
              checked={f.correctSlot === slot}
              onChange={() => setF({ ...f, correctSlot: slot })}
              aria-label={`Đáp án ${slot + 1} là đáp án đúng`}
              className="h-5 w-5 shrink-0"
            />
            <input
              name={`option-${slot + 1}`}
              aria-label={`Đáp án ${slot + 1}`}
              maxLength={120}
              value={o}
              onChange={(e) => setF({ ...f, options: f.options.map((x, i) => (i === slot ? e.target.value : x)) })}
              className={INPUT_CLASS}
            />
          </div>
        ))}
      </fieldset>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-stone-600">
          <span className="mb-1 block">Chủ đề</span>
          <select name="category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className={`${INPUT_CLASS} min-h-[44px] sm:min-h-0`}>
            {QUIZ_CATEGORY_KEYS.map((k) => (
              <option key={k} value={k}>
                {categoryLabel(k)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-stone-600">
          <span className="mb-1 block">Độ khó</span>
          <select name="difficulty" value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: Number(e.target.value) })} className={`${INPUT_CLASS} min-h-[44px] sm:min-h-0`}>
            {QUIZ_DIFFICULTY_OPTIONS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label} (thưởng {d.water} nước)
              </option>
            ))}
          </select>
        </label>
      </div>
      {water !== undefined && <p className="text-xs text-stone-600">Khách đáp đúng nhận {water} nước, không nhận điểm.</p>}
      <label className="block text-xs text-stone-600">
        <span className="mb-1 block">Giải thích sau khi trả lời (không bắt buộc)</span>
        <textarea name="explanation" rows={2} maxLength={500} value={f.explanation} onChange={(e) => setF({ ...f, explanation: e.target.value })} className={INPUT_CLASS} />
      </label>
      <p className="text-xs text-stone-600">{note}</p>
      {problem && <p className="text-xs text-warning-fg">{problem}</p>}
      {err && <p role="alert" className="text-xs text-danger-fg">{err}</p>}
      <button type="submit" disabled={!!problem || submit.isPending} className={`${BTN_PRIMARY} w-full`}>
        {submit.isPending ? 'Đang lưu…' : submitLabel}
      </button>
    </form>
    </SideDrawer>
  );
}
