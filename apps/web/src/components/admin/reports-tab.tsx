'use client';

import { useState } from 'react';
import type { GrowthWindowDays, RetentionWindowDays, LaunchWatchWindow } from '@tubutree/shared-types';
import { addDaysKey, lastDaysRange, rangeError, vnMonthRange, vnTodayKey } from '@/lib/admin-reports';
import type { SourceReportBy } from '@/lib/admin-reports-client';
import type { ReportTab } from '@/app/admin/admin-tabs';
import { AdvisorStatsCard } from '@/app/admin/advisor-stats-card';
import { AnalyticsTab } from '@/app/admin/analytics-tab';
import { CampaignReadinessCard, type ReadinessTarget } from '@/app/admin/campaign-readiness-card';
import { CustomerRetentionCard } from '@/app/admin/customer-retention-card';
import { GrowthFunnel } from '@/app/admin/growth-hub/growth-funnel';
import { GrowthWinback } from '@/app/admin/growth-hub/growth-winback';
import { ZoneCheckoutFunnelCard } from '@/app/admin/zone-checkout-funnel-card';
import { ZonesReadinessCard } from '@/app/admin/zones-readiness-card';
import { ReportsRevenueSection } from './reports-revenue-section';
import { ReportsSourcesSection } from './reports-sources-section';
import { ReportsStatsRow } from './reports-stats-row';
import { ReportsVerticalSection } from './reports-vertical-section';
import { ReportsFinanceSection } from './reports-finance-section';
import { FIELD_CLASS, Notice, TOUCH_H } from './ui';
import { VnDateInput } from './vn-date-input';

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

/** Kỳ đang xem (giờ Việt Nam). Trang quản trị giữ để đổi tab trong mục Báo cáo không mất kỳ đã chọn. */
export interface ReportPeriod {
  preset: PresetKey;
  from: string;
  to: string;
}

const RETENTION_PRESETS: Partial<Record<PresetKey, RetentionWindowDays>> = { '7': 7, '30': 30, '90': 90 };
const ZONE_WINDOWS: Partial<Record<PresetKey, LaunchWatchWindow>> = { '72h': 'h72', '7': 'd7', '30': 'd30' };
const GROWTH_WINDOWS: Partial<Record<PresetKey, GrowthWindowDays>> = { '7': 7, '30': 30 };

export type ReportsTarget = 'orders' | 'returns' | ReadinessTarget;

/**
 * Nội dung một tab của mục "Báo cáo". Quyền theo tab nằm ở `STAFF_TABS` (khớp @AllowStaff của AdminReportsController); khối chỉ dành cho chủ
 * không render với nhân viên nên không gọi API (khỏi 403). `period` null = 30 ngày gần nhất.
 */
export function ReportsTab({
  tab,
  isAdmin,
  period,
  onPeriodChange,
  onOpen,
}: {
  tab: ReportTab;
  isAdmin: boolean;
  period: ReportPeriod | null;
  onPeriodChange: (p: ReportPeriod) => void;
  onOpen: (target: ReportsTarget) => void;
}) {
  const [by, setBy] = useState<SourceReportBy>('source');
  const preset = period?.preset ?? '30';
  // Kỳ có tên tính lại theo ngày hiện tại: trang để qua đêm thì "Hôm nay" vẫn là hôm nay.
  const range = PRESETS.find((p) => p.key === preset)?.range() ?? { from: period?.from ?? '', to: period?.to ?? '' };
  const { from, to } = range;

  const retentionOnly = tab === 'analytics';
  const retentionDays = RETENTION_PRESETS[preset] ?? 30;
  const options = retentionOnly
    ? PRESETS.filter((p) => RETENTION_PRESETS[p.key])
    : PRESETS.filter((p) => p.key !== '72h' || preset === '72h' || (tab === 'reportFunnel' && isAdmin));
  const pick = (key: PresetKey) => onPeriodChange({ preset: key, ...(PRESETS.find((p) => p.key === key)?.range() ?? range) });
  const edit = (patch: Partial<typeof range>) => onPeriodChange({ preset, ...range, ...patch });
  // Giới hạn số ngày là của từng phần; ở đây chỉ chặn thiếu ngày hoặc ngược thứ tự. Ẩn chứ không gỡ để bộ lọc đã chọn còn nguyên.
  const orderError = retentionOnly ? null : rangeError(from, to, Number.POSITIVE_INFINITY);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={tab === 'reportSources' ? 'sr-only' : 'text-base font-semibold text-stone-900'}>{tab === 'reportFunnel' ? 'Phễu đơn theo mảng' : tab === 'reportSources' ? 'Nguồn khách theo tuần' : 'Báo cáo'}</h2>
        {tab === 'reportSources' && (
          <select aria-label="Nhóm khách theo" value={by} onChange={(e) => setBy(e.target.value as SourceReportBy)} className={`${FIELD_CLASS} ${TOUCH_H}`}>
            <option value="source">Theo nguồn</option>
            <option value="campaign">Theo đợt thẻ</option>
          </select>
        )}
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
                <VnDateInput ariaLabel="Từ ngày" value={from} max={to} rangeMessage={null} onChange={(v) => edit({ from: v })} className={`${FIELD_CLASS} ${TOUCH_H}`} />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-stone-600">
                Đến ngày
                <VnDateInput ariaLabel="Đến ngày" value={to} min={from} rangeMessage={null} onChange={(v) => edit({ to: v })} className={`${FIELD_CLASS} ${TOUCH_H}`} />
              </label>
            </>
          )}
        </div>
      </div>
      {orderError && <Notice tone="warning" role="alert">{orderError}</Notice>}
      {tab === 'reports' && (
        <>
          {isAdmin && (
            <div className="space-y-2">
              <CampaignReadinessCard onOpen={onOpen} />
              <ZonesReadinessCard />
            </div>
          )}
          {isAdmin && <ReportsStatsRow onOpen={onOpen} />}
          <div hidden={!!orderError} className="space-y-4">
            <ReportsRevenueSection range={range} />
            <ReportsFinanceSection range={range} />
          </div>
        </>
      )}
      {tab === 'reportFunnel' && (
        <>
          <div hidden={!!orderError}>
            <ReportsVerticalSection range={range} />
          </div>
          {isAdmin && <GrowthFunnel days={GROWTH_WINDOWS[preset] ?? null} />}
          {isAdmin && <ZoneCheckoutFunnelCard window={ZONE_WINDOWS[preset] ?? null} />}
        </>
      )}
      {tab === 'analytics' && (
        <AnalyticsTab
          periodCard={
            <div className="space-y-4">
              <GrowthWinback />
              <CustomerRetentionCard days={retentionDays} onOpen={onOpen} />
            </div>
          }
        />
      )}
      {tab === 'reportSources' && (
        <>
          <div hidden={!!orderError}>
            <ReportsSourcesSection range={range} by={by} />
          </div>
          {isAdmin && <AdvisorStatsCard />}
        </>
      )}
    </div>
  );
}
