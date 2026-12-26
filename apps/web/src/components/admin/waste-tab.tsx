'use client';

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Download } from 'lucide-react';
import type { WasteAlertDTO, WasteMonthMetrics, WasteOverviewDTO } from '@tubutree/shared-types';
import { downloadWasteMonthlyCsv, getConfig, getWasteOverview } from '@/lib/admin-client';
import { formatCount } from '@/lib/checkout-points';
import { formatVnd } from '@/lib/format-vnd';
import {
  WASTE_ADMIN_SECTIONS,
  WASTE_METHOD_LABELS,
  WASTE_REJECTION_REASON_LABELS,
  WASTE_REQUEST_STATUS_LABELS,
  WASTE_SECTION_LABELS,
  WASTE_STAFF_SECTIONS,
  type WasteSection,
} from '@/lib/waste-labels';
import { RowMenu } from '@/app/merchant/row-menu';
import { BTN_LINK, BTN_SECONDARY, chipClass, FIELD_XS, Notice, StatCardsSkeleton, ToneBadge, LoadError } from './ui';
import { WasteConfigCard } from './waste-config-card';
import { VnMonthInput } from './vn-date-input';
import { WasteGiftsSection } from './waste-gifts-section';
import { WasteItemsSection } from './waste-items-section';
import { WastePointsSection } from './waste-points-section';
import { WasteRequestsSection } from './waste-requests-section';

/** Thẻ hộp việc nhờ tab mở một hàng đợi; `n` là Date.now() lúc bấm để trang remount tab bằng `key`. */
export type WasteSeed = { section: 'points' | 'requests' | 'gifts'; preset: string; n: number };

const DASH = '—';
const CARD = 'rounded-control border border-stone-200 bg-stone-0 p-3';
const LABEL = 'text-xs text-stone-600';
const VALUE = 'text-base font-semibold text-stone-900';

const WASTE_USER_PARAM = /^[A-Za-z0-9_-]{1,64}$/;
const readWasteUser = (isAdmin: boolean): string | null => {
  if (!isAdmin || typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('wasteUser');
  return v !== null && WASTE_USER_PARAM.test(v) ? v : null;
};

export function WasteTab({
  isAdmin,
  seed,
  canFulfil = true,
  inboxEnabled = false,
  trailing,
}: {
  isAdmin: boolean;
  seed?: WasteSeed | null;
  canFulfil?: boolean;
  /** Vai trò mở được hộp việc thì ô Trạng thái mới có số đếm; vai trò khác gọi sẽ nhận 403. */
  inboxEnabled?: boolean;
  /** Nút của khung trang đặt ở cuối hàng tab. */
  trailing?: ReactNode;
}) {
  const sections = isAdmin ? WASTE_ADMIN_SECTIONS : WASTE_STAFF_SECTIONS;
  const [wasteUserId] = useState<string | null>(() => readWasteUser(isAdmin));
  const [section, setSection] = useState<WasteSection>(() =>
    wasteUserId ? 'requests' : seed && sections.includes(seed.section) ? seed.section : 'requests',
  );
  const overview = useQuery({ queryKey: ['admin-waste-overview'], queryFn: getWasteOverview, enabled: isAdmin });
  const config = useQuery({ queryKey: ['admin-config', 'waste'], queryFn: () => getConfig('waste'), enabled: isAdmin });
  const loyaltyConfig = useQuery({ queryKey: ['admin-config', 'loyalty'], queryFn: () => getConfig('loyalty'), enabled: isAdmin });
  const enabledRow = config.data?.find((r) => r.key === 'waste.enabled');
  const showOff = isAdmin && config.isSuccess && enabledRow?.value !== true;

  return (
    <div className="space-y-2" data-waste-tab={isAdmin ? 'admin' : 'staff'}>
      <div className="relative flex items-center gap-2">
        {/* Menu quản trị đã nói đang ở tab nào: tiêu đề chỉ còn cho trình đọc màn hình. */}
        <h2 className="sr-only">Đổi rác lấy quà</h2>
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto sm:gap-2" role="group" aria-label="Mục đổi rác">
          {sections.map((s) => (
            <button key={s} type="button" aria-pressed={section === s} className={`${chipClass(section === s)} shrink-0`} onClick={() => setSection(s)}>
              {WASTE_SECTION_LABELS[s]}
            </button>
          ))}
        </div>
        {isAdmin && <RowMenu label="Thêm" showLabel items={[{ label: WASTE_SECTION_LABELS.config, onSelect: () => setSection('config') }]} />}
        {trailing}
      </div>
      {showOff && section !== 'config' && (
        <div className="flex items-center justify-between gap-2 rounded-control border border-info-fg bg-info-bg px-3 text-xs text-info-fg">
          <span className="min-w-0">Chương trình đang tắt với khách, kho vẫn nhận kiện.</span>
          <button type="button" className={`${BTN_LINK} shrink-0`} onClick={() => setSection('config')}>
            Bật lại
          </button>
        </div>
      )}
      {isAdmin && overview.isError && <LoadError onRetry={() => void overview.refetch()} retrying={overview.isFetching}>Không tải được số liệu tháng và cảnh báo.</LoadError>}
      {isAdmin && overview.data && <AlertList alerts={overview.data.alerts} />}
      <div data-waste-section={section}>
        {section === 'requests' && <WasteRequestsSection isAdmin={isAdmin} seed={seed} initialUserId={wasteUserId} inboxEnabled={inboxEnabled} />}
        {section === 'points' && <WastePointsSection seed={seed} />}
        {section === 'gifts' && <WasteGiftsSection isAdmin={isAdmin} seed={seed} canFulfil={canFulfil} />}
        {section === 'items' && <WasteItemsSection />}
        {section === 'summary' && isAdmin && overview.isPending && <StatCardsSkeleton label="Đang tải số liệu tháng" />}
        {section === 'summary' && isAdmin && overview.data && (
          <div className="space-y-3">
            <MonthStrip data={overview.data} />
            <MonthDetails data={overview.data} />
          </div>
        )}
        {section === 'config' && isAdmin && <WasteConfigCard rows={config.data} loyaltyRows={loyaltyConfig.data} />}
      </div>
    </div>
  );
}

const alertSubject = (a: WasteAlertDTO) => a.pointName ?? a.confirmerName ?? 'Toàn chương trình';

/** Một dòng gập: có cảnh báo thì luôn thấy số và nơi xảy ra, chi tiết mở ra mới đẩy danh sách yêu cầu xuống. */
function AlertList({ alerts }: { alerts: WasteAlertDTO[] }) {
  if (alerts.length === 0) return null;
  return (
    <details className="group rounded-control border border-warning-fg bg-warning-bg text-sm text-warning-fg" data-waste-alerts>
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 font-medium sm:min-h-9">
        <span className="min-w-0 truncate">{`${formatCount(alerts.length)} cảnh báo bất thường: ${[...new Set(alerts.map(alertSubject))].join(', ')}`}</span>
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <ul className="space-y-2 px-3 pb-3">
        {alerts.map((a, i) => (
          <li key={`${a.kind}-${a.pointId ?? ''}-${a.confirmerName ?? ''}-${i}`} data-waste-alert className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{alertSubject(a)}</span>
            <span className="min-w-0 flex-1 break-words">{a.detail}</span>
            <ToneBadge tone="warning">{a.threshold === null ? `${formatCount(a.value)}` : `${formatCount(a.value)} / ngưỡng ${formatCount(a.threshold)}`}</ToneBadge>
          </li>
        ))}
      </ul>
    </details>
  );
}

const sumMethods = (m: WasteMonthMetrics) => Object.values(m.requestsCreatedByMethod).reduce((a, b) => a + b, 0);
const orDash = (n: number | null | undefined, fmt: (v: number) => string = formatCount) => (n === null || n === undefined ? DASH : fmt(n));

function titleOfMonth(month: string): string {
  const [y, m] = month.split('-');
  return `Tháng ${m}/${y}`;
}

function Scalar({ k, label, current, previous, sub }: { k: string; label: string; current: string; previous: string; sub?: ReactNode }) {
  return (
    <div className={CARD} data-metric={k}>
      <div className={LABEL}>{label}</div>
      <div className={VALUE}>{current}</div>
      {sub && <div className="text-xs text-stone-600">{sub}</div>}
      <div className="text-xs text-stone-500">Tháng trước: {previous}</div>
    </div>
  );
}

function ListCard({ k, label, lines, foot }: { k: string; label: string; lines: string[]; foot?: string }) {
  return (
    <div className={CARD} data-metric={k}>
      <div className={LABEL}>{label}</div>
      <ul className="mt-1 space-y-0.5 text-sm text-stone-800">
        {lines.length === 0 ? <li>{DASH}</li> : lines.map((l, i) => <li key={i}>{l}</li>)}
      </ul>
      {foot && <div className="mt-1 text-xs text-stone-500">{foot}</div>}
    </div>
  );
}

const netPoints = (m: WasteMonthMetrics) => m.pointsIssued - m.pointsReversed;

const STRIP_METRICS: readonly { k: string; label: string; of: (m: WasteMonthMetrics) => number; fmt: (v: number) => string }[] = [
  { k: 'requestsCreated', label: 'Yêu cầu tạo mới', of: sumMethods, fmt: formatCount },
  { k: 'completed', label: 'Hoàn tất', of: (m) => m.requestsByStatus.COMPLETED, fmt: formatCount },
  { k: 'pointsIssued', label: 'Điểm đã cộng', of: (m) => m.pointsIssued, fmt: formatCount },
  { k: 'pointsNet', label: 'Điểm đã hứa cộng', of: netPoints, fmt: formatCount },
  { k: 'expiredCount', label: 'Hết hạn', of: (m) => m.expiredCount, fmt: formatCount },
  { k: 'carrierCostVnd', label: 'Phí ship đã nhập', of: (m) => m.carrierCostVnd, fmt: formatVnd },
];

function MonthStrip({ data }: { data: WasteOverviewDTO }) {
  const { current: cur, previous: prev } = data;
  const hasValue = (s: (typeof STRIP_METRICS)[number]) => s.of(cur) !== 0 || s.of(prev) !== 0;
  const shown = STRIP_METRICS.filter(hasValue);
  const zero = STRIP_METRICS.filter((s) => !hasValue(s));
  const [month, setMonth] = useState(data.month);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const byMethod = (Object.keys(WASTE_METHOD_LABELS) as (keyof typeof WASTE_METHOD_LABELS)[]).map((m) => `${WASTE_METHOD_LABELS[m]}: ${formatCount(cur.requestsCreatedByMethod[m])}`).join(' · ');
  const download = async () => {
    setBusy(true);
    setErr(null);
    try {
      await downloadWasteMonthlyCsv(month);
    } catch {
      setErr('Không tải được tệp CSV.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3" aria-label="Số liệu tháng">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-base font-semibold text-stone-900">Tháng này ({titleOfMonth(data.month).replace(/^Tháng /, '')})</h3>
        <div className="flex flex-wrap items-center gap-2">
          <VnMonthInput ariaLabel="Tháng xuất CSV" className={FIELD_XS} value={month} onChange={setMonth} />
          <button type="button" className={`${BTN_SECONDARY} inline-flex items-center gap-1`} disabled={busy || !month} onClick={download}>
            <Download size={14} aria-hidden="true" />
            Tải CSV
          </button>
        </div>
      </div>
      {err && <Notice tone="danger" role="alert">{err}</Notice>}
      {shown.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-month-strip>
          {shown.map((s) => (
            <Scalar key={s.k} k={s.k} label={s.label} current={s.fmt(s.of(cur))} previous={s.fmt(s.of(prev))} sub={s.k === 'requestsCreated' ? byMethod : undefined} />
          ))}
        </div>
      )}
      {zero.length > 0 && (
        <p data-month-zero className="text-xs text-stone-600">
          {`Chưa có trong hai tháng: ${zero.map((s) => s.label).join(', ')}.`}
        </p>
      )}
    </section>
  );
}

function MonthDetails({ data }: { data: WasteOverviewDTO }) {
  const { current: cur, previous: prev } = data;
  const created = sumMethods(cur);
  const hours = (m: WasteMonthMetrics) => (m.completeHoursP50 === null || m.completeHoursP90 === null ? DASH : `${formatCount(m.completeHoursP50)} giờ / ${formatCount(m.completeHoursP90)} giờ`);
  const prevTag = (v: string | undefined) => ` · tháng trước ${v ?? DASH}`;
  const pointName = (id: string) =>
    cur.unitsByPoint.find((p) => p.pointId === id)?.pointName ?? cur.quotaByPoint.find((p) => p.pointId === id)?.pointName ?? id;

  const statusLines = (Object.keys(WASTE_REQUEST_STATUS_LABELS) as (keyof typeof WASTE_REQUEST_STATUS_LABELS)[]).map(
    (s) => `${WASTE_REQUEST_STATUS_LABELS[s]}: ${formatCount(cur.requestsByStatus[s])}${prevTag(prev.requestsByStatus?.[s] === undefined ? undefined : formatCount(prev.requestsByStatus[s]))}`,
  );
  const itemLines = cur.unitsByItem.map((r) => {
    const p = prev.unitsByItem.find((x) => x.itemId === r.itemId);
    return `${r.itemName} · ${formatCount(r.qty)} ${r.unitLabel}${prevTag(p ? formatCount(p.qty) : undefined)}`;
  });
  const pointLines = cur.unitsByPoint.map((r) => {
    const p = prev.unitsByPoint.find((x) => x.pointId === r.pointId);
    return `${r.pointName} · ${formatCount(r.qty)}${prevTag(p ? formatCount(p.qty) : undefined)}`;
  });
  const pctLines = [
    ...(Object.keys(WASTE_METHOD_LABELS) as (keyof typeof WASTE_METHOD_LABELS)[]).map((m) => {
      const v = cur.receivedDeclaredPctByMethod[m];
      const pv = prev.receivedDeclaredPctByMethod?.[m];
      return `${WASTE_METHOD_LABELS[m]}: ${v === null ? DASH : `${formatCount(v)}%`}${prevTag(pv === null || pv === undefined ? undefined : `${formatCount(pv)}%`)}`;
    }),
    ...cur.receivedDeclaredPctByPoint.map((r) => {
      const p = prev.receivedDeclaredPctByPoint.find((x) => x.pointId === r.pointId);
      return `${pointName(r.pointId)}: ${r.pct === null ? DASH : `${formatCount(r.pct)}%`}${prevTag(p?.pct === null || p?.pct === undefined ? undefined : `${formatCount(p.pct)}%`)}`;
    }),
  ];
  const prevCreated = sumMethods(prev);
  const rate = (count: number, total: number) => (total === 0 ? DASH : `${formatCount(Math.round((count * 1000) / total) / 10)}%`);
  const rejectionLines = (Object.keys(WASTE_REJECTION_REASON_LABELS) as (keyof typeof WASTE_REJECTION_REASON_LABELS)[]).map(
    (r) => `${WASTE_REJECTION_REASON_LABELS[r]}: ${formatCount(cur.rejectionsByReason[r])} · ${rate(cur.rejectionsByReason[r], created)}${prevTag(prev.rejectionsByReason?.[r] === undefined ? undefined : `${formatCount(prev.rejectionsByReason[r])} · ${rate(prev.rejectionsByReason[r], prevCreated)}`)}`,
  );
  const quotaLines = cur.quotaByPoint.map((r) => {
    const p = prev.quotaByPoint.find((x) => x.pointId === r.pointId);
    return `${r.pointName} · ${formatCount(r.used)} / ${r.quota === null ? 'Không hạn mức' : formatCount(r.quota)} · ${formatCount(r.confirmations)} lượt${prevTag(p ? `${formatCount(p.used)} · ${formatCount(p.confirmations)} lượt` : undefined)}`;
  });

  return (
    <details className="group rounded-control border border-stone-200 p-3" data-month-details>
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-stone-900">
          Xem báo cáo tháng
          <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Scalar k="completeHours" label="Giờ tới hoàn tất (trung vị / P90)" current={hours(cur)} previous={hours(prev)} />
        <Scalar k="pointsReversed" label="Điểm đã thu hồi" current={formatCount(cur.pointsReversed)} previous={formatCount(prev.pointsReversed)} />
        <Scalar k="pickupCount" label="Thu kèm đơn" current={formatCount(cur.pickupCount)} previous={formatCount(prev.pickupCount)} />
        <Scalar k="costVndPer1000PointsIssued" label="Phí ship mỗi 1.000 điểm đã cộng" current={orDash(cur.costVndPer1000PointsIssued, formatVnd)} previous={orDash(prev.costVndPer1000PointsIssued, formatVnd)} />
        <Scalar k="repeatCustomers60d" label="Khách quay lại trong 60 ngày" current={formatCount(cur.repeatCustomers60d)} previous={formatCount(prev.repeatCustomers60d)} />
        <ListCard k="requestsByStatus" label="Yêu cầu theo trạng thái" lines={statusLines} />
        <ListCard k="unitsByItem" label="Số đơn vị theo món" lines={itemLines} />
        <ListCard k="unitsByPoint" label="Số đơn vị theo điểm nhận" lines={pointLines} />
        <ListCard k="receivedDeclaredPct" label="Thực nhận so với số khai" lines={pctLines} />
        <ListCard k="rejections" label="Từ chối theo lý do" lines={rejectionLines} />
        <ListCard k="quotaByPoint" label="Hạn mức đại lý đã dùng" lines={quotaLines} />
        <ListCard
          k="weight"
          label="Khối lượng thực nhận / ước tính"
          lines={[`${orDash(cur.receivedWeightGrams)} g / ${orDash(cur.estimatedWeightGrams)} g ước tính`]}
        />
        <ListCard
          k="orders"
          label="Đơn mua của khách"
          lines={[`Khách có đổi rác: ${formatCount(cur.ordersOfExchangers)} đơn · Khách không đổi: ${formatCount(cur.ordersOfNonExchangers)} đơn`]}
          foot="Chỉ để xem, không kết luận nhân quả"
        />
      </div>
    </details>
  );
}
