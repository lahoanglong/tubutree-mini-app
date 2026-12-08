'use client';

import { useState } from 'react';
import { addDaysKey, lastDaysRange, rangeError, vnMonthRange, vnTodayKey } from '@/lib/admin-reports';
import { ReportsRevenueSection } from './reports-revenue-section';
import { ReportsSourcesSection } from './reports-sources-section';
import { ReportsVerticalSection } from './reports-vertical-section';
import { ReportsFinanceSection } from './reports-finance-section';
import { FIELD_CLASS, Notice, TOUCH_H, chipClass } from './ui';
import { VnDateInput } from './vn-date-input';
import { ALL_SECTIONS, type ReportSection } from './report-sections';

export { reportSectionsFor, type ReportSection } from './report-sections';

const PRESETS = [
  { key: 'today', label: 'Hôm nay', range: () => ({ from: vnTodayKey(), to: vnTodayKey() }) },
  { key: 'yesterday', label: 'Hôm qua', range: () => ({ from: addDaysKey(vnTodayKey(), -1), to: addDaysKey(vnTodayKey(), -1) }) },
  { key: '7', label: '7 ngày', range: () => lastDaysRange(7) },
  { key: '30', label: '30 ngày', range: () => lastDaysRange(30) },
  { key: '90', label: '90 ngày', range: () => lastDaysRange(90) },
  { key: 'month', label: 'Tháng này', range: () => vnMonthRange(0) },
  { key: 'lastMonth', label: 'Tháng trước', range: () => vnMonthRange(-1) },
] as const;

/** Báo cáo cho kế toán và marketing: một khoảng ngày (giờ Việt Nam) dùng chung cho mọi phần bên dưới. Mặc định 30 ngày gần nhất; `initialPreset` là mốc nhanh mở sẵn (số "Đã thu" ở trang Hôm nay mở mốc "Hôm nay"). */
export function ReportsTab({ sections = ALL_SECTIONS, initialPreset }: { sections?: readonly ReportSection[]; initialPreset?: (typeof PRESETS)[number]['key'] }) {
  const start = PRESETS.find((p) => p.key === initialPreset);
  const [range, setRange] = useState(() => start?.range() ?? lastDaysRange(30));
  const [preset, setPreset] = useState<string | null>(start?.key ?? '30');
  const pick = (p: (typeof PRESETS)[number]) => {
    setRange(p.range());
    setPreset(p.key);
  };
  const edit = (patch: Partial<typeof range>) => {
    setRange((r) => ({ ...r, ...patch }));
    setPreset(null);
  };
  // Thiếu ngày hoặc ngược thứ tự thì không phần nào tính được: báo một câu ở đây và ẩn các phần (không gỡ, để bộ lọc đã chọn còn nguyên khi sửa lại ngày). Giới hạn số ngày là của từng phần nên vẫn do phần đó báo.
  const orderError = rangeError(range.from, range.to, Number.POSITIVE_INFINITY);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-base font-semibold text-stone-900">Báo cáo</h2>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chọn nhanh khoảng ngày">
            {PRESETS.map((p) => (
              <button key={p.key} type="button" aria-pressed={preset === p.key} onClick={() => pick(p)} className={chipClass(preset === p.key)}>
                {p.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-xs text-stone-600">
            Từ ngày
            <VnDateInput ariaLabel="Từ ngày" value={range.from} max={range.to} rangeMessage={null} onChange={(v) => edit({ from: v })} className={`${FIELD_CLASS} ${TOUCH_H}`} />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-stone-600">
            Đến ngày
            <VnDateInput ariaLabel="Đến ngày" value={range.to} min={range.from} rangeMessage={null} onChange={(v) => edit({ to: v })} className={`${FIELD_CLASS} ${TOUCH_H}`} />
          </label>
        </div>
      </div>
      {orderError && <Notice tone="warning" role="alert">{orderError}</Notice>}
      <div hidden={!!orderError} className="space-y-6">
        {sections.includes('revenue') && <ReportsRevenueSection range={range} />}
        {sections.includes('sources') && <ReportsSourcesSection range={range} />}
        {sections.includes('sources') && <ReportsVerticalSection range={range} />}
        {sections.includes('finance') && <ReportsFinanceSection range={range} />}
      </div>
    </div>
  );
}
