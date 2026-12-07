'use client';

import { useEffect, useState } from 'react';
import { serverNow } from '@tubutree/app-core/server-clock';
import type { CampaignCouponDTO } from '@tubutree/app-core/api/campaign';
import { couponLabel } from '@tubutree/app-core/commerce/voucher';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { TET_COPY } from '@/lib/tet-landing-copy';
import { ui } from '@/lib/guest-ui';

/** Banner mã giảm giá của trang Tết: mức giảm và điều kiện lấy từ chính mã (không ghi tay), nút sao chép có báo kết quả. */
export function TetCouponBanner({ coupon }: { coupon: CampaignCouponDTO }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  // Trang dựng sẵn có thể cũ hơn hạn mã: sau khi gắn, mã quá hạn thì ẩn cả khối (không để nút sao chép mã đã chết).
  const [expired, setExpired] = useState(false);
  // Trang đang mở khi mã hết hạn (mốc trong 24 giờ tới): hẹn đúng mốc để khối tự ẩn, không để nút sao chép mã chết.
  useEffect(() => {
    const left = Date.parse(coupon.endAt) - serverNow();
    setExpired(left <= 0);
    if (!(left > 0 && left < 86_400_000)) return;
    const id = window.setTimeout(() => setExpired(true), left);
    return () => window.clearTimeout(id);
  }, [coupon.endAt]);
  useEffect(() => {
    if (state !== 'copied') return;
    const id = window.setTimeout(() => setState('idle'), 2500);
    return () => window.clearTimeout(id);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(coupon.code);
      setState('copied');
    } catch {
      setState('failed');
    }
  };
  if (expired) return null;
  return (
    <section data-testid="tet-coupon" aria-label={TET_COPY.couponLead} className="mt-4 rounded-card border border-forest-200 bg-forest-50 p-4">
      <p className="text-sm text-stone-700">{TET_COPY.couponLead}</p>
      <p className="mt-1 text-lg font-semibold text-forest-800">
        <span className="tabular-nums tracking-wide">{coupon.code}</span> · {couponLabel(coupon)}
      </p>
      <p className="mt-1 text-xs text-stone-700">
        {coupon.minOrder ? `${TET_COPY.couponMinOrder(formatVnd(coupon.minOrder))}. ` : ''}
        {TET_COPY.couponValidUntil(formatDate(coupon.endAt))}
      </p>
      <button type="button" onClick={copy} className={`${ui.btnPrimary} mt-3 w-full md:w-auto`}>
        {state === 'copied' ? TET_COPY.couponCopied : TET_COPY.couponCopy}
      </button>
      <p role="status" className="mt-2 text-xs text-danger-fg">
        {state === 'failed' ? TET_COPY.couponCopyFail : ''}
      </p>
    </section>
  );
}
