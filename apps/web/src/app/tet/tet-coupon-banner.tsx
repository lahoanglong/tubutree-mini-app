'use client';

import { useState } from 'react';
import type { CampaignCouponDTO } from '@tubutree/app-core/api/campaign';
import { couponLabel } from '@tubutree/app-core/commerce/voucher';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { TET_COPY } from '@/lib/tet-landing-copy';
import { ui } from '@/lib/guest-ui';

/** Banner mã giảm giá của trang Tết: mức giảm và điều kiện lấy từ chính mã (không ghi tay), nút sao chép có báo kết quả. */
export function TetCouponBanner({ coupon }: { coupon: CampaignCouponDTO }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(coupon.code);
      setState('copied');
    } catch {
      setState('failed');
    }
  };
  return (
    <section data-testid="tet-coupon" aria-label={TET_COPY.couponLead} className="rounded-card border border-forest-200 bg-forest-50 p-4">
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
