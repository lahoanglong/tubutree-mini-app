'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, MapPin, XCircle } from 'lucide-react';
import {
  FOOD_NEXT_DAY_LABEL,
  flowerExpressPolicy,
  ZONE_HCM_ONLY_LABEL,
  ZONE_PROMISE_COPY,
  checkZoneDelivery,
  refillPointsFor,
  searchWards,
  type WardOption,
  type WastePublicWarehouseDTO,
  type ZoneDaysOff,
} from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';
import { getCommunes } from '@/lib/geo-client';
import { ui } from '@/lib/guest-ui';
import { usePublicConfig } from '@/lib/use-public-config';

/** Mã tỉnh TP.HCM trong danh mục địa giới Pancake 2 cấp (kiểm API thật 16/12: 168 phường/xã). */
export const CHECKER_PROVINCE_CODE = '84_VN129';
const CHECKER_PROVINCE_NAME = 'Thành phố Hồ Chí Minh';

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export interface ZoneCheckerViewProps {
  wards: readonly WardOption[];
  warehouses: readonly WastePublicWarehouseDTO[];
  query: string;
  picked: WardOption | null;
  now: Date;
  cutoff?: string | null;
  daysOff?: ZoneDaysOff;
  loading?: boolean;
  failed?: boolean;
  /** Khoá tạm ngưng đặt hàng: chỉ nói giao được hay chưa, không hứa ngày giờ. */
  paused?: boolean;
  onQuery: (q: string) => void;
  onPick: (w: WardOption) => void;
}

/** Phần vẽ thuần: mọi trạng thái vào bằng props nên kiểm được bằng HTML tĩnh. */
export function ZoneCheckerView({ wards, warehouses, query, picked, now, cutoff, daysOff, loading, failed, paused, onQuery, onPick }: ZoneCheckerViewProps) {
  const suggestions = useMemo(() => (picked ? [] : searchWards(wards, query)), [wards, query, picked]);
  const result = picked ? checkZoneDelivery({ provinceCode: CHECKER_PROVINCE_CODE, wardCode: picked.code, ward: picked.name, now, cutoff, daysOff }) : null;
  const refill = result?.status === 'ok' ? refillPointsFor(warehouses, CHECKER_PROVINCE_NAME) : [];
  return (
    <section data-testid="zone-checker" className={`${ui.card} flex flex-col gap-3 p-4`}>
      <label htmlFor="zone-checker-ward" className="text-sm font-semibold text-[color:var(--color-text-primary)]">
        Phường/xã nhận hàng
      </label>
      <input
        id="zone-checker-ward"
        type="search"
        autoComplete="off"
        inputMode="search"
        placeholder="Gõ tên phường, ví dụ: Bến Thành"
        className={ui.field}
        value={query}
        disabled={loading || failed}
        onChange={(e) => onQuery(e.target.value)}
        aria-controls="zone-checker-list"
      />
      {loading ? <p className="text-caption text-[color:var(--color-text-secondary)]">Đang tải danh sách phường…</p> : null}
      {failed ? <p role="alert" className={ui.error}>Chưa tải được danh sách phường. Bạn thử lại sau ít phút nhé.</p> : null}
      {suggestions.length > 0 ? (
        <ul id="zone-checker-list" data-testid="zone-checker-suggestions" className="flex flex-col divide-y divide-[color:var(--color-border-subtle)] overflow-hidden rounded-control border border-[color:var(--color-border-subtle)]">
          {suggestions.map((w) => (
            <li key={w.code}>
              <button type="button" className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm text-[color:var(--color-text-primary)] hover:bg-[var(--color-bg-canvas)]" onClick={() => onPick(w)}>
                <MapPin aria-hidden className="size-4 shrink-0 text-[color:var(--color-text-tertiary)]" />
                {w.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {!picked && query.trim() !== '' && suggestions.length === 0 && !loading && !failed ? <p className="text-caption text-[color:var(--color-text-secondary)]">Không thấy phường nào tên như vậy. Bạn thử gõ ít chữ hơn.</p> : null}
      {picked && result ? (
        <div data-testid="zone-checker-result" aria-live="polite" className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-[color:var(--color-text-primary)]">{picked.name}</p>
          {result.status === 'ok' && result.food && result.flower ? (
            <>
              {paused ? (
                <>
                  <ResultRow ok title="Thực phẩm" />
                  <ResultRow ok title="Hoa tươi" />
                </>
              ) : (
                <>
                  <ResultRow ok title={`Thực phẩm: ${result.food.shiftedTo ? `giao ngày ${result.food.shiftedTo}` : FOOD_NEXT_DAY_LABEL.toLowerCase()}`}>
                    {result.food.shiftedTo
                      ? `${result.food.afterCutoff ? `Đã quá giờ chốt ${result.food.cutoff}` : 'Ngày mai nghỉ giao'}, đơn đặt bây giờ giao ngày ${result.food.shiftedTo}.`
                      : result.food.afterCutoff
                        ? `Đã quá giờ chốt ${result.food.cutoff}, đơn đặt bây giờ giao ngày kia (${ddmm(result.food.date)}).`
                        : `Đặt trước ${result.food.cutoff} hôm nay, giao ngày mai (${ddmm(result.food.date)}).`}
                  </ResultRow>
                  <ResultRow ok title={`Hoa tươi: ${(result.flower.expressOpen ? flowerExpressPolicy('short') : ZONE_PROMISE_COPY.flowerPick).toLowerCase()}`}>
                    {result.flower.expressOpen
                      ? `Còn nhận đơn hoả tốc hôm nay (giao ${result.flower.window}).`
                      : result.flower.dayOff
                      ? 'Hôm nay nghỉ giao hoa. Bạn chọn ngày, giờ tặng khi đặt.'
                      : `Ngoài giờ hoả tốc (${result.flower.window}). Bạn chọn ngày, giờ tặng khi đặt.`}
                  </ResultRow>
                </>
              )}
              <div data-testid="zone-checker-refill" className="rounded-control bg-chip px-3 py-2 text-caption text-[color:var(--color-text-primary)]">
                <p className="font-medium text-[color:var(--color-text-primary)]">Điểm Refill gần bạn</p>
                {refill.length > 0 ? (
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {refill.map((p) => (
                      <li key={p.name}>{p.name}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1">Chưa có điểm Refill ở thành phố này. Bạn có thể gửi vỏ chai qua trang Đổi rác.</p>
                )}
              </div>
            </>
          ) : (
            <ResultRow ok={false} title="Chưa giao tới đây">
              {`Thực phẩm và Hoa tươi ${ZONE_HCM_ONLY_LABEL.toLowerCase()} theo địa giới cũ (gồm TP. Thủ Đức), chưa giao tới Bình Dương, Bà Rịa - Vũng Tàu và Côn Đảo.${paused ? '' : ' Hàng Gia dụng vẫn giao toàn quốc.'}`}
            </ResultRow>
          )}
          <button type="button" className={ui.btnText} onClick={() => onQuery('')}>
            Kiểm tra phường khác
          </button>
        </div>
      ) : null}
    </section>
  );
}

function ResultRow({ ok, title, children }: { ok: boolean; title: string; children?: React.ReactNode }) {
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <div className="flex gap-2">
      <Icon aria-hidden className={`mt-0.5 size-5 shrink-0 ${ok ? 'text-[color:var(--color-text-brand)]' : 'text-danger-fg'}`} />
      <div>
        <p className="text-sm font-semibold text-[color:var(--color-text-primary)]">{title}</p>
        {children ? <p className="text-caption text-[color:var(--color-text-primary)]">{children}</p> : null}
      </div>
    </div>
  );
}

/** Máy kiểm tra giao hàng TP.HCM: khách gõ phường, thấy ngay Thực phẩm/Hoa giao được không và điểm Refill gần nhất. Chữ báo là gợi ý: luật chặn thật nằm ở máy chủ khi đặt đơn. */
export function ZoneChecker() {
  const cfg = usePublicConfig();
  const wardsQ = useQuery({ queryKey: ['zone-checker', 'wards'], queryFn: () => getCommunes(CHECKER_PROVINCE_CODE), staleTime: 3_600_000 });
  const whQ = useQuery({
    queryKey: ['zone-checker', 'warehouses'],
    queryFn: () => apiFetch<WastePublicWarehouseDTO[]>('/waste/warehouses', { auth: false }),
    staleTime: 600_000,
  });
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<WardOption | null>(null);
  const [now, setNow] = useState(() => new Date());
  return (
    <ZoneCheckerView
      wards={wardsQ.data ?? []}
      warehouses={whQ.data ?? []}
      query={query}
      picked={picked}
      now={now}
      cutoff={cfg.zoneCutoff ?? null}
      daysOff={cfg.zoneDaysOff}
      paused={cfg.orderingPaused === true}
      loading={wardsQ.isPending}
      failed={wardsQ.isError}
      onQuery={(q) => {
        setQuery(q);
        setPicked(null);
      }}
      onPick={(w) => {
        setNow(new Date());
        setPicked(w);
        setQuery(w.name);
      }}
    />
  );
}
