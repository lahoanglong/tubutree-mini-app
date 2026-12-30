'use client';

import { Minus, Plus } from 'lucide-react';
import { parseQtyInput } from '@tubutree/app-core/qty-input';
import { qtyCapNote } from '@tubutree/app-core/commerce/stock-text';

interface QuantitySelectorProps {
  value: number;
  max: number;
  min?: number;
  size?: 'sm' | 'md';
  onChange: (n: number) => void;
  /** Khoá cả − lẫn + (dòng hết hàng): nút vẫn là phần tử đọc được, chỉ không đổi số. */
  disabled?: boolean;
  /** Cho gõ số trực tiếp vào ô giữa thay vì chỉ bấm − và +. */
  editable?: boolean;
  /** Nút cộng nhanh (+5, +10...) đứng cạnh bộ đếm, hẹp thì xuống hàng; cộng dồn rồi kẹp vào max. */
  quickSteps?: readonly number[];
  /** Tên món: bộ chọn lặp theo danh sách thì tên nút phải khác nhau ("Giảm số lượng Sữa tắm"), không thì trình đọc màn hình đọc chục nút "Giảm số lượng" y hệt. */
  itemLabel?: string;
  /** Dòng "Tối đa 99 sản phẩm" dưới bộ chọn: chỉ nơi mua hàng bật. */
  capNote?: boolean;
}

/**
 * Bộ chọn số lượng − [n] +, cùng hành vi với Mini App: ở min/max nút chỉ `aria-disabled` và không làm gì (không dùng
 * `disabled` để nút vẫn focus được). `sm` 36px nhưng vùng chạm vẫn 44px nhờ `.tubu-hit-44-square` (lớp phủ tuyệt đối tính từ mép đệm, trong viền 1px,
 * nên `after:-inset-1` chỉ ra 42px); nút cộng nhanh rộng theo chữ nhưng không dưới 44px (`min-w-11`).
 */
export function QuantitySelector({ value, max, min = 1, size = 'md', onChange, editable, quickSteps, disabled, itemLabel, capNote }: QuantitySelectorProps) {
  const note = capNote && !disabled ? qtyCapNote(value, max) : null;
  // Khung bọc có sẵn khi bật `capNote` để dòng chữ hiện ra không dựng lại hai nút (mất focus).
  const withNote = (node: React.ReactElement) =>
    capNote ? (
      <div className="flex flex-col gap-1">
        {node}
        {note && <span role="status" className="text-center text-caption text-[color:var(--color-text-secondary)]">{note}</span>}
      </div>
    ) : node;
  const named = (base: string) => (itemLabel ? `${base} ${itemLabel}` : base);
  const side = size === 'md' ? 'h-11 w-11' : 'h-9 w-9 tubu-hit-44-square';
  const icon = size === 'md' ? 'h-[18px] w-[18px]' : 'h-[15px] w-[15px]';
  const btn = (disabled: boolean) =>
    `${side} inline-flex items-center justify-center rounded-control border border-stone-450 p-0 ${
      disabled ? 'bg-stone-100 text-stone-500' : 'tubu-press bg-stone-0 text-stone-900'
    }`;
  const row = (
    <div className={`flex items-center ${size === 'md' ? 'gap-3' : 'gap-2'}`}>
      <button
        type="button"
        aria-label={named('Giảm số lượng')}
        aria-disabled={disabled || value <= min}
        className={btn(!!disabled || value <= min)}
        onClick={() => !disabled && value > min && onChange(value - 1)}
      >
        <Minus className={icon} strokeWidth={2.2} aria-hidden="true" />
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
          className={`w-14 rounded-control border border-stone-450 bg-stone-0 text-center font-semibold tabular-nums text-stone-900 h-11 ${size === 'md' ? 'text-base' : 'text-sm'}`}
        />
      ) : (
        <span className={`min-w-[22px] text-center font-semibold tabular-nums text-stone-900 ${size === 'md' ? 'text-base' : 'text-sm'}`} aria-live="polite">
          {value}
        </span>
      )}
      <button
        type="button"
        aria-label={named('Tăng số lượng')}
        aria-disabled={disabled || value >= max}
        className={btn(!!disabled || value >= max)}
        onClick={() => !disabled && value < max && onChange(value + 1)}
      >
        <Plus className={icon} strokeWidth={2.2} aria-hidden="true" />
      </button>
    </div>
  );
  if (!quickSteps || quickSteps.length === 0) return withNote(row);
  return withNote(
    <div className="flex flex-wrap items-center gap-2">
      {row}
      <div className="flex gap-2">
        {quickSteps.map((n) => (
          <button
            key={n}
            type="button"
            aria-label={named(`Thêm ${n}`)}
            aria-disabled={disabled || value >= max}
            className={`${btn(!!disabled || value >= max)} !w-auto min-w-11 px-3 text-sm font-semibold`}
            onClick={() => !disabled && value < max && onChange(Math.min(max, value + n))}
          >
            {`+${n}`}
          </button>
        ))}
      </div>
    </div>
  );
}
