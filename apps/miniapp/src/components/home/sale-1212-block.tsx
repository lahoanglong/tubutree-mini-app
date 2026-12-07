import { useEffect, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { comboView } from '@tubutree/app-core/commerce/bundle-combo';
import { couponLabel } from '@tubutree/app-core/commerce/voucher';
import { sale1212Query } from '@tubutree/app-core/queries/campaign';
import { bundleKeys } from '@tubutree/app-core/queries/bundle';
import { serverNow } from '@tubutree/app-core/server-clock';
import { SALE_1212_COPY, sale1212Title, sale1212View } from '@tubutree/app-core/sale-1212-view';
import { coreHttp } from '../../services/core-http';
import { getHomeCombos } from '../../services/bundle-api';
import { copyText } from '../../utils/clipboard';
import { formatDate, formatVnd } from '../../utils/format';
import { Button as DsButton } from '../ui/button';
import { Countdown } from '../ui/countdown';
import { SR_ONLY } from '../ui/sr-only';
import { Heading, Text } from '../ui/text';
import { HomeCombos } from './home-combos';

/** Số combo nổi bật dưới dải 12.12. */
export const SALE_1212_COMBO_MAX = 2;

/** Combo nổi bật: cùng query combo của Trang chủ (cùng khoá, dùng lại bộ nhớ đệm, không thêm request), vẽ bằng kệ combo sẵn có. `skip`: ô khuyến mãi đã là kệ combo. */
function FeaturedCombos({ skip }: { skip: boolean }) {
  const q = useQuery({ queryKey: bundleKeys.homeCombos, queryFn: getHomeCombos, staleTime: 60_000, retry: false, enabled: !skip });
  if (skip) return null;
  const now = Date.now();
  const views = (q.data ?? []).flatMap((b) => comboView(b, now) ?? []).slice(0, SALE_1212_COMBO_MAX);
  return views.length >= 2 ? <HomeCombos views={views} /> : null;
}

/**
 * Khối 12.12 của Trang chủ Mini App (bản web: `apps/web/src/components/home/sale-1212-strip.tsx`), chunk dưới màn đầu. Chỉ được dựng khi
 * cờ công khai `sale1212Enabled` bật; tự ẩn khi máy chủ báo tắt, API lỗi hay đã quá hạn (giờ máy).
 * `shell`: không có ô khuyến mãi nào khác thì khối tự mang vỏ `data-home-block="sale1212"` (cha không biết trước khi dữ liệu về), nên khi không có gì để vẽ thì cả vỏ và lề của nó cũng không có.
 */
export function Sale1212Block({ combosShownAbove, shell }: { combosShownAbove: boolean; shell?: CSSProperties }) {
  const q = useQuery({ ...sale1212Query(coreHttp), staleTime: 60_000, retry: false });
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    const id = window.setInterval(() => setNow(serverNow()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (copy !== 'copied') return;
    const id = window.setTimeout(() => setCopy('idle'), 2500);
    return () => window.clearTimeout(id);
  }, [copy]);
  const view = sale1212View(q.data, now);
  if (!view) return null;
  const coupon = view.coupon;
  const title = sale1212Title(serverNow(), view.endsAtMs);
  const doCopy = async () => {
    if (!coupon) return;
    setCopy((await copyText(coupon.code)) ? 'copied' : 'failed');
  };
  const body = (
    <div style={{ display: 'grid', gap: 'var(--space-stack-sm)' }} data-testid="sale1212-block">
      <section
        data-testid="sale1212"
        aria-label={title}
        style={{ margin: '0 var(--space-gutter)', padding: 'var(--space-stack-sm) var(--space-gutter)', background: 'var(--color-action-secondary-bg)', border: '1px solid var(--color-action-secondary-border)', borderRadius: 'var(--radius-card)' }}
      >
        <Heading variant="title-md" as="h2">
          {title}
        </Heading>
        <Text variant="body-sm" as="div" data-testid="sale1212-countdown">
          <Countdown endAt={new Date(view.endsAtMs).toISOString()} mode="text" tone="green" />
        </Text>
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
              {copy === 'copied' && <span style={SR_ONLY}>{SALE_1212_COPY.couponCopied}</span>}
            </div>
          </div>
        )}
      </section>
      <FeaturedCombos skip={combosShownAbove} />
    </div>
  );
  return shell ? (
    <div data-home-block="sale1212" style={shell}>
      {body}
    </div>
  ) : (
    body
  );
}
