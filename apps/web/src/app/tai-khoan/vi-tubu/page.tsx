'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { loadMoreFailed } from '@tubutree/app-core/client-copy';
import { useInfiniteQuery, useQuery, type InfiniteData, type UseInfiniteQueryResult } from '@tanstack/react-query';
import type { WalletTxnPage as CoreWalletTxnPage } from '@tubutree/app-core/api/wallet';
import { walletCopy } from '@tubutree/app-core/account-copy';
import { CheckCircle2, ChevronRight, Clock, History, Leaf, ShoppingBag, Wallet, type LucideIcon } from 'lucide-react';
import { loyaltyQuery } from '@tubutree/app-core/queries/loyalty';
import { walletQuery, walletTransactionsQuery } from '@tubutree/app-core/queries/wallet';
import { CASHBACK_ENABLED } from '@tubutree/app-core/features';
import { formatWalletTxTime, walletNegativeNote, walletTxLabel } from '@tubutree/app-core/wallet-rules';
import { COMMISSION_PENDING_LABEL, COMMISSION_PENDING_NOTE } from '@tubutree/app-core/ctv-dashboard';
import { uniqueById } from '@tubutree/app-core/unique-by-id';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase } from '@/lib/auth-phase';
import { isWebRouteReady } from '@/lib/route-map';
import { coreHttp } from '@/lib/core-http';
import { FIRST_PAGE, nextPageParam } from '@/lib/keyset-paging';
import { formatCount, pointsSummary } from '@/lib/checkout-points';
import { formatVnd } from '@/lib/format-vnd';
import { ui } from '@/lib/guest-ui';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { miniBtnSecondary, miniCard } from '@/components/loyalty/mini-surface';
import { LedgerShell, SignedAmount } from '../ledger-shell';
import { loadErrorText } from '@/lib/error-text';

const TITLE = 'Ví Tubu';
const WALLET_PAGE_LIMIT = 20;
/** Trang sao kê kèm con trỏ keyset (API mới); API cũ không trả `nextCursor`. */
type WalletTxnPage = CoreWalletTxnPage & { meta: CoreWalletTxnPage['meta'] & { nextCursor?: string | null } };

const errText = loadErrorText;

export default function WalletPage() {
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const { user } = useAuth();
  const isCommissionRole = user?.role === 'AFFILIATE' || user?.role === 'DEALER';
  const walletQ = useQuery({ ...walletQuery(coreHttp), enabled: authed, refetchOnWindowFocus: true });
  // Điểm là phần phụ: lỗi chỉ làm ẩn khối đó, không chặn cả màn Ví.
  const loyaltyQ = useQuery({ ...loyaltyQuery(coreHttp), enabled: authed });
  // Khoá con của ['wallet'] nên làm mới ví cũng làm mới luôn sao kê.
  const txQ = useInfiniteQuery({
    queryKey: walletTransactionsQuery(coreHttp).queryKey,
    queryFn: ({ pageParam }) =>
      pageParam.cursor
        ? coreHttp.get<WalletTxnPage>('/me/wallet/transactions', { query: { page: pageParam.page, limit: WALLET_PAGE_LIMIT, cursor: pageParam.cursor } })
        : walletTransactionsQuery(coreHttp).queryFn({ pageParam: pageParam.page }),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: nextPageParam,
    enabled: authed,
  });

  const w = walletQ.data;
  const loyalty = loyaltyQ.data;

  if (phase === 'loading') {
    return (
      <LedgerShell title={TITLE} wide>
        <AuthLoading />
      </LedgerShell>
    );
  }
  if (phase === 'unavailable') {
    return (
      <LedgerShell title={TITLE} wide>
        <SessionUnavailable />
      </LedgerShell>
    );
  }
  if (phase === 'guest') {
    return (
      <LedgerShell title={TITLE} wide>
        <LoginRequired message="Đăng nhập để xem Ví Tubu của bạn." returnTo="/tai-khoan/vi-tubu" />
      </LedgerShell>
    );
  }
  if (walletQ.isLoading) {
    return (
      <LedgerShell title={TITLE} wide>
        <div className="space-y-3">
          <Skeleton height={140} />
          <Skeleton height={110} />
          <Skeleton height={90} />
        </div>
      </LedgerShell>
    );
  }
  if (!w) {
    return (
      <LedgerShell title={TITLE} wide>
        <ErrorState message={errText(walletQ.error)} onRetry={() => walletQ.refetch()} />
      </LedgerShell>
    );
  }

  // Khách thường không có hoa hồng: hai thẻ 0đ chỉ khiến tiền hoàn bị hiểu thành hoa hồng.
  // Vẫn hiện khi còn khoản hoa hồng thật dù role chưa khớp (tiền của khách không được giấu).
  const showCommission = isCommissionRole || w.commissionPending > 0 || w.commissionApproved > 0;
  const ctvLinkable = w.commissionApproved > 0 && isWebRouteReady('/ctv');
  const ctvPendingLinkable = w.commissionPending > 0 && isWebRouteReady('/ctv');
  const points = loyalty ? pointsSummary(loyalty) : null;
  // Ví 0đ và chưa có biến động: nói tiền vào Ví từ đâu thay cho câu chung chung và khối Mẹo (trùng ý).
  const walletEmpty = w.walletBalance === 0 && txQ.isSuccess && (txQ.data?.pages[0]?.data.length ?? 0) === 0;
  const tierName = (loyalty?.tier as { name?: string } | null | undefined)?.name;

  return (
    <LedgerShell title={TITLE} wide>
      {/* Dưới md hai cột "contents" để mọi khối xếp một cột theo thứ tự của Mini App (max-md:order-*); từ md giữ hai cột của máy tính. */}
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="max-md:contents md:flex md:flex-col md:gap-4">
          <section aria-label="Số dư Ví Tubu" className="rounded-card bg-gradient-to-br from-[var(--color-action-primary-bg)] to-[var(--color-action-primary-bg-pressed)] p-5 text-[color:var(--color-text-inverse)] shadow-raised max-md:order-1">
            <div className="text-sm">Ví Tubu (số dư khả dụng)</div>
            <div className="mt-1 text-3xl font-bold tabular-nums">{formatVnd(w.walletBalance)}</div>
          </section>
          <p className="-mt-2 px-1 text-xs text-[color:var(--color-text-secondary)] max-md:order-2">
            {walletNegativeNote(w.walletBalance) ??
              (walletEmpty
              ? walletCopy.empty
              : showCommission
              ? `Tiền thật từ hoa hồng${CASHBACK_ENABLED ? ' & hoàn tiền sàn ngoài' : ''} — dùng để trả tiền hàng.`
              : 'Dùng để trả tiền hàng ở bước thanh toán')}
          </p>

          <div className="max-md:order-3">
            <Link href="/tai-khoan/diem-xanh" className={`flex min-h-11 items-center gap-3 p-4 hover:bg-[var(--color-bg-canvas)] ${miniCard}`}>
              <span className="grid h-11 w-11 flex-none place-items-center rounded-full bg-chip">
                <Leaf className="h-5 w-5 text-[color:var(--color-text-brand)]" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-[color:var(--color-text-secondary)]">Điểm Xanh (đổi giảm giá)</span>
                {/* Hạng nằm dưới số, không cùng hàng: ở 390px cột số chỉ còn ~120px nên số bị gãy "130.000 / điểm". */}
                <span className="block whitespace-nowrap text-xl font-bold tabular-nums text-[color:var(--color-text-primary)]">{points ? `${formatCount(points.total)} điểm` : '—'}</span>
                {tierName && (
                  <span className="mt-1 block min-w-0">
                    <Badge tone="brand" className="max-w-full !inline-block truncate align-top">{tierName}</Badge>
                  </span>
                )}
                {points?.convertedNote && <span className="mt-1 block text-xs text-[color:var(--color-text-primary)]">{points.convertedNote}</span>}
                {points?.marketplaceNote && (
                  <span data-testid="marketplace-points-note" className="mt-0.5 block text-xs text-[color:var(--color-text-primary)]">
                    {points.marketplaceNote}
                  </span>
                )}
              </span>
              <ChevronRight className="h-4 w-4 flex-none text-[color:var(--color-text-tertiary)]" aria-hidden="true" />
            </Link>
            <p className="mt-1.5 px-1 text-xs text-[color:var(--color-text-secondary)]">Tích từ mỗi đơn đã giao — đổi giảm giá cho đơn sau &amp; lên hạng thành viên.</p>
            {points?.convertedNote && (
              <p className="mt-0.5 px-1 text-xs text-[color:var(--color-text-secondary)]">
                Điểm không hết hạn dùng trả đơn hàng tới 100% giá trị hàng và góp quỹ trồng cây. Không rút ra tiền.
              </p>
            )}
          </div>

          {showCommission && (
            <div className="flex gap-2.5 max-md:order-5">
              {/* Cùng câu với trang CTV; có tiền chờ thì chạm để xem từng khoản ở tab Hoa hồng. */}
              <SourceCard
                label={COMMISSION_PENDING_LABEL}
                value={w.commissionPending}
                icon={Clock}
                note={COMMISSION_PENDING_NOTE}
                hint={ctvPendingLinkable ? 'Xem chi tiết →' : undefined}
                href={ctvPendingLinkable ? '/ctv?tab=commission' : undefined}
              />
              {/* Hoa hồng đã duyệt còn ở đây là phần chưa tự vào Ví (cờ tự chuyển tắt, thiếu MST hoặc lỗi): bấm "Chuyển vào Ví" ở trang Cộng tác viên, nên thẻ chỉ dẫn khi có tiền. */}
              <SourceCard
                label="Hoa hồng có thể chuyển vào Ví"
                value={w.commissionApproved}
                icon={CheckCircle2}
                hint={ctvLinkable ? 'Chuyển vào Ví →' : undefined}
                href={ctvLinkable ? '/ctv' : undefined}
              />
            </div>
          )}

          {/* Khoản đã duyệt còn chờ về Ví là tiền của khách nên vẫn hiện dù lối vào Hoàn tiền sàn ngoài đã ẩn. */}
          {(CASHBACK_ENABLED || w.cashbackPending > 0) && (
            <div className="max-md:order-6">
              <SourceCard label="Hoàn tiền đã duyệt, chờ về Ví" value={w.cashbackPending} icon={ShoppingBag} wide />
            </div>
          )}

          {!walletEmpty && (
            <div className="flex gap-2 rounded-card bg-promo-bg p-4 max-md:order-7">
              <Wallet className="h-5 w-5 flex-none text-promo-fg" aria-hidden="true" />
              <p className="text-xs text-promo-fg">
                Mẹo: tiền hoàn đơn và hoa hồng CTV vào Ví Tubu, dùng <b>trả đơn sau</b> ở bước thanh toán.
              </p>
            </div>
          )}
        </div>

        <div className="max-md:contents md:flex md:flex-col md:gap-4">
          <WalletHistory q={txQ} />
        </div>
      </div>

    </LedgerShell>
  );
}

/** Thẻ một nguồn tiền; có `href` thì cả thẻ là liên kết. */
function SourceCard({ label, value, icon: SourceIcon, wide, hint, href, note }: { label: string; value: number; icon: LucideIcon; wide?: boolean; hint?: string; href?: string; note?: string }) {
  const body = (
    <>
      <span className="grid h-8 w-8 place-items-center rounded-full bg-chip">
        <SourceIcon className="h-4 w-4 text-[color:var(--color-text-brand)]" aria-hidden="true" />
      </span>
      <span className={`mt-1 block font-bold tabular-nums text-[color:var(--color-text-primary)] ${wide ? 'text-lg' : 'text-base'}`}>{formatVnd(value)}</span>
      <span className="block text-xs text-[color:var(--color-text-secondary)]">{label}</span>
      {note && <span className="block text-xs text-[color:var(--color-text-secondary)]">{note}</span>}
      {hint && <span className="mt-1 block text-xs font-semibold text-[color:var(--color-action-secondary-fg)]">{hint}</span>}
    </>
  );
  const cls = `block min-w-0 flex-1 p-3 ${miniCard}`;
  return href ? (
    <Link href={href} className={`${cls} min-h-11 hover:bg-[var(--color-bg-canvas)]`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Sao kê Ví Tubu từ sổ cái: mỗi biến động một dòng kèm số dư sau giao dịch. */
function WalletHistory({ q }: { q: UseInfiniteQueryResult<InfiniteData<WalletTxnPage>> }) {
  const rows = uniqueById(q.data?.pages.flatMap((p) => p.data) ?? []);
  // `isFetchingNextPage` chỉ đúng sau lần vẽ kế, nên khoá bằng ref; nút không `disabled` thật vì đang giữ focus (Chromium thả focus về body khi nút bị vô hiệu).
  const paging = useRef(false);
  const loadMore = () => {
    if (paging.current || q.isFetchingNextPage) return;
    paging.current = true;
    const release = () => {
      paging.current = false;
    };
    void q.fetchNextPage().then(release, (err: unknown) => {
      release();
      throw err;
    });
  };

  return (
    <section aria-label="Lịch sử Ví" className={`p-4 max-md:order-8 ${miniCard}`}>
      <div className="mb-1 flex items-center gap-2">
        <History className="h-5 w-5 text-[color:var(--color-text-brand)]" aria-hidden="true" />
        <h2 className="text-base font-semibold text-[color:var(--color-text-primary)]">Lịch sử Ví</h2>
      </div>
      {q.isLoading ? (
        <div className="mt-2 space-y-2">
          <Skeleton height={44} />
          <Skeleton height={44} />
        </div>
      ) : q.isError && rows.length === 0 ? (
        <ErrorState message={errText(q.error)} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <p className="mt-1 text-sm text-[color:var(--color-text-secondary)]">Chưa có biến động nào trong Ví.</p>
      ) : (
        <>
          <ul className="divide-y divide-[color:var(--color-border-subtle)]">
            {rows.map((t) => (
              <li key={t.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="break-words text-sm font-medium text-[color:var(--color-text-primary)]">{walletTxLabel(t.type, t.reason)}</div>
                  <div className="break-words text-xs text-[color:var(--color-text-secondary)]">
                    {formatWalletTxTime(t.createdAt)}
                    {t.reason ? ` · ${t.reason}` : ''}
                  </div>
                </div>
                <div className="flex-none text-right">
                  <div className="text-sm">
                    <SignedAmount delta={t.delta} text={formatVnd(Math.abs(t.delta))} />
                  </div>
                  <div className="text-xs text-[color:var(--color-text-secondary)]">Số dư {formatVnd(t.balanceAfter)}</div>
                </div>
              </li>
            ))}
          </ul>
          {q.hasNextPage && (
            <div className="mt-3 text-center">
              <button
                type="button"
                onClick={loadMore}
                aria-busy={q.isFetchingNextPage || undefined}
                aria-disabled={q.isFetchingNextPage || undefined}
                className={miniBtnSecondary}
              >
                {q.isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
              </button>
              {q.isFetchNextPageError && (
                <p role="alert" className={`mt-2 ${ui.error}`}>
                  {loadMoreFailed('lịch sử')}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
