import type { WheelMission, WheelMissionGroup } from '@tubutree/app-core/api/event-wheel';
import { isMapsMission, taskProgress, wheelTaskCopy, wheelTasks } from '@tubutree/app-core/commerce/wheel-tasks';
import { isAllowedExternalUrl } from '../../services/zmp-bridge';
import { Button } from '../ui/button';
import { Heading, Text } from '../ui/text';
import { TaskList, TaskLogo, taskButtonStyle, taskCard } from './task-row';

/** Mọi nhiệm vụ của vòng quay trong một thẻ, kèm tiến độ. */
export function MissionList({
  groups,
  elapsedMs,
  pending,
  disabled,
  onAct,
}: {
  groups: WheelMissionGroup[];
  elapsedMs: number;
  pending: string | null;
  disabled: boolean;
  onAct: (mission: WheelMission, kind: string) => unknown;
}) {
  const tasks = wheelTasks(groups, elapsedMs);
  if (tasks.length === 0) return null;
  const p = taskProgress(tasks);
  const toCopy = tasks.filter((t) => t.kind === 'open' && t.mission.url && !isAllowedExternalUrl(t.mission.url));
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
      {toCopy.length > 0 && (
        <Text as="p" variant="caption" tone="secondary">
          {toCopy.every((t) => isMapsMission(t.code)) ? wheelTaskCopy.copyNoteMaps : wheelTaskCopy.copyNote}
        </Text>
      )}
      <TaskList
        items={tasks.map((t) => {
          // Chính sách Zalo cấm Mini App mở trang ngoài: kênh ngoài Zalo chỉ chép link, nên nút nói đúng việc đó.
          const text = t.kind === 'open' && t.mission.url && !isAllowedExternalUrl(t.mission.url) ? wheelTaskCopy.copyLink : t.button;
          return {
            key: t.code,
            done: t.kind === 'done',
            ready: t.kind === 'claim',
            doneLabel: t.button,
            row: {
              channel: t.channel,
              name: t.name,
              hint: t.hint,
              reward: t.reward,
              children: (
                <Button
                  variant={t.kind === 'claim' ? 'primary' : 'secondary'}
                  style={taskButtonStyle}
                  aria-label={text + t.aria.slice(t.button.length)}
                  disabled={t.kind === 'wait' || disabled || (pending !== null && pending !== t.code)}
                  loading={pending === t.code}
                  onPress={() => void onAct(t.mission, t.kind)}
                >
                  {text}
                </Button>
              ),
            },
          };
        })}
      />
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
