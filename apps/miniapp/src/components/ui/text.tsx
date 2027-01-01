import type { CSSProperties, ElementType, ReactNode } from 'react';

export type TextVariant = 'body-lg' | 'body-md' | 'body-sm' | 'caption' | 'label' | 'field-label' | 'price-xl' | 'price-lg' | 'price-md' | 'price-sm';
export type HeadingVariant = 'display-lg' | 'display-md' | 'title-lg' | 'title-md' | 'title-sm';
export type Tone = 'primary' | 'secondary' | 'tertiary' | 'disabled' | 'inverse' | 'brand' | 'success' | 'warning' | 'danger';

const TONE_VAR: Record<Tone, string> = {
  primary: 'var(--color-text-primary)', secondary: 'var(--color-text-secondary)',
  tertiary: 'var(--color-text-tertiary)', disabled: 'var(--color-text-disabled)',
  inverse: 'var(--color-text-inverse)', brand: 'var(--color-text-brand)',
  success: 'var(--color-text-success)', warning: 'var(--color-text-warning)', danger: 'var(--color-text-danger)',
};

function typeStyle(variant: string): CSSProperties {
  return {
    fontSize: `var(--type-${variant}-size)`,
    lineHeight: `var(--type-${variant}-lh)`,
    fontWeight: `var(--type-${variant}-weight)` as unknown as number,
  };
}

export interface TextProps {
  children: ReactNode;
  variant?: TextVariant;
  tone?: Tone;
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
  /** Chữ chứa số đổi theo dữ liệu (giờ, mã vận đơn, số kết quả): số đều để chữ quanh nó không rung khi số đổi. */
  numeric?: boolean;
  'data-testid'?: string;
  /** Chỉ khi `as="button"`. */
  onClick?: () => void;
  'aria-expanded'?: boolean;
}

/** Chữ theo vai trò (audit A4-11): 11 bậc type-* thay cho 116 fontSize literal + <Text size> của ZaUI. */
export function Text({ children, variant = 'body-md', tone = 'primary', as: As = 'span', className, style, numeric, ...rest }: TextProps) {
  return (
    <As
      className={className}
      style={{ fontFamily: 'var(--font-ui)', color: TONE_VAR[tone], margin: 0, ...typeStyle(variant), ...(numeric ? { fontVariantNumeric: 'tabular-nums' } : null), ...style }}
      {...rest}
    >
      {children}
    </As>
  );
}

const HEADING_TAG: Record<HeadingVariant, ElementType> = {
  'display-lg': 'h1', 'display-md': 'h1', 'title-lg': 'h1', 'title-md': 'h2', 'title-sm': 'h3',
};

export interface HeadingProps {
  children: ReactNode;
  variant: HeadingVariant;
  as?: ElementType;
  tone?: Tone;
  /** `display` (Fraunces) chỉ cho tiêu đề trang và số lớn từ 22px; tiêu đề khối dưới 22px dùng `ui` (Inter 700, Q1). */
  font?: 'display' | 'ui';
  /** Để `aria-labelledby` của hộp thoại trỏ vào tiêu đề. */
  id?: string;
  className?: string;
  style?: CSSProperties;
  'data-testid'?: string;
}

/** Render đúng h1-h3 thật (ZaUI Text.Title render <span> — 0 heading thật trong toàn app, audit A4-23). */
export function Heading({ children, variant, as, tone = 'primary', font = 'display', className, style, ...rest }: HeadingProps) {
  const As = as ?? HEADING_TAG[variant];
  return (
    <As
      className={className}
      style={{ fontFamily: font === 'ui' ? 'var(--font-ui)' : 'var(--font-display)', color: TONE_VAR[tone], margin: 0, letterSpacing: '-0.01em', ...typeStyle(variant), ...(font === 'ui' ? { fontWeight: 700 } : null), ...style }}
      {...rest}
    >
      {children}
    </As>
  );
}
