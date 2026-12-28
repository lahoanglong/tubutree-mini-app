import type { ReactNode } from 'react';
import { CalendarCheck, Check, Gift, Share2, ShoppingBag, Store, UserPlus, type LucideIcon } from 'lucide-react';
import { WHEEL_CHANNELS, type WheelOwnTask, type WheelTask } from '@tubutree/app-core/commerce/wheel-tasks';
import { Button, type ButtonProps } from '../ui/button';
import { Text } from '../ui/text';

const OWN_ICON: Record<WheelOwnTask, LucideIcon> = { checkin: CalendarCheck, view: Store, invite: UserPlus, order: ShoppingBag, share: Share2, other: Gift };

// Style viết tay như trang quay: lớp Tailwind mới chỉ dùng ở đây sẽ thêm luật vào CSS của gói đầu.
export const taskCard = { margin: '.75rem 1rem 0', borderRadius: '1rem', background: 'var(--color-bg-surface)', padding: '1rem' };
export const plainList = { listStyle: 'none', margin: 0, padding: 0 };
const logoBox = { flexShrink: 0, width: '1.75rem', height: '1.75rem' };

/** Logo kênh; việc trong Tubu Tree dùng biểu tượng nét. Tên kênh thường đã nằm trong tên nút nên logo chỉ là trang trí; `named`: dòng không còn nút thì logo tự nói tên kênh. */
export function TaskLogo({ channel, named }: { channel: WheelTask['channel']; named?: boolean }) {
  if (channel in OWN_ICON) {
    const Icon = OWN_ICON[channel as WheelOwnTask];
    return (
      <span className="flex items-center justify-center" style={{ ...logoBox, borderRadius: '.5rem', background: 'var(--color-action-secondary-bg)', color: 'var(--color-action-secondary-fg)' }}>
        <Icon size={16} aria-hidden />
      </span>
    );
  }
  const c = WHEEL_CHANNELS[channel as keyof typeof WHEEL_CHANNELS];
  return (
    <svg viewBox="0 0 24 24" {...(named ? { role: 'img', 'aria-label': c.label } : { 'aria-hidden': true })} style={logoBox}>
      <rect width="24" height="24" rx="6" fill={c.bg} />
      {c.shapes.map((s) => (
        <path key={s.d} d={s.d} fill={s.fill ?? 'none'} stroke={s.stroke} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

/** Một nhiệm vụ trên đúng một dòng ở 360px: logo, tên ngắn, "+1", nút. `done`: chữ thay nút khi việc đã xong, dòng mờ đi. */
export function TaskRow({ channel, name, reward, done, children }: Pick<WheelTask, 'channel' | 'name' | 'reward'> & { done?: string | false; children?: ReactNode }) {
  return (
    <li data-done={done ? '' : undefined} className="flex items-center" style={{ gap: '.5rem', minHeight: '3rem' }}>
      <span className="flex" style={done ? { opacity: 0.5, filter: 'grayscale(1)' } : undefined}>
        <TaskLogo channel={channel} named={!!done} />
      </span>
      <Text variant="body-sm" tone={done ? 'secondary' : 'primary'} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: done ? 400 : 500 }}>
        {name}
      </Text>
      {reward && (
        <Text
          variant="caption"
          numeric
          style={{ flexShrink: 0, borderRadius: '1rem', padding: '0 .375rem', fontWeight: 600, ...(done ? { color: 'var(--color-text-secondary)' } : { background: 'var(--color-promo-bg)', color: 'var(--color-promo-fg)' }) }}
        >
          {reward}
        </Text>
      )}
      {done ? (
        <Text variant="caption" tone="secondary" className="flex items-center" style={{ flexShrink: 0, gap: '.25rem', padding: '0 .25rem' }}>
          <Check size={16} aria-hidden />
          {done}
        </Text>
      ) : (
        children
      )}
    </li>
  );
}

/** Nút của dòng nhiệm vụ: đệm hẹp để cả dòng vừa 360px, chữ không xuống hàng; thấp hơn dòng 4px để nút hai dòng kề không dính nhau. */
export function TaskButton({ strong, ...props }: Omit<ButtonProps, 'variant' | 'style'> & { strong: boolean }) {
  return <Button {...props} variant={strong ? 'primary' : 'secondary'} style={{ flexShrink: 0, minWidth: 0, height: '2.75rem', padding: '0 .5rem', fontSize: 'var(--type-body-sm-size)', whiteSpace: 'nowrap' }} />;
}
