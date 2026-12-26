'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { readStoredSearch, readUrlParam } from '@/lib/admin-url-filters';
import { useAuth } from '@/lib/auth-context';
import {
  type RecyclingFilter,
  type PancakeFilter,
  type InvoiceFilter,
  type OrderListExtra,
  getOpsAccess,
  type OpsInbox,
  OPS_INBOX_QUERY_KEY,
  getPosCreditEnabled,
} from '@/lib/admin-client';
import { firstAttentionPart } from '@/lib/external-claims';
import { OrdersMssBanner } from './orders-mss-banner';
import { usePublicConfig } from '@/lib/use-public-config';
import type { ConfigSectionId } from '@/components/admin/config-section-tabs';
import { CommissionTabs } from './_tabs/commission-tabs';
import { PartnerTabs } from '@/components/admin/partner-tabs';
import { TabErrorBoundary } from '@/components/admin/tab-error-boundary';
import { CustomerRefundsPendingBadge } from '@/components/admin/customer-refunds-badge';
import { ReturnsRefundsBadge, ReturnsRefundsTabs } from '@/components/admin/returns-refunds-tabs';
import { AccountDeletionPanel } from '@/components/admin/account-deletion-panel';
import { AccountMergePanel } from '@/components/admin/account-merge-panel';
import { reportSectionsFor } from '@/components/admin/report-sections';
import { AdminNav } from '@/components/admin/admin-nav';
import { InboxBadge, OpsInboxTab, type TabInboxKey, type TodayStatKey } from '@/components/admin/ops-inbox-tab';
import { seedDealerClaimFilter, seedPayoutFilter } from '@/components/admin/inbox-filter-seeds';
import { OpsInboxPoller } from '@/components/admin/use-ops-inbox';
import { vnTodayKey } from '@/lib/admin-reports';
import type { WasteSeed } from '@/components/admin/waste-tab';
import type { ExternalClaimsSeed } from '@/components/admin/external-claims-tab';
import type { CommunityView } from '@/components/admin/community-moderation-tab';
import { AdminScreenTracker } from '@/components/admin/admin-screen-tracker';
import { ProductSectionTabs } from '@/components/admin/product-section-tabs';
import { announceHash, writeSection } from '@/components/admin/section-hash';
import { StaffSectionTabs } from '@/components/admin/staff-section-tabs';
import { lazyTab, Center } from './_tabs/shared';
import { DealerTabs } from './_tabs/dealer-tabs';
import { DEFAULT_TAB, TABS, WASTE_INBOX_SEEDS, adminNavGroups, adminTabs, fallbackTab, isTabKey, isWasteInboxKey, navItemOf } from './admin-tabs';
import { noelTabState, partnerTabsFor, searchTarget, staffTabs, tabsOf, type Tab, type WasteInboxKey } from './admin-tabs';
import type { ReturnsFilter } from './_tabs/returns-tab';
import { readUrlState, queueSort, queueStatus, writeUrlState, INBOX_ORDER_QUEUE, NO_ORDERS_URL_EXTRAS } from './admin-url-state';

const B2bInquiriesTab = lazyTab(() => import('@/components/admin/b2b-inquiries-tab').then((m) => m.B2bInquiriesTab));
const DealerClaimsTab = lazyTab(() => import('@/components/admin/dealer-claims-tab').then((m) => m.DealerClaimsTab));
const DealerAccountsTab = lazyTab(() => import('@/components/admin/dealer-accounts-tab').then((m) => m.DealerAccountsTab));
const DealerPriceHistoryTab = lazyTab(() => import('@/components/admin/dealer-price-history-tab').then((m) => m.DealerPriceHistoryTab));
const CommissionRatesTab = lazyTab(() => import('@/components/admin/commission-rates-tab').then((m) => m.CommissionRatesTab));
const ProductCategoriesTab = lazyTab(() => import('@/components/admin/product-categories-tab').then((m) => m.ProductCategoriesTab));
const EngagementTab = lazyTab(() => import('@/components/admin/engagement-tab').then((m) => m.EngagementTab));
const ExternalOrdersTab = lazyTab(() => import('@/components/admin/external-orders-tab').then((m) => m.ExternalOrdersTab));
const ExternalClaimsTab = lazyTab(() => import('@/components/admin/external-claims-tab').then((m) => m.ExternalClaimsTab));
const SupportChatTab = lazyTab(() => import('@/components/admin/support-chat-tab').then((m) => m.SupportChatTab));
const PayoutAdminTab = lazyTab(() => import('@/components/admin/payout-admin-tab').then((m) => m.PayoutAdminTab));
const CustomerRefundsTab = lazyTab(() => import('@/components/admin/customer-refunds-tab').then((m) => m.CustomerRefundsTab));
const CashbackTab = lazyTab(() => import('@/components/admin/cashback-tab').then((m) => m.CashbackTab));
const PosCreditsTab = lazyTab(() => import('@/components/admin/pos-credits-tab').then((m) => m.PosCreditsTab));
const ReviewsTab = lazyTab(() => import('@/components/admin/reviews-tab').then((m) => m.ReviewsTab));
const SubscriptionsTab = lazyTab(() => import('@/components/admin/subscriptions-tab').then((m) => m.SubscriptionsTab));
const OpsHealthTab = lazyTab(() => import('@/components/admin/ops-health-tab').then((m) => m.OpsHealthTab));
const MssConnectionCard = dynamic(() => import('./mss-connection-card').then((m) => m.MssConnectionCard));
const MssOrderEventsCard = dynamic(() => import('./mss-order-events-card').then((m) => m.MssOrderEventsCard));
const MssCatalogCard = dynamic(() => import('./mss-catalog-card').then((m) => m.MssCatalogCard));
const AttendanceTab = lazyTab(() => import('@/components/admin/attendance-tab').then((m) => m.AttendanceTab));
const StaffRosterTab = lazyTab(() => import('@/components/admin/staff-roster-tab').then((m) => m.StaffRosterTab));
const ShiftApprovalTab = lazyTab(() => import('@/components/admin/shift-approval-tab').then((m) => m.ShiftApprovalTab));
const PayrollAdminTab = lazyTab(() => import('@/components/admin/payroll-admin-tab').then((m) => m.PayrollAdminTab));
const StorefrontsTab = lazyTab(() => import('@/components/admin/storefronts-tab').then((m) => m.StorefrontsTab));
const MerchantProductsTab = lazyTab(() => import('@/components/admin/merchant-products-tab').then((m) => m.MerchantProductsTab));
const MerchantFulfilmentTab = lazyTab(() => import('@/components/admin/merchant-fulfilment-tab').then((m) => m.MerchantFulfilmentTab));
const CampaignsTab = lazyTab(() => import('@/components/admin/campaigns-tab').then((m) => m.CampaignsTab));
const BundlesTab = lazyTab(() => import('@/components/admin/bundles-tab').then((m) => m.BundlesTab));
const NotificationTemplatesTab = lazyTab(() => import('@/components/admin/notification-templates-tab').then((m) => m.NotificationTemplatesTab));
const AnalyticsTab = lazyTab(() => import('./analytics-tab').then((m) => m.AnalyticsTab));
const LaunchWatchTab = lazyTab(() => import('@/components/admin/launch-watch-tab').then((m) => m.LaunchWatchTab));
const NoelMetricsTab = lazyTab(() => import('@/components/admin/noel-metrics-tab').then((m) => m.NoelMetricsTab));
const GrowthHubTab = lazyTab(() => import('./growth-hub/growth-hub-tab').then((m) => m.GrowthHubTab));
const CatalogQualityTab = lazyTab(() => import('./catalog-quality-tab').then((m) => m.CatalogQualityTab));
const MerchShelvesTab = lazyTab(() => import('@/components/admin/merch-shelves/merch-shelves-tab').then((m) => m.MerchShelvesTab));
const RefillPairsTab = lazyTab(() => import('@/components/admin/refill-pairs/refill-pairs-tab').then((m) => m.RefillPairsTab));
const ReportsTab = lazyTab(() => import('@/components/admin/reports-tab').then((m) => m.ReportsTab));
const WasteTab = lazyTab(() => import('@/components/admin/waste-tab').then((m) => m.WasteTab));
const CommunityModerationTab = lazyTab(() => import('@/components/admin/community-moderation-tab').then((m) => m.CommunityModerationTab));
// 13 tab tách khỏi khung đi qua 4 khối `_tabs/group-*` (mỗi khối một chunk), không import thẳng từng tệp tab: mỗi chunk lười làm mọi trang nặng
// thêm khoảng 18 B, và /vuon-xanh đang sát trần 314.300 B.
const DealersTab = lazyTab(() => import('./_tabs/group-accounts').then((m) => m.DealersTab));
const DashboardTab = lazyTab(() => import('./_tabs/group-ops').then((m) => m.DashboardTab));
const OrdersTab = lazyTab(() => import('./_tabs/group-ops').then((m) => m.OrdersTab));
const ReturnsTab = lazyTab(() => import('./_tabs/group-ops').then((m) => m.ReturnsTab));
const UsersTab = lazyTab(() => import('./_tabs/group-accounts').then((m) => m.UsersTab));
const ConfigTab = lazyTab(() => import('./_tabs/group-accounts').then((m) => m.ConfigTab));
const CouponsTab = lazyTab(() => import('./_tabs/group-promo').then((m) => m.CouponsTab));
const BrandsTab = lazyTab(() => import('./_tabs/group-promo').then((m) => m.BrandsTab));
const FlashSalesTab = lazyTab(() => import('./_tabs/group-promo').then((m) => m.FlashSalesTab));
const FaqTab = lazyTab(() => import('./_tabs/group-content').then((m) => m.FaqTab));
const QuickReplyTab = lazyTab(() => import('./_tabs/group-content').then((m) => m.QuickReplyTab));
const ContentKitTab = lazyTab(() => import('./_tabs/group-content').then((m) => m.ContentKitTab));
const AcademyTab = lazyTab(() => import('./_tabs/group-content').then((m) => m.AcademyTab));

/** Tab → thành phần tải lười của nó. Thiếu một tab thì TypeScript báo ngay: tab mới luôn có tệp riêng và được tải trước khi rê tới. */
const TAB_VIEWS: Record<Exclude<Tab, 'inbox'>, { preload: () => Promise<unknown> }> = {
  dashboard: DashboardTab,
  dealers: DealersTab,
  b2bInquiries: B2bInquiriesTab,
  dealerClaims: DealerClaimsTab,
  dealerAccounts: DealerAccountsTab,
  dealerPrices: DealerPriceHistoryTab,
  commissionRates: CommissionRatesTab,
  productCategories: ProductCategoriesTab,
  engagement: EngagementTab,
  externalOrders: ExternalOrdersTab,
  externalClaims: ExternalClaimsTab,
  supportChat: SupportChatTab,
  community: CommunityModerationTab,
  payouts: PayoutAdminTab,
  customerRefunds: CustomerRefundsTab,
  orders: OrdersTab,
  returns: ReturnsTab,
  cashback: CashbackTab,
  posCredits: PosCreditsTab,
  users: UsersTab,
  reviews: ReviewsTab,
  subscriptions: SubscriptionsTab,
  waste: WasteTab,
  config: ConfigTab,
  opsHealth: OpsHealthTab,
  attendance: AttendanceTab,
  staffRoster: StaffRosterTab,
  shiftApproval: ShiftApprovalTab,
  payroll: PayrollAdminTab,
  coupons: CouponsTab,
  brands: BrandsTab,
  storefronts: StorefrontsTab,
  merchantProducts: MerchantProductsTab,
  merchantFulfilment: MerchantFulfilmentTab,
  flashSales: FlashSalesTab,
  campaigns: CampaignsTab,
  bundles: BundlesTab,
  faqs: FaqTab,
  contentKit: ContentKitTab,
  academy: AcademyTab,
  quickReplies: QuickReplyTab,
  notificationTemplates: NotificationTemplatesTab,
  analytics: AnalyticsTab,
  launchWatch: LaunchWatchTab,
  noel: NoelMetricsTab,
  growth: GrowthHubTab,
  catalogQuality: CatalogQualityTab,
  merchShelves: MerchShelvesTab,
  refillPairs: RefillPairsTab,
  reports: ReportsTab,
};
const preloadTab = (k: Tab) => {
  // Tải trước hỏng (mất mạng) thì thôi: lúc bấm, tab tự tải lại và báo lỗi ở đúng chỗ.
  if (k !== 'inbox') void TAB_VIEWS[k].preload().catch(() => undefined);
};

export default function AdminPage() {
  const { user, status, initialized } = useAuth();
  const qc = useQueryClient();
  const [tab, setTabState] = useState<Tab>(DEFAULT_TAB);
  const [ordersRecycling, setOrdersRecycling] = useState<RecyclingFilter | ''>('');
  const [ordersPancake, setOrdersPancake] = useState<PancakeFilter | ''>('');
  const [orderSeed, setOrderSeed] = useState<{ search: string; n: number; invoice?: InvoiceFilter; status?: string; extra?: OrderListExtra; from?: string; to?: string; userLabel?: string } | null>(null);
  const [productsSeed, setProductsSeed] = useState<{ n: number; view: 'missingImage' | 'uncategorized' } | null>(null);
  const [storefrontSeed, setStorefrontSeed] = useState(0);
  const [deletionSeed, setDeletionSeed] = useState(0);
  const [partnerFailedSeed, setPartnerFailedSeed] = useState(0);
  const [reportsSeed, setReportsSeed] = useState(0);
  const [externalSeed, setExternalSeed] = useState<ExternalClaimsSeed | null>(null);
  const [communitySeed, setCommunitySeed] = useState<{ view: CommunityView; n: number } | null>(null);
  const [wasteSeed, setWasteSeed] = useState<WasteSeed | null>(null);
  const [returnsSeed, setReturnsSeed] = useState<{ filter: ReturnsFilter; n: number } | null>(null);
  const [consignmentSeed, setConsignmentSeed] = useState(0);
  const [partnerRefreshes, setPartnerRefreshes] = useState(0);
  const role = user?.role;
  // Nhân viên: nhóm việc đọc lại từ API (JwtStrategy đọc DB) — gán/gỡ nhóm có hiệu lực mà không cần đăng nhập lại.
  // Cờ tích điểm tại quầy đang tắt thì không mời vào màn thu ngân; chưa biết (đang tải hoặc lỗi) thì vẫn hiện để nhân viên quầy không mất lối vào.
  // Chỉ hỏi sau khi có phiên: trước đó /me/loyalty/member-card trả 401 ở mỗi lần mở /admin (token chưa được làm mới xong).
  const posOffQ = useQuery({ queryKey: ['pos-credit-enabled'], queryFn: getPosCreditEnabled, staleTime: 60_000, enabled: status === 'authenticated' && role === 'STAFF' });
  // Cấu hình công khai được máy chủ giữ đệm tới 5 phút: vừa bật mùa Noel ở Trung tâm tăng trưởng thì tab Noel có thể hiện chậm tới chừng đó.
  const publicCfg = usePublicConfig(undefined, { enabled: status === 'authenticated' && role === 'ADMIN' });
  const noel = noelTabState(role === 'ADMIN', role === 'ADMIN' && publicCfg.isPending, publicCfg.seasonalTheme);
  const accessQ = useQuery({
    queryKey: ['admin-ops-access'],
    queryFn: getOpsAccess,
    enabled: status === 'authenticated' && role === 'STAFF',
  });
  useEffect(() => {
    const u = readUrlState();
    if (u.tab) setTabState(u.tab);
    if (u.recycling) setOrdersRecycling(u.recycling);
    if (u.pancake) setOrdersPancake(u.pancake);
    // Link/F5 mang trạng thái, hoá đơn hoặc hàng đợi chuyển khoản: gieo cho tab Đơn hàng mở đúng bộ lọc đó.
    if (u.tab === 'orders' && (u.orders.status || u.orders.invoice || u.orders.queue || u.orders.paymentUnlinked || u.orders.guest || u.orders.q || u.orders.from || u.orders.to)) {
      const queueExtra: OrderListExtra | undefined = u.orders.queue
        ? { queue: u.orders.queue, order: queueSort(u.orders.queue) }
        : u.orders.paymentUnlinked
          ? { paymentUnlinked: u.orders.paymentUnlinked, order: 'asc' }
          : undefined;
      const extra = u.orders.guest ? { ...queueExtra, guest: u.orders.guest } : queueExtra;
      setOrderSeed({
        search: u.orders.q,
        n: 1,
        status: u.orders.status || undefined,
        invoice: u.orders.invoice || undefined,
        extra,
        from: u.orders.from || undefined,
        to: u.orders.to || undefined,
      });
    }
  }, []);

  // Chuỗi tìm đơn đã giữ trong tab chỉ đọc khi đã biết tài khoản và kho giữ đúng của tài khoản đó: lúc mount phiên chưa khôi phục xong,
  // đọc sớm có thể đưa chuỗi của người dùng trước (đổi người trên tab nhân đôi) vào ô tìm và vào API.
  const storedOrdersSeeded = useRef(false);
  const userId = user?.id;
  useEffect(() => {
    if (storedOrdersSeeded.current || status !== 'authenticated' || !userId) return;
    storedOrdersSeeded.current = true;
    if (readUrlState().tab !== 'orders') return;
    const stored = readStoredSearch('orders', userId).slice(0, 100);
    if (!stored || (readUrlParam('q') ?? '').trim()) return;
    setOrderSeed((prev) => ({ ...prev, search: prev?.search || stored, n: (prev?.n ?? 0) + 1 }));
  }, [status, userId]);

  // Link mang tab bị cấm (vd KE_TOAN mở ?tab=users) vẫn hiện tab đầu được phép; sửa URL để link gửi tiếp và F5 không mang tab sai.
  // Chỉ chạm khi URL đang đúng là tab bị cấm và state đã nhận nó, để không ghi đè URL trước lượt khôi phục ở trên.
  useEffect(() => {
    if (!initialized || status !== 'authenticated') return;
    if (role !== 'ADMIN' && !(role === 'STAFF' && accessQ.data)) return;
    const allowedTabs: ReadonlySet<Tab> = role === 'ADMIN' ? adminTabs(noel) : staffTabs(accessQ.data?.staffPermissions ?? []);
    if (allowedTabs.has(tab) || readUrlState().tab !== tab) return;
    writeUrlState(fallbackTab(tab, allowedTabs), '', '');
  }, [initialized, status, role, accessQ.data, noel, tab]);

  const setTab = (t: Tab) => {
    setConsignmentSeed(0);
    setExternalSeed(null);
    setDeletionSeed(0);
    setPartnerFailedSeed(0);
    setReportsSeed(0);
    // Tab Chi trả / Yêu cầu thưởng tải lười: đổi sang mục khác trước khi chúng nạp xong thì bộ lọc đã gieo không được kẹt tới lần mở sau.
    if (t !== 'payouts') seedPayoutFilter(null);
    if (t !== 'dealerClaims') seedDealerClaimFilter(null);
    setProductsSeed(null);
    setTabState(t);
    writeUrlState(t, t === 'orders' ? ordersRecycling : '', t === 'orders' ? ordersPancake : '');
    announceHash();
  };
  // Ba hàng đợi dưới đây bỏ `orderSeed` cũ: bộ lọc ngày hay ô tìm của lần mở trước mà còn thì danh sách thiếu đơn so với số trên thẻ.
  const openRecyclingQueue = () => {
    setOrderSeed(null);
    setOrdersRecycling('attention');
    setOrdersPancake('');
    setTabState('orders');
    writeUrlState('orders', 'attention');
  };
  const openSection = (t: Tab, section: string | null) => {
    setTab(t);
    if (section) writeSection(section);
  };
  const openConfig = (section: ConfigSectionId) => openSection('config', section);
  const openPancakeQueue = () => {
    setOrderSeed(null);
    setOrdersRecycling('');
    setOrdersPancake('attention');
    setTabState('orders');
    writeUrlState('orders', '', 'attention');
  };
  const openUnsyncedQueue = () => {
    setOrderSeed(null);
    setOrdersRecycling('');
    setOrdersPancake('unsynced');
    setTabState('orders');
    writeUrlState('orders', '', 'unsynced');
  };
  const openOrderByCode = (code: string) => {
    setOrdersRecycling('');
    setOrdersPancake('');
    setOrderSeed({ search: code, n: Date.now() });
    setTabState('orders');
    writeUrlState('orders', '');
  };
  // Từ hồ sơ khách: toàn bộ đơn của người đó (mới nhất trước), có nhãn tên để biết đang lọc ai.
  const openUserOrders = (userId: string, label: string) => {
    setOrdersRecycling('');
    setOrdersPancake('');
    setOrderSeed({ search: '', n: Date.now(), extra: { userId, order: 'desc' }, userLabel: label });
    setTabState('orders');
    writeUrlState('orders', '');
  };
  const openConsignmentConfirm = () => {
    setConsignmentSeed(Date.now());
    setTabState('merchantProducts');
    writeUrlState('merchantProducts', '');
  };
  // Ba số bán hàng của trang Hôm nay: mỗi số mở màn chi tiết của chính nó, đúng ngày hôm nay (giờ VN).
  const openStat = (stat: TodayStatKey) => {
    if (stat === 'orders') {
      const today = vnTodayKey();
      setOrdersRecycling('');
      setOrdersPancake('');
      setOrderSeed({ search: '', n: Date.now(), from: today, to: today });
      setTabState('orders');
      return writeUrlState('orders', '');
    }
    if (stat === 'revenue') {
      setTab('reports');
      return setReportsSeed(Date.now());
    }
    return setTab('users');
  };
  const openInbox = (k: TabInboxKey) => {
    if (k === 'partnerPushFailed') {
      setTab('opsHealth');
      return setPartnerFailedSeed(Date.now());
    }
    if (k === 'externalPoints') {
      // Thẻ cộng nhiều phần: mở phần có việc đầu tiên (đọc từ số liệu thẻ vừa hiển thị); không biết thì giữ mặc định "Chờ duyệt".
      const parts = qc.getQueryData<OpsInbox>(OPS_INBOX_QUERY_KEY)?.items.find((i) => i.key === 'externalPoints')?.parts;
      setTab('externalClaims');
      return setExternalSeed({ part: firstAttentionPart(parts) ?? 'review', n: Date.now() });
    }
    if (k === 'pancakeAttention') return openPancakeQueue();
    if (k === 'consignmentPending') return openConsignmentConfirm();
    if (k === 'pancakeUnsynced') return openUnsyncedQueue();
    if (k === 'gomdonAttention') return openRecyclingQueue();
    if (k === 'returnsPending' || k === 'returnsToReceive') {
      setReturnsSeed({ filter: k === 'returnsToReceive' ? 'TO_RECEIVE' : 'REQUESTED', n: Date.now() });
      return setTab('returns');
    }
    if (k === 'communityPending' || k === 'communityUnanswered' || k === 'communityReports') {
      setCommunitySeed({ view: k === 'communityUnanswered' ? 'unanswered' : k === 'communityReports' ? 'reports' : 'pending', n: Date.now() });
      return setTab('community');
    }
    if (isWasteInboxKey(k)) {
      setWasteSeed({ ...WASTE_INBOX_SEEDS[k], n: Date.now() });
      return setTab('waste');
    }
    if (k === 'bankTransferToConfirm' || k === 'partnerTransferToConfirm' || k === 'dealerTransferToConfirm' || k === 'ordersToPack') {
      const queue = INBOX_ORDER_QUEUE[k];
      setOrdersRecycling('');
      setOrdersPancake('');
      setOrderSeed({ search: '', n: Date.now(), status: queueStatus(queue), extra: { queue, order: queueSort(queue) } });
      setTabState('orders');
      return writeUrlState('orders', '');
    }
    if (k === 'paymentUnlinked' || k === 'paymentUnlinkedClosed') {
      setOrdersRecycling('');
      setOrdersPancake('');
      setOrderSeed({ search: '', n: Date.now(), extra: { paymentUnlinked: k === 'paymentUnlinked' ? 'open' : 'closed', order: 'asc' } });
      setTabState('orders');
      return writeUrlState('orders', '', '', { ...NO_ORDERS_URL_EXTRAS, paymentUnlinked: k === 'paymentUnlinked' ? 'open' : 'closed' });
    }
    if (k === 'accountDeletionPending') {
      setTab('users');
      return setDeletionSeed(Date.now());
    }
    if (k === 'storefrontsPending') {
      setStorefrontSeed(Date.now());
      return setTab('storefronts');
    }
    if (k === 'productsMissingImage' || k === 'productsUncategorized') {
      setTab('productCategories');
      return setProductsSeed({ n: Date.now(), view: k === 'productsMissingImage' ? 'missingImage' : 'uncategorized' });
    }
    if (k === 'invoicePending') {
      setOrdersRecycling('');
      setOrdersPancake('');
      setOrderSeed({ search: '', n: Date.now(), invoice: 'pending' });
      setTabState('orders');
      return writeUrlState('orders', '');
    }
    const target: Record<
      Exclude<
        TabInboxKey,
        | 'partnerPushFailed'
        | 'ordersToPack'
        | 'pancakeAttention'
        | 'pancakeUnsynced'
        | 'gomdonAttention'
        | 'returnsPending'
        | 'returnsToReceive'
        | 'consignmentPending'
        | 'communityPending'
        | 'communityUnanswered'
        | 'communityReports'
        | 'invoicePending'
        | 'bankTransferToConfirm'
        | 'partnerTransferToConfirm'
        | 'dealerTransferToConfirm'
        | 'paymentUnlinked'
        | 'paymentUnlinkedClosed'
        | 'storefrontsPending'
        | 'accountDeletionPending'
        | 'externalPoints'
        | 'productsMissingImage'
        | 'productsUncategorized'
        | WasteInboxKey
      >,
      Tab
    > = {
      customerRefunds: 'customerRefunds',
      merchantOverdue: 'merchantFulfilment',
      merchantProducts: 'merchantProducts',
      merchantToSettle: 'merchantFulfilment',
      merchantPayoutsPending: 'merchantFulfilment',
      dealerApplications: 'dealers',
      b2bInquiries: 'b2bInquiries',
      dealerClaims: 'dealerClaims',
      dealerClaimsToPay: 'dealerClaims',
      dealerCreditReported: 'dealerAccounts',
      payouts: 'payouts',
      payoutsToPay: 'payouts',
      supportChatUnforwarded: 'supportChat',
      zaloBridgeDown: 'supportChat',
      shiftsPending: 'shiftApproval',
    };
    setTab(target[k]);
  };
  const onRecyclingFilterChange = (r: RecyclingFilter | '') => {
    setOrdersRecycling(r);
    writeUrlState('orders', r, ordersPancake);
  };
  const onPancakeFilterChange = (pf: PancakeFilter | '') => {
    setOrdersPancake(pf);
    writeUrlState('orders', ordersRecycling, pf);
  };

  // Chờ lượt khôi phục phiên chạy xong: render đầu tiên luôn là 'idle' (xem AuthState.initialized),
  // không chờ thì màn "Cần đăng nhập quản trị" chớp lên mỗi lần F5.
  if (!initialized || status === 'loading') return <Center>Đang tải…</Center>;
  if (status !== 'authenticated')
    return (
      <Center>
        Cần đăng nhập quản trị.{' '}
        <Link href="/dang-nhap" className="inline-flex min-h-[44px] items-center font-semibold text-forest-700 underline">Đăng nhập</Link>
      </Center>
    );
  if (role !== 'ADMIN' && role !== 'STAFF') return <Center>Bạn không có quyền truy cập trang quản trị.</Center>;
  if (role === 'STAFF' && accessQ.isLoading) return <Center>Đang tải…</Center>;
  if (role === 'STAFF' && !accessQ.data) return <Center>Không tải được quyền của bạn. Tải lại trang để thử lại.</Center>;

  const isAdmin = role === 'ADMIN';
  const allowed: ReadonlySet<Tab> = isAdmin ? adminTabs(noel) : staffTabs(accessQ.data?.staffPermissions ?? []);
  const groups = adminNavGroups(isAdmin ? adminTabs(noel, true) : allowed, isAdmin, accessQ.data?.staffPermissions ?? []);
  const active: Tab = allowed.has(tab) ? tab : fallbackTab(tab, allowed);
  const navItem = navItemOf(active, allowed);
  const partnerTabs = partnerTabsFor(allowed);
  const canReviewReturns = isAdmin || (accessQ.data?.staffPermissions ?? []).includes('CSKH');
  const canReceiveReturns = isAdmin || (accessQ.data?.staffPermissions ?? []).includes('KHO');
  const returnsDefault: ReturnsFilter = canReceiveReturns && !canReviewReturns ? 'TO_RECEIVE' : 'REQUESTED';
  // Quản trị viên vào màn thu ngân từ mục "Tích điểm tại quầy" trong menu; nhân viên không có mục đó nên giữ nút này.
  // Tab Đổi rác, Đổi trả và Hoàn tiền đặt nút vào hàng tab của mình để việc đầu tiên lên cao.
  const inReturns = active === 'returns' || active === 'customerRefunds';
  const returnsMerged = allowed.has('returns') && allowed.has('customerRefunds');
  const posLink = !isAdmin && posOffQ.data !== false && (
    <Link href="/admin/pos" className="inline-flex min-h-[44px] shrink-0 items-center rounded-control border border-stone-450 bg-stone-0 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 sm:min-h-[36px]">
      Màn thu ngân<span className="hidden sm:inline">&nbsp;(tích điểm tại quầy)</span>
    </Link>
  );

  return (
    <main className="mx-auto max-w-7xl px-4 py-3 sm:py-6">
      {/* Nơi duy nhất giữ nhịp một phút cho hộp việc; các nơi khác chỉ đọc chung khoá. */}
      <OpsInboxPoller enabled={allowed.has('inbox')} />
      <AdminScreenTracker screen={active} />
      <h1 className="sr-only">Quản trị Tubu Tree</h1>
      {posLink && active !== 'waste' && !inReturns && <div className="mb-2 flex justify-end sm:mb-4">{posLink}</div>}
      <div className="lg:flex lg:items-start lg:gap-6">
        <AdminNav
          groups={groups}
          active={navItem}
          onSelect={(k) => { if (isTabKey(k)) setTab(k); }}
          onSearchSelect={(k, query) => {
            if (!isTabKey(k)) return;
            const to = searchTarget(k, query, allowed);
            openSection(to.tab, to.section);
          }}
          onIntent={(k) => {
            if (isTabKey(k)) preloadTab(k);
            if (k === 'returns' && returnsMerged) preloadTab('customerRefunds');
          }}
          summaryBadge={<InboxBadge tab="inbox" enabled={allowed.has('inbox')} />}
          badge={(k) => (!isTabKey(k) && k !== 'guide' ? null : k === 'customerRefunds' ? <CustomerRefundsPendingBadge /> : k === 'returns' && returnsMerged ? <ReturnsRefundsBadge /> : <InboxBadge tab={k} tabs={isTabKey(k) ? tabsOf(k, allowed) : undefined} enabled={allowed.has('inbox')} />)}
        />
        {/* Khối báo lỗi và khung chờ của tab không được chui xuống dưới hàng tab `float-left`. */}
        <div className={`min-w-0 flex-1 lg:mt-0 ${inReturns ? 'mt-3 [&>[role]]:clear-both' : 'mt-4'}`}>
          {/* Các hàng tab đứng ngoài TabErrorBoundary: một tab hỏng hay đang tải mã thì vẫn sang được tab khác. */}
          {inReturns && returnsMerged && (
            <div className="float-left mr-2 [&_[role=tab]]:flex-auto">
              <ReturnsRefundsTabs value={active === 'returns' ? 'returns' : 'customerRefunds'} onChange={setTab} />
            </div>
          )}
          {inReturns && posLink && <div className="float-right ml-2 flex min-h-[50px] items-center">{posLink}</div>}
          {navItem === 'productCategories' && <ProductSectionTabs tab={active} onOpen={openSection} />}
          <CommissionTabs active={active} allowed={allowed} onSelect={setTab} />
          {navItem === 'staffRoster' && <StaffSectionTabs tab={active} onOpen={setTab} />}
          {partnerTabs.some((t) => t.k === active) && <PartnerTabs tabs={partnerTabs} active={active} onSelect={setTab} onRefresh={() => setPartnerRefreshes((n) => n + 1)} inboxEnabled={allowed.has('inbox')} />}
          <DealerTabs active={active} allowed={allowed} onSelect={setTab} inboxEnabled={allowed.has('inbox')} />
          <TabErrorBoundary key={active} tabLabel={TABS.find((t) => t.k === active)?.label ?? ''} onGoHome={!allowed.has('inbox') || active === 'inbox' ? undefined : () => setTab('inbox')}>
          {active === 'inbox' && <OpsInboxTab onOpen={openInbox} onOpenStat={openStat} onOpenHealth={() => setTab('opsHealth')} isAdmin={isAdmin} callsWaitingGuests={!isAdmin && canReviewReturns}/>}
          {active === 'dashboard' && <DashboardTab onSelectTab={setTab} onOpenRecyclingQueue={openRecyclingQueue} onOpenPancakeQueue={openPancakeQueue} onOpenOrder={openOrderByCode} />}
          {active === 'dealers' && <DealersTab />}
          {active === 'b2bInquiries' && <B2bInquiriesTab />}
          {active === 'dealerClaims' && <DealerClaimsTab canReview={isAdmin} />}
          {active === 'dealerAccounts' && <DealerAccountsTab isAdmin={isAdmin} />}
          {active === 'dealerPrices' && <DealerPriceHistoryTab />}
          {active === 'commissionRates' && <CommissionRatesTab />}
          {active === 'productCategories' && <ProductCategoriesTab key={productsSeed?.n ?? 0} initialMissingImage={productsSeed?.view === 'missingImage'} initialUncategorized={productsSeed?.view === 'uncategorized'} canPairRefill={allowed.has('refillPairs')} onOpenImages={allowed.has('catalogQuality') ? () => openSection('catalogQuality', 'thieu-anh') : undefined} />}
          {active === 'engagement' && <EngagementTab />}
          {active === 'externalOrders' && <ExternalOrdersTab isAdmin={isAdmin} ownerId={user?.id} />}
          {active === 'externalClaims' && <ExternalClaimsTab key={externalSeed?.n ?? 0} seed={externalSeed} isAdmin={isAdmin} meId={user?.id} canAct={isAdmin || (accessQ.data?.staffPermissions ?? []).includes('CSKH')} />}
          {active === 'supportChat' && <SupportChatTab isAdmin={isAdmin} onOpenOrder={openOrderByCode} onOpenUserOrders={openUserOrders} />}
          {active === 'community' && <CommunityModerationTab key={communitySeed?.n ?? 0} initialView={communitySeed?.view} isAdmin={isAdmin} />}
          {active === 'payouts' && <PayoutAdminTab canReview={isAdmin} standalone={!allowed.has('commissionRates')} />}
          {active === 'customerRefunds' && <CustomerRefundsTab meId={user?.id} isAdmin={isAdmin} phoneMasked={!(isAdmin || (accessQ.data?.staffPermissions ?? []).some((p) => p === 'CSKH' || p === 'KHO'))} />}
          {active === 'orders' && <OrdersMssBanner url={publicCfg.adminOrdersMssUrl} />}
          {active === 'orders' && (
            <OrdersTab
              key={orderSeed?.n ?? 0}
              initialSearch={orderSeed?.search}
              initialInvoice={orderSeed?.invoice}
              initialStatus={orderSeed?.status}
              initialExtra={orderSeed?.extra}
              initialFrom={orderSeed?.from}
              initialTo={orderSeed?.to}
              initialUserLabel={orderSeed?.userLabel}
              isAdmin={isAdmin}
              canViewProfile={isAdmin || (accessQ.data?.staffPermissions ?? []).includes('CSKH')}
              inboxEnabled={allowed.has('inbox')}
              canFinance={isAdmin || (accessQ.data?.staffPermissions ?? []).includes('KE_TOAN')}
              canWarehouse={isAdmin || (accessQ.data?.staffPermissions ?? []).includes('KHO')}
              canCancel={isAdmin || (accessQ.data?.staffPermissions ?? []).includes('CSKH')}
              recycling={ordersRecycling}
              onRecyclingChange={onRecyclingFilterChange}
              pancake={ordersPancake}
              onPancakeChange={onPancakeFilterChange}
            />
          )}
          {active === 'returns' && (
            <ReturnsTab
              ownerId={user?.id}
              key={`${returnsSeed?.n ?? 0}-${returnsDefault}`}
              initialFilter={returnsSeed?.filter ?? returnsDefault}
              defaultFilter={returnsDefault}
              canReview={canReviewReturns}
              canReceive={canReceiveReturns}
            />
          )}
          {active === 'cashback' && <CashbackTab canReviveRejected={isAdmin} />}
          {active === 'posCredits' && <PosCreditsTab />}
          {/* Mở từ thẻ "Yêu cầu xoá tài khoản": khối này đứng trên danh sách, vì danh sách tải sau sẽ đẩy nó ra khỏi màn hình. */}
          {active === 'users' && isAdmin && deletionSeed > 0 && <AccountDeletionPanel seed={deletionSeed} />}
          {active === 'users' && <AccountMergePanel isAdmin={isAdmin} />}
          {active === 'users' && <UsersTab isAdmin={isAdmin} onOpenOrder={openOrderByCode} onOpenUserOrders={openUserOrders} />}
          {active === 'users' && isAdmin && deletionSeed === 0 && <AccountDeletionPanel seed={deletionSeed} />}
          {active === 'reviews' && <ReviewsTab />}
          {active === 'subscriptions' && <SubscriptionsTab />}
          {active === 'waste' && <WasteTab key={wasteSeed?.n ?? 0} isAdmin={isAdmin} seed={wasteSeed} inboxEnabled={allowed.has('inbox')} trailing={posLink} canFulfil={isAdmin || (accessQ.data?.staffPermissions ?? []).includes('KHO')} />}
          {active === 'config' && <ConfigTab onOpenSupportChat={allowed.has('supportChat') ? () => setTab('supportChat') : undefined} />}
          {active === 'opsHealth' && <OpsHealthTab key={partnerFailedSeed} onOpenOrder={openOrderByCode} isAdmin={isAdmin} partnerFailedFirst={partnerFailedSeed > 0} />}
          {active === 'opsHealth' && <MssConnectionCard />}
          {active === 'opsHealth' && isAdmin && <MssOrderEventsCard />}
          {active === 'opsHealth' && isAdmin && <MssCatalogCard />}
          {active === 'attendance' && <AttendanceTab />}
          {active === 'staffRoster' && <StaffRosterTab meId={user?.id} />}
          {active === 'shiftApproval' && <ShiftApprovalTab />}
          {active === 'payroll' && <PayrollAdminTab />}
          {active === 'coupons' && <CouponsTab onOpenConfig={allowed.has('config') ? () => openConfig('cai-dat-ky-thuat') : undefined} />}
          {active === 'brands' && <BrandsTab />}
          {active === 'storefronts' && <StorefrontsTab key={storefrontSeed} initialStatus={storefrontSeed > 0 ? 'PENDING_APPROVAL' : ''} />}
          {active === 'merchantProducts' && <MerchantProductsTab key={consignmentSeed} focusConsignment={consignmentSeed > 0} />}
          {active === 'merchantFulfilment' && <MerchantFulfilmentTab refreshes={partnerRefreshes} onOpenConsignmentConfirm={openConsignmentConfirm} isAdmin={isAdmin} />}
          {active === 'flashSales' && <FlashSalesTab />}
          {active === 'campaigns' && <CampaignsTab />}
          {active === 'bundles' && <BundlesTab isAdmin={isAdmin} />}
          {active === 'faqs' && <FaqTab />}
          {active === 'contentKit' && <ContentKitTab />}
          {active === 'academy' && <AcademyTab />}
          {active === 'quickReplies' && <QuickReplyTab />}
          {active === 'notificationTemplates' && <NotificationTemplatesTab canEditAll={isAdmin} />}
          {active === 'analytics' && <AnalyticsTab onOpenReports={allowed.has('reports') ? () => setTab('reports') : undefined} />}
          {active === 'launchWatch' && <LaunchWatchTab />}
          {active === 'noel' && noel === 'on' && <NoelMetricsTab />}
          {active === 'growth' && (
            <GrowthHubTab
              onOpenConfig={allowed.has('config') ? () => openConfig('diem-xanh') : undefined}
              onOpenCampaigns={allowed.has('campaigns') ? () => setTab('campaigns') : undefined}
            />
          )}
          {active === 'catalogQuality' && <CatalogQualityTab />}
          {active === 'merchShelves' && <MerchShelvesTab />}
          {active === 'refillPairs' && <RefillPairsTab />}
          {active === 'reports' && <ReportsTab key={reportsSeed} initialPreset={reportsSeed > 0 ? 'today' : undefined} sections={reportSectionsFor(isAdmin, accessQ.data?.staffPermissions ?? [])} />}
          </TabErrorBoundary>
        </div>
      </div>
    </main>
  );
}
