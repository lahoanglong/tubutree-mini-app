'use client';

// Nguồn: GreenBoxStrip / GreenBoxEvents trong apps/miniapp/src/pages/cart.tsx (cùng chữ, cùng test-id, cùng khung tubu-freeship).
import { useEffect, useRef } from 'react';
import { greenBoxTierRise, greenBoxWebCopy, type GreenBoxProgressView, type GreenBoxState } from '@tubutree/app-core/commerce/green-box';
import { ChevronRight } from 'lucide-react';
import { trackWebEvent } from '@/lib/analytics';

/**
 * Dải Hộp Xanh ở đầu giỏ, thay chỗ dải Miễn phí giao hàng khi đã đạt ngưỡng (một dải tại một thời điểm). Cùng khung `tubu-freeship` và cùng kiểu gọn:
 * một dòng chữ + thanh mảnh, cả dải là một vùng chạm mở `/hop-xanh`; các mốc đọc ở nhãn của thanh. Bậc cao nhất: một dòng xác nhận, không thanh, không bấm.
 */
export function GreenBoxStrip({ view, onMore }: { view: GreenBoxProgressView; onMore: () => void }) {
  const label = <span className="tubu-freeship-text">{view.text}</span>;
  if (view.done) {
    return (
      <div data-testid="green-box-progress" data-reached="true" aria-live="polite" className="tubu-freeship">
        {label}
      </div>
    );
  }
  return (
    <div data-testid="green-box-progress" data-reached="false" data-cta="true" aria-live="polite" className="tubu-freeship">
      <span className="tubu-freeship-head">
        {label}
        <ChevronRight size={16} aria-hidden="true" className="tubu-freeship-chevron" />
      </span>
      <span className="tubu-freeship-rail">
        <span role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={view.pct} aria-label={view.marksText} className="tubu-freeship-track">
          <span className="tubu-freeship-fill" style={{ width: `${view.pct}%` }} />
        </span>
      </span>
      {/* Nút phủ cả dải, đứng cạnh chữ và thanh (cùng FreeShippingProgressBar): thanh giữ vai trò progressbar. */}
      <button type="button" className="tubu-freeship-hit" data-testid="green-box-more-cta" aria-label={greenBoxWebCopy('ctaAria')} onClick={onMore} />
    </div>
  );
}

/** Sự kiện Hộp Xanh của một lần mở giỏ: lần đầu thấy tiến độ, và mỗi lần bậc tăng (không tính lần đọc đầu, giỏ mở ra đã ở bậc đó). */
export function GreenBoxEvents({ state, visible }: { state: GreenBoxState | null; visible: boolean }) {
  const shownRef = useRef(false);
  const tierRef = useRef<number | null>(null);
  const items = state?.items ?? null;
  const tier = state ? (state.tier?.minItems ?? 0) : null;
  useEffect(() => {
    if (items === null || tier === null) return;
    if (visible && !shownRef.current) {
      shownRef.current = true;
      trackWebEvent('green_box_progress_shown', { items, tier });
    }
    const rise = greenBoxTierRise(tierRef.current, tier);
    if (rise !== null) trackWebEvent('green_box_tier_reached', { tier: rise });
    tierRef.current = tier;
  }, [items, tier, visible]);
  return null;
}
