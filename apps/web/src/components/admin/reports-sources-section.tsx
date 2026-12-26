'use client';

import { useQuery } from '@tanstack/react-query';
import { getSourceReport, type ReportRange, type SourceReport, type SourceReportBy } from '@/lib/admin-reports-client';
import { SOURCES_MAX_DAYS, formatPct, rangeError } from '@/lib/admin-reports';
import { formatVnd } from '@/lib/shop-client';
import { formatDate } from '@/lib/format-date';
import { ReportNotes, ReportTotals } from './report-totals';
import { Notice, ScrollRegion, LoadError } from './ui';

/**
 * Khách mới theo nguồn chạm đầu (sàn, thẻ hộp hàng, OA, CTV...) × tuần: đo chiến dịch kéo khách về app có ra đơn không. Số "đang tăng" là
 * tuần mà kỳ 30 ngày chưa đóng (khách tuần đó còn có thể đặt thêm), không phải tuần kém.
 */
export function ReportsSourcesSection({ range, by }: { range: ReportRange; by: SourceReportBy }) {
  const error = rangeError(range.from, range.to, SOURCES_MAX_DAYS);
  const q = useQuery({
    queryKey: ['admin-report-sources', range.from, range.to, by],
    queryFn: () => getSourceReport(range, by),
    enabled: !error,
  });

  return (
    <section className="space-y-2" aria-label="Nguồn khách theo tuần">
      {error && (
        <Notice tone="warning" role="alert">
          {error} Báo cáo nguồn nối khách với đơn của họ nên giới hạn {SOURCES_MAX_DAYS} ngày.
        </Notice>
      )}
      {!error && q.isLoading && <p className="text-sm text-stone-500">Đang tải báo cáo nguồn…</p>}
      {!error && q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được báo cáo nguồn khách.</LoadError>}
      {q.data && !error && <SourcesBody report={q.data} by={by} />}
    </section>
  );
}

function SourcesBody({ report, by }: { report: SourceReport; by: SourceReportBy }) {
  const dim = by === 'campaign' ? 'Chiến dịch' : 'Nguồn';
  if (report.rows.length === 0) {
    return (
      <p className="rounded-card border border-stone-200 bg-stone-0 p-4 text-center text-sm text-stone-500">
        Không có khách mới nào trong khoảng ngày này.
      </p>
    );
  }
  const d = report.windowDays;
  return (
    <>
      <ReportTotals
        items={[
          [report.totals.newUsers, 'khách mới'],
          [report.totals.firstOrderUsers, 'có đơn đầu'],
          [report.totals.secondOrderUsers, 'có đơn 2'],
          [formatVnd(report.totals.revenue), 'doanh thu'],
        ]}
      />
      <SourceTable
        label={`Tổng theo ${dim.toLowerCase()} trong khoảng ngày`}
        rows={report.bySource.map((r) => ({ key: r.source, first: r.label, second: null, ...r, open1: false, open2: false }))}
        firstHeader={dim}
        showWeek={false}
      />
      <SourceTable
        label={`Theo tuần và ${dim.toLowerCase()}`}
        rows={report.rows.map((r) => ({
          key: `${r.week}|${r.source}`,
          first: `Tuần ${formatDate(r.week)}`,
          second: r.label,
          ...r,
          open1: !r.firstWindowClosed,
          open2: !r.secondWindowClosed,
        }))}
        firstHeader="Tuần (từ thứ Hai)"
        secondHeader={dim}
        showWeek
      />
      <ReportNotes>
        <p>
          {formatDate(report.range.from)} – {formatDate(report.range.to)}. Tuần ở hai đầu kỳ chỉ gồm các ngày đã chọn.
        </p>
        <p>Khách mới: tài khoản tạo trong kỳ; không tính nhân viên, khách vãng lai và khách cũ được gắn nguồn lúc gộp.</p>
        <p>
          Có đơn đầu: đặt trong {d} ngày sau khi tạo tài khoản. Có đơn 2: đặt tiếp trong {d} ngày sau đơn đầu. Chỉ tính đơn đã xác nhận, không huỷ hay trả.
        </p>
        <p>Doanh thu: tiền đã thu trong {d} ngày đầu, trừ hoàn một phần.</p>
        <p>
          {by === 'campaign'
            ? 'Không thuộc chiến dịch nào: khách vào không qua link in trên thẻ.'
            : 'Không rõ: tài khoản chưa ghi nguồn.'}{' '}
          Ngoài 40 {dim.toLowerCase()} đông khách nhất thì gộp vào Nguồn khác.
        </p>
      </ReportNotes>
    </>
  );
}

interface TableRow {
  key: string;
  first: string;
  second: string | null;
  newUsers: number;
  firstOrderUsers: number;
  secondOrderUsers: number;
  revenue: number;
  open1: boolean;
  open2: boolean;
}

function SourceTable({
  label,
  rows,
  firstHeader,
  secondHeader = 'Nguồn',
  showWeek,
}: {
  label: string;
  rows: TableRow[];
  firstHeader: string;
  secondHeader?: string;
  showWeek: boolean;
}) {
  const growing = <span className="ml-1 text-stone-500">(đang tăng)</span>;
  return (
    <ScrollRegion label={label} className="rounded-card border border-stone-200 bg-stone-0 shadow-card">
      <table className="w-full min-w-[640px] text-left text-xs">
        <caption className="sr-only">{label}</caption>
        <thead className="bg-stone-50 text-stone-500">
          <tr>
            <th className="px-3 py-2 font-medium">{firstHeader}</th>
            {showWeek && <th className="px-3 py-2 font-medium">{secondHeader}</th>}
            <th className="px-3 py-2 text-right font-medium">Khách mới</th>
            <th className="px-3 py-2 text-right font-medium">Có đơn đầu</th>
            <th className="px-3 py-2 text-right font-medium">Có đơn 2</th>
            <th className="px-3 py-2 text-right font-medium">Doanh thu</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {rows.map((r) => (
            <tr key={r.key} data-source-row={r.key}>
              <td className="px-3 py-2 font-medium text-stone-900">{r.first}</td>
              {showWeek && <td className="px-3 py-2 text-stone-700">{r.second}</td>}
              <td className="px-3 py-2 text-right text-stone-700">{r.newUsers}</td>
              <td className="px-3 py-2 text-right text-stone-700">
                {r.firstOrderUsers}
                {r.newUsers > 0 && <>{' '}<span className="text-stone-500">({formatPct(r.firstOrderUsers, r.newUsers)})</span></>}
                {r.open1 && growing}
              </td>
              <td className="px-3 py-2 text-right text-stone-700">
                {r.secondOrderUsers}
                {r.firstOrderUsers > 0 && <>{' '}<span className="text-stone-500">({formatPct(r.secondOrderUsers, r.firstOrderUsers)} của có đơn đầu)</span></>}
                {r.open2 && growing}
              </td>
              <td className="px-3 py-2 text-right text-stone-900">
                {formatVnd(r.revenue)}
                {r.open1 && growing}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}
