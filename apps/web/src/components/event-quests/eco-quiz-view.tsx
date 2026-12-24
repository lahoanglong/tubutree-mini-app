'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { fetchEcoQuiz, submitEcoQuiz, type QuizState } from '@tubutree/app-core/api/event-quests';
import { questsCopy } from '@tubutree/app-core/commerce/event-quests';
import { isNeedZaloError } from '@tubutree/app-core/commerce/event-wheel';
import { coreHttp } from '@/lib/core-http';
import { useAuthPhase } from '@/lib/auth-phase';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { NeedZaloCard } from '@/components/event-wheel/need-zalo-card';
import { PageHeader } from '@/components/ui/page-header';
import { PAGE_WIDE } from '@/lib/page-frame';

const card = 'mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
const sub = 'text-caption text-[color:var(--color-text-secondary)]';
const h3 = 'font-semibold text-[color:var(--color-text-primary)]';

/** Đố vui môi trường mỗi ngày. Câu hỏi và chấm điểm ở máy chủ; màn chỉ gửi chỉ số đáp án đã chọn. */
export function EcoQuizView({ slug }: { slug: string }) {
  const phase = useAuthPhase();
  const [st, setSt] = useState<QuizState | null>(null);
  const [picked, setPicked] = useState<(number | null)[]>([]);
  const [error, setError] = useState('');
  const [needZalo, setNeedZalo] = useState(false);
  const [busy, setBusy] = useState(false);
  const back = `/su-kien/${encodeURIComponent(slug)}`;

  useEffect(() => {
    if (phase !== 'authenticated') return;
    let alive = true;
    fetchEcoQuiz(coreHttp, slug)
      .then((s) => {
        if (!alive) return;
        setSt(s);
        if (!s.done) setPicked(s.questions.map(() => null));
      })
      .catch((e: unknown) => {
        if (!alive) return;
        if (isNeedZaloError(e)) setNeedZalo(true);
        else setError(loadErrorText(e));
      });
    return () => {
      alive = false;
    };
  }, [phase, slug]);

  const header = <PageHeader title={questsCopy.quizTitle} parentHref={back} />;
  if (phase === 'loading') return <main className={PAGE_WIDE}>{header}<AuthLoading /></main>;
  if (phase === 'unavailable') return <main className={PAGE_WIDE}>{header}<SessionUnavailable /></main>;
  if (phase === 'guest')
    return (
      <main className={PAGE_WIDE}>
        {header}
        <LoginRequired message={questsCopy.needLogin} returnTo={`${back}/do-vui`} />
      </main>
    );
  if (needZalo)
    return (
      <main className={`${PAGE_WIDE} pb-8`}>
        {header}
        <div className="mx-auto max-w-xl px-4 md:px-0">
          <NeedZaloCard returnTo={`${back}/do-vui`} />
        </div>
      </main>
    );

  const submit = async () => {
    if (!st || st.done) return;
    if (picked.some((p) => p === null)) return setError(questsCopy.quizAnswerAll);
    setBusy(true);
    setError('');
    try {
      setSt(await submitEcoQuiz(coreHttp, slug, picked, st.questions.map((q) => q.id)));
    } catch (e) {
      if (isNeedZaloError(e)) setNeedZalo(true);
      else setError(actionErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={`${PAGE_WIDE} pb-8`}>
      {header}
      <div className="mx-auto max-w-xl px-4 md:px-0">
        {error && (
          <p role="alert" className={`${card} ${ui.error}`}>
            {error}
          </p>
        )}
        {!st && !error && <p role="status" className={`${card} text-center`}>Đang tải câu hỏi…</p>}
        {st && !st.done && (
          <>
            {st.questions.map((q, i) => (
              <fieldset key={q.id} className={card}>
                <legend className={`${h3} float-left w-full`}>
                  {i + 1}. {q.question}
                </legend>
                <div className="clear-both mt-2 flex flex-col gap-2">
                  {q.options.map((opt, j) => (
                    <label key={opt} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-[var(--color-border-subtle)] px-3">
                      <input
                        type="radio"
                        name={q.id}
                        checked={picked[i] === j}
                        onChange={() => setPicked((p) => p.map((v, k) => (k === i ? j : v)))}
                      />
                      <span className="text-sm text-[color:var(--color-text-primary)]">{opt}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <p className={`mt-3 ${sub}`}>{questsCopy.quizSub(st.questions.length, st.passScore, st.tickets)}</p>
            <button type="button" className={`${ui.btnPrimary} mt-3 w-full`} disabled={busy} onClick={() => void submit()}>
              {questsCopy.quizSubmit}
            </button>
          </>
        )}
        {st?.done && (
          <>
            <p role="status" className={`${card} ${h3}`}>
              {st.passed
                ? questsCopy.quizPass(st.score, st.review.length, st.ticketsGranted)
                : questsCopy.quizFail(st.score, st.review.length, st.passScore)}
            </p>
            {st.review.map((q, i) => (
              <div key={q.id} className={card}>
                <p className={h3}>
                  {i + 1}. {q.question}
                </p>
                <p className="mt-1 text-sm text-[color:var(--color-text-primary)]">
                  {q.picked === q.correct ? '✓ ' : '✗ '}Đáp án: {q.options[q.correct]}
                </p>
                <p className={`mt-1 ${sub}`}>{q.explanation}</p>
              </div>
            ))}
            <Link href={back} className={`${ui.btnPrimary} mt-3 w-full`}>
              {questsCopy.backToWheel}
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
