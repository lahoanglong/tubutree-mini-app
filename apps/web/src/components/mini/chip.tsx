'use client';

// Nguồn: apps/miniapp/src/components/ui/chip.tsx
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Icon } from './icon';

export interface ChipProps {
  children: ReactNode;
  selected?: boolean;
  onPress?: () => void;
  /** Khoá chip (đang gửi dở): nút DOM `disabled` thật, không bấm, không nhận focus. Không áp cho chip có `href`. */
  disabled?: boolean;
  /** Có `href` thì vẽ `<Link>` (liên kết thật, công cụ tìm kiếm đi theo được) với đúng kiểu của chip; không lồng nút trong liên kết. */
  href?: string;
  icon?: LucideIcon;
  count?: number;
  size?: 'sm' | 'md';
  variant?: 'filter' | 'choice' | 'info';
  /** `soft`: nhóm chọn phụ đứng cùng hàng với nhóm chính; chip đang chọn tô nhạt để hai nhóm không trông như một. */
  tone?: 'soft';
  /** Tên truy cập riêng khi nhãn nhìn thấy không đủ nghĩa (vd "Bỏ lọc Tubu"). */
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
}

/** Chip lọc/chọn — thay 3 định nghĩa trùng lặp (browse.tsx/feed.tsx byte-for-byte, audit A4-19).
 * Cỡ md nhìn cao 36px nhưng vùng chạm 44px nhờ `.tubu-hit-44` (follow-up DS v2: "Chip under 44px").
 * Chưa chọn: nền surface + viền trong vẽ bằng bóng (không đổi kích thước), vì stone-100 trên canvas chỉ 1,08:1.
 * Chiều rộng tối thiểu 44px vì `.tubu-hit-44::after` chỉ giãn theo chiều dọc: chip chỉ có một ký tự
 * ("5", "x") nếu không sẽ hẹp hơn 44px.
 * `flexShrink: 0`: minWidth tường minh thay min-content của flex item, nên không có nó chip trong hàng cuộn bị bóp về 44px.
 * Hàng chip trong `.scroll-x` cần đệm dọc ≥ 4px để vùng chạm không bị overflow cắt.
 * Là `<button>` thật nên Tab/Enter/Space hoạt động (không còn span role=button không bàn phím). */
export function Chip({
  children,
  selected,
  onPress,
  disabled,
  href,
  icon: IconCmp,
  count,
  size = 'md',
  tone,
  ariaLabel,
  className,
  style,
}: ChipProps) {
  const locked = !href && disabled;
  const chipClass = [locked ? undefined : 'tubu-press', 'tubu-hit-44', className].filter(Boolean).join(' ');
  const baseStyle: CSSProperties = {
    border: 'none',
    cursor: locked ? 'not-allowed' : 'pointer',
    opacity: locked ? 0.6 : undefined,
    fontFamily: 'inherit',
    lineHeight: 'inherit',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    background: selected ? (tone ? 'var(--color-action-secondary-bg)' : 'var(--color-action-primary-bg)') : size === 'md' ? 'var(--color-bg-surface)' : 'var(--color-bg-chip)',
    boxShadow: selected && tone ? 'inset 0 0 0 1px var(--color-border-selected)' : !selected && size === 'md' ? 'inset 0 0 0 1px var(--color-border-subtle)' : undefined,
    color: selected ? (tone ? 'var(--color-action-secondary-fg)' : 'var(--color-action-primary-fg)') : 'var(--color-text-secondary)',
    fontWeight: 600,
    fontSize: 'var(--type-body-sm-size)',
    padding: size === 'md' ? '7px 14px' : '6px 10px',
    minHeight: size === 'md' ? 36 : 32,
    minWidth: 44,
    flexShrink: 0,
    borderRadius: 'var(--radius-pill)',
    whiteSpace: 'nowrap',
    fontVariantNumeric: 'tabular-nums',
    boxSizing: 'border-box',
    ...style,
  };
  const content = (
    <>
      {IconCmp && <Icon icon={IconCmp} size="sm" tone={selected ? (tone ? 'brand' : 'inverse') : 'muted'} />}
      {children}
      {typeof count === 'number' && <span style={{ fontWeight: 500 }}>({count})</span>}
    </>
  );
  if (href) {
    return (
      <Link href={href} aria-label={ariaLabel} className={chipClass} {...(onPress ? { onClick: onPress } : {})} style={{ ...baseStyle, textDecoration: 'none' }}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" aria-pressed={selected} aria-label={ariaLabel} disabled={disabled} className={chipClass} onClick={onPress} style={baseStyle}>
      {content}
    </button>
  );
}
