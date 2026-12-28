'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { fetchEventQuests, finishSortGame, startSortGame, type GameResult, type GameRun, type SortBin } from '@tubutree/app-core/api/event-quests';
import { SORT_BIN_LABELS, SORT_BIN_ORDER, canTapSort, gameSecondsLeft, questsCopy } from '@tubutree/app-core/commerce/event-quests';
import { isNeedZaloError } from '@tubutree/app-core/commerce/event-wheel';
import { coreHttp } from '@/lib/core-http';
import { useAuthPhase } from '@/lib/auth-phase';
import { actionErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { NeedZaloCard } from '@/components/event-wheel/need-zalo-card';
import { PageHeader } from '@/components/ui/page-header';
import { PAGE_WIDE } from '@/lib/page-frame';

const card = 'mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
const sub = 'text-caption text-[color:var(--color-text-secondary)]';
const h3 = 'font-semibold text-[color:var(--color-text-primary)]';

type Phase = 'idle' | 'playing' | 'sending' | 'done';

/**
 * Trò Phân loại rác: chạm thùng đúng cho từng món trong thời gian của ván. Máy chủ phát dãy món, đo giờ và chấm khi nộp. Máy khách
 * không có đáp án nên trong ván chỉ đếm số món; điểm và món nhầm hiện khi hết giờ.
 */
export function SortGameView({ slug }: { slug: string }) {
  const auth = useAuthPhase();
  const [phase, setPhase] = useState<Phase>('idle');
  const [run, setRun] = useState<GameRun | null>(null);
  const [answers, setAnswers] = useState<SortBin[]>([]);
  const [result, setResult] = useState<GameResult | null>(null);
  const [error, setError] = useState('');
  const [needZalo, setNeedZalo] = useState(false);
  const [rule, setRule] = useState('');
  const [now, setNow] = useState(0);
  const startedAt = useRef(0);
  const sent = useRef(false);
  const back = `/su-kien/${encodeURIComponent(slug)}`;

  const left = run ? gameSecondsLeft(run.seconds, startedAt.current, now) : 0;

  useEffect(() => {
    if (phase !== 'playing') return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'playing' || left > 0 || !run || sent.current) return;
    sent.current = true;
    setPhase('sending');
    finishSortGame(coreHttp, slug, run.runId, answers)
      .then((r) => {
        setResult(r);
        setPhase('done');
      })
      .catch((e: unknown) => {
        if (isNeedZaloError(e)) setNeedZalo(true);
        else setError(actionErrorText(e));
        setPhase('idle');
      });
  }, [phase, left, run, slug, answers]);

  // Luật nhận lượt nằm ở trang trò chơi: dòng nhiệm vụ ở trang quay chỉ còn tên và "+lượt". Không đọc được thì trang vẫn chơi như thường.
  useEffect(() => {
    if (auth !== 'authenticated') return;
    let alive = true;
    fetchEventQuests(coreHttp, slug)
      .then((s) => alive && s.enabled && s.game.enabled && setRule(s.me?.gameWonToday ? questsCopy.gameWonSub : questsCopy.gameSub(s.game.seconds, s.game.passScore, s.game.tickets)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [auth, slug]);

  const header = <PageHeader title={questsCopy.gameTitle} parentHref={back} />;
  if (auth === 'loading') return <main className={PAGE_WIDE}>{header}<AuthLoading /></main>;
  if (auth === 'unavailable') return <main className={PAGE_WIDE}>{header}<SessionUnavailable /></main>;
  if (auth === 'guest')
    return (
      <main className={PAGE_WIDE}>
        {header}
        <LoginRequired message={questsCopy.needLogin} returnTo={`${back}/phan-loai-rac`} />
      </main>
    );
  if (needZalo)
    return (
      <main className={`${PAGE_WIDE} pb-8`}>
        {header}
        <div className="mx-auto max-w-xl px-4 md:px-0">
          <NeedZaloCard returnTo={`${back}/phan-loai-rac`} />
        </div>
      </main>
    );

  const start = async () => {
    setError('');
    setResult(null);
    try {
      const r = await startSortGame(coreHttp, slug);
      sent.current = false;
      startedAt.current = Date.now();
      setNow(Date.now());
      setAnswers([]);
      setRun(r);
      setPhase('playing');
    } catch (e) {
      if (isNeedZaloError(e)) setNeedZalo(true);
      else setError(actionErrorText(e));
    }
  };

  const item = run && phase === 'playing' ? run.items[answers.length] : undefined;
  const pick = (bin: SortBin) => {
    if (!item || left <= 0 || !canTapSort(answers.length, startedAt.current, Date.now())) return;
    setAnswers((a) => [...a, bin]);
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
        {phase === 'idle' && (
          <div className={card}>
            <p className={h3}>{questsCopy.gameHow}</p>
            {rule && <p className={`mt-1 ${sub}`}>{rule}</p>}
            <ul className={`mt-2 ${sub}`}>
              {SORT_BIN_ORDER.map((b) => (
                <li key={b}>{SORT_BIN_LABELS[b]}</li>
              ))}
            </ul>
            <button type="button" className={`${ui.btnPrimary} mt-3 w-full`} onClick={() => void start()}>
              {questsCopy.gameStart}
            </button>
          </div>
        )}
        {(phase === 'playing' || phase === 'sending') && run && (
          <div className={card}>
            <div className="flex items-center justify-between">
              <span className={h3} aria-live="off">
                {left} giây
              </span>
              <span className={h3}>{answers.length} món</span>
            </div>
            <div className="mt-4 flex min-h-32 flex-col items-center justify-center text-center" aria-live="polite">
              {item ? (
                <>
                  <span aria-hidden="true" className="text-[length:var(--type-display-size,3rem)] leading-none">
                    {item.emoji}
                  </span>
                  <span className={`${h3} mt-2`}>{item.name}</span>
                </>
              ) : (
                <span className={sub}>Đang chấm…</span>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {SORT_BIN_ORDER.map((b) => (
                <button key={b} type="button" className={`${ui.btnSecondary} min-h-14`} disabled={!item || left <= 0} onClick={() => pick(b)}>
                  {SORT_BIN_LABELS[b]}
                </button>
              ))}
            </div>
          </div>
        )}
        {phase === 'done' && result && (
          <>
            <p role="status" className={`${card} ${h3}`}>
              {result.message ||
                (result.passed
                  ? questsCopy.gamePass(result.score, result.ticketsGranted)
                  : questsCopy.gameFail(result.score, result.passScore ?? run?.passScore ?? 0))}
            </p>
            {result.review.length > 0 && (
              <div className={card}>
                <p className={h3}>{questsCopy.gameWrongTitle}</p>
                {result.review.slice(0, 10).map((r, i) => (
                  <p key={`${r.id}-${i}`} className="mt-1 text-sm text-[color:var(--color-text-primary)]">
                    <span aria-hidden="true">{r.emoji} </span>
                    {r.name}: {SORT_BIN_LABELS[r.bin]}
                  </p>
                ))}
              </div>
            )}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" className={ui.btnSecondary} onClick={() => void start()}>
                {questsCopy.gameAgain}
              </button>
              <Link href={back} className={ui.btnPrimary}>
                {questsCopy.backToWheel}
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
