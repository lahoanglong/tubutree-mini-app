import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { CalendarCheck, Check, Gift, Share2, ShoppingBag, Store, UserPlus, type LucideIcon } from 'lucide-react';
import { prefersReducedMotion } from '@tubutree/app-core/commerce/wheel-fx';
import { TASK_LEAVE_MS, WHEEL_CHANNELS, collapseRow, taskWindow, wheelTaskCopy, type WheelOwnTask, type WheelTask } from '@tubutree/app-core/commerce/wheel-tasks';
import { Button } from '../ui/button';

const OWN_ICON: Record<WheelOwnTask, LucideIcon> = { checkin: CalendarCheck, view: Store, invite: UserPlus, order: ShoppingBag, share: Share2, other: Gift };

// Style viết tay như trang quay: lớp Tailwind mới chỉ dùng ở đây sẽ thêm luật vào CSS của gói đầu.
export const taskCard: CSSProperties = { margin: '.75rem 1rem 0', borderRadius: '1rem', background: 'var(--color-bg-surface)', padding: '1rem' };
export const plainList: CSSProperties = { listStyle: 'none', margin: 0, padding: 0 };
const logo: CSSProperties = { flexShrink: 0, width: '1.75rem', height: '1.75rem' };
const ownLogo: CSSProperties = { ...logo, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '.5rem', background: 'var(--color-action-secondary-bg)', color: 'var(--color-action-secondary-fg)' };
const line: CSSProperties = { display: 'grid', gridTemplateColumns: '1.75rem minmax(0,1fr) 6rem', alignItems: 'center', gap: '.5rem', minHeight: '3.25rem' };
const title: CSSProperties = { display: 'flex', alignItems: 'flex-start', columnGap: '.25rem', minWidth: 0, padding: '.25rem 0', fontSize: '.875rem', fontWeight: 500 };
const cut: CSSProperties = { maxWidth: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const twoLines: CSSProperties = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minWidth: 0 };
const hintText: CSSProperties = { ...cut, flex: '1 1 calc(100% - 3.25rem)', fontSize: '.75rem', fontWeight: 400, color: 'var(--color-text-secondary)' };
const pill: CSSProperties = { flexShrink: 0, whiteSpace: 'nowrap', borderRadius: '50rem', padding: '0 .375rem', fontSize: '.75rem', fontWeight: 600, background: 'var(--color-promo-bg)', color: 'var(--color-promo-fg)' };
const doneText: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '.25rem', whiteSpace: 'nowrap', fontSize: '.75rem', color: 'var(--color-text-secondary)' };
const top2: CSSProperties = { marginTop: '.5rem' };
const finished: CSSProperties = { margin: '.5rem 0 0', color: 'var(--color-text-secondary)' };
/** Nút của dòng nhiệm vụ: đệm hẹp, rộng bằng cột, chữ không xuống hàng. */
export const taskButtonStyle: CSSProperties = { width: '100%', minWidth: 0, padding: '0 .25rem', whiteSpace: 'nowrap', fontSize: '.8125rem' };

/** Logo kênh; việc trong Tubu Tree dùng biểu tượng nét. `named`: dòng không còn nút thì logo tự nói tên kênh. */
export function TaskLogo({ channel, named }: { channel: WheelTask['channel']; named?: boolean }) {
  if (channel in OWN_ICON) {
    const Icon = OWN_ICON[channel as WheelOwnTask];
    return (
      <span style={ownLogo}>
        <Icon size={16} aria-hidden />
      </span>
    );
  }
  const c = WHEEL_CHANNELS[channel as keyof typeof WHEEL_CHANNELS];
  return (
    <svg viewBox="0 0 24 24" {...(named ? { role: 'img', 'aria-label': c.label } : { 'aria-hidden': true })} style={logo}>
      <rect width="24" height="24" rx="6" fill={c.bg} />
      {c.shapes.map((s) => (
        <path key={s.d} d={s.d} fill={s.fill ?? 'none'} stroke={s.stroke} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

type TaskRowProps = Pick<WheelTask, 'channel' | 'name' | 'hint' | 'reward'> & { children?: ReactNode };

/** Một nhiệm vụ: 3 cột cố định (logo, chữ, nút) như web, phần chữ tối đa hai dòng ở mọi cỡ máy. Có dòng phụ mà tên dài thì số lượt xuống đứng đầu dòng phụ (chừa 3.25rem, vừa cho "+100"); dài hơn cả cột thì cắt "…". `done`: chữ thay nút trong lúc dòng rời đi. */
function TaskRow({ channel, name, hint, reward, done, children }: TaskRowProps & { done?: string }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (done && ref.current && !prefersReducedMotion()) collapseRow(ref.current);
  }, [done]);
  return (
    <li ref={ref} data-done={done ? '' : undefined}>
      <div style={line}>
        <span>
          <TaskLogo channel={channel} named={!!done} />
        </span>
        <span style={hint ? { ...title, flexWrap: 'wrap', alignItems: 'center' } : title}>
          <span style={hint ? cut : twoLines}>{name}</span>
          {reward && <span style={pill}>{reward}</span>}
          {hint && <span style={hintText}>{hint}</span>}
        </span>
        <span style={{ display: 'grid' }}>
          {done ? (
            <span style={doneText}>
              <Check size={16} aria-hidden />
              {done}
            </span>
          ) : (
            children
          )}
        </span>
      </div>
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
      <ul style={plainList}>
        {shown.map((i) => (
          <TaskRow key={i.key} {...i.row} done={i.done ? i.doneLabel : undefined} />
        ))}
      </ul>
      {more > 0 && (
        <Button fullWidth variant="secondary" style={top2} onPress={() => setExpanded(true)}>
          {wheelTaskCopy.more(more)}
        </Button>
      )}
      {allDone && <p style={finished}>{wheelTaskCopy.allDone}</p>}
    </>
  );
}
