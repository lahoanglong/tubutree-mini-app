'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { listAdminCampaigns } from '@/lib/admin-campaigns-client';
import { getCampaignOps, type CampaignOpsSummary } from '@/lib/admin-client';
import { formatVnd } from '@/lib/shop-client';
import { joinVariationLine, variationLabel } from '@/lib/variation-label';
import { LoadError } from './ui';

type Ops = CampaignOpsSummary;

const stockText = (n: number) => (n <= 0 ? 'hết hàng' : `còn ${n}`);
const hourLabel = (h: number) => `${String(h).padStart(2, '0')}h`;

/** Tuổi đơn dạng "5 giờ 10 phút" / "2 giờ" / "45 phút": dễ đọc hơn số phút thô khi đơn nằm cả buổi. */
export function ageText(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} phút`;
  return r === 0 ? `${h} giờ` : `${h} giờ ${r} phút`;
}

/** Dòng tóm tắt ngày: tổng đơn, tiền và giờ cao điểm; chưa có đơn thì nói thẳng. */
export function hourlySummary(o: Pick<Ops, 'hourlyTotal' | 'peakHour' | 'hourly'>): string {
  if (o.hourlyTotal.orders === 0 || o.peakHour === null) return 'Chưa có đơn hợp lệ hôm nay.';
  const peak = o.hourly[o.peakHour]!;
  return `${o.hourlyTotal.orders} đơn · ${formatVnd(o.hourlyTotal.amount)} · cao điểm ${hourLabel(o.peakHour)} (${peak.orders} đơn)`;
}

/** Chỉ hiện các giờ đã có đơn tới giờ cuối có đơn, để bảng không dài 24 dòng khi mới sáng. */
export function visibleHours(hourly: Ops['hourly']): Ops['hourly'] {
  const first = hourly.findIndex((h) => h.orders > 0);
  if (first < 0) return [];
  let last = first;
  hourly.forEach((h, i) => {
    if (h.orders > 0) last = i;
  });
  return hourly.slice(first, last + 1);
}

const LEVEL_TEXT = { warn: 'sắp hết lượt', critical: 'gần hết lượt', out: 'hết lượt' } as const;

/**
 * Thẻ vận hành của đợt đang chạy ở trang Hôm nay (chỉ ADMIN, chỉ xem): đơn theo giờ, tồn món combo còn hạn, mã giảm giá sắp hết lượt, đơn chờ đóng gói
 * quá hạn. "Đang chạy" theo đúng nhãn của tab Chiến dịch (đang bật, trong khung ngày); không có đợt nào thì không hiện và không hỏi số liệu.
 * Mỗi phần chỉ là một dòng tóm tắt, bấm mới mở chi tiết (không nhồi thêm nút). Việc xử lý nằm ở Voucher, Combo, Kho như cũ.
 * Lỗi tải chỉ thẻ này báo, không kéo sập trang.
 */
export function CampaignOpsCard() {
  const campaigns = useQuery({ queryKey: ['admin-campaigns', 'all'], queryFn: () => listAdminCampaigns(), refetchInterval: 5 * 60_000 });
  const live = (campaigns.data ?? []).filter((c) => c.status === 'live');
  const q = useQuery({ queryKey: ['admin-campaign-ops'], queryFn: getCampaignOps, refetchInterval: 60_000, enabled: live.length > 0 });
  const [open, setOpen] = useState<null | 'hours' | 'combos' | 'coupons' | 'stuck'>(null);
  // Lượt thử lại xoá `isError` khi chưa có dữ liệu; đếm lỗi để dòng báo không biến mất giữa chừng.
  if (!campaigns.data && campaigns.errorUpdateCount > 0) return <LoadError onRetry={() => void campaigns.refetch()} retrying={campaigns.isFetching}>Không đọc được đợt nào đang chạy.</LoadError>;
  if (live.length === 0) return null;
  if (q.isLoading) return <div aria-busy="true" aria-label="Đang tải thẻ vận hành của đợt đang chạy" className="h-28 animate-pulse rounded-card bg-stone-100" />;
  if (q.isError || !q.data) return <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được thẻ vận hành của đợt đang chạy.</LoadError>;
  const d = q.data;
  // Đợt đang chạy mà không đơn, không combo còn hạn, không mã có giới hạn lượt, không đơn kẹt thì chưa có gì để vận hành: bỏ thẻ thay vì để khung trống.
  if (d.hourlyTotal.orders === 0 && d.combos.total === 0 && d.coupons.monitored === 0 && d.coupons.warnings.length === 0 && (d.stuckOrders?.total ?? 0) === 0) return null;
  const hours = visibleHours(d.hourly);
  const peakOrders = Math.max(1, ...hours.map((h) => h.orders));
  const lowCombos = d.combos.items.filter((c) => c.lowItems.length > 0);
  const toggle = (k: 'hours' | 'combos' | 'coupons' | 'stuck') => setOpen((cur) => (cur === k ? null : k));
  const rowBtn = 'flex min-h-[44px] w-full items-center gap-2 text-left text-sm sm:min-h-[32px]';
  const chev = (k: string) => <ChevronRight aria-hidden="true" className={`h-4 w-4 shrink-0 text-stone-500 transition-transform ${open === k ? 'rotate-90' : ''}`} />;
  return (
    <section aria-labelledby="campaign-ops-title" data-campaign-ops className="divide-y divide-stone-100 rounded-card border border-stone-200 bg-stone-0 shadow-card">
      <h2 id="campaign-ops-title"className="p-3 pb-2 text-sm font-semibold text-stone-900">
        Vận hành đợt {live[0]!.title}
        {live.length > 1 && ` và ${live.length - 1} đợt khác`}
      </h2>

      <div className="px-3 py-1" role="group" aria-label="Đơn theo giờ">
        <button type="button" aria-expanded={open === 'hours'} onClick={() => toggle('hours')} className={rowBtn}>
          {chev('hours')}
          <span className="min-w-0 flex-1 text-stone-900">{hourlySummary(d)}</span>
        </button>
        {open === 'hours' && (
          <ul className="mb-1 space-y-1 pl-6 text-xs text-stone-700">
            {hours.map((h) => (
              <li key={h.hour} className="flex items-center gap-2">
                <span className="w-8 shrink-0 text-stone-600">{hourLabel(h.hour)}</span>
                <span className="h-2 min-w-0 flex-1 rounded-full bg-stone-100" aria-hidden="true">
                  <span className="block h-2 rounded-full bg-forest-600" style={{ width: `${Math.round((h.orders / peakOrders) * 100)}%` }} />
                </span>
                <span className="shrink-0 tabular-nums">{h.orders} đơn · {formatVnd(h.amount)}</span>
              </li>
            ))}
            {hours.length === 0 && <li className="text-stone-500">Chưa có đơn.</li>}
            <li className="text-stone-500">Không tính đơn thử, huỷ, hoàn tiền hoặc lỗi thanh toán.</li>
          </ul>
        )}
      </div>

      <div className="px-3 py-1" role="group" aria-label="Tồn kho combo">
        {d.combos.total === 0 ? (
          <p className="py-2 text-sm text-stone-700">Chưa có combo còn hạn.</p>
        ) : (
          <>
            <button type="button" aria-expanded={open === 'combos'} onClick={() => toggle('combos')} className={rowBtn}>
              {chev('combos')}
              <span className="min-w-0 flex-1 text-stone-900">
                {d.combos.total} combo còn hạn
                {lowCombos.length > 0 ? <span className="font-semibold text-warning-fg"> · {lowCombos.length} có món còn từ {d.lowStockThreshold} trở xuống</span> : <span className="text-stone-600"> · tồn đủ</span>}
              </span>
            </button>
            {open === 'combos' && (
              <ul className="mb-1 space-y-1.5 pl-6 text-xs text-stone-700">
                {d.combos.items.map((c) => (
                  <li key={c.id}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate font-medium text-stone-900" title={c.title}>
                        {c.title}
                        {!c.isActive && <span className="font-normal text-stone-500"> (đang tắt)</span>}
                      </span>
                      <span className="shrink-0 text-stone-600">{c.sellable === null ? 'không đếm được' : `bán được ${c.sellable} bộ`}</span>
                    </div>
                    {c.lowItems.map((i) => (
                      <div key={`${i.sku}-${i.productName}`} className="flex items-baseline justify-between gap-2 pl-2">
                        <span className="min-w-0 truncate" title={joinVariationLine(i.productName, variationLabel(i.variationName, 1, i.productName))}>
                          {joinVariationLine(i.productName, variationLabel(i.variationName, 1, i.productName))}
                        </span>
                        <span className={`shrink-0 ${i.stock <= 0 ? 'font-medium text-danger-fg' : 'text-stone-600'}`}>{stockText(i.stock)}</span>
                      </div>
                    ))}
                  </li>
                ))}
                {d.combos.total > d.combos.items.length && <li className="text-stone-500">và {d.combos.total - d.combos.items.length} combo khác</li>}
              </ul>
            )}
          </>
        )}
      </div>

      <div className="px-3 py-1" role="group" aria-label="Mã giảm giá sắp hết lượt">
        {d.coupons.warnings.length === 0 ? (
          <p className="py-2 text-sm text-stone-700">Không mã nào dùng quá 80% lượt{d.coupons.monitored > 0 ? ` (${d.coupons.monitored} mã có giới hạn lượt)` : ''}.</p>
        ) : (
          <>
            <button type="button" aria-expanded={open === 'coupons'} onClick={() => toggle('coupons')} className={rowBtn}>
              {chev('coupons')}
              <span className="min-w-0 flex-1 text-stone-900">
                <span className="font-semibold text-warning-fg">{d.coupons.warnings.length}</span> mã đã dùng từ 80% lượt
              </span>
            </button>
            {open === 'coupons' && (
              <ul className="mb-1 space-y-1 pl-6 text-xs text-stone-700">
                {d.coupons.warnings.map((w) => (
                  <li key={w.code} className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 break-all font-medium text-stone-900">{w.code}</span>
                    <span className={`shrink-0 ${w.level === 'out' ? 'font-medium text-danger-fg' : 'text-stone-600'}`}>
                      {w.used}/{w.limit} lượt · {LEVEL_TEXT[w.level]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {d.stuckOrders && (
        <div className="px-3 py-1" role="group" aria-label="Đơn chờ xử lý quá hạn">
          {d.stuckOrders.total === 0 ? (
            <p className="py-2 text-sm text-stone-700">Không có đơn nào chờ đóng gói quá {ageText(d.stuckOrders.thresholdMinutes)}.</p>
          ) : (
            <>
              <button type="button" aria-expanded={open === 'stuck'} onClick={() => toggle('stuck')} className={rowBtn}>
                {chev('stuck')}
                <span className="min-w-0 flex-1 text-stone-900">
                  <span className="font-semibold text-danger-fg">{d.stuckOrders.total}</span> đơn chờ đóng gói quá {ageText(d.stuckOrders.thresholdMinutes)}
                </span>
              </button>
              {open === 'stuck' && (
                <ul className="mb-1 space-y-1 pl-6 text-xs text-stone-700">
                  {d.stuckOrders.items.map((o) => (
                    <li key={o.code} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate font-medium text-stone-900">{o.code}</span>
                      <span className="shrink-0 tabular-nums text-stone-600">
                        {ageText(o.ageMinutes)} · {formatVnd(o.total)}
                      </span>
                    </li>
                  ))}
                  {d.stuckOrders.total > d.stuckOrders.items.length && <li className="text-stone-500">và {d.stuckOrders.total - d.stuckOrders.items.length} đơn khác</li>}
                  <li className="text-stone-500">Đơn đã xác nhận của kho Tubu trong 7 ngày gần nhất, tính từ lúc đặt hoặc lúc thanh toán. Xử lý ở tab Đơn hàng.</li>
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
