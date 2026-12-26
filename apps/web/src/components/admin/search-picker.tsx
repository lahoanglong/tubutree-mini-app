'use client';

import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PICKER_MIN_CHARS } from '@/lib/admin-client';
import { INPUT_CLASS } from './ui';
import { loadErrorText } from '@/lib/admin-error-text';

export interface PickerOption {
  id: string;
  /** Dòng chính trong danh sách kết quả. */
  label: string;
  /** Dòng phụ nhỏ bên dưới. */
  detail?: string;
  /** Tiêu đề nhóm (vd tên sản phẩm cho các biến thể); hiện một lần cho các dòng liền nhau cùng nhóm. */
  group?: string;
  /** Không chọn được (vd biến thể giá bất thường không thêm được vào Giờ vàng): hiện mờ, aria-disabled, bấm không làm gì; `detail` nên nói lý do. */
  disabled?: boolean;
  /** Nhãn hiện sau khi chọn; mặc định bằng `label`. */
  pickedLabel?: string;
  /** Dữ liệu gốc của dòng, trả lại qua `onPickOption` (kết quả nằm trong bộ nhớ đệm truy vấn nên đi cùng dòng, không giữ ở nơi khác). */
  data?: unknown;
}
export interface PickedItem {
  id: string;
  label: string;
}
export interface PickerResult {
  options: PickerOption[];
  /** Số kết quả khớp nhưng không hiện (API cắt trang) — nhắc admin gõ cụ thể hơn. */
  more?: number;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    if (ms <= 0) {
      setV(value);
      return;
    }
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Ô chọn có tìm kiếm thay cho ô nhập ID thô: gõ → gọi API tìm → bấm một dòng → hiện nhãn đã chọn
 * (bấm "Đổi" để chọn lại). Cha giữ `value` và chỉ nhận `{ id, label }`, nên form cũ vẫn dùng id như trước.
 */
export function SearchPicker({
  value,
  onChange,
  onPickOption,
  label,
  placeholder,
  queryKey,
  search,
  queryProblem,
  debounceMs = 250,
  className = 'w-full',
  compact = false,
}: {
  /** Ô nằm trong hàng lọc: không có dòng nhắc khi chưa gõ, kết quả nổi đè lên trang thay vì đẩy trang xuống. Hàng chứa ô phải `relative`. */
  compact?: boolean;
  value: PickedItem | null;
  onChange: (v: PickedItem | null) => void;
  /** Kèm cả dòng kết quả vừa bấm (null khi bấm "Đổi"), cho form cần hơn `{ id, label }`. */
  onPickOption?: (o: PickerOption | null) => void;
  /** aria-label của ô gõ. */
  label: string;
  placeholder: string;
  queryKey: string;
  search: (q: string) => Promise<PickerResult>;
  /** Trả câu hướng dẫn khi từ khoá chưa được phép gửi lên máy chủ (vd CSKH phải gõ đủ SĐT): khi đó không gọi API, chỉ hiện câu này. */
  queryProblem?: (q: string) => string | null;
  debounceMs?: number;
  className?: string;
}) {
  const [text, setText] = useState('');
  const typed = text.trim();
  const debounced = useDebounced(typed, debounceMs);
  const problem = typed.length >= PICKER_MIN_CHARS ? (queryProblem?.(typed) ?? null) : null;
  const enabled = typed.length >= PICKER_MIN_CHARS && debounced.length >= PICKER_MIN_CHARS && !(queryProblem?.(debounced) ?? null);
  const q = useQuery({ queryKey: [queryKey, debounced], queryFn: () => search(debounced), enabled, staleTime: 30_000 });
  const listId = useId();
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (value) {
    return (
      <div className={`flex min-h-[44px] items-center justify-between gap-2 rounded-control border border-forest-200 bg-forest-50 px-2.5 py-1 text-sm sm:min-h-[36px] ${className}`}>
        <span className="min-w-0 truncate" title={value.label}>
          {value.label}
        </span>
        <button
          type="button"
          aria-label={`Đổi lựa chọn: ${label}`}
          onClick={() => {
            onChange(null);
            onPickOption?.(null);
          }}
          className={`min-h-[44px] shrink-0 text-xs font-medium text-forest-700 underline sm:min-h-0 ${compact ? '-mr-2.5 min-w-[44px] sm:mr-0 sm:min-w-0' : 'px-2'}`}
        >
          Đổi
        </button>
      </div>
    );
  }

  const result = enabled ? q.data : undefined;
  const options = result?.options ?? [];
  const waiting = !problem && typed.length >= PICKER_MIN_CHARS && (typed !== debounced || q.isFetching);

  const showResults = !compact || (open && typed.length > 0);
  return (
    <div
      className={compact ? `${className} lg:relative` : className}
      onFocus={compact ? () => setOpen(true) : undefined}
      onBlur={compact ? (e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false) : undefined}
      onKeyDown={
        compact
          ? (e) => {
              if (e.key !== 'Escape') return;
              // Đang đứng ở một kết quả thì nút đó sắp biến mất: trả tiêu điểm về ô gõ trước khi đóng.
              inputRef.current?.focus();
              setOpen(false);
            }
          : undefined
      }
    >
      <input
        ref={inputRef}
        type="search"
        aria-label={label}
        aria-controls={showResults ? listId : undefined}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        maxLength={100}
        className={`${INPUT_CLASS} min-h-[44px] sm:min-h-[36px] ${compact ? 'max-sm:px-2 max-sm:placeholder:text-xs' : ''}`}
      />
      {showResults && <div
        id={listId}
        // Safari không đưa tiêu điểm vào nút khi bấm: giữ tiêu điểm ở ô gõ để cú bấm chọn không bị tính là rời ô.
        onMouseDown={compact ? (e) => e.preventDefault() : undefined}
        className={compact ? 'absolute inset-x-0 top-full z-20 mt-1 rounded-control border border-stone-200 bg-stone-0 px-2 pb-2 pt-1 shadow-card lg:right-auto lg:w-80' : undefined}
      >
        {typed.length < PICKER_MIN_CHARS && <p className="mt-1 text-xs text-stone-500">Gõ ít nhất {PICKER_MIN_CHARS} ký tự để tìm.</p>}
        {problem && <p className="mt-1 text-xs text-stone-500">{problem}</p>}
        {waiting && <p className="mt-1 text-xs text-stone-500">Đang tìm…</p>}
        {enabled && !waiting && q.isError && (
          <p role="alert" className="mt-1 text-xs text-danger-fg">
            {loadErrorText(q.error) || 'Không tìm được, thử lại.'}
          </p>
        )}
        {enabled && !waiting && q.isSuccess && options.length === 0 && (
          <p className="mt-1 text-xs text-stone-500">Không thấy kết quả nào khớp “{debounced}”.</p>
        )}
        {options.length > 0 && !waiting && (
          <ul role="listbox" aria-label={`Kết quả: ${label}`} className="mt-1 max-h-64 overflow-y-auto rounded-control border border-stone-200 bg-stone-0">
            {options.map((o, i) => (
              <Fragment key={o.id}>
                {o.group && o.group !== options[i - 1]?.group && (
                  <li role="presentation" className="bg-stone-50 px-2.5 py-1 text-[11px] font-semibold text-stone-600">
                    {o.group}
                  </li>
                )}
                <li role="presentation">
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    aria-disabled={o.disabled || undefined}
                    onClick={() => {
                      if (o.disabled) return;
                      onChange({ id: o.id, label: o.pickedLabel ?? o.label });
                      onPickOption?.(o);
                      setText('');
                    }}
                    className={`flex min-h-[44px] w-full flex-col items-start justify-center px-2.5 py-1.5 text-left text-sm sm:min-h-[36px] ${o.disabled ? 'cursor-not-allowed text-stone-500' : 'hover:bg-forest-50'}`}
                  >
                    <span>{o.label}</span>
                    {o.detail && <span className="text-[11px] text-stone-500">{o.detail}</span>}
                  </button>
                </li>
              </Fragment>
            ))}
          </ul>
        )}
        {!waiting && (result?.more ?? 0) > 0 && (
          <p className="mt-1 text-xs text-stone-500">Còn {result!.more} kết quả khác — gõ cụ thể hơn để thu hẹp.</p>
        )}
      </div>}
    </div>
  );
}
