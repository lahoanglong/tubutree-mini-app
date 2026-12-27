import { useState } from 'react';
import { ReportTabs } from '@/app/admin/_tabs/report-tabs';
import { adminTabs, fallbackTab, isReportTab, staffTabs, type ReportTab, type Tab } from '@/app/admin/admin-tabs';
import { ReportsTab, type ReportPeriod, type ReportsTarget } from '@/components/admin/reports-tab';

/** Mục Báo cáo như trang quản trị ghép: tab theo quyền, dựng lại theo tab, kỳ xem giữ ở ngoài. `perms` null = chủ. CHỈ dùng trong *.spec.tsx. */
export function ReportsHarness({
  tab: first = 'reports',
  perms = null,
  initialPeriod = null,
  noel = 'off',
  onOpen = () => undefined,
}: {
  noel?: 'on' | 'off';
  tab?: ReportTab;
  perms?: readonly string[] | null;
  initialPeriod?: ReportPeriod | null;
  onOpen?: (t: ReportsTarget) => void;
}) {
  const [tab, setTab] = useState<Tab>(first);
  const [period, setPeriod] = useState(initialPeriod);
  const allowed = perms === null ? adminTabs(noel) : staffTabs(perms);
  const active = allowed.has(tab) ? tab : fallbackTab(tab, allowed);
  return (
    <>
      <ReportTabs active={active} allowed={allowed} onSelect={setTab} />
      {isReportTab(active) && <ReportsTab key={active} tab={active} isAdmin={perms === null} period={period} onPeriodChange={setPeriod} onOpen={onOpen} />}
    </>
  );
}
