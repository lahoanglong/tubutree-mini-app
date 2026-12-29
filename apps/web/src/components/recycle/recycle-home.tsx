'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import type { WasteItemDTO, WasteLaneLimits, WasteMeDTO, WasteMethod } from '@tubutree/shared-types';
import { wasteCatalogueQuery, wasteMeQuery, wasteRequestsQuery } from '@tubutree/app-core/queries/waste';
import { wasteCollectGuideOn, wasteRepeatOn } from '@tubutree/app-core/refill/refill-api';
import { wasteCollectGuide } from '@tubutree/app-core/waste-collect-guide';
import { lastCompletedRequest } from '@tubutree/app-core/refill/repeat-waste';
import { offersTabHref } from '@tubutree/app-core/commerce/offers-hub';
import { pendingPointsBalanceLine, timelineCaption, wasteGiftLinks, wasteGuestCopy, wasteIntroCopy, wasteRulesSheetCopy } from '@tubutree/app-core/waste-copy';
import { rewardsQuery } from '@tubutree/app-core/queries/loyalty';
import { friendlyError as errText } from '@/lib/friendly-error';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { usePublicConfig } from '@/lib/use-public-config';
import { pointsSummary } from '@/lib/checkout-points';
import { loginHref } from '@/lib/return-to';
import { clearSubmitted } from '@/lib/recycle-wizard';
import { RepeatWasteCard } from '@/components/refill/repeat-waste-card';
import { trackRecycleStep } from '@/lib/recycle-funnel';
import { ui } from '@/lib/guest-ui';
import { PAGE_WIDE } from '@/lib/page-frame';
import { skin } from '@/components/pro-shared/mini-skin';
import { AuthLoading, SessionUnavailable } from '@/components/login-required';
import { StickyActionBar } from '@/components/sticky-action-bar';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { ProgressBar } from '@/components/ui/progress-bar';
import { Skeleton } from '@/components/ui/skeleton';
import { RecycleLinkRow } from './recycle-link-row';
import { useRecyclePageFooter } from './recycle-page-footer';
import { RecycleTimeline } from './recycle-timeline';
import { WasteItemThumb } from './waste-item-thumb';
import { WasteRulesSheet, WasteStepStrip } from './waste-steps';
import { WebRecyclePhoneCard } from './web-recycle-phone-card';
import {
  BLOCKED_TEXT,
  METHOD_FLAG,
  METHOD_LABELS,
  METHOD_LINE,
  METHOD_ORDER,
  PAUSED_TEXT,
  POINT_VALUE_VND,
  TIMELINE_STEPS,
  closedLabel,
  equivalentUnits,
  formatLineQty,
  formatPoints,
  formatVnd,
  impactLine,
  isRequestPaused,
  itemRuleNotes,
  nextRewardProgress,
  requestStatusText,
  ruleText,
  timelineFor,
} from './recycle-labels';

function Shell({ children, showHistory = false }: { children: ReactNode; showHistory?: boolean }) {
  const footer = useRecyclePageFooter();
  return (
    <main className={`${PAGE_WIDE} space-y-4 py-6 pb-12 tabular-nums`}>
      <PageHeader
        title="Đổi rác lấy quà"
        actions={
          showHistory ? (
            <Link href="/doi-rac/yeu-cau" className="inline-flex min-h-11 flex-none items-center whitespace-nowrap rounded-control px-2 text-sm font-semibold text-forest-700 hover:bg-stone-50 md:border md:border-stone-450 md:bg-stone-0 md:px-3">
              Yêu cầu của tôi
            </Link>
          ) : undefined
        }
      />
      {children}
      {footer}
    </main>
  );
}

const RULES_HREF = '/doi-rac/quy-dinh';

/** Lối sang quà, kể cả khi chương trình tạm dừng hay phần Đổi rác lỗi (quà nằm ở API khác); `mine` tắt khi chưa đăng nhập vì màn "Quà của tôi" cần tài khoản. */
function GiftLinks({ giftNames, mine = true, children }: { giftNames?: string; mine?: boolean; children?: ReactNode }) {
  return (
    <div className={`divide-y divide-stone-200 ${skin.card}`}>
      <RecycleLinkRow href={offersTabHref('/uu-dai', 'rewards')} title={wasteGiftLinks.redeem} subtitle={giftNames || undefined} />
      {mine && <RecycleLinkRow href="/kho-qua/cua-toi" title={wasteGiftLinks.mine} />}
      {children}
    </div>
  );
}

/**
 * Khối "Cách đổi" (như Mini `HowTo`): tiêu đề + nút "ⓘ Thể lệ" mở sheet, dải 3 bước có biểu tượng, rồi nút chính (nếu có).
 * Câu đầy đủ từng bước và các cách giao nằm trong sheet để màn chính chỉ còn một hàng bước và một nút.
 */
function HowTo({ methods = [], items, laneLimits, children }: { methods?: readonly WasteMethod[]; items?: readonly WasteItemDTO[]; laneLimits?: WasteLaneLimits; children?: ReactNode }) {
  const cfg = usePublicConfig();
  // Hướng dẫn thu gom (cờ `waste.collect_guide_enabled`): dựng từ danh sách món và giới hạn máy chủ gửi; cờ tắt hay chưa có món thì không có `guide` (màn y như cũ).
  const guide = wasteCollectGuideOn(cfg) && items && items.length > 0 ? wasteCollectGuide({ items, laneLimits }) : undefined;
  const [open, setOpen] = useState(false);
  return (
    <section className="tubu-waste-howto">
      <div className="tubu-waste-howto-head">
        <h2 className={skin.sectionTitle}>{wasteGuestCopy.stepsTitle}</h2>
        <button type="button" onClick={() => setOpen(true)} className={`${ui.btnText} flex-none gap-1.5 text-forest-700 no-underline`}>
          <Info className="h-4 w-4" aria-hidden="true" />
          {wasteRulesSheetCopy.button}
        </button>
      </div>
      {cfg.isLoaded ? <WasteStepStrip flags={cfg.waste} /> : <Skeleton height={64} rounded="rounded-card" />}
      {children}
      <WasteRulesSheet
        open={open}
        onClose={() => setOpen(false)}
        steps={wasteIntroCopy(cfg.waste).steps}
        methods={methods.map((m) => ({ label: METHOD_LABELS[m], line: METHOD_LINE[m] }))}
        items={itemRuleNotes(items ?? [])}
        guide={guide}
        rulesHref={RULES_HREF}
      />
    </section>
  );
}

function NoticeCard({ text }: { text: string }) {
  return (
    <div className={`p-4 text-sm font-semibold text-stone-900 ${skin.card}`}>
      <p>{text}</p>
    </div>
  );
}

function ItemList({ items }: { items: readonly WasteItemDTO[] }) {
  if (items.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className={skin.sectionTitle}>{wasteGuestCopy.itemsTitle}</h2>
      <div className={`space-y-2 p-3 ${skin.card}`}>
        {items.map((item) => {
          const comingSoon = item.status === 'COMING_SOON';
          return (
            <div key={item.id} data-item data-status={item.status} aria-disabled={comingSoon || undefined} className="flex items-center gap-3">
              <WasteItemThumb item={item} size={40} />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-sm font-semibold max-md:text-[length:var(--type-body-sm-size)] ${comingSoon ? 'text-stone-500' : 'text-stone-900'}`}>{item.name}</span>
                  {comingSoon && <Badge>Sắp nhận</Badge>}
                </div>
                <p className={`text-xs max-md:text-[length:var(--type-caption-size)] max-md:leading-[var(--type-caption-lh)] ${comingSoon ? 'text-stone-500' : 'text-stone-700'}`}>{ruleText(item)}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function GuestOverview({ items }: { items: readonly WasteItemDTO[] | undefined }) {
  const cfg = usePublicConfig();
  const intro = wasteIntroCopy(cfg.waste);
  return (
    <>
      <div className="space-y-1">
        <h2 className={skin.sectionTitle}>{wasteGuestCopy.introTitle}</h2>
        {cfg.isLoaded ? <p className="text-sm text-stone-700">{intro.intro}</p> : <Skeleton height={40} rounded="rounded-card" />}
      </div>
      <HowTo items={items} />
      {items === undefined ? <Skeleton height={120} rounded="rounded-card" /> : <ItemList items={items} />}
    </>
  );
}

/** Điện thoại: lý do cần SĐT nằm đầu trang (không chiếm thanh dính che nội dung); từ md trở lên nằm trong thẻ cuối trang cùng nút. */
function GuestWhyNote() {
  return <p className="text-sm text-stone-700 md:hidden">{wasteGuestCopy.whyPhone}</p>;
}

/** Điện thoại: thanh dính đáy chỉ còn nút (như Mini App); từ md trở lên là thẻ nằm cuối trang. */
function GuestLogin() {
  const button = (
    <Link href={loginHref('/doi-rac')} className={`${ui.btnPrimary} flex-none max-md:w-full`}>
      {wasteGuestCopy.loginButton}
    </Link>
  );
  return (
    <>
      <div className={`hidden p-4 md:block ${skin.card}`}>
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-stone-700">{wasteGuestCopy.whyPhone}</p>
          {button}
        </div>
      </div>
      <StickyActionBar label="Đăng nhập để đổi rác">{button}</StickyActionBar>
    </>
  );
}

/** `stacked`: khối nằm trong cột nửa trang của máy tính (từ lg), mỗi yêu cầu một hàng thay vì hai thẻ chen trong cột hẹp. */
function RequestsBlock({ me, stacked = false }: { me: WasteMeDTO; stacked?: boolean }) {
  const cfg = usePublicConfig();
  if (me.openRequests.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className={skin.sectionTitle}>Yêu cầu đang xử lý</h2>
      <div className={`grid gap-3 md:grid-cols-2${stacked ? ' lg:grid-cols-1' : ''}`}>
        {me.openRequests.map((r) => {
          const tl = timelineFor(r);
          const closed = tl ? null : closedLabel({ ...r, rejectionReason: null, rejectionNote: null, reversedPoints: null, reversalReason: null });
          const subtitle = r.lines.map((l) => formatLineQty(l.itemName, l.declaredQty, l.unitLabel)).join(', ');
          const paused = isRequestPaused(r, {
            programmeEnabled: me.programmeEnabled,
            blocked: me.blocked,
            shipLockedAt: me.shipLockedAt,
            cfg: { enabled: cfg.waste.enabled, pickup: cfg.waste.pickup, isLoaded: cfg.isLoaded },
          });
          const status = requestStatusText(r, { blocked: me.blocked, paused });
          return (
            <div key={r.id} className={skin.card}>
              <RecycleLinkRow href={`/doi-rac/yeu-cau/${r.id}`} title={`${r.code} · ${METHOD_LABELS[r.method]}`} subtitle={subtitle} />
              <div className="px-4 pb-3">
                {tl ? (
                  <div className="space-y-2">
                    <div>
                      <Badge tone={paused ? 'warning' : 'brand'}>{status}</Badge>
                    </div>
                    <RecycleTimeline compact label={`Tiến độ ${r.code}`} steps={TIMELINE_STEPS[r.method]} current={tl.current} caption={timelineCaption(TIMELINE_STEPS[r.method], tl.current)} />
                  </div>
                ) : (
                  closed && <p className="text-xs text-stone-600">{closed.reason ? `${closed.label}: ${closed.reason}` : closed.label}</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function RecycleHome() {
  const phase = useAuthPhase();
  useEffect(() => clearSubmitted(), []);
  useEffect(() => {
    trackRecycleStep('enter');
  }, []);
  const cfg = usePublicConfig();

  const meQ = useQuery({ ...wasteMeQuery(coreHttp), enabled: phase === 'authenticated' });
  const me = meQ.data;
  const fullPage = me?.programmeEnabled === true && me.eligibility === 'OK' && !me.blocked;
  const rewardsQ = useQuery({ ...rewardsQuery(coreHttp), enabled: phase === 'authenticated' && fullPage });
  // Cờ waste.repeat_request_enabled: khách đã có yêu cầu hoàn tất thấy "Gửi lại như lần trước" thay cho nút chính. Tắt thì không hỏi gì thêm.
  const repeatOn = wasteRepeatOn(cfg) && fullPage;
  const requestsQ = useQuery({ ...wasteRequestsQuery(coreHttp), enabled: phase === 'authenticated' && repeatOn });
  const lastDone = repeatOn ? lastCompletedRequest(requestsQ.data) : null;

  const needCatalogue =
    cfg.waste.enabled && (phase === 'guest' || (phase === 'authenticated' && me !== undefined && me.programmeEnabled && me.eligibility !== 'OK'));
  const catalogueQ = useQuery({ ...wasteCatalogueQuery(coreHttp), enabled: needCatalogue });
  const showHistory = me?.eligibility === 'OK';

  if (phase === 'loading') {
    return (
      <Shell>
        <AuthLoading />
      </Shell>
    );
  }
  if (phase === 'unavailable') {
    return (
      <Shell>
        <SessionUnavailable />
      </Shell>
    );
  }
  if (phase === 'guest') {
    if (cfg.isLoaded && !cfg.waste.enabled) {
      return (
        <Shell>
          <NoticeCard text={PAUSED_TEXT} />
          <GiftLinks mine={false} />
        </Shell>
      );
    }
    const guestItems = catalogueQ.data?.filter((i) => i.status !== 'HIDDEN').sort((a, b) => a.sortOrder - b.sortOrder);
    return (
      <Shell>
        <GuestWhyNote />
        <GuestOverview items={catalogueQ.isError ? [] : guestItems} />
        <GiftLinks mine={false} />
        <GuestLogin />
      </Shell>
    );
  }
  if (meQ.isPending) {
    return (
      <Shell>
        {/* aria-busy: globals.css ẩn chân trang gọn khi trang còn khung chờ, để dữ liệu về không đẩy chân trang khỏi màn (CLS). */}
        <div aria-busy="true" className="space-y-4">
          <Skeleton height={140} rounded="rounded-card" />
          <Skeleton height={80} rounded="rounded-card" />
          <Skeleton height={80} rounded="rounded-card" />
        </div>
      </Shell>
    );
  }
  if (meQ.isError || !me) {
    return (
      <Shell>
        <ErrorState message={errText(meQ.error)} onRetry={() => meQ.refetch()} />
        <GiftLinks />
      </Shell>
    );
  }

  const openRequests = <RequestsBlock me={me} />;
  const openRequestsStacked = <RequestsBlock me={me} stacked />;
  const recent = me.recentCompleted;
  const recentBlock =
    recent && recent.pointsAwarded != null && recent.pointsAwarded > 0 ? (
      <div className={skin.card}>
        <RecycleLinkRow href={`/doi-rac/xong/${recent.id}`} title={`Vừa cộng ${formatPoints(recent.pointsAwarded)}`} subtitle={`${recent.code} · ${METHOD_LABELS[recent.method]}`} />
      </div>
    ) : null;
  // Kho vẫn mở quầy khi chương trình tạm dừng hoặc khách bị khoá (15.1), nên lối vào không phụ thuộc hai nhánh đó.
  const deskRow =
    me.deskPoints.length > 0 ? (
      <RecycleLinkRow href="/doi-rac/quay" title="Nhận hàng tại điểm" subtitle={me.deskPoints.map((p) => p.name).join(', ')} />
    ) : null;

  if (!me.programmeEnabled) {
    return (
      <Shell showHistory={showHistory}>
        {deskRow && <div className={skin.card}>{deskRow}</div>}
        <NoticeCard text={PAUSED_TEXT} />
        {openRequests}
        <GiftLinks />
      </Shell>
    );
  }
  if (me.eligibility === 'GUEST') {
    const guestItems = catalogueQ.data?.filter((i) => i.status !== 'HIDDEN').sort((a, b) => a.sortOrder - b.sortOrder);
    return (
      <Shell>
        {deskRow && <div className={skin.card}>{deskRow}</div>}
        <GuestWhyNote />
        <GuestOverview items={catalogueQ.isError ? [] : guestItems} />
        <GiftLinks />
        <GuestLogin />
      </Shell>
    );
  }
  if (me.eligibility !== 'OK') {
    const publicItems = catalogueQ.data?.filter((i) => i.status !== 'HIDDEN').sort((a, b) => a.sortOrder - b.sortOrder);
    return (
      <Shell>
        {deskRow && <div className={skin.card}>{deskRow}</div>}
        <WebRecyclePhoneCard />
        <GuestOverview items={catalogueQ.isError ? [] : publicItems} />
        <GiftLinks />
      </Shell>
    );
  }
  if (me.blocked) {
    return (
      <Shell showHistory={showHistory}>
        {deskRow && <div className={skin.card}>{deskRow}</div>}
        <NoticeCard text={BLOCKED_TEXT} />
        {openRequests}
        <GiftLinks />
      </Shell>
    );
  }

  const total = me.balance ? pointsSummary(me.balance).total : 0;
  const pendingLine = pendingPointsBalanceLine(me.pendingPoints);
  const items = [...me.items].sort((a, b) => a.sortOrder - b.sortOrder);
  const firstActive = items.find((i) => i.status === 'ACTIVE');
  const progress = nextRewardProgress(rewardsQ.data);
  const methods = METHOD_ORDER.filter((m: WasteMethod) => {
    const flag = METHOD_FLAG[m];
    return cfg.waste[flag] && me.laneFlags[flag] && (m === 'DROP_OFF' || !me.shipLockedAt);
  });
  const impact = impactLine(me.impactGrams);
  const giftNames = rewardsQ.data?.rewards.slice(0, 2).map((r) => r.name).join(', ');

  // Máy tính (từ lg): hai cột cân đối chia theo thứ tự DOM của Mini (thẻ điểm, khối Cách đổi và yêu cầu đang xử lý bên trái; món nhận và lối vào kho quà bên phải).
  // Dưới lg hai khung cột là `contents` nên các khối vẫn xếp một cột cách nhau 16px như trước.
  return (
    <Shell showHistory>
      <div data-testid="recycle-home-layout" className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
        <div data-recycle-col="main" className="contents lg:flex lg:flex-col lg:gap-4">
          {deskRow && <div className={skin.card}>{deskRow}</div>}
          <div className={`space-y-2 p-4 ${skin.card}`}>
            <p className="text-xs text-stone-600">Điểm Xanh của bạn</p>
            <p className="font-display text-3xl font-semibold tabular-nums text-stone-900">{formatPoints(total)}</p>
            {total > 0 && <p className="text-sm text-stone-700">{`Dùng như ${formatVnd(total * POINT_VALUE_VND)} khi mua sắm`}</p>}
            {pendingLine && <p className="text-xs tabular-nums text-stone-600">{pendingLine}</p>}
            {impact && (
              <div>
                <p className="text-sm text-stone-900">{impact}</p>
                <p className="text-xs text-stone-600">Ước tính theo khối lượng trung bình</p>
              </div>
            )}
            {progress && (
              <div>
                <ProgressBar value={progress.have} max={progress.cost} label={`Còn ${formatPoints(progress.missing)} tới ${progress.rewardName}`} />
                {firstActive && (
                  <p className="mt-1 text-xs text-stone-600">{`tương đương khoảng ${equivalentUnits(progress.missing, firstActive)} ${firstActive.name.toLowerCase()}`}</p>
                )}
              </div>
            )}
          </div>

          {methods.length > 0 && (
            <HowTo methods={methods} items={items} laneLimits={me.laneLimits}>
              {lastDone ? (
                <RepeatWasteCard request={lastDone} methodLabel={METHOD_LABELS[lastDone.method]} items={me.items} methods={methods} newHref="/doi-rac/tao" />
              ) : (
                <Link href="/doi-rac/tao" className={`${ui.btnPrimary} w-full sm:w-auto`}>
                  Đổi rác ngay
                </Link>
              )}
            </HowTo>
          )}

          {recentBlock}

          {openRequestsStacked}
        </div>

        <div data-recycle-col="side" className="contents lg:flex lg:flex-col lg:gap-4">
          <ItemList items={items} />

          <GiftLinks giftNames={giftNames}>{methods.length === 0 && <RecycleLinkRow href={RULES_HREF} title="Thể lệ chương trình" />}</GiftLinks>
        </div>
      </div>
    </Shell>
  );
}
