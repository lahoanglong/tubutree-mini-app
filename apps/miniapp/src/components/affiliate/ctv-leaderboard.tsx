import '../../css/ctv-leaderboard.css';
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'zmp-ui';
import { Trophy } from 'lucide-react';
import { setCtvLeaderboardOptIn, type CtvLeaderboard, type CtvLeaderboardPeriod } from '@tubutree/app-core/api/affiliate';
import { ctvLeaderboardQuery } from '@tubutree/app-core/queries/affiliate';
import { CTV_RANK_COPY as C, CTV_RANK_PERIODS, rankMeLine, rankMonthLabel, rankOptInHint, rankOrdersText, rankPrizeText, rankRowAria, rankRuleText } from '@tubutree/app-core/ctv-leaderboard';
import { coreHttp } from '../../services/core-http';
import { getLoadErrorMessage } from '../../services/api';
import { haptic } from '../../utils/haptic';
import { settleWithin } from '../../utils/settle-within';
import { Badge } from '../ui/badge';
import { Card } from '../ui/card';
import { Chip } from '../ui/chip';
import { ErrorState } from '../ui/empty-state';
import { Icon } from '../ui/icon';
import { Skeleton } from '../ui/skeleton';
import { SR_ONLY } from '../ui/sr-only';
import { Heading, Text } from '../ui/text';

const LEADERBOARD_KEY = ['affiliate-leaderboard'] as const;

/**
 * Tab "Xếp hạng" của trang CTV: 10 CTV dẫn đầu theo đơn đã giao trong tháng, chọn tháng này / tháng trước, và công tắc hiện tên mình.
 * Chữ và luật hiển thị ở app-core/ctv-leaderboard.ts (web dùng chung); thưởng chỉ hiển thị, admin trao sau. Số đo ở css/ctv-leaderboard.css.
 */
export function CtvLeaderboardPanel() {
  const [period, setPeriod] = useState<CtvLeaderboardPeriod>('current');
  const q = useQuery({ ...ctvLeaderboardQuery(coreHttp, period), staleTime: 30_000 });
  const data = q.data;

  return (
    <>
      <Card padding={16} className="tubu-rank-card">
        <div data-testid="ctv-leaderboard" className="tubu-rank-stack">
          <div className="tubu-rank-head">
            <div className="tubu-rank-title">
              <Icon icon={Trophy} size="sm" tone="brand" />
              <Heading variant="title-sm" as="h2" font="ui">
                {C.title}
              </Heading>
            </div>
            {data && (
              <Text variant="caption" tone="tertiary">
                {rankMonthLabel(data.monthKey)}
              </Text>
            )}
          </div>

          <div role="group" aria-label={C.periodLabel} className="tubu-rank-periods">
            {CTV_RANK_PERIODS.map((p) => (
              <Chip
                key={p.key}
                selected={period === p.key}
                onPress={() => {
                  if (period === p.key) return;
                  haptic('light');
                  setPeriod(p.key);
                }}
              >
                {p.label}
              </Chip>
            ))}
          </div>

          {q.isError && !data ? (
            <ErrorState variant="inline" message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />
          ) : !data ? (
            <div className="tubu-rank-skeleton" aria-hidden>
              <Skeleton height={40} />
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} height={36} />
              ))}
            </div>
          ) : (
            <LeaderboardBody data={data} />
          )}

          <Text variant="caption" tone="tertiary" as="p" className="tubu-rank-text">
            {data ? `${rankRuleText(data)} ${C.prizeNote}` : C.prizeNote}
          </Text>
        </div>
      </Card>
      {data && <OptInCard me={data.me} />}
    </>
  );
}

function LeaderboardBody({ data }: { data: CtvLeaderboard }) {
  return (
    <>
      <div data-testid="ctv-leaderboard-me" className="tubu-rank-me">
        <Text variant="body-sm" as="p" className="tubu-rank-text">
          {rankMeLine(data)}
        </Text>
      </div>
      {data.rows.length === 0 ? (
        <Text variant="body-sm" tone="secondary" as="p" className="tubu-rank-text">
          {data.period === 'previous' ? C.emptyPrevious : C.empty}
        </Text>
      ) : (
        <ol data-testid="ctv-leaderboard-rows" className="tubu-rank-list">
          {data.rows.map((r) => (
            <li key={r.rank} className="tubu-rank-row" data-me={r.isMe || undefined}>
              <span style={SR_ONLY}>{rankRowAria(r)}</span>
              <span aria-hidden className="tubu-rank-no" data-podium={r.rank <= 3 || undefined}>
                {r.rank}
              </span>
              <div aria-hidden className="tubu-rank-who">
                <Text variant="body-sm" className="tubu-rank-name">
                  {r.label}
                </Text>
                {r.isMe && (
                  <Badge tone="brand" size="sm">
                    {C.you}
                  </Badge>
                )}
              </div>
              <div aria-hidden className="tubu-rank-score">
                <Text variant="body-sm" as="div" numeric style={{ fontWeight: 600 }}>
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
  const { openSnackbar } = useSnackbar();
  const lock = useRef(false);
  const save = useMutation({
    mutationFn: (optIn: boolean) => setCtvLeaderboardOptIn(coreHttp, optIn),
    onSuccess: (res) => {
      qc.setQueriesData<CtvLeaderboard>({ queryKey: LEADERBOARD_KEY }, (old) => (old ? { ...old, me: { ...old.me, optIn: res.optIn } } : old));
      return settleWithin(qc.invalidateQueries({ queryKey: LEADERBOARD_KEY }));
    },
    onError: () => openSnackbar({ text: C.optInError, type: 'error' }),
    onSettled: () => {
      lock.current = false;
    },
  });
  const busy = save.isPending;
  const toggle = () => {
    if (lock.current) return;
    lock.current = true;
    haptic('light');
    save.mutate(!me.optIn);
  };
  return (
    <Card padding={16} className="tubu-rank-card">
      <div
        role="switch"
        aria-checked={me.optIn}
        aria-label={C.optInLabel}
        aria-disabled={busy || undefined}
        tabIndex={0}
        className="tubu-press tubu-rank-switch"
        data-testid="ctv-leaderboard-optin"
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <Text variant="body-sm" style={{ fontWeight: 600 }}>
          {C.optInLabel}
        </Text>
        <span aria-hidden className="tubu-rank-track">
          <span className="tubu-rank-thumb" />
        </span>
      </div>
      <Text variant="caption" tone="secondary" as="p" className="tubu-rank-hint" data-testid="ctv-leaderboard-optin-hint">
        {rankOptInHint(me)}
      </Text>
    </Card>
  );
}
