import type { ReactNode } from 'react';

/** Dòng tổng của kỳ đang xem, đứng trên bảng. */
export function ReportTotals({ items }: { items: readonly (readonly [value: string | number, label: string])[] }) {
  return (
    <p data-report-totals className="flex flex-wrap gap-x-3 text-sm text-stone-600">
      {items.map(([value, label]) => (
        <span key={label}>
          <b className="tabular-nums text-stone-900">{value}</b> {label}
        </span>
      ))}
    </p>
  );
}

/** Cách tính của bảng: đóng sẵn dưới bảng để số liệu đứng trước. */
export function ReportNotes({ children }: { children: ReactNode }) {
  return (
    <details className="text-xs text-stone-600">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Cách tính</summary>
      <div className="space-y-1 pb-2 leading-relaxed">{children}</div>
    </details>
  );
}
