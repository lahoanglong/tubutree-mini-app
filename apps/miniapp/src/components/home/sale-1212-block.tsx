import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { comboView } from '@tubutree/app-core/commerce/bundle-combo';
import { couponLabel } from '@tubutree/app-core/commerce/voucher';
import { sale1212Query } from '@tubutree/app-core/queries/campaign';
import { bundleKeys } from '@tubutree/app-core/queries/bundle';
import { SALE_1212_COPY, remainingUntil, sale1212View } from '@tubutree/app-core/sale-1212-view';
import { coreHttp } from '../../services/core-http';
import { getHomeCombos } from '../../services/bundle-api';
import { copyText } from '../../utils/clipboard';
import { formatDate, formatVnd } from '../../utils/format';
import { Button as DsButton } from '../ui/button';
import { Heading, Text } from '../ui/text';
import { HomeCombos } from './home-combos';

const pad = (n: number) => String(n).padStart(2, '0');

/** Số combo nổi bật dưới dải 12.12. */
export const SALE_1212_COMBO_MAX = 2;

function Countdown({ endsAtMs }: { endsAtMs: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = remainingUntil(endsAtMs, now);
  if (!left) return null;
  const text = `${left.d > 0 ? `${left.d} ${SALE_1212_COPY.units.d} ` : ''}${pad(left.h)}:${pad(left.m)}:${pad(left.s)}`;
  return (
    <Text variant="body-sm" tone="secondary" as="div" className="tubu-nums" data-testid="sale1212-countdown">
      {SALE_1212_COPY.countdownLead} <span style={{ fontWeight: 600, color: 'var(--color-text-brand)' }}>{text}</span>
    </Text>
  );
}

/** Combo nổi bật: cùng query combo của Trang chủ (cùng khoá, dùng lại bộ nhớ đệm, không thêm request), vẽ bằng kệ combo sẵn có. `skip`: ô khuyến mãi đã là kệ combo. */
function FeaturedCombos({ skip }: { skip: boolean }) {
  const q = useQuery({ queryKey: bundleKeys.homeCombos, queryFn: getHomeCombos, staleTime: 60_000, retry: false, enabled: !skip });
  if (skip) return null;
  const now = Date.now();
  const views = (q.data ?? []).flatMap((b) => comboView(b, now) ?? []).slice(0, SALE_1212_COMBO_MAX);
  return views.length >= 2 ? <HomeCombos views={views} /> : null;
}

/**
 * Khối 12.12 của Trang chủ Mini App (bản web: `apps/web/src/components/home/sale-1212-strip.tsx`), nằm trong vỏ khối `promo`, chunk dưới màn đầu. Chỉ được dựng khi
 * cờ công khai `sale1212Enabled` bật; tự ẩn khi máy chủ báo tắt, API lỗi hay đã quá hạn (giờ máy).
 */
export function Sale1212Block({ combosShownAbove }: { combosShownAbove: boolean }) {
  const q = useQuery({ ...sale1212Query(coreHttp), staleTime: 60_000, retry: false });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const view = sale1212View(q.data, now);
  if (!view) return null;
  const coupon = view.coupon;
  const doCopy = async () => {
    if (!coupon) return;
    setCopy((await copyText(coupon.code)) ? 'copied' : 'failed');
  };
  return (
    <div style={{ display: 'grid', gap: 'var(--space-stack-sm)' }} data-testid="sale1212-block">
      <section
        data-testid="sale1212"
        aria-label={SALE_1212_COPY.title}
        style={{ margin: '0 var(--space-gutter)', padding: 'var(--space-stack-sm) var(--space-gutter)', background: 'var(--color-action-secondary-bg)', border: '1px solid var(--color-action-secondary-border)', borderRadius: 'var(--radius-card)' }}
      >
        <Heading variant="title-md" as="h2">
          {SALE_1212_COPY.title}
        </Heading>
        <Countdown endsAtMs={view.endsAtMs} />
        {coupon && (
          <div data-testid="sale1212-coupon" style={{ marginTop: 'var(--space-stack-xs)', display: 'grid', gap: 'var(--space-stack-xs)' }}>
            <Text variant="body-sm" as="div">
              {SALE_1212_COPY.couponLead}: <span className="tubu-nums" style={{ fontWeight: 600 }}>{coupon.code}</span> · {couponLabel(coupon)}
            </Text>
            <Text variant="caption" tone="secondary" as="div">
              {coupon.minOrder ? `${SALE_1212_COPY.couponMinOrder(formatVnd(coupon.minOrder))}. ` : ''}
              {SALE_1212_COPY.couponValidUntil(formatDate(coupon.endAt))}
            </Text>
            <DsButton fullWidth onPress={() => void doCopy()}>
              {copy === 'copied' ? SALE_1212_COPY.couponCopied : SALE_1212_COPY.couponCopy}
            </DsButton>
            <div role="status">
              {copy === 'failed' && (
                <Text variant="caption" tone="danger">
                  {SALE_1212_COPY.couponCopyFail}
                </Text>
              )}
            </div>
          </div>
        )}
      </section>
      <FeaturedCombos skip={combosShownAbove} />
    </div>
  );
}
