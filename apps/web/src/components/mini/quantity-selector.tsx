'use client';

// Nguồn: apps/miniapp/src/components/ui/quantity-selector.tsx
import { Plus, Minus } from 'lucide-react';
import { qtyCapNote } from '@tubutree/app-core/commerce/stock-text';
import { Text } from './text';

/**
 * Bộ chọn số lượng − [n] + . Hai nút là `<button>` thật (Tab + Enter/Space, trình đọc màn hình báo là nút).
 * Nhìn theo size: PDP 44pt (md), dòng giỏ hàng/dealer 36pt (sm); cả hai đều có vùng chạm 44x44 —
 * sm nhờ `.tubu-hit-44-square::after` (giãn 4px mỗi phía, vẫn nằm trong khoảng cách 8px giữa các phần tử
 * nên không chồng lên nút bên cạnh). Ở min/max nút chỉ `aria-disabled` + không làm gì (không dùng
 * `disabled` để nút vẫn là phần tử focus được và đọc được lý do).
 */
interface QuantitySelectorProps {
  value: number;
  max: number;
  min?: number;
  size?: 'sm' | 'md';
  onChange: (n: number) => void;
  /** Khoá cả − lẫn + (dòng hết hàng): nút vẫn là phần tử đọc được, chỉ không đổi số. */
  disabled?: boolean;
  /** Tên món: bộ chọn lặp theo danh sách thì tên nút phải khác nhau, như bản ui/quantity-selector. */
  itemLabel?: string;
  /** Dòng "Tối đa 99 sản phẩm" dưới bộ chọn: chỉ nơi mua hàng bật. */
  capNote?: boolean;
}

export function QuantitySelector({ value, max, min = 1, size = 'md', onChange, disabled, itemLabel, capNote }: QuantitySelectorProps) {
  const note = capNote && !disabled ? qtyCapNote(value, max) : null;
  const named = (base: string) => (itemLabel ? `${base} ${itemLabel}` : base);
  const side = size === 'md' ? 44 : 36;
  const btn = (disabled: boolean): React.CSSProperties => ({
    width: side,
    height: side,
    borderRadius: 'var(--radius-control)',
    border: '1px solid var(--color-border-subtle)',
    background: disabled ? 'var(--stone-100)' : 'var(--color-bg-surface)',
    color: disabled ? 'var(--color-text-tertiary)' : 'var(--color-text-primary)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    userSelect: 'none',
    padding: 0,
    margin: 0,
    font: 'inherit',
    cursor: disabled ? 'default' : 'pointer',
  });

  const row = (
    <div style={{ display: 'flex', alignItems: 'center', gap: size === 'md' ? 12 : 8 }}>
      <button
        type="button"
        aria-label={named('Giảm số lượng')}
        aria-disabled={disabled || value <= min}
        className={!disabled && value > min ? 'tubu-press tubu-hit-44-square' : 'tubu-hit-44-square'}
        style={btn(!!disabled || value <= min)}
        onClick={() => !disabled && value > min && onChange(value - 1)}
      >
        <Minus size={size === 'md' ? 18 : 15} strokeWidth={2.2} />
      </button>
      <Text variant={size === 'md' ? 'body-lg' : 'body-sm'} style={{ minWidth: 22, textAlign: 'center', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </Text>
      <button
        type="button"
        aria-label={named('Tăng số lượng')}
        aria-disabled={disabled || value >= max}
        className={!disabled && value < max ? 'tubu-press tubu-hit-44-square' : 'tubu-hit-44-square'}
        style={btn(!!disabled || value >= max)}
        onClick={() => !disabled && value < max && onChange(value + 1)}
      >
        <Plus size={size === 'md' ? 18 : 15} strokeWidth={2.2} />
      </button>
    </div>
  );
  if (!capNote) return row;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-inline-sm)' }}>
      {row}
      {note && <span role="status" className="text-center text-caption text-[color:var(--color-text-secondary)]">{note}</span>}
    </div>
  );
}
