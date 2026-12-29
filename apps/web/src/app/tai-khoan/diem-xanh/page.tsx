'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Cake, Check, ChevronRight, Copy, Gift, Leaf, Lightbulb, QrCode as QrCodeIcon } from 'lucide-react';
import { checkInQuery, couponsQuery, loyaltyQuery, memberCardQuery, pointsTxnPagesQuery } from '@tubutree/app-core/queries/loyalty';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { wasteMeQuery } from '@tubutree/app-core/queries/waste';
import { pendingPointsBalanceLine } from '@tubutree/app-core/waste-copy';
import { expiringRedeemCta, loyaltyOffersRow, memberCardOfflineHint, pointsEmptyGuide } from '@tubutree/app-core/loyalty-page';
import { ecoPassportQuery } from '@tubutree/app-core/eco/passport';
import { passportCopy } from '@tubutree/app-core/eco/passport-copy';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { isWebRouteReady } from '@/lib/route-map';
import { formatCount, pointsSummary } from '@/lib/checkout-points';
import { pointsReasonLabel } from '@/lib/ledger-labels';
import { formatDate } from '@/lib/format-date';
import {
  earnRuleLine,
  expiringPointsNote,
  formatMultiplier,
  memberCardHint,
  moneyShort,
  pointExpiryPolicyNote,
  pointsToSpend,
  redeemRuleLine,
  tierProgressPercent,
  tierThresholdLabel,
} from '@/lib/loyalty-copy';
import { ui } from '@/lib/guest-ui';
import { usePressLock } from '@/lib/use-press-lock';
import { GuestTiers } from '@/components/loyalty/guest-tiers';
import { AuthLoading, SessionUnavailable } from '@/components/login-required';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { LoyaltyRulesCard } from '@/components/loyalty/loyalty-rules-card';
import { OffersCheckInStrip } from '@/components/offers/offers-check-in-strip';
import { OffersIconTile } from '@/components/offers/offers-icon-tile';
import { MarketplaceScanEntry } from '@/components/points/marketplace-scan-entry';
import { QrCode } from '@/components/ui/qr-code';
import { miniBtnSecondary, miniCard, miniSectionTitle, miniSurface } from '@/components/loyalty/mini-surface';
import { LedgerShell, SignedAmount } from '../ledger-shell';
import { loadErrorText } from '@/lib/error-text';
import { memberCardErrorText } from '@/lib/member-card-error';
import { birthdayGiftLine, tierGraceLine, tierRank } from '@tubutree/app-core/loyalty-tier-copy';
import { tierPerkLabel } from '@tubutree/app-core/number-format';
import { tierPerksOf } from '@tubutree/app-core/tier-progress';
import { tierMedalAt, tierNextLine } from '@tubutree/app-core/loyalty-medal';
import { TierMedallion } from '@/components/loyalty/tier-medallion';

const TITLE = 'Hạng thành viên & Điểm Xanh';
const TIER_KEY = 'tubu_last_tier_min_v2';

const errText = loadErrorText;

// Tailwind chỉ sinh lớp viết nguyên chuỗi: liệt kê đủ theo số dòng dẫn tuỳ chọn (0–2).
const GRID_ROWS = ['lg:grid-rows-[auto_auto_auto_1fr]', 'lg:grid-rows-[auto_auto_auto_auto_1fr]', 'lg:grid-rows-[auto_auto_auto_auto_auto_1fr]'] as const;
const ROW_SPAN = ['lg:row-span-3', 'lg:row-span-4', 'lg:row-span-5'] as const;

export default function LoyaltyPage() {
  const router = useRouter();
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const loyaltyQ = useQuery({ ...loyaltyQuery(coreHttp), enabled: authed, refetchOnWindowFocus: true });
  const couponsQ = useQuery({ ...couponsQuery(coreHttp), enabled: authed });
  const txnQ = useInfiniteQuery({ ...pointsTxnPagesQuery(coreHttp), enabled: authed });
  const configQ = useQuery({ ...publicConfigQuery(coreHttp), enabled: authed });
  const wasteEnabled = configQ.data?.waste?.enabled === true;
  const wasteMeQ = useQuery({ ...wasteMeQuery(coreHttp), enabled: authed && wasteEnabled, retry: false });
  // Chỉ hỏi hộ chiếu khi /config/public báo `ecoPassportEnabled: true` (cùng cách `waste.enabled`): cờ tắt thì trang không phát thêm request 404.
  const passportOn = (configQ.data as { ecoPassportEnabled?: unknown } | undefined)?.ecoPassportEnabled === true;
  const passportQ = useQuery({ ...ecoPassportQuery(coreHttp), enabled: authed && passportOn });
  // Chữ của dòng hộ chiếu cố định nên dòng hiện ngay khi cờ bật, kể cả lúc /me/eco-passport còn tải; chỉ gỡ khi API lỗi (cờ vừa tắt).
  // Chờ hộ chiếu về mới chèn dòng thì mọi khối bên dưới bị đẩy xuống một dòng.
  const showPassport = passportOn && !passportQ.isError;
  const showScan = configQ.data?.loyalty?.marketplaceClaimEnabled === true && isWebRouteReady('/quet-ma');
  // Mỗi dòng dẫn tuỳ chọn ở cột trái là thêm một hàng auto từ lg; cột phải trải theo đó để lịch sử vẫn ở hàng 1fr cuối.
  const extraRows = (showPassport ? 1 : 0) + (showScan ? 1 : 0);
  // Dòng "Điểm tạm tính" nằm trong thẻ hạng và phần lớn khách không có: giữ khung chờ tới khi /waste/me xong (hay lỗi), không chừa dòng trống
  // cho mọi người rồi gỡ đi. Cấu hình chung cũng vậy: nó quyết định có dòng hộ chiếu và có hỏi /waste/me không. Chỉ chờ lượt hỏi đầu:
  // mạng chập chờn thì mỗi lượt có thể tới 20 giây, chờ cả lần thử lại thì trang trắng gần một phút; khi đó chấp nhận dòng chèn muộn.
  const lateBlocksPending = (configQ.isLoading && configQ.failureCount === 0) || (wasteEnabled && wasteMeQ.isLoading);
  // Dòng Vườn Xanh chỉ gắn sau khi thẻ hạng về; hỏi trạng thái điểm danh ngay từ đây (cùng khoá, cùng tuỳ chọn với dòng) để hai thứ về cùng lúc,
  // dòng giữ chỗ ít phải đổi chữ.
  useQuery({ ...checkInQuery(coreHttp), enabled: authed && isWebRouteReady('/vuon-xanh'), staleTime: 60_000, retry: false });

  const loadMore = usePressLock(() => txnQ.fetchNextPage());
  const [showCard, setShowCard] = useState(false);
  // Thẻ thành viên chỉ tải khi khách mở thẻ: bớt một lần gọi mỗi lần vào trang.
  const cardQ = useQuery({ ...memberCardQuery(coreHttp), enabled: authed && showCard });
  const [celebrate, setCelebrate] = useState<string | null>(null);
  const data = loyaltyQ.data;
  const curMin = data?.tiers.find((t) => t.id === data.tier?.id)?.minPoints ?? 0;
  // So hạng hiện tại với lần xem trước: lần đầu chỉ ghi mốc, tránh chúc mừng giả cho khách hạng cao mở trang lần đầu.
  useEffect(() => {
    if (!data?.tier) return;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(TIER_KEY);
    } catch {
      /* không có localStorage: bỏ qua */
    }
    if (raw != null && curMin > Number(raw)) setCelebrate(data.tier.name);
    try {
      localStorage.setItem(TIER_KEY, String(curMin));
    } catch {
      /* không có localStorage: bỏ qua */
    }
  }, [data?.tier, curMin]);

  if (phase === 'loading') {
    return (
      <LedgerShell title={TITLE}>
        <AuthLoading />
      </LedgerShell>
    );
  }
  if (phase === 'unavailable') {
    return (
      <LedgerShell title={TITLE}>
        <SessionUnavailable />
      </LedgerShell>
    );
  }
  if (phase === 'guest') {
    return (
      <LedgerShell title={TITLE}>
        <GuestTiers returnTo="/tai-khoan/diem-xanh" />
      </LedgerShell>
    );
  }
  // Thẻ hạng lỗi thì không còn gì để giữ chỗ: hiện lỗi và Thử lại ngay, không chờ các khối phụ.
  if (loyaltyQ.isLoading || (lateBlocksPending && !loyaltyQ.isError)) {
    return (
      <LedgerShell title={TITLE}>
        <div className="space-y-3" aria-busy="true">
          <Skeleton height={180} />
          <Skeleton height={80} />
        </div>
      </LedgerShell>
    );
  }
  if (!data) {
    return (
      <LedgerShell title={TITLE}>
        <ErrorState message={errText(loyaltyQ.error)} onRetry={() => loyaltyQ.refetch()} />
      </LedgerShell>
    );
  }

  const tierName = data.tier?.name ?? 'Mầm Xanh';
  const rank = tierRank(data.tiers, { id: data.tier?.id });
  const tierStyle = tierMedalAt(rank);
  const graceLine = tierGraceLine(data.tierGrace, tierName, { money: moneyShort, points: formatCount, date: formatDate });
  const birthdayLine = birthdayGiftLine(data.birthdayGift, { money: moneyShort, date: formatDate });
  const perks = Array.isArray(data.tier?.perks) ? (data.tier.perks as string[]) : [];
  const next = data.nextTier;
  const nextPerks = tierPerksOf(next?.perks);
  const rates = data.rates;
  const progress = tierProgressPercent(data);
  const lots = pointsSummary(data);
  const pendingWasteLine = pendingPointsBalanceLine(wasteMeQ.data?.pendingPoints);
  const expiring = expiringPointsNote(data.expiringPoints);
  const expiryPolicy = pointExpiryPolicyNote(data.pointExpireMonths);
  const history = txnQ.data?.pages.flat() ?? [];
  const emptyGuide = pointsEmptyGuide(showScan);
  const offersRow = loyaltyOffersRow('/uu-dai', couponsQ.data?.length, expiringRedeemCta(expiring, { redeemable: data.redeemablePoints, total: lots.total }));
  const ruleLines = rates ? [earnRuleLine(rates, data.tier?.multiplier ?? 1), redeemRuleLine(rates)] : [];
  const celebrateRank = celebrate ? tierRank(data.tiers, { name: celebrate }) : 0;
  const nextLine = next ? tierNextLine(next, { money: moneyShort, points: formatCount, spendFor: rates ? (p) => pointsToSpend(p, rates) : null }) : null;

  return (
    <LedgerShell title={TITLE}>
      {/* Dòng Hộ chiếu Xanh là một hàng auto nữa ở cột trái: thêm hàng và cho cột phải trải thêm một hàng, để lịch sử vẫn nằm ở hàng 1fr cuối. */}
      <div className={`grid gap-4 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start ${GRID_ROWS[extraRows]}`}>
          <section aria-label="Hạng thành viên" className={`p-5 text-center tabular-nums lg:col-span-2 ${miniSurface}`} style={{ background: tierStyle.bg }}>
            <div className="tubu-tier-hero-medal">
              <TierMedallion rank={rank} size="lg" />
            </div>
            <h2 className="mt-1 font-display text-xl font-semibold max-md:text-[length:var(--type-title-lg-size)]" style={{ color: tierStyle.ink }}>
              {tierName}
            </h2>
            <p className="mt-0.5 text-sm text-[color:var(--color-text-primary)]">
              Tích điểm ×{formatMultiplier(data.tier?.multiplier ?? 1)} · {formatCount(lots.total)} Điểm Xanh
            </p>
            {lots.convertedNote && <p className="mt-0.5 text-caption text-[color:var(--color-text-secondary)]">{lots.convertedNote}</p>}
            {lots.marketplaceNote && (
              <p data-testid="marketplace-points-note" className="mt-0.5 text-caption text-[color:var(--color-text-secondary)]">
                {lots.marketplaceNote}
              </p>
            )}
            {pendingWasteLine && <p className="mt-0.5 text-caption tabular-nums text-[color:var(--color-text-secondary)]">{pendingWasteLine}</p>}
            {expiring && <p className={`mt-1.5 text-caption ${expiring.urgent ? 'font-semibold text-warning-fg' : 'text-[color:var(--color-text-secondary)]'}`}>{expiring.text}</p>}
            {expiryPolicy && <p className="mt-0.5 text-caption text-[color:var(--color-text-secondary)]">{expiryPolicy}</p>}

            {nextLine ? (
              <div className="mt-4 text-left">
                <div
                  role="progressbar"
                  aria-label="Tiến độ lên hạng kế"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  className="h-2.5 overflow-hidden rounded-full bg-[var(--color-bg-surface)]"
                >
                  <div className="h-full rounded-full" style={{ width: `${progress}%`, background: tierStyle.ink }} />
                </div>
                <p className="tubu-tier-progress-line text-center text-caption text-[color:var(--color-text-primary)]" data-testid="tier-next-line">
                  {nextLine.before}
                  <b>{nextLine.amount}</b>
                  {nextLine.after}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm" style={{ color: tierStyle.ink }}>
                Bạn đang ở hạng cao nhất 🎉
              </p>
            )}

            {graceLine && <p className="mt-2 text-caption font-semibold text-warning-fg">{graceLine}</p>}

            {birthdayLine &&
              (birthdayLine.href ? (
                <Link
                  href={birthdayLine.href === 'profile' ? '/tai-khoan/ho-so' : '/uu-dai?tab=wallet'}
                  data-testid="loyalty-birthday-gift"
                  className="mt-2 flex min-h-11 items-center gap-1.5 text-caption font-semibold underline"
                  style={{ color: tierStyle.ink }}
                >
                  <Cake className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {birthdayLine.text}
                </Link>
              ) : (
                <p data-testid="loyalty-birthday-gift" className="mt-2 flex items-center gap-1.5 text-caption" style={{ color: tierStyle.ink }}>
                  <Cake className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {birthdayLine.text}
                </p>
              ))}

            <button type="button" onClick={() => setShowCard(true)} className={`${miniBtnSecondary} mt-4 max-w-full gap-2 py-2 text-center`}>
              <QrCodeIcon className="h-4 w-4" aria-hidden="true" />
              Thẻ thành viên số (mã QR)
            </button>
          </section>

          {/* Điểm danh chỉ làm ở Vườn Xanh: trang này chỉ báo hôm nay đã/chưa và mở Vườn Xanh. */}
          {isWebRouteReady('/vuon-xanh') && (
            <OffersCheckInStrip authed={authed} onOpenGarden={() => router.push('/vuon-xanh')} reserve variant="raised" className="lg:col-start-1" />
          )}

          {/* Đổi quà và ví mã nằm ở hub Ưu đãi: một dòng dẫn sang, không lặp danh sách ở đây. */}
          {isWebRouteReady('/uu-dai') && (
            <Link href={offersRow.href} className={`flex min-h-11 items-center gap-3 p-3 hover:bg-[var(--color-bg-canvas)] lg:col-start-1 ${miniCard}`}>
              <OffersIconTile icon={Gift} />
              <span className="min-w-0 flex-1">
                <span
                  data-testid={offersRow.urgent ? 'loyalty-expiring-cta' : undefined}
                  className={`block text-sm font-semibold ${offersRow.urgent ? 'text-[color:var(--color-text-brand)]' : 'text-[color:var(--color-text-primary)]'}`}
                >
                  {offersRow.title}
                </span>
                <span className="block text-caption text-[color:var(--color-text-secondary)]">{offersRow.sub}</span>
              </span>
              {!offersRow.urgent && <ChevronRight className="h-4 w-4 shrink-0 text-[color:var(--color-text-tertiary)]" aria-hidden="true" />}
            </Link>
          )}

          {showScan && <MarketplaceScanEntry className="lg:col-start-1" />}

          {showPassport && (
            <Link href="/tai-khoan/ho-chieu-xanh" data-testid="eco-passport-entry" className={`flex min-h-11 items-center gap-3 p-3 hover:bg-[var(--color-bg-canvas)] lg:col-start-1 ${miniCard}`}>
              <OffersIconTile icon={Leaf} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-[color:var(--color-text-primary)]">{passportCopy('title')}</span>
                <span className="block text-caption text-[color:var(--color-text-secondary)]">{passportCopy('entrySub')}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-[color:var(--color-text-tertiary)]" aria-hidden="true" />
            </Link>
          )}

          {/* Từ lg: cột trái 2/3 gồm dòng điểm danh, dòng Ưu đãi, lịch sử (xếp tự động nối nhau trong cột 1, nên thẻ nào vắng thì không để lại hàng/khoảng trống; hàng cuối 1fr nhận phần cao dư của cột phải); cột phụ 1/3 bên phải (cách kiếm và dùng, quyền lợi, các hạng) trải qua ba hàng đó; dưới lg thứ tự và khoảng cách như một cột. */}
          <div className={`contents lg:col-start-2 lg:row-start-2 lg:flex lg:min-w-0 lg:flex-col lg:gap-4 ${ROW_SPAN[extraRows]}`}>
          <LoyaltyRulesCard lines={ruleLines} />

          {perks.length > 0 && (
            <Section title="Quyền lợi của bạn">
              <ul className="space-y-2">
                {perks.map((p) => (
                  <li key={p} className="flex items-center gap-2 text-sm text-[color:var(--color-text-primary)]">
                    <Check className="h-4 w-4 shrink-0 text-[color:var(--color-text-brand)]" aria-hidden="true" />
                    {tierPerkLabel(p)}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {next && nextPerks.length > 0 && (
            <Section title={`Lên hạng ${next.name} bạn được`}>
              <ul className="space-y-2" data-testid="next-tier-perks">
                {nextPerks.map((p) => (
                  <li key={p} className="flex items-center gap-2 text-sm text-[color:var(--color-text-primary)]">
                    <Check className="h-4 w-4 shrink-0 text-[color:var(--color-text-brand)]" aria-hidden="true" />
                    {tierPerkLabel(p)}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <section aria-label="Các hạng" className={`p-4 ${miniCard}`}>
            <h2 className={`mb-3 ${ui.sectionTitle} ${miniSectionTitle}`}>Các hạng</h2>
            <ul className="space-y-1.5">
              {data.tiers.map((t, rank) => {
                const active = data.tier ? t.id === data.tier.id : rank === 0;
                const ts = tierMedalAt(rank);
                return (
                  <li
                    key={t.id}
                    aria-current={active ? 'true' : undefined}
                    className={`flex items-center justify-between gap-2 rounded-control border p-3 lg:flex-col lg:items-start lg:gap-1 ${active ? 'border-[color:var(--color-border-selected)]' : 'border-[color:var(--color-border-subtle)]'}`}
                    style={active ? { background: ts.bg } : undefined}
                  >
                    <div className="flex flex-none items-center gap-2">
                      <TierMedallion rank={rank} size="md" />
                      <span className={`whitespace-nowrap text-sm ${active ? 'font-bold' : ''}`}>{t.name}</span>
                    </div>
                    <span className="min-w-0 text-right text-caption text-[color:var(--color-text-primary)] lg:text-left">
                      {tierThresholdLabel(t, rates)} · ×{formatMultiplier(t.multiplier)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
          </div>

          <section aria-label="Lịch sử Điểm Xanh" className={`p-4 tabular-nums lg:col-start-1 ${miniCard}`}>
            <h2 className={`mb-2 ${ui.sectionTitle} ${miniSectionTitle}`}>Lịch sử Điểm Xanh</h2>
            {txnQ.isLoading ? (
              <Skeleton height={64} />
            ) : txnQ.isError && history.length === 0 ? (
              <InlineError message="Không tải được lịch sử Điểm Xanh." onRetry={() => txnQ.refetch()} />
            ) : history.length === 0 ? (
              <div data-testid="points-empty-guide" className="py-3 text-center">
                <p className="text-sm font-medium text-[color:var(--color-text-primary)]">{emptyGuide.title}</p>
                <ul className="mt-1.5 space-y-1 text-caption text-[color:var(--color-text-secondary)]">
                  {emptyGuide.lines.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <ul className="divide-y divide-[color:var(--color-border-subtle)]">
                {history.map((t) => (
                  <li key={t.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <div className="break-words text-sm font-medium text-[color:var(--color-text-primary)]">{pointsReasonLabel(t.reason)}</div>
                      <div className="text-caption text-[color:var(--color-text-secondary)]">
                        {formatDate(t.createdAt)}
                        {t.lot === 'CONVERTED' ? ' · Điểm không hết hạn' : ''}
                      </div>
                    </div>
                    <SignedAmount delta={t.delta} text={formatCount(Math.abs(t.delta))} />
                  </li>
                ))}
              </ul>
            )}
            {txnQ.hasNextPage && (
              <button
                type="button"
                aria-busy={txnQ.isFetchingNextPage || loadMore.busy || undefined}
                aria-disabled={txnQ.isFetchingNextPage || loadMore.busy || undefined}
                onClick={() => !txnQ.isFetchingNextPage && loadMore.press()}
                className={`${miniBtnSecondary} mt-3 w-full`}
              >
                {txnQ.isFetchingNextPage ? 'Đang tải…' : txnQ.isFetchNextPageError ? 'Chưa tải được, bấm để thử lại' : 'Xem thêm'}
              </button>
            )}
          </section>
      </div>

      <MemberCardSheet
        open={showCard}
        onClose={() => setShowCard(false)}
        card={cardQ.data}
        loading={cardQ.isLoading}
        error={cardQ.isError ? errText(cardQ.error) : null}
        onRetry={() => cardQ.refetch()}
        tierLabel={`Hạng ${tierName} · ${formatCount(lots.total)} Điểm Xanh`}
        tierRank={rank}
      />

      <Sheet
        open={celebrate !== null}
        onClose={() => setCelebrate(null)}
        title={`Chúc mừng lên hạng ${celebrate ?? ''}!`}
        footer={
          <button type="button" onClick={() => setCelebrate(null)} className={`${ui.btnPrimary} w-full`}>
            Tuyệt vời!
          </button>
        }
      >
        <div className="text-center">
          <div className="tubu-tier-celebrate">
            <TierMedallion rank={celebrateRank} size="xl" />
          </div>
          <p className="mt-2 text-sm text-[color:var(--color-text-primary)]">
            Bạn vừa mở khoá quyền lợi mới của hạng {celebrate}. Cảm ơn bạn đã đồng hành sống xanh cùng Tubu 🌿
          </p>
          {perks.length > 0 && (
            <ul className="mt-3 space-y-1.5 text-left">
              {perks.slice(0, 4).map((p) => (
                <li key={p} className="flex items-center gap-2 text-sm text-[color:var(--color-text-primary)]">
                  <Check className="h-4 w-4 shrink-0 text-[color:var(--color-text-brand)]" aria-hidden="true" />
                  {tierPerkLabel(p)}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Sheet>
    </LedgerShell>
  );
}

function MemberCardSheet({
  open,
  onClose,
  card,
  loading,
  error,
  onRetry,
  tierLabel,
  tierRank,
}: {
  open: boolean;
  onClose: () => void;
  card: { memberCode: string; posCreditEnabled: boolean } | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void | PromiseLike<unknown>;
  tierLabel: string;
  tierRank: number;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const copy = async () => {
    if (!card) return;
    try {
      await navigator.clipboard.writeText(card.memberCode);
    } catch {
      setCopyError(true);
      return;
    }
    setCopyError(false);
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Thẻ thành viên Tubu"
      footer={
        <button type="button" onClick={onClose} className={`${miniBtnSecondary} w-full`}>
          Đóng
        </button>
      }
    >
      <div className="text-center">
        <Badge tone="brand">
          <span className="tubu-inline-medal">
            <TierMedallion rank={tierRank} size="sm" />
            {tierLabel}
          </span>
        </Badge>
      </div>
      <div className="mt-4 rounded-card border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-canvas)] p-3 text-center">
        {loading ? (
          <div className="flex justify-center">
            <Skeleton width={180} height={180} />
          </div>
        ) : error || !card ? (
          <InlineError message={memberCardErrorText(error)} onRetry={onRetry} />
        ) : (
          <>
            {/* Khung quét ở quầy: nền trắng cố định và lề trắng rộng quanh mã (vùng yên tĩnh), máy quét POS bắt mã nhanh hơn trên nền xám. */}
            <div className="flex justify-center">
              <div data-testid="member-card-scan" className="rounded-card bg-[var(--color-bg-surface)] p-4 leading-none">
                <QrCode value={card.memberCode} size={180} />
              </div>
            </div>
            <div className="mt-3 flex items-center justify-center gap-2">
              <span className="font-mono text-lg font-bold tracking-widest text-[color:var(--color-text-primary)]">{card.memberCode}</span>
              <button type="button" onClick={() => void copy()} className={`${ui.btnText} tubu-press gap-1 text-[color:var(--color-text-link)] no-underline`}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                {copied ? 'Đã sao chép' : 'Sao chép'}
              </button>
            </div>
            <div role="status" className="text-caption">
              {copied && <span className="text-success-fg">Đã sao chép mã thành viên</span>}
              {copyError && <span className="text-danger-fg">Không sao chép được — hãy đọc mã cho nhân viên.</span>}
            </div>
          </>
        )}
      </div>
      {card && (
        <div className="mt-3 flex items-start gap-2 rounded-control bg-chip p-2">
          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--color-text-brand)]" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-caption text-[color:var(--color-text-primary)]">{memberCardHint(card)}</p>
            {memberCardOfflineHint(card) && (
              <p data-testid="member-card-offline-hint" className="text-caption text-[color:var(--color-text-primary)]">
                {memberCardOfflineHint(card)}
              </p>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}

function Section({ title, action, children, className = '' }: { title: string; action?: string; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={`p-4 ${miniCard} ${className}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className={`${ui.sectionTitle} ${miniSectionTitle}`}>{title}</h2>
        {action && <span className="text-caption text-[color:var(--color-text-secondary)]">{action}</span>}
      </div>
      {children}
    </section>
  );
}

function InlineError({ message, onRetry }: { message: string; onRetry: () => void | PromiseLike<unknown> }) {
  const retry = usePressLock(onRetry);
  return (
    <div className="text-center">
      <p role="alert" className={ui.error}>
        {message}
      </p>
      <button type="button" aria-busy={retry.busy || undefined} aria-disabled={retry.busy || undefined} onClick={retry.press} className={`${ui.btnText} text-[color:var(--color-action-secondary-fg)]`}>
        Thử lại
      </button>
    </div>
  );
}
