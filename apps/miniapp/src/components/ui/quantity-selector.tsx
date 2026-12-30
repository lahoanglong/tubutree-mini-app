import { Plus, Minus } from 'lucide-react';
import { parseQtyInput } from '@tubutree/app-core/waste-copy';
import { Text } from './text';
import { qtyCapNote } from '@tubutree/app-core/commerce/stock-text';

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
  /** Cho gõ số trực tiếp vào ô giữa (bàn phím số) thay vì chỉ bấm − và +. */
  editable?: boolean;
  /** Nút cộng nhanh (+5, +10...) đứng cạnh bộ đếm, hẹp thì xuống hàng; cộng dồn rồi kẹp vào max. */
  quickSteps?: readonly number[];
  /** Khoá cả − lẫn + (dòng hết hàng): nút vẫn là phần tử đọc được, chỉ không đổi số. */
  disabled?: boolean;
  /** Tên món: bộ chọn lặp theo danh sách thì tên nút phải khác nhau ("Giảm số lượng Sữa tắm"), như web. */
  itemLabel?: string;
  /** Dòng "Tối đa 99 sản phẩm" dưới bộ chọn: chỉ nơi mua hàng bật (như web). */
  capNote?: boolean;
}

export function QuantitySelector({ value, max, min = 1, size = 'md', onChange, editable, quickSteps, disabled, itemLabel, capNote }: QuantitySelectorProps) {
  const note = capNote && !disabled ? qtyCapNote(value, max) : null;
  // Khung bọc có sẵn khi bật `capNote` để dòng chữ hiện ra không dựng lại hai nút (mất focus).
  const withNote = (node: React.ReactElement) =>
    capNote ? (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-inline-sm)' }}>
        {node}
        {note && (
          <span role="status" style={{ textAlign: 'center' }}>
            <Text variant="caption" tone="secondary">{note}</Text>
          </span>
        )}
      </div>
    ) : node;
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
      {editable ? (
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          aria-label={named('Số lượng')}
          value={String(value)}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onChange(parseQtyInput(e.target.value, min, max))}
          style={{
            width: 56,
            height: Math.max(side, 44),
            boxSizing: 'border-box',
            textAlign: 'center',
            fontWeight: 600,
            font: 'inherit',
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--color-text-primary)',
            border: '1px solid var(--color-border-subtle)',
            borderRadius: 'var(--radius-control)',
            background: 'var(--color-bg-surface)',
          }}
        />
      ) : (
        <Text variant={size === 'md' ? 'body-lg' : 'body-sm'} style={{ minWidth: 22, textAlign: 'center', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
          {value}
        </Text>
      )}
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
  if (!quickSteps || quickSteps.length === 0) return withNote(row);
  return withNote(
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {row}
      <div style={{ display: 'flex', gap: 8 }}>
        {quickSteps.map((n) => (
          <button
            key={n}
            type="button"
            aria-label={named(`Thêm ${n}`)}
            aria-disabled={disabled || value >= max}
            className={!disabled && value < max ? 'tubu-press tubu-hit-44-square' : 'tubu-hit-44-square'}
            onClick={() => !disabled && value < max && onChange(Math.min(max, value + n))}
            style={{ ...btn(!!disabled || value >= max), width: 'auto', minWidth: side, padding: '0 12px', fontWeight: 600 }}
          >
            {`+${n}`}
          </button>
        ))}
      </div>
    </div>
  );
}
