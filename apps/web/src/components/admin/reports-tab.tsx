'use client';

import { useState } from 'react';
import type { RetentionWindowDays, LaunchWatchWindow } from '@tubutree/shared-types';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { addDaysKey, lastDaysRange, rangeError, vnMonthRange, vnTodayKey } from '@/lib/admin-reports';
import { AdvisorStatsCard } from '@/app/admin/advisor-stats-card';
import { AnalyticsTab } from '@/app/admin/analytics-tab';
import { CampaignReadinessCard, type ReadinessTarget } from '@/app/admin/campaign-readiness-card';
import { CustomerRetentionCard } from '@/app/admin/customer-retention-card';
import { ZoneCheckoutFunnelCard } from '@/app/admin/zone-checkout-funnel-card';
import { ZonesReadinessCard } from '@/app/admin/zones-readiness-card';
import { ReportsRevenueSection } from './reports-revenue-section';
import { ReportsSourcesSection } from './reports-sources-section';
import { ReportsStatsRow } from './reports-stats-row';
import { ReportsVerticalSection } from './reports-vertical-section';
import { ReportsFinanceSection } from './reports-finance-section';
import { FIELD_CLASS, Notice, TOUCH_H } from './ui';
import { VnDateInput } from './vn-date-input';
import { useSection } from './section-hash';
import { ALL_SECTIONS, reportViewsFor, type ReportSection, type ReportView } from './report-sections';

export { reportSectionsFor, type ReportSection } from './report-sections';

const PRESETS = [
  { key: '72h', label: '3 ngày', range: () => lastDaysRange(3) },
  { key: 'today', label: 'Hôm nay', range: () => ({ from: vnTodayKey(), to: vnTodayKey() }) },
  { key: 'yesterday', label: 'Hôm qua', range: () => ({ from: addDaysKey(vnTodayKey(), -1), to: addDaysKey(vnTodayKey(), -1) }) },
  { key: '7', label: '7 ngày', range: () => lastDaysRange(7) },
  { key: '30', label: '30 ngày', range: () => lastDaysRange(30) },
  { key: '90', label: '90 ngày', range: () => lastDaysRange(90) },
  { key: 'month', label: 'Tháng này', range: () => vnMonthRange(0) },
  { key: 'lastMonth', label: 'Tháng trước', range: () => vnMonthRange(-1) },
] as const;
type PresetKey = (typeof PRESETS)[number]['key'] | 'custom';

const VIEW_LABELS: Record<ReportView, string> = { 'doanh-thu': 'Doanh thu', 'pheu-mua': 'Phễu mua', 'khach-quay-lai': 'Khách quay lại', 'nguon-khach': 'Nguồn khách' };
const RETENTION_PRESETS: Partial<Record<PresetKey, RetentionWindowDays>> = { '7': 7, '30': 30, '90': 90 };
const ZONE_WINDOWS: Partial<Record<PresetKey, LaunchWatchWindow>> = { '72h': 'h72', '7': 'd7', '30': 'd30' };

export type ReportsTarget = 'orders' | 'returns' | ReadinessTarget;

/**
 * Mục "Báo cáo": một hàng tab và một ô kỳ xem (giờ Việt Nam) dùng chung cho các tab. Tab và khối không có quyền thì không render,
 * nên không gọi API (khỏi 403). Mặc định 30 ngày; `initialPreset` là mốc mở sẵn (số "Đã thu" ở trang Hôm nay mở "Hôm nay").
 */
export function ReportsTab({
  sections = ALL_SECTIONS,
  isAdmin = false,
  initialPreset,
  onOpen = () => undefined,
}: {
  sections?: readonly ReportSection[];
  isAdmin?: boolean;
  initialPreset?: 'today';
  onOpen?: (target: ReportsTarget) => void;
}) {
  const views = reportViewsFor(isAdmin, sections);
  const [view, setView] = useSection(views);
  const [preset, setPreset] = useState<PresetKey>(initialPreset ?? '30');
  const [range, setRange] = useState(() => PRESETS.find((p) => p.key === initialPreset)?.range() ?? lastDaysRange(30));

  const retentionOnly = view === 'khach-quay-lai';
  const retentionDays = RETENTION_PRESETS[preset] ?? 30;
  const options = retentionOnly
    ? PRESETS.filter((p) => RETENTION_PRESETS[p.key])
    : PRESETS.filter((p) => p.key !== '72h' || preset === '72h' || (view === 'pheu-mua' && isAdmin));
  const pick = (key: PresetKey) => {
    setPreset(key);
    const found = PRESETS.find((p) => p.key === key);
    if (found) setRange(found.range());
  };
  const edit = (patch: Partial<typeof range>) => setRange((r) => ({ ...r, ...patch }));
  // Giới hạn số ngày là của từng phần; ở đây chỉ chặn thiếu ngày hoặc ngược thứ tự. Ẩn chứ không gỡ để bộ lọc đã chọn còn nguyên.
  const orderError = retentionOnly ? null : rangeError(range.from, range.to, Number.POSITIVE_INFINITY);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-stone-900">Báo cáo</h2>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Kỳ xem" value={retentionOnly ? String(retentionDays) : preset} onChange={(e) => pick(e.target.value as PresetKey)} className={`${FIELD_CLASS} ${TOUCH_H}`}>
            {options.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
            {!retentionOnly && <option value="custom">Chọn ngày…</option>}
          </select>
          {!retentionOnly && preset === 'custom' && (
            <>
              <label className="flex items-center gap-1.5 text-xs text-stone-600">
                Từ ngày
                <VnDateInput ariaLabel="Từ ngày" value={range.from} max={range.to} rangeMessage={null} onChange={(v) => edit({ from: v })} className={`${FIELD_CLASS} ${TOUCH_H}`} />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-stone-600">
                Đến ngày
                <VnDateInput ariaLabel="Đến ngày" value={range.to} min={range.from} rangeMessage={null} onChange={(v) => edit({ to: v })} className={`${FIELD_CLASS} ${TOUCH_H}`} />
              </label>
            </>
          )}
        </div>
      </div>
      {views.length > 1 && <SegmentedTabs scroll label="Mục Báo cáo" items={views.map((v) => ({ key: v, label: VIEW_LABELS[v] }))} value={view} onChange={(k) => setView(k as ReportView)} />}
      {orderError && <Notice tone="warning" role="alert">{orderError}</Notice>}
      {view === 'doanh-thu' && (
        <>
          {isAdmin && (
            <div className="space-y-2">
              <CampaignReadinessCard onOpen={onOpen} />
              <ZonesReadinessCard />
            </div>
          )}
          {isAdmin && <ReportsStatsRow onOpen={onOpen} />}
          <div hidden={!!orderError} className="space-y-4">
            {sections.includes('revenue') && <ReportsRevenueSection range={range} />}
            {sections.includes('finance') && <ReportsFinanceSection range={range} />}
          </div>
        </>
      )}
      {view === 'pheu-mua' && (
        <>
          {sections.includes('sources') && (
            <div hidden={!!orderError}>
              <ReportsVerticalSection range={range} />
            </div>
          )}
          {isAdmin && <ZoneCheckoutFunnelCard window={ZONE_WINDOWS[preset] ?? null} />}
        </>
      )}
      {view === 'khach-quay-lai' && (
        <>
          <AnalyticsTab periodCard={<CustomerRetentionCard days={retentionDays} onOpen={onOpen} />} />
        </>
      )}
      {view === 'nguon-khach' && (
        <>
          <div hidden={!!orderError}>
            <ReportsSourcesSection range={range} />
          </div>
          {isAdmin && <AdvisorStatsCard />}
        </>
      )}
    </div>
  );
}
