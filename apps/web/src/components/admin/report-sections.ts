export type ReportSection = 'revenue' | 'sources' | 'finance';
export const ALL_SECTIONS: readonly ReportSection[] = ['revenue', 'sources', 'finance'];

/**
 * Phần báo cáo mở cho người đang xem — khớp @AllowStaff của AdminReportsController: doanh thu và file tài chính cho KE_TOAN,
 * bảng nguồn khách cho MARKETING. Phần không có quyền thì không render, nên cũng không gọi API (khỏi 403).
 */
export function reportSectionsFor(isAdmin: boolean, perms: readonly string[]): ReportSection[] {
  if (isAdmin) return [...ALL_SECTIONS];
  return ALL_SECTIONS.filter((s) => (s === 'sources' ? perms.includes('MARKETING') : perms.includes('KE_TOAN')));
}

/** Tab của mục "Báo cáo": id cũng là phần sau dấu # (`/admin?tab=reports#pheu-mua`). Tab đầu tiên không ghi dấu #. */
export const REPORT_VIEWS = ['doanh-thu', 'pheu-mua', 'khach-quay-lai', 'nguon-khach'] as const;
export type ReportView = (typeof REPORT_VIEWS)[number];

export function reportViewsFor(isAdmin: boolean, sections: readonly ReportSection[]): [ReportView, ...ReportView[]] {
  const open: Record<ReportView, boolean> = {
    'doanh-thu': isAdmin || sections.includes('revenue') || sections.includes('finance'),
    'pheu-mua': isAdmin || sections.includes('sources'),
    'khach-quay-lai': isAdmin,
    'nguon-khach': sections.includes('sources'),
  };
  const views = REPORT_VIEWS.filter((v) => open[v]);
  return views.length > 0 ? (views as [ReportView, ...ReportView[]]) : ['doanh-thu'];
}
