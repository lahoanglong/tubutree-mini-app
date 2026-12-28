import { useId, useRef, useState } from 'react';
import { nextMilestoneRows } from '@tubutree/app-core/ctv-dashboard';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'zmp-ui';
import { Check, Trophy } from 'lucide-react';
import { claimCtvMilestone, type CtvMilestoneItem, type CtvMilestonesResponse } from '../../services/affiliate-api';
import { getErrorMessage, isOutcomeUnknown, isStaleStateError } from '../../services/api';
import { formatPoints, formatVnd } from '../../utils/format';
import { haptic } from '../../utils/haptic';
import { settleWithin } from '../../utils/settle-within';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Icon } from '../ui/icon';
import { ProgressBar } from '../ui/progress-bar';
import { Text } from '../ui/text';
import { milestoneStatusText, monthLabel, revenueRuleText } from './milestone-copy';

interface ClaimTarget {
  id: string;
  month: string;
  title: string;
  points: number;
}

interface ClaimFailure {
  id: string;
  month: string;
  title: string;
  message: string;
}

const BOLD = { fontWeight: 600 } as const;

const toTargets = (items: CtvMilestoneItem[], month: string): ClaimTarget[] =>
  items.filter((m) => m.canClaim).map((m) => ({ id: m.id, month, title: m.title, points: m.rewardPoints }));

/**
 * Thưởng mốc doanh số tháng (Điểm Xanh): mỗi mốc một dòng gọn, và "Nhận tất cả" khi có từ hai mốc nhận được.
 * Nhận tất cả chỉ gọi lần lượt API nhận từng mốc sẵn có (không có API gộp), tháng trước trước vì hết hạn sớm hơn;
 * mốc nào lỗi thì báo đúng tên mốc và tháng, các mốc còn lại vẫn được nhận.
 */
export function MilestoneRewards({ data }: { data: CtvMilestonesResponse }) {
  const { openSnackbar } = useSnackbar();
  const qc = useQueryClient();
  const [failures, setFailures] = useState<ClaimFailure[]>([]);
  const [showAll, setShowAll] = useState(false);
  const listId = useId();
  // Khoá đồng bộ dùng chung cho "Nhận thưởng" và "Nhận tất cả": `busy` chỉ đổi sau lần vẽ kế, hai cú chạm trong cùng một nhịp sẽ gọi API hai lần.
  // Khoá nhả ở onSettled, tức sau khi danh sách mốc tải lại xong (có hạn chờ): nhả sớm hơn thì dòng còn cũ vẫn có nút
  // "Nhận thưởng", chạm tiếp lúc đó chỉ ra câu lỗi "đã nhận rồi" dù điểm đã cộng.
  const claimingRef = useRef(false);
  const release = () => {
    claimingRef.current = false;
  };

  const prev = data.previousMonth;
  const targets = [...(prev ? toTargets(prev.milestones, prev.monthKey) : []), ...toTargets(data.milestones, data.monthKey)];

  const refreshMilestones = () => qc.invalidateQueries({ queryKey: ['affiliate-milestones'] });
  // Thưởng cộng Điểm Xanh (lô thường): làm mới số điểm ở hub/Ví/Điểm Xanh (['loyalty']).
  const refreshBalances = () => qc.invalidateQueries({ queryKey: ['loyalty'] });

  const claimOne = useMutation({
    mutationFn: (t: ClaimTarget) => claimCtvMilestone(t.id, t.month),
    onMutate: () => setFailures([]),
    onSuccess: (res) => {
      haptic('heavy');
      openSnackbar({ text: res.message || 'Đã nhận thưởng mốc thành công!', type: 'success' });
      void refreshBalances();
      return settleWithin(refreshMilestones());
    },
    onError: (e) => {
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
      // Lỗi "đã nhận"/"chưa đạt" (400/404/409) → trạng thái trên máy đã cũ, tải lại để nút khớp backend và giữ khoá tới khi về.
      // Mất mạng/quá hạn/401/5xx không nói gì về trạng thái thật: nhả khoá ngay, không tải lại.
      // Quá hạn/5xx: máy chủ có thể đã ghi nhận mốc trước khi trả lời, làm mới nền (không giữ khoá) để dòng không còn nút "Nhận" của mốc đã nhận.
      if (isOutcomeUnknown(e)) {
        void refreshMilestones();
        void refreshBalances();
      }
      if (!isStaleStateError(e)) return undefined;
      return settleWithin(refreshMilestones());
    },
    onSettled: release,
  });

  const claimAll = useMutation({
    mutationFn: async (list: ClaimTarget[]) => {
      const failed: ClaimFailure[] = [];
      for (const t of list) {
        try {
          await claimCtvMilestone(t.id, t.month);
        } catch (e) {
          failed.push({ id: t.id, month: t.month, title: t.title, message: getErrorMessage(e) });
        }
      }
      return { total: list.length, failed };
    },
    onMutate: () => setFailures([]),
    onSuccess: ({ total, failed }) => {
      setFailures(failed);
      const done = total - failed.length;
      if (done > 0) haptic('heavy');
      if (failed.length === 0) openSnackbar({ text: `Đã nhận ${done} mốc thưởng.`, type: 'success' });
      else if (done === 0) openSnackbar({ text: 'Chưa nhận được mốc nào. Xem lý do bên dưới.', type: 'error' });
      else
        openSnackbar({
          text: `Đã nhận ${done}/${total} mốc. Có ${failed.length} mốc chưa nhận được, xem bên dưới.`,
          type: 'warning',
        });
      // Không mốc nào nhận được thì điểm không đổi: khỏi tải lại Điểm Xanh vô ích.
      if (done > 0) void refreshBalances();
      return settleWithin(refreshMilestones());
    },
    onSettled: release,
  });

  if (data.milestones.length === 0 && targets.length === 0) return null;

  const busy = claimOne.isPending || claimAll.isPending;
  const totalPoints = targets.reduce((s, t) => s + t.points, 0);

  const startClaimOne = (t: ClaimTarget) => {
    if (busy || claimingRef.current) return;
    claimingRef.current = true;
    claimOne.mutate(t);
  };
  const startClaimAll = () => {
    if (busy || claimingRef.current) return;
    claimingRef.current = true;
    claimAll.mutate(targets);
  };

  const renderRow = (m: CtvMilestoneItem, month: string, revenue: number) => (
    <div
      key={`${month}:${m.id}`}
      data-testid="milestone-row"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        minHeight: 56,
        padding: '8px 0',
        borderBottom: '1px solid var(--color-border-subtle)',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <Text variant="body-sm" as="div" style={BOLD} data-testid="milestone-row-title">
          {m.title}
        </Text>
        <Text variant="caption" tone="tertiary" as="div" data-testid="milestone-row-meta">
          {milestoneStatusText(m, revenue)}
        </Text>
        {!m.achieved && (
          <div style={{ marginTop: 6 }}>
            <ProgressBar value={m.progressPct} max={100} ariaLabel={`${m.title}: tiến độ mốc thưởng`} />
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
        <Text variant="body-sm" tone="brand" style={BOLD}>
          +{formatPoints(m.rewardPoints)}
        </Text>
        {m.canClaim ? (
          <Button
            icon={Check}
            disabled={busy}
            loading={claimOne.isPending && claimOne.variables?.id === m.id && claimOne.variables?.month === month}
            onPress={() => startClaimOne({ id: m.id, month, title: m.title, points: m.rewardPoints })}
          >
            Nhận thưởng
          </Button>
        ) : m.claimed ? (
          <Badge size="sm">Đã nhận</Badge>
        ) : null}
      </div>
    </div>
  );

  return (
    <div data-testid="milestone-rewards" style={{ margin: '0 16px 12px' }}>
      <Card padding={16}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <div
            style={{
              display: 'grid',
              placeItems: 'center',
              width: 32,
              height: 32,
              flexShrink: 0,
              borderRadius: 'var(--radius-control)',
              background: 'var(--color-action-secondary-bg)',
            }}
          >
            <Icon icon={Trophy} size="md" tone="brand" />
          </div>
          <div>
            <Text variant="body-sm" as="div" style={BOLD} data-testid="milestone-title">
              Thưởng mốc doanh số tháng
            </Text>
            <Text variant="caption" tone="tertiary" as="div" data-testid="milestone-meta">
              {monthLabel(data.monthKey)} · Đã chốt {formatVnd(data.currentRevenue)}
            </Text>
          </div>
        </div>

        <Text variant="caption" tone="tertiary" as="div" style={{ marginBottom: 4 }} data-testid="milestone-note">
          {revenueRuleText(data.holdDays)}
        </Text>
        {data.pendingRevenue > 0 && (
          <Text variant="caption" tone="secondary" as="div" style={{ marginBottom: 8 }}>
            Đang chờ chốt: <b>{formatVnd(data.pendingRevenue)}</b> (đơn chưa giao hoặc đang trong thời gian giữ đổi/trả — chưa tính vào mốc)
          </Text>
        )}

        {targets.length >= 2 && (
          <Button
            fullWidth
            icon={Check}
            loading={claimAll.isPending}
            disabled={claimOne.isPending}
            onPress={startClaimAll}
            style={{ marginBottom: 8, paddingLeft: 'var(--space-inline-sm)', paddingRight: 'var(--space-inline-sm)' }}
          >
            {`Nhận tất cả (${targets.length} mốc, +${formatPoints(totalPoints)})`}
          </Button>
        )}

        {failures.length > 0 && (
          <div role="alert" style={{ marginBottom: 8 }}>
            {failures.map((f) => (
              <Text key={`${f.month}:${f.id}`} variant="caption" tone="danger" as="div">
                {f.title} ({monthLabel(f.month)}): {f.message}
              </Text>
            ))}
          </div>
        )}

        {prev && (
          <div>
            <Text variant="caption" tone="brand" as="div" style={{ ...BOLD, marginTop: 8 }}>
              Thưởng {monthLabel(prev.monthKey)} chưa nhận — nhận trước khi hết {monthLabel(data.monthKey)}
            </Text>
            {prev.milestones.map((m) => renderRow(m, prev.monthKey, prev.revenue))}
          </div>
        )}
        <div id={listId}>{(showAll ? data.milestones : nextMilestoneRows(data.milestones)).map((m) => renderRow(m, data.monthKey, data.currentRevenue))}</div>
        {data.milestones.length > nextMilestoneRows(data.milestones).length && (
          <button
            type="button"
            className="tubu-press"
            aria-expanded={showAll}
            aria-controls={listId}
            onClick={() => setShowAll((v) => !v)}
            style={{
              width: '100%',
              minHeight: 44,
              marginTop: 4,
              border: 'none',
              background: 'none',
              font: 'inherit',
              cursor: 'pointer',
            }}
          >
            <Text variant="body-sm" tone="brand" style={BOLD}>
              {showAll ? 'Thu gọn' : `Xem tất cả ${data.milestones.length} mốc`}
            </Text>
          </button>
        )}
      </Card>
    </div>
  );
}
