'use client';

import { useQuery } from '@tanstack/react-query';
import { getCampaignWatch, type CampaignWatchReport } from '@/lib/admin-reports-client';
import { formatVnd } from '@/lib/shop-client';
import { hourlySummary, visibleHours } from '@/components/admin/campaign-ops-card';
import { LoadError } from '@/components/admin/ui';

type Watch = Extract<CampaignWatchReport, { enabled: true }>;
type PayWindow = Watch['paymentFailure']['lastHour'];

/** Từ mức này trở lên (và đủ mẫu) thì tô màu cảnh báo "thanh toán lỗi cao". Chỉ là gợi ý nhìn nhanh, không chặn gì. */
export const PAYMENT_FAIL_WARN_PCT = 10;

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}h`;
const stockText = (n: number) => (n <= 0 ? 'hết hàng' : `còn ${n}`);
const timeText = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh', hour12: false });

/** Một dòng chữ cho tỉ lệ thanh toán lỗi: ít lượt thì chỉ nêu số đếm, không nêu % (chưa đủ mẫu để kết luận). */
export function paymentLine(w: PayWindow, minSample: number): { text: string; high: boolean } {
  if (w.attempts === 0) return { text: 'chưa có lượt thanh toán cổng', high: false };
  const base = `${w.failed} lỗi / ${w.attempts} đơn`;
  if (w.attempts < minSample || w.failedPct === null) return { text: `${base} (ít lượt, chưa đủ để tính %)`, high: false };
  return { text: `${base} (${w.failedPct}%)`, high: w.failedPct >= PAYMENT_FAIL_WARN_PCT };
}

/** "500×3 · 503×1": số theo từng mã của một route. */
export const statusText = (statuses: { status: number; count: number }[]): string => statuses.map((x) => `${x.status}×${x.count}`).join(' · ');

export function CampaignWatchBoard() {
  const q = useQuery({ queryKey: ['admin-campaign-watch'], queryFn: getCampaignWatch, refetchInterval: 60_000 });
  if (q.isLoading) return <div aria-busy="true" aria-label="Đang tải trang theo dõi 12.12" className="h-40 animate-pulse rounded-card bg-stone-100" />;
  if (q.isError || !q.data) return <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được số liệu theo dõi 12.12.</LoadError>;
  const d = q.data;
  if (!d.enabled) {
    return (
      <p role="status" className="rounded-card border border-stone-200 bg-stone-0 p-4 text-sm text-stone-700">
        Trang này chưa bật. Chủ bật ở Cấu hình → Bật/tắt tính năng → &quot;Trang Theo dõi 12.12 cho admin&quot;.
      </p>
    );
  }
  return <Board d={d} />;
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
      <h2 id={id} className="text-sm font-semibold text-stone-900">
        {title}
      </h2>
      <div className="mt-2 text-sm text-stone-800">{children}</div>
    </section>
  );
}

function Board({ d }: { d: Watch }) {
  const hours = visibleHours(d.hourly);
  const peak = Math.max(1, ...hours.map((h) => h.orders));
  const pay = d.paymentFailure;
  const lastHour = paymentLine(pay.lastHour, pay.minSample);
  const today = paymentLine(pay.today, pay.minSample);
  return (
    <div className="space-y-3" data-campaign-watch>
      <p className="text-xs text-stone-600">Cập nhật lúc {timeText(d.generatedAt)} · tự làm mới mỗi 60 giây · chỉ xem, không ghi gì.</p>

      <Section id="cw-hours" title="Đơn hôm nay theo giờ">
        <p>{hourlySummary(d)}</p>
        {hours.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-stone-700">
            {hours.map((h) => (
              <li key={h.hour} className="flex items-center gap-2">
                <span className="w-8 shrink-0 text-stone-600">{hourLabel(h.hour)}</span>
                <span className="h-2 min-w-0 flex-1 rounded-full bg-stone-100" aria-hidden="true">
                  <span className="block h-2 rounded-full bg-forest-600" style={{ width: `${Math.round((h.orders / peak) * 100)}%` }} />
                </span>
                <span className="shrink-0 tabular-nums">{h.orders} đơn · {formatVnd(h.amount)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-stone-500">Không tính đơn thử, huỷ, hoàn tiền hoặc lỗi thanh toán.</p>
      </Section>

      <Section id="cw-pay" title="Thanh toán qua cổng (ZaloPay, VNPay)">
        <p className={lastHour.high ? 'font-semibold text-danger-fg' : ''}>1 giờ qua: {lastHour.text}</p>
        <p className={today.high ? 'font-semibold text-danger-fg' : ''}>Cả ngày: {today.text}</p>
        <p className="mt-2 text-xs text-stone-500">&quot;Lỗi&quot; = đơn trả qua cổng bị huỷ khi chưa thu được tiền (quá hạn thanh toán hoặc cổng báo hỏng); đơn còn đang chờ trả chưa tính. Đơn COD, chuyển khoản, Ví, Xu không tính. Từ {PAYMENT_FAIL_WARN_PCT}% trở lên (đủ {pay.minSample} đơn) tô đỏ.</p>
      </Section>

      <Section id="cw-top" title="Món bán nhiều hôm nay">
        {d.topProducts.length === 0 ? (
          <p className="text-stone-600">Chưa có đơn hợp lệ.</p>
        ) : (
          <ol className="space-y-1">
            {d.topProducts.map((p, i) => (
              <li key={p.name} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate" title={p.name}>
                  {i + 1}. {p.name}
                </span>
                <span className="shrink-0 tabular-nums text-stone-700">{p.quantity} cái · {p.orders} đơn</span>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section id="cw-stock" title="Hàng sắp hết (kho Tubu)">
        {d.lowStock.count === 0 ? (
          <p className="text-stone-600">Không món nào còn từ {d.lowStock.threshold} trở xuống.</p>
        ) : (
          <>
            <p>
              <span className="font-semibold text-warning-fg">{d.lowStock.count}</span> phân loại còn từ {d.lowStock.threshold} trở xuống
              {d.lowStock.outOfStock > 0 ? <span className="text-danger-fg"> · {d.lowStock.outOfStock} đã hết</span> : null}
            </p>
            <ul className="mt-1 space-y-1 text-xs text-stone-700">
              {d.lowStock.items.map((i) => (
                <li key={`${i.sku}-${i.productName}`} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate" title={`${i.productName} · ${i.variationName}`}>
                    {i.productName} · {i.variationName}
                  </span>
                  <span className={`shrink-0 ${i.stock <= 0 ? 'font-medium text-danger-fg' : ''}`}>{stockText(i.stock)}</span>
                </li>
              ))}
              {d.lowStock.count > d.lowStock.items.length && <li className="text-stone-500">và {d.lowStock.count - d.lowStock.items.length} phân loại khác</li>}
            </ul>
          </>
        )}
      </Section>

      {d.serverErrors && (
        <Section id="cw-server-errors" title={`Lỗi máy chủ (5xx) ${d.serverErrors.windowMinutes} phút qua`}>
          {d.serverErrors.total === 0 ? (
            <p className="text-stone-600">Không có phản hồi lỗi 5xx nào.</p>
          ) : (
            <>
              <p>
                <span className="font-semibold text-danger-fg">{d.serverErrors.total}</span> phản hồi lỗi ({statusText(d.serverErrors.byStatus)})
              </p>
              <ul className="mt-1 space-y-1 text-xs text-stone-700">
                {d.serverErrors.routes.map((r) => (
                  <li key={r.route} className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate" title={r.route}>
                      {r.route}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {r.count} ({statusText(r.statuses)})
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-2 text-xs text-stone-500">
            Đếm trong bộ nhớ của máy chủ API, mất khi máy chủ khởi động lại.
            {d.serverErrors.partial ? ` Mới đếm từ ${timeText(d.serverErrors.since)}, chưa đủ ${d.serverErrors.windowMinutes} phút.` : ''}
          </p>
        </Section>
      )}

      <Section id="cw-errors" title={`Lỗi khách gặp ${d.clientErrors.windowMinutes} phút qua`}>
        {d.clientErrors.total === 0 ? (
          <p className="text-stone-600">Không có lỗi nào được báo về.</p>
        ) : (
          <>
            <p>
              <span className="font-semibold text-warning-fg">{d.clientErrors.total}</span> lỗi
            </p>
            <ul className="mt-1 space-y-1 text-xs text-stone-700">
              {d.clientErrors.routes.map((r) => (
                <li key={r.route} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate" title={r.route}>
                    {r.route}
                  </span>
                  <span className="shrink-0 tabular-nums">{r.count}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-2 text-xs text-stone-500">Là lỗi do trình duyệt hoặc Mini App của khách tự báo về, KHÔNG phải số lỗi 5xx của máy chủ (cái đó xem mục Lỗi máy chủ ở trên, Sentry và tab Sức khoẻ hệ thống).</p>
      </Section>
    </div>
  );
}
