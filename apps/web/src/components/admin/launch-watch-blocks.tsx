'use client';

import { useState, type ReactNode } from 'react';
import type { LaunchWatchSecondOrder, LaunchWatchWindow, LaunchWatchWindowDTO } from '@tubutree/shared-types';
import { formatDateTime } from '@/lib/format-date';
import { ListSkeleton, LoadError, Notice, ScrollRegion, chipClass } from '@/components/admin/ui';
import {
  WINDOW_OPTIONS,
  fraudAlerts,
  formatCount,
  formatPct,
  formatUpdatedAt,
  funnelWithPct,
  metricLevel,
  ratioPct,
  webhookRejectAlerts,
  type AlertLevel,
  type FraudAlert,
  type FraudMetric,
} from '@/components/admin/launch-watch-format';
import { useLaunchWatch } from '@/components/admin/use-launch-watch';

const LEVEL_CLASS: Record<AlertLevel, string> = {
  ok: 'text-stone-900',
  amber: 'bg-warning-bg font-semibold text-warning-fg',
  red: 'bg-danger-bg font-semibold text-danger-fg',
};

/** Chi tiết webhook bị từ chối, ở đầu tab Kết nối; dưới ngưỡng thì không hiện gì. Luôn tính theo 1 giờ gần nhất. */
export function WebhookRejectNotices() {
  const q = useLaunchWatch();
  if (q.isError) return <LoadError message="Không tải được số lần webhook bị từ chối." onRetry={() => q.refetch()} retrying={q.isFetching} />;
  const alerts = webhookRejectAlerts(q.data?.webhookRejects);
  if (alerts.length === 0) return null;
  return (
    <section aria-label="Cảnh báo webhook" className="space-y-2">
      {alerts.map((a) => (
        <Notice key={a.source} tone="danger" role="alert">
          <strong className="block text-sm font-semibold">{a.title}</strong>
          <span className="block">{a.counts}</span>
          <span className="block">{a.hint}</span>
        </Notice>
      ))}
    </section>
  );
}

/** Phễu Đổi rác của kỳ đang xem ở Báo cáo, tab Phễu mua. */
export function RecycleFunnel({ win }: { win: LaunchWatchWindow }) {
  const q = useLaunchWatch();
  return (
    <section aria-label="Phễu Đổi rác" className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
      <h2 className="text-base font-semibold text-stone-900">Phễu Đổi rác</h2>
      <p className="mt-0.5 text-xs text-stone-600">Số khách khác nhau đi qua từng bước. Cột Tổng không bằng Web cộng Mini App vì một khách có thể dùng cả hai.</p>
      <div className="mt-2">
        {q.isLoading ? (
          <ListSkeleton label="Đang tải phễu Đổi rác" rows={3} className="h-16" />
        ) : q.isError || !q.data ? (
          <LoadError message="Không tải được phễu Đổi rác." onRetry={() => q.refetch()} retrying={q.isFetching} />
        ) : (
          <RecycleTable window={q.data.windows[win]} />
        )}
      </div>
    </section>
  );
}

function RecycleTable({ window: w }: { window: LaunchWatchWindowDTO }) {
  const rows = funnelWithPct(w.funnel.rows);
  const noData = rows.every((r) => r.total === 0) && w.funnel.confirmedRequests === 0;
  return (
    <>
      <ScrollRegion label="Phễu Đổi rác theo bước">
        <table className="w-full text-sm sm:min-w-[460px] tabular-nums">
          <thead>
            <tr className="text-left text-stone-500">
              <th scope="col" className="py-1 pr-2 font-medium">Bước</th>
              <th scope="col" className="px-2 text-right font-medium">Web</th>
              <th scope="col" className="px-2 text-right font-medium">Mini App</th>
              <th scope="col" className="px-2 text-right font-medium">Tổng</th>
              <th scope="col" className="pl-2 text-right font-medium">So với bước vào</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.step} className="border-t border-stone-200">
                <th scope="row" className="py-2 pr-2 text-left font-normal text-stone-900">{r.label}</th>
                <td className="px-2 text-right">{formatCount(r.web)}</td>
                <td className="px-2 text-right">{formatCount(r.miniapp)}</td>
                <td className="px-2 text-right font-medium">{formatCount(r.total)}</td>
                <td className="pl-2 text-right text-stone-700">{formatPct(r.pctOfEnter)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      {noData && <p className="mt-2 text-sm text-stone-600">Chưa có khách nào đi qua phễu trong khoảng thời gian này.</p>}
      <p className="mt-2 text-sm text-stone-900 tabular-nums">
        Kho đã nhận rác thật: <strong>{formatCount(w.funnel.confirmedRequests)}</strong> yêu cầu · <strong>{formatCount(w.funnel.confirmedUsers)}</strong> khách
      </p>
    </>
  );
}

function MetricRow({ label, value, level = 'ok', note }: { label: string; value: ReactNode; level?: AlertLevel; note?: string }) {
  return (
    <div className={`flex min-h-[44px] items-center justify-between gap-3 rounded-control px-2 py-1.5 sm:min-h-[36px] ${LEVEL_CLASS[level]}`} data-level={level}>
      <dt className="min-w-0 text-sm">
        {label}
        {note && <span className="block text-xs font-normal text-stone-500">{note}</span>}
      </dt>
      <dd className="shrink-0 text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function FraudGroup({ title, alerts, metrics, children }: { title: string; alerts: readonly FraudAlert[]; metrics: readonly FraudMetric[]; children: ReactNode }) {
  const own = alerts.filter((a) => metrics.includes(a.metric));
  return (
    <div role="group" aria-label={title} className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <h4 className="text-sm font-semibold text-stone-900">{title}</h4>
      <dl className="mt-1 divide-y divide-stone-100">{children}</dl>
      {own.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {own.map((a) => (
            <Notice key={a.metric} tone={a.level === 'red' ? 'danger' : 'warning'} role={a.level === 'red' ? 'alert' : 'status'}>
              {a.message}
            </Notice>
          ))}
        </div>
      )}
    </div>
  );
}

/** Tab "Gian lận" của Sức khoẻ hệ thống; mở ở 72 giờ, cùng kỳ với dòng ở Cần xem và Hôm nay. */
export function FraudSection() {
  const [win, setWin] = useState<LaunchWatchWindow>('h72');
  const q = useLaunchWatch();
  return (
    <section aria-label="Chống gian lận">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="mr-auto text-base font-semibold text-stone-900">Chống gian lận</h3>
        <div role="group" aria-label="Khoảng thời gian" className="flex gap-1.5">
          {WINDOW_OPTIONS.map((o) => (
            <button key={o.key} type="button" aria-pressed={win === o.key} onClick={() => setWin(o.key)} className={chipClass(win === o.key)}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-stone-600">
        Chỉ có số tổng hợp, không có thông tin khách. Ô đỏ là vi phạm luật gắn quà cần xử lý ngay, ô vàng là bất thường cần xem.
        {q.data && ` Cập nhật lúc ${formatUpdatedAt(q.data.generatedAt)}.`}
      </p>
      <div className="mt-2">
        {q.isLoading ? (
          <ListSkeleton label="Đang tải số chống gian lận" rows={3} className="h-24" />
        ) : q.isError || !q.data ? (
          <LoadError message="Không tải được số chống gian lận." onRetry={() => q.refetch()} retrying={q.isFetching} />
        ) : (
          <FraudGroups window={q.data.windows[win]} />
        )}
      </div>
    </section>
  );
}

function FraudGroups({ window: w }: { window: LaunchWatchWindowDTO }) {
  const { unverifiedPhone: u, zeroGift: g, freeShipRecycle: f } = w.fraud;
  const alerts = fraudAlerts(w.fraud);
  const level = (m: FraudMetric) => metricLevel(alerts, m);
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <FraudGroup title="SĐT chưa xác thực" alerts={alerts} metrics={[]}>
        <MetricRow label="Yêu cầu từ SĐT chưa xác thực" value={`${formatCount(u.requests)} / ${formatCount(u.totalRequests)}`} />
        <MetricRow label="Tỉ lệ trên mọi yêu cầu" value={formatPct(ratioPct(u.requests, u.totalRequests))} />
        <MetricRow label="Số khách" value={formatCount(u.users)} />
        <MetricRow label="Điểm Xanh đã cộng (kho đã xác nhận)" value={formatCount(u.pointsAwarded)} />
      </FraudGroup>
      <FraudGroup title="Quà 0đ gắn đơn" alerts={alerts} metrics={['giftOrdersOverOne', 'giftOrdersBelowMin', 'giftMaxPerAccount']}>
        <MetricRow label="Chỉ đếm đơn tạo từ" note="Đơn trước luật W179 đi theo luật cũ" value={formatDateTime(g.countedSince)} />
        <MetricRow label="Quà đã gắn vào đơn" value={formatCount(g.attached)} />
        <MetricRow label="Số tài khoản" value={formatCount(g.accounts)} />
        <MetricRow label="Nhiều nhất một tài khoản" value={formatCount(g.maxPerAccount)} level={level('giftMaxPerAccount')} />
        <MetricRow label="Đơn mang hơn 1 quà" note="Kỳ vọng 0" value={formatCount(g.ordersOverOne)} level={level('giftOrdersOverOne')} />
        <MetricRow label="Đơn dưới mức tối thiểu" note="Kỳ vọng 0" value={formatCount(g.ordersBelowMin)} level={level('giftOrdersBelowMin')} />
      </FraudGroup>
      <FraudGroup title="Đơn miễn ship kèm rác" alerts={alerts} metrics={[]}>
        <MetricRow label="Đơn mua có thu rác" value={`${formatCount(f.orders)} / ${formatCount(f.totalOrders)}`} />
        <MetricRow label="Tỉ lệ trên mọi đơn" value={formatPct(f.shareOfOrdersPct)} />
        <MetricRow label="Số khách" value={formatCount(f.users)} />
        <MetricRow label="Đơn có rác kho đã xác nhận" value={formatCount(f.withConfirmedWaste)} />
      </FraudGroup>
    </div>
  );
}

/** "Khách đặt đơn thứ 2 trong 14 ngày" ở Báo cáo, tab Khách quay lại. */
export function SecondOrderCard() {
  const q = useLaunchWatch();
  if (q.isLoading) return <ListSkeleton label="Đang tải tỉ lệ khách đặt đơn thứ 2" rows={1} className="h-24" />;
  if (q.isError || !q.data) return <LoadError message="Không tải được tỉ lệ khách đặt đơn thứ 2." onRetry={() => q.refetch()} retrying={q.isFetching} />;
  return <SecondOrder secondOrder={q.data.secondOrder} />;
}

function SecondOrder({ secondOrder }: { secondOrder: LaunchWatchSecondOrder }) {
  const { matured, pending, windowDays } = secondOrder;
  const title = `Khách đặt đơn thứ 2 trong ${windowDays} ngày`;
  return (
    <section aria-label={title}>
      <h2 className="text-base font-semibold text-stone-900">{title}</h2>
      <p className="mt-0.5 text-xs text-stone-600">Không đổi theo kỳ xem.</p>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <div role="group" aria-label={`Nhóm đã đủ ${windowDays} ngày`} className="rounded-card border border-stone-200 bg-stone-0 p-3">
          <div className="text-xs text-stone-600">Đã đủ {windowDays} ngày</div>
          <div className="text-lg font-semibold tabular-nums">{formatPct(ratioPct(matured.withSecond, matured.customers))}</div>
          <div className="text-xs text-stone-600 tabular-nums">
            {formatCount(matured.withSecond)} / {formatCount(matured.customers)} khách
          </div>
        </div>
        <div role="group" aria-label="Nhóm đang chạy" className="rounded-card border border-stone-200 bg-stone-0 p-3">
          <div className="text-xs text-stone-600">Đang chạy</div>
          <div className="text-lg font-semibold tabular-nums">
            {formatCount(pending.withSecond)} / {formatCount(pending.customers)}
          </div>
          <div className="text-xs text-stone-600">khách đã đặt đơn thứ 2, còn trong {windowDays} ngày</div>
        </div>
      </div>
      {matured.customers === 0 && <p className="mt-2 text-sm text-stone-600">Chưa có khách nào đủ {windowDays} ngày kể từ đơn đầu nên chưa tính được tỉ lệ.</p>}
    </section>
  );
}
