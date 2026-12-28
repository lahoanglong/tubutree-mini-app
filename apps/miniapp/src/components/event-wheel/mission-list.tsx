import type { WheelMission, WheelMissionGroup } from '@tubutree/app-core/api/event-wheel';
import { taskProgress, wheelTaskCopy, wheelTasks } from '@tubutree/app-core/commerce/wheel-tasks';
import { isAllowedExternalUrl } from '../../services/zmp-bridge';
import { Button } from '../ui/button';
import { Heading, Text } from '../ui/text';
import { TaskButton, TaskLogo, TaskRow, plainList, taskCard } from './task-row';

/** Mọi nhiệm vụ của vòng quay trong một thẻ, kèm tiến độ. `keep`: việc vừa nhận lượt, chưa xuống cuối để dòng khác không trượt vào dưới ngón tay khách. */
export function MissionList({
  groups,
  elapsedMs,
  keep,
  pending,
  disabled,
  onAct,
}: {
  groups: WheelMissionGroup[];
  elapsedMs: number;
  keep?: string;
  pending: string | null;
  disabled: boolean;
  onAct: (mission: WheelMission, kind: string) => unknown;
}) {
  const tasks = wheelTasks(groups, keep, elapsedMs);
  if (tasks.length === 0) return null;
  const p = taskProgress(tasks);
  return (
    <section aria-label={wheelTaskCopy.title} style={taskCard}>
      <div className="flex items-center" style={{ justifyContent: 'space-between' }}>
        <Heading variant="title-sm" font="ui">{wheelTaskCopy.title}</Heading>
        <Text variant="caption" tone="secondary" numeric>
          {p.text}
        </Text>
      </div>
      <div aria-hidden="true" style={{ margin: '.5rem 0 .25rem', height: '.375rem', borderRadius: '.375rem', overflow: 'hidden', background: 'var(--color-bg-canvas)' }}>
        <div style={{ height: '100%', width: `${(p.done / p.total) * 100}%`, background: 'var(--color-action-primary-bg)' }} />
      </div>
      <ul style={plainList}>
        {tasks.map((t) => {
          // Chính sách Zalo cấm Mini App mở trang ngoài: kênh ngoài Zalo chỉ chép link, nên nút nói đúng việc đó.
          const text = t.kind === 'open' && t.mission.url && !isAllowedExternalUrl(t.mission.url) ? wheelTaskCopy.copyLink : t.button;
          return (
            <TaskRow key={t.code} channel={t.channel} name={t.name} reward={t.reward} done={t.kind === 'done' && t.button}>
              <TaskButton
                strong={t.kind === 'claim'}
                aria-label={t.aria.replace(t.button, text)}
                disabled={t.kind === 'wait' || disabled || (pending !== null && pending !== t.code)}
                loading={pending === t.code}
                onPress={() => void onAct(t.mission, t.kind)}
              >
                {text}
              </TaskButton>
            </TaskRow>
          );
        })}
      </ul>
    </section>
  );
}

/** Nói rõ lượt Google Maps tính cho việc gì, kèm đường lùi về trang cửa hàng. Đứng ngoài thẻ nhiệm vụ, bấm không cộng lượt. */
export function StoreReviewCard({ onCopy }: { onCopy: () => unknown }) {
  return (
    <section aria-label={wheelTaskCopy.mapsTitle} className="flex" style={{ ...taskCard, gap: '.75rem' }}>
      <TaskLogo channel="maps" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <Heading variant="title-sm" font="ui">{wheelTaskCopy.mapsTitle}</Heading>
        <Text as="p" variant="body-sm" tone="secondary" style={{ marginTop: '.25rem' }}>
          {wheelTaskCopy.mapsNote}
        </Text>
        <Button variant="secondary" style={{ marginTop: '.75rem' }} onPress={() => void onCopy()}>
          {wheelTaskCopy.mapsStoreCopy}
        </Button>
      </div>
    </section>
  );
}
