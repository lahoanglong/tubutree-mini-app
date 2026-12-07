import { useContext, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Leaf } from 'lucide-react';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { HOME_HERO_HEIGHT, memberCardAriaLabel, memberCardView } from '@tubutree/app-core/home-layout';
import { givenName } from '@tubutree/app-core/person-name';
import { useCheckIn } from '../../hooks/use-check-in';
import { usePublicConfig } from '../../hooks/use-public-config';
import { vi } from '../../i18n/vi';
import { useSmartNavigate } from '../../lib/smart-nav';
import { getLoyalty } from '../../services/account-api';
import { useAuthStore } from '../../store/auth';
import { haptic } from '../../utils/haptic';
import { pointsSummary } from '@tubutree/app-core/points-summary';
import { Icon } from '../ui/icon';
import { Skeleton } from '../ui/skeleton';
import { Text } from '../ui/text';
import { HomeBlockErrorSuppressed } from './home-block-error';

const SECTION_PAD = '0 16px';

// Nền sáng, viền nhẹ, chữ rừng: thẻ thành viên là thông tin tài khoản nên không nặng hơn các khối hàng; nút "Điểm danh" là điểm màu duy nhất (HM-05).
const CARD_STYLE: CSSProperties = {
  background: 'var(--color-bg-surface)',
  border: '1px solid var(--color-border-subtle)',
  color: 'var(--color-text-brand)',
  borderRadius: 'var(--radius-card)',
  padding: '0 12px 0 16px',
  height: HOME_HERO_HEIGHT,
  boxSizing: 'border-box',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
};

export function MemberCardSkeleton() {
  return (
    <div data-testid="member-card-loading" aria-hidden="true" style={{ padding: SECTION_PAD }}>
      <Skeleton height={HOME_HERO_HEIGHT} radius="var(--radius-card)" />
    </div>
  );
}

/**
 * Mất mạng hay API tạm lỗi lúc khôi phục phiên của khách cũ: giữ khung thẻ thành viên và nói rõ, kèm "Thử lại", thay vì rút thẻ và đưa trang
 * về bố cục khách mới (bản Mini App của `MemberCardUnavailable` ở web).
 */
export function MemberCardUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <section aria-label={homeCopy.member.cardLabel} style={{ padding: SECTION_PAD }}>
      <div style={CARD_STYLE}>
        <Text variant="body-sm" tone="brand" as="div" style={{ flex: 1, minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {homeCopy.member.offline}
        </Text>
        <button
          type="button"
          className="tubu-press"
          onClick={() => {
            haptic('light');
            onRetry();
          }}
          style={{ flex: '0 0 auto', minWidth: 96, minHeight: 44, padding: '0 12px', border: 'none', borderRadius: 'var(--radius-control)', background: 'var(--color-action-secondary-bg)', color: 'var(--color-action-secondary-fg)', fontFamily: 'inherit', fontSize: 'var(--type-label-size)', fontWeight: 700, cursor: 'pointer' }}
        >
          {homeCopy.member.retry}
        </button>
      </div>
    </section>
  );
}

/**
 * Thẻ thành viên gọn một dòng ở đầu Trang chủ khách cũ: lời chào + hạng, Điểm Xanh thật và nút Điểm danh. Chạm vào phần chữ để mở
 * trang Ưu đãi (Điểm Xanh). Cao cố định `HOME_HERO_HEIGHT` (bằng dải Quà khách mới) để đổi loại khách không làm trang nhảy.
 * Số điểm lấy từ hồ sơ đăng nhập khi tổng quan chưa về; tổng quan lỗi thì dòng điểm báo lỗi kèm "Thử lại".
 */
export function MemberCard() {
  const goSmart = useSmartNavigate();
  const user = useAuthStore((s) => s.user);
  const authed = useAuthStore((s) => s.status === 'authenticated');
  const cfg = usePublicConfig();
  const loyaltyQ = useQuery({ queryKey: ['loyalty'], queryFn: getLoyalty, enabled: authed });
  const { view: checkInView, pending, checkIn } = useCheckIn(authed);
  // Trang chủ đang hiện dải lỗi cấp trang (một "Thử lại" cho cả trang): thẻ chỉ giữ số điểm từ hồ sơ, không dòng lỗi cắt chữ và nút thứ hai.
  const pageErrorShown = useContext(HomeBlockErrorSuppressed);
  if (!authed || !user) return null;

  const card = memberCardView({
    overview: loyaltyQ.data,
    pointsTotal: pointsSummary(loyaltyQ.data ?? user).total,
    vndPerPointRedeem: cfg.loyalty?.vndPerPointRedeem,
  });
  const greeting = homeCopy.member.greeting(givenName(user.fullName) ?? vi.auth.greetingFallback);
  const loyaltyFailed = loyaltyQ.isError && !loyaltyQ.data && !pageErrorShown;

  return (
    <section aria-label={homeCopy.member.cardLabel} style={{ padding: SECTION_PAD }}>
      <div style={loyaltyFailed ? { ...CARD_STYLE, height: undefined, minHeight: HOME_HERO_HEIGHT, paddingBlock: 4, flexWrap: 'wrap' } : CARD_STYLE}>
        <button
          type="button"
          aria-label={memberCardAriaLabel(card, homeCopy.member.openLabel, greeting, loyaltyFailed ? homeCopy.member.tierFailed : undefined)}
          className="tubu-press"
          onClick={() => {
            haptic('light');
            goSmart('/offers');
          }}
          style={{ flex: loyaltyFailed ? '1 1 136px' : 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 4, padding: 0, border: 'none', background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', minHeight: 44 }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <Text variant="body-sm" tone="brand" as="div" style={{ fontWeight: 600, display: 'flex', alignItems: 'center', minWidth: 0, whiteSpace: 'nowrap' }}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', ...(card.tierName ? { flexShrink: 0, maxWidth: '60%' } : {}) }}>{greeting}</span>
              {/* Dấu cách thật giữa lời chào và dấu chấm giữa (không vẽ trong flex, khoảng cách do paddingLeft): axe bỏ NBSP khi so chữ nhìn thấy với tên truy cập (WCAG 2.5.3). */}
              {card.tierName && ' '}
              {card.tierName && (
                <span style={{ flex: '1 1 0%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', paddingLeft: '0.25em' }}>
                  {'· '}
                  <Icon icon={Leaf} size="sm" tone="brand" style={{ verticalAlign: '-3px', display: 'inline' }} /> {card.tierName}
                </span>
              )}
            </Text>
            {/* Khoảng trắng giữa hai dòng khối: chữ nhìn thấy "Mầm Xanh 0 điểm" khớp tên truy cập (WCAG 2.5.3). */}
            {' '}
            {loyaltyFailed ? (
              <Text variant="caption" tone="secondary" as="div">
                {homeCopy.member.tierFailed}
              </Text>
            ) : (
              <Text variant="label" tone="primary" as="div" style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {card.pointsLabel}
                {card.valueLabel && <span style={{ fontWeight: 500, color: 'var(--color-text-secondary)' }}>{` ${card.valueLabel}`}</span>}
              </Text>
            )}
          </div>
          <Icon icon={ChevronRight} size="sm" tone="muted" />
        </button>
        {loyaltyFailed && (
          <button
            type="button"
            className="tubu-press"
            onClick={() => {
              haptic('light');
              void loyaltyQ.refetch();
            }}
            style={{ flex: '0 0 auto', minHeight: 44, padding: '0 6px', border: 'none', background: 'transparent', color: 'var(--color-text-brand)', fontFamily: 'inherit', fontSize: 'var(--type-caption-size)', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}
          >
            {homeCopy.member.retry}
          </button>
        )}
        {/* Mùa Noel/Tết: điểm danh là "Mở quà"/"Mở lì xì" của thẻ mùa lễ ngay dưới, không để hai nút cho cùng một việc. */}
        {cfg.seasonalTheme !== 'christmas' && cfg.seasonalTheme !== 'tet' && (
          <button
            type="button"
            className="tubu-press"
            disabled={!checkInView?.canCheckIn || pending}
            aria-busy={pending || undefined}
            onClick={() => checkIn()}
            style={{
              flex: '0 0 auto',
              minWidth: 96,
              minHeight: 44,
              padding: '0 12px',
              border: 'none',
              borderRadius: 'var(--radius-control)',
              background: 'var(--color-action-primary-bg)',
              color: 'var(--color-action-primary-fg)',
              fontFamily: 'inherit',
              fontSize: 'var(--type-label-size)',
              fontWeight: 700,
              cursor: checkInView?.canCheckIn ? 'pointer' : 'default',
              opacity: checkInView?.canCheckIn || pending ? 1 : 0.75,
            }}
          >
            {checkInView?.buttonLabel ?? homeCopy.member.checkInLoading}
          </button>
        )}
      </div>
    </section>
  );
}
