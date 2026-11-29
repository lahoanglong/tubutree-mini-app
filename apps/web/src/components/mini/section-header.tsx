'use client';

// Nguồn: apps/miniapp/src/components/ui/section-header.tsx
import type { ElementType, ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight, Flame, Gift, Leaf, Loader2, Sparkles, Tag, Ticket, Zap, type LucideIcon } from 'lucide-react';
import { fillCopy } from '@tubutree/app-core/shop-copy';

/** Bảng icon nhỏ cho tiêu đề khối: chỉ 7 icon để `SectionHeader` vào gói đầu (Trang chủ) không kéo cả thư viện; icon khác truyền thẳng `LucideIcon`. */
export type IconName = 'zap' | 'flame' | 'tag' | 'sparkles' | 'ticket' | 'gift' | 'leaf';
const ICONS: Record<IconName, LucideIcon> = { zap: Zap, flame: Flame, tag: Tag, sparkles: Sparkles, ticket: Ticket, gift: Gift, leaf: Leaf };

export interface SectionHeaderProps {
  title: string;
  /** Để `Section`/`aria-labelledby` trỏ vào tiêu đề. */
  id?: string;
  icon?: IconName | LucideIcon;
  /** promo: chữ `--color-promo-fg`, icon tô đặc (Giờ vàng, khuyến mãi). */
  tone?: 'default' | 'promo';
  /** Đứng sau tiêu đề: `Countdown`, "12 mã". */
  trailing?: ReactNode;
  /** Route của nền tảng đang chạy (web: đường dẫn web, không phải route Mini App). Nhãn mặc định "Xem tất cả". `onPress` thay `to` ở chỗ đổi tab/mở sheet (không có route), kèm `spoken` làm tên đọc vì nhãn nhìn thấy ("Tất cả (14)") chưa đủ nghĩa.
   * `disabled` khoá nút thật (không gọi `onPress`), `busy` khoá và báo `aria-busy` cho trình đọc màn hình; chỉ có ở nút `onPress`, liên kết `to` không khoá. */
  action?:
    | { label?: string; to: string; onPress?: undefined; spoken?: undefined; disabled?: undefined; busy?: undefined }
    | { label?: string; to?: undefined; onPress: () => void; spoken?: string; disabled?: boolean; busy?: boolean };
  subtitle?: string;
  as?: 'h2' | 'h3';
}

/**
 * Tiêu đề khối trong luồng mua (Q1): Inter 16/700, -0.01em, một dòng. Fraunces chỉ cho tiêu đề trang và số lớn.
 * Hàng cao `--section-header-h` (44px) nên nút "Xem tất cả" có vùng chạm đủ mà không đệm thêm; mép phải thẳng hàng với lưới.
 * Tên đọc của nút gồm tên khối ("Xem tất cả Giờ vàng") vì ba nút cùng chữ trên một trang không phân biệt được.
 */
export function SectionHeader({ title, id, icon, tone = 'default', trailing, action, subtitle, as: Heading = 'h2' }: SectionHeaderProps) {
  const IconCmp = typeof icon === 'string' ? ICONS[icon] : icon;
  const promo = tone === 'promo';
  const actionLabel = action?.label ?? fillCopy('section.seeAll');
  const H = Heading as ElementType;
  const actionLocked = Boolean(action?.onPress && (action.disabled || action.busy));
  // Đang chạy (vd "Thêm lại tất cả"): vòng xoay thay mũi tên và chữ giữ đậm, khách thấy lệnh đang bay chứ không tưởng nút bị khoá.
  const actionBusy = Boolean(action?.onPress && action.busy);
  const actionStyle = {
    flex: '0 0 auto',
    minHeight: 44,
    // Có dòng phụ: chữ nút đứng cùng hàng với tiêu đề (nút cao bằng hàng, tiêu đề một dòng: kéo lên nửa phần chênh), không lơ lửng giữa tiêu đề và dòng phụ.
    marginTop: subtitle ? 'calc((var(--type-title-sm-size) * var(--type-title-sm-lh) - var(--section-header-h)) / 2)' : undefined,
    padding: 0,
    textDecoration: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 2,
    color: 'var(--color-text-brand)',
    fontSize: 'var(--type-label-size)',
    lineHeight: 'var(--type-label-lh)',
    fontWeight: 600,
  } as const;
  const actionInner = (
    <>
      {actionLabel}
      {actionBusy ? (
        <Loader2 data-testid="section-header-spinner" size={16} strokeWidth={1.75} aria-hidden="true" className="motion-safe:animate-spin" />
      ) : (
        <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
      )}
    </>
  );
  return (
    <div data-testid="section-header" style={{ display: 'flex', alignItems: subtitle ? 'flex-start' : 'center', justifyContent: 'space-between', gap: 8, minHeight: 'var(--section-header-h)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 auto' }}>
        {IconCmp && (
          <IconCmp
            size={16}
            strokeWidth={1.75}
            aria-hidden="true"
            color={promo ? 'var(--color-flash-solid-bg)' : 'var(--color-text-brand)'}
            fill={promo ? 'var(--color-flash-solid-bg)' : 'none'}
            style={{ flex: '0 0 auto' }}
          />
        )}
        <div style={{ minWidth: 0, flex: '0 1 auto' }}>
          <H
            id={id}
            style={{
              margin: 0,
              fontFamily: 'var(--font-ui)',
              fontSize: 'var(--type-title-sm-size)',
              lineHeight: 'var(--type-title-sm-lh)',
              fontWeight: 700,
              letterSpacing: '-0.01em',
              color: promo ? 'var(--color-promo-fg)' : 'var(--color-text-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {title}
          </H>
          {subtitle && (
            <p style={{ margin: 0, fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {subtitle}
            </p>
          )}
        </div>
        {trailing && <div style={{ flex: '0 0 auto' }}>{trailing}</div>}
      </div>
      {action && action.onPress && (
        <button
          type="button"
          className="tubu-press"
          disabled={actionLocked}
          aria-busy={action.busy ? true : undefined}
          aria-label={action.spoken ?? (action.label ? `${action.label} ${title}` : fillCopy('section.seeAllSpoken', { title }))}
          onClick={() => {
            if (actionLocked) return;
            action.onPress();
          }}
          style={{
            ...actionStyle,
            border: 'none',
            background: 'transparent',
            cursor: actionLocked ? 'not-allowed' : 'pointer',
            opacity: actionLocked && !actionBusy ? 0.5 : undefined,
            fontFamily: 'inherit',
          }}
        >
          {actionInner}
        </button>
      )}
      {action && !action.onPress && (
        <Link
          href={action.to}
          className="tubu-press"
          aria-label={action.label ? `${action.label} ${title}` : fillCopy('section.seeAllSpoken', { title })}
          style={actionStyle}
        >
          {actionInner}
        </Link>
      )}
    </div>
  );
}
