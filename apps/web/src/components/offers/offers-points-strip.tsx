'use client';

// Nguồn: apps/miniapp/src/components/offers/offers-points-strip.tsx
import { ChevronRight, Leaf } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { UseQueryResult } from '@tanstack/react-query';
import type { LoyaltyOverview } from '@tubutree/app-core/api/loyalty';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { offersPointsAriaLabel } from '@tubutree/app-core/home-layout';
import { offersMemberCard } from '@tubutree/app-core/member-card-grace';
import { Heading, Icon, Text } from '@/components/mini';
import { useAuth } from '@/lib/auth-context';
import { pointsSummary } from '@/lib/checkout-points';
import { usePublicConfig } from '@/lib/use-public-config';
import { usePressLock } from '@/lib/use-press-lock';

export type PointsStripQuery = Pick<UseQueryResult<LoyaltyOverview>, 'data' | 'isError' | 'refetch'>;

/**
 * Dải Điểm Xanh gọn của Ưu đãi (Q10): hạng, điểm, thanh tiến độ, và cả khối bấm được tới trang hạng (một nút, không dòng "Chi tiết" thứ hai).
 * Trong hạn giữ hạng thì dòng dưới thẻ nói chuyện giữ hạng, nên thanh tiến độ lên hạng kế không vẽ (tránh bị đọc thành tiến độ giữ hạng).
 * Chưa có số hạng thì không đoán hạng: giữ chỗ thanh tiến độ, lỗi thì báo tại chỗ và "Thử lại".
 */
export function OffersPointsStrip({ loyalty, hideRetry = false }: { loyalty: PointsStripQuery; hideRetry?: boolean }) {
  const router = useRouter();
  const retry = usePressLock(() => loyalty.refetch());
  const { user } = useAuth();
  const cfg = usePublicConfig();
  const card = user
    ? offersMemberCard({ overview: loyalty.data, pointsTotal: pointsSummary(loyalty.data ?? user).total, vndPerPointRedeem: cfg.loyalty?.vndPerPointRedeem })
    : null;
  const showProgress = !!loyalty.data && !card?.inGrace;

  return (
    <section aria-label={homeCopy.offers.pointsTitle}>
      <div
        style={{
          padding: '12px 16px',
          color: 'var(--color-text-primary)',
          background: 'var(--color-action-secondary-bg)',
          border: '1px solid var(--color-border-subtle)',
          borderRadius: 'var(--radius-card)',
        }}
      >
        <button
          type="button"
          aria-label={card ? offersPointsAriaLabel(card, homeCopy.offers.pointsDetail) : homeCopy.offers.pointsDetail}
          className="tubu-press"
          onClick={() => router.push('/tai-khoan/diem-xanh')}
          style={{ display: 'block', width: '100%', padding: 0, border: 'none', background: 'transparent', color: 'inherit', textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer', minHeight: 44 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Text variant="body-sm" tone="secondary" style={{ fontWeight: 600 }}>
              {card?.tierName ? (
                <>
                  <Icon icon={Leaf} size="sm" tone="brand" style={{ verticalAlign: '-3px', display: 'inline' }} /> {card.tierName}
                </>
              ) : null}
            </Text>
            {/* Khoảng trắng thật giữa các mảnh chữ (flex không vẽ): chữ nhìn thấy khớp tên truy cập, WCAG 2.5.3. */}
            {' '}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              <Text variant="caption" tone="secondary">
                {homeCopy.offers.pointsDetail}
              </Text>
              <Icon icon={ChevronRight} size="sm" tone="brand" />
            </span>
          </div>
          {' '}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
            <Heading variant="title-md" as="div" tone="primary" font="ui" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {card?.pointsLabel}
            </Heading>
            {' '}
            {card?.valueLabel && (
              <Text variant="body-sm" tone="secondary" style={{ opacity: 0.9, fontVariantNumeric: 'tabular-nums' }}>
                {card.valueLabel}
              </Text>
            )}
          </div>
        </button>
        <div style={{ marginTop: 6 }}>
          <div
            role={showProgress ? 'progressbar' : undefined}
            aria-label={showProgress ? 'Tiến độ lên hạng kế' : undefined}
            aria-valuemin={showProgress ? 0 : undefined}
            aria-valuemax={showProgress ? 100 : undefined}
            aria-valuenow={showProgress && card ? card.progressPct : undefined}
            aria-hidden={showProgress ? undefined : true}
            style={{ height: 6, borderRadius: 'var(--radius-pill)', background: 'color-mix(in srgb, var(--color-text-brand) 18%, transparent)', overflow: 'hidden', visibility: card?.inGrace ? 'hidden' : undefined }}
          >
            <div style={{ height: '100%', width: `${loyalty.data && card ? card.progressPct : 0}%`, background: 'var(--color-action-primary-bg)', borderRadius: 'var(--radius-pill)' }} />
          </div>
          <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            {loyalty.data && card ? (
              <Text variant="caption" tone="secondary" as="div" style={{ opacity: 0.9 }}>
                {card.toGoLine ?? homeCopy.member.topTier}
              </Text>
            ) : loyalty.isError ? (
              <>
                <Text variant="caption" tone="secondary" as="div" style={{ opacity: 0.9, minWidth: 0 }}>
                  {homeCopy.member.tierFailed}
                </Text>
                {!hideRetry && (
                  <button
                    type="button"
                    className="tubu-press"
                    aria-busy={retry.busy || undefined}
                    aria-disabled={retry.busy || undefined}
                    onClick={retry.press}
                    style={{ flex: '0 0 auto', minHeight: 44, margin: '-14px -6px', padding: '0 6px', border: 'none', background: 'transparent', color: 'var(--color-text-brand)', fontFamily: 'inherit', fontSize: 'var(--type-caption-size)', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}
                  >
                    {homeCopy.member.retry}
                  </button>
                )}
              </>
            ) : (
              <div aria-hidden="true" style={{ visibility: 'hidden' }}>
                <Text variant="caption" tone="secondary" as="div">
                  {homeCopy.member.progressSpacer}
                </Text>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
