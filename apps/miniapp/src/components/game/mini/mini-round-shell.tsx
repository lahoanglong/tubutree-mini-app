import { lazy, Suspense, useCallback, useEffect, useReducer, useState, type ComponentType } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { classifyMiniError, miniDeviceId, startMiniRound, submitMiniRound } from '@tubutree/app-core/game-mini/api';
import { isMiniDisabled, miniTodayQuery, withFreshSession, type MiniSessionRefresh } from '@tubutree/app-core/game-mini/today';
import { type MiniBoardProps, type MiniBoardStatus } from '@tubutree/app-core/game-mini/boards';
import { gameCopy } from '@tubutree/app-core/game-mini/copy';
import { miniClock, miniFailureView, miniGameRules, miniGameTitle, miniIntroReward, miniProgressLabel, type PlayableMiniGame } from '@tubutree/app-core/game-mini/format';
import { initialRoundState, roundReducer, submitDelayMs } from '@tubutree/app-core/game-mini/round-machine';
import { countsForWeeklyRun, recordWeeklyRun } from '@tubutree/app-core/game-weekly-eco';
import { Sprout } from 'lucide-react';
import { useLoginWithNotice } from '../../ui/auth-gate';
import { Icon } from '../../ui/icon';
import { Button } from '../../ui/button';
import { EmptyState, ErrorState } from '../../ui/empty-state';
import { PageHeader } from '../../ui/page-header';
import { Text } from '../../ui/text';
import { useAuthPhase } from '../../../hooks/use-auth-phase';
import { usePublicConfig } from '../../../hooks/use-public-config';
import { useSmartNavigate } from '../../../lib/smart-nav';
import { getDailyCheckInStatus } from '../../../services/account-api';
import { refreshAccessToken } from '../../../services/api';
import { coreHttp } from '../../../services/core-http';
import { browserStorage } from '../../../utils/browser-storage';
import { useLockedMutation } from '../use-locked-mutation';
import './mini-game.css';
import './mini-game-b.css';

// Mỗi game một chunk lười: màn chơi chỉ tải bàn chơi của game đang mở, nội dung ván lấy từ API lúc bắt đầu (`/game/mini/:game/start`).
const BOARDS: Record<PlayableMiniGame, ComponentType<MiniBoardProps<never>>> = {
  eco_merge: lazy(() => import('./mini-eco-merge')) as ComponentType<MiniBoardProps<never>>,
  green_conveyor: lazy(() => import('./mini-green-conveyor')) as ComponentType<MiniBoardProps<never>>,
  daily_quiz: lazy(() => import('./mini-daily-quiz')) as ComponentType<MiniBoardProps<never>>,
  sort: lazy(() => import('./mini-sort')) as ComponentType<MiniBoardProps<never>>,
  match: lazy(() => import('./mini-match')) as ComponentType<MiniBoardProps<never>>,
  origin: lazy(() => import('./mini-origin')) as ComponentType<MiniBoardProps<never>>,
  basket: lazy(() => import('./mini-basket')) as ComponentType<MiniBoardProps<never>>,
  kitchen_swap: lazy(() => import('./mini-kitchen-swap')) as ComponentType<MiniBoardProps<never>>,
};
const loadResult = () => import('./mini-result');
const MiniResult = lazy(loadResult);
const skeleton = <div className="tubu-mg-board-skeleton" aria-hidden />;

const GAME_PATH = '/game';
const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

const refreshSession: MiniSessionRefresh = () => refreshAccessToken().then(Boolean);

function useMiniRound(game: PlayableMiniGame, authed: boolean) {
  const qc = useQueryClient();
  const [state, dispatch] = useReducer(roundReducer, initialRoundState);
  const startM = useLockedMutation({
    mutationFn: () => withFreshSession(() => startMiniRound(coreHttp, game), authed, refreshSession),
    onSuccess: (round) => dispatch({ type: 'started', round, now: Date.now() }),
    onError: (err) => dispatch({ type: 'start_failed', failure: classifyMiniError(err) }),
  });
  const busy = state.phase === 'starting' || state.phase === 'playing' || state.phase === 'submitting';
  const start = () => {
    if (busy) return;
    dispatch({ type: 'start' });
    startM.mutate();
  };

  // Nộp bài: lần đầu đợi đủ thời gian tối thiểu, mất mạng thì máy trạng thái tăng `attempts` và hiệu ứng này gửi lại cùng đáp án.
  useEffect(() => {
    if (state.phase !== 'submitting' || !state.round || !state.answers) return;
    const { roundId, token } = state.round;
    const answers = state.answers;
    let live = true;
    const t = setTimeout(() => {
      submitMiniRound(coreHttp, game, { roundId, token, answers, deviceId: miniDeviceId(browserStorage(), randomBytes) })
        .then((result) => {
          // Máy chủ đã nhận ván: tính cho Nhiệm vụ tuần dù màn đã đóng (`live` false), ghi TRƯỚC khi làm mới truy vấn ở hiệu ứng bên dưới. Ván của khách (không thưởng) không tính.
          if (countsForWeeklyRun(result.noRewardReason)) recordWeeklyRun(browserStorage());
          return live && dispatch({ type: 'submitted', result });
        })
        .catch((err: unknown) => live && dispatch({ type: 'submit_failed', failure: classifyMiniError(err), now: Date.now() }));
    }, submitDelayMs(state, Date.now()));
    return () => {
      live = false;
      clearTimeout(t);
    };
    // Mỗi lần gửi ứng với đúng một cặp (phase, attempts).
  }, [state.phase, state.attempts]);

  // Đang nộp thì không tự cắt: máy chủ có thể đã nhận bài trước hạn của nó, để `ROUND_EXPIRED` của máy chủ quyết thay vì bỏ kết quả về muộn.
  useEffect(() => {
    const open = state.phase === 'playing' || (state.phase === 'error' && state.failedStep === 'submit');
    if (!open || state.deadline === null) return;
    const t = setTimeout(() => dispatch({ type: 'expire' }), Math.max(0, state.deadline - Date.now()));
    return () => clearTimeout(t);
  }, [state.phase, state.failedStep, state.deadline]);

  // Đã chấm (hoặc máy chủ báo ván đã ghi): làm mới lượt thưởng, 💧, Điểm Xanh và thẻ điểm danh ở Vườn Xanh, không cần tải lại trang.
  useEffect(() => {
    if (state.phase !== 'result' && !(state.phase === 'error' && state.failure === 'already_submitted')) return;
    for (const key of [['game'], ['loyalty'], ['loyalty-checkin'], ['me']]) void qc.invalidateQueries({ queryKey: key });
  }, [state.phase, state.failure, qc]);

  return { state, dispatch, start };
}

function StatusBar({ game, status, rewarded }: { game: PlayableMiniGame; status: MiniBoardStatus | null; rewarded: boolean }) {
  const done = status?.done ?? 0;
  const total = status?.total ?? 0;
  const msLeft = status?.msLeft ?? 0;
  const label = miniProgressLabel(game, done, total);
  return (
    <div className="tubu-mg-status" data-testid="mini-status">
      <div className="tubu-mg-status-row">
        <Text variant="label" tone="secondary" numeric>
          {label}
        </Text>
        <span className="tubu-mg-clock" role="timer" aria-label={gameCopy('top.clockAria', { n: Math.ceil(msLeft / 1000) })}>
          <Text variant="label" tone={msLeft <= 5_000 ? 'danger' : 'primary'} numeric>
            {miniClock(msLeft)}
          </Text>
        </span>
      </div>
      <div className="tubu-mg-track" role="progressbar" aria-label={gameCopy('progress.aria', { n: done, m: total })} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <div className="tubu-mg-fill" style={{ width: total ? `${(done / total) * 100}%` : '0%' }} />
      </div>
      {!rewarded && <span className="tubu-mg-chip">{gameCopy('chip.noReward')}</span>}
    </div>
  );
}

/**
 * Khung ván dùng chung của game mini (chunk lười `mini-round-shell`): thanh trên (tên, chuỗi ngày ở Đố Xanh), tiến độ và đồng hồ, vùng chơi,
 * màn kết quả, lỗi và quá hạn. Logic chuyển pha ở `roundReducer` (app-core), bàn chơi từng game tải lười riêng.
 */
export default function MiniRoundShell({ game }: { game: PlayableMiniGame }) {
  const navigate = useSmartNavigate();
  const login = useLoginWithNotice();
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const todayQ = useQuery({ ...miniTodayQuery(coreHttp, authed, refreshSession), enabled: phase !== 'loading' });
  const streakQ = useQuery({ queryKey: ['loyalty-checkin'], queryFn: getDailyCheckInStatus, enabled: authed && game === 'daily_quiz' });
  const { state, dispatch, start: startRound } = useMiniRound(game, authed);
  const [status, setStatus] = useState<MiniBoardStatus | null>(null);
  const start = () => {
    setStatus(null);
    startRound();
  };
  const onStatus = useCallback(
    (s: MiniBoardStatus) =>
      setStatus((prev) => (prev && prev.done === s.done && prev.total === s.total && Math.ceil(prev.msLeft / 1000) === Math.ceil(s.msLeft / 1000) ? prev : s)),
    [],
  );
  const onFinish = useCallback((answers: unknown[]) => dispatch({ type: 'finish', answers, now: Date.now() }), [dispatch]);
  const back = () => navigate(GAME_PATH);
  useEffect(() => {
    if (state.phase === 'playing') void loadResult();
  }, [state.phase]);

  const title = miniGameTitle(game, usePublicConfig().seasonalTheme === 'christmas');
  const streak = state.result?.checkIn?.streakDays ?? streakQ.data?.streakDays ?? 0;
  const disabled = (todayQ.isError && isMiniDisabled(todayQ.error)) || (todayQ.isSuccess && !todayQ.data.games.some((g) => g.game === game));
  const intro = miniIntroReward(todayQ.data, game);
  const Board = BOARDS[game];
  const content = state.round?.content;

  let body;
  if (state.phase === 'idle' || state.phase === 'starting') {
    body = disabled ? (
      <div data-testid="mini-disabled">
        <EmptyState art="sprout" heading={gameCopy('error.disabled')} ctaLabel={gameCopy('result.done')} onCta={back} />
      </div>
    ) : (
      <div className="tubu-mg-panel tubu-mg-intro" data-testid="mini-intro">
        <span className="tubu-mg-intro-art" aria-hidden>
          <Icon icon={Sprout} size="lg" tone="brand" />
        </span>
        <Text variant="body-md" as="p">
          {miniGameRules(game)}
        </Text>
        {!intro.rewarded && todayQ.isSuccess && (
          <span className="tubu-mg-chip" data-testid="mini-no-reward">
            {gameCopy('intro.noReward')}
          </span>
        )}
        <ul className="tubu-mg-lines">
          {intro.lines.map((l) => (
            <li key={l}>
              <Text variant="body-sm" tone="secondary" as="span">
                {l}
              </Text>
            </li>
          ))}
        </ul>
        <Button fullWidth size="lg" loading={state.phase === 'starting'} disabled={todayQ.isPending} onPress={start}>
          {gameCopy('intro.start')}
        </Button>
      </div>
    );
  } else if ((state.phase === 'playing' || state.phase === 'submitting') && state.round && content) {
    body = (
      <>
        <StatusBar game={game} status={status} rewarded={state.round.rewarded} />
        {state.phase === 'playing' ? (
          <Suspense fallback={skeleton}>
            <Board content={content as never} onFinish={onFinish} onStatus={onStatus} />
          </Suspense>
        ) : (
          <div className="tubu-mg-panel" role="status" aria-live="polite">
            <Text variant="body-md" as="p">
              {gameCopy(state.attempts > 1 ? 'submitRetry' : 'submitting')}
            </Text>
          </div>
        )}
      </>
    );
  } else if (state.phase === 'result' && state.result) {
    body = (
      <Suspense fallback={skeleton}>
        <MiniResult game={game} state={state} onDone={back} onLogin={() => void login()} onAgain={start} />
      </Suspense>
    );
  } else if (state.phase === 'expired') {
    body = (
      <div role="alert" data-testid="mini-expired">
        <EmptyState art="leaf" heading={gameCopy('expired.title')} body={gameCopy('expired.body')} ctaLabel={gameCopy('error.newRound')} onCta={start} />
      </div>
    );
  } else {
    const view = miniFailureView(state.failure ?? 'network', state.failedStep ?? 'start');
    const act = { retry: () => dispatch({ type: 'retry', now: Date.now() }), new: start, back, login: () => void login() }[view.action];
    const label = { new: 'error.newRound', back: 'result.done', login: 'result.login' } as const;
    body = (
      <div role="alert" data-testid="mini-error">
        {(state.failure ?? 'network') === 'network' || state.failure === 'too_fast' ? (
          <ErrorState variant="inline" title={state.failedStep === 'submit' ? 'Chưa gửi được' : undefined} message={view.message} onRetry={act} />
        ) : (
          view.action !== 'retry' && <EmptyState art="leaf" heading={view.message} ctaLabel={gameCopy(label[view.action])} onCta={act} />
        )}
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title={title}
        actions={
          game === 'daily_quiz' && streak > 0 ? (
            <span className="tubu-mg-chip" data-tone="brand" data-testid="mini-streak">
              {gameCopy('top.streak', { n: streak })}
            </span>
          ) : undefined
        }
      />
      <div className="tubu-mg-shell" data-game={game} data-phase={state.phase}>
        <div className="tubu-mg-main">{body}</div>
      </div>
    </>
  );
}
