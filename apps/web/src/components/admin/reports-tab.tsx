'use client';

import { useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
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
import { WeeklyReportBoard } from '@/app/admin/bao-cao-tuan/weekly-report-board';
import { ReportsRevenueSection } from './reports-revenue-section';
import { ReportsSourcesSection } from './reports-sources-section';
import { ReportsStatsRow } from './reports-stats-row';
import { ReportsVerticalSection } from './reports-vertical-section';
import { ReportsFinanceSection } from './reports-finance-section';
import { RecycleFunnel, SecondOrderCard } from './launch-watch-blocks';
import { formatUpdatedAt } from './launch-watch-format';
import { NoelMetricsTab } from './noel-metrics-tab';
import { PurchaseFunnelBlock } from './purchase-funnel-block';
import { PurchaseFunnelSourceBlock } from './purchase-funnel-source-block';
import { LAUNCH_WATCH_KEY, useLaunchWatch } from './use-launch-watch';
import { BTN_SECONDARY, FIELD_CLASS, Notice, TOUCH_H } from './ui';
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

const FUNNEL_KEYS: ReadonlySet<unknown> = new Set([LAUNCH_WATCH_KEY[0], 'admin-purchase-funnel', 'admin-funnel-by-source', 'admin-zone-funnel', 'admin-growth-overview', 'admin-report-vertical']);
const isFunnelQuery = { predicate: (q: { queryKey: readonly unknown[] }) => FUNNEL_KEYS.has(q.queryKey[0]) };

/** Tải lại mọi phễu đang hiện của tab Phễu mua. Giờ cập nhật là của máy chủ (API giữ kết quả 60 giây). */
function FunnelRefresh({ showTime }: { showTime: boolean }) {
  const qc = useQueryClient();
  const busy = useIsFetching(isFunnelQuery) > 0;
  const { data } = useLaunchWatch({ enabled: showTime });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (qc.isFetching(isFunnelQuery) === 0) void qc.invalidateQueries(isFunnelQuery);
        }}
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        className={`${BTN_SECONDARY} aria-disabled:opacity-60`}
      >
        Làm mới
      </button>
      {showTime && data && <span className="text-xs text-stone-600">Cập nhật lúc {formatUpdatedAt(data.generatedAt)}</span>}
    </>
  );
}

/** Các phễu theo phiên và theo khách, chỉ chủ xem được. `win` null = kỳ đang xem không có số cho các phễu này. */
function OwnerFunnels({ win, days }: { win: LaunchWatchWindow | null; days: GrowthWindowDays | null }) {
  if (win === null) return <Notice tone="info">Chọn 72 giờ, 7 ngày hoặc 30 ngày để xem phễu mua, phễu theo kênh, theo khu và phễu Đổi rác.</Notice>;
  return (
    <div className="space-y-4">
      <PurchaseFunnelBlock win={win} />
      {days !== null && <GrowthFunnel days={days} />}
      <PurchaseFunnelSourceBlock win={win} />
      <ZoneCheckoutFunnelCard window={win} />
      <RecycleFunnel win={win} />
    </div>
  );
}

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
  const ownerFunnels = tab === 'reportFunnel' && isAdmin;
  const win = ZONE_WINDOWS[preset] ?? null;

  // Hai tab này có kỳ riêng (tuần đã đóng, mùa Noel) nên không dùng ô Kỳ xem.
  if (tab === 'reportWeekly') return <WeeklyReportBoard />;
  if (tab === 'noel') return <NoelMetricsTab />;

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
                {p.key === '72h' && ownerFunnels ? '72 giờ' : p.label}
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
          {ownerFunnels && <FunnelRefresh showTime={win !== null} />}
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
            {ownerFunnels && preset === '72h' && <p className="text-xs text-stone-600">Phễu đơn theo mảng đếm 3 ngày theo lịch, kể cả hôm nay. Phễu chuyển đổi và giữ chân chỉ có ở kỳ 7 và 30 ngày.</p>}
          </div>
          {ownerFunnels && <OwnerFunnels win={win} days={GROWTH_WINDOWS[preset] ?? null} />}
        </>
      )}
      {tab === 'analytics' && (
        <AnalyticsTab
          periodCard={
            <div className="space-y-4">
              <GrowthWinback />
              <CustomerRetentionCard days={retentionDays} onOpen={onOpen} />
              <SecondOrderCard />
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
