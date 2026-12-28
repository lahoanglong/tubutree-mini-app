import type { ReactNode } from 'react';
import type { WheelMission, WheelMissionGroup } from '@tubutree/app-core/api/event-wheel';
import { wheelCopy } from '@tubutree/app-core/commerce/event-wheel';
import { taskProgress, wheelTaskCopy, wheelTasks } from '@tubutree/app-core/commerce/wheel-tasks';
import { ui } from '@/lib/guest-ui';
import { TaskList, TaskLogo, taskButton, taskCard, taskTitle } from './task-row';

/** Mọi nhiệm vụ của vòng quay trong một thẻ, kèm tiến độ. `keep`: việc vừa bấm thành công; nó xong thì dòng đi mất nên lời báo lên đầu thẻ. */
export function MissionList({
  groups,
  elapsedMs,
  keep,
  pending,
  disabled,
  note,
  onAct,
}: {
  groups: WheelMissionGroup[];
  elapsedMs: number;
  keep?: string;
  pending: string | null;
  disabled: boolean;
  note: (code: string) => ReactNode;
  onAct: (mission: WheelMission, kind: string) => void;
}) {
  const tasks = wheelTasks(groups, elapsedMs);
  if (tasks.length === 0) return null;
  const p = taskProgress(tasks);
  return (
    <section aria-label={wheelTaskCopy.title} className={taskCard}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={taskTitle}>{wheelTaskCopy.title}</h3>
        <span className="text-caption tabular-nums text-[color:var(--color-text-secondary)]">{p.text}</span>
      </div>
      <div aria-hidden="true" className="mb-1 mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--color-bg-canvas)]">
        <div className="h-full rounded-full bg-[var(--color-action-primary-bg)]" style={{ width: `${(p.done / p.total) * 100}%` }} />
      </div>
      {tasks.some((t) => t.code === keep && t.kind === 'done') && note(keep!)}
      <TaskList
        items={tasks.map((t) => ({
          key: t.code,
          done: t.kind === 'done',
          ready: t.kind === 'claim',
          doneLabel: t.button,
          row: {
            channel: t.channel,
            name: t.name,
            hint: t.hint,
            reward: t.reward,
            note: t.kind === 'done' ? undefined : note(t.code),
            children: (
              <button
                type="button"
                aria-label={pending === t.code ? undefined : t.aria}
                className={taskButton(t.kind === 'claim')}
                disabled={t.kind === 'wait' || disabled || pending !== null}
                onClick={() => onAct(t.mission, t.kind)}
              >
                {pending === t.code ? wheelCopy.working : t.button}
              </button>
            ),
          },
        }))}
      />
    </section>
  );
}

/** Nói rõ lượt Google Maps tính cho việc gì, kèm đường lùi về trang cửa hàng. Đứng ngoài thẻ nhiệm vụ, bấm không cộng lượt. */
export function StoreReviewCard({ url }: { url: string }) {
  return (
    <section aria-label={wheelTaskCopy.mapsTitle} className={taskCard}>
      <div className="flex items-start gap-3">
        <TaskLogo channel="maps" />
        <div className="min-w-0 flex-1">
          <h3 className={taskTitle}>{wheelTaskCopy.mapsTitle}</h3>
          <p className="mt-1 text-sm text-[color:var(--color-text-secondary)]">{wheelTaskCopy.mapsNote}</p>
          <a href={url} target="_blank" rel="noopener noreferrer" className={`${ui.btnSecondary} mt-3`}>
            {wheelTaskCopy.mapsStore}
          </a>
        </div>
      </div>
    </section>
  );
}
