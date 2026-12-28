import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarCheck, Check, Gift, Share2, ShoppingBag, Store, UserPlus, type LucideIcon } from 'lucide-react';
import { prefersReducedMotion } from '@tubutree/app-core/commerce/wheel-fx';
import { TASK_LEAVE_MS, WHEEL_CHANNELS, collapseRow, taskWindow, wheelTaskCopy, type WheelOwnTask, type WheelTask } from '@tubutree/app-core/commerce/wheel-tasks';
import { ui, uiBar } from '@/lib/guest-ui';

const OWN_ICON: Record<WheelOwnTask, LucideIcon> = { checkin: CalendarCheck, view: Store, invite: UserPlus, order: ShoppingBag, share: Share2, other: Gift };

/** Logo kênh; việc trong Tubu Tree dùng biểu tượng nét. Tên kênh thường đã nằm trong tên nút nên logo chỉ là trang trí; `named`: dòng không còn nút thì logo tự nói tên kênh. */
export function TaskLogo({ channel, named }: { channel: WheelTask['channel']; named?: boolean }) {
  if (channel in OWN_ICON) {
    const Icon = OWN_ICON[channel as WheelOwnTask];
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--color-action-secondary-bg)] text-[color:var(--color-action-secondary-fg)]">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }
  const c = WHEEL_CHANNELS[channel as keyof typeof WHEEL_CHANNELS];
  return (
    <svg viewBox="0 0 24 24" {...(named ? { role: 'img', 'aria-label': c.label } : { 'aria-hidden': true })} className="h-7 w-7 shrink-0">
      <rect width="24" height="24" rx="6" fill={c.bg} />
      {c.shapes.map((s) => (
        <path key={s.d} d={s.d} fill={s.fill ?? 'none'} stroke={s.stroke} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

type TaskRowProps = Pick<WheelTask, 'channel' | 'name' | 'hint' | 'reward'> & { note?: ReactNode; children?: ReactNode };

/**
 * Một nhiệm vụ: 3 cột cố định (logo, chữ, nút), phần chữ cao tối đa hai dòng ở máy 360px. Có dòng phụ thì chữ xếp kiểu flex-wrap: số lượt đứng cạnh tên,
 * tên dài quá thì số lượt xuống đứng đầu dòng phụ (dòng phụ chừa đúng 2rem cho nó) chứ không chiếm thêm một dòng.
 * `done`: chữ thay nút trong lúc dòng rời đi. `note`: lời báo ngay dưới dòng vừa bấm.
 */
function TaskRow({ channel, name, hint, reward, done, note, children }: TaskRowProps & { done?: string }) {
  const pill = reward && (
    <span title={`${reward} lượt`} className="whitespace-nowrap rounded-full bg-[var(--color-promo-bg)] px-1.5 text-caption font-semibold tabular-nums text-[color:var(--color-promo-fg)]">
      {reward}
    </span>
  );
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (done && ref.current && !prefersReducedMotion()) collapseRow(ref.current);
  }, [done]);
  return (
    <li ref={ref} data-done={done ? '' : undefined}>
      <div className="grid min-h-12 grid-cols-[1.75rem_minmax(0,1fr)_6rem] items-center gap-2">
        <span>
          <TaskLogo channel={channel} named={!!done} />
        </span>
        {hint ? (
          <span className="flex min-w-0 flex-wrap items-center gap-x-1 py-1">
            <span className="text-sm font-medium text-[color:var(--color-text-primary)]">{name}</span>
            {pill}
            <span className="grow basis-[calc(100%-2rem)] text-caption text-[color:var(--color-text-secondary)]">{hint}</span>
          </span>
        ) : (
          <span className="min-w-0 py-1 text-sm font-medium text-[color:var(--color-text-primary)]">
            {name} {pill}
          </span>
        )}
        <span className="grid">
          {done ? (
            <span className="inline-flex items-center justify-center gap-1 whitespace-nowrap text-caption text-[color:var(--color-text-secondary)]">
              <Check className="h-4 w-4" aria-hidden="true" />
              {done}
            </span>
          ) : (
            children
          )}
        </span>
      </div>
      {note}
    </li>
  );
}

export interface TaskItem {
  key: string;
  done: boolean;
  ready?: boolean;
  doneLabel: string;
  row: TaskRowProps;
}

/** Khoá vừa chuyển sang xong trong lúc màn đang mở; việc đã xong từ lúc mở màn thì không tính. */
function useLeaving(doneKeys: string[]): ReadonlySet<string> {
  const signature = doneKeys.join(' ');
  const [gone, setGone] = useState(() => new Set(doneKeys));
  useEffect(() => {
    const t = setTimeout(() => setGone(new Set(signature.split(' '))), TASK_LEAVE_MS);
    return () => clearTimeout(t);
  }, [signature]);
  return new Set(doneKeys.filter((k) => !gone.has(k)));
}

/** Chỉ việc chưa làm, tối đa 5 dòng, còn lại sau nút Xem thêm. */
export function TaskList({ items }: { items: readonly TaskItem[] }) {
  const leaving = useLeaving(items.filter((i) => i.done).map((i) => i.key));
  const [expanded, setExpanded] = useState(false);
  const { shown, more, allDone } = taskWindow(items, leaving, expanded);
  return (
    <>
      <ul>
        {shown.map((i) => (
          <TaskRow key={i.key} {...i.row} done={i.done ? i.doneLabel : undefined} />
        ))}
      </ul>
      {more > 0 && (
        <button type="button" className={`${ui.btnSecondary} mt-2 w-full`} onClick={() => setExpanded(true)}>
          {wheelTaskCopy.more(more)}
        </button>
      )}
      {allDone && <p className="mt-2 text-sm text-[color:var(--color-text-secondary)]">{wheelTaskCopy.allDone}</p>}
    </>
  );
}

/** Nút của dòng nhiệm vụ: đệm hẹp, rộng bằng cột, chữ không xuống hàng. */
export const taskButton = (strong: boolean) => `${(strong ? uiBar.primary : uiBar.secondary).replace('px-3', 'px-1')} whitespace-nowrap`;
export const taskCard = 'mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
export const taskTitle = ui.blockTitle;
