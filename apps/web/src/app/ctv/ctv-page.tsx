'use client';

import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { BackAwareLink } from '@/components/back-aware-link';
import { ORDERING_PAUSED_CTA } from '@tubutree/app-core/commerce/ordering-pause';
import { ConsultSheet, useOrderingPaused } from '@/components/ordering-pause';
import dynamic from 'next/dynamic';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgePercent, ChevronRight, GraduationCap, Handshake, Landmark, Link2, QrCode, Receipt, Store, TrendingUp } from 'lucide-react';
import { OTP_ONLY_ROLE_TEXT, createAffiliateLink, registerAffiliate, type AffiliatePayout, type Commission } from '@tubutree/app-core/api/affiliate';
import {
  affiliateCommissionsQuery,
  affiliateDashboardQuery,
  affiliateLinksQuery,
  affiliateCtvTiersQuery,
  affiliateMeQuery,
  affiliateMilestonesQuery,
  affiliatePayoutsQuery,
  affiliateProductBreakdownQuery,
  affiliateStorefrontAnalyticsQuery,
  affiliateTaxStatementQuery,
} from '@tubutree/app-core/queries/affiliate';
import { academyCoursesQuery } from '@tubutree/app-core/queries/academy';
import { meQuery } from '@tubutree/app-core/queries/account';
import { walletQuery } from '@tubutree/app-core/queries/wallet';
import { affiliateNextCursor, commissionPendingNote, CTV_TAB_KEYS, CTV_TABS, ctvHeadline, ctvHeroAmount, hasFirstOrder, heroShowsWalletBalance, isAutoWalletTransfer, isTransferRefreshing, lockTransferUntil, needsTaxIdForAutoTransfer, subscribeTransferRefreshing, transferBlockedText, transferHeroNote } from '@tubutree/app-core/ctv-dashboard';
import { useAuthPhase } from '@/lib/auth-phase';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { coreHttp } from '@/lib/core-http';
import { isWebRouteReady } from '@/lib/route-map';
import { SITE_URL } from '@/lib/site';
import { pickerQuery } from '@tubutree/app-core/queries/storefront';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { featuredAffiliateProducts } from '@tubutree/app-core/commerce/affiliate-share';
import { affiliateLinkCaption, affiliateLinkPath, affiliateLinkPoster, affiliateLinkTitle, commissionStatusNote, LINK_BUILDER_COPY, payoutDateNote, LINK_POSTER_COPY } from '@tubutree/app-core/commerce/affiliate-deep-link';
import { ctvShareMetrics } from '@tubutree/app-core/commerce/ctv-share-card';
import { welcomeOfferOf } from '@tubutree/app-core/commerce/share-offer';
import { ReferralShareCard } from '@/components/affiliate/referral-share-card';
import type { PosterInput } from '@tubutree/app-core/commerce/share-poster-link';
import { LinkBuilderSheet, type LinkBuilderTarget } from '@/components/affiliate/link-builder-sheet';
import { AffiliateFeaturedProducts } from '@/components/affiliate/featured-products';
import { invalidateBalances } from '@/lib/balances';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { ui } from '@/lib/guest-ui';
import { phoneCaption, phoneFlatCard, phoneSecondary } from '@/lib/phone-ui';
import { SessionUnavailable } from '@/components/login-required';
import { Badge } from '@/components/ui/badge';
import { Sheet } from '@/components/ui/sheet';
import { SegmentedTabs, useTabParam } from '@/components/ui/segmented-tabs';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/mini/empty-state';
import { CtvDashboardSkeleton } from '@/components/affiliate/ctv-skeleton';
import { CtvGuestLanding } from '@/components/affiliate/ctv-guest-landing';
import { GUEST_ONLY_WHILE_RESTORING, RESTORING_ONLY } from '@/lib/restoring-swap';
import { useHydrated } from '@/lib/use-hydrated';
import { LoadMore } from '@/components/affiliate/load-more';
import { CtvShortcuts, type CtvShortcut } from '@/components/affiliate/ctv-shortcuts';
import { MilestoneRewards } from '@/components/affiliate/milestone-rewards';
import { CtvLeaderboardPanel } from '@/components/affiliate/ctv-leaderboard';
import { TierCard } from '@/components/affiliate/tier-card';
import {
  COMMISSION_META,
  COMMISSION_ORDER_STATUS,
  CTV_TERMS,
  PAYOUT_METHOD,
  PAYOUT_META,
  WITHDRAWING_META,
} from '@/components/affiliate/ctv-copy';
import { GuestMemberBackLink } from '@/components/back-link';
import { PartnerSwitchLine } from '@/components/ui/partner-switch-line';
import { PageHeader } from '@/components/ui/page-header';
import { PAGE_NARROW, PAGE_WIDE } from '@/lib/page-frame';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { needsPhoneForPlay } from '@/lib/play-account';
import { settleWithin } from '@/lib/settle-within';

const TITLE = 'Cộng tác viên';

const errText = loadErrorText;
const actErrText = actionErrorText;


async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const GUEST_BACK = { href: '/', label: '← Trang chủ' } as const;
const MEMBER_BACK = { href: '/tai-khoan', label: '← Tài khoản' } as const;

/** `restoring`: màn khách chưa hydrate (HTML máy chủ); máy còn cờ phiên thì link lùi đã là của người đăng nhập (`GuestMemberBackLink`). */
function Shell({
  children,
  narrow = false,
  guest = false,
  restoring = false,
}: {
  children: ReactNode;
  narrow?: boolean;
  guest?: boolean;
  restoring?: boolean;
}) {
  const backHref = guest ? GUEST_BACK.href : MEMBER_BACK.href;
  return (
    <main className={`${narrow ? PAGE_NARROW : PAGE_WIDE} py-6 tabular-nums`}>
      <GuestMemberBackLink guest={GUEST_BACK} member={MEMBER_BACK} phase={guest ? (restoring ? 'restoring' : 'guest') : 'member'} />
      <PageHeader title={TITLE} parentHref={backHref} className="md:mt-1" />
      <div className="mt-4">{children}</div>
      <PartnerSwitchLine to="dealer" />
    </main>
  );
}

// Bảng chia sẻ chỉ cần khi bấm Chia sẻ: tách khỏi lượt tải đầu để First Load của trang không tăng.
const CtvOrderSheet = dynamic(() => import('@/components/affiliate/ctv-order-sheet').then((m) => m.CtvOrderSheet), { ssr: false });
const TransferSheet = dynamic(() => import('@/components/affiliate/transfer-sheet').then((m) => m.TransferSheet), { ssr: false });
const StorefrontShareSheet = dynamic(() => import('@/components/affiliate/storefront-share').then((m) => m.StorefrontShareSheet), { ssr: false });
const NeedZaloCard = dynamic(() => import('@/components/event-wheel/need-zalo-card').then((m) => m.NeedZaloCard), { ssr: false });
const LinkPosterSheet = dynamic(() => import('@/components/affiliate/storefront-share').then((m) => m.LinkPosterSheet), { ssr: false });

/**
 * `guestLanding`: màn khách do `page.tsx` dựng ở máy chủ (trong `PrebuiltGuest`, lượt vẽ đầu là 'guest'). Máy còn cờ phiên (`data-restoring` trên
 * <html>, đặt trước khi vẽ) thì CSS giấu màn khách và hiện khung chờ cho tới khi hydrate biết pha thật (sau hydrate pha quyết định, ô khung chờ bỏ), nên CTV đã đăng nhập không thấy màn khách chớp qua.
 */
export default function CtvPage({ guestLanding }: { guestLanding?: ReactNode }) {
  const phase = useAuthPhase();
  const hydrated = useHydrated();
  const meQ = useQuery({ ...affiliateMeQuery(coreHttp), enabled: phase === 'authenticated' });

  // Một <Shell> cho mọi pha: hồ sơ CTV về (khung chờ → bảng CTV hay màn đăng ký) chỉ đổi phần thân, nên link lùi hay thanh chương trình đang giữ
  // focus bàn phím không bị gỡ khỏi cây và focus không rơi về <body>.
  let narrow = false;
  let body: ReactNode;
  if (phase === 'loading') body = <CtvDashboardSkeleton />;
  else if (phase === 'unavailable') body = <SessionUnavailable />;
  else if (phase === 'guest') {
    body = (
      <>
        <div className={hydrated ? undefined : GUEST_ONLY_WHILE_RESTORING}>{guestLanding ?? <CtvGuestLanding />}</div>
        {!hydrated && (
          <div className={RESTORING_ONLY} aria-hidden="true">
            <CtvDashboardSkeleton />
          </div>
        )}
      </>
    );
  } else if (meQ.isLoading) body = <CtvDashboardSkeleton />;
  else if (meQ.isError && !meQ.data) body = <ErrorState message={errText(meQ.error)} onRetry={() => meQ.refetch()} />;
  else if (meQ.data?.isAffiliate) body = <Dashboard />;
  // Đại lý/nhân viên không đăng ký CTV một chạm được (API từ chối): đưa form đăng ký là ngõ cụt.
  else if (meQ.data?.canRegister === false) body = <CannotRegister otpOnly={meQ.data.registerBlockedReason === 'OTP_ONLY'} />;
  else {
    narrow = true;
    body = <RegisterGate />;
  }

  return (
    <Shell narrow={narrow} guest={phase === 'guest'} restoring={phase === 'guest' && !hydrated}>
      {body}
    </Shell>
  );
}

function CannotRegister({ otpOnly }: { otpOnly: boolean }) {
  return (
    <div className="rounded-card border border-stone-200 bg-stone-0 p-8 text-center shadow-card">
      <h2 className="font-display text-base font-semibold text-stone-900">Tài khoản này không đăng ký CTV được</h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-stone-600">
        {otpOnly ? OTP_ONLY_ROLE_TEXT : 'Màn hoa hồng CTV hiện khi tài khoản đã có gian hàng CTV hoặc đã có hoa hồng.'}
      </p>
      <Link href="/tai-khoan" className={`${ui.btnPrimary} mt-4`}>
        Về Hồ sơ
      </Link>
    </div>
  );
}

function RegisterGate() {
  const qc = useQueryClient();
  // Tài khoản Email chưa nối Zalo bị API từ chối đăng ký: đưa nút nối Zalo thay cho form gửi đi chỉ nhận lỗi.
  const profile = useQuery(meQuery(coreHttp)).data;
  const needsZalo = !!profile?.zaloId?.startsWith('email_') && needsPhoneForPlay(profile);
  const [agreed, setAgreed] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  // `disabled={isPending}` chỉ có hiệu lực sau lần render kế: hai cú bấm trong cùng khung hình vẫn gọi mutate hai lần.
  const busy = useRef(false);

  const reg = useMutation({
    mutationFn: () => registerAffiliate(coreHttp, CTV_TERMS.version),
    onSuccess: () => {
      setNotice({ text: 'Chào mừng CTV Tubu Tree! 🎉', error: false });
      // Trả promise ra khỏi onSuccess: khoá giữ tới khi hồ sơ CTV mới về (tối đa 4 giây), nếu không nút bật lại trên dữ liệu cũ và gửi đăng ký lần hai.
      const refreshed = settleWithin(
        Promise.all([
          qc.invalidateQueries({ queryKey: affiliateMeQuery(coreHttp).queryKey }),
          // Vai trò vừa đổi: tải lại Học viện (lần tải trước khi còn là khách bị từ chối và không thử lại), và về đầu trang.
          qc.invalidateQueries({ queryKey: academyCoursesQuery(coreHttp).queryKey }),
        ]),
      );
      window.scrollTo({ top: 0 });
      return refreshed;
    },
    onError: (e) => setNotice({ text: actErrText(e), error: true }),
    onSettled: () => {
      busy.current = false;
    },
  });
  const submit = () => {
    if (busy.current || !agreed) return;
    busy.current = true;
    setNotice(null);
    reg.mutate();
  };

  const benefits = [
    { Icon: Store, text: 'Gian hàng riêng với đường dẫn mang tên bạn để gửi cho khách' },
    { Icon: BadgePercent, text: 'Hoa hồng theo từng sản phẩm + thưởng bậc doanh số tháng' },
    { Icon: Link2, text: 'Tạo link chia sẻ riêng, theo dõi lượt bấm & chuyển đổi' },
    { Icon: Landmark, text: 'Hoa hồng vào Ví Tubu 1:1, dùng trả tiền hàng' },
    { Icon: TrendingUp, text: 'Bảng hoa hồng cập nhật liên tục, minh bạch' },
  ];

  return (
    <div>
      <section className="rounded-card bg-gradient-to-br from-forest-600 to-forest-700 p-5 text-center text-stone-0 shadow-card">
        <div className="mx-auto mb-3.5 grid h-16 w-16 place-items-center rounded-full bg-forest-700">
          <Handshake className="h-8 w-8" aria-hidden="true" />
        </div>
        <h2 className="font-display text-xl font-semibold">Trở thành CTV Tubu</h2>
        <p className="mt-1.5 text-sm">Chia sẻ sản phẩm sống xanh bạn yêu thích — nhận hoa hồng cho mỗi đơn thành công.</p>
      </section>

      {/* Trước danh sách lợi ích: từ Zalo quay về, trang mở ở đầu nên lời báo phải nằm trong màn đầu. */}
      {needsZalo && <NeedZaloCard returnTo="/ctv" text="Cộng tác viên cần có tài khoản Zalo để nhận hoa hồng. Bạn nối Zalo một lần rồi đăng ký nhé." />}

      <ul className="mt-4 space-y-3">
        {benefits.map(({ Icon, text }) => (
          <li key={text} className={`${ui.card} ${phoneFlatCard} flex items-center gap-3 p-4`}>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-control bg-stone-100">
              <Icon className="h-5 w-5 text-forest-600" aria-hidden="true" />
            </span>
            <span className="text-sm text-stone-700">{text}</span>
          </li>
        ))}
      </ul>

      {!needsZalo && (
      <>
      <section aria-label={CTV_TERMS.heading} className={`${ui.card} ${phoneFlatCard} mt-4 p-4`}>
        <h2 className="text-sm font-semibold text-stone-900">{CTV_TERMS.heading}</h2>
        <ul className="mt-2 space-y-1.5 pl-[18px]">
          {CTV_TERMS.items.map((item) => (
            <li key={item} className="text-xs text-stone-700">
              {item}
            </li>
          ))}
        </ul>
        <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-2 text-sm text-stone-800">
          <input type="checkbox" checked={agreed} onChange={() => setAgreed((v) => !v)} className="mt-1 h-5 w-5 shrink-0 accent-forest-600" />
          <span>{CTV_TERMS.agree}</span>
        </label>
      </section>

      {/* Hai vùng luôn có mặt trong cây, chỉ đổi phần con: lỗi đọc ngay (alert), thành công đọc nhẹ (status). */}
      <div role="alert">{notice?.error && <p className="mt-3 text-sm text-danger-fg">{notice.text}</p>}</div>
      <div role="status" aria-live="polite">
        {notice && !notice.error && <p className="mt-3 text-sm font-medium text-success-fg">{notice.text}</p>}
      </div>
      <button
        type="button"
        onClick={submit}
        disabled={!agreed}
        aria-busy={reg.isPending || undefined}
        aria-disabled={reg.isPending || undefined}
        className={`${ui.btnPrimary} mt-4 w-full`}
      >
        {reg.isPending ? 'Đang đăng ký…' : 'Đăng ký miễn phí ngay'}
      </button>
      {!agreed && <p className="mt-1.5 text-center text-xs text-stone-600">{CTV_TERMS.mustAgree}</p>}
      </>
      )}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className={`${ui.card} ${phoneFlatCard} p-4`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className={ui.blockTitle}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function SectionSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton height={16} />
      <Skeleton height={16} width="60%" />
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-base font-semibold tabular-nums max-md:text-[length:var(--type-body-md-size)] max-md:leading-[var(--type-body-md-lh)]">{value}</div>
      <div className={`text-xs ${phoneCaption} max-md:opacity-80`}>{label}</div>
    </div>
  );
}

function PayoutRow({ p }: { p: AffiliatePayout }) {
  const m = PAYOUT_META[p.status];
  const dateNote = payoutDateNote(p, formatDate);
  return (
    <li className="border-b border-stone-200 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold tabular-nums text-stone-900">{formatVnd(p.amount)}</div>
          <div className="text-xs text-stone-600">
            {PAYOUT_METHOD[p.method]} · {formatDate(p.requestedAt)}
          </div>
        </div>
        <Badge tone={m.tone}>{m.label}</Badge>
      </div>
      {(p.taxWithheld > 0 || (p.taxRefunded ?? 0) > 0) && (
        <div className="text-xs text-stone-600">
          Hoa hồng {formatVnd(p.grossAmount ?? p.amount + p.taxWithheld)}
          {p.taxWithheld > 0 ? ` · đã khấu trừ thuế TNCN ${formatVnd(p.taxWithheld)}` : ''}
          {(p.taxRefunded ?? 0) > 0 ? ` · đã hoàn ${formatVnd(p.taxRefunded ?? 0)} thuế giữ dư vào Ví` : ''}
        </div>
      )}
      {p.status === 'REJECTED' && (
        <div className="text-xs text-danger-fg">
          Lý do: {p.rejectionReason ?? 'không ghi lý do'}. Hoa hồng đã trở lại mục Có thể chuyển vào Ví.
        </div>
      )}
      {dateNote && <div className="text-xs text-stone-600">{dateNote}</div>}
      {p.bankRef && <div className="text-xs text-stone-600">Mã giao dịch: {p.bankRef}</div>}
    </li>
  );
}

function CommissionRow({ c }: { c: Commission }) {
  const m = c.withdrawing ? WITHDRAWING_META : COMMISSION_META[c.status];
  const unlock = commissionStatusNote(c, formatDate);
  return (
    <li className="flex items-center justify-between gap-2 border-b border-stone-200 py-2">
      <div className="min-w-0">
        <div className="text-sm font-semibold tabular-nums text-forest-700">+{formatVnd(c.amount)}</div>
        <div className="text-xs text-stone-600">
          {c.orderCode ? `Đơn ${c.orderCode} · ` : 'Đơn '}
          {formatVnd(c.orderTotal)} · {formatDate(c.createdAt)}
        </div>
        {c.orderStatus && <div className="text-xs text-stone-600">{COMMISSION_ORDER_STATUS[c.orderStatus] ?? c.orderStatus}</div>}
        {unlock && <div className="text-xs text-stone-600">{unlock}</div>}
      </div>
      <Badge tone={m.tone}>{m.label}</Badge>
    </li>
  );
}

function Dashboard() {
  const qc = useQueryClient();
  const meQ = useQuery(affiliateMeQuery(coreHttp));
  const dashQ = useQuery(affiliateDashboardQuery(coreHttp));
  // Mỗi tab chỉ tải dữ liệu của tab đó: mở trang CTV không còn gọi cả 15 request.
  const [tab, setTab] = useTabParam(CTV_TAB_KEYS, 'overview');
  const linksQ = useQuery({ ...affiliateLinksQuery(coreHttp), enabled: tab === 'share' });
  const commQ = useInfiniteQuery({
    ...affiliateCommissionsQuery(coreHttp),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: affiliateNextCursor,
    enabled: tab === 'commission',
  });
  const payoutsQ = useInfiniteQuery({
    ...affiliatePayoutsQuery(coreHttp),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: affiliateNextCursor,
    enabled: tab === 'commission',
  });
  const commissions = commQ.data?.pages.flat() ?? [];
  const payouts = payoutsQ.data?.pages.flat() ?? [];
  const taxQ = useQuery({ ...affiliateTaxStatementQuery(coreHttp), enabled: tab === 'commission' });
  const sfQ = useQuery({ ...affiliateStorefrontAnalyticsQuery(coreHttp), enabled: tab === 'commission' });
  const pbQ = useQuery({ ...affiliateProductBreakdownQuery(coreHttp), enabled: tab === 'commission' });
  const tiersQ = useQuery({ ...affiliateCtvTiersQuery(coreHttp), enabled: tab === 'overview' });
  const milestonesQ = useQuery({ ...affiliateMilestonesQuery(coreHttp), enabled: tab === 'overview' });
  const walletQ = useQuery(walletQuery(coreHttp));
  // Lối vào Học viện chỉ hiện khi đã có khoá để học: vào mà thấy trống thì CTV mới tưởng sản phẩm chưa xong.
  const academyQ = useQuery({ ...academyCoursesQuery(coreHttp), retry: false });
  const hasCourses = (academyQ.data?.length ?? 0) > 0;
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const linkBusy = useRef(false);
  const [transferring, setTransferring] = useState(false);
  // Cờ ở app-core: nút khoá tới khi lần làm mới dashboard sau lúc chuyển xong đã về, để không mở form với số dư đã cũ.
  const transferRefreshing = useSyncExternalStore(subscribeTransferRefreshing, isTransferRefreshing, () => false);
  const [ctvOrdering, setCtvOrdering] = useState(false);
  const orderingPaused = useOrderingPaused();
  const [sharing, setSharing] = useState(false);

  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [poster, setPoster] = useState<PosterInput | null>(null);
  const createLink = useMutation({
    mutationFn: (t: LinkBuilderTarget) => createAffiliateLink(coreHttp, t.targetType, t.targetId),
    onSuccess: () => {
      setBuilderOpen(false);
      setNotice({ text: LINK_BUILDER_COPY.created, error: false });
      // Khoá giữ tới khi danh sách link mới về (tối đa 4 giây): bấm lần hai khi danh sách còn cũ là tạo thêm một link nữa.
      return settleWithin(qc.invalidateQueries({ queryKey: affiliateLinksQuery(coreHttp).queryKey }));
    },
    // Lời lỗi hiện ngay trong bộ tạo link (sheet đang mở che lời báo đầu trang).
    onError: (e) => {
      setBuilderError(actErrText(e));
      // Giữ khoá tới khi danh sách link mới về (tối đa 4 giây); lỗi mạng, 401, 403, 5xx nhả ngay.
      return serverRejectedState(e) ? settleWithin(qc.invalidateQueries({ queryKey: affiliateLinksQuery(coreHttp).queryKey })) : undefined;
    },
    onSettled: () => {
      linkBusy.current = false;
    },
  });
  const makeLink = (t: LinkBuilderTarget) => {
    if (linkBusy.current) return;
    linkBusy.current = true;
    setNotice(null);
    setBuilderError(null);
    createLink.mutate(t);
  };
  const openBuilder = () => {
    setBuilderError(null);
    setBuilderOpen(true);
  };

  const d = dashQ.data;
  const me = meQ.data;
  const referral = me?.referralCode ?? '';
  const featuredQ = useQuery({ ...pickerQuery(coreHttp, ''), queryKey: ['affiliate-featured-products'], enabled: tab === 'share' && referral !== '', staleTime: 60_000 });
  const featured = useMemo(
    () => (featuredQ.data ? featuredAffiliateProducts(featuredQ.data, { baseUrl: SITE_URL, affiliateCode: referral }) : null),
    [featuredQ.data, referral],
  );

  const head = ctvHeadline(d);
  const autoTransfer = isAutoWalletTransfer(d?.autoWalletTransfer);
  const cfgQ = useQuery({ ...publicConfigQuery(coreHttp), staleTime: 5 * 60_000 });
  const needsTaxId = needsTaxIdForAutoTransfer(head.big, cfgQ.data?.affiliatePitWithhold, me?.personalTaxId, d?.withdrawTaxPreview);
  const hero = ctvHeroAmount(head.big, autoTransfer, walletQ.data?.walletBalance, walletQ.isLoading);
  const firstSteps: Array<{ key: string; label: string; Icon: typeof Link2; onPress?: () => void; href?: string }> = [
    { key: 'share', label: 'Chia sẻ mã giới thiệu', Icon: Link2, onPress: () => setSharing(true) },
    ...(me?.canOpenStorefront !== false && isWebRouteReady('/ctv/gian-hang')
      ? [{ key: 'store', label: 'Mở gian hàng của bạn', Icon: Store, href: '/ctv/gian-hang' }]
      : []),
    ...(hasCourses && isWebRouteReady('/hoc-vien') ? [{ key: 'learn', label: 'Học khoá đầu tiên', Icon: GraduationCap, href: '/hoc-vien' }] : []),
  ];
  const copy = async (text: string, okText: string, failText: string) => {
    const ok = await copyToClipboard(text);
    setNotice({ text: ok ? okText : failText, error: !ok });
  };

  // Đại lý không có lối tắt Lên đơn hộ (API từ chối) và chỉ có Gian hàng khi còn gian hàng CTV (trình dựng trả 400 nếu không);
  // link Gian hàng chỉ hiện khi trang web của nó đã làm xong.
  const shortcuts: CtvShortcut[] = [
    { key: 'share', label: 'Chia sẻ', ariaLabel: 'Chia sẻ link và mã giới thiệu', icon: Link2, onPress: () => setSharing(true) },
    ...(me?.canOpenStorefront !== false && isWebRouteReady('/ctv/gian-hang')
      ? [{ key: 'store', label: 'Gian hàng', ariaLabel: 'Gian hàng của tôi', icon: Store, href: '/ctv/gian-hang' }]
      : []),
    ...(me?.canOrderForCustomer !== false
      ? [{ key: 'order', label: orderingPaused ? ORDERING_PAUSED_CTA : 'Lên đơn hộ', ariaLabel: orderingPaused ? ORDERING_PAUSED_CTA : 'Lên đơn hộ khách', icon: Receipt, onPress: () => setCtvOrdering(true) }]
      : []),
  ];

  const heroReady = !dashQ.isError && !dashQ.isLoading && !hero.waiting;
  // Cuối thẻ hoa hồng; thẻ chưa có số (đang tải, lỗi) thì đứng riêng để vẫn sang Ví và bấm chuyển được.
  const walletRow = (onHero: boolean) => (
    <div className={`flex items-center justify-between gap-2 ${onHero ? 'mt-3' : `${ui.card} ${phoneFlatCard} px-4 py-2`}`}>
      <Link href="/tai-khoan/vi-tubu" className={`flex min-h-11 items-center gap-1 text-sm ${onHero ? 'text-stone-0' : 'text-stone-900'}`}>
        <span>
          {heroShowsWalletBalance(hero) ? (
            <b>Xem Ví Tubu</b>
          ) : (
            <>
              Số dư Ví: <b className="tabular-nums">{walletQ.data ? formatVnd(walletQ.data.walletBalance) : '—'}</b>
            </>
          )}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
      </Link>
      {/* Bấm được cả khi chưa có số dư: nút mờ không nói lý do làm CTV tưởng bị chặn, sheet giải thích khi nào tiền vào Ví. Chỉ mờ ngay sau khi vừa chuyển. */}
      <button
        type="button"
        aria-label="Chuyển vào Ví Tubu"
        disabled={transferRefreshing}
        onClick={() => setTransferring(true)}
        className={`min-h-11 shrink-0 rounded-control px-3 text-sm font-semibold disabled:opacity-60 ${onHero ? 'bg-stone-0 text-forest-700' : 'bg-forest-50 text-forest-700'}`}
      >
        Chuyển vào Ví
      </button>
    </div>
  );

  const transferDone = (message: string) => {
    setTransferring(false);
    setNotice({ text: message, error: false });
    for (const q of [affiliateCommissionsQuery, affiliatePayoutsQuery, affiliateTaxStatementQuery, affiliateMeQuery]) {
      void qc.invalidateQueries({ queryKey: q(coreHttp).queryKey });
    }
    // Chuyển vào Ví Tubu cộng thẳng vào ví: số dư đang cache ở trang Ví đã cũ. Dashboard làm mới SAU Ví: về trước thì
    // số to đã đổi sang số dư Ví cũ rồi mới nhảy lần nữa.
    void lockTransferUntil(async () => {
      await invalidateBalances(qc);
      await qc.invalidateQueries({ queryKey: affiliateDashboardQuery(coreHttp).queryKey, refetchType: 'all' });
    });
  };

  const captions = [
    `Mình đang dùng sản phẩm sống xanh của Tubu Tree, ưng lắm! Mua qua mã ${referral} nhé 🌿`,
    `Sống xanh an lành cùng Tubu Tree 🌱 Nhập mã ${referral} khi mua để ủng hộ mình nha!`,
    `Đồ thiên nhiên, lành cho da & nhẹ với đất. Săn deal Tubu Tree với mã ${referral} 💚`,
  ];

  return (
    <>
      <div role="alert">{notice?.error && <p className="mb-3 text-sm text-danger-fg">{notice.text}</p>}</div>
      <div role="status" aria-live="polite">
        {notice && !notice.error && <p className="mb-3 text-sm font-medium text-success-fg">{notice.text}</p>}
      </div>
      {/* Khối nội dung bám mép trái khung PAGE_WIDE cùng trục với tiêu đề, không canh giữa. Từ lg hai cột (số liệu và lối tắt bên trái, các mục bên phải);
          thứ tự DOM giữ nguyên (thẻ hoa hồng → lối tắt → Ví → các mục) nên thứ tự Tab khớp thứ tự nhìn, dưới lg xếp một cột đúng như Mini App. */}
      <div className="space-y-3 md:max-w-2xl md:space-y-4 lg:grid lg:max-w-none lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start lg:gap-x-6 lg:space-y-0">
      <div className="space-y-4 max-md:space-y-3 max-md:[&>:first-child]:mb-4 lg:col-start-1">
        {/* Một khung cho mọi trạng thái: dòng Ví giữ nguyên nút (và focus) khi số liệu về. */}
        <section
          aria-label={heroReady ? (heroShowsWalletBalance(hero) ? hero.label : 'Hoa hồng có thể chuyển vào Ví') : undefined}
          data-surface={heroReady ? 'inverse' : undefined}
          className={heroReady ? 'rounded-card bg-gradient-to-br from-forest-600 to-forest-700 p-5 text-stone-0 shadow-card' : 'space-y-3'}
        >
        {dashQ.isError ? (
          // Không đưa "0đ" khi lỗi tải: CTV sẽ tưởng mình chưa có hoa hồng.
          <ErrorState message={errText(dashQ.error)} onRetry={() => dashQ.refetch()} />
        ) : dashQ.isLoading || hero.waiting ? (
          <div role="status" aria-label="Đang tải hoa hồng">
            <Skeleton height={204} />
          </div>
        ) : (
          <>
            {/* Số to là tiền dùng được ngay; hoa hồng đang chờ và số tạm tính tháng là dòng phụ. */}
            {/* Huy hiệu hạng đứng trước nhãn trong cây DOM (số to vẫn liền sau nhãn) nhưng hiện bên phải nhờ row-reverse. */}
            <div className="flex flex-row-reverse flex-wrap items-center justify-between gap-x-2 gap-y-1">
              {d?.tier?.name && (
                <span data-testid="ctv-hero-tier">
                  <Badge tone="neutral" size="sm">
                    {fillCopy('shop.tierBadge', { name: d.tier.name })}
                  </Badge>
                </span>
              )}
              <div className="text-sm max-md:leading-[var(--type-body-sm-lh)] max-md:opacity-[0.85]">{hero.label}</div>
            </div>
            <div className="mt-1 font-display text-3xl font-semibold tabular-nums max-md:text-[length:var(--type-display-lg-size)] max-md:leading-10">{formatVnd(hero.amount)}</div>
            <div className={`mt-1 text-xs ${phoneCaption} max-md:opacity-90`}>Đang chờ: {formatVnd(head.pending)}{tab === 'overview' && ` · ${commissionPendingNote(autoTransfer)}`}</div>
            {head.big > 0 && transferHeroNote(autoTransfer, needsTaxId) && <div className={`mt-1 text-xs ${phoneCaption} max-md:opacity-90`}>{transferHeroNote(autoTransfer, needsTaxId)}</div>}
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              <MiniStat label="Tạm tính tháng này" value={formatVnd(head.monthEstimate)} />
              <MiniStat label="Lượt bấm" value={String(d?.totalClicks ?? 0)} />
              <MiniStat label="Chuyển đổi" value={String(d?.totalConversions ?? 0)} />
            </div>
          </>
        )}
        {walletRow(heroReady)}
        </section>

        <CtvShortcuts items={shortcuts} />
        {(d?.withdrawingCommission ?? 0) > 0 && (
          <p className="text-xs text-stone-700">
            Còn {formatVnd(d!.withdrawingCommission!)} nằm trong lệnh rút ngân hàng cũ, đang chờ Tubu Tree xử lý.
          </p>
        )}

      </div>

      <div className="space-y-3 md:space-y-4 lg:col-start-2">
        <SegmentedTabs items={[...CTV_TABS]} value={tab} onChange={setTab} label="Mục của trang cộng tác viên" />

        {tab === 'overview' && (
          <>
            {d && !hasFirstOrder(d) && (
              <section aria-label="Việc đầu tiên" className={`${ui.card} ${phoneFlatCard} p-4`}>
                <h2 className={ui.blockTitle}>Việc đầu tiên</h2>
                <p className={`mb-1 mt-0.5 text-xs text-stone-700 ${phoneCaption}`}>Làm lần lượt để có đơn đầu tiên. Thẻ này tự ẩn khi bạn có đơn.</p>
                <ul>
                  {firstSteps.map((step, i) => {
                    const cls = 'flex min-h-12 w-full items-center gap-2.5 border-t border-stone-200 py-2 text-left';
                    const inner = (
                      <>
                        <step.Icon className="h-5 w-5 text-forest-600" aria-hidden="true" />
                        <span className="flex-1 text-sm font-semibold text-stone-900">
                          {i + 1}. {step.label}
                        </span>
                        <ChevronRight className="h-4 w-4 text-stone-500" aria-hidden="true" />
                      </>
                    );
                    return (
                      <li key={step.key}>
                        {step.href ? (
                          <BackAwareLink href={step.href} className={cls}>
                            {inner}
                          </BackAwareLink>
                        ) : (
                          <button type="button" onClick={step.onPress} className={cls}>
                            {inner}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          {d?.tier && <TierCard dash={d} tiers={tiersQ.data} />}

          {milestonesQ.isError ? (
            <div className={`${ui.card} ${phoneFlatCard} p-4`}>
              <ErrorState variant="inline" message={errText(milestonesQ.error)} onRetry={() => milestonesQ.refetch()} />
            </div>
          ) : milestonesQ.isLoading ? (
            <div className={`${ui.card} ${phoneFlatCard} p-4`}>
              <SectionSkeleton />
            </div>
          ) : milestonesQ.data ? (
            <MilestoneRewards data={milestonesQ.data} />
          ) : null}

          {hasCourses && isWebRouteReady('/hoc-vien') && (
            <div>
              <BackAwareLink href="/hoc-vien" className={`${ui.btnSecondary} ${phoneSecondary} w-full gap-2`}>
                <GraduationCap className="h-5 w-5" aria-hidden="true" />
                Học viện CTV
              </BackAwareLink>
              <p className="mt-1 text-center text-xs text-stone-600 max-md:text-[length:var(--type-caption-size)] max-md:text-[var(--color-text-tertiary)]">Khoá học đào tạo dành cho CTV</p>
            </div>
          )}

          </>
        )}

        {tab === 'rank' && <CtvLeaderboardPanel />}

        {tab === 'share' && (
          <>
          <Section title="Mã giới thiệu của bạn">
            <ReferralShareCard
              code={referral}
              offer={welcomeOfferOf(cfgQ.data)}
              caption={captions[0] ?? ''}
              title="Tubu Tree — Sống xanh An Lành"
              metrics={d ? ctvShareMetrics(d) : null}
              metricsLoading={dashQ.isLoading}
              onNote={(text, error) => setNotice({ text, error })}
            />
            <div className="mb-1.5 mt-3 text-xs font-semibold text-stone-900">Lời đăng gợi ý (chạm để sao chép)</div>
            <ul className="space-y-1.5">
              {captions.map((cap) => (
                <li key={cap}>
                  <button
                    type="button"
                    onClick={() => void copy(cap, 'Đã sao chép lời đăng', 'Không sao chép được — hãy chọn và chép thủ công.')}
                    className="min-h-11 w-full rounded-control bg-stone-50 p-2 text-left text-xs text-stone-700 hover:bg-stone-100"
                  >
                    {cap}
                  </button>
                </li>
              ))}
            </ul>
          </Section>
          <section data-testid="ctv-featured-card" className={`${ui.card} ${phoneFlatCard} p-4`}>
            <AffiliateFeaturedProducts products={featured} error={featuredQ.isError} onRetry={() => featuredQ.refetch()} />
          </section>
          <Section
            title="Link chia sẻ"
            action={
              <button type="button" onClick={openBuilder} aria-haspopup="dialog" className={ui.btnText}>
                + Tạo link
              </button>
            }
          >
            {linksQ.isError ? (
              <ErrorState variant="inline" message={errText(linksQ.error)} onRetry={() => linksQ.refetch()} />
            ) : linksQ.data && linksQ.data.length > 0 ? (
              <ul>
                {linksQ.data.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-2 border-b border-stone-200 py-2">
                    <div className="min-w-0">
                      <div className="line-clamp-2 break-words text-sm font-semibold text-stone-900">{affiliateLinkTitle(l)}</div>
                      <div className="text-xs tabular-nums text-stone-600">{affiliateLinkCaption(l)}</div>
                    </div>
                    <div className="flex flex-none items-center">
                      <button
                        type="button"
                        aria-label={LINK_POSTER_COPY.open}
                        aria-haspopup="dialog"
                        onClick={() => setPoster(affiliateLinkPoster(l, referral))}
                        className={ui.btnText}
                      >
                        <QrCode className="mr-1 h-4 w-4" aria-hidden="true" />
                        QR
                      </button>
                      <button
                        type="button"
                        onClick={() => void copy(`${SITE_URL}${affiliateLinkPath(l, referral, 'web')}`, LINK_BUILDER_COPY.copied, LINK_BUILDER_COPY.copyFail)}
                        className={ui.btnText}
                      >
                        {LINK_BUILDER_COPY.copy}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : linksQ.isLoading ? (
              <SectionSkeleton />
            ) : (
              <EmptyState variant="inline" art="leaf" heading="Chưa có link" body="Tạo link đầu tiên để bắt đầu chia sẻ." />
            )}
          </Section>
          <LinkBuilderSheet open={builderOpen} onClose={() => setBuilderOpen(false)} busy={createLink.isPending} error={builderError} onCreate={makeLink} />
          <LinkPosterSheet input={poster} title={LINK_POSTER_COPY.title} onClose={() => setPoster(null)} />

          </>
        )}

        {tab === 'commission' && (
          <>
          <Section title="Lịch sử hoa hồng">
            {commQ.isError && commissions.length === 0 ? (
              // Tránh "Chưa có hoa hồng" khi thực tế là API lỗi.
              <ErrorState variant="inline" message={errText(commQ.error)} onRetry={() => commQ.refetch()} />
            ) : commissions.length > 0 ? (
              <>
                <ul>
                  {commissions.map((c) => (
                    <CommissionRow key={c.id} c={c} />
                  ))}
                </ul>
                <LoadMore q={commQ} />
              </>
            ) : commQ.isLoading ? (
              <SectionSkeleton />
            ) : (
              <EmptyState variant="inline" art="sprout" heading="Chưa có hoa hồng" body="Chia sẻ link để nhận hoa hồng từ đơn của bạn bè." />
            )}
          </Section>

          <Section title="Lịch sử chuyển vào Ví">
            {taxQ.data && taxQ.data.totals.taxWithheld > 0 && (
              <div className="mb-2">
                <div className="text-sm text-stone-900">
                  Năm {taxQ.data.year}: thu nhập hoa hồng {formatVnd(taxQ.data.totals.grossAmount)} · đã khấu trừ thuế TNCN{' '}
                  {formatVnd(taxQ.data.totals.taxWithheld)}
                </div>
                <div className="text-xs text-stone-600">
                  Cần chứng từ khấu trừ thuế TNCN để quyết toán thuế? Liên hệ CSKH Tubu Tree, kế toán cấp theo bảng kê năm này.
                </div>
              </div>
            )}
            {payoutsQ.isError && payouts.length === 0 ? (
              <ErrorState variant="inline" message={errText(payoutsQ.error)} onRetry={() => payoutsQ.refetch()} />
            ) : payouts.length > 0 ? (
              <>
                <ul>
                  {payouts.map((p) => (
                    <PayoutRow key={p.id} p={p} />
                  ))}
                </ul>
                <LoadMore q={payoutsQ} />
              </>
            ) : payoutsQ.isLoading ? (
              <SectionSkeleton />
            ) : (
              <p className="text-sm text-stone-600">Chưa có lần chuyển nào.</p>
            )}
          </Section>

          <Section title="Theo gian hàng">
            {sfQ.isError ? (
              <ErrorState variant="inline" message={errText(sfQ.error)} onRetry={() => sfQ.refetch()} />
            ) : sfQ.data && sfQ.data.storefronts.length > 0 ? (
              <ul>
                {sfQ.data.storefronts.map((sf) => (
                  <li key={sf.slug} className="flex items-center justify-between gap-2 border-b border-stone-200 py-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-stone-900">{sf.title ?? sf.slug}</div>
                      <div className="text-xs text-stone-600">
                        {sf.orders} đơn · DS {formatVnd(sf.revenue)}
                      </div>
                    </div>
                    <span className="text-sm font-semibold tabular-nums text-forest-700">+{formatVnd(sf.commission)}</span>
                  </li>
                ))}
              </ul>
            ) : sfQ.isLoading ? (
              <SectionSkeleton />
            ) : (
              <EmptyState variant="inline" art="box" heading="Chưa có đơn từ gian hàng nào" body="Chia sẻ link gian hàng để nhận hoa hồng." />
            )}
          </Section>

          <Section title="Theo sản phẩm">
            {pbQ.isError ? (
              <ErrorState variant="inline" message={errText(pbQ.error)} onRetry={() => pbQ.refetch()} />
            ) : pbQ.data && pbQ.data.length > 0 ? (
              <ul>
                {pbQ.data.slice(0, 10).map((p, i) => (
                  <li key={`${p.productName}:${i}`} className="flex items-center justify-between gap-2 border-b border-stone-200 py-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-stone-900">{p.productName}</div>
                      <div className="text-xs text-stone-600">{p.orders} đơn</div>
                    </div>
                    <span className="text-sm font-semibold tabular-nums text-forest-700">+{formatVnd(p.commission)}</span>
                  </li>
                ))}
              </ul>
            ) : pbQ.isLoading ? (
              <SectionSkeleton />
            ) : (
              <EmptyState variant="inline" art="basket" heading="Chưa có hoa hồng theo sản phẩm" body="Chia sẻ link sản phẩm để bắt đầu." />
            )}
          </Section>
          </>
        )}
      </div>
      </div>
      {orderingPaused ? (
        <ConsultSheet open={ctvOrdering} onClose={() => setCtvOrdering(false)} />
      ) : (
        <CtvOrderSheet open={ctvOrdering} onClose={() => setCtvOrdering(false)} />
      )}
      <StorefrontShareSheet
        open={sharing}
        onClose={() => setSharing(false)}
        home
        title="Tubu Tree — Sống xanh An Lành"
        heading="Chia sẻ mã giới thiệu"
        referralCode={referral}
        captions={captions}
      />
      <Sheet open={transferring && !dashQ.isError && head.big <= 0} onClose={() => setTransferring(false)} title="Chuyển hoa hồng vào Ví">
        {dashQ.isLoading ? (
          // Chưa có số liệu: đừng nói "Đang chờ: 0đ" rồi đổi sang form khi dữ liệu về.
          <div className="space-y-2" aria-busy="true">
            <Skeleton height={16} />
            <Skeleton height={16} width="60%" />
          </div>
        ) : (
          <>
            <p className="text-sm text-stone-800">{transferBlockedText(formatVnd(head.pending), autoTransfer)}</p>
            <button type="button" onClick={() => setTransferring(false)} className={`${ui.btnSecondary} mt-4 w-full`}>
              Đã hiểu
            </button>
          </>
        )}
      </Sheet>
      <TransferSheet
        open={transferring && (dashQ.isError || head.big > 0)}
        onClose={() => setTransferring(false)}
        max={d?.withdrawableCommission ?? 0}
        knownMax={!dashQ.isError}
        taxIdOnFile={me?.personalTaxId ?? null}
        taxPreview={d?.withdrawTaxPreview}
        onDone={transferDone}
      />
    </>
  );
}
