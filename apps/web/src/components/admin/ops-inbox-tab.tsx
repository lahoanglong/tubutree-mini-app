'use client';

import { Fragment, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronRight, CircleCheck } from 'lucide-react';
import { GuestReady } from '@/app/admin/doi-soat-kho/guest-waiters';
import { getOpsHealth, getRetentionDaily, getTodaySummary, type AdminPayoutStatus, type DealerRewardClaimStatus, type GuideInboxKey, type InboxKey, type OpsInbox, type TodaySummary } from '@/lib/admin-client';
import { formatVnd } from '@/lib/shop-client';
import { summarizeNs1 } from './ns1-card';
import { formatDateTime } from '@/lib/format-date';
import { useRemaining } from '@/lib/use-remaining';
import { seedDealerClaimFilter, seedPayoutFilter } from './inbox-filter-seeds';
import { failingCronJobs } from './ops-health-crons';
import type { HealthTab } from './ops-health-lines';
import { redFraudAlerts, useLaunchWatch } from './use-launch-watch';
import { useOpsInbox } from './use-ops-inbox';
import { CampaignOpsCard } from './campaign-ops-card';
import { CommandCenterCard } from './command-center-card';
import { LoadError } from './ui';

export const INBOX_LABELS: Record<InboxKey, { title: string; hint: string }> = {
  ordersToPack: { title: 'Đơn cần đóng gói', hint: 'Đã xác nhận, kho đóng gói được ngay' },
  pancakeAttention: { title: 'Cần xử lý Pancake', hint: 'Pancake báo việc hệ thống không tự làm được' },
  pancakeUnsynced: { title: 'Đơn chưa lên Pancake', hint: 'Đơn còn ở kho mà kho Pancake chưa có' },
  gomdonAttention: { title: 'Cần xử lý thu gom', hint: 'Vận đơn Gomdon lỗi / hoàn / huỷ không được' },
  customerRefunds: { title: 'Hoàn tiền khách', hint: 'Chờ đối soát, chờ chuyển khoản hoặc đang chuyển khoản' },
  paymentUnlinked: { title: 'Pancake báo đã thanh toán — chờ đối chiếu sao kê', hint: 'Đơn chưa gắn đúng đơn Pancake nên hệ thống không tự nhận tiền. Đối chiếu sao kê, khách đã chuyển thì bấm "Đã nhận tiền". Khách chưa chuyển thì đơn tự huỷ sau 48 giờ và chuyển cho quản trị viên' },
  paymentUnlinkedClosed: { title: 'Pancake báo đã thanh toán cho đơn đã huỷ/trả', hint: 'Quản trị viên đối chiếu sao kê: khách đã chuyển thì ghi tiền về muộn, rồi bấm "Đã đối chiếu"' },
  returnsPending: { title: 'Yêu cầu đổi / trả chờ duyệt', hint: 'Khách gửi, chưa ai duyệt' },
  returnsToReceive: { title: 'Hàng trả chờ nhận về kho', hint: 'Đã duyệt, kho chưa bấm "Đã nhận hàng"' },
  merchantOverdue: { title: 'Đơn đối tác quá hạn giao', hint: 'Gian hàng tự giao quá hạn xác nhận / gửi / giao' },
  merchantProducts: { title: 'Sản phẩm đối tác chờ duyệt', hint: 'Gian hàng gửi sản phẩm mới hoặc sửa' },
  consignmentPending: { title: 'Liên kết ký gửi chờ xác nhận', hint: 'Đối tác nhận lại hàng Tubu đang bán: chưa xác nhận thì đơn không vào đối soát' },
  merchantToSettle: { title: 'Gian hàng có khoản chờ lập phiếu', hint: 'Đơn đối tác đã hết hạn giữ tiền, chờ lập phiếu đối soát' },
  merchantPayoutsPending: { title: 'Phiếu đối soát chờ chuyển / thu', hint: 'Chờ chuyển cho đối tác hoặc chờ đối tác nộp lại' },
  dealerApplications: { title: 'Hồ sơ đại lý chờ duyệt', hint: 'Đăng ký đại lý mới' },
  b2bInquiries: { title: 'Yêu cầu quà doanh nghiệp', hint: 'Khách chờ gọi lại báo giá' },
  dealerClaims: { title: 'Thưởng đại lý chờ duyệt', hint: 'Đại lý đã đạt mốc, chờ xác nhận' },
  dealerClaimsToPay: { title: 'Thưởng đại lý chờ chi', hint: 'Admin đã duyệt, chờ kế toán trao thưởng và bấm "Đã chi"' },
  dealerCreditReported: { title: 'Đại lý báo đã chuyển khoản trả nợ', hint: 'Đối chiếu sao kê rồi bấm "Ghi nhận", hoặc "Không thấy tiền" kèm lý do' },
  payouts: { title: 'Lệnh rút ngân hàng cũ chờ duyệt', hint: 'Lệnh tạo trước khi bỏ rút tiền' },
  payoutsToPay: { title: 'Lệnh rút ngân hàng cũ chờ chi', hint: 'Admin đã duyệt, chờ kế toán chuyển khoản và bấm "Đã chi"' },
  wasteToCount: { title: 'Kiện đổi rác chờ đếm', hint: 'Kiện gửi kho hoặc thu kèm đơn đã nhận, chưa đếm' },
  wasteUnmatched: { title: 'Kiện không rõ chủ', hint: 'Kiện về kho chưa khớp yêu cầu nào' },
  wasteBlockedPending: { title: 'Yêu cầu đổi rác của khách bị khoá', hint: 'Yêu cầu đang mở, đang gửi hoặc kho đã nhận của khách bị khoá' },
  wastePointsPending: { title: 'Điểm nhận chờ duyệt', hint: 'Đại lý đã đăng ký, chưa kích hoạt' },
  wastePerksPending: { title: 'Ưu đãi riêng chờ duyệt', hint: 'Chủ điểm gửi nội dung ưu đãi mới' },
  wasteTransitOverdue: { title: 'Kiện gửi kho quá hạn xem lại', hint: 'Đang trên đường quá số ngày cấu hình, chưa tự đóng' },
  wasteGiftOverdue: { title: 'Quà quá hạn nhận', hint: 'Quà chờ nhận đã quá hạn, chờ admin xử lý' },
  wasteOrderMismatch: { title: 'Thu kèm đơn lệch với đơn', hint: 'Yêu cầu thu kèm có trạng thái mâu thuẫn với đơn gắn kèm' },
  communityPending: { title: 'Bài cộng đồng chờ duyệt', hint: 'Khách vừa đăng, chưa ai duyệt' },
  communityUnanswered: { title: 'Câu hỏi cộng đồng chưa ai trả lời', hint: 'Đã chờ quá lâu mà chưa có câu trả lời' },
  invoicePending: { title: 'Hoá đơn VAT chờ xuất', hint: 'Khách yêu cầu xuất hoá đơn, chưa phát hành' },
  supportChatUnforwarded: { title: 'Chat CSKH: tin chưa chuyển được vào Zalo', hint: 'Tin khách chuyển lỗi, không rõ kết quả hoặc chờ quá lâu' },
  zaloBridgeDown: { title: 'Cầu nối Zalo mất kết nối', hint: 'Cầu nối không ở trạng thái đang kết nối quá 10 phút, tin khách chưa vào nhóm Zalo' },
  bankTransferToConfirm: { title: 'Đơn chuyển khoản chờ xác nhận tiền', hint: 'Kiểm tra tiền đã về chưa rồi bấm "Đã nhận tiền". Để quá hạn thì đơn tự huỷ' },
  partnerTransferToConfirm: { title: 'Đơn hoa chờ xác nhận tiền', hint: 'Hạn chỉ vài giờ. Tiền đã về thì bấm "Đã nhận tiền" để tiệm bắt đầu làm hoa' },
  dealerTransferToConfirm: { title: 'Đơn đại lý trả trước chờ xác nhận tiền', hint: 'Kiểm tra tiền đại lý đã về chưa rồi bấm "Đã nhận tiền". Để quá hạn thì đơn tự huỷ' },
  storefrontsPending: { title: 'Gian hàng chờ duyệt', hint: 'CTV được hẹn duyệt trong 1 ngày làm việc' },
  accountDeletionPending: { title: 'Yêu cầu xoá tài khoản chờ xử lý', hint: 'Đã hứa khách xử lý trong 3 ngày làm việc' },
  shiftsPending: { title: 'Ca nhân viên chờ duyệt', hint: 'Nhân viên đã đăng ký ca từ hôm nay trở đi, chưa ai duyệt' },
  communityReports: { title: 'Báo cáo vi phạm cộng đồng', hint: 'Khách báo bài hoặc bình luận, chưa ai xem' },
  productsMissingImage: { title: 'Sản phẩm đang bán thiếu ảnh', hint: 'Khách không thấy hình, khó chốt đơn' },
  productsUncategorized: { title: 'Sản phẩm đang bán chưa có danh mục', hint: 'Mini App chỉ xếp được sản phẩm vào mục khi đã có danh mục' },
  externalPoints: { title: 'Tích điểm đơn sàn cần xử lý', hint: 'Yêu cầu và ảnh đơn cần duyệt, mã chưa ghép được đơn, đơn đã cộng điểm bị hoàn một phần hoặc đã đóng' },
  partnerPushFailed: { title: 'Đơn đối tác đẩy lỗi', hint: 'Đơn gửi sang ERP Chợ Deli bị lỗi hoặc chưa rõ kết quả' },
  articlesInReview: { title: 'Bài Cẩm nang chờ duyệt', hint: 'Đã gửi duyệt, chờ quản trị viên đọc và đăng' },
  articleCommentsPending: { title: 'Bình luận Cẩm nang chờ duyệt', hint: 'Đang chờ người duyệt xem' },
};

const GUIDE_HREF: Record<GuideInboxKey, string> = {
  articlesInReview: '/admin/cam-nang?xem=bai-cho-duyet',
  articleCommentsPending: '/admin/cam-nang?xem=binh-luan-cho-duyet',
};
const isGuideKey = (k: InboxKey): k is GuideInboxKey => k in GUIDE_HREF;
export type TabInboxKey = Exclude<InboxKey, GuideInboxKey>;

/** Hai thẻ lệnh rút cũ cùng mở tab Thuế của mục Hoa hồng: mỗi thẻ phải mở đúng hàng nó đếm, ADMIN mặc định đứng ở hàng chờ duyệt. */
const PAYOUT_FILTER: Partial<Record<InboxKey, AdminPayoutStatus>> = { payouts: 'REQUESTED', payoutsToPay: 'APPROVED' };
const LEGACY_ONLY: ReadonlySet<InboxKey> = new Set<InboxKey>(['payouts', 'payoutsToPay']);
/** Cùng lý do với hai thẻ thưởng đại lý: thẻ chờ chi phải mở hàng đã duyệt, không phải hàng chờ duyệt. */
const CLAIM_FILTER: Partial<Record<InboxKey, DealerRewardClaimStatus>> = { dealerClaims: 'PENDING', dealerClaimsToPay: 'APPROVED' };

/**
 * Mục menu mà mỗi hàng đợi dẫn tới (cùng đích với `openInbox` của trang admin), để menu hiện số việc chờ cạnh từng mục.
 * `customerRefunds` đã có huy hiệu riêng nên không nằm ở đây.
 */
const INBOX_TAB: Partial<Record<InboxKey, string>> = {
  ordersToPack: 'orders',
  pancakeAttention: 'orders', pancakeUnsynced: 'orders', gomdonAttention: 'orders', invoicePending: 'orders', bankTransferToConfirm: 'orders', partnerTransferToConfirm: 'orders', dealerTransferToConfirm: 'orders',
  paymentUnlinked: 'orders', paymentUnlinkedClosed: 'orders',
  returnsPending: 'returns', returnsToReceive: 'returns',
  merchantOverdue: 'merchantFulfilment', merchantToSettle: 'merchantFulfilment', merchantPayoutsPending: 'merchantFulfilment',
  merchantProducts: 'merchantProducts', consignmentPending: 'merchantProducts',
  dealerApplications: 'dealers', b2bInquiries: 'b2bInquiries', dealerClaims: 'dealerClaims', dealerClaimsToPay: 'dealerClaims', dealerCreditReported: 'dealerAccounts', payouts: 'payouts', payoutsToPay: 'payouts',
  communityPending: 'community', communityUnanswered: 'community', communityReports: 'community',
  externalPoints: 'externalClaims', supportChatUnforwarded: 'supportChat', zaloBridgeDown: 'supportChat',
  wasteToCount: 'waste', wasteUnmatched: 'waste', wasteBlockedPending: 'waste', wastePointsPending: 'waste', wastePerksPending: 'waste',
  wasteTransitOverdue: 'waste', wasteGiftOverdue: 'waste', wasteOrderMismatch: 'waste',
  storefrontsPending: 'storefronts', productsMissingImage: 'productCategories', productsUncategorized: 'productCategories', accountDeletionPending: 'users', shiftsPending: 'staffRoster',
  partnerPushFailed: 'opsHealth', articlesInReview: 'guide', articleCommentsPending: 'guide',
};

const QUALITY_KEYS: ReadonlySet<InboxKey> = new Set<InboxKey>(['productsMissingImage', 'productsUncategorized']);

const badgeItems = (inbox: OpsInbox | undefined) => (inbox?.items ?? []).filter((i) => i.key in INBOX_LABELS && !LEGACY_ONLY.has(i.key));
/** Tổng số việc chờ của các hàng đợi dẫn tới những tab này. */
export const inboxCount = (inbox: OpsInbox | undefined, tabs: readonly string[]) =>
  badgeItems(inbox).reduce((sum, i) => (tabs.includes(INBOX_TAB[i.key] ?? '') ? sum + i.count : sum), 0);

/** Số việc chờ cạnh mục menu, lấy từ cùng truy vấn với trang "Hôm nay" (một request cho mọi mục). Mục `inbox` hiện tổng; mục gộp nhiều tab truyền `tabs`. */
export function InboxBadge({ tab, tabs = [tab], enabled = true }: { tab: string; tabs?: readonly string[]; enabled?: boolean }) {
  // Route hộp việc chỉ mở cho vài nhóm nhân viên; vai trò khác không gọi để khỏi nhận 403 mỗi phút.
  const q = useOpsInbox({ enabled });
  // Hàng đợi chất lượng danh mục (hàng chục sản phẩm thiếu ảnh) hiện ở mục Sản phẩm, không cộng vào tổng để việc gấp trong ngày không bị chìm.
  const n = tab === 'inbox' ? badgeItems(q.data).reduce((sum, i) => (QUALITY_KEYS.has(i.key) ? sum : sum + i.count), 0) : inboxCount(q.data, tabs);
  return <PendingCount tab={tab} n={n} />;
}

export function PendingCount({ tab, n }: { tab: string; n: number }) {
  if (n <= 0) return null;
  return (
    <span data-inbox-badge={tab} className="ml-1.5 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-warning-bg px-1.5 text-[11px] font-semibold leading-5 text-warning-fg">
      <span className="sr-only">, </span>
      {n > 99 ? '99+' : n}
      <span className="sr-only"> việc đang chờ</span>
    </span>
  );
}

/** Số bán hàng trong ngày bấm được: mỗi số mở đúng màn xem chi tiết của nó. */
export type TodayStatKey = 'orders' | 'revenue' | 'newUsers';

function AlertRow({ onClick, children, ...mark }: { onClick: () => void; children: ReactNode; 'data-inbox-health'?: boolean; 'data-inbox-fraud'?: boolean }) {
  return (
    <button
      type="button"
      {...mark}
      onClick={() => onClick()}
      className="flex min-h-[44px] w-full items-center gap-3 rounded-card border border-danger-fg bg-danger-bg px-3 py-1 text-left text-sm text-danger-fg shadow-card"
    >
      <AlertTriangle aria-hidden="true" className="h-5 w-5 shrink-0" />
      <span className="min-w-0 flex-1 font-medium">{children}</span>
      <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
    </button>
  );
}

/**
 * Dải dẫn sang Sức khoẻ hệ thống khi có sự cố vượt ngưỡng hoặc việc nền đang lỗi. Dùng cùng truy vấn với màn Sức khoẻ (chung
 * bộ nhớ đệm), chỉ ADMIN (API chỉ mở cho ADMIN). Bình thường thì ẩn, nên không đọc được phải nói ra: im lặng sẽ bị hiểu là không có sự cố.
 */
function HealthNotice({ onOpen }: { onOpen: () => void }) {
  const q = useQuery({ queryKey: ['admin-ops-health'], queryFn: getOpsHealth, refetchInterval: 5 * 60_000, staleTime: 60_000 });
  // Chưa có dữ liệu thì lượt thử lại xoá `isError`; đếm lỗi để dòng báo không biến mất giữa chừng.
  if (!q.data) return q.errorUpdateCount > 0 ?<LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không đọc được tình trạng hệ thống.</LoadError> : null;
  const problems = q.data.problems.length;
  const crons = failingCronJobs(q.data).length;
  if (problems + crons === 0) return null;
  const parts = [problems > 0 ? `${problems} sự cố vượt ngưỡng` : '', crons > 0 ? `${crons} việc nền đang lỗi` : ''].filter(Boolean);
  return (
    <AlertRow data-inbox-health onClick={onOpen}>
      Hệ thống cần xem: {parts.join(', ')}
    </AlertRow>
  );
}

/** Dòng riêng khi có ô đỏ chống gian lận; bình thường ẩn, không đọc được thì nói ra như dòng trên. */
function FraudNotice({ onOpen }: { onOpen: () => void }) {
  const q = useLaunchWatch({ refetchInterval: 5 * 60_000 });
  if (!q.data) return q.errorUpdateCount > 0 ? <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không đọc được số chống gian lận.</LoadError> : null;
  const red = redFraudAlerts(q.data).length;
  if (red === 0) return null;
  return (
    <AlertRow data-inbox-fraud onClick={onOpen}>
      Chống gian lận: {red} ô đỏ trong 72 giờ qua
    </AlertRow>
  );
}

/** Trang chủ quản trị "Hôm nay": sự cố hệ thống (nếu có), các việc đang chờ, rồi mới tới phần chỉ để xem của ADMIN (điều phối, bốn số trong ngày, đợt đang chạy). */
export function OpsInboxTab({ onOpen: openTab, onOpenStat, onOpenHealth, isAdmin = false, callsWaitingGuests = false }: { onOpen: (key: TabInboxKey) => void; onOpenStat?: (stat: TodayStatKey) => void; onOpenHealth?: (section?: HealthTab) => void; isAdmin?: boolean; callsWaitingGuests?: boolean }) {
  const onOpen = (key: TabInboxKey) => {
    seedPayoutFilter(PAYOUT_FILTER[key] ?? null);
    seedDealerClaimFilter(CLAIM_FILTER[key] ?? null);
    openTab(key);
  };
  const [showEmpty, setShowEmpty] = useState(false);
  const q = useOpsInbox();
  // Hộp việc lỗi thường đi cùng sự cố hệ thống, nên dải này có mặt ở cả nhánh lỗi.
  const health = isAdmin && onOpenHealth ? (
    <Fragment key="health">
      <HealthNotice onOpen={() => onOpenHealth()} />
      <FraudNotice onOpen={() => onOpenHealth('gian-lan')} />
    </Fragment>
  ) : null;
  // Hộp việc tự làm mới mỗi phút; dựng lại khối này thì mất nút Hoàn tác của dòng vừa báo. Vì vậy nó giữ cùng `key` ở nhánh lỗi lẫn nhánh thường, và
  // đã lỗi một lần thì lượt tải lại ở nguyên nhánh lỗi, không về khung chờ (chưa có dữ liệu thì `isLoading` bật lại ở mỗi lượt).
  // Chỉ bật cho CSKH: họ không vào được Kế hoạch nhập hàng, nơi ADMIN và KHO thấy khối này.
  const calls = callsWaitingGuests ? <GuestReady key="call-list" /> : null;
  if (q.isLoading && q.errorUpdateCount === 0) return <InboxSkeleton isAdmin={isAdmin} />;
  if (q.isError || !q.data) return (
    <div className="space-y-4">
      {health}
      <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được danh sách việc cần xử lý.</LoadError>
      {calls}
    </div>
  );
  // API mới hơn web (đang triển khai dở) có thể trả khoá web chưa biết: bỏ qua thay vì làm sập cả trang chủ.
  const items = q.data.items.filter((i) => i.key in INBOX_LABELS);
  const open = items.filter((i) => i.count > 0).sort(byUrgency);
  // Rút ngân hàng đã bỏ: hai thẻ lệnh rút cũ chỉ hiện khi còn lệnh đang mở, không nằm trong danh sách "Đang trống".
  const done = items.filter((i) => i.count === 0 && !LEGACY_ONLY.has(i.key));
  return (
    <div className="space-y-4">
      {health}
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="shrink-0 font-display text-lg font-semibold text-stone-900">Việc đang chờ{open.length > 0 ? ` (${open.length})` : ''}</h2>
        <span className="min-w-0 truncate text-xs text-stone-500">
          Cập nhật {formatDateTime(q.data.generatedAt)}
          <span className="hidden sm:inline"> · tự làm mới mỗi phút</span>
        </span>
      </div>
      {open.length === 0 && (
        <p className="flex items-center gap-2 rounded-card border border-success-fg bg-success-bg px-4 py-3 text-sm text-success-fg">
          <CircleCheck aria-hidden="true" className="h-4 w-4 shrink-0" />
          Không còn việc nào đang chờ.
        </p>
      )}
      {open.length > 0 && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {open.map((i) => (
            <li key={i.key}>
              <InboxCard k={i.key} count={i.count} hoursLeft={i.hoursLeft} dueAt={i.dueAt} oldestAgeHours={ageHours(i.oldestAt, q.data.generatedAt)} over24h={i.parts?.over24h} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <div>
          <button
            type="button"
            aria-expanded={showEmpty}
            onClick={() => setShowEmpty((v) => !v)}
            className="flex min-h-[44px] items-center gap-1 text-sm text-stone-600 hover:text-stone-900 sm:min-h-[32px]"
          >
            <ChevronRight aria-hidden="true" className={`h-4 w-4 transition-transform ${showEmpty ? 'rotate-90' : ''}`} />
            {done.length} hàng đợi đang trống
          </button>
          {showEmpty && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {done.map((i) => (
                <li key={i.key}>
                  <InboxOpen k={i.key} onOpen={onOpen} className="inline-flex min-h-[44px] items-center rounded-full bg-stone-100 px-3 py-1 text-xs text-stone-600 hover:bg-stone-200 sm:min-h-[32px]">
                    {INBOX_LABELS[i.key].title}
                  </InboxOpen>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {calls}
      {isAdmin && <CommandCenterCard />}
      {isAdmin && <TodayStats onOpenStat={onOpenStat} />}
      {isAdmin && <CampaignOpsCard />}
    </div>
  );
}

const pulse = 'animate-pulse rounded-card bg-stone-100';
function InboxSkeleton({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="space-y-4">
      <div aria-hidden="true" className="h-7 w-40 animate-pulse rounded bg-stone-100" />
      <div className="space-y-4" aria-busy="true" role="status" aria-label="Đang đếm việc cần xử lý">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((n) => <div key={n} className={`${pulse} h-[74px]`} />)}
        </div>
        {isAdmin && <div className={`${pulse} h-40`} />}
      </div>
    </div>
  );
}

/** "+3 so với hôm qua": so số hôm nay với hôm qua; bằng nhau hoặc cả hai bằng 0 thì chỉ nói hôm qua. */
function vsYesterday(today: number, yesterday: number, fmt: (n: number) => string): string {
  if (today === yesterday) return `Bằng hôm qua (${fmt(yesterday)})`;
  return `${today > yesterday ? '+' : '−'}${fmt(Math.abs(today - yesterday))} so với hôm qua`;
}

/** Một số trong ngày. `short` là nhãn ở điện thoại, nơi bốn số chia nhau một dòng; `detail` mở dòng so sánh. */
function TodayStat({ label, short, value, sub, note, tone, detail, onPress }: { label: string; short: string; value: string; sub: string; note?: string; tone?: 'up' | 'down' | 'flat'; detail: boolean; onPress?: () => void }) {
  const body = (
    <>
      <span className="block truncate text-[11px] text-stone-600">
        <span className="md:hidden">{short}</span>
        <span className="hidden md:inline">{label}</span>
      </span>
      <span className="block break-words text-sm font-bold text-stone-900 sm:text-base">{value}</span>
      {detail && note && <span className="mt-0.5 block text-[11px] font-medium text-stone-700">{note}</span>}
      {detail && <span className={`mt-0.5 block text-[11px] ${tone === 'up' ? 'text-success-fg' : tone === 'down' ? 'text-danger-fg' : 'text-stone-500'}`}>{sub}</span>}
    </>
  );
  return (
    <div role="group" aria-label={label} className="min-w-0">
      {onPress ? (
        <button type="button" onClick={onPress} className="block min-h-[44px] w-full rounded-control px-1.5 py-1.5 text-left sm:px-2 hover:bg-stone-50">
          {body}
        </button>
      ) : (
        <div className="px-1.5 py-1.5 sm:px-2">{body}</div>
      )}
    </div>
  );
}

const toneOf = (a: number, b: number) => (a > b ? 'up' : a < b ? 'down' : 'flat');

/** Bốn số của ngày: tiền đã thu từ đơn hôm nay (kèm giá trị đơn đặt, vì COD chưa giao chưa phải tiền đã thu), đơn, khách mới (tài khoản thật) và tỉ lệ khách mua lại trong 30 ngày (NS-1). Mỗi số lỗi thì chỉ nó vắng, không kéo sập cả trang. */
function TodayStats({ onOpenStat }: { onOpenStat?: (stat: TodayStatKey) => void }) {
  const today = useQuery({ queryKey: ['admin-today-summary'], queryFn: getTodaySummary, refetchInterval: 60_000 });
  const retention = useQuery({ queryKey: ['admin-analytics-retention'], queryFn: () => getRetentionDaily(30), staleTime: 5 * 60_000 });
  const t: TodaySummary | undefined = today.data;
  const ns1 = retention.data ? summarizeNs1(retention.data) : null;
  const [detail, setDetail] = useState(false);
  if (today.isLoading) return <div className={`${pulse} h-14`} aria-busy="true" />;
  return (
    <section aria-label="Số bán hàng hôm nay" className="space-y-1">
      {today.isError && <LoadError onRetry={() => void today.refetch()} retrying={today.isFetching}>Không tải được số bán hàng hôm nay.</LoadError>}
      {t && (
        <div className="flex items-start gap-1 rounded-card border border-stone-200 bg-stone-0 p-1 shadow-card">
          <div className={`grid min-w-0 flex-1 ${detail ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 min-[375px]:grid-cols-[minmax(max-content,1.6fr)_0.8fr_1.2fr_1fr] sm:grid-cols-4'}`}>
          <TodayStat detail={detail} short="Đã thu" label="Đã thu từ đơn hôm nay" value={formatVnd(t.revenue.today)} note={t.gmv ? `Giá trị đơn đặt ${formatVnd(t.gmv.today)}` : undefined} sub={`${vsYesterday(t.revenue.today, t.revenue.yesterday, formatVnd)} · 7 ngày ${formatVnd(t.revenue.week)}`} tone={toneOf(t.revenue.today, t.revenue.yesterday)} onPress={onOpenStat && (() => onOpenStat('revenue'))} />
          <TodayStat detail={detail} short="Đơn" label="Đơn hôm nay" value={String(t.orders.today)} sub={`${vsYesterday(t.orders.today, t.orders.yesterday, String)} · 7 ngày ${t.orders.week}`} tone={toneOf(t.orders.today, t.orders.yesterday)} onPress={onOpenStat && (() => onOpenStat('orders'))} />
          <TodayStat detail={detail} short="Khách mới" label="Khách mới hôm nay" value={String(t.newUsers.today)} sub={`7 ngày: ${t.newUsers.week} khách mới`} onPress={onOpenStat && (() => onOpenStat('newUsers'))} />
          <TodayStat
            detail={detail}
            short="Mua lại"
            label="Khách mua lại (30 ngày)"
            value={ns1?.pct == null ? '—' : `${ns1.pct.toFixed(1).replace(/\.0$/, '').replace('.', ',')}%`}
            sub={ns1?.pct == null ? 'Chưa đủ nhóm khách 30 ngày' : `${ns1.repeat}/${ns1.cohort} khách mới có đơn thứ 2`}
          />
          </div>
          <button type="button" aria-expanded={detail} aria-label="So với hôm qua và 7 ngày" onClick={() => setDetail((v) => !v)} className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-control text-stone-500 hover:bg-stone-50">
            <ChevronRight aria-hidden="true" className={`h-4 w-4 transition-transform ${detail ? '-rotate-90' : 'rotate-90'}`} />
          </button>
        </div>
      )}
    </section>
  );
}

/** Việc sắp bị tự huỷ lên đầu (ít giờ nhất trước), rồi việc chờ lâu nhất; còn lại giữ thứ tự API (sort ổn định). */
function byUrgency(a: OpsInbox['items'][number], b: OpsInbox['items'][number]) {
  const ha = a.hoursLeft ?? Infinity;
  const hb = b.hoursLeft ?? Infinity;
  if (ha !== hb) return ha - hb;
  const oa = a.oldestAt ? Date.parse(a.oldestAt) : Infinity;
  const ob = b.oldestAt ? Date.parse(b.oldestAt) : Infinity;
  if (Number.isNaN(oa) || Number.isNaN(ob) || oa === ob) return 0;
  return oa - ob;
}

function ageHours(oldestAt: string | undefined, generatedAt: string): number | undefined {
  if (!oldestAt) return undefined;
  const ms = Date.parse(generatedAt) - Date.parse(oldestAt);
  return Number.isNaN(ms) ? undefined : Math.max(0, Math.floor(ms / 3_600_000));
}

function ageLabel(hours: number): string {
  if (hours < 1) return 'dưới 1 giờ';
  if (hours < 48) return `${hours} giờ`;
  return `${Math.floor(hours / 24)} ngày`;
}

function InboxCard({
  k,
  count,
  hoursLeft,
  dueAt,
  oldestAgeHours,
  over24h = 0,
  onOpen,
}: {
  k: InboxKey;
  count: number;
  hoursLeft?: number;
  dueAt?: string;
  oldestAgeHours?: number;
  over24h?: number;
  onOpen: (key: TabInboxKey) => void;
}) {
  const l = INBOX_LABELS[k];
  const urgent = hoursLeft !== undefined;
  const due = useRemaining(dueAt);
  const hoursText = hoursLeft === 0 ? 'Đơn cũ nhất đã quá hạn, sắp tự huỷ' : `Đơn cũ nhất còn ${hoursLeft} giờ trước khi tự huỷ`;
  const urgentText = !due.text ? hoursText : due.expired ? 'Đơn gấp nhất sắp tự huỷ' : due.text.replace(/^Còn /, 'Đơn gấp nhất tự huỷ sau ');
  return (
    <InboxOpen
      k={k}
      card
      onOpen={onOpen}
      className="flex min-h-[44px] w-full items-center gap-3 rounded-card border border-warning-fg bg-stone-0 p-4 text-left shadow-card hover:bg-warning-bg"
    >
      <span className="min-w-[3ch] text-2xl font-bold text-warning-fg">{count}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-stone-900">{l.title}</span>
        <span className="block text-xs text-stone-500">{l.hint}</span>
        {urgent && (
          <span className="mt-0.5 block text-xs font-medium text-danger-fg">
            {urgentText}
          </span>
        )}
        {over24h > 0 && <span className="mt-0.5 block text-xs font-medium text-danger-fg">{over24h} đơn quá 24 giờ</span>}
        {oldestAgeHours !== undefined && <span className="mt-0.5 block text-xs text-stone-600">Cũ nhất: {ageLabel(oldestAgeHours)}</span>}
      </span>
      <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-stone-500" />
    </InboxOpen>
  );
}

/** Hàng đợi có trang riêng là link (mở tab mới, chép địa chỉ được); hàng đợi nằm trong trang quản trị là nút đổi tab. */
function InboxOpen({ k, card = false, onOpen, className, children }: { k: InboxKey; card?: boolean; onOpen: (key: TabInboxKey) => void; className: string; children: ReactNode }) {
  const mark = card ? { 'data-inbox': k } : {};
  if (isGuideKey(k))
    return (
      <Link href={GUIDE_HREF[k]} className={className} {...mark}>
        {children}
      </Link>
    );
  return (
    <button type="button" onClick={() => onOpen(k)} className={className} {...mark}>
      {children}
    </button>
  );
}
