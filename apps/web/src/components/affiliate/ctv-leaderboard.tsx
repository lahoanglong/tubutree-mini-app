'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { setCtvLeaderboardOptIn, type CtvLeaderboard, type CtvLeaderboardPeriod } from '@tubutree/app-core/api/affiliate';
import { ctvLeaderboardQuery } from '@tubutree/app-core/queries/affiliate';
import { CTV_RANK_COPY as C, CTV_RANK_PERIODS, rankMeLine, rankMonthLabel, rankOptInHint, rankOrdersText, rankPrizeText, rankRowAria, rankRuleText } from '@tubutree/app-core/ctv-leaderboard';
import { coreHttp } from '@/lib/core-http';
import { loadErrorText } from '@/lib/error-text';
import { settleWithin } from '@/lib/settle-within';
import { ui } from '@/lib/guest-ui';
import { phoneFlatCard, phoneSectionTitle } from '@/lib/phone-ui';
import { Badge } from '@/components/mini/badge';
import { Chip } from '@/components/mini/chip';
import { Skeleton } from '@/components/mini/skeleton';
import { Text } from '@/components/mini/text';
import { ErrorState } from '@/components/ui/error-state';

const LEADERBOARD_KEY = ['affiliate-leaderboard'] as const;
const CARD = `${ui.card} ${phoneFlatCard} p-4`;

/**
 * Tab "Xếp hạng" của trang CTV, cùng thành phần và số đo với Mini (apps/miniapp/src/components/affiliate/ctv-leaderboard.tsx,
 * css/ctv-leaderboard.css). Chữ và luật hiển thị ở app-core/ctv-leaderboard.ts; thưởng chỉ hiển thị, admin trao sau.
 */
export function CtvLeaderboardPanel() {
  const [period, setPeriod] = useState<CtvLeaderboardPeriod>('current');
  const q = useQuery({ ...ctvLeaderboardQuery(coreHttp, period), staleTime: 30_000 });
  const data = q.data;

  return (
    <>
      <section aria-labelledby="ctv-rank-title" className={CARD}>
        <div data-testid="ctv-leaderboard" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Trophy className="h-4 w-4 shrink-0 text-forest-600" aria-hidden="true" />
              <h2 id="ctv-rank-title" className={`${ui.sectionTitle} ${phoneSectionTitle}`}>
                {C.title}
              </h2>
            </div>
            {data && (
              <Text variant="caption" tone="tertiary">
                {rankMonthLabel(data.monthKey)}
              </Text>
            )}
          </div>

          <div role="group" aria-label={C.periodLabel} className="flex gap-2">
            {CTV_RANK_PERIODS.map((p) => (
              <Chip
                key={p.key}
                selected={period === p.key}
                onPress={() => {
                  if (period !== p.key) setPeriod(p.key);
                }}
              >
                {p.label}
              </Chip>
            ))}
          </div>

          {q.isError && !data ? (
            <ErrorState variant="inline" message={loadErrorText(q.error)} onRetry={() => q.refetch()} />
          ) : !data ? (
            <div className="flex flex-col gap-2" aria-hidden="true">
              <Skeleton height={40} />
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} height={36} />
              ))}
            </div>
          ) : (
            <LeaderboardBody data={data} />
          )}

          <Text variant="caption" tone="tertiary" as="p" className="m-0">
            {data ? `${rankRuleText(data)} ${C.prizeNote}` : C.prizeNote}
          </Text>
        </div>
      </section>
      {data && <OptInCard me={data.me} />}
    </>
  );
}

function LeaderboardBody({ data }: { data: CtvLeaderboard }) {
  return (
    <>
      <div
        data-testid="ctv-leaderboard-me"
        className="rounded-control border border-[var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)] px-3 py-2.5"
      >
        <Text variant="body-sm" as="p" className="m-0">
          {rankMeLine(data)}
        </Text>
      </div>
      {data.rows.length === 0 ? (
        <Text variant="body-sm" tone="secondary" as="p" className="m-0">
          {data.period === 'previous' ? C.emptyPrevious : C.empty}
        </Text>
      ) : (
        <ol data-testid="ctv-leaderboard-rows" className="m-0 flex list-none flex-col gap-1 p-0">
          {data.rows.map((r) => (
            <li
              key={r.rank}
              data-me={r.isMe || undefined}
              className={`relative box-border flex min-h-12 items-center gap-2.5 rounded-control border px-2 py-1.5 ${
                r.isMe ? 'border-[var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)]' : 'border-transparent'
              }`}
            >
              <span className="sr-only">{rankRowAria(r)}</span>
              <span
                aria-hidden="true"
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[length:var(--type-body-sm-size)] font-bold tabular-nums ${
                  r.rank <= 3 ? 'bg-[var(--color-action-primary-bg)] text-[var(--color-action-primary-fg)]' : 'bg-[var(--color-bg-canvas)] text-[var(--color-text-secondary)]'
                }`}
              >
                {r.rank}
              </span>
              <div aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-1.5">
                <Text variant="body-sm" className="truncate font-semibold">
                  {r.label}
                </Text>
                {r.isMe && (
                  <Badge tone="brand" size="sm">
                    {C.you}
                  </Badge>
                )}
              </div>
              <div aria-hidden="true" className="shrink-0 text-right">
                <Text variant="body-sm" as="div" numeric className="font-semibold">
                  {rankOrdersText(r.deliveredOrders)}
                </Text>
                {r.prizePoints > 0 && (
                  <Text variant="caption" tone="brand" as="div" numeric>
                    {rankPrizeText(r.prizePoints)}
                  </Text>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/**
 * Công tắc hiện tên. Khoá từ lúc chạm tới khi bảng tải lại xong. Lưu xong thì sửa ngay `me.optIn` trong mọi bảng đã tải (tháng này, tháng trước):
 * công tắc không kẹt ở trạng thái cũ khi tải lại chậm hay lỗi; tên trên dòng của mình đổi khi bảng tải lại xong.
 */
function OptInCard({ me }: { me: CtvLeaderboard['me'] }) {
  const qc = useQueryClient();
  const lock = useRef(false);
  const [failed, setFailed] = useState(false);
  const save = useMutation({
    mutationFn: (optIn: boolean) => setCtvLeaderboardOptIn(coreHttp, optIn),
    onMutate: () => setFailed(false),
    onSuccess: (res) => {
      qc.setQueriesData<CtvLeaderboard>({ queryKey: LEADERBOARD_KEY }, (old) => (old ? { ...old, me: { ...old.me, optIn: res.optIn } } : old));
      return settleWithin(qc.invalidateQueries({ queryKey: LEADERBOARD_KEY }));
    },
    onError: () => setFailed(true),
    onSettled: () => {
      lock.current = false;
    },
  });
  const busy = save.isPending;
  const toggle = () => {
    if (lock.current) return;
    lock.current = true;
    save.mutate(!me.optIn);
  };
  return (
    <section aria-label={C.optInLabel} className={CARD}>
      <button
        type="button"
        role="switch"
        aria-checked={me.optIn}
        aria-disabled={busy || undefined}
        data-testid="ctv-leaderboard-optin"
        onClick={toggle}
        className={`flex min-h-11 w-full items-center justify-between gap-3 text-left ${busy ? 'cursor-default opacity-60' : ''}`}
      >
        <Text variant="body-sm" className="font-semibold">
          {C.optInLabel}
        </Text>
        <span
          aria-hidden="true"
          className={`relative h-[1.625rem] w-11 shrink-0 rounded-full transition-colors ${me.optIn ? 'bg-[var(--color-action-primary-bg)]' : 'bg-[var(--color-border-strong)]'}`}
        >
          <span
            className={`absolute top-[0.1875rem] h-5 w-5 rounded-full bg-[var(--color-bg-surface)] shadow-e1 transition-all ${me.optIn ? 'left-[1.3125rem]' : 'left-[0.1875rem]'}`}
          />
        </span>
      </button>
      <Text variant="caption" tone="secondary" as="p" className="mb-0 mt-1" data-testid="ctv-leaderboard-optin-hint">
        {rankOptInHint(me)}
      </Text>
      {failed && (
        <p role="alert" className="mb-0 mt-1 text-[length:var(--type-caption-size)] text-[var(--color-text-danger)]">
          {C.optInError}
        </p>
      )}
    </section>
  );
}
