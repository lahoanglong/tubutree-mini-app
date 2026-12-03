'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { comboView } from '@tubutree/app-core/commerce/bundle-combo';
import { homeCombosQuery } from '@tubutree/app-core/queries/bundle';
import { coreHttp } from '@/lib/core-http';
import { HomeCombos } from './home-combos';
import { couponLabel } from '@tubutree/app-core/commerce/voucher';
import { SALE_1212_COPY, remainingUntil, type Remaining, type Sale1212View } from '@tubutree/app-core/sale-1212-view';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { ui } from '@/lib/guest-ui';

const pad = (n: number) => String(n).padStart(2, '0');

/** Đếm ngược một dòng ("2 ngày 03:12:45"); qua hạn thì không vẽ gì (khối cha cũng tự ẩn). */
function Countdown({ endsAtMs }: { endsAtMs: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left: Remaining | null = remainingUntil(endsAtMs, now);
  if (!left) return null;
  const text = `${left.d > 0 ? `${left.d} ${SALE_1212_COPY.units.d} ` : ''}${pad(left.h)}:${pad(left.m)}:${pad(left.s)}`;
  return (
    <p className="text-sm tabular-nums text-[color:var(--color-text-secondary)]" data-testid="sale1212-countdown">
      {SALE_1212_COPY.countdownLead} <span className="font-semibold text-[color:var(--color-text-brand)]">{text}</span>
    </p>
  );
}

/**
 * Dải 12.12 của Trang chủ web (bản Mini: `apps/miniapp/src/components/home/sale-1212-strip.tsx`): tiêu đề, đếm ngược một dòng và mã đang chạy với MỘT nút
 * "Sao chép mã" (mức giảm và điều kiện lấy từ chính mã). Combo nổi bật là kệ combo sẵn có của Trang chủ, cha vẽ ngay dưới dải này.
 */
export function Sale1212Strip({ view }: { view: Sale1212View }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const coupon = view.coupon;
  const doCopy = async () => {
    if (!coupon) return;
    try {
      await navigator.clipboard.writeText(coupon.code);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };
  return (
    <section data-testid="sale1212" aria-label={SALE_1212_COPY.title} className="rounded-card border border-[var(--color-action-secondary-border)] bg-[var(--color-action-secondary-bg)] p-3">
      <h2 className="font-display text-lg font-semibold text-[color:var(--color-text-brand)]">{SALE_1212_COPY.title}</h2>
      <Countdown endsAtMs={view.endsAtMs} />
      {coupon && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2" data-testid="sale1212-coupon">
          <div className="min-w-0">
            <p className="text-sm text-[color:var(--color-text-secondary)]">
              {SALE_1212_COPY.couponLead}: <span className="font-semibold tabular-nums tracking-wide text-[color:var(--color-text-brand)]">{coupon.code}</span> · {couponLabel(coupon)}
            </p>
            <p className="text-xs text-[color:var(--color-text-secondary)]">
              {coupon.minOrder ? `${SALE_1212_COPY.couponMinOrder(formatVnd(coupon.minOrder))}. ` : ''}
              {SALE_1212_COPY.couponValidUntil(formatDate(coupon.endAt))}
            </p>
          </div>
          <button type="button" onClick={doCopy} className={`${ui.btnPrimary} min-h-11 shrink-0`}>
            {copy === 'copied' ? SALE_1212_COPY.couponCopied : SALE_1212_COPY.couponCopy}
          </button>
        </div>
      )}
      <p role="status" className="text-xs text-danger-fg">
        {copy === 'failed' ? SALE_1212_COPY.couponCopyFail : ''}
      </p>
    </section>
  );
}

/** Số combo nổi bật dưới dải 12.12. */
export const SALE_1212_COMBO_MAX = 2;

/**
 * Combo nổi bật của 12.12: lấy từ chính query combo của Trang chủ (cùng khoá, dùng lại bộ nhớ đệm, KHÔNG thêm request) và vẽ bằng kệ combo sẵn có (giỏ, hết hàng một nguồn).
 * `skip`: ô khuyến mãi của Trang chủ đã là kệ combo thì không vẽ lần hai.
 */
function FeaturedCombos({ skip }: { skip: boolean }) {
  const q = useQuery({ ...homeCombosQuery(coreHttp), staleTime: 60_000, retry: 0, enabled: !skip });
  if (skip) return null;
  const now = Date.now();
  const views = (q.data ?? []).flatMap((b) => comboView(b, now, now) ?? []).slice(0, SALE_1212_COMBO_MAX);
  // Kệ combo chỉ nhận từ hai combo (như Trang chủ): ít hơn thì không vẽ, không giữ chỗ.
  return views.length >= 2 ? <HomeCombos views={views} /> : null;
}

/** Dải 12.12 + combo nổi bật, đặt trong vỏ khối `promo` của Trang chủ. */
export function Sale1212Block({ view, combosShownAbove }: { view: Sale1212View; combosShownAbove: boolean }) {
  return (
    <div className="grid gap-3" data-testid="sale1212-block">
      <Sale1212Strip view={view} />
      <FeaturedCombos skip={combosShownAbove} />
    </div>
  );
}
