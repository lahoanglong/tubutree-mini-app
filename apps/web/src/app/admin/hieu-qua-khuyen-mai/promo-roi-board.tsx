'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { PromoRoiDTO, PromoRoiShopPeriod, PromoRoiWheel } from '@tubutree/shared-types';
import { getPromoRoi } from '@/lib/admin-client';
import { formatVnd } from '@/lib/format-vnd';
import { formatUpdatedAt } from '@/components/admin/launch-watch-format';
import { INPUT_CLASS, ListSkeleton, LoadError } from '@/components/admin/ui';

const MARGIN_KEY = 'tubu.admin.promoRoi.margin';
const card = 'rounded-card border border-stone-200 bg-white p-3';

/** Ô biên lãi nhận số nguyên 0–90; trống hay sai là chưa nhập (khớp parseMarginPct của API). */
export function parseMargin(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n <= 90 ? n : null;
}

/** Số tiền có dấu: tăng thêm âm hiện "−", dương hiện "+". */
export function signedVnd(n: number): string {
  if (n === 0) return formatVnd(0);
  return `${n > 0 ? '+' : '−'}${formatVnd(Math.abs(n))}`;
}

export function pctText(v: number | null): string {
  return v === null ? '—' : `${v.toLocaleString('vi-VN')}%`;
}

/** 'YYYY-MM-DD' → 'dd/MM'. */
export function dayText(dayKey: string): string {
  return `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}`;
}

/** Khoảng ngày giờ VN của kỳ đo, kiểu '22/12 – 27/12'. */
export function rangeText(fromIso: string, toIso: string): string {
  const vn = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
  const from = Date.parse(fromIso);
  const to = Math.max(from, Date.parse(toIso) - 1);
  const a = dayText(vn(from));
  const b = dayText(vn(to));
  return a === b ? a : `${a} – ${b}`;
}

const share = (part: number, whole: number) => (whole > 0 && part > 0 ? Math.max(2, Math.round((part / whole) * 100)) : 0);

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'good' | 'bad' }) {
  const color = tone === 'good' ? 'text-forest-700' : tone === 'bad' ? 'text-danger-fg' : 'text-stone-900';
  return (
    <div className={card}>
      <p className="text-xs text-stone-600">{label}</p>
      <p className={`mt-1 break-words text-lg font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-stone-500">{hint}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={card} aria-label={title}>
      <h2 className="text-sm font-semibold text-stone-800">{title}</h2>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Row({ label, value, bar }: { label: string; value: string; bar?: number }) {
  return (
    <li className="py-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 text-stone-700">{label}</span>
        <span className="shrink-0 font-medium tabular-nums">{value}</span>
      </div>
      {bar !== undefined && bar > 0 && <div className="mt-1 h-1.5 rounded-full bg-orange-500" style={{ width: `${bar}%` }} aria-hidden="true" />}
    </li>
  );
}

function WheelView({ w, marginSet }: { w: PromoRoiWheel; marginSet: boolean }) {
  const c = w.cost;
  const thr = formatVnd(w.freeshipThresholdVnd);
  const maxDay = Math.max(1, ...w.perDay.map((d) => Math.max(d.cost, d.revenue)));
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <Kpi label="Chi phí" value={formatVnd(c.total)} />
        {w.reliable ? (
          <Kpi label="Doanh thu tăng thêm" value={signedVnd(w.incrementalRevenue)} tone={w.incrementalRevenue < 0 ? 'bad' : undefined} />
        ) : (
          <Kpi label="Doanh thu tăng thêm" value="—" hint="Chưa đủ dữ liệu so sánh" />
        )}
        {marginSet && w.profit !== null ? (
          <Kpi label="Lãi/lỗ ước tính" value={signedVnd(w.profit)} tone={w.profit >= 0 ? 'good' : 'bad'} />
        ) : (
          <Kpi
            label="Mỗi 1đ chi mang về"
            value={w.revenuePerCost === null ? '—' : `${w.revenuePerCost.toLocaleString('vi-VN')}đ`}
            hint={w.reliable ? 'Nhập biên lãi để xem lãi/lỗ' : undefined}
          />
        )}
        <Kpi label={`Khách quay có đơn từ ${thr}`} value={pctText(w.overRatePct)} hint={`Trước sự kiện: ${pctText(w.overRatePrevPct)}`} />
      </div>

      <Section title="Chi phí">
        <ul className="divide-y divide-stone-100">
          <Row label={`Quà hiện vật · ${c.giftCount} món`} value={formatVnd(c.gifts)} bar={share(c.gifts, c.total)} />
          <Row label={`Mã giảm vòng quay · ${c.voucherOrders} lần dùng`} value={formatVnd(c.vouchers)} bar={share(c.vouchers, c.total)} />
          <Row label="Điểm Xanh" value={formatVnd(c.points)} bar={share(c.points, c.total)} />
          <Row label={`Miễn phí giao · ${c.freeshipOrders} kiện`} value={formatVnd(c.freeship)} bar={share(c.freeship, c.total)} />
        </ul>
      </Section>

      <Section title="Khách quay">
        <ul className="divide-y divide-stone-100">
          <Row label="Đã quay" value={w.players.toLocaleString('vi-VN')} />
          <Row label="Có đặt đơn" value={`${w.buyers.toLocaleString('vi-VN')} · ${pctText(w.players > 0 ? Math.round((w.buyers / w.players) * 1000) / 10 : null)}`} />
          <Row label={`Có đơn từ ${thr}`} value={`${w.buyersOver.toLocaleString('vi-VN')} · ${pctText(w.overRatePct)}`} />
          <Row label="Đơn có quà đạt ngưỡng" value={`${w.giftOrdersOver}/${w.giftOrders}`} />
          <Row label="Giá trị hàng sau khi quay" value={formatVnd(w.revenue)} />
        </ul>
      </Section>

      {w.perDay.length > 0 && (
        <Section title="Theo ngày">
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-3 rounded-sm bg-forest-600" aria-hidden="true" />
              Giá trị hàng khách quay
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-3 rounded-sm bg-orange-500" aria-hidden="true" />
              Chi phí
            </span>
          </p>
          <ul className="mt-2 space-y-2">
            {w.perDay.map((d) => (
              <li
                key={d.dayKey}
                className="grid grid-cols-[3rem_1fr] items-center gap-2 text-xs"
                aria-label={`${dayText(d.dayKey)}: giá trị hàng ${formatVnd(d.revenue)}, chi phí ${formatVnd(d.cost)}`}
              >
                <span className="tabular-nums text-stone-600">{dayText(d.dayKey)}</span>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    {d.revenue > 0 && <div className="h-2 shrink-0 rounded-full bg-forest-600" style={{ width: `${(d.revenue / maxDay) * 60}%` }} aria-hidden="true" />}
                    <span className="tabular-nums text-stone-700">{formatVnd(d.revenue)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {d.cost > 0 && <div className="h-2 shrink-0 rounded-full bg-orange-500" style={{ width: `${(d.cost / maxDay) * 60}%` }} aria-hidden="true" />}
                    <span className="tabular-nums text-stone-700">{formatVnd(d.cost)}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

export function deltaText(now: number | null, prev: number | null, unit: 'vnd' | 'pct' | 'n'): string {
  if (now === null || prev === null) return '';
  const d = now - prev;
  if (d === 0) return 'như kỳ trước';
  const sign = d > 0 ? '+' : '−';
  const abs = Math.abs(unit === 'pct' ? Math.round(d * 10) / 10 : d);
  return `${sign}${unit === 'vnd' ? formatVnd(abs) : unit === 'pct' ? `${abs.toLocaleString('vi-VN')} điểm %` : abs.toLocaleString('vi-VN')}`;
}

function ShopView({ now, prev, thr }: { now: PromoRoiShopPeriod; prev: PromoRoiShopPeriod; thr: number }) {
  const disc = (p: PromoRoiShopPeriod) => p.discounts.coupon + p.discounts.combo + p.discounts.tier + p.discounts.points;
  const rows: Array<[string, string, string]> = [
    ['Đơn', now.orders.toLocaleString('vi-VN'), deltaText(now.orders, prev.orders, 'n')],
    ['Giá trị hàng', formatVnd(now.revenue), deltaText(now.revenue, prev.revenue, 'vnd')],
    [`Đơn từ ${formatVnd(thr)}`, pctText(now.overRatePct), deltaText(now.overRatePct, prev.overRatePct, 'pct')],
    ['Giảm giá (mã, combo, hạng, điểm)', formatVnd(disc(now)), deltaText(disc(now), disc(prev), 'vnd')],
    [`Miễn phí giao · ${now.freeshipOrders} kiện`, formatVnd(now.freeship), deltaText(now.freeship, prev.freeship, 'vnd')],
  ];
  return (
    <Section title="Cả shop, so với kỳ trước">
      <ul className="divide-y divide-stone-100">
        {rows.map(([label, value, d]) => (
          <li key={label} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
            <span className="min-w-0 text-stone-700">{label}</span>
            <span className="shrink-0 text-right">
              <span className="font-medium tabular-nums">{value}</span>
              {d && <span className="block text-xs text-stone-500">{d}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Assumptions({ data }: { data: PromoRoiDTO }) {
  const a = data.assumptions;
  return (
    <details className="text-xs text-stone-600">
      <summary className="inline-flex min-h-[44px] cursor-pointer items-center font-medium">Cách tính</summary>
      <ul className="list-disc space-y-1 pl-4">
        <li>Kỳ đo: từ ngày bắt đầu tới hết hạn quà và mã trúng. Kỳ trước dài bằng, ngay trước đó. Chỉ tính đơn đang chạy hoặc đã giao.</li>
        <li>
          Giá trị hàng: tiền hàng Tubu trước mã và điểm, không phí giao. Chỉ tính đơn đặt sau lần quay đầu của khách.
        </li>
        <li>
          Tăng thêm = giá trị hàng khách quay − của chính họ kỳ trước × mức tăng của khách không quay
          {data.wheel ? ` (×${data.wheel.baselineGrowth.toLocaleString('vi-VN')})` : ''}. Cần ít nhất 2 ngày.
        </li>
        <li>
          Quà tính theo giá bán, kể cả quà mất do đơn huỷ sau khi gửi. Miễn phí giao: {formatVnd(a.shipFeeVnd)} mỗi kiện được miễn nhờ quà hay mã
          vòng quay, dưới mức shop vốn miễn ({formatVnd(a.shopFreeThresholdVnd)}); kiện được miễn vì lý do khác cùng lúc (đơn đầu, hạng) vẫn có
          thể bị tính. 1 Điểm Xanh = {formatVnd(a.vndPerPoint)}.
        </li>
      </ul>
    </details>
  );
}

export function PromoRoiBoard() {
  const [eventId, setEventId] = useState<string | null>(null);
  const [marginRaw, setMarginRaw] = useState('');
  useEffect(() => {
    try {
      setMarginRaw(window.localStorage.getItem(MARGIN_KEY) ?? '');
    } catch {
      // Trình duyệt chặn bộ nhớ: ô biên lãi để trống.
    }
  }, []);
  const margin = parseMargin(marginRaw);
  const q = useQuery({
    queryKey: ['admin-promo-roi', eventId, margin],
    queryFn: () => getPromoRoi(eventId, margin),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  const data = q.data;

  const onMargin = (v: string) => {
    setMarginRaw(v);
    try {
      window.localStorage.setItem(MARGIN_KEY, v);
    } catch {
      // Như trên.
    }
  };

  if (q.isPending) return <ListSkeleton label="Đang tải hiệu quả khuyến mãi" rows={4} />;
  if (!data) return <LoadError message="Chưa tải được số liệu." onRetry={() => q.refetch()} retrying={q.isFetching} />;
  if (!data.window || data.events.length === 0)
    return (
      <p className="text-sm text-stone-600">
        Chưa có sự kiện quay quà.{' '}
        <a href="/admin/su-kien-quay-qua" className="inline-flex min-h-[44px] items-center font-semibold text-forest-700 underline">
          Tạo sự kiện
        </a>
      </p>
    );

  return (
    <div className="space-y-3" aria-busy={q.isFetching || undefined}>
      <div className="grid grid-cols-[1fr_6.5rem] gap-2">
        <label className="block min-w-0 text-xs font-semibold text-stone-600">
          Sự kiện
          <select className={`${INPUT_CLASS} mt-1 min-h-[44px]`} value={eventId ?? data.wheel?.eventId ?? ''} onChange={(e) => setEventId(e.target.value)}>
            {data.events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-semibold text-stone-600">
          Biên lãi %
          <input
            className={`${INPUT_CLASS} mt-1 min-h-[44px]`}
            inputMode="numeric"
            maxLength={2}
            placeholder="vd 30"
            value={marginRaw}
            onChange={(e) => onMargin(e.target.value)}
            aria-invalid={marginRaw.trim() !== '' && margin === null ? true : undefined}
          />
        </label>
      </div>
      {q.isError && <LoadError message="Chưa tải được số mới, đang hiện số cũ." onRetry={() => q.refetch()} retrying={q.isFetching} />}
      <p className="text-xs text-stone-500">
        {data.window.days > 0 ? `${rangeText(data.window.from, data.window.to)} · ${data.window.days} ngày` : 'Sự kiện chưa bắt đầu'} · cập nhật{' '}
        {formatUpdatedAt(data.generatedAt)}
      </p>

      {data.wheel && <WheelView w={data.wheel} marginSet={margin !== null} />}
      {data.shop && data.window.days > 0 && <ShopView now={data.shop.current} prev={data.shop.previous} thr={data.shop.thresholdVnd} />}
      <Assumptions data={data} />
    </div>
  );
}
