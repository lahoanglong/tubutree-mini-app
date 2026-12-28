import type { ReactNode } from 'react';
import { CalendarCheck, Check, Gift, Share2, ShoppingBag, Store, UserPlus, type LucideIcon } from 'lucide-react';
import { WHEEL_CHANNELS, type WheelOwnTask, type WheelTask } from '@tubutree/app-core/commerce/wheel-tasks';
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

/** Một nhiệm vụ trên đúng một dòng ở 360px: logo, tên ngắn, "+1", nút. Việc xong thì dòng mờ đi; `done` là chữ thì chữ đó thay nút, là `true` thì giữ nút (vẫn vào xem lại được). `note`: lời báo ngay dưới dòng vừa bấm. */
export function TaskRow({
  channel,
  name,
  reward,
  done,
  note,
  children,
}: Pick<WheelTask, 'channel' | 'name' | 'reward'> & { done?: string | boolean; note?: ReactNode; children?: ReactNode }) {
  return (
    <li data-done={done ? '' : undefined}>
      <div className="flex min-h-12 items-center gap-2">
        <span className={done ? 'opacity-50 grayscale' : undefined}>
          <TaskLogo channel={channel} named={!!done} />
        </span>
        <span className={`min-w-0 flex-1 truncate text-sm ${done ? 'text-[color:var(--color-text-secondary)]' : 'font-medium text-[color:var(--color-text-primary)]'}`}>{name}</span>
        {reward && (
          <span
            title={`${reward} lượt`}
            className={`shrink-0 rounded-full px-1.5 text-caption font-semibold tabular-nums ${
              done ? 'text-[color:var(--color-text-secondary)]' : 'bg-[var(--color-promo-bg)] text-[color:var(--color-promo-fg)]'
            }`}
          >
            {reward}
          </span>
        )}
        {typeof done === 'string' ? (
          <span className="inline-flex shrink-0 items-center gap-1 px-1 text-caption text-[color:var(--color-text-secondary)]">
            <Check className="h-4 w-4" aria-hidden="true" />
            {done}
          </span>
        ) : (
          children
        )}
      </div>
      {note}
    </li>
  );
}

/** Nút của dòng nhiệm vụ: đệm hẹp để cả dòng vừa 360px, chữ không xuống hàng. */
export const taskButton = (strong: boolean) => `${(strong ? uiBar.primary : uiBar.secondary).replace('px-3', 'px-2')} shrink-0 whitespace-nowrap`;
export const taskCard = 'mt-3 rounded-2xl bg-[var(--color-bg-surface)] p-4';
export const taskTitle = ui.blockTitle;
