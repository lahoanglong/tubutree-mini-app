'use client';

import dynamic from 'next/dynamic';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Banknote, Check, ChevronDown, ChevronUp, Download, Recycle, Store, TreePine, Trophy } from 'lucide-react';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { readSearchFor, readStoredSearch, readUrlChoice, readUrlParam, rememberSearch, urlSearchValue, useSearchPersistence, useUrlParams } from '@/lib/admin-url-filters';
import { useAuth } from '@/lib/auth-context';
import { formatVnd } from '@/lib/shop-client';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { settleWithin } from '@/lib/settle-within';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { usePressLock } from '@/lib/use-press-lock';
import {
  listDealerApps,
  reviewDealerApp,
  mergeQueuePages,
  nextPageParam,
  type DealerApp,
  listUsers,
  blockUser,
  unblockUser,
  setUserRole,
  type UserRole,
  type AdminUser,
  listOrders,
  getDashboardStats,
  getConfig,
  createCoupon,
  listBrands,
  createBrand,
  updateBrand,
  verifyBrand,
  listBrandProducts,
  linkBrandByName,
  detachBrandProducts,
  listPromotions,
  createPromotion,
  deletePromotion,
  listDealerRewards,
  createDealerReward,
  deleteDealerReward,
  listFlashSalesPage,
  getFlashSale,
  createFlashSale,
  updateFlashSale,
  addFlashSaleItem,
  deleteFlashSale,
  deleteFlashSaleItem,
  listFaqs,
  createFaq,
  updateFaq,
  deleteFaq,
  getContentKit,
  saveContentKit,
  listAcademyCourses,
  createAcademyCourse,
  updateAcademyCourse,
  deleteAcademyCourse,
  addAcademyLesson,
  updateAcademyLesson,
  deleteAcademyLesson,
  listQuickReplies,
  createQuickReply,
  updateQuickReply,
  deleteQuickReply,
  listReturnRequests,
  type AdminBrand,
  type ConfigRow,
  type BrandCert,
  type AdminFlashSaleSummary,
  type AdminFaq,
  type ContentKitFaq,
  type AdminCourse,
  type AdminLesson,
  type AcademyLessonContentType,
  type AdminQuickReply,
  countInvoicePending,
  getOrderStatusCounts,
  getOrderOpsCounts,
  ORDER_QUEUE_VALUES,
  type OrderGuestFilter,
  countRecyclingAttention,
  countPancakeAttention,
  listDealerRewardClaims,
  listPayouts,
  type RecyclingFilter,
  type PancakeFilter,
  type InvoiceFilter,
  type OrderListExtra,
  type OrderQueue,
  type PaymentUnlinkedFilter,
  orderExtraFilters,
  downloadOrdersCsv,
  downloadUsersCsv,
  getOpsAccess,
  type InboxKey,
  type OpsInbox,
  OPS_INBOX_QUERY_KEY,
  invalidateInbox,
  type StaffPermission,
  type AdminOrder,
  getPosCreditEnabled,
} from '@/lib/admin-client';
import { firstAttentionPart } from '@/lib/external-claims';
import { RecyclingBadge, RecyclingPanel } from '@/components/admin/recycling-panel';
import { ImageUrlField } from '@/components/admin/image-url-field';
import {
  PANCAKE_ATTENTION_COUNT_KEY,
  PancakeAttentionBadge,
  PancakeAttentionPanel,
} from '@/components/admin/pancake-attention';
import { PancakeSyncBadge, PancakeSyncPanel } from '@/components/admin/pancake-sync';
import { PaymentUnlinkedBadge, PaymentUnlinkedPanel } from '@/components/admin/payment-unlinked-panel';
import { DealerPaymentPanel } from '@/components/admin/dealer-payment-panel';
import { ClaimCampaignPanel } from '@/components/admin/claim-campaign-panel';
import { FlashItemOrder } from '@/components/admin/flash-item-order';
import { FlashSlotGenerator } from '@/components/admin/flash-slot-generator';
import { DealerCreditPanel } from '@/components/admin/dealer-credit-panel';
import { OrderStatusActions } from '@/components/admin/order-status-actions';
import { ReturnRow } from '@/components/admin/return-request-row';
import { GomdonConfigCard } from '@/components/admin/gomdon-config-card';
import { ConfigItem } from '@/components/admin/config-item';
import { OrdersMssBanner } from './orders-mss-banner';
import { CASHBACK_ENABLED } from '@tubutree/app-core/features';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { isDirectVideoUrl } from '@tubutree/app-core/video-url';
import { useDebounced } from '@/lib/use-debounced';
import { usePublicConfig } from '@/lib/use-public-config';
import { FeatureFlagsCard } from '@/components/admin/feature-flags-card';
import { PendingFeaturesCard } from '@/components/admin/pending-features-card';
import { FoodSyncCard } from '@/components/admin/food-sync-card';
import { PartnerRulesCard } from '@/components/admin/partner-rules-card';
import { ShopInfoCard } from '@/components/admin/shop-info-card';
import { TabErrorBoundary } from '@/components/admin/tab-error-boundary';
import { LoyaltyConfigCard } from '@/components/admin/loyalty-config-card';
import { ConfigToc } from '@/components/admin/config-toc';
import type { QuickEntryTarget } from '@/components/admin/quick-entry-card';
import { CustomerRefundsPendingBadge } from '@/components/admin/customer-refunds-badge';
import { AccountDeletionPanel } from '@/components/admin/account-deletion-panel';
import { AccountMergePanel } from '@/components/admin/account-merge-panel';
import { useConfirm } from '@/components/admin/confirm-dialog';
import { CouponList } from '@/components/admin/coupon-list';
import { CouponAbuseCard } from '@/components/admin/coupon-abuse-card';
import { InvoiceFilterChips } from '@/components/admin/invoice-filter-chips';
import { VnDateInput, VnDateTimeInput, datePresets } from '@/components/admin/vn-date-input';
import { OrderExtraFilters } from '@/components/admin/order-extra-filters';
import { searchEmptyHint } from '@/components/admin/search-empty-hint';
import { OrderInvoiceBreakdown, OrderInvoicePanel, OrderReferralPanel, OrderShippingAddress, OrderStatusHistory } from '@/components/admin/order-detail-extras';
import { DealerTierSelect } from '@/components/admin/dealer-tier-select';
import { ProductPicker, useVariationLabels } from '@/components/admin/product-picker';
import type { PickedItem } from '@/components/admin/search-picker';
import { UserPicker } from '@/components/admin/user-picker';
import {
  BTN_DANGER_OUTLINE,
  BTN_LINK,
  BTN_LINK_DANGER,
  BTN_LINK_MUTED,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SMALL,
  chipClass,
  FIELD_CLASS,
  ListSkeleton,
  LoadError,
  Notice,
  StatCardsSkeleton,
  STICKY_FIRST_TD,
  STICKY_FIRST_TH,
  STICKY_TH,
  TableSkeleton,
  Field,
  INPUT_CLASS,
  ScrollRegion,
  TOUCH_H,
  ToneBadge,
} from '@/components/admin/ui';
import { AdminPagination } from '@/components/admin/admin-pagination';
import { useToastedMessage } from '@/components/admin/admin-toast';
import { reportSectionsFor } from '@/components/admin/report-sections';
import { AdminNav, type NavGroup, type NavItem } from '@/components/admin/admin-nav';
import { OrderBulkBar, OrderSelectBox, useOrderBulkSelection } from '@/components/admin/order-bulk-bar';
import { PickListFilterButton } from '@/components/admin/order-pick-list';
import type { BulkStatusTarget } from '@/lib/admin-bulk-ops-client';
import { InboxBadge, OpsInboxTab, type TodayStatKey } from '@/components/admin/ops-inbox-tab';
import { seedDealerClaimFilter, seedPayoutFilter } from '@/components/admin/inbox-filter-seeds';
import { OpsInboxPoller, useOpsInbox } from '@/components/admin/use-ops-inbox';
import { COUPON_END_PAST_MESSAGE, isCouponEndPast, vnTodayKey } from '@/lib/admin-reports';
import { vnLocalToIso, isoToVnLocal } from '@/lib/admin-campaign-form';
import { FLASH_SALE_PAGE_SIZE, flashSaleState, flashWindowOrderError, type FlashSaleFilter, type FlashSaleState } from '@/lib/admin-flash-sale';
import type { WasteSeed } from '@/components/admin/waste-tab';
import type { ExternalClaimsSeed } from '@/components/admin/external-claims-tab';
import type { CommunityView } from '@/components/admin/community-moderation-tab';
import { DealerAppImage } from '@/components/admin/dealer-app-image';
import { UserDetailDrawer } from '@/components/admin/user-detail-drawer';
import { OrderStaffNotePanel } from '@/components/admin/order-staff-note';
import { UsersList, USER_ROLE_LABELS } from '@/components/admin/users-list';
import { SideDrawer, useNarrowScreen } from '@/components/admin/side-drawer';
import { ORDER_STATUS_LABELS, PAYMENT_METHOD_LABELS } from '@/lib/export-csv';
import { DEALER_APP_FILTERS, dealerAppStatusLabel } from '@/lib/dealer-applications';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { isRefundInProgress, orderPaymentStatusShort, shippingStatusLabel } from '@/lib/order-view';
import { OrderPaymentSummary } from '@/components/admin/order-payment-summary';
import { OrderCancellationLine, OrderGuestBadge, OrderOpsStrip, OrderPaymentDeadline, orderCustomerPhone, type OrderOpsKey } from '@/components/admin/order-ops';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { hasVisibleText, isPhoneInput, stripInvisible } from '@/lib/admin-visible-text';
import { STAFF_USER_MAX_PAGE, staffUserSearchProblem } from '@/lib/staff-user-search';
import { VND_AMOUNT_ERROR, couponValueProblem, vndInvalid, vndNum, vndNumOpt } from '@/lib/vnd-amount';

type Tab =
  | 'inbox'
  | 'opsHealth'
  | 'waste'
  | 'attendance'
  | 'staffRoster'
  | 'shiftApproval'
  | 'payroll'
  | 'dashboard'
  | 'dealers'
  | 'dealerClaims'
  | 'dealerAccounts'
  | 'dealerPrices'
  | 'commissionRates'
  | 'productCategories'
  | 'engagement'
  | 'community'
  | 'supportChat'
  | 'payouts'
  | 'customerRefunds'
  | 'orders'
  | 'externalOrders'
  | 'externalClaims'
  | 'returns'
  | 'users'
  | 'config'
  | 'coupons'
  | 'brands'
  | 'flashSales'
  | 'campaigns'
  | 'bundles'
  | 'faqs'
  | 'contentKit'
  | 'academy'
  | 'quickReplies'
  | 'notificationTemplates'
  | 'merchantProducts'
  | 'storefronts'
  | 'merchantFulfilment'
  | 'cashback'
  | 'posCredits'
  | 'reviews'
  | 'subscriptions'
  | 'analytics'
  | 'launchWatch'
  | 'noel'
  | 'growth'
  | 'catalogQuality'
  | 'merchShelves'
  | 'refillPairs'
  | 'reports';
// Mọi tab có tệp riêng trừ trang vào mặc định (Việc cần xử lý) tải khi mở tab: gói đầu của /admin không chứa mã của cả 60 tab.
const tabLoading = () => <ListSkeleton label="Đang tải" rows={5} />;
const DealerClaimsTab = dynamic(() => import('@/components/admin/dealer-claims-tab').then((m) => m.DealerClaimsTab), { loading: tabLoading });
const DealerAccountsTab = dynamic(() => import('@/components/admin/dealer-accounts-tab').then((m) => m.DealerAccountsTab), { loading: tabLoading });
const DealerPriceHistoryTab = dynamic(() => import('@/components/admin/dealer-price-history-tab').then((m) => m.DealerPriceHistoryTab), { loading: tabLoading });
const CommissionRatesTab = dynamic(() => import('@/components/admin/commission-rates-tab').then((m) => m.CommissionRatesTab), { loading: tabLoading });
const ProductCategoriesTab = dynamic(() => import('@/components/admin/product-categories-tab').then((m) => m.ProductCategoriesTab), { loading: tabLoading });
const EngagementTab = dynamic(() => import('@/components/admin/engagement-tab').then((m) => m.EngagementTab), { loading: tabLoading });
const ExternalOrdersTab = dynamic(() => import('@/components/admin/external-orders-tab').then((m) => m.ExternalOrdersTab), { loading: tabLoading });
const ExternalClaimsTab = dynamic(() => import('@/components/admin/external-claims-tab').then((m) => m.ExternalClaimsTab), { loading: tabLoading });
const SupportChatTab = dynamic(() => import('@/components/admin/support-chat-tab').then((m) => m.SupportChatTab), { loading: tabLoading });
const PayoutAdminTab = dynamic(() => import('@/components/admin/payout-admin-tab').then((m) => m.PayoutAdminTab), { loading: tabLoading });
const CustomerRefundsTab = dynamic(() => import('@/components/admin/customer-refunds-tab').then((m) => m.CustomerRefundsTab), { loading: tabLoading });
const CashbackTab = dynamic(() => import('@/components/admin/cashback-tab').then((m) => m.CashbackTab), { loading: tabLoading });
const PosCreditsTab = dynamic(() => import('@/components/admin/pos-credits-tab').then((m) => m.PosCreditsTab), { loading: tabLoading });
const ReviewsTab = dynamic(() => import('@/components/admin/reviews-tab').then((m) => m.ReviewsTab), { loading: tabLoading });
const SubscriptionsTab = dynamic(() => import('@/components/admin/subscriptions-tab').then((m) => m.SubscriptionsTab), { loading: tabLoading });
const OpsHealthTab = dynamic(() => import('@/components/admin/ops-health-tab').then((m) => m.OpsHealthTab), { loading: tabLoading });
const CampaignReadinessCard = dynamic(() => import('./campaign-readiness-card').then((m) => m.CampaignReadinessCard));
const CustomerRetentionCard = dynamic(() => import('./customer-retention-card').then((m) => m.CustomerRetentionCard));
const ZonesReadinessCard = dynamic(() => import('./zones-readiness-card').then((m) => m.ZonesReadinessCard));
const ZoneCheckoutFunnelCard = dynamic(() => import('./zone-checkout-funnel-card').then((m) => m.ZoneCheckoutFunnelCard));
const MssConnectionCard = dynamic(() => import('./mss-connection-card').then((m) => m.MssConnectionCard));
const MssOrderEventsCard = dynamic(() => import('./mss-order-events-card').then((m) => m.MssOrderEventsCard));
const MssCatalogCard = dynamic(() => import('./mss-catalog-card').then((m) => m.MssCatalogCard));
const AttendanceTab = dynamic(() => import('@/components/admin/attendance-tab').then((m) => m.AttendanceTab), { loading: tabLoading });
const StaffRosterTab = dynamic(() => import('@/components/admin/staff-roster-tab').then((m) => m.StaffRosterTab), { loading: tabLoading });
const ShiftApprovalTab = dynamic(() => import('@/components/admin/shift-approval-tab').then((m) => m.ShiftApprovalTab), { loading: tabLoading });
const PayrollAdminTab = dynamic(() => import('@/components/admin/payroll-admin-tab').then((m) => m.PayrollAdminTab), { loading: tabLoading });
const StorefrontsTab = dynamic(() => import('@/components/admin/storefronts-tab').then((m) => m.StorefrontsTab), { loading: tabLoading });
const MerchantProductsTab = dynamic(() => import('@/components/admin/merchant-products-tab').then((m) => m.MerchantProductsTab), { loading: tabLoading });
const MerchantFulfilmentTab = dynamic(() => import('@/components/admin/merchant-fulfilment-tab').then((m) => m.MerchantFulfilmentTab), { loading: tabLoading });
const CampaignsTab = dynamic(() => import('@/components/admin/campaigns-tab').then((m) => m.CampaignsTab), { loading: tabLoading });
const BundlesTab = dynamic(() => import('@/components/admin/bundles-tab').then((m) => m.BundlesTab), { loading: tabLoading });
const NotificationTemplatesTab = dynamic(() => import('@/components/admin/notification-templates-tab').then((m) => m.NotificationTemplatesTab), { loading: tabLoading });
const AnalyticsTab = dynamic(() => import('./analytics-tab').then((m) => m.AnalyticsTab), { loading: tabLoading });
const LaunchWatchTab = dynamic(() => import('@/components/admin/launch-watch-tab').then((m) => m.LaunchWatchTab), { loading: tabLoading });
const NoelMetricsTab = dynamic(() => import('@/components/admin/noel-metrics-tab').then((m) => m.NoelMetricsTab), { loading: tabLoading });
const GrowthHubTab = dynamic(() => import('./growth-hub/growth-hub-tab').then((m) => m.GrowthHubTab), { loading: tabLoading });
const PricingPreviewCard = dynamic(() => import('./pricing-preview-card').then((m) => m.PricingPreviewCard));
const CatalogPriceSheet = dynamic(() => import('./catalog-price-sheet').then((m) => m.CatalogPriceSheet));
const CatalogQualityTab = dynamic(() => import('./catalog-quality-tab').then((m) => m.CatalogQualityTab), { loading: tabLoading });
const MerchShelvesTab = dynamic(() => import('@/components/admin/merch-shelves/merch-shelves-tab').then((m) => m.MerchShelvesTab), { loading: tabLoading });
const RefillPairsTab = dynamic(() => import('@/components/admin/refill-pairs/refill-pairs-tab').then((m) => m.RefillPairsTab), { loading: tabLoading });
const ReportsTab = dynamic(() => import('@/components/admin/reports-tab').then((m) => m.ReportsTab), { loading: tabLoading });
const WasteTab = dynamic(() => import('@/components/admin/waste-tab').then((m) => m.WasteTab), { loading: tabLoading });
const CommunityModerationTab = dynamic(() => import('@/components/admin/community-moderation-tab').then((m) => m.CommunityModerationTab), { loading: tabLoading });

/** Từ khoá của mục Cấu hình: chủ gõ theo cách gọi hằng ngày ("bật tắt", "cờ", "win-back"...) cũng ra mục này. */
const CONFIG_KEYWORDS = 'cài đặt bật tắt tính năng cờ flag win-back winback zalo đăng nhập điểm xanh thông tin cửa hàng luật đối tác hoa hồng tham số json kỹ thuật cấu hình';

/**
 * Mục quản trị theo nhóm việc (ADMINOPS-13): trước đây là một dải 24 tab cuộn ngang. Khoá `k` giữ nguyên để link cũ
 * (`/admin?tab=orders&pancake=attention`...) vẫn mở đúng chỗ.
 */
const NAV_GROUPS: NavGroup<Tab>[] = [
  {
    label: 'Hay dùng',
    quick: true,
    items: [
      { k: 'inbox', label: 'Hôm nay', total: true },
      { k: 'orders', label: 'Đơn hàng' },
      { k: 'productCategories', label: 'Sản phẩm' },
      { k: 'users', label: 'Người dùng' },
      { k: 'supportChat', label: 'Chat CSKH' },
      { k: 'community', label: 'Cộng đồng' },
      { k: 'coupons', label: 'Mã giảm giá' },
      { k: 'waste', label: 'Đổi rác' },
      { k: 'storefronts', label: 'Gian hàng' },
      { k: 'merchantProducts', label: 'Duyệt SP đối tác' },
      { k: 'dealers', label: 'Đại lý' },
    ],
  },
  {
    label: 'Tổng quan',
    items: [
      { k: 'dashboard', label: 'Tổng quan chỉ số' },
      { k: 'growth', label: 'Trung tâm tăng trưởng', keywords: 'phễu chuyển đổi quay lại mua lần 2 game công tắc game ghép cặp đoán xuất xứ giỏ đúng việc chọn chuẩn xanh căn bếp không nhựa điểm danh trần điểm xanh hộ chiếu xanh mời bạn mss zalo banner miễn phí giao quà tặng 0đ' },
      { k: 'analytics', label: 'Giữ chân khách & chỉ số chính' },
      { k: 'launchWatch', label: 'Theo dõi 72h sau launch', keywords: 'launch phễu đổi rác gian lận đơn thứ hai 72 giờ' },
      { k: 'noel', label: 'Noel', keywords: 'noel giáng sinh cây thông tuyết lịch quà trang trí thiệp quay lại hôm sau game thưởng' },
      { k: 'reports', label: 'Báo cáo' },
    ],
  },
  {
    label: 'Bán hàng',
    items: [
      { k: 'productCategories', label: 'Sản phẩm', keywords: 'ảnh mô tả sửa sản phẩm danh mục ẩn hiện nổi bật' },
      { k: 'catalogQuality', label: 'Kiểm tra catalog', keywords: 'chất lượng catalog thiếu ảnh ảnh lệch tên mô tả trống pancake kiểm tra csv tồn kho giả biến thể giá 0 mô tả AI thống kê AI tư vấn' },
      { k: 'merchShelves', label: 'Xếp kệ', keywords: 'ghim món đầu kệ trang chủ bán chạy danh mục gợi ý hôm nay tubu chọn cho bạn sắp xếp nổi bật lối vào trống' },
      { k: 'refillPairs', label: 'Cặp Refill', keywords: 'refill túi can đổi chai ghép cặp mua lại món quen giỏ dung tích 10L' },
      { k: 'orders', label: 'Đơn hàng' },
      { k: 'externalOrders', label: 'Đơn ngoài app' },
      { k: 'returns', label: 'Đổi / Trả' },
      { k: 'customerRefunds', label: 'Hoàn tiền khách' },
      ...(CASHBACK_ENABLED ? [{ k: 'cashback' as const, label: 'Hoàn tiền sàn ngoài' }] : []),
      { k: 'subscriptions', label: 'Gói định kỳ' },
    ],
  },
  {
    label: 'Khách hàng',
    items: [
      { k: 'users', label: 'Người dùng' },
      { k: 'reviews', label: 'Đánh giá' },
      { k: 'community', label: 'Cộng đồng' },
      { k: 'supportChat', label: 'Chat CSKH' },
      { k: 'quickReplies', label: 'CSKH mẫu tin nhanh' },
    ],
  },
  {
    label: 'Khuyến mãi và điểm',
    items: [
      { k: 'coupons', label: 'Mã giảm giá' },
      { k: 'flashSales', label: 'Giờ vàng' },
      { k: 'posCredits', label: 'Tích điểm tại quầy', keywords: 'điểm xanh sổ quầy thu ngân cộng điểm cửa hàng pos' },
      { k: 'externalClaims', label: 'Tích điểm đơn sàn', keywords: 'điểm xanh shopee lazada tiktok sàn ảnh đơn khách gửi duyệt ảnh đơn' },
      { k: 'campaigns', label: 'Chiến dịch' },
      { k: 'bundles', label: 'Combo và mua kèm' },
    ],
  },
  {
    label: 'Đổi rác và game',
    items: [
      { k: 'waste', label: 'Đổi rác' },
      { k: 'engagement', label: 'Nhiệm vụ' },
    ],
  },
  {
    label: 'Đại lý và đối tác',
    items: [
      { k: 'dealers', label: 'Đại lý' },
      { k: 'dealerClaims', label: 'Thưởng đại lý' },
      { k: 'dealerAccounts', label: 'Đại lý & công nợ' },
      { k: 'dealerPrices', label: 'Lịch sử giá đại lý' },
      { k: 'commissionRates', label: 'Hoa hồng & giá sỉ' },
      { k: 'payouts', label: 'Thuế TNCN hoa hồng' },
      { k: 'merchantProducts', label: 'Duyệt SP đối tác' },
      { k: 'merchantFulfilment', label: 'Đơn đối tác & đối soát' },
      { k: 'storefronts', label: 'Gian hàng' },
      { k: 'brands', label: 'Nhãn hàng' },
    ],
  },
  {
    label: 'Nội dung',
    items: [
      { k: 'faqs', label: 'Câu hỏi thường gặp' },
      { k: 'contentKit', label: 'Bộ nội dung CTV' },
      { k: 'academy', label: 'Học viện CTV' },
      { k: 'notificationTemplates', label: 'Mẫu thông báo', keywords: 'zns zalo mã mẫu tin nhắn thông báo template' },
    ],
  },
  {
    label: 'Nhân sự',
    items: [
      { k: 'staffRoster', label: 'Nhân sự & quyền', keywords: 'nhân viên phân quyền nhóm quyền cskh kho marketing kế toán gán quyền vai trò' },
      { k: 'shiftApproval', label: 'Duyệt ca' },
      { k: 'payroll', label: 'Lương' },
      { k: 'attendance', label: 'Chấm công' },
    ],
  },
  {
    label: 'Cài đặt',
    items: [
      { k: 'config', label: 'Cấu hình', keywords: CONFIG_KEYWORDS },
      { k: 'opsHealth', label: 'Sức khoẻ hệ thống', keywords: 'sức khoẻ hệ thống lỗi cron zalo mss pancake kết nối chậm cảnh báo giám sát trạng thái' },
    ],
  },
];
const TABS = NAV_GROUPS.flatMap((g) => g.items);
const DEFAULT_TAB: Tab = 'inbox';

/** Mục menu dẫn sang trang riêng, không phải tab: nên không nằm trong `Tab`, `NAV_GROUPS` hay `STAFF_TABS` mà chỉ gắn vào menu của ADMIN (xem `adminNavGroups`). */
type AdminPageKey = 'catalogWpImages' | 'ecoFacts' | 'searchTerms' | 'guide' | 'goLive' | 'stockReconcile' | 'restockPlan' | 'packingDesk' | 'shortLinks' | 'eventWheel' | 'campaignWatch';
type NavKey = Tab | AdminPageKey;
const ADMIN_PAGE_KEYS: ReadonlySet<NavKey> = new Set<AdminPageKey>(['catalogWpImages', 'ecoFacts', 'searchTerms', 'guide', 'goLive', 'stockReconcile', 'restockPlan', 'packingDesk', 'shortLinks', 'eventWheel', 'campaignWatch']);
/** Trang riêng có API mở thêm cho một nhóm nhân viên (`@AllowStaff`): nhân viên có nhóm đó cũng thấy lối vào, miễn mục neo nằm trong menu của họ. */
type AdminPageLink = NavItem<NavKey> & { staff?: StaffPermission };
const isTabKey = (k: NavKey): k is Tab => !ADMIN_PAGE_KEYS.has(k);

/**
 * Trang riêng chỉ ADMIN mở được (API của chúng chỉ nhận ADMIN), xếp ngay sau mục tab neo: bổ sung ảnh dưới "Kiểm tra catalog" (API ảnh WordPress),
 * Sự thật xanh, Từ khoá tìm kiếm và Cẩm nang cuối nhóm Nội dung (`admin/eco-facts`, `admin/search-synonyms`, `admin/articles`), Bảng kiểm Giờ G ngay sau "Sức khoẻ hệ thống" (`admin/golive`).
 * Cẩm nang có `staff: 'MARKETING'`: nhân viên nhóm đó soạn và gửi duyệt, chỉ ADMIN đăng.
 */
const ADMIN_PAGE_LINKS: Partial<Record<Tab, AdminPageLink[]>> = {
  catalogQuality: [
    {
      k: 'catalogWpImages',
      label: 'Bổ sung ảnh hàng loạt',
      href: '/admin/catalog-wp-images',
      keywords: 'ảnh sản phẩm thiếu ảnh kéo thả dán ảnh duyệt ảnh wordpress tubutree.com tải ảnh đại diện',
    },
  ],
  notificationTemplates: [
    {
      k: 'ecoFacts',
      label: 'Sự thật xanh',
      href: '/admin/su-that-xanh',
      keywords: 'sự thật xanh nhãn xanh bao bì nhựa gram can refill trả vỏ nguồn giấy tờ hộ chiếu xanh eco facts điểm cộng xanh',
    },
    {
      k: 'searchTerms',
      label: 'Từ khoá tìm kiếm',
      href: '/admin/tu-khoa-tim',
      keywords: 'từ khoá tìm kiếm từ đồng nghĩa ô tìm gõ sai tìm phổ biến cụm dự phòng synonym',
    },
    {
      k: 'guide',
      label: 'Cẩm nang',
      href: '/admin/cam-nang',
      staff: 'MARKETING',
      keywords: 'cẩm nang bài viết blog seo mẹo hướng dẫn quà tết đăng bài nháp tubutree.com/cam-nang',
    },
    {
      k: 'eventWheel',
      label: 'Sự kiện quay quà',
      href: '/admin/su-kien-quay-qua',
      keywords: 'sự kiện quay quà vòng quay giáng sinh noel tết 8/3 20/10 túi quà nhiệm vụ follow',
    },
    {
      k: 'shortLinks',
      label: 'Link rút gọn',
      href: '/admin/link-ngan',
      keywords: 'link rút gọn tubutree.com/t mã qr rút gọn đường dẫn gửi tin thu hồi link utm',
    },
  ],
  returns: [
    {
      k: 'stockReconcile',
      label: 'Đối soát tồn Pancake',
      href: '/admin/doi-soat-kho',
      staff: 'KHO',
      keywords: 'đối soát tồn kho pancake lệch tồn âm tồn chưa gắn pancake biến thể sku đồng bộ kho',
    },
    {
      k: 'restockPlan',
      label: 'Kế hoạch nhập hàng',
      href: '/admin/doi-soat-kho?tab=nhap-hang',
      staff: 'KHO',
      keywords: 'kế hoạch nhập hàng đặt hàng nhà cung cấp ncc sắp hết hàng tốc độ bán đủ bán báo hàng về chuông khách chờ file csv',
    },
    {
      k: 'packingDesk',
      label: 'Quét đóng gói',
      href: '/admin/dong-goi',
      staff: 'KHO',
      keywords: 'quét đóng gói quét mã đơn mã vận đơn chụp ảnh gói hàng kho đóng hàng tra mã',
    },
  ],
  opsHealth: [
    {
      k: 'goLive',
      label: 'Bảng kiểm Giờ G',
      href: '/admin/gio-g',
      keywords: 'giờ g go-live mở bán sẵn sàng đơn thử pilot dọn đơn thử kịch bản migration hmac zns pancake gomdon bộ công thương',
    },
    {
      k: 'campaignWatch',
      label: 'Theo dõi 12.12',
      href: '/admin/theo-doi-1212',
      keywords: 'theo dõi 12.12 chiến dịch đơn theo giờ thanh toán lỗi món bán nhiều hàng sắp hết lỗi khách người trực',
    },
  ],
};

/** Menu theo quyền: chỉ mục `allowed` mở được; ADMIN (và nhân viên có nhóm `staff` của link) có thêm lối vào các trang riêng của `ADMIN_PAGE_LINKS` ngay sau mục neo. */
function adminNavGroups(allowed: ReadonlySet<Tab>, isAdmin: boolean, perms: readonly string[] = []): NavGroup<NavKey>[] {
  const pageLinks = (k: Tab): NavItem<NavKey>[] =>
    (ADMIN_PAGE_LINKS[k] ?? []).filter((l) => isAdmin || (l.staff !== undefined && perms.includes(l.staff)));
  // ADMIN: "Cấu hình" (Bật/tắt tính năng...) lên nhóm "Hay dùng" ngay sau "Hôm nay", để khỏi mở nhóm "Cài đặt" gập ở cuối menu. Nhân viên không đổi.
  const configShortcut = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.k === 'config');
  return NAV_GROUPS.map((g) => {
    const items = g.items.filter((i) => allowed.has(i.k)).flatMap((i): NavItem<NavKey>[] => [i, ...pageLinks(i.k)]);
    if (isAdmin && g.quick && configShortcut && allowed.has('config')) items.splice(Math.min(1, items.length), 0, configShortcut);
    return { ...g, items };
  }).filter((g) => g.items.length > 0);
}

/**
 * Mục nhân viên (STAFF) mở được theo nhóm việc — khớp các route @AllowStaff ở API (staff-permissions.matrix.spec.ts);
 * mọi nhân viên đều mở được tab Đổi rác (hàng đợi kho, màn đếm và quà chờ nhận; route /admin/waste/requests và /admin/waste/gift-redemptions mở cho STAFF, spec 16.2).
 */
const STAFF_TABS: Record<'BASE' | StaffPermission, Tab[]> = {
  BASE: ['waste'],
  CSKH: ['inbox', 'orders', 'externalOrders', 'externalClaims', 'returns', 'users', 'quickReplies', 'community', 'supportChat'],
  KHO: ['inbox', 'orders', 'returns'],
  MARKETING: ['inbox', 'reports', 'community', 'coupons', 'flashSales', 'campaigns', 'bundles', 'merchShelves', 'refillPairs', 'faqs', 'contentKit', 'academy', 'notificationTemplates'],
  KE_TOAN: ['inbox', 'orders', 'externalClaims', 'reports', 'merchantFulfilment', 'customerRefunds', 'cashback', 'dealerClaims', 'dealerAccounts', 'payouts'],
};
type WasteInboxKey =
  | 'wasteToCount'
  | 'wasteUnmatched'
  | 'wasteBlockedPending'
  | 'wastePointsPending'
  | 'wastePerksPending'
  | 'wasteTransitOverdue'
  | 'wasteGiftOverdue'
  | 'wasteOrderMismatch';
const WASTE_INBOX_SEEDS: Record<WasteInboxKey, Omit<WasteSeed, 'n'>> = {
  wasteToCount: { section: 'requests', preset: 'toCount' },
  wasteUnmatched: { section: 'requests', preset: 'unmatched' },
  wasteBlockedPending: { section: 'requests', preset: 'customerBlocked' },
  wastePointsPending: { section: 'points', preset: 'pending' },
  wastePerksPending: { section: 'points', preset: 'perk' },
  wasteTransitOverdue: { section: 'requests', preset: 'transitOverdue' },
  wasteGiftOverdue: { section: 'gifts', preset: 'overdue' },
  wasteOrderMismatch: { section: 'requests', preset: 'orderMismatch' },
};
const isWasteInboxKey = (k: InboxKey): k is WasteInboxKey => k in WASTE_INBOX_SEEDS;

function staffTabs(perms: readonly string[]): Set<Tab> {
  const out = new Set<Tab>(STAFF_TABS.BASE);
  for (const p of perms) for (const t of STAFF_TABS[p as StaffPermission] ?? []) out.add(t);
  return out;
}

const TAB_KEYS = new Set<Tab>(TABS.map((t) => t.k));
const ALL_TABS: ReadonlySet<Tab> = TAB_KEYS;
const ALL_TABS_WITHOUT_NOEL: ReadonlySet<Tab> = new Set([...TAB_KEYS].filter((k) => k !== 'noel'));

/**
 * Tab Noel chỉ có khi giao diện mùa đang là Noel (`theme.seasonal`, cùng khoá nhóm "Giao diện theo mùa" ở Trung tâm tăng trưởng). Đọc
 * `seasonalTheme` của cấu hình công khai (vài trăm byte, Trang chủ đã tải sẵn) chứ không tải cả bảng cấu hình admin chỉ để biết một khoá.
 */
type NoelTabState = 'on' | 'off' | 'loading';
function noelTabState(isAdmin: boolean, loading: boolean, seasonalTheme: string | undefined): NoelTabState {
  if (!isAdmin) return 'off';
  if (loading) return 'loading';
  return seasonalTheme === 'christmas' ? 'on' : 'off';
}
/**
 * Tab ADMIN được mở. Đang tải cấu hình thì Noel vẫn được mở (link `?tab=noel` không bị đá về tab đầu và ghi đè URL) nhưng chưa vào menu (`forMenu`):
 * tải xong mà mùa không phải Noel thì tab biến mất.
 */
function adminTabs(noel: NoelTabState, forMenu = false): ReadonlySet<Tab> {
  return noel === 'on' || (noel === 'loading' && !forMenu) ? ALL_TABS : ALL_TABS_WITHOUT_NOEL;
}

/** Tab đầu tiên (theo thứ tự thanh bên) mà người xem được phép mở; nơi rơi về khi URL xin tab bị cấm. */
function firstAllowedTab(allowed: ReadonlySet<Tab>): Tab {
  return TABS.find((t) => allowed.has(t.k))?.k ?? DEFAULT_TAB;
}

/**
 * Tab + bộ lọc đơn nằm trên URL (`/admin?tab=orders&recycling=attention`) để gửi link cho đồng nghiệp,
 * F5 không mất chỗ đang xem. Đọc window.location sau khi mount (không dùng useSearchParams — trang
 * client thuần, tránh bắt buộc Suspense boundary khi build).
 */
type OrdersUrlExtras = { status: string; invoice: InvoiceFilter | ''; queue: OrderQueue | ''; paymentUnlinked: PaymentUnlinkedFilter | ''; guest: OrderGuestFilter | ''; q: string; from: string; to: string };
const NO_ORDERS_URL_EXTRAS: OrdersUrlExtras = { status: '', invoice: '', queue: '', paymentUnlinked: '', guest: '', q: '', from: '', to: '' };
const URL_DAY = /^\d{4}-\d{2}-\d{2}$/;

function readUrlState(userId?: string): { tab: Tab | null; recycling: RecyclingFilter | ''; pancake: PancakeFilter | ''; orders: OrdersUrlExtras } {
  if (typeof window === 'undefined') return { tab: null, recycling: '', pancake: '', orders: NO_ORDERS_URL_EXTRAS };
  const sp = new URLSearchParams(window.location.search);
  const t = sp.get('tab');
  const r = sp.get('recycling');
  const p = sp.get('pancake');
  const s = sp.get('status');
  const i = sp.get('invoice');
  const q = sp.get('queue');
  const pu = sp.get('paymentUnlinked');
  const g = sp.get('guest');
  const qText = ((sp.get('q') ?? '').trim() || readStoredSearch('orders', userId)).slice(0, 100);
  const fromDay = sp.get('from') ?? '';
  const toDay = sp.get('to') ?? '';
  return {
    tab: t && TAB_KEYS.has(t as Tab) ? (t as Tab) : null,
    recycling: r === 'attention' || r === 'all' ? r : '',
    pancake: p === 'attention' || p === 'unsynced' ? p : '',
    orders: {
      status: s && ORDER_STATUS_CHIPS.some((c) => c.k === s) ? s : '',
      invoice: i === 'pending' || i === 'issued' || i === 'all' ? i : '',
      queue: q && (ORDER_QUEUE_VALUES as readonly string[]).includes(q) ? (q as OrderQueue) : '',
      paymentUnlinked: pu === 'open' || pu === 'closed' ? pu : '',
      guest: g === 'web' ? g : '',
      q: qText,
      from: URL_DAY.test(fromDay) ? fromDay : '',
      to: URL_DAY.test(toDay) ? toDay : '',
    },
  };
}

function writeUrlState(tab: Tab, recycling: RecyclingFilter | '', pancake: PancakeFilter | '' = '', orders: OrdersUrlExtras = NO_ORDERS_URL_EXTRAS) {
  if (typeof window === 'undefined') return;
  const sp = new URLSearchParams();
  if (tab !== DEFAULT_TAB) sp.set('tab', tab);
  if (tab === 'orders' && recycling) sp.set('recycling', recycling);
  if (tab === 'orders' && pancake) sp.set('pancake', pancake);
  if (tab === 'orders' && orders.status) sp.set('status', orders.status);
  if (tab === 'orders' && orders.invoice) sp.set('invoice', orders.invoice);
  if (tab === 'orders' && orders.queue) sp.set('queue', orders.queue);
  if (tab === 'orders' && orders.paymentUnlinked) sp.set('paymentUnlinked', orders.paymentUnlinked);
  if (tab === 'orders' && orders.guest) sp.set('guest', orders.guest);
  if (tab === 'orders' && urlSearchValue(orders.q)) sp.set('q', urlSearchValue(orders.q));
  if (tab === 'orders' && orders.from) sp.set('from', orders.from);
  if (tab === 'orders' && orders.to) sp.set('to', orders.to);
  const qs = sp.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
}

/** Hàng đợi chờ tiền xem cũ nhất trước (sắp hết hạn); đơn đã tự huỷ xem mới nhất trước. */
const queueSort = (q: OrderQueue): 'asc' | 'desc' => (q === 'bank_transfer_overdue_cancelled' ? 'desc' : 'asc');
/** Trạng thái đi kèm hàng đợi: chờ tiền là PENDING_PAYMENT, tự huỷ quá hạn là CANCELLED. */
const queueStatus = (q: OrderQueue) => (q === 'bank_transfer_overdue_cancelled' ? 'CANCELLED' : 'PENDING_PAYMENT');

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
  const [reportsSeed, setReportsSeed] = useState(0);
  const [externalSeed, setExternalSeed] = useState<ExternalClaimsSeed | null>(null);
  const [communitySeed, setCommunitySeed] = useState<{ view: CommunityView; n: number } | null>(null);
  const [wasteSeed, setWasteSeed] = useState<WasteSeed | null>(null);
  const [returnsSeed, setReturnsSeed] = useState<{ filter: ReturnsFilter; n: number } | null>(null);
  const [consignmentSeed, setConsignmentSeed] = useState(0);
  const role = user?.role;
  // Nhân viên: nhóm việc đọc lại từ API (JwtStrategy đọc DB) — gán/gỡ nhóm có hiệu lực mà không cần đăng nhập lại.
  // Cờ tích điểm tại quầy đang tắt thì không mời vào màn thu ngân; chưa biết (đang tải hoặc lỗi) thì vẫn hiện để nhân viên quầy không mất lối vào.
  // Chỉ hỏi sau khi có phiên: trước đó /me/loyalty/member-card trả 401 ở mỗi lần mở /admin (token chưa được làm mới xong).
  const posOffQ = useQuery({ queryKey: ['pos-credit-enabled'], queryFn: getPosCreditEnabled, staleTime: 60_000, enabled: status === 'authenticated' });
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
    writeUrlState(firstAllowedTab(allowedTabs), '', '');
  }, [initialized, status, role, accessQ.data, noel, tab]);

  const setTab = (t: Tab) => {
    setConsignmentSeed(0);
    setExternalSeed(null);
    setDeletionSeed(0);
    setReportsSeed(0);
    // Tab Chi trả / Yêu cầu thưởng tải lười: đổi sang mục khác trước khi chúng nạp xong thì bộ lọc đã gieo không được kẹt tới lần mở sau.
    if (t !== 'payouts') seedPayoutFilter(null);
    if (t !== 'dealerClaims') seedDealerClaimFilter(null);
    setTabState(t);
    writeUrlState(t, t === 'orders' ? ordersRecycling : '', t === 'orders' ? ordersPancake : '');
  };
  // Thẻ "Lối vào nhanh": mở tab, kèm #anchor (Cấu hình) đặt trước khi tab dựng để mục lục cuộn tới đúng thẻ.
  const openQuick = ({ tab: t, anchor }: QuickEntryTarget) => {
    setTab(t);
    if (anchor) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${anchor}`);
  };
  const openRecyclingQueue = () => {
    setOrdersRecycling('attention');
    setOrdersPancake('');
    setTabState('orders');
    writeUrlState('orders', 'attention');
  };
  const openPancakeQueue = () => {
    setOrdersRecycling('');
    setOrdersPancake('attention');
    setTabState('orders');
    writeUrlState('orders', '', 'attention');
  };
  const openUnsyncedQueue = () => {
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
  const openInbox = (k: InboxKey) => {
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
    if (k === 'bankTransferToConfirm' || k === 'dealerTransferToConfirm') {
      setOrdersRecycling('');
      setOrdersPancake('');
      setOrderSeed({ search: '', n: Date.now(), status: 'PENDING_PAYMENT', extra: { queue: k === 'bankTransferToConfirm' ? 'bank_transfer_to_confirm' : 'dealer_transfer_to_confirm', order: 'asc' } });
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
      setProductsSeed({ n: Date.now(), view: k === 'productsMissingImage' ? 'missingImage' : 'uncategorized' });
      return setTab('productCategories');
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
        InboxKey,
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
  const active: Tab = allowed.has(tab) ? tab : firstAllowedTab(allowed);
  const canReviewReturns = isAdmin || (accessQ.data?.staffPermissions ?? []).includes('CSKH');
  const canReceiveReturns = isAdmin || (accessQ.data?.staffPermissions ?? []).includes('KHO');
  const returnsDefault: ReturnsFilter = canReceiveReturns && !canReviewReturns ? 'TO_RECEIVE' : 'REQUESTED';

  return (
    <main className="mx-auto max-w-7xl px-4 py-3 sm:py-6">
      {/* Nơi duy nhất giữ nhịp một phút cho hộp việc; các nơi khác chỉ đọc chung khoá. */}
      <OpsInboxPoller enabled={allowed.has('inbox')} />
      <div className={`${isAdmin ? 'hidden sm:flex' : 'flex'} items-center justify-between gap-2`}>
        <h1 className="hidden min-w-0 truncate font-display text-lg font-semibold text-stone-900 sm:block sm:text-xl">Quản trị Tubu Tree</h1>
        {/* Điện thoại: bỏ tiêu đề; quản trị viên vào màn thu ngân từ mục "Tích điểm tại quầy" trong menu, nhân viên quầy giữ nút này. */}
        {posOffQ.data !== false && (
          <Link href="/admin/pos" className={`${isAdmin ? 'hidden sm:inline-flex' : 'inline-flex'} min-h-[44px] shrink-0 items-center rounded-control border border-stone-450 bg-stone-0 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 sm:min-h-[36px]`}>
            Màn thu ngân<span className="hidden sm:inline">&nbsp;(tích điểm tại quầy)</span>
          </Link>
        )}
      </div>
      <div className="mt-2 sm:mt-4 lg:flex lg:items-start lg:gap-6">
        <AdminNav
          groups={groups}
          active={active}
          onSelect={(k) => {
            if (isTabKey(k)) setTab(k);
          }}
          summaryBadge={<InboxBadge tab="inbox" enabled={allowed.has('inbox')} />}
          badge={(k) => (!isTabKey(k) ? null : k === 'customerRefunds' ? <CustomerRefundsPendingBadge /> : <InboxBadge tab={k} enabled={allowed.has('inbox')} />)}
        />
        <div className="mt-4 min-w-0 flex-1 lg:mt-0">
          <TabErrorBoundary key={active} tabLabel={TABS.find((t) => t.k === active)?.label ?? ''} onGoHome={!allowed.has('inbox') || active === 'inbox' ? undefined : () => setTab('inbox')}>
          {active === 'inbox' && <OpsInboxTab onOpen={openInbox} onOpenStat={openStat} onOpenHealth={() => setTab('opsHealth')} onOpenQuick={openQuick} isAdmin={isAdmin} />}
          {active === 'dashboard' && <DashboardTab onSelectTab={setTab} onOpenRecyclingQueue={openRecyclingQueue} onOpenPancakeQueue={openPancakeQueue} onOpenOrder={openOrderByCode} />}
          {active === 'dealers' && <DealersTab />}
          {active === 'dealerClaims' && <DealerClaimsTab canReview={isAdmin} />}
          {active === 'dealerAccounts' && <DealerAccountsTab isAdmin={isAdmin} />}
          {active === 'dealerPrices' && <DealerPriceHistoryTab />}
          {active === 'commissionRates' && <CommissionRatesTab />}
          {active === 'productCategories' && <ProductCategoriesTab key={productsSeed?.n ?? 0} initialMissingImage={productsSeed?.view === 'missingImage'} initialUncategorized={productsSeed?.view === 'uncategorized'} canPairRefill={allowed.has('refillPairs')} />}
          {active === 'engagement' && <EngagementTab />}
          {active === 'externalOrders' && <ExternalOrdersTab isAdmin={isAdmin} ownerId={user?.id} />}
          {active === 'externalClaims' && <ExternalClaimsTab key={externalSeed?.n ?? 0} seed={externalSeed} isAdmin={isAdmin} meId={user?.id} canAct={isAdmin || (accessQ.data?.staffPermissions ?? []).includes('CSKH')} />}
          {active === 'supportChat' && <SupportChatTab isAdmin={isAdmin} onOpenOrder={openOrderByCode} onOpenUserOrders={openUserOrders} />}
          {active === 'community' && <CommunityModerationTab key={communitySeed?.n ?? 0} initialView={communitySeed?.view} isAdmin={isAdmin} />}
          {active === 'payouts' && <PayoutAdminTab canReview={isAdmin} />}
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
          {active === 'waste' && <WasteTab key={wasteSeed?.n ?? 0} isAdmin={isAdmin} seed={wasteSeed} canFulfil={isAdmin || (accessQ.data?.staffPermissions ?? []).includes('KHO')} />}
          {active === 'config' && <ConfigTab onOpenSupportChat={allowed.has('supportChat') ? () => setTab('supportChat') : undefined} />}
          {active === 'opsHealth' && <OpsHealthTab onOpenOrder={openOrderByCode} isAdmin={isAdmin} />}
          {active === 'opsHealth' && <MssConnectionCard />}
          {active === 'opsHealth' && isAdmin && <MssOrderEventsCard />}
          {active === 'opsHealth' && isAdmin && <MssCatalogCard />}
          {active === 'attendance' && <AttendanceTab />}
          {active === 'staffRoster' && <StaffRosterTab meId={user?.id} />}
          {active === 'shiftApproval' && <ShiftApprovalTab />}
          {active === 'payroll' && <PayrollAdminTab />}
          {active === 'coupons' && <CouponsTab onOpenConfig={allowed.has('config') ? () => setTab('config') : undefined} />}
          {active === 'brands' && <BrandsTab />}
          {active === 'storefronts' && <StorefrontsTab key={storefrontSeed} initialStatus={storefrontSeed > 0 ? 'PENDING_APPROVAL' : ''} />}
          {active === 'merchantProducts' && <MerchantProductsTab key={consignmentSeed} focusConsignment={consignmentSeed > 0} />}
          {active === 'merchantFulfilment' && <MerchantFulfilmentTab onOpenConsignmentConfirm={openConsignmentConfirm} isAdmin={isAdmin} />}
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
              onOpenConfig={allowed.has('config') ? () => setTab('config') : undefined}
              onOpenCampaigns={allowed.has('campaigns') ? () => setTab('campaigns') : undefined}
            />
          )}
          {active === 'catalogQuality' && <CatalogQualityTab />}
          {active === 'catalogQuality' && isAdmin && <PricingPreviewCard />}
          {active === 'catalogQuality' && isAdmin && <CatalogPriceSheet />}
          {active === 'merchShelves' && <MerchShelvesTab />}
          {active === 'refillPairs' && <RefillPairsTab />}
          {active === 'reports' && <ReportsTab key={reportsSeed} initialPreset={reportsSeed > 0 ? 'today' : undefined} sections={reportSectionsFor(isAdmin, accessQ.data?.staffPermissions ?? [])} />}
          </TabErrorBoundary>
        </div>
      </div>
    </main>
  );
}

/** Nút đang chạy báo bận bằng aria-disabled thay `disabled` DOM: Chromium thả focus về body khi nút đang giữ focus bị disabled. */
const BUSY_CLASS = 'aria-disabled:opacity-60';
/** 400 của lệnh có ô người dùng nhập: lỗi nhập liệu của DTO, hiện ngay tại form và không tải lại (xem `hasInput` ở lib/stale-write-rejection.ts). */
const isInputRejection = (e: unknown) => errorStatus(e) === 400;
/** Mọi khoá `admin-*` trừ danh sách người dùng: cùng phạm vi MutationCache.onSettled của createQueryClient (lib/query-client.ts), phần danh sách người dùng được chờ riêng. */
const ADMIN_KEYS_EXCEPT_USERS = {
  predicate: (query: { queryKey: readonly unknown[] }) =>
    typeof query.queryKey[0] === 'string' && query.queryKey[0].startsWith('admin-') && query.queryKey[0] !== 'admin-users',
};

function DealersTab() {
  const [filter, setFilter] = useState('PENDING');
  // Lời lỗi của lệnh duyệt/từ chối nằm ở đây, ngoài từng hàng: tải lại danh sách làm hàng đã bị xử lý biến mất thì lời lỗi vẫn còn.
  const [reviewError, setReviewError] = useState<string | null>(null);
  // Phân trang thật + "Tải thêm": trước đây chỉ lấy 1 trang (limit 100) và vứt meta → quá 100 hồ sơ thì
  // phần cũ nhất (chờ lâu nhất) biến mất khỏi màn hình mà không ai biết.
  const q = useInfiniteQuery({
    queryKey: ['admin-dealers', filter],
    queryFn: ({ pageParam }) =>
      listDealerApps(filter || undefined, pageParam, undefined, filter === 'PENDING' ? 'asc' : undefined),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const pending = filter === 'PENDING';
  const view = mergeQueuePages(q.data?.pages, pending);
  // Dùng chung khoá và dữ liệu với hộp việc của tab Đơn hàng: không thêm request nặng.
  const inboxQ = useOpsInbox();
  const pendingCount = inboxQ.data?.items.find((i) => i.key === 'dealerApplications')?.count;

  return (
    <div>
      <h2 className="mb-2 text-base font-semibold text-stone-900">Hồ sơ đại lý</h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Lọc hồ sơ đại lý theo trạng thái" className="-mx-1 flex max-w-full gap-2 overflow-x-auto px-1 pb-1">
          {DEALER_APP_FILTERS.map((f) => {
            const n = f.value === 'PENDING' ? pendingCount : undefined;
            return (
              <button key={f.value || 'all'} type="button" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)} className={`${chipClass(filter === f.value)} shrink-0`}>
                {f.label}
                {n !== undefined && n > 0 && <span data-chip-count> ({n})</span>}
              </button>
            );
          })}
        </div>
        {q.data && (
          <span className="text-xs text-stone-500">
            {view.label} hồ sơ{pending ? ' · cũ nhất trước' : ''}
          </span>
        )}
      </div>
      <QueueMoreNotice pending={pending} view={view} noun="hồ sơ" />
      <div className="mt-3 space-y-3">
        {q.isError && <LoadError message="Không tải được danh sách hồ sơ đại lý." onRetry={() => q.refetch()} />}
        {reviewError && <p role="alert" className="text-sm text-danger-fg">{reviewError}</p>}
        {q.isLoading && <ListSkeleton label="Đang tải danh sách hồ sơ" rows={3} className="h-24" />}
        {view.items.map((a) => <DealerRow key={a.id} app={a} onReviewError={setReviewError} />)}
        {q.data && view.items.length === 0 && <Empty>{pending ? 'Chưa có hồ sơ nào chờ duyệt. Hồ sơ xuất hiện khi khách gửi đơn đăng ký làm đại lý trong ứng dụng.' : 'Không có hồ sơ ở trạng thái này.'}</Empty>}
      </div>
      <LoadMoreButton
        hasMore={view.hasMore}
        loading={q.isFetchingNextPage}
        onClick={() => q.fetchNextPage()}
        error={q.isFetchNextPageError}
      />
    </div>
  );
}

/**
 * Hàng CHỜ duyệt mà còn trang chưa tải: API trả cũ nhất trước (order=asc) nên phần CHƯA tải là các
 * mục MỚI hơn — báo rõ để admin biết danh sách chưa hết.
 */
function QueueMoreNotice({ pending, view, noun }: { pending: boolean; view: { total: number; items: unknown[]; hasMore: boolean }; noun: string }) {
  if (!pending || !view.hasMore) return null;
  return (
    <p className="mt-2 rounded-control border border-warning-fg bg-warning-bg px-3 py-2 text-xs text-warning-fg">
      Còn {view.total - view.items.length} {noun} mới hơn chưa tải — bấm &quot;Tải thêm&quot; để xem tiếp.
    </p>
  );
}

function LoadMoreButton({ hasMore, loading, error, onClick }: { hasMore: boolean; loading: boolean; error: boolean; onClick: () => void | PromiseLike<unknown> }) {
  // Trang đang tải thì bỏ qua cú chạm; cú chạm trả Promise thì khoá tới khi tải xong (fetchNextPage mặc định huỷ rồi gửi lại khi chạm đúp).
  const more = usePressLock(() => (loading ? undefined : onClick()));
  if (!hasMore) return null;
  const pending = loading || more.busy;
  return (
    <div className="mt-3 text-center">
      {error && <p className="mb-1 text-xs text-danger-fg">Không tải thêm được, thử lại.</p>}
      <button type="button" onClick={more.press} aria-busy={pending || undefined} aria-disabled={pending || undefined} className={`${BTN_SECONDARY} ${BUSY_CLASS}`}>
        {loading ? 'Đang tải…' : 'Tải thêm'}
      </button>
    </div>
  );
}

/** Xoá/gỡ không hoàn tác: hỏi trước, chỉ chạy khi admin đồng ý (cùng cách với xoá đợt flash sale). */
function useDeleteConfirm() {
  const { confirm, dialog } = useConfirm();
  const askDelete = async (opts: { title: string; message: string; confirmLabel: string }, run: () => void) => {
    if (await confirm({ cancelLabel: 'Giữ lại', tone: 'danger', ...opts })) run();
  };
  return { askDelete, dialog };
}

function DealerRow({ app: a, onReviewError }: { app: DealerApp; onReviewError: (text: string | null) => void }) {
  const qc = useQueryClient();
  const [tierId, setTierId] = useState('');
  const { ask, dialog } = useConfirm();
  // Ref vì `isPending` chỉ đúng sau lần vẽ kế: hai cú chạm sát nhau vẫn gửi cả hai lệnh. Giữ tới khi lệnh VÀ lần tải lại danh sách xong (`onSettled`).
  const acting = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Số Chờ duyệt trên chip và hộp việc cùng đổi theo danh sách.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['admin-dealers'] }), invalidateInbox(qc)]);
  const review = useMutation({
    mutationFn: ({ approve, reason }: { approve: boolean; reason?: string }) =>
      reviewDealerApp(a.id, approve, approve ? tierId.trim() || undefined : undefined, approve ? undefined : reason),
    onMutate: () => onReviewError(null),
    onSuccess: () => settleWithin(refresh()),
    onError: (e) => {
      // Lời lỗi ở cấp danh sách, không ở hàng: tải lại làm hàng đã bị xử lý biến mất thì lời lỗi vẫn còn.
      onReviewError(actionErrorText(e));
      // Hồ sơ đã bị admin khác xử lý (400 "Đơn đã được xử lý", 404, 409): chờ tải lại danh sách rồi mới nhả khoá, kẻo bấm lại ra đúng lỗi cũ. Lệnh này không có
      // DTO kiểm dữ liệu nhập (lý do chỉ @IsOptional, nút Duyệt cần chọn bậc) nên 400 vẫn là dữ liệu cũ. Quy tắc 400/404/409 chỉ quyết định việc CHỜ tải lại trước khi nhả khoá:
      // lỗi khác nhả ngay và ở đây chỉ hỏi lại hộp việc; trên production MutationCache vẫn làm cũ mọi khoá `admin-*` (kể cả danh sách hồ sơ) ở lỗi khác.
      const reload = reloadWhenStale(e, refresh);
      if (reload) return reload;
      void invalidateInbox(qc);
      return undefined;
    },
    onSettled: () => {
      acting.current = false;
    },
  });
  const approve = () => {
    if (acting.current) return;
    acting.current = true;
    review.mutate({ approve: true });
  };
  // Từ chối là trạng thái cuối và lý do được gửi nguyên văn cho người nộp, nên bắt admin tự viết.
  // API báo lỗi (vd hồ sơ vừa bị admin khác xử lý) thì mở lại hộp với lý do đã gõ, không bắt gõ lại, trừ khi tải lại đã làm hàng này biến mất.
  const askReject = async () => {
    if (acting.current) return;
    let initial = '';
    let error: string | undefined;
    for (;;) {
      const reason = await ask({
        title: 'Từ chối hồ sơ đại lý',
        message: `Từ chối hồ sơ "${a.businessName}"? Không mở lại được: người nộp phải nộp lại từ đầu và sẽ nhận lý do bạn nhập dưới đây.`,
        confirmLabel: 'Từ chối hồ sơ',
        cancelLabel: 'Giữ lại',
        tone: 'danger',
        input: { label: 'Lý do từ chối (gửi cho người nộp)', placeholder: 'Ví dụ: ảnh CCCD mặt sau bị mờ, nộp lại giúp', required: true, initial, error },
      });
      if (!reason) return;
      acting.current = true;
      try {
        await review.mutateAsync({ approve: false, reason });
        return;
      } catch (e) {
        if (!alive.current) return;
        initial = reason;
        error = actionErrorText(e);
      }
    }
  };

  return (
    <div className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex justify-between gap-2">
        <span className="min-w-0 break-words font-medium text-stone-900">{a.businessName}</span>
        <span className="shrink-0 text-xs text-stone-500">{dealerAppStatusLabel(a.status)}</span>
      </div>
      <div className="break-words text-sm text-stone-600">{a.ownerName} · {a.phone}</div>
      <div className="break-words text-sm text-stone-600">{a.address}</div>
      {a.applicantAffiliateRevoked && (
        <div className="mt-2">
          <Notice tone="warning">Người này từng bị thu hồi quyền CTV. Duyệt hồ sơ không mở lại quyền rút hoa hồng.</Notice>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-3">
        {a.hasCccdFront && <DealerAppImage appId={a.id} field="cccdFront" label="CCCD trước" />}
        {a.hasCccdBack && <DealerAppImage appId={a.id} field="cccdBack" label="CCCD sau" />}
        {a.hasStoreFront && <DealerAppImage appId={a.id} field="storeFront" label="mặt tiền cửa hàng" />}
      </div>
      {a.status === 'PENDING' && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <DealerTierSelect value={tierId} onChange={setTierId} className="min-w-0 flex-1" />
          <button
            onClick={approve}
            disabled={!tierId.trim()}
            aria-busy={review.isPending || undefined}
            aria-disabled={review.isPending || undefined}
            title={!tierId.trim() ? 'Cần chọn bậc đại lý để duyệt' : undefined}
            className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
          >
            Duyệt
          </button>
          <button
            onClick={askReject}
            aria-busy={review.isPending || undefined}
            aria-disabled={review.isPending || undefined}
            className={`${BTN_DANGER_OUTLINE} ${BUSY_CLASS}`}
          >
            Từ chối
          </button>
        </div>
      )}
      {dialog}
    </div>
  );
}

function OrderStatusBadge({ status }: { status: string }) {
  const label = ORDER_STATUS_LABELS[status] ?? status;
  let color = 'bg-stone-100 text-stone-700';
  if (status === 'PENDING_PAYMENT') color = 'bg-warning-bg text-warning-fg';
  else if (status === 'CONFIRMED') color = 'bg-info-bg text-info-fg';
  else if (status === 'PACKED') color = 'bg-sage-100 text-sage-700';
  else if (status === 'SHIPPING') color = 'bg-forest-100 text-forest-800';
  else if (status === 'DELIVERED') color = 'bg-success-bg text-success-fg font-semibold';
  else if (status === 'CANCELLED') color = 'bg-danger-bg text-danger-fg';
  else if (status === 'RETURNED') color = 'bg-promo-bg text-promo-fg';

  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs ${color}`}>{label}</span>;
}

/** Thẻ tổng quan dùng đúng tên trạng thái của bảng đơn (một bảng tên chung), chỉ hạ chữ hoa đầu để đứng sau con số. */
const statusChipText = (k: string) => (ORDER_STATUS_LABELS[k] ?? k).toLocaleLowerCase('vi');

function DashboardTab({
  onSelectTab,
  onOpenRecyclingQueue,
  onOpenPancakeQueue,
  onOpenOrder,
}: {
  onSelectTab: (tab: Tab) => void;
  onOpenRecyclingQueue: () => void;
  onOpenPancakeQueue: () => void;
  onOpenOrder: (code: string) => void;
}) {
  const q = useQuery({ queryKey: ['admin-dashboard-stats'], queryFn: getDashboardStats });
  const recyclingQ = useQuery({ queryKey: ['admin-recycling-count'], queryFn: countRecyclingAttention });
  const pancakeQ = useQuery({ queryKey: PANCAKE_ATTENTION_COUNT_KEY, queryFn: countPancakeAttention });
  const pendingClaimsQ = useQuery({
    queryKey: ['admin-dealer-claims', 'PENDING', 'count'],
    queryFn: () => listDealerRewardClaims('PENDING', 1, 1).then((r) => r.meta.total),
  });
  // P0 A5-08=A6-05: trước đây Payout REQUESTED không hiện ở đâu cả — tiền "biến mất" khỏi mọi
  // hàng đợi xử lý được. Badge này là lối vào chính để admin biết có lệnh rút đang chờ.
  const pendingPayoutsQ = useQuery({
    queryKey: ['admin-payouts', 'REQUESTED', 'count'],
    queryFn: () => listPayouts('REQUESTED', 1, 1).then((r) => r.meta.total),
  });

  if (q.isLoading) return <StatCardsSkeleton label="Đang tải số liệu tổng quan" />;
  if (q.isError || !q.data) return <LoadError message="Không tải được các chỉ số tổng quan." onRetry={() => q.refetch()} />;

  const stats = q.data;

  return (
    <div className="space-y-6">
      {(pancakeQ.data ?? 0) > 0 && (
        <button
          type="button"
          onClick={onOpenPancakeQueue}
          className="flex w-full items-center justify-between gap-3 rounded-card border border-danger-fg bg-danger-bg px-4 py-3 text-left text-sm text-danger-fg hover:brightness-95"
        >
          <span>
            <AlertTriangle aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
            <b>{pancakeQ.data}</b> đơn cần xử lý theo báo cáo Pancake (đơn bị xoá / đang hoàn / đã nhận tiền khi đơn đã huỷ…)
          </span>
          <span className="shrink-0 font-semibold">Xử lý ngay →</span>
        </button>
      )}
      {(recyclingQ.data ?? 0) > 0 && (
        <button
          type="button"
          onClick={onOpenRecyclingQueue}
          className="flex w-full items-center justify-between gap-3 rounded-card border border-danger-fg bg-danger-bg px-4 py-3 text-left text-sm text-danger-fg hover:brightness-95"
        >
          <span>
            <Recycle aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
            <b>{recyclingQ.data}</b> đơn thu kèm Gomdon cần xử lý (vận đơn Gomdon lỗi / hoàn / huỷ không được)
          </span>
          <span className="shrink-0 font-semibold">Xử lý ngay →</span>
        </button>
      )}
      {(pendingClaimsQ.data ?? 0) > 0 && (
        <button
          type="button"
          onClick={() => onSelectTab('dealerClaims')}
          className="flex w-full items-center justify-between gap-3 rounded-card border border-warning-fg bg-warning-bg px-4 py-3 text-left text-sm text-warning-fg hover:brightness-95"
        >
          <span>
            <Trophy aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
            <b>{pendingClaimsQ.data}</b> yêu cầu nhận thưởng đại lý đang chờ duyệt
          </span>
          <span className="shrink-0 font-semibold">Xem →</span>
        </button>
      )}
      {(pendingPayoutsQ.data ?? 0) > 0 && (
        <button
          type="button"
          onClick={() => onSelectTab('payouts')}
          className="flex w-full items-center justify-between gap-3 rounded-card border border-warning-fg bg-warning-bg px-4 py-3 text-left text-sm text-warning-fg hover:brightness-95"
        >
          <span>
            <Banknote aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
            <b>{pendingPayoutsQ.data}</b> lệnh rút ngân hàng cũ đang chờ duyệt
          </span>
          <span className="shrink-0 font-semibold">Xem →</span>
        </button>
      )}
      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Doanh thu */}
        <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">Doanh thu đã thu</div>
          <div className="mt-2 text-2xl font-bold text-forest-700">{formatVnd(stats.totalRevenue)}</div>
          <div className="mt-1 text-xs text-stone-500">Đã thanh toán hoặc COD Tubu đã thu; trừ đơn huỷ/trả, tiền hoàn, đơn ghi công nợ và COD gian hàng tự giao</div>
          {stats.gmv !== undefined && (
            <dl className="mt-2 space-y-0.5 text-xs text-stone-600" data-kpi-revenue-breakdown>
              <div className="flex justify-between gap-2">
                <dt>Giá trị đơn đã xác nhận, đang giao và đã giao</dt>
                <dd className="font-medium text-stone-900">{formatVnd(stats.gmv)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>COD chưa thu</dt>
                <dd className="font-medium text-warning-fg">{formatVnd(stats.codPendingValue ?? 0)}</dd>
              </div>
              {(stats.dealerDebtOutstanding ?? 0) > 0 && (
                <div className="flex justify-between gap-2">
                  <dt>Công nợ đại lý chưa thu</dt>
                  <dd className="font-medium text-warning-fg">{formatVnd(stats.dealerDebtOutstanding ?? 0)}</dd>
                </div>
              )}
            </dl>
          )}
        </div>

        {/* Đơn hàng */}
        <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">Tổng đơn hàng</div>
          <div className="mt-2 text-2xl font-bold text-stone-900">{stats.totalOrders}</div>
          <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
            <span className="rounded bg-warning-bg px-1.5 py-0.5 font-medium text-warning-fg">{stats.pendingOrders} {statusChipText('PENDING_PAYMENT')} / {statusChipText('CONFIRMED')}</span>
            <span className="rounded bg-info-bg px-1.5 py-0.5 font-medium text-info-fg">{stats.shippingOrders} {statusChipText('PACKED')} / {statusChipText('SHIPPING')}</span>
            <span className="rounded bg-success-bg px-1.5 py-0.5 font-medium text-success-fg">{stats.deliveredOrders} {statusChipText('DELIVERED')}</span>
            {stats.cancelledOrders > 0 && (
              <span className="rounded bg-danger-bg px-1.5 py-0.5 font-medium text-danger-fg">{stats.cancelledOrders} {statusChipText('CANCELLED')}</span>
            )}
            {(stats.returnedOrders ?? 0) > 0 && (
              <span className="rounded bg-promo-bg px-1.5 py-0.5 font-medium text-promo-fg">{stats.returnedOrders} {statusChipText('RETURNED')}</span>
            )}
          </div>
          {stats.returnRefundTotal !== undefined && (
            <button
              type="button"
              onClick={() => onSelectTab('returns')}
              className="mt-2 min-h-[44px] text-left text-xs text-stone-600 underline-offset-2 hover:underline sm:min-h-0"
            >
              Đã hoàn khi trả hàng: <b className="text-stone-900">{formatVnd(stats.returnRefundTotal)}</b>
              {(stats.pendingReturns ?? 0) > 0 && <> · <b className="text-warning-fg">{stats.pendingReturns}</b> yêu cầu chờ duyệt</>}
            </button>
          )}
        </div>

        {/* Khách hàng & Đối tác */}
        <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">Cộng đồng & Đối tác</div>
          <div className="mt-2 text-2xl font-bold text-stone-900">{stats.totalUsers} <span className="text-xs font-normal text-stone-500">người dùng</span></div>
          <div className="mt-1 text-xs text-stone-600">
            Trong đó: <span className="font-semibold text-forest-700">{stats.totalAffiliates}</span> cộng tác viên (CTV)
          </div>
          {stats.guestUsers !== undefined && <div className="mt-0.5 text-xs text-stone-500">Chưa tính {stats.guestUsers} lượt khách vãng lai (chưa đăng nhập)</div>}
        </div>

        {/* Sản phẩm & Quỹ trồng cây */}
        <div className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
          <div className="text-xs font-semibold uppercase tracking-wider text-stone-500">Sản phẩm & Quỹ trồng cây</div>
          <div className="mt-2 text-2xl font-bold text-stone-900">{stats.totalProducts} <span className="text-xs font-normal text-stone-500">sản phẩm</span></div>
          <div className="mt-1 flex items-center gap-1 text-xs font-medium text-forest-700">
            <TreePine aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            {stats.plantedTreesCount} cây góp quỹ trồng cây
          </div>
        </div>
      </div>

      <CampaignReadinessCard onOpen={onSelectTab} />
      <ZonesReadinessCard />
      <ZoneCheckoutFunnelCard />
      <CustomerRetentionCard onOpen={onSelectTab} />

      {/* Recent Orders Section */}
      <div className="rounded-card border border-stone-200 bg-stone-0 p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3">
          <div>
            <h2 className="font-display font-semibold text-stone-900">Đơn hàng mới nhất</h2>
            <p className="text-xs text-stone-500">Theo dõi các đơn hàng phát sinh gần nhất trong hệ thống</p>
          </div>
          <button
            onClick={() => onSelectTab('orders')}
            className="min-h-[44px] rounded-control bg-stone-100 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-200 sm:min-h-[36px]"
          >
            Quản lý tất cả đơn hàng →
          </button>
        </div>

        {/* Điện thoại: bảng 6 cột phải vuốt ngang mới thấy tổng tiền và trạng thái, nên mỗi đơn là một thẻ hai dòng. */}
        <ul data-recent-orders-cards className="mt-3 divide-y divide-stone-100 sm:hidden">
          {stats.recentOrders.length === 0 ? (
            <li className="py-6 text-center text-xs text-stone-500">Chưa có đơn hàng nào.</li>
          ) : (
            stats.recentOrders.map((o) => (
              <li key={o.id} className="py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <button type="button" onClick={() => onOpenOrder(o.code)} className="min-h-[44px] min-w-0 break-words text-left font-semibold text-forest-700 underline-offset-2 hover:underline">{o.code}</button>
                  <span className="shrink-0 font-semibold text-forest-700">{formatVnd(o.total)}</span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-stone-500">
                  <span className="min-w-0 break-words">
                    {o.user?.fullName ?? 'Khách lẻ'} · {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod} · {formatDateTime(o.createdAt)}
                  </span>
                  <OrderStatusBadge status={o.status} />
                </div>
              </li>
            ))
          )}
        </ul>

        <ScrollRegion label="Đơn hàng gần đây" className="mt-3 hidden sm:block">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-stone-50 text-xs text-stone-500">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Mã đơn</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Khách hàng</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Thanh toán</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Tổng tiền</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Trạng thái</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Thời gian</th>
              </tr>
            </thead>
            <tbody>
              {stats.recentOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-xs text-stone-500">Chưa có đơn hàng nào.</td>
                </tr>
              ) : (
                stats.recentOrders.map((o) => (
                  <tr key={o.id} className="border-t border-stone-100 hover:bg-stone-50">
                    <td className="px-3 py-2.5 font-semibold text-stone-800">
                      <button type="button" onClick={() => onOpenOrder(o.code)} className="min-h-[44px] whitespace-nowrap text-left font-semibold text-forest-700 underline-offset-2 hover:underline sm:min-h-0">{o.code}</button>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-stone-900">{o.user?.fullName ?? 'Khách lẻ'}</div>
                      {o.user?.phone && <div className="text-xs text-stone-500">{o.user.phone}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-stone-600">
                      {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-forest-700">{formatVnd(o.total)}</td>
                    <td className="px-3 py-2.5">
                      <OrderStatusBadge status={o.status} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-stone-500">
                      {formatDateTime(o.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </ScrollRegion>
      </div>
    </div>
  );
}

/** Danh sách đơn trống: nói rõ vì sao và làm gì tiếp (tìm theo chữ thì kèm gợi ý cách gõ, đang lọc thì bảo bỏ bớt bộ lọc). */
const ordersEmptyText = (search: string, filtered: boolean): string => {
  if (search) return `Không có đơn nào khớp "${search}". ${searchEmptyHint(search, { phoneMasked: false }) ?? ''}`.trim();
  return filtered ? 'Không có đơn nào ở bộ lọc này. Bỏ bớt bộ lọc hoặc chọn "Tất cả" để xem thêm.' : 'Chưa có đơn nào.';
};

const ORDER_STATUS_CHIPS: { k: string; label: string }[] = [
  { k: '', label: 'Tất cả' },
  { k: 'PENDING_PAYMENT', label: 'Chờ thanh toán' },
  { k: 'CONFIRMED', label: 'Đã xác nhận' },
  { k: 'PACKED', label: 'Đã đóng gói' },
  { k: 'SHIPPING', label: 'Đang vận chuyển' },
  { k: 'DELIVERED', label: 'Đã giao hàng' },
  { k: 'CANCELLED', label: 'Đã huỷ' },
  { k: 'RETURNED', label: 'Đã trả hàng' },
];

const RECYCLING_FILTERS: { k: RecyclingFilter | ''; label: string }[] = [
  { k: '', label: 'Mọi đơn' },
  { k: 'all', label: 'Có thu gom' },
  { k: 'attention', label: 'Cần xử lý thu gom' },
];

function OrdersTab({
  recycling,
  onRecyclingChange,
  pancake,
  onPancakeChange,
  isAdmin = true,
  canFinance = true,
  canWarehouse = true,
  initialSearch,
  initialInvoice,
  initialStatus,
  initialExtra,
  initialFrom,
  initialTo,
  initialUserLabel,
  canViewProfile = false,
  canCancel = false,
  inboxEnabled = true,
}: {
  recycling: RecyclingFilter | '';
  onRecyclingChange: (r: RecyclingFilter | '') => void;
  pancake: PancakeFilter | '';
  onPancakeChange: (p: PancakeFilter | '') => void;
  isAdmin?: boolean;
  /** Tiền đơn (Đã nhận tiền, hoá đơn VAT, công nợ đại lý, CSV) — API mở cho ADMIN và nhân viên KE_TOAN. */
  canFinance?: boolean;
  /** Thao tác kho (đẩy lại Pancake, xử lý Pancake/thu gom) — API chỉ mở cho ADMIN và nhân viên KHO. */
  canWarehouse?: boolean;
  initialSearch?: string;
  initialInvoice?: InvoiceFilter;
  initialStatus?: string;
  initialExtra?: OrderListExtra;
  /** Khoảng ngày đặt mở sẵn, 'YYYY-MM-DD' giờ VN (số "Đơn hôm nay" của trang Hôm nay). */
  initialFrom?: string;
  initialTo?: string;
  /** Tên khách đang lọc (từ hồ sơ khách) để ghi nhãn bộ lọc `extra.userId`. */
  initialUserLabel?: string;
  /** Xem hồ sơ khách từ chi tiết đơn: API hồ sơ chỉ mở cho ADMIN và nhân viên CSKH. */
  canViewProfile?: boolean;
  /** Huỷ đơn hàng loạt: `POST /admin/orders/bulk-status` cho nhân viên CSKH chỉ nhận đích CANCELLED (KHO chỉ nhận PACKED). */
  canCancel?: boolean;
  /** Số hàng đợi chuyển khoản lấy từ hộp việc, chỉ ADMIN và nhóm việc được mở hộp việc mới gọi được. */
  inboxEnabled?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(initialStatus ?? '');
  const [searchInput, setSearchInput] = useState(initialSearch ?? '');
  const [search, setSearch] = useState(initialSearch ?? '');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // `onPaid` chạy khi lệnh xác nhận tiền xong, có thể sau khi khách đã đóng ngăn kéo hay mở đơn khác: đọc đơn đang mở lúc đó, không đọc bản của lúc gửi.
  const expandedIdNow = useRef(expandedId);
  expandedIdNow.current = expandedId;
  const [invoice, setInvoice] = useState<InvoiceFilter | ''>(initialInvoice ?? '');
  const [from, setFrom] = useState(initialFrom ?? '');
  const [to, setTo] = useState(initialTo ?? '');
  // Khung giờ trong ngày (giờ VN) cho đợt cao điểm: chỉ có nghĩa khi đã chọn ngày; gửi lên máy chủ dạng YYYY-MM-DDTHH:mm.
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const fromQ = from && fromTime ? `${from}T${fromTime}` : from;
  const toQ = to && toTime ? `${to}T${toTime}` : to;
  const [extra, setExtra] = useState<OrderListExtra>(initialExtra ?? {});
  const [userLabel, setUserLabel] = useState(initialUserLabel ?? '');
  const [referrerPick, setReferrerPick] = useState<{ id: string; label: string } | null>(null);
  const queueBefore = useRef<{ status: string; order?: 'asc' | 'desc' } | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  // Dòng báo sau khi xác nhận tiền: đơn vừa ghi nhận rời hàng đợi nên câu báo trong chi tiết đơn biến mất cùng nó.
  const [paidNote, setPaidNote] = useState<PaidNoteState | null>(null);
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  // Điện thoại: chi tiết đơn mở trong ngăn kéo thay vì chen vào giữa bảng đang cuộn ngang.
  const narrow = useNarrowScreen();
  const tableTopRef = useRef<HTMLDivElement>(null);
  const cardsTopRef = useRef<HTMLUListElement>(null);
  const detailRowRef = useRef<HTMLTableRowElement>(null);
  // Khung bảng có trần chiều cao và tự cuộn dọc (để tiêu đề đứng yên): bấm đơn ở đáy khung thì chi tiết vừa mở nằm ngoài vùng nhìn thấy.
  useEffect(() => {
    if (narrow || !expandedId) return;
    detailRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [expandedId, narrow]);
  const badRange = !!fromQ && !!toQ && (fromQ.length > 10 ? fromQ : `${fromQ}T00:00`) > (toQ.length > 10 ? toQ : `${toQ}T23:59`);
  const bulkTargets: BulkStatusTarget[] = [...(isAdmin || canWarehouse ? (['PACKED'] as const) : []), ...(isAdmin || canCancel ? (['CANCELLED'] as const) : [])];
  const bulk = useOrderBulkSelection(JSON.stringify([page, status, search, recycling, invoice, pancake, fromQ, toQ, extra]));

  const q = useQuery({
    queryKey: ['admin-orders', page, status, search, recycling, invoice, pancake, fromQ, toQ, extra],
    queryFn: () =>
      listOrders(
        page,
        status || undefined,
        search || undefined,
        recycling || undefined,
        20,
        invoice || undefined,
        pancake || undefined,
        fromQ || undefined,
        toQ || undefined,
        extra,
      ),
    enabled: !badRange,
  });
  // Số trên chip: cùng bộ lọc với danh sách trừ trạng thái. Khoá nằm dưới 'admin-orders' để mọi thao tác làm mới danh sách làm mới luôn số.
  const countsQ = useQuery({
    queryKey: ['admin-orders', 'status-counts', search, recycling, invoice, pancake, fromQ, toQ, orderExtraFilters(extra)],
    queryFn: () =>
      getOrderStatusCounts({ search: search || undefined, recycling: recycling || undefined, invoice: invoice || undefined, pancake: pancake || undefined, from: fromQ || undefined, to: toQ || undefined, ...orderExtraFilters(extra) }),
    enabled: !badRange,
  });
  // Ô KPI đầu tab: cùng bộ lọc danh sách; ô vãng lai đếm theo trạng thái đang chọn, hai ô chuyển khoản tự bỏ trạng thái/hàng đợi
  // (API lo). Khoá dưới 'admin-orders' để làm mới cùng danh sách.
  const opsCountsQ = useQuery({
    queryKey: ['admin-orders', 'ops-counts', status, search, recycling, invoice, pancake, fromQ, toQ, orderExtraFilters(extra)],
    queryFn: () =>
      getOrderOpsCounts({ status: status || undefined, search: search || undefined, recycling: recycling || undefined, invoice: invoice || undefined, pancake: pancake || undefined, from: fromQ || undefined, to: toQ || undefined, ...orderExtraFilters(extra) }),
    enabled: !badRange,
  });
  // Chưa có dữ liệu (đang tải, lỗi, khoảng ngày sai) thì không có số: in "(0)" sẽ bị đọc nhầm thành hết đơn.
  const statusCount = (k: string) => (countsQ.data ? (k ? countsQ.data.byStatus[k] ?? 0 : countsQ.data.all) : undefined);
  const exportAll = async () => {
    setExportMsg(null);
    setExporting(true);
    try {
      const r = await downloadOrdersCsv({
        status: status || undefined,
        search: search || undefined,
        recycling: recycling || undefined,
        invoice: invoice || undefined,
        pancake: pancake || undefined,
        from: fromQ || undefined,
        to: toQ || undefined,
        ...orderExtraFilters(extra),
      });
      setExportMsg({ ok: true, text: `Đã tải ${r.filename} — mọi đơn khớp bộ lọc, không chỉ trang đang xem.` });
    } catch (e) {
      setExportMsg({ ok: false, text: actionErrorText(e) });
    } finally {
      setExporting(false);
    }
  };
  const expandedOrder = q.data?.data.find((o) => (o.id || o.code) === expandedId) ?? null;
  // F5 và link gửi đồng nghiệp giữ trạng thái, hoá đơn và hàng đợi chuyển khoản (thu gom/Pancake do trang cha ghi).
  useEffect(() => {
    rememberSearch('orders', search);
    writeUrlState('orders', recycling, pancake, { status, invoice, queue: extra.queue ?? '', paymentUnlinked: extra.paymentUnlinked ?? '', guest: extra.guest ?? '', q: search, from, to });
  }, [recycling, pancake, status, invoice, extra.queue, extra.paymentUnlinked, extra.guest, search, from, to]);
  const inboxQ = useOpsInbox({ enabled: inboxEnabled });
  const inboxCount = (k: InboxKey) => inboxQ.data?.items.find((i) => i.key === k)?.count;
  const attentionQ = useQuery({ queryKey: ['admin-recycling-count'], queryFn: countRecyclingAttention });
  const pancakeQ = useQuery({ queryKey: PANCAKE_ATTENTION_COUNT_KEY, queryFn: countPancakeAttention });
  const pancakeCount = pancakeQ.data ?? 0;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setPaidNote(null);
    setSearch(searchInput.trim());
  };

  const handleStatusChange = (newStatus: string) => {
    setStatus(newStatus);
    setPage(1);
    setPaidNote(null);
  };

  const totalPages = q.data ? Math.ceil(q.data.meta.total / q.data.meta.limit) : 1;
  const [filterOpen, setFilterOpen] = useState(false);
  const invoicePendingQ = useQuery({ queryKey: ['admin-invoice-pending-count'], queryFn: countInvoicePending, enabled: narrow });
  // Vãng lai và hai hàng đợi tự huỷ/chờ CK bật bằng ô KPI ngoài ngăn lọc, không đếm vào nút "Lọc".
  const { guest: _guest, ...drawerExtra } = orderExtraFilters(extra);
  const drawerQueue = drawerExtra.queue === 'dealer_transfer_to_confirm' ? 1 : 0;
  const activeFilterCount =
    (from || to ? 1 : 0) + Object.keys(drawerExtra).length - (drawerExtra.queue ? 1 : 0) + drawerQueue + (recycling ? 1 : 0) + (pancake ? 1 : 0) + (invoice ? 1 : 0);
  const setRange = (f: string, t: string) => {
    setFrom(f);
    setTo(t);
    setFromTime('');
    setToTime('');
    setPage(1);
  };

  const dateRow = (
    <div className="flex w-full flex-wrap items-center gap-2 text-xs text-stone-600">
      <label className="flex items-center gap-1.5">
        Từ ngày
        <VnDateInput
          ariaLabel="Từ ngày"
          value={from}
          max={to || undefined}
          onChange={(v) => {
            setFrom(v);
            setPage(1);
          }}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        />
      </label>
      <label className="flex items-center gap-1.5">
        đến
        <VnDateInput
          ariaLabel="Đến ngày"
          value={to}
          min={from || undefined}
          onChange={(v) => {
            setTo(v);
            setPage(1);
          }}
          className={`${FIELD_CLASS} ${TOUCH_H}`}
        />
      </label>
      {(from || to) && (
        <>
          <label className="flex items-center gap-1.5">
            Từ giờ
            <input type="time" aria-label="Từ giờ" value={fromTime} disabled={!from} onChange={(e) => { setFromTime(e.target.value); setPage(1); }} className={`${FIELD_CLASS} ${TOUCH_H}`} />
          </label>
          <label className="flex items-center gap-1.5">
            đến giờ
            <input type="time" aria-label="Đến giờ" value={toTime} disabled={!to} onChange={(e) => { setToTime(e.target.value); setPage(1); }} className={`${FIELD_CLASS} ${TOUCH_H}`} />
          </label>
        </>
      )}
      <span className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chọn nhanh khoảng ngày">
        {datePresets().map((d) => (
          <button key={d.key} type="button" aria-pressed={from === d.from && to === d.to} onClick={() => setRange(d.from, d.to)} className={chipClass(from === d.from && to === d.to)}>
            {d.label}
          </button>
        ))}
      </span>
      {(from || to) && (
        <button type="button" onClick={() => setRange('', '')} className={BTN_SMALL}>
          Bỏ lọc ngày
        </button>
      )}
      {badRange && <span className="text-danger-fg">Ngày bắt đầu phải trước ngày kết thúc.</span>}
    </div>
  );

  const extraFiltersEl = (
    <OrderExtraFilters
      value={extra}
      userLabel={userLabel}
      referrerLabel={referrerPick?.id === extra.referrerUserId ? referrerPick?.label : undefined}
      flashOrders={opsCountsQ.data?.flashOrders}
      onChange={(v, label) => {
        setPage(1);
        setExpandedId(null);
        setExtra(v);
        if (label !== undefined && v.referrerUserId) setReferrerPick({ id: v.referrerUserId, label });
      }}
    />
  );

  const resetPaging = () => {
    setPage(1);
    setExpandedId(null);
    setPaidNote(null);
  };
  const toggleQueue = (queue: OrderQueue) => {
    resetPaging();
    if (extra.queue === queue) {
      // Bật hàng đợi đã đặt 'Chờ thanh toán' + 'Cũ nhất trước': tắt thì trả về như trước khi bật (vào bằng link thì về "tất cả").
      const { queue: _queue, order: _order, ...rest } = extra;
      const before = queueBefore.current;
      queueBefore.current = null;
      setStatus(before?.status ?? '');
      setExtra(before?.order ? { ...rest, order: before.order } : rest);
      return;
    }
    if (!extra.queue) queueBefore.current = { status, ...(extra.order ? { order: extra.order } : {}) };
    setStatus(queueStatus(queue));
    setExtra({ ...extra, queue, order: queueSort(queue) });
  };
  const toggleOps = (k: OrderOpsKey) => {
    if (k === 'bankPending') return toggleQueue('bank_transfer_to_confirm');
    if (k === 'overdueCancelled') return toggleQueue('bank_transfer_overdue_cancelled');
    resetPaging();
    const { guest: _g, ...rest } = extra;
    setExtra(extra.guest ? rest : { ...extra, guest: 'web' });
  };
  // Chuyển khoản lẻ chờ tiền bật ở ô KPI "Chờ chuyển khoản" đầu tab (một lối vào cho một việc); ở đây còn hàng đợi đại lý.
  const queueChips = [
    { id: 'queue-dealer', label: `Đại lý chờ tiền${inboxCount('dealerTransferToConfirm') !== undefined ? ` (${inboxCount('dealerTransferToConfirm')})` : ''}`, on: extra.queue === 'dealer_transfer_to_confirm', flip: () => toggleQueue('dealer_transfer_to_confirm') },
  ];
  // Xác nhận tiền xong đơn rời hàng đợi: giữ câu báo trên danh sách, và trên điện thoại mở luôn đơn kế tiếp thay vì đóng ngăn kéo.
  const onPaid = (o: AdminOrder, message: string, alreadyPaid: boolean) => {
    const list = q.data?.data ?? [];
    const at = list.findIndex((x) => (x.id || x.code) === (o.id || o.code));
    const total = q.data?.meta.total;
    const note: PaidNoteState = { code: o.code, remaining: extra.queue && total !== undefined ? Math.max(0, total - 1) : null, ...(alreadyPaid ? { message } : {}) };
    // Chỉ chuyển sang đơn kế tiếp khi ngăn kéo còn đang mở đúng đơn vừa xác nhận: khách đã đóng hay mở đơn khác thì không bật ngăn kéo/thay đơn của họ.
    if (narrow && extra.queue && expandedIdNow.current === (o.id || o.code)) {
      const next = list[at + 1] ?? (at > 0 ? list[at - 1] : undefined);
      const nextId = next ? next.id || next.code : null;
      setExpandedId(nextId);
      if (nextId) note.openedNextId = nextId;
    }
    setPaidNote(note);
  };
  // Từ hồ sơ khách sang danh sách đơn: bỏ mọi bộ lọc cũ để đơn cần xem không bị ẩn.
  const showOrders = (next: { search?: string; userId?: string; label?: string }) => {
    setProfileId(null);
    setExpandedId(null);
    setPaidNote(null);
    setPage(1);
    setStatus('');
    setInvoice('');
    setFrom('');
    setTo('');
    setFromTime('');
    setToTime('');
    setSearchInput(next.search ?? '');
    setSearch(next.search ?? '');
    setExtra(next.userId ? { userId: next.userId, order: 'desc' } : {});
    setUserLabel(next.label ?? '');
    onRecyclingChange('');
    onPancakeChange('');
  };
  const queueEl = narrow ? (
    // Điện thoại: một nhóm "Cần xử lý" thay cho ba hàng chip mỗi hàng một "Mọi đơn"; bấm chip đang bật để tắt.
    <div role="group" aria-label="Cần xử lý" className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-600">Cần xử lý</h3>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ...queueChips,
            { id: 'rec-attention', label: `Cần xử lý thu gom${attentionQ.data !== undefined ? ` (${attentionQ.data})` : ''}`, on: recycling === 'attention', flip: () => onRecyclingChange(recycling === 'attention' ? '' : 'attention') },
            { id: 'rec-all', label: 'Có thu gom', on: recycling === 'all', flip: () => onRecyclingChange(recycling === 'all' ? '' : 'all') },
            { id: 'pk-attention', label: `Cần xử lý Pancake${pancakeQ.data !== undefined ? ` (${pancakeQ.data})` : ''}`, on: pancake === 'attention', flip: () => onPancakeChange(pancake === 'attention' ? '' : 'attention') },
            { id: 'pk-unsynced', label: 'Chưa lên Pancake', on: pancake === 'unsynced', flip: () => onPancakeChange(pancake === 'unsynced' ? '' : 'unsynced') },
            { id: 'vat-pending', label: `VAT chờ xuất${invoicePendingQ.data !== undefined ? ` (${invoicePendingQ.data})` : ''}`, on: invoice === 'pending', flip: () => setInvoice(invoice === 'pending' ? '' : 'pending') },
            { id: 'vat-issued', label: 'VAT đã xuất', on: invoice === 'issued', flip: () => setInvoice(invoice === 'issued' ? '' : 'issued') },
          ]
        ).map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={c.on}
            onClick={() => {
              resetPaging();
              c.flip();
            }}
            className={chipClass(c.on)}
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  ) : (
    <>
      {/* Hàng đợi chờ nhận tiền chuyển khoản (số từ hộp việc) */}
      <div role="group" aria-label="Chờ nhận tiền chuyển khoản" className="flex flex-wrap items-center gap-2">
        {queueChips.map((c) => (
          <button key={c.id} type="button" aria-pressed={c.on} onClick={c.flip} className={chipClass(c.on)}>
            {c.label}
          </button>
        ))}
      </div>
      {/* Bộ lọc đơn thu kèm Gomdon */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Lọc đơn thu kèm Gomdon">
        {RECYCLING_FILTERS.map((f) => {
          const active = recycling === f.k;
          const count = f.k === 'attention' ? attentionQ.data : undefined;
          return (
            <button
              key={f.k || 'none'}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setPage(1);
                setExpandedId(null);
                onRecyclingChange(f.k);
              }}
              className={`min-h-[44px] rounded-full px-3 py-1 text-xs font-medium sm:min-h-[32px] ${
                active
                  ? f.k === 'attention'
                    ? 'bg-danger-fg text-stone-0'
                    : 'bg-forest-600 text-stone-0'
                  : f.k === 'attention' && (count ?? 0) > 0
                    ? 'bg-danger-bg text-danger-fg ring-1 ring-danger-fg'
                    : 'bg-stone-100 text-stone-700'
              }`}
            >
              {f.k === 'all' && <Recycle aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 align-text-bottom" />}
              {f.label}
              {count !== undefined && ` (${count})`}
            </button>
          );
        })}
        {recycling === 'attention' && (
          <span className="text-xs text-stone-500">
            Vận đơn Gomdon tạo lỗi / cần kiểm tra / chưa cấu hình, hoặc Gomdon báo huỷ-hoàn-thất bại khi đơn còn mở; đơn huỷ mà huỷ vận đơn
            không được.
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={pancake === 'attention'}
          onClick={() => {
            setPage(1);
            setExpandedId(null);
            onPancakeChange(pancake === 'attention' ? '' : 'attention');
          }}
          className={`min-h-[44px] rounded-full px-3 py-1 text-xs font-medium sm:min-h-[32px] ${
            pancake === 'attention'
              ? 'bg-danger-fg text-stone-0'
              : pancakeCount > 0
                ? 'bg-danger-bg text-danger-fg ring-1 ring-danger-fg'
                : 'bg-stone-100 text-stone-700'
          }`}
        >
          <AlertTriangle aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 align-text-bottom" />
          Cần xử lý Pancake{pancakeQ.data !== undefined && ` (${pancakeQ.data})`}
        </button>
        <button
          type="button"
          aria-pressed={pancake === 'unsynced'}
          onClick={() => {
            setPage(1);
            setExpandedId(null);
            onPancakeChange(pancake === 'unsynced' ? '' : 'unsynced');
          }}
          className={`min-h-[44px] rounded-full px-3 py-1 text-xs font-medium sm:min-h-[32px] ${
            pancake === 'unsynced' ? 'bg-forest-600 text-stone-0' : 'bg-stone-100 text-stone-700'
          }`}
        >
          Chưa lên Pancake
        </button>
        {pancake === 'attention' && (
          <span className="text-xs text-stone-500">
            Pancake báo trạng thái hệ thống không tự áp được: đơn bị xoá, đang hoàn / hoàn một phần, đã nhận tiền khi đơn đã huỷ, báo
            đã giao khi đơn đang do Gomdon giao…
          </span>
        )}
        {pancake === 'unsynced' && (
          <span className="text-xs text-stone-500">
            Đơn còn trong kho mà kho Pancake chưa có: đẩy lỗi, quá hạn tự đẩy, Pancake chưa cấu hình, hoặc chưa đẩy sau 15 phút.
          </span>
        )}
      </div>

      {/* Bộ lọc đơn yêu cầu hoá đơn VAT */}
      <InvoiceFilterChips
        value={invoice}
        onChange={(v) => {
          setPage(1);
          setExpandedId(null);
          setInvoice(v);
        }}
      />
    </>
  );

  return (
    <div className="space-y-4">
      <OrderOpsStrip
        counts={opsCountsQ.data}
        active={{ guest: extra.guest === 'web', bankPending: extra.queue === 'bank_transfer_to_confirm', overdueCancelled: extra.queue === 'bank_transfer_overdue_cancelled' }}
        onToggle={toggleOps}
      />
      {/* Search, Filter, and Export bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card">
        <form onSubmit={handleSearchSubmit} className="flex min-w-[260px] flex-1 items-center gap-2">
          <input
            type="text"
            aria-label="Tìm đơn theo mã đơn, mã vận đơn, mã Pancake, SĐT, tên khách hoặc tên người nhận"
            placeholder={narrow ? 'Mã đơn, SĐT, tên…' : 'Tìm mã đơn, vận đơn, SĐT, tên khách hoặc người nhận…'}
            maxLength={100}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={`${FIELD_CLASS} ${TOUCH_H} flex-1`}
          />
          <button
            type="submit"
            className={`${BTN_PRIMARY} whitespace-nowrap`}
          >
            Tìm kiếm
          </button>
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setSearch('');
                setPage(1);
              }}
              className={`${BTN_SECONDARY} whitespace-nowrap`}
            >
              Xoá lọc
            </button>
          )}
        </form>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {narrow ? (
            <div role="group" aria-label="Lọc đơn theo trạng thái" className="-mx-1 flex w-full gap-2 overflow-x-auto px-1 pb-1">
              {ORDER_STATUS_CHIPS.map((c) => (
                <button key={c.k || 'all'} type="button" aria-pressed={status === c.k} onClick={() => handleStatusChange(c.k)} className={`${chipClass(status === c.k)} shrink-0`}>
                  {c.label}
                  {statusCount(c.k) !== undefined && <span data-chip-count> ({statusCount(c.k)})</span>}
                </button>
              ))}
            </div>
          ) : (
            <select
              aria-label="Lọc đơn theo trạng thái"
              value={status}
              onChange={(e) => handleStatusChange(e.target.value)}
              className={`${FIELD_CLASS} ${TOUCH_H}`}
            >
              {[
                ['', 'Tất cả trạng thái'],
                ['PENDING_PAYMENT', 'Chờ thanh toán'],
                ['CONFIRMED', 'Đã xác nhận'],
                ['PACKED', 'Đã đóng gói'],
                ['SHIPPING', 'Đang vận chuyển'],
                ['DELIVERED', 'Đã giao hàng'],
                ['CANCELLED', 'Đã huỷ'],
                ['RETURNED', 'Đã trả hàng'],
              ].map(([k, label]) => (
                <option key={k || 'all'} value={k}>
                  {label}
                  {statusCount(k!) !== undefined ? ` (${statusCount(k!)})` : ''}
                </option>
              ))}
            </select>
          )}

          {narrow && (
            <button type="button" aria-haspopup="dialog" onClick={() => setFilterOpen(true)} className={`${BTN_SECONDARY} whitespace-nowrap`}>
              Lọc{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </button>
          )}
          {canFinance && (
            <button
              type="button"
              onClick={() => void exportAll()}
              disabled={exporting || badRange || !q.data || q.data.meta.total === 0}
              className={`${BTN_SECONDARY} flex items-center gap-1.5 whitespace-nowrap`}
              title="Xuất mọi đơn khớp bộ lọc ra file CSV cho Excel / kế toán"
            >
              <Download aria-hidden="true" className="h-4 w-4 shrink-0" />
              {exporting ? 'Đang xuất…' : 'Xuất CSV (Excel)'}
            </button>
          )}
          {/* Đang chọn đơn thì thanh dưới có nút in các đơn đã chọn: chỉ một nút in hiện ra mỗi lúc. */}
          {bulkTargets.includes('PACKED') && bulk.size === 0 && (
            <PickListFilterButton
              filter={{ status: status || undefined, search: search || undefined, recycling: recycling || undefined, invoice: invoice || undefined, pancake: pancake || undefined, from: fromQ || undefined, to: toQ || undefined, extra }}
              total={q.data?.meta.total}
              disabled={badRange}
            />
          )}
        </div>
        {!narrow && dateRow}
        {exportMsg && (
          <p role="status" className={`w-full text-xs ${exportMsg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
            {exportMsg.text}
          </p>
        )}
      </div>

      {!narrow && (
        <>
          {extraFiltersEl}
          {queueEl}
        </>
      )}
      {narrow && extra.queue && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
          {extra.queue === 'dealer_transfer_to_confirm'
            ? 'Đang xem đơn đại lý trả trước chưa nhận tiền, cũ nhất trước.'
            : extra.queue === 'bank_transfer_overdue_cancelled'
              ? 'Đang xem đơn chuyển khoản hệ thống tự huỷ vì quá hạn, mới nhất trước.'
              : 'Đang xem đơn lẻ chuyển khoản chưa nhận tiền, cũ nhất trước.'}
          <button
            type="button"
            onClick={() => {
              const { queue: _queue, ...rest } = extra;
              resetPaging();
              setExtra(rest);
            }}
            className={BTN_SMALL}
          >
            Bỏ lọc chuyển khoản
          </button>
        </p>
      )}
      {narrow && extra.userId && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
          Đang xem đơn của {userLabel || 'một khách'}.
          <button
            type="button"
            onClick={() => {
              const { userId: _userId, ...rest } = extra;
              resetPaging();
              setExtra(rest);
            }}
            className={BTN_SMALL}
          >
            Bỏ lọc khách
          </button>
        </p>
      )}
      {paidNote && <PaidNote note={paidNote} onDismiss={() => setPaidNote(null)} />}

      {/* Orders Table */}
      {q.isError && (
        <LoadError
          message={`Không tải được danh sách đơn hàng${q.error ? `: ${loadErrorText(q.error)}` : '.'}`}
          onRetry={() => q.refetch()}
        />
      )}
      {q.isLoading && (narrow ? <ListSkeleton label="Đang tải danh sách đơn hàng" rows={5} className="h-20" /> : <TableSkeleton label="Đang tải danh sách đơn hàng" />)}

      {q.data && narrow && (
        // Điện thoại: mỗi đơn một thẻ (mã, tiền, trạng thái, khách, ngày) như "Đơn hàng mới nhất" ở Tổng quan; bảng 3 cột cuộn ngang cắt mất cột Tổng tiền.
        <ul ref={cardsTopRef} aria-label="Danh sách đơn hàng" data-orders-cards className="scroll-mt-24 divide-y divide-stone-100 rounded-card border border-stone-200 bg-stone-0 shadow-card">
          {q.data.data.length === 0 ? (
            <li className="py-8 text-center text-sm text-stone-500">{ordersEmptyText(search, Boolean(status) || activeFilterCount > 0)}</li>
          ) : (
            q.data.data.map((o) => (
              <li key={o.id || o.code} className="flex items-start">
                {bulkTargets.length > 0 && <OrderSelectBox order={{ id: o.id || o.code, code: o.code }} selection={bulk} />}
                <button type="button" aria-haspopup="dialog" onClick={() => setExpandedId(o.id || o.code)} className="block min-h-[44px] w-full min-w-0 px-3 py-3 text-left">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words font-semibold text-forest-700">{o.code}</span>
                    <span className="shrink-0 font-semibold text-forest-700">{formatVnd(o.total)}</span>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <OrderStatusBadge status={o.status} />
                    <OrderGuestBadge order={o} />
                    {o.fulfiller === 'MERCHANT' && <ToneBadge tone="info">Gian hàng tự giao</ToneBadge>}
                    <RecyclingBadge order={o} />
                    <PancakeAttentionBadge order={o} />
                    <PaymentUnlinkedBadge order={o} />
                    <PancakeSyncBadge order={o} />
                  </span>
                  <span className="mt-1 block text-xs text-stone-600">
                    {o.user?.fullName ?? 'Khách lẻ'}
                    {orderCustomerPhone(o) ? ` · ${orderCustomerPhone(o)}` : ''}
                  </span>
                  <span className="mt-0.5 block text-xs text-stone-500">
                    {formatDate(o.createdAt)} · {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod}
                  </span>
                  {o.paymentStatus && <PaymentStatusShort order={o} />}
                  <OrderPaymentDeadline order={o} />
                  <OrderCancellationLine order={o} />
                  <OrderRecipientLine order={o} />
                </button>
              </li>
            ))
          )}
        </ul>
      )}

      {q.data && !narrow && (
        <ScrollRegion ref={tableTopRef} stickyHead label="Danh sách đơn hàng" className="scroll-mt-24 rounded-card border border-stone-200 bg-stone-0 shadow-card">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-stone-500">
              <tr>
                <th className={`${STICKY_FIRST_TH} px-3 py-2.5 font-medium`}>Mã đơn</th>
                <th className={`${STICKY_TH} px-3 py-2.5 font-medium`}>Khách hàng</th>
                <th className={`${STICKY_TH} hidden px-3 py-2.5 font-medium md:table-cell`}>Thanh toán</th>
                <th className={`${STICKY_TH} px-3 py-2.5 font-medium`}>Tổng tiền</th>
                <th className={`${STICKY_TH} hidden whitespace-nowrap px-3 py-2.5 font-medium md:table-cell`}>Trạng thái</th>
                <th className={`${STICKY_TH} hidden px-3 py-2.5 font-medium md:table-cell`}>Ngày đặt</th>
                <th className={`${STICKY_TH} hidden whitespace-nowrap px-3 py-2.5 text-right font-medium md:table-cell`}>Chi tiết / Cập nhật</th>
              </tr>
            </thead>
            <tbody>
              {q.data.data.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-sm text-stone-500">
                    {ordersEmptyText(search, Boolean(status) || activeFilterCount > 0)}
                  </td>
                </tr>
              ) : (
                q.data.data.map((o) => {
                  const isExpanded = expandedId === (o.id || o.code);
                  return (
                    <React.Fragment key={o.id || o.code}>
                      <tr
                        className="group cursor-pointer border-t border-stone-100 hover:bg-stone-50"
                        // Cả hàng bấm được (ô "Xem & Sửa" chỉ cao ~26px); đang bôi đen chữ để sao chép thì không tính là bấm mở. Bàn phím dùng nút "Xem & Sửa".
                        onClick={() => {
                          if (window.getSelection()?.toString()) return;
                          setExpandedId(isExpanded ? null : (o.id || o.code));
                        }}
                      >
                        <td className={`${STICKY_FIRST_TD} px-3 py-3`}>
                          <div className="flex items-center gap-1">
                            {bulkTargets.length > 0 && <OrderSelectBox order={{ id: o.id || o.code, code: o.code }} selection={bulk} />}
                            <div className="font-semibold text-stone-800">{o.code}</div>
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            <OrderGuestBadge order={o} />
                            {o.fulfiller === 'MERCHANT' && (
                              <ToneBadge tone="info" title={o.fulfillerStorefront?.title ?? undefined}>
                                Gian hàng tự giao
                              </ToneBadge>
                            )}
                            <RecyclingBadge order={o} />
                            <PancakeAttentionBadge order={o} />
                            <PaymentUnlinkedBadge order={o} />
                            <PancakeSyncBadge order={o} />
                          </div>
                          <div className="mt-1 space-y-1 md:hidden">
                            <OrderStatusBadge status={o.status} />
                            <div className="text-[11px] text-stone-500">
                              {formatDate(o.createdAt)} · {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod}
                            </div>
                            {o.paymentStatus && <PaymentStatusShort order={o} />}
                            <OrderPaymentDeadline order={o} />
                            <OrderCancellationLine order={o} />
                          </div>
                        </td>
                        <td className="min-w-[9rem] px-3 py-3">
                          <div className="font-medium text-stone-900">{o.user?.fullName ?? 'Khách lẻ'}</div>
                          {orderCustomerPhone(o) && <div className="text-xs text-stone-500">{orderCustomerPhone(o)}</div>}
                          <OrderRecipientLine order={o} />
                        </td>
                        <td className="hidden px-3 py-3 md:table-cell">
                          <div className="text-xs font-medium text-stone-700">
                            {PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod}
                          </div>
                          {o.paymentStatus && <PaymentStatusShort order={o} />}
                          <OrderPaymentDeadline order={o} />
                          {o.type === 'DEALER' && (
                            <div className="text-[11px] font-medium text-warning-fg">
                              Đại lý{o.dealerOnCredit === true ? ' · công nợ' : o.dealerOnCredit === false ? ' · trả trước' : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 font-semibold text-forest-700">{formatVnd(o.total)}</td>
                        <td className="hidden px-3 py-3 md:table-cell">
                          <OrderStatusBadge status={o.status} />
                          <OrderCancellationLine order={o} />
                        </td>
                        <td className="hidden px-3 py-3 text-xs text-stone-500 md:table-cell">
                          {formatDate(o.createdAt)}
                        </td>
                        <td className="hidden px-3 py-3 text-right md:table-cell">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedId(isExpanded ? null : (o.id || o.code));
                            }}
                            className={`${BTN_SMALL} inline-flex items-center gap-1 whitespace-nowrap`}
                          >
                            {isExpanded ? 'Đóng' : 'Xem & Sửa'}
                            {isExpanded ? <ChevronUp className="h-3 w-3" aria-hidden /> : <ChevronDown className="h-3 w-3" aria-hidden />}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr ref={detailRowRef} className="border-t border-stone-100 bg-stone-50">
                          <td colSpan={7} className="px-4 py-3">
                            <OrderDetailBody o={o} isAdmin={isAdmin} canFinance={canFinance} canWarehouse={canWarehouse} onPaid={(message, alreadyPaid) => onPaid(o, message, alreadyPaid)} onOpenProfile={canViewProfile && o.user?.id ? () => setProfileId(o.user!.id) : undefined} canEditStaffNote={canViewProfile} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollRegion>
      )}

      {narrow && filterOpen && (
        <SideDrawer title="Lọc đơn hàng" onClose={() => setFilterOpen(false)}>
          <div className="space-y-4">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-600">Ngày đặt</h3>
              {dateRow}
            </div>
            {queueEl}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-600">Loại đơn, thanh toán, nguồn</h3>
              {extraFiltersEl}
            </div>
            <button type="button" onClick={() => setFilterOpen(false)} className={`${BTN_PRIMARY} w-full`}>
              Xem {q.data ? `${q.data.meta.total} ` : ''}đơn
            </button>
          </div>
        </SideDrawer>
      )}

      {narrow && expandedOrder && (
        <SideDrawer key={expandedOrder.id || expandedOrder.code} title={`Đơn ${expandedOrder.code}`} onClose={() => setExpandedId(null)}>
          {paidNote?.openedNextId === (expandedOrder.id || expandedOrder.code) && <PaidNote note={paidNote} suffix=" Đang mở đơn kế tiếp." className="mb-3" />}
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <OrderStatusBadge status={expandedOrder.status} />
            <span className="font-semibold text-forest-700">{formatVnd(expandedOrder.total)}</span>
            <span className="text-xs text-stone-500">
              {PAYMENT_METHOD_LABELS[expandedOrder.paymentMethod] ?? expandedOrder.paymentMethod} · {formatDateTime(expandedOrder.createdAt)}
            </span>
          </div>
          <OrderDetailBody o={expandedOrder} isAdmin={isAdmin} canFinance={canFinance} canWarehouse={canWarehouse} onPaid={(message, alreadyPaid) => onPaid(expandedOrder, message, alreadyPaid)} onOpenProfile={canViewProfile && expandedOrder.user?.id ? () => setProfileId(expandedOrder.user!.id) : undefined} canEditStaffNote={canViewProfile} />
        </SideDrawer>
      )}

      {profileId && (
        <UserDetailDrawer
          userId={profileId}
          isAdmin={isAdmin}
          onClose={() => setProfileId(null)}
          onOpenOrder={(code) => showOrders({ search: code })}
          onOpenUserOrders={(id, label) => showOrders({ userId: id, label })}
        />
      )}

      <AdminPagination
        page={page}
        totalPages={q.data ? totalPages : 1}
        total={q.data?.meta.total ?? 0}
        noun="đơn hàng"
        onPageChange={setPage}
        scrollTargetRef={narrow ? cardsTopRef : tableTopRef}
      />
      {bulkTargets.length > 0 && <OrderBulkBar selection={bulk} targets={bulkTargets} pageOrders={(q.data?.data ?? []).map((o) => ({ id: o.id || o.code, code: o.code }))} />}
    </div>
  );
}

/** Ô gọn tình trạng thanh toán ở dòng đơn; "Đang hoàn tiền" tô cảnh báo vì tiền chưa về khách. */
function PaymentStatusShort({ order: o }: { order: AdminOrder }) {
  const pending = isRefundInProgress(o, o.customerRefunds);
  return (
    <div data-payment-short className={`text-[11px] ${pending ? 'font-medium text-warning-fg' : 'text-stone-500'}`}>
      {orderPaymentStatusShort(o, o.customerRefunds)}
    </div>
  );
}

/** Dòng "Khách: tên · SĐT" đầu chi tiết đơn; có `onOpenProfile` thì kèm nút mở hồ sơ khách (đơn, sổ ví, Điểm Xanh). */
function OrderCustomerLine({ order: o, onOpenProfile }: { order: AdminOrder; onOpenProfile?: () => void }) {
  if (!o.user) return null;
  return (
    <div data-order-customer className="flex flex-wrap items-center gap-x-2 text-xs text-stone-700">
      <span>
        <span className="font-semibold">Khách:</span> {o.user.fullName ?? 'Khách lẻ'}
        {o.user.phone ? ` · ${o.user.phone}` : ''}
      </span>
      {onOpenProfile && (
        <button type="button" onClick={onOpenProfile} className="min-h-[44px] font-semibold text-forest-700 underline-offset-2 hover:underline sm:min-h-0">
          Xem hồ sơ
        </button>
      )}
    </div>
  );
}

/** Đơn quà/đặt hộ: người nhận khác chủ tài khoản — hiện ra để kết quả tìm theo tên người nhận không trông như khớp nhầm. */
function OrderRecipientLine({ order: o }: { order: AdminOrder }) {
  const recipient = o.shippingAddress?.recipient?.trim();
  if (!recipient || recipient === o.user?.fullName?.trim()) return null;
  const phone = o.shippingAddress?.phone?.trim();
  return (
    <div data-order-recipient className="mt-0.5 break-words text-[11px] text-stone-500">
      Nhận: {recipient}
      {phone ? ` · ${phone}` : ''}
    </div>
  );
}

interface PaidNoteState {
  code: string;
  remaining: number | null;
  /** Câu của máy chủ khi đơn đã được người khác ghi nhận trước: không nói như chính mình vừa ghi nhận. */
  message?: string;
  /** Điện thoại, đang làm hàng đợi: id đơn ngăn kéo vừa nhảy sang, để ngăn kéo đó nhắc kết quả đơn trước. */
  openedNextId?: string;
}

function PaidNote({ note, onDismiss, suffix = '', className = '' }: { note: PaidNoteState; onDismiss?: () => void; suffix?: string; className?: string }) {
  return (
    <p role="status" className={`flex flex-wrap items-center gap-2 rounded-control bg-success-bg px-3 py-2 text-sm text-success-fg ${className}`}>
      <span>
        {note.message ?? `Đã ghi nhận đơn ${note.code}.`}
        {note.remaining === null ? '' : note.remaining === 0 ? ' Không còn đơn chờ.' : ` Còn ${note.remaining} đơn chờ.`}
        {suffix}
      </span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className={BTN_SMALL}>
          Ẩn
        </button>
      )}
    </p>
  );
}

/** Chi tiết + thao tác một đơn — mở rộng trong bảng trên máy tính, trong ngăn kéo trên điện thoại. */
function OrderDetailBody({
  o,
  isAdmin,
  canFinance,
  canWarehouse,
  onPaid,
  onOpenProfile,
  canEditStaffNote = false,
}: {
  o: AdminOrder;
  isAdmin: boolean;
  canFinance: boolean;
  canWarehouse: boolean;
  /** Xác nhận tiền xong: danh sách giữ câu báo và (điện thoại, đang làm hàng đợi) mở đơn kế tiếp. */
  onPaid?: (message: string, alreadyPaid: boolean) => void;
  /** Có thì dòng "Khách" có nút "Xem hồ sơ" (chỉ ADMIN và nhân viên CSKH được xem hồ sơ khách). */
  onOpenProfile?: () => void;
  /** ADMIN và nhân viên CSKH sửa được ghi chú nội bộ cho kho (người xem khác chỉ đọc). */
  canEditStaffNote?: boolean;
}) {
  return (
    <div className="space-y-3">
      <OrderCustomerLine order={o} onOpenProfile={onOpenProfile} />
      <OrderPaymentSummary order={o} isAdmin={isAdmin} />
      <PaymentUnlinkedPanel order={o} isAdmin={isAdmin} canFinance={canFinance} />
      {canWarehouse && <PancakeAttentionPanel order={o} />}
      {canWarehouse && <PancakeSyncPanel order={o} />}

      {/* Order items */}
      <div>
        <div className="text-xs font-semibold uppercase text-stone-500">Sản phẩm trong đơn:</div>
        {o.items && o.items.length > 0 ? (
          <div className="mt-1 divide-y divide-stone-200 rounded-control border border-stone-200 bg-stone-0">
            {o.items.map((it) => (
              <div key={it.id} className="flex items-center justify-between px-3 py-2 text-xs">
                <div>
                  <span className="font-medium text-stone-800">{it.productName}</span>
                  {it.variationName && <span className="text-stone-500"> ({it.variationName})</span>}
                  {!!it.backorderedQty && (
                    <span className="ml-2 rounded-full bg-warning-bg px-2 py-0.5 text-[10px] font-semibold text-warning-fg">
                      Đặt trước {it.backorderedQty}
                    </span>
                  )}
                </div>
                <div className="text-right">
                  <span className="text-stone-500">{it.quantity} x {formatVnd(it.unitPrice)}</span>
                  <span className="ml-3 font-semibold text-stone-800">{formatVnd(it.total)}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-stone-500">Không có danh sách sản phẩm chi tiết.</p>
        )}
      </div>

      {canFinance && <OrderInvoiceBreakdown order={o} />}

      <OrderShippingAddress order={o} />

      {o.note && (
        <div className="text-xs text-stone-600">
          <span className="font-semibold">Ghi chú từ khách:</span> {o.note}
        </div>
      )}

      <OrderStaffNotePanel order={o} canEdit={canEditStaffNote} />

      {(o.shippingCode || o.shippingStatus) && !o.hasRecyclingPickup && (
        <div className="text-xs text-stone-600">
          <span className="font-semibold">Vận chuyển:</span> {o.shippingPartner ?? ''} {o.shippingCode ?? ''}
          {o.shippingStatus ? ` · ${shippingStatusLabel(o.shippingStatus)}` : ''}
        </div>
      )}

      {canFinance && <OrderInvoicePanel order={o} />}
      {isAdmin && <OrderReferralPanel order={o} />}

      {canWarehouse && <RecyclingPanel order={o} />}

      {/* Đơn đại lý trả trước chờ chuyển khoản: admin xác nhận đã nhận tiền (tự ẩn khi không đủ điều kiện). */}
      {canFinance && <DealerPaymentPanel order={o} />}

      {/* Sổ công nợ đại lý (mọi đơn ĐẠI LÝ, không riêng đơn ghi công nợ) — A5-09. */}
      {canFinance && <DealerCreditPanel order={o} />}

      {/* Nút trạng thái + "Đã nhận tiền" theo allowedTransitions/canConfirmPayment của API (C-024). */}
      <OrderStatusActions order={o} canConfirmPayment={canFinance} canResync={isAdmin} canRecordLate={isAdmin} onPaid={onPaid} />

      <OrderStatusHistory order={o} />
    </div>
  );
}

type ReturnsFilter = 'REQUESTED' | 'TO_RECEIVE' | 'APPROVED' | 'REJECTED' | '';

const RETURNS_FILTER_LABELS: Record<ReturnsFilter, string> = {
  REQUESTED: 'Chờ duyệt',
  TO_RECEIVE: 'Chờ nhận hàng về',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Đã từ chối',
  '': 'Tất cả trạng thái',
};

function ReturnsTab({
  ownerId,
  canReview = true,
  canReceive = true,
  initialFilter = 'REQUESTED',
  defaultFilter = 'REQUESTED',
}: {
  /** Tài khoản đang xem: chỉ chuỗi tìm đã giữ cho đúng tài khoản này mới được khôi phục. */
  ownerId?: string;
  canReview?: boolean;
  canReceive?: boolean;
  initialFilter?: ReturnsFilter;
  /** Bộ lọc tab dùng khi không có hạt giống từ hộp thư việc; khác `initialFilter` khi mở từ thẻ như "Chờ nhận hàng về". */
  defaultFilter?: ReturnsFilter;
}) {
  // Mục "Tất cả trạng thái" có giá trị rỗng, trên URL ghi là `all` để phân biệt với "chưa chọn".
  const [filter, setFilter] = useState<ReturnsFilter>(() => {
    const fromUrl = readUrlChoice('status', [...Object.keys(RETURNS_FILTER_LABELS).filter(Boolean), 'all'], '');
    return fromUrl === 'all' ? '' : fromUrl ? (fromUrl as ReturnsFilter) : initialFilter;
  });
  const [searchInput, setSearchInput] = useState(() => readSearchFor('returns', ownerId));
  const search = useDebounced(searchInput.trim(), 300);
  useSearchPersistence('returns', search);
  useUrlParams({ status: filter === defaultFilter ? '' : filter || 'all', q: urlSearchValue(search) });
  // Lời lỗi của Từ chối / "Đã nhận hàng về" nằm ở đây, ngoài từng hàng: tab lọc mặc định "Chờ duyệt", yêu cầu bị admin khác xử lý trước thì tải lại làm hàng rời bộ lọc và lời lỗi vẫn còn.
  const [actionError, setActionError] = useState<string | null>(null);
  // Trước đây 1 trang (mặc định 20 của BE) và vứt meta → quá 20 yêu cầu thì các yêu cầu CŨ NHẤT (sát hạn
  // 7 ngày nhất) biến mất im lặng. Nay "Tải thêm" + hiện tổng.
  const oldestFirst = filter === 'REQUESTED' || filter === 'TO_RECEIVE';
  const q = useInfiniteQuery({
    queryKey: ['admin-returns', filter, search],
    queryFn: ({ pageParam }) =>
      listReturnRequests(filter || undefined, pageParam, undefined, oldestFirst ? 'asc' : undefined, search || undefined),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageParam(last.meta),
  });
  const pending = oldestFirst;
  const view = mergeQueuePages(q.data?.pages, pending);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Tìm yêu cầu đổi/trả theo mã đơn hoặc SĐT khách"
            placeholder="Mã đơn hoặc SĐT khách"
            maxLength={100}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={`${FIELD_CLASS} ${TOUCH_H} w-full sm:w-56`}
          />
          <select
            aria-label="Lọc yêu cầu đổi/trả theo trạng thái"
            value={filter}
            onChange={(e) => setFilter(e.target.value as ReturnsFilter)}
            className={`${FIELD_CLASS} ${TOUCH_H}`}
          >
            {(Object.keys(RETURNS_FILTER_LABELS) as ReturnsFilter[]).map((s) => (
              <option key={s} value={s}>
                {RETURNS_FILTER_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <span className="text-xs text-stone-500">
          Khách trả theo dòng và số lượng. Duyệt: xem số tiền tính sẵn rồi xác nhận (hoàn tiền, đảo điểm/hoa hồng);
          bấm &quot;Đã nhận hàng về&quot; khi hàng về kho (kiểm tồn trên Pancake đã cộng lại hàng trả chưa; chỉ nhập kho trên Pancake nếu phiếu hoàn không tự cộng. Tồn kho Tubu lấy theo Pancake).
        </span>
      </div>
      {q.data && (
        <p className="mt-2 text-xs text-stone-500">
          {view.label} yêu cầu{pending ? ' · cũ nhất trước' : ''}
        </p>
      )}
      <QueueMoreNotice pending={pending} view={view} noun="yêu cầu" />

      <div className="mt-3 space-y-3">
        {q.isError && <LoadError message="Không tải được danh sách yêu cầu đổi/trả." onRetry={() => q.refetch()} />}
        {actionError && <p role="alert" className="text-sm text-danger-fg">{actionError}</p>}
        {q.isLoading && <ListSkeleton label="Đang tải danh sách yêu cầu" rows={3} className="h-24" />}
        {view.items.map((r) => <ReturnRow key={r.id} item={r} canReview={canReview} canReceive={canReceive} onActionError={setActionError} />)}
        {q.data && view.items.length === 0 && <Empty>{search ? `Không có yêu cầu đổi/trả nào khớp "${search}". ${searchEmptyHint(search, { phoneMasked: false }) ?? ''}`.trim() : 'Không có yêu cầu đổi/trả nào.'}</Empty>}
      </div>
      <LoadMoreButton
        hasMore={view.hasMore}
        loading={q.isFetchingNextPage}
        onClick={() => q.fetchNextPage()}
        error={q.isFetchNextPageError}
      />
    </div>
  );
}

const ROLES: UserRole[] = ['CUSTOMER', 'AFFILIATE', 'DEALER', 'STAFF', 'ADMIN'];

function UsersTab({ isAdmin = true, onOpenOrder, onOpenUserOrders }: { isAdmin?: boolean; onOpenOrder?: (code: string) => void; onOpenUserOrders?: (userId: string, label: string) => void }) {
  // Trước đây gọi listUsers(1) CỐ ĐỊNH trang 1, không có UI phân trang — hệ thống có hơn 20
  // người dùng (limit mặc định của BE) thì phần còn lại vĩnh viễn không xem/không cấp quyền
  // được. Thêm page state + nút chuyển trang, mirror đúng pattern OrdersTab cùng file.
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [guests, setGuests] = useState(false);
  // CSKH (không phải ADMIN) chỉ tra từng khách: chưa gõ từ khoá hợp lệ thì không gọi API, và chỉ xem tối đa STAFF_USER_MAX_PAGE trang.
  const searchProblem = isAdmin ? null : staffUserSearchProblem(search);
  const q = useQuery({
    queryKey: ['admin-users', page, search, guests],
    queryFn: () => listUsers(page, search || undefined, guests),
    enabled: !searchProblem,
  });
  const totalPages = q.data ? Math.min(Math.ceil(q.data.meta.total / q.data.meta.limit), isAdmin ? Infinity : STAFF_USER_MAX_PAGE) : 1;
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Khoá/mở khoá ở hàng cuối bảng dài: thông báo inline đứng đầu tab nằm ngoài tầm mắt nên đẩy lên toast (không có toast thì vẫn inline).
  const inlineMsg = useToastedMessage(msg);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const narrow = useNarrowScreen();
  const listTopRef = useRef<HTMLDivElement>(null);
  const { ask, dialog } = useConfirm();
  const qc = useQueryClient();

  const exportAll = async () => {
    setMsg(null);
    setExporting(true);
    try {
      const r = await downloadUsersCsv(search || undefined, guests);
      setMsg({ ok: true, text: `Đã tải ${r.filename} — mọi người dùng khớp tìm kiếm, không chỉ trang đang xem.` });
    } catch (e) {
      setMsg({ ok: false, text: actionErrorText(e) });
    } finally {
      setExporting(false);
    }
  };
  // Khoá/mở khoá đổi `isBlocked` của chính hàng đang hiện nên giữ khoá theo người dùng tới khi danh sách mới về (tối đa `settleWithin`): nhả sớm thì
  // hàng còn nút cũ và chạm lại ra lỗi "đã khoá". Ref vì `isPending` chỉ đúng sau lần vẽ kế tiếp. Khoá và mở khoá chung một sổ vì một người chỉ ở một trạng thái.
  const acting = useRef(new Set<string>());
  const releaseUser = (_d: unknown, _e: unknown, v: { id: string }) => {
    acting.current.delete(v.id);
  };
  // Làm cũ cùng phạm vi với MutationCache.onSettled của createQueryClient (mọi khoá `admin-*`: hộp việc, số liệu...) nhưng chỉ CHỜ danh sách người dùng: khoá của nút
  // không được đợi khoá khác chậm hơn. `skipAdminInvalidate` tắt lần làm mới của MutationCache để lần của lệnh thay nó (không tải lại hai lần); vì vậy nhánh LỖI
  // cũng phải tự làm mới (onError), nếu không máy chủ đã ghi mà danh sách và ngăn chi tiết vẫn hiện chưa khoá.
  const refreshAdmin = () => {
    void qc.invalidateQueries(ADMIN_KEYS_EXCEPT_USERS);
    return qc.invalidateQueries({ queryKey: ['admin-users'] });
  };
  const onError = (e: unknown) => {
    setMsg({ ok: false, text: actionErrorText(e) });
    // Lệnh có ô lý do (DTO kiểm độ dài): 404/409 là tài khoản vừa đổi nên chờ tải lại xong mới nhả khoá; 400 là lỗi nhập, máy chủ chưa ghi gì nên không tải lại.
    const reload = reloadWhenStale(e, refreshAdmin, true);
    if (reload) return reload;
    // Mất mạng/5xx/401/403 không nói máy chủ đã ghi hay chưa: hỏi lại danh sách nhưng không bắt khoá chờ (lần tải lại hỏng không được giữ nút).
    if (!isInputRejection(e)) void refreshAdmin();
    return undefined;
  };
  const block = useMutation({
    meta: { skipAdminInvalidate: true },
    mutationFn: ({ id, reason }: { id: string; reason: string; label: string }) => blockUser(id, reason),
    onSuccess: (_r, v) => {
      setMsg({ ok: true, text: `Đã khoá ${v.label}. Mọi phiên đăng nhập của người này đã bị thu hồi.` });
      return settleWithin(refreshAdmin());
    },
    onError,
    onSettled: releaseUser,
  });
  const unblock = useMutation({
    meta: { skipAdminInvalidate: true },
    mutationFn: ({ id, reason }: { id: string; reason: string; label: string }) => unblockUser(id, reason),
    onSuccess: (_r, v) => {
      setMsg({ ok: true, text: `Đã mở khoá ${v.label}.` });
      return settleWithin(refreshAdmin());
    },
    onError,
    onSettled: releaseUser,
  });

  const askBlock = async (u: AdminUser) => {
    if (acting.current.has(u.id)) return;
    setMsg(null);
    const label = u.fullName ?? u.phone ?? u.id;
    const reason = await ask({
      title: 'Khoá tài khoản',
      message: `Khoá ${label}${u.phone ? ` (${u.phone})` : ''}? Người này bị đăng xuất khỏi Mini App và web ngay, không đăng nhập lại được cho tới khi mở khoá.`,
      confirmLabel: 'Khoá tài khoản',
      tone: 'danger',
      input: { label: 'Lý do khoá', placeholder: 'VD: săn mã giảm giá nhiều tài khoản, bom hàng COD', required: true, maxLength: 500 },
    });
    if (reason === null) return;
    if (reason.length < 3) {
      setMsg({ ok: false, text: 'Lý do khoá cần ít nhất 3 ký tự.' });
      return;
    }
    acting.current.add(u.id);
    block.mutate({ id: u.id, reason, label });
  };
  const askUnblock = async (u: AdminUser) => {
    if (acting.current.has(u.id)) return;
    setMsg(null);
    const label = u.fullName ?? u.phone ?? u.id;
    const reason = await ask({
      title: 'Mở khoá tài khoản',
      message: `Mở khoá ${label}? Người này đăng nhập lại được ngay.`,
      confirmLabel: 'Mở khoá',
      input: { label: 'Lý do mở khoá', placeholder: 'VD: đã liên hệ khách, xác minh không vi phạm', required: true, maxLength: 500 },
    });
    if (reason === null) return;
    if (reason.length < 3) {
      setMsg({ ok: false, text: 'Lý do mở khoá cần ít nhất 3 ký tự.' });
      return;
    }
    acting.current.add(u.id);
    unblock.mutate({ id: u.id, label, reason });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-stone-900">Quản lý người dùng & phân quyền</h2>
        {isAdmin && (
          <button
            type="button"
            onClick={() => void exportAll()}
            disabled={exporting || !q.data || q.data.meta.total === 0}
            className={`${BTN_SECONDARY} flex items-center gap-1.5`}
            title="Xuất mọi người dùng khớp tìm kiếm ra file CSV"
          >
            <Download aria-hidden="true" className="h-4 w-4 shrink-0" />
            {exporting ? 'Đang xuất…' : 'Xuất CSV người dùng'}
          </button>
        )}
      </div>
      {isAdmin && (
        <details className="rounded-card border border-stone-200 bg-stone-0 shadow-card">
          <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-medium text-forest-800">Cấp hoặc đổi vai trò theo SĐT</summary>
          <GrantRoleForm onDone={() => q.refetch()} />
        </details>
      )}
      <form
        role="search"
        aria-label="Tìm người dùng"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setSearch(searchInput.trim());
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          type="search"
          aria-label="Tìm theo SĐT, tên hoặc mã người dùng"
          placeholder={isAdmin ? 'Tìm theo SĐT, tên hoặc mã người dùng…' : 'SĐT đủ 10 số, mã khách hoặc tên từ 3 ký tự…'}
          maxLength={100}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className={`${FIELD_CLASS} ${TOUCH_H} min-w-0 flex-1`}
        />
        <button type="submit" className={`${BTN_PRIMARY} whitespace-nowrap`}>
          Tìm kiếm
        </button>
        {search && (
          <button
            type="button"
            onClick={() => {
              setSearchInput('');
              setSearch('');
              setPage(1);
            }}
            className={`${BTN_SECONDARY} whitespace-nowrap`}
          >
            Xoá lọc
          </button>
        )}
      </form>
      {q.data?.guestCount !== undefined && (q.data.guestCount > 0 || guests) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
          <button type="button" aria-pressed={guests} onClick={() => { setGuests((v) => !v); setPage(1); }} className={chipClass(guests)}>
            Hiện cả khách vãng lai ({q.data.guestCount})
          </button>
          <span>Khách vãng lai là lượt mở app chưa đăng nhập, không có SĐT; không tính vào số người dùng.</span>
        </div>
      )}
      {inlineMsg && (
        <p role="status" className={`text-sm ${inlineMsg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{inlineMsg.text}</p>
      )}
      {searchProblem ? (
        <Notice tone="info">{searchProblem}</Notice>
      ) : q.isError ? (
        <LoadError message="Không tải được danh sách người dùng." onRetry={() => q.refetch()} />
      ) : (
        <>
          {/* Chưa có dữ liệu thì không dựng bảng rỗng: bảng chỉ có tiêu đề trông như "không có ai". */}
          <div ref={listTopRef} className="scroll-mt-24">
            {q.isLoading ? (
              narrow ? <ListSkeleton label="Đang tải danh sách người dùng" rows={5} className="h-24" /> : <TableSkeleton label="Đang tải danh sách người dùng" />
            ) : (
              <UsersList
                users={q.data?.data ?? []}
                isAdmin={isAdmin}
                narrow={narrow}
                blockBusy={block.isPending}
                unblockBusy={unblock.isPending}
                onOpenDetail={setDetailId}
                onBlock={askBlock}
                onUnblock={askUnblock}
              />
            )}
          </div>
          {q.data && q.data.data.length === 0 && (
            <p className="text-sm text-stone-500">
              {search ? `Không có người dùng nào khớp “${search}”.` : 'Chưa có người dùng nào.'}
            </p>
          )}

          {q.data && <AdminPagination page={page} totalPages={totalPages} total={q.data.meta.total} noun="người dùng" onPageChange={setPage} scrollTargetRef={listTopRef} />}
        </>
      )}
      {dialog}
      {detailId && <UserDetailDrawer userId={detailId} isAdmin={isAdmin} onClose={() => setDetailId(null)} onOpenOrder={onOpenOrder} onOpenUserOrders={onOpenUserOrders} />}
    </div>
  );
}

const roleLabel = (r: string) => USER_ROLE_LABELS[r] ?? r;

/**
 * Hậu quả đổi vai trò, bám admin.service: nhóm việc chỉ giữ khi đích là STAFF; cờ đối tác chỉ tắt khi đích là CUSTOMER/AFFILIATE
 * (kể cả nhân viên/admin đang sở hữu gian hàng đối tác). `current` là vai trò hiện tại tra được theo SĐT; chưa tra được thì nêu dạng điều kiện.
 */
function roleChangeConsequences(target: UserRole, current?: string | null): string {
  const lines: string[] = [];
  if (current) lines.push(`Hiện là ${roleLabel(current)} → đổi sang ${roleLabel(target)}.`);
  if (target !== 'STAFF' && (!current || current === 'STAFF')) {
    lines.push(`${current ? 'Tài khoản này sẽ mất' : 'Nếu tài khoản đang là nhân viên: mất'} toàn bộ nhóm việc, đặt lại nhân viên không trả nhóm việc cũ.`);
  } else if (target === 'STAFF' && !current) {
    lines.push('Nếu tài khoản đã là nhân viên: giữ nguyên nhóm việc hiện có.');
  }
  if (target !== 'ADMIN' && (!current || current === 'ADMIN')) {
    lines.push(`${current ? 'Tài khoản này sẽ mất' : 'Nếu tài khoản đang là Quản trị: mất'} toàn quyền quản trị.`);
  }
  if (target === 'CUSTOMER' || target === 'AFFILIATE') {
    lines.push(
      'Nếu tài khoản sở hữu gian hàng đối tác (đại lý, nhân viên hoặc admin): gian hàng bị tắt quyền đối tác; gian hàng MERCHANT chuyển về CTV.',
    );
  } else if (target === 'DEALER' && (!current || current === 'DEALER')) {
    lines.push(`${current ? 'Tài khoản đã là đại lý' : 'Nếu tài khoản đã là đại lý'}: chỉ đổi bậc, gian hàng đối tác giữ nguyên.`);
  }
  // API không chặn đăng ký lại, nên nói rõ để admin không tưởng hạ về khách là đã cấm CTV.
  if (target === 'CUSTOMER' && current === 'AFFILIATE') lines.push('Hạ vai trò chỉ tạm ngừng: người này có thể tự đăng ký CTV lại.');
  else if (target === 'CUSTOMER' && !current) lines.push('Nếu tài khoản đang là CTV: hạ vai trò chỉ tạm ngừng, người này có thể tự đăng ký CTV lại.');
  return lines.join('\n');
}

/** Cùng quy tắc với searchPhone của API (admin-order-filter.ts), vì server dùng nó để chọn người cần đổi vai trò: 912345678 và 840912345678 đều về 0912345678. */
const phoneKey = (v: string) =>
  v
    .replace(/\D/g, '')
    .replace(/^840?(\d{9})$/, '0$1')
    .replace(/^([1-9]\d{8})$/, '0$1');

/** Vai trò hiện tại của SĐT (khớp đúng số, không khớp một phần); không tra được thì null để hộp xác nhận nêu hậu quả dạng điều kiện. */
async function lookupRoleByPhone(phone: string): Promise<string | null> {
  try {
    const key = phoneKey(phone);
    const res = await listUsers(1, key);
    return res.data.find((u) => u.phone && phoneKey(u.phone) === key)?.role ?? null;
  } catch {
    return null;
  }
}

/** Cấp/đổi vai trò theo SĐT — thay script SSH grant-admin.js (có guard @Roles + log ai đổi). */
function GrantRoleForm({ onDone }: { onDone: () => PromiseLike<unknown> | unknown }) {
  const [phone, setPhone] = useState('');
  // Không đặt vai trò mặc định: bất kỳ giá trị nào cũng là một lần đổi vai trò, và CUSTOMER còn gỡ
  // nhóm việc của nhân viên, tắt cờ đối tác của đại lý. Admin phải chọn có chủ đích.
  const [role, setRole] = useState<UserRole | ''>('');
  // DEALER bắt buộc kèm bậc (BE từ chối nếu thiếu — C-008): đại lý không bậc đặt CREDIT không bị chặn hạn mức.
  const [tierId, setTierId] = useState('');
  const needsTier = role === 'DEALER';
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const { ask, dialog } = useConfirm();
  // Ref vì `checking`/`isPending` chỉ đúng sau lần vẽ kế: hai cú chạm sát nhau vẫn tra vai trò và mở hộp hai lần. Giữ từ lúc bấm (tra vai trò, hộp lý
  // do) tới khi lệnh VÀ lần tải lại danh sách xong (`onSettled`).
  const acting = useRef(false);
  const mut = useMutation({
    mutationFn: (v: { phone: string; role: UserRole; reason: string; tierId?: string }) => setUserRole(v.phone, v.role, v.reason, v.tierId),
    onSuccess: (r) => {
      setMsg({ ok: true, text: `Đã đổi ${r.phone ?? r.id}: ${roleLabel(r.previousRole)} → ${roleLabel(r.role)}` });
      setPhone('');
      setRole('');
      setTierId('');
      return settleWithin(onDone());
    },
    // Vai trò/người dùng vừa đổi (404/409) thì chờ tải lại danh sách rồi mới nhả khoá. 400 là lỗi nhập (SĐT, bậc, lý do) hiện ngay dưới form, không tải lại.
    // Lỗi mạng/5xx/401/403: lệnh không tự tải lại (trên production MutationCache vẫn làm cũ khoá `admin-*`).
    onError: (e: unknown) => {
      setMsg({ ok: false, text: actionErrorText(e) });
      return reloadWhenStale(e, onDone, true);
    },
    onSettled: () => {
      acting.current = false;
    },
  });
  const submit = async () => {
    if (acting.current) return;
    acting.current = true;
    let sent = false;
    try {
      sent = await confirmAndSend();
    } finally {
      if (!sent) acting.current = false;
    }
  };
  const confirmAndSend = async (): Promise<boolean> => {
    setMsg(null);
    if (!role) return false;
    // Chụp giá trị lúc bấm: hộp xác nhận và lệnh đổi phải nói về cùng một SĐT dù ô nhập có bị sửa giữa chừng.
    const target = { phone: stripInvisible(phone).trim(), role, tierId: needsTier ? tierId : undefined };
    setChecking(true);
    const current = await lookupRoleByPhone(target.phone);
    setChecking(false);
    const input = { label: 'Lý do đổi vai trò', placeholder: 'VD: nhân viên mới vào kho, đại lý đã ký hợp đồng', required: true, maxLength: 500 };
    const reason = await ask(
      role === 'ADMIN'
        ? {
            title: 'Cấp quyền ADMIN',
            message: `Cấp quyền ADMIN (toàn quyền quản trị) cho SĐT ${target.phone}?`,
            confirmLabel: 'Cấp quyền ADMIN',
            tone: 'danger',
            input,
          }
        : {
            title: 'Đổi vai trò',
            message: `Đổi vai trò của SĐT ${target.phone} sang "${roleLabel(target.role)}"?\n${roleChangeConsequences(target.role, current)}`,
            confirmLabel: 'Đổi vai trò',
            tone: 'danger',
            input,
          },
    );
    if (reason === null) return false;
    if (reason.length < 3) {
      setMsg({ ok: false, text: 'Lý do đổi vai trò cần ít nhất 3 ký tự.' });
      return false;
    }
    mut.mutate({ ...target, reason });
    return true;
  };
  const busy = mut.isPending || checking;
  // Form được xoá ngay khi đổi xong nên điều kiện hợp lệ sụp trong lúc còn giữ khoá: chỉ disabled khi không bận, để nút đang giữ focus không bị thả.
  const incomplete = !isPhoneInput(phone) || !role || (needsTier && !tierId.trim());
  return (
    <div className="rounded-card border border-stone-200 bg-stone-0 p-4">
      <h3 className="mb-2 font-display text-sm font-semibold text-stone-900">Cấp / đổi vai trò theo SĐT</h3>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-full sm:w-auto">
          <Field label="SĐT cần cấp quyền (đã mở Mini App)">
            <input
              className={`${FIELD_CLASS} ${TOUCH_H} w-full sm:w-auto`}
              placeholder="SĐT, vd 0912345678"
              maxLength={20}
              value={phone}
              disabled={checking}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Vai trò cần cấp">
          <select
            aria-label="Vai trò cần cấp"
            className={`${FIELD_CLASS} ${TOUCH_H}`}
            value={role}
            disabled={checking}
            onChange={(e) => setRole(e.target.value as UserRole | '')}
          >
            <option value="">Chọn vai trò…</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>{USER_ROLE_LABELS[r] ?? r}</option>
            ))}
          </select>
        </Field>
        {needsTier && <DealerTierSelect value={tierId} onChange={setTierId} className="min-w-0 flex-1" />}
        <button
          className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
          disabled={incomplete && !busy}
          aria-busy={busy || undefined}
          aria-disabled={busy || undefined}
          title={needsTier && !tierId.trim() ? 'Cần chọn bậc đại lý để cấp vai trò DEALER' : undefined}
          onClick={submit}
        >
          {mut.isPending ? 'Đang lưu…' : 'Cấp quyền'}
        </button>
      </div>
      {msg && (
        <p className={`mt-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</p>
      )}
      {dialog}
    </div>
  );
}

/** Bỏ dấu, hoa/thường để ô tìm khớp "phi giao" với "Phí giao". `đ`/`Đ` không tách dấu được nên đổi tay, trước khi hạ chữ thường. */
const foldSearch = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const CONFIG_OTHER_GROUP = 'Khác';

/** Nhóm theo tiền tố trước dấu chấm đầu tiên (`affiliate.`, `loyalty.`…); khoá không có tiền tố gom vào "Khác", đứng cuối. */
function groupConfigRows(rows: ConfigRow[]): { name: string; rows: ConfigRow[] }[] {
  const byName = new Map<string, ConfigRow[]>();
  for (const r of rows) {
    const name = r.key.includes('.') ? r.key.slice(0, r.key.indexOf('.')) : CONFIG_OTHER_GROUP;
    byName.set(name, [...(byName.get(name) ?? []), r]);
  }
  const groups = [...byName].map(([name, list]) => ({ name, rows: list }));
  return [...groups.filter((g) => g.name !== CONFIG_OTHER_GROUP), ...groups.filter((g) => g.name === CONFIG_OTHER_GROUP)];
}

/** Chừa chỗ dưới thanh dính (thanh đầu cổng + nút "Đổi mục" ở điện thoại) khi cuộn tới thẻ theo mục lục hoặc #anchor. */
const CONFIG_ANCHOR_CLASS = 'scroll-mt-32 lg:scroll-mt-24';

function ConfigTab({ onOpenSupportChat }: { onOpenSupportChat?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-config'], queryFn: () => getConfig() });
  const [search, setSearch] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const openTechnical = useCallback(() => setAdvancedOpen(true), []);
  const needle = foldSearch(search.trim());
  const matches = (c: ConfigRow) => !needle || foldSearch(`${c.key} ${c.description ?? ''}`).includes(needle);
  const groups = groupConfigRows(q.data ?? []);
  const shownCount = (q.data ?? []).filter(matches).length;
  if (q.isError) return <LoadError message="Không tải được danh sách cấu hình." onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-4">
      <ConfigToc onOpenTechnical={openTechnical} />
      <div id="bat-tat-tinh-nang" className={CONFIG_ANCHOR_CLASS}><FeatureFlagsCard rows={q.data} onOpenSupportChat={onOpenSupportChat} /></div>
      <PendingFeaturesCard rows={q.data} />
      <div id="thong-tin-cua-hang" className={CONFIG_ANCHOR_CLASS}><ShopInfoCard rows={q.data} /></div>
      <div id="luat-doi-tac" className={CONFIG_ANCHOR_CLASS}><PartnerRulesCard rows={q.data} /></div>
      <div id="diem-xanh" className={CONFIG_ANCHOR_CLASS}><LoyaltyConfigCard rows={q.data} /></div>
      <details id="cai-dat-ky-thuat" open={advancedOpen} onToggle={(e) => setAdvancedOpen(e.currentTarget.open)} className="rounded-card border border-stone-200 bg-stone-0 p-3">
        <summary className="flex min-h-[44px] cursor-pointer items-center font-display text-sm font-semibold text-stone-900">
          Cài đặt kỹ thuật (dành cho người cài đặt hệ thống)
        </summary>
      <div className="mt-3 space-y-4">
      <GomdonConfigCard rows={q.data} />
      <FoodSyncCard />
      <div>
        <h2 className="font-display text-sm font-semibold text-stone-900">Tất cả tham số (JSON)</h2>
        <p className="mt-0.5 text-xs text-stone-500">
          Mật khẩu và khoá bí mật luôn hiện dạng ••••••••; giữ nguyên chuỗi đó khi lưu thì giá trị thật không đổi. Chỉ sửa khi đã biết rõ mình đang đổi gì.
        </p>
        <input
          type="search"
          aria-label="Tìm khoá cấu hình"
          placeholder="Tìm theo khoá hoặc mô tả, vd affiliate"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${INPUT_CLASS} ${TOUCH_H} mt-2 max-w-md`}
        />
        <div className="mt-3 space-y-4">
          {groups.map((g) => (
            <section key={g.name} hidden={!g.rows.some(matches)} className="space-y-2">
              <h3 className="font-display text-xs font-semibold uppercase tracking-wide text-stone-600">
                {g.name} ({g.rows.filter(matches).length})
              </h3>
              {g.rows.map((c) => (
                // Ẩn bằng hidden thay vì gỡ khỏi cây: JSON đang sửa dở nằm trong state của ConfigItem, gỡ ra là mất.
                <div key={`${c.key}:${JSON.stringify(c.value)}`} hidden={!matches(c)}>
                  <ConfigItem row={c} onSaved={() => qc.invalidateQueries({ queryKey: ['admin-config'] })} />
                </div>
              ))}
            </section>
          ))}
          {needle && shownCount === 0 && <p className="text-sm text-stone-500">Không có khoá nào khớp &quot;{search.trim()}&quot;.</p>}
        </div>
      </div>
      </div>
      </details>
    </div>
  );
}

/**
 * Ô ngày trả "2026-09-30". `new Date("2026-09-30")` được JS hiểu theo UTC, tức
 * 07:00 sáng giờ VN — voucher "đến hết 30/9" chết từ 7h sáng 30/9, còn voucher "từ 1/10" không
 * dùng được suốt 7 tiếng đầu ngày. Ghép giờ kèm +07:00 để mốc theo giờ VN, kể cả khi máy admin đặt múi giờ khác.
 */
function localDateIso(dayKey: string, endOfDay: boolean, fallbackMs: number): string {
  if (!dayKey) return new Date(fallbackMs).toISOString();
  return new Date(`${dayKey}T${endOfDay ? '23:59:59' : '00:00:00'}+07:00`).toISOString();
}

function CouponsTab({ onOpenConfig }: { onOpenConfig?: () => void } = {}) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    code: '',
    type: 'PERCENT',
    value: '10',
    startAt: '',
    endAt: '',
    scope: 'PUBLIC',
    minOrder: '',
    maxDiscount: '',
    usageLimit: '',
    perUserLimit: '1',
  });
  const [msg, setMsg] = useState<string | null>(null);
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const money = vndNumOpt;
  const valueProblem = couponValueProblem(f.type, f.value);
  const moneyBad = vndInvalid(f.minOrder) || vndInvalid(f.maxDiscount);
  const [startPending, setStartPending] = useState(false);
  const [endPending, setEndPending] = useState(false);
  const endBeforeStart = !!f.endAt && !!f.startAt && f.endAt < f.startAt;
  const endAlreadyPast = isCouponEndPast(f.endAt);
  const [msgIsError, setMsgIsError] = useState(false);
  const refreshCoupons = () => qc.invalidateQueries({ queryKey: ['admin-coupons'] });
  const create = useLockedMutation({
    mutationFn: () =>
      createCoupon({
        code: f.code,
        type: f.type as 'PERCENT' | 'AMOUNT' | 'FREESHIP',
        value: f.type === 'FREESHIP' ? 0 : vndNum(f.value),
        // BE coi các trường này thiếu = KHÔNG GIỚI HẠN: một mã PERCENT 30 không trần giảm và
        // không giới hạn lượt dùng nghĩa là đơn 10 triệu được giảm 3 triệu, lặp lại bao nhiêu
        // lần cũng được. Form cũ không thu bốn trường này nên mọi voucher tạo từ web đều vậy.
        minOrder: money(f.minOrder),
        maxDiscount: money(f.maxDiscount),
        usageLimit: num(f.usageLimit),
        perUserLimit: num(f.perUserLimit),
        startAt: localDateIso(f.startAt, false, Date.now()),
        endAt: localDateIso(f.endAt, true, Date.now() + 30 * 864e5),
        scope: f.scope as 'PUBLIC',
      }),
    // Lời báo và màu của nó nằm ở state riêng: `create.isError` chỉ lật sau khi Promise của onSuccess/onError xong, nên lời báo sẽ hiện với màu của lần trước.
    onMutate: () => {
      setMsg(null);
    },
    onSuccess: () => {
      setMsgIsError(false);
      setMsg('Đã tạo mã giảm giá!');
      return settleWithin(refreshCoupons());
    },
    // Mã trùng (409) hay mã không còn (404): chờ tải lại danh sách mã rồi mới nhả khoá. 400 là lỗi nhập của form (mã sai dạng, giá trị, hạn): lời lỗi đã dưới form, không tải lại.
    // Lỗi mạng/5xx/401/403: lệnh không tự tải lại (trên production MutationCache vẫn làm cũ khoá `admin-*`).
    onError: (e) => {
      setMsgIsError(true);
      setMsg(actionErrorText(e));
      return reloadWhenStale(e, refreshCoupons, true);
    },
  });
  const field = `${INPUT_CLASS} ${TOUCH_H}`;
  // Việc hằng ngày (xem mã nào đang chạy, gia hạn, tắt) lên đầu; tạo mã và lô thẻ hộp hàng sàn là việc hiếm nên nằm sau chip.
  const [view, setView] = useState<'list' | 'create' | 'cards'>('list');
  return (
    <div className="space-y-4">
    <div role="group" aria-label="Mục mã giảm giá" className="flex flex-wrap gap-2">
      {(
        [
          { k: 'list', label: 'Mã đã tạo' },
          { k: 'create', label: 'Tạo mã mới' },
          { k: 'cards', label: 'Thẻ hộp hàng sàn' },
        ] as const
      ).map((c) => (
        <button key={c.k} type="button" aria-pressed={view === c.k} onClick={() => setView(c.k)} className={chipClass(view === c.k)}>
          {c.label}
        </button>
      ))}
    </div>
    {view === 'cards' && <ClaimCampaignPanel onOpenConfig={onOpenConfig} />}
    {view === 'create' && (
    <div className="max-w-md space-y-2" data-testid="coupon-create-form">
      <Field label="Mã giảm giá">
        <input
          placeholder="Mã (vd WELCOME30)"
          aria-label="Mã giảm giá"
          maxLength={64}
          value={f.code}
          // Khách luôn nhập mã dạng HOA không khoảng trắng (Mini App/web tự đổi): lưu đúng dạng đó.
          onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/\s+/g, '') })}
          className={field}
        />
      </Field>
      <div className="flex items-end gap-2">
        <Field label="Loại mã giảm giá">
          <select aria-label="Loại mã giảm giá" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={`${FIELD_CLASS} ${TOUCH_H}`}>
            <option value="PERCENT">% giảm</option>
            <option value="AMOUNT">Giảm tiền</option>
            <option value="FREESHIP">Freeship</option>
          </select>
        </Field>
        <Field label="Giá trị">
          <input type="text" inputMode="numeric" placeholder="Giá trị" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} className={`${FIELD_CLASS} ${TOUCH_H} w-28`} />
        </Field>
      </div>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Đơn tối thiểu (đ)">
            <input type="text" inputMode="numeric" placeholder="Đơn tối thiểu (đ)" value={f.minOrder} onChange={(e) => setF({ ...f, minOrder: e.target.value })} className={field} />
          </Field>
        </div>
        <div className="min-w-0 flex-1">
          <Field label="Giảm tối đa (đ)">
            <input type="text" inputMode="numeric" placeholder="Giảm tối đa (đ)" value={f.maxDiscount} onChange={(e) => setF({ ...f, maxDiscount: e.target.value })} className={field} />
          </Field>
        </div>
      </div>
      {valueProblem.message && <p role="alert" className="text-xs text-danger-fg">{valueProblem.message}</p>}
      {moneyBad && <p role="alert" className="text-xs text-danger-fg">{VND_AMOUNT_ERROR}</p>}
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Tổng lượt dùng">
            <input type="number" placeholder="Tổng lượt dùng" value={f.usageLimit} onChange={(e) => setF({ ...f, usageLimit: e.target.value })} className={field} />
          </Field>
        </div>
        <div className="min-w-0 flex-1">
          <Field label="Lượt / khách">
            <input type="number" placeholder="Lượt / khách" value={f.perUserLimit} onChange={(e) => setF({ ...f, perUserLimit: e.target.value })} className={field} />
          </Field>
        </div>
      </div>
      <p className="text-xs text-stone-500">
        Bỏ trống = không giới hạn. Mã % nên đặt &quot;Giảm tối đa&quot; để đơn lớn không bị giảm quá tay.
      </p>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Bắt đầu từ ngày">
            <VnDateInput ariaLabel="Mã giảm giá bắt đầu từ ngày" value={f.startAt} onChange={(v) => setF({ ...f, startAt: v })} onPendingChange={setStartPending} className={field} />
          </Field>
        </div>
        <div className="min-w-0 flex-1">
          <Field label="Hết hạn ngày">
            <VnDateInput ariaLabel="Mã giảm giá hết hạn ngày" value={f.endAt} min={f.startAt || undefined} rangeMessage={null} onChange={(v) => setF({ ...f, endAt: v })} onPendingChange={setEndPending} className={field} />
          </Field>
        </div>
      </div>
      <button
        onClick={() => create.mutate()}
        disabled={(!hasVisibleText(f.code) || moneyBad || valueProblem.blocked || startPending || endPending || endBeforeStart || endAlreadyPast) && !create.isPending}
        aria-busy={create.isPending || undefined}
        aria-disabled={create.isPending || undefined}
        className={`${BTN_PRIMARY} ${BUSY_CLASS} w-full`}
      >Tạo mã giảm giá</button>
      {endBeforeStart && <p role="alert" className="text-xs text-danger-fg">Ngày hết hạn không được sớm hơn ngày bắt đầu. Hãy chọn lại ngày hết hạn hoặc ngày bắt đầu để tạo mã.</p>}
      {endAlreadyPast && <p role="alert" className="text-xs text-danger-fg">{COUPON_END_PAST_MESSAGE}</p>}
      {msg && <p role={msgIsError ? 'alert' : 'status'} className={`text-sm ${msgIsError ? 'text-danger-fg' : 'text-success-fg'}`}>{msg}</p>}
    </div>
    )}
    {view === 'list' && <CouponAbuseCard />}
    {view === 'list' && <CouponList />}
    </div>
  );
}

const CARD_CLASS = 'rounded-card border border-stone-200 bg-stone-0 p-4';
// Hàng con trong thẻ (sản phẩm của nhãn, khuyến mãi, chương trình đại lý...): tên co/ngắt dòng được để nút chữ bên phải không bị đẩy ra ngoài ở 390px.
const LIST_ITEM_CLASS = 'flex items-center justify-between gap-2 rounded-control border border-stone-200 px-2 py-1 text-sm';

function BrandsTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-brands'], queryFn: listBrands });
  const [form, setForm] = useState({ name: '', tagline: '' });
  // Lỗi của mọi lệnh ghi trên tab (tạo nhãn và các nút trong từng hàng nhãn) nằm ở đây chứ không trong hàng: sau 404/409 danh sách nhãn tải lại và hàng
  // có thể biến mất, lời lỗi đặt trong hàng sẽ biến mất theo trước khi người dùng đọc.
  const [err, setErr] = useState<string | null>(null);
  const refreshBrands = () => qc.invalidateQueries({ queryKey: ['admin-brands'] });
  const create = useLockedMutation({
    mutationFn: () => createBrand({ name: form.name.trim(), tagline: form.tagline.trim() || undefined }),
    onMutate: () => {
      setErr(null);
    },
    // Khoá giữ tới khi danh sách nhãn mới về (tối đa `settleWithin`): form đã xoá nên nhả sớm thì gõ lại và chạm lại tạo thêm một nhãn.
    onSuccess: () => {
      setForm({ name: '', tagline: '' });
      return settleWithin(refreshBrands());
    },
    // 400 là lỗi nhập của form tạo nhãn (lời lỗi ngay dưới form): không tải lại; 404/409 mới là dữ liệu cũ.
    onError: (e) => {
      setErr(actionErrorText(e));
      return reloadWhenStale(e, refreshBrands, true);
    },
  });
  const cell = 'grow basis-full sm:basis-48';
  const field = `${INPUT_CLASS} ${TOUCH_H}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2 rounded-card border border-stone-200 bg-stone-0 p-3">
        <div className={cell}>
          <Field label="Tên nhãn">
            <input placeholder="Tên nhãn (vd Dừa Bến Tre)" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={field} />
          </Field>
        </div>
        <div className={cell}>
          <Field label="Tagline (câu giới thiệu ngắn)">
            <input placeholder="Tagline" maxLength={200} value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} className={field} />
          </Field>
        </div>
        <button
          onClick={() => create.mutate()}
          disabled={!form.name.trim() && !create.isPending}
          aria-busy={create.isPending || undefined}
          aria-disabled={create.isPending || undefined}
          className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
        >Tạo nhãn</button>
      </div>
      {err && <p role="alert" className="text-sm text-danger-fg">{err}</p>}

      <div className="space-y-3">
        {q.isError && <LoadError message="Không tải được danh sách nhãn hàng." onRetry={() => q.refetch()} />}
        {q.data?.map((b) => <BrandRow key={b.id} brand={b} report={setErr} />)}
        {q.data?.length === 0 && <Empty>Chưa có nhãn hàng. Tạo nhãn đầu tiên ở trên.</Empty>}
      </div>

      <DealerRewardsSection />
    </div>
  );
}

function BrandRow({ brand, report }: { brand: AdminBrand; report: (text: string | null) => void }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refreshBrands = () => qc.invalidateQueries({ queryKey: ['admin-brands'] });
  const refreshProducts = () => qc.invalidateQueries({ queryKey: ['admin-brand-products', brand.id] });
  const refreshPromos = () => qc.invalidateQueries({ queryKey: ['admin-brand-promos', brand.id] });
  // Phần chung của mọi lệnh trong hàng: xoá lỗi cũ khi bắt đầu; lỗi đưa lên `report` (state của tab, không mất khi hàng biến mất) NGAY rồi mới tải lại danh sách
  // của lệnh đó nếu máy chủ từ chối vì dữ liệu cũ (400/404/409). Khoá nhả sau lần tải lại (tối đa `settleWithin`); lỗi mạng/5xx/401/403 nhả ngay.
  // Lệnh có form người dùng gõ truyền `input`: 400 là lỗi nhập nên hiện ngay trong form (không dồn lên đầu tab, nơi form đang gõ nằm ngoài tầm nhìn) và không tải lại;
  // chỉ 404/409 (hàng có thể biến mất) mới đi lên `report` và tải lại.
  const settle = (refresh: () => Promise<unknown>, start?: () => void, input?: { show: (text: string | null) => void }) => ({
    onMutate: () => {
      report(null);
      input?.show(null);
      start?.();
    },
    onError: (e: unknown) => {
      const text = actionErrorText(e);
      if (input && isInputRejection(e)) input.show(text);
      else report(text);
      return reloadWhenStale(e, refresh, !!input);
    },
  });
  const patch = useLockedMutation({
    mutationFn: (body: Partial<{ isPublished: boolean }>) => updateBrand(brand.id, body),
    ...settle(refreshBrands),
    onSuccess: () => settleWithin(refreshBrands()),
  });
  const verify = useLockedMutation({
    mutationFn: (v: boolean) => verifyBrand(brand.id, v),
    ...settle(refreshBrands),
    onSuccess: () => settleWithin(refreshBrands()),
  });
  const [owner, setOwner] = useState<PickedItem | null>(null);
  const [ownerAssigned, setOwnerAssigned] = useState(false);
  const assignOwner = useLockedMutation({
    mutationFn: () => updateBrand(brand.id, { ownerUserId: owner?.id ?? '' }),
    ...settle(refreshBrands, () => setOwnerAssigned(false)),
    onSuccess: () => {
      setOwner(null);
      setOwnerAssigned(true);
      return settleWithin(refreshBrands());
    },
  });
  const products = useQuery({ queryKey: ['admin-brand-products', brand.id], queryFn: () => listBrandProducts(brand.id), enabled: open });
  const promos = useQuery({ queryKey: ['admin-brand-promos', brand.id], queryFn: () => listPromotions(brand.id), enabled: open });
  const [linked, setLinked] = useState<number | null>(null);
  const link = useLockedMutation({
    mutationFn: () => linkBrandByName(brand.id),
    ...settle(refreshProducts, () => setLinked(null)),
    onSuccess: (r) => {
      setLinked(r.linked);
      return settleWithin(refreshProducts());
    },
  });
  // Khoá theo sản phẩm/khuyến mãi: gỡ hai món khác nhau vẫn chạy song song, chỉ chạm lặp vào CÙNG một món bị bỏ qua.
  const detach = useLockedMutation(
    {
      mutationFn: (pid: string) => detachBrandProducts(brand.id, [pid]),
      ...settle(refreshProducts),
      onSuccess: () => settleWithin(refreshProducts()),
    },
    (pid) => pid,
  );
  const [promo, setPromo] = useState({ title: '', subtitle: '', startAt: '', endAt: '' });
  const [promoStartPending, setPromoStartPending] = useState(false);
  const [promoEndPending, setPromoEndPending] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const addPromo = useLockedMutation({
    mutationFn: () => createPromotion(brand.id, {
      title: promo.title.trim(), subtitle: promo.subtitle.trim() || undefined,
      // Cùng lỗi múi giờ với voucher — xem localDateIso.
      startAt: localDateIso(promo.startAt, false, Date.now()),
      endAt: localDateIso(promo.endAt, true, Date.now() + 30 * 864e5),
    }),
    ...settle(refreshPromos, undefined, { show: setPromoError }),
    onSuccess: () => {
      setPromo({ title: '', subtitle: '', startAt: '', endAt: '' });
      return settleWithin(refreshPromos());
    },
  });
  const delPromo = useLockedMutation(
    {
      mutationFn: (pid: string) => deletePromotion(pid),
      ...settle(refreshPromos),
      onSuccess: () => settleWithin(refreshPromos()),
    },
    (pid) => pid,
  );
  const cell = 'grow basis-full sm:basis-40';
  const grow = `${INPUT_CLASS} ${TOUCH_H}`;
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
            {brand.name}
            {brand.isVerified && <ToneBadge tone="success"><Check className="h-3 w-3" aria-hidden />Chính hãng</ToneBadge>}
            {!brand.isPublished && <ToneBadge tone="neutral">Nháp</ToneBadge>}
          </div>
          <div className="break-words text-xs tabular-nums text-stone-500">/{brand.slug} · {formatVnNumber(brand.followerCount)} theo dõi</div>
        </div>
        <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} shrink-0 text-sm`}>{open ? 'Thu gọn' : 'Quản lý'}</button>
      </div>

      {open && (
        <div className="mt-3 space-y-4 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => patch.mutate({ isPublished: !brand.isPublished })}
              aria-busy={patch.isPending || undefined}
              aria-disabled={patch.isPending || undefined}
              className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
            >
              {brand.isPublished ? 'Ẩn (chuyển nháp)' : 'Đăng'}
            </button>
            <button
              onClick={() => verify.mutate(!brand.isVerified)}
              aria-busy={verify.isPending || undefined}
              aria-disabled={verify.isPending || undefined}
              className={`${BTN_SECONDARY} ${BUSY_CLASS} inline-flex items-center gap-1`}
            >
              {brand.isVerified ? 'Bỏ chính hãng' : <>Cấp <Check className="h-4 w-4" aria-hidden /> chính hãng</>}
            </button>
            <button
              onClick={() => link.mutate()}
              aria-busy={link.isPending || undefined}
              aria-disabled={link.isPending || undefined}
              className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
            >
              Gán SP theo tên nhãn
            </button>
            {linked !== null && <span className="self-center text-sm text-success-fg">Đã gán <span className="tabular-nums">{linked}</span> SP</span>}
          </div>

          {/* Gán chủ nhãn (lộ trình B) — đối tác tự quản nhãn trong Mini App */}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-stone-500">Chủ nhãn:</span>
            <UserPicker value={owner} onChange={setOwner} label="Chọn đối tác làm chủ nhãn" className="min-w-[12rem] flex-1" />
            {/* Chọn xong gán là `owner` về rỗng ngay trong lúc còn giữ khoá: chỉ disabled thật khi chưa chọn VÀ không bận, để nút đang giữ focus không bị thả. */}
            <button
              onClick={() => assignOwner.mutate()}
              disabled={!owner && !assignOwner.isPending}
              aria-busy={assignOwner.isPending || undefined}
              aria-disabled={assignOwner.isPending || undefined}
              className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
            >
              Gán chủ nhãn
            </button>
            {ownerAssigned && <span className="inline-flex items-center gap-1 text-success-fg">Đã gán <Check className="h-4 w-4" aria-hidden /></span>}
          </div>

          <BrandInfoForm brand={brand} report={report} />

          <div>
            <div className="mb-1 text-sm font-medium tabular-nums text-stone-900">Sản phẩm ({products.data?.length ?? 0})</div>
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {products.data?.map((p) => {
                const detaching = detach.isPending && detach.variables === p.id;
                return (
                <div key={p.id} className={LIST_ITEM_CLASS}>
                  <span className="min-w-0 truncate">{p.name}</span>
                  <button
                    onClick={() => {
                      // Đang gỡ đúng món này thì không hỏi lại: hộp xác nhận cho một lệnh sẽ bị bỏ qua chỉ làm người dùng tưởng lệnh chạy lần nữa.
                      if (detaching) return;
                      void askDelete({
                        title: 'Gỡ sản phẩm khỏi nhãn',
                        message: `Gỡ "${p.name}" khỏi nhãn ${brand.name}? Sản phẩm không còn thuộc nhãn này cho tới khi gán lại.`,
                        confirmLabel: 'Gỡ sản phẩm',
                      }, () => detach.mutate(p.id));
                    }}
                    aria-busy={detaching || undefined}
                    aria-disabled={detaching || undefined}
                    className={`${BTN_LINK_DANGER} ${BUSY_CLASS} shrink-0 text-xs`}
                  >Gỡ</button>
                </div>
                );
              })}
              {products.data?.length === 0 && <p className="text-xs text-stone-500">Chưa có SP. Bấm “Gán SP theo tên nhãn” để liên kết catalog.</p>}
            </div>
          </div>

          <div>
            <div className="mb-1 text-sm font-medium text-stone-900">Khuyến mãi</div>
            <div className="space-y-1">
              {promos.data?.map((pm) => {
                const deleting = delPromo.isPending && delPromo.variables === pm.id;
                return (
                <div key={pm.id} className={LIST_ITEM_CLASS}>
                  <span className="min-w-0 break-words">{pm.title}{pm.subtitle ? ` · ${pm.subtitle}` : ''}</span>
                  <button
                    onClick={() => {
                      if (deleting) return;
                      void askDelete({
                        title: 'Xoá khuyến mãi',
                        message: `Xoá khuyến mãi "${pm.title}" của nhãn ${brand.name}? Không hoàn tác được.`,
                        confirmLabel: 'Xoá khuyến mãi',
                      }, () => delPromo.mutate(pm.id));
                    }}
                    aria-busy={deleting || undefined}
                    aria-disabled={deleting || undefined}
                    className={`${BTN_LINK_DANGER} ${BUSY_CLASS} shrink-0 text-xs`}
                  >Xoá</button>
                </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <div className={cell}>
                <Field label="Tiêu đề khuyến mãi">
                  <input placeholder="Tiêu đề (MUA 2 TẶNG 1)" maxLength={160} value={promo.title} onChange={(e) => setPromo({ ...promo, title: e.target.value })} className={grow} />
                </Field>
              </div>
              <div className={cell}>
                <Field label="Mô tả">
                  <input placeholder="Mô tả" maxLength={240} value={promo.subtitle} onChange={(e) => setPromo({ ...promo, subtitle: e.target.value })} className={grow} />
                </Field>
              </div>
              <Field label="Bắt đầu từ ngày">
                <VnDateInput ariaLabel="Khuyến mãi bắt đầu từ ngày" value={promo.startAt} onChange={(v) => setPromo({ ...promo, startAt: v })} onPendingChange={setPromoStartPending} className={field} />
              </Field>
              <Field label="Kết thúc ngày">
                <VnDateInput ariaLabel="Khuyến mãi kết thúc ngày" value={promo.endAt} min={promo.startAt || undefined} onChange={(v) => setPromo({ ...promo, endAt: v })} onPendingChange={setPromoEndPending} className={field} />
              </Field>
              <button
                onClick={() => addPromo.mutate()}
                disabled={(!promo.title.trim() || promoStartPending || promoEndPending) && !addPromo.isPending}
                aria-busy={addPromo.isPending || undefined}
                aria-disabled={addPromo.isPending || undefined}
                className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
              >Thêm KM</button>
            </div>
            {promoError && <p role="alert" className="mt-1 text-sm text-danger-fg">{promoError}</p>}
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}

function BrandInfoForm({ brand, report }: { brand: AdminBrand; report: (text: string | null) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    logoUrl: brand.logoUrl ?? '',
    coverUrl: brand.coverUrl ?? '',
    tagline: brand.tagline ?? '',
    origin: brand.origin ?? '',
    story: brand.story ?? '',
  });
  const [certs, setCerts] = useState<BrandCert[]>(brand.certifications ?? []);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const refreshBrands = () => qc.invalidateQueries({ queryKey: ['admin-brands'] });
  const save = useLockedMutation({
    mutationFn: () =>
      updateBrand(brand.id, {
        logoUrl: f.logoUrl.trim(),
        coverUrl: f.coverUrl.trim(),
        tagline: f.tagline.trim(),
        origin: f.origin.trim(),
        story: f.story.trim(),
        certifications: certs.filter((c) => c.code.trim() && c.label.trim()),
      }),
    onMutate: () => {
      report(null);
      setSaveError(null);
      setSaved(false);
    },
    onSuccess: () => {
      setSaved(true);
      return settleWithin(refreshBrands());
    },
    // 404/409 lên `report` (state của tab): danh sách nhãn tải lại và form này có thể biến mất. 400 là lỗi nhập của form (link ảnh, chứng nhận...): hiện ngay dưới nút Lưu, không tải lại.
    onError: (e) => {
      const text = actionErrorText(e);
      if (isInputRejection(e)) setSaveError(text);
      else report(text);
      return reloadWhenStale(e, refreshBrands, true);
    },
  });

  const setCert = (i: number, patch: Partial<BrandCert>) =>
    setCerts((cs) => cs.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  const input = `${INPUT_CLASS} ${TOUCH_H}`;
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="rounded-card border border-stone-200 bg-stone-50 p-3">
      <div className="mb-2 font-display text-sm font-medium text-stone-900">Thông tin nhãn</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <ImageUrlField label="Logo" value={f.logoUrl} onChange={(v) => setF({ ...f, logoUrl: v })} />
        <ImageUrlField label="Ảnh bìa" value={f.coverUrl} onChange={(v) => setF({ ...f, coverUrl: v })} />
        <Field label="Tagline">
          <input placeholder="Tagline" maxLength={200} value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} className={input} />
        </Field>
        <Field label="Nguồn gốc">
          <input placeholder="Nguồn gốc (vd Bến Tre)" maxLength={200} value={f.origin} onChange={(e) => setF({ ...f, origin: e.target.value })} className={input} />
        </Field>
      </div>
      <div className="mt-2">
        <Field label="Câu chuyện thương hiệu">
          <textarea placeholder="Câu chuyện thương hiệu" value={f.story} onChange={(e) => setF({ ...f, story: e.target.value })} rows={3} maxLength={20000} className={INPUT_CLASS} />
        </Field>
      </div>

      <div className="mt-3 text-sm font-medium text-stone-900">
        Chứng nhận (chỉ cái <Check className="inline h-3.5 w-3.5 align-text-bottom" aria-hidden /> đã xác minh mới hiện cho khách)
      </div>
      <div className="space-y-1">
        {certs.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <input placeholder="Mã (ORG)" aria-label={`Mã chứng nhận ${i + 1}`} maxLength={40} value={c.code} onChange={(e) => setCert(i, { code: e.target.value })} className={`${field} w-24`} />
            <input placeholder="Nhãn (Hữu cơ USDA)" aria-label={`Tên chứng nhận ${i + 1}`} maxLength={200} value={c.label} onChange={(e) => setCert(i, { label: e.target.value })} className={`${field} grow basis-40`} />
            <input placeholder="Link minh chứng" aria-label={`Link bằng chứng chứng nhận ${i + 1}`} maxLength={500} value={c.proofUrl ?? ''} onChange={(e) => setCert(i, { proofUrl: e.target.value })} className={`${field} w-40`} />
            <label className="inline-flex min-h-[44px] items-center gap-1.5 text-stone-700 sm:min-h-0">
              <input type="checkbox" className="h-4 w-4 accent-forest-600" checked={c.verified ?? false} onChange={(e) => setCert(i, { verified: e.target.checked })} />
              <Check className="h-4 w-4" aria-hidden /> Đã xác minh
            </label>
            <button onClick={() => setCerts((cs) => cs.filter((_, idx) => idx !== i))} className={`${BTN_LINK_DANGER} text-xs`}>Xoá</button>
          </div>
        ))}
      </div>
      <button onClick={() => setCerts((cs) => [...cs, { code: '', label: '', verified: false }])} className={`${BTN_LINK} mt-1 text-sm`}>+ Thêm chứng nhận</button>

      <div className="mt-2">
        <button
          onClick={() => save.mutate()}
          aria-busy={save.isPending || undefined}
          aria-disabled={save.isPending || undefined}
          className={`${BTN_PRIMARY} ${BUSY_CLASS}`}
        >Lưu thông tin</button>
        {saved && <span className="ml-2 inline-flex items-center gap-1 text-sm text-success-fg">Đã lưu <Check className="h-4 w-4" aria-hidden /></span>}
        {saveError && <p role="alert" className="mt-1 text-sm text-danger-fg">{saveError}</p>}
      </div>
    </div>
  );
}

const REWARD_TYPE_LABELS: Record<string, string> = { TOUR: 'Tour', GIFT: 'Quà', OTHER: 'Khác' };

function DealerRewardsSection() {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-dealer-rewards'], queryFn: listDealerRewards });
  const [f, setF] = useState({ type: 'TOUR', title: '', description: '', threshold: '50000000', period: 'QUARTER' });
  const create = useMutation({
    mutationFn: () => createDealerReward({
      type: f.type as 'TOUR' | 'GIFT' | 'OTHER', title: f.title.trim(),
      description: f.description.trim() || undefined, threshold: vndNum(f.threshold), period: f.period,
    }),
    onSuccess: () => { setF({ type: 'TOUR', title: '', description: '', threshold: '50000000', period: 'QUARTER' }); void qc.invalidateQueries({ queryKey: ['admin-dealer-rewards'] }); },
  });
  const del = useMutation({
    mutationFn: (id: string) => deleteDealerReward(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-dealer-rewards'] }),
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS}>
      <div className="mb-2 flex items-center gap-1.5 font-display font-medium text-stone-900"><Store className="h-4 w-4 text-forest-700" aria-hidden />Chương trình đại lý (thưởng doanh số)</div>
      <div className="space-y-1">
        {q.isError && <LoadError message="Không tải được danh sách chương trình." onRetry={() => q.refetch()} />}
        {q.data?.map((d) => (
          <div key={d.id} className={LIST_ITEM_CLASS}>
            <span className="min-w-0 break-words">{REWARD_TYPE_LABELS[d.type] ?? d.type} · {d.title} · mốc {formatVnd(d.threshold)}/{d.period === 'YEAR' ? 'năm' : 'quý'}{d.brandId ? '' : ' · toàn shop'}</span>
            <button
              onClick={() => askDelete({
                title: 'Xoá chương trình thưởng đại lý',
                message: `Xoá chương trình "${d.title}"? Các yêu cầu nhận thưởng đã gửi trước đó sẽ mất liên kết với chương trình này, không hoàn tác được.`,
                confirmLabel: 'Xoá chương trình',
              }, () => del.mutate(d.id))}
              className={`${BTN_LINK_DANGER} shrink-0 text-xs`}
            >Xoá</button>
          </div>
        ))}
        {q.data?.length === 0 && <p className="text-xs text-stone-500">Chưa có chương trình.</p>}
        {del.isError && <p className="text-xs text-danger-fg">{actionErrorText(del.error)}</p>}
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <Field label="Loại phần thưởng">
          <select aria-label="Loại phần thưởng" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={field}>
            {Object.entries(REWARD_TYPE_LABELS).map(([v, label]) => (
              <option key={v} value={v}>{label}</option>
            ))}
          </select>
        </Field>
        <Field label="Kỳ tính doanh số">
          <select aria-label="Kỳ tính doanh số" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} className={field}>
            <option value="QUARTER">Theo quý</option>
            <option value="YEAR">Theo năm</option>
          </select>
        </Field>
        <div className="grow basis-full sm:basis-48">
          <Field label="Tiêu đề chương trình">
            <input placeholder="Tiêu đề (Tour Phú Quốc)" maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={`${field} w-full`} />
          </Field>
        </div>
        <Field label="Mốc doanh số (đ)">
          <input type="text" inputMode="numeric" placeholder="Mốc doanh số" value={f.threshold} onChange={(e) => setF({ ...f, threshold: e.target.value })} className={`${field} w-36`} />
        </Field>
        <button onClick={() => create.mutate()} disabled={!f.title.trim() || f.threshold.trim() === '' || vndInvalid(f.threshold)} className={BTN_PRIMARY}>Thêm</button>
        {vndInvalid(f.threshold) && <p role="alert" className="text-xs text-danger-fg">{VND_AMOUNT_ERROR}</p>}
      </div>
      {create.isError && <p className="mt-1 text-xs text-danger-fg">{actionErrorText(create.error)}</p>}
      {dialog}
    </div>
  );
}

function FlashSalesTab() {
  const qc = useQueryClient();
  const [saleFilter, setSaleFilter] = useState<FlashSaleFilter>('open');
  // Phân trang keyset ở API: lọc theo trạng thái và "Tải thêm" đều chạy phía máy chủ, danh sách không kèm item.
  const q = useInfiniteQuery({
    queryKey: ['admin-flash-sales', 'list', saleFilter],
    queryFn: ({ pageParam }) => listFlashSalesPage({ status: saleFilter, cursor: pageParam, take: FLASH_SALE_PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const sales = q.data?.pages.flatMap((p) => p.items) ?? [];
  const [f, setF] = useState({ title: '', startAt: '', endAt: '' });
  const [startPending, setStartPending] = useState(false);
  const [endPending, setEndPending] = useState(false);
  const windowError = flashWindowOrderError(f.startAt, f.endAt);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      createFlashSale({
        title: f.title.trim(),
        startAt: vnLocalToIso(f.startAt) ?? invalidVnTime(),
        endAt: vnLocalToIso(f.endAt) ?? invalidVnTime(),
      }),
    onSuccess: () => {
      setF({ title: '', startAt: '', endAt: '' });
      setMsg({ ok: true, text: 'Đã tạo đợt giờ vàng!' });
      void qc.invalidateQueries({ queryKey: ['admin-flash-sales'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="space-y-4">
      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Tạo đợt giờ vàng</h2>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grow basis-full sm:basis-48">
            <Field label="Tên đợt">
              <input
                placeholder="vd Giờ vàng cuối tuần"
                maxLength={200}
                value={f.title}
                onChange={(e) => setF({ ...f, title: e.target.value })}
                className={`${field} w-full`}
              />
            </Field>
          </div>
          <Field label="Bắt đầu lúc">
            <VnDateTimeInput ariaLabel="Giờ vàng bắt đầu lúc" value={f.startAt} onChange={(v) => setF({ ...f, startAt: v })} onPendingChange={setStartPending} className={field} />
          </Field>
          <Field label="Kết thúc lúc">
            <VnDateTimeInput ariaLabel="Giờ vàng kết thúc lúc" value={f.endAt} onChange={(v) => setF({ ...f, endAt: v })} onPendingChange={setEndPending} className={field} />
          </Field>
          <button
            onClick={() => { setMsg(null); create.mutate(); }}
            disabled={!hasVisibleText(f.title) || !f.startAt || !f.endAt || !!windowError || startPending || endPending || create.isPending}
            className={BTN_PRIMARY}
          >
            {create.isPending ? 'Đang tạo…' : 'Tạo đợt'}
          </button>
        </div>
        {windowError && <p aria-live="polite" className="mt-2 text-sm text-danger-fg">{windowError}</p>}
        {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</p>}
      </div>

      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Khung giờ mặc định</h2>
        <FlashSlotGenerator onDone={() => void qc.invalidateQueries({ queryKey: ['admin-flash-sales'] })} />
      </div>

      <div className="space-y-3">
        {q.isError && !q.data && <LoadError message="Không tải được danh sách đợt giờ vàng." onRetry={() => q.refetch()} />}
        <div className="flex flex-wrap gap-1" role="group" aria-label="Lọc đợt giờ vàng">
          {FLASH_SALE_FILTERS.map((x) => (
            <button key={x.k} type="button" aria-pressed={saleFilter === x.k} onClick={() => setSaleFilter(x.k)} className={chipClass(saleFilter === x.k)}>
              {x.label}
            </button>
          ))}
        </div>
        {sales.map((s) => <FlashSaleRow key={s.id} sale={s} />)}
        {q.isLoading && <ListSkeleton label="Đang tải danh sách đợt giờ vàng" rows={3} className="h-24" />}
        <LoadMoreButton hasMore={!!q.hasNextPage} loading={q.isFetchingNextPage} error={q.isFetchNextPageError} onClick={() => q.fetchNextPage()} />
        {q.data && sales.length === 0 && (
          <Empty>
            {saleFilter === 'ended'
              ? 'Chưa có đợt nào đã kết thúc.'
              : saleFilter === 'open'
                ? 'Không có đợt nào chưa kết thúc. Tạo đợt mới ở trên.'
                : 'Chưa có đợt giờ vàng nào. Tạo đợt đầu tiên ở trên.'}
          </Empty>
        )}
      </div>
    </div>
  );
}

const invalidVnTime = (): never => {
  throw new Error('Giờ nhập chưa hợp lệ.');
};

const FLASH_SALE_FILTERS: { k: FlashSaleFilter; label: string }[] = [
  { k: 'open', label: 'Chưa kết thúc' },
  { k: 'ended', label: 'Đã kết thúc' },
  { k: 'all', label: 'Tất cả' },
];
const FLASH_SALE_STATE: Record<FlashSaleState, { label: string; tone: 'success' | 'info' | 'neutral' | 'warning' }> = {
  live: { label: 'Đang chạy', tone: 'success' },
  scheduled: { label: 'Sắp chạy', tone: 'info' },
  ended: { label: 'Đã kết thúc', tone: 'neutral' },
  off: { label: 'Đang tắt', tone: 'warning' },
};

const EMPTY_ITEM = { variationId: '', flashPrice: '', quota: '', perUserLimit: '' };

function FlashSaleRow({ sale }: { sale: AdminFlashSaleSummary }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-flash-sales'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const toggleActive = useMutation({
    mutationFn: () => updateFlashSale(sale.id, { isActive: !sale.isActive }),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: (e) => setRowErr(actionErrorText(e)),
  });
  const notStarted = new Date(sale.startAt).getTime() > Date.now();
  const state = flashSaleState(sale);
  const ended = state === 'ended';
  const delSale = useMutation({
    mutationFn: () => deleteFlashSale(sale.id),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: (e) => setRowErr(actionErrorText(e)),
  });
  // Tắt đợt đang bật làm giá sale biến mất với khách ngay (kể cả đợt đang chạy), nên hỏi trước; bật lại thì chạy luôn.
  const askToggleActive = async () => {
    if (sale.isActive) {
      const ok = await confirm({
        title: 'Tắt đợt giờ vàng',
        message: `Tắt "${sale.title}"? Giá giờ vàng biến mất với khách ngay; bật lại sau là được.`,
        confirmLabel: 'Tắt đợt',
        cancelLabel: 'Giữ nguyên',
        tone: 'danger',
      });
      if (!ok) return;
    }
    toggleActive.mutate();
  };
  const askDeleteSale = async () => {
    const ok = await confirm({
      title: 'Xoá đợt giờ vàng',
      message: `Xoá "${sale.title}"? Mọi sản phẩm và lượt nhắc trong đợt sẽ bị xoá theo, không hoàn tác được.`,
      confirmLabel: 'Xoá đợt',
      cancelLabel: 'Giữ lại',
      tone: 'danger',
    });
    if (ok) delSale.mutate();
  };

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: '', startAt: '', endAt: '' });
  const [draftStartPending, setDraftStartPending] = useState(false);
  const [draftEndPending, setDraftEndPending] = useState(false);
  const startEdit = () => {
    setDraft({ title: sale.title, startAt: isoToVnLocal(sale.startAt), endAt: isoToVnLocal(sale.endAt) });
    setRowErr(null);
    setEditing(true);
  };
  const original = { title: sale.title, startAt: isoToVnLocal(sale.startAt), endAt: isoToVnLocal(sale.endAt) };
  const changed = draft.title !== original.title || draft.startAt !== original.startAt || draft.endAt !== original.endAt;
  const draftWindowError = flashWindowOrderError(draft.startAt, draft.endAt);
  const saveEdit = useMutation({
    mutationFn: () =>
      updateFlashSale(sale.id, {
        ...(draft.title !== original.title ? { title: draft.title.trim() } : {}),
        ...(draft.startAt !== original.startAt ? { startAt: vnLocalToIso(draft.startAt) ?? invalidVnTime() } : {}),
        ...(draft.endAt !== original.endAt ? { endAt: vnLocalToIso(draft.endAt) ?? invalidVnTime() } : {}),
      }),
    onSuccess: () => { setRowErr(null); setEditing(false); refresh(); },
    onError: (e) => setRowErr(actionErrorText(e)),
  });

  const [open, setOpen] = useState(false);

  const fmt = formatDateTime;
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS} data-flash-sale-row>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
            {sale.title}
            <ToneBadge tone={FLASH_SALE_STATE[state].tone}>{FLASH_SALE_STATE[state].label}</ToneBadge>
          </div>
          <div className="break-words text-xs text-stone-500">{fmt(sale.startAt)} → {fmt(sale.endAt)}</div>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <button onClick={() => (editing ? setEditing(false) : startEdit())} className={BTN_SECONDARY}>
            Sửa đợt
          </button>
          <button onClick={() => void askToggleActive()} disabled={toggleActive.isPending} className={BTN_SECONDARY}>
            {sale.isActive ? 'Tắt' : 'Bật'}
          </button>
          {notStarted && (
            <button onClick={() => void askDeleteSale()} disabled={delSale.isPending} className={BTN_DANGER_OUTLINE}>
              Xoá đợt
            </button>
          )}
        </div>
      </div>
      {editing && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-control border border-stone-200 bg-stone-50 p-3">
          <div className="grow basis-full sm:basis-48">
            <Field label="Tên đợt (sửa)">
              <input maxLength={200} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={`${field} w-full`} />
            </Field>
          </div>
          <Field label="Bắt đầu lúc (sửa)">
            <VnDateTimeInput
              ariaLabel="Giờ vàng bắt đầu lúc (sửa)"
              value={draft.startAt}
              onChange={(v) => setDraft({ ...draft, startAt: v })}
              onPendingChange={setDraftStartPending}
              disabled={!notStarted}
              className={`${field} disabled:cursor-not-allowed disabled:opacity-60`}
            />
          </Field>
          <Field label="Kết thúc lúc (sửa)">
            <VnDateTimeInput ariaLabel="Giờ vàng kết thúc lúc (sửa)" value={draft.endAt} onChange={(v) => setDraft({ ...draft, endAt: v })} onPendingChange={setDraftEndPending} className={field} />
          </Field>
          <button
            onClick={() => saveEdit.mutate()}
            disabled={!changed || !draft.title.trim() || !draft.startAt || !draft.endAt || !!draftWindowError || draftStartPending || draftEndPending || saveEdit.isPending}
            className={BTN_PRIMARY}
          >
            {saveEdit.isPending ? 'Đang lưu…' : 'Lưu thay đổi'}
          </button>
          <button onClick={() => setEditing(false)} className={BTN_SECONDARY}>
            Huỷ sửa
          </button>
          {draftWindowError && <p aria-live="polite" className="basis-full text-sm text-danger-fg">{draftWindowError}</p>}
          {!notStarted && (
            <p className="basis-full text-xs text-stone-600">
              Đợt đã bắt đầu: không đổi được giờ bắt đầu (khách đã thấy giá). Chỉ sửa được tên, giờ kết thúc hoặc tắt đợt.
            </p>
          )}
        </div>
      )}
      {rowErr && <p className="mt-1 text-sm text-danger-fg">{rowErr}</p>}

      <div className="mt-3 border-t border-stone-200 pt-3">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={BTN_SECONDARY}>
          {open ? 'Ẩn sản phẩm' : `Xem sản phẩm (${sale.itemCount})`}
        </button>
        {open && <FlashSaleItemsPanel sale={sale} ended={ended} />}
      </div>
      {dialog}
    </div>
  );
}

function FlashSaleItemsPanel({ sale, ended }: { sale: AdminFlashSaleSummary; ended: boolean }) {
  const qc = useQueryClient();
  const { confirm, dialog } = useConfirm();
  // Item chỉ tải khi mở đợt; làm mới cả danh sách (số item) lẫn chi tiết sau mỗi thay đổi.
  const detail = useQuery({ queryKey: ['admin-flash-sales', 'detail', sale.id], queryFn: () => getFlashSale(sale.id) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-flash-sales'] });
  const items = detail.data?.items ?? [];
  const [rowErr, setRowErr] = useState<string | null>(null);
  const delItem = useMutation({
    mutationFn: (itemId: string) => deleteFlashSaleItem(itemId),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: (e) => setRowErr(actionErrorText(e)),
  });
  const [item, setItem] = useState(EMPTY_ITEM);
  const [pickedVariation, setPickedVariation] = useState<PickedItem | null>(null);
  const [itemErr, setItemErr] = useState<string | null>(null);
  const variationLabels = useVariationLabels(items.map((it) => it.variationId));
  const addItem = useMutation({
    mutationFn: () =>
      addFlashSaleItem(sale.id, {
        variationId: item.variationId.trim(),
        flashPrice: vndNum(item.flashPrice),
        quota: Number(item.quota),
        perUserLimit: item.perUserLimit ? Number(item.perUserLimit) : undefined,
      }),
    onSuccess: () => {
      setItem(EMPTY_ITEM);
      setPickedVariation(null);
      setItemErr(null);
      refresh();
    },
    onError: (e) => setItemErr(actionErrorText(e)),
  });
  const itemReady = !!item.variationId.trim() && vndNum(item.flashPrice) >= 1 && Number(item.quota) >= 1;

  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  if (detail.isError) return <LoadError message="Không tải được sản phẩm của đợt này." onRetry={() => detail.refetch()} />;
  if (!detail.data) return <div className="mt-2"><ListSkeleton label="Đang tải sản phẩm của đợt" rows={2} className="h-12" /></div>;

  return (
    <div className="mt-2">
      <div className="mb-1 text-sm font-medium text-stone-900">Sản phẩm trong đợt ({items.length})</div>
      <div className="space-y-1">
        {items.map((it) => (
          <div key={it.id} className={LIST_ITEM_CLASS}>
            <span className="min-w-0 break-words">
              {variationLabels.labelFor(it.variationId)} · {formatVnd(it.flashPrice)} · đã bán {it.soldCount}/{it.quota} · giới hạn {it.perUserLimit}/khách
              {variationLabels.map.get(it.variationId)?.hiddenFromCustomers ? (
                <span data-testid="flash-item-hidden" className="ml-1 text-[color:var(--color-status-warning-fg)]">
                  · khách chưa thấy ({variationLabels.map.get(it.variationId)?.hiddenFromCustomers})
                </span>
              ) : null}
              {it.customerHiddenReason ? (
                <span data-testid="flash-item-price-hidden" className="ml-1 text-[color:var(--color-status-warning-fg)]">
                  · không hiện ở dải Giờ vàng ({it.customerHiddenReason})
                </span>
              ) : null}
            </span>
            <FlashItemOrder key={`${it.id}:${it.sortOrder ?? 0}`} itemId={it.id} sortOrder={it.sortOrder} label={variationLabels.labelFor(it.variationId)} onSaved={() => void refresh()} />
            <button
              onClick={async () => {
                const label = variationLabels.labelFor(it.variationId);
                const ok = await confirm({
                  title: 'Xoá sản phẩm khỏi đợt',
                  message: `Xoá "${label}" khỏi đợt "${sale.title}"? Đã bán ${it.soldCount}/${it.quota}. Không hoàn tác được.`,
                  confirmLabel: 'Xoá sản phẩm',
                  cancelLabel: 'Giữ lại',
                  tone: 'danger',
                });
                if (ok) delItem.mutate(it.id);
              }}
              className={`${BTN_LINK_DANGER} shrink-0 text-xs`}
            >Xoá</button>
          </div>
        ))}
        {items.length === 0 && <p className="text-xs text-stone-500">Chưa có sản phẩm nào trong đợt này.</p>}
      </div>
      {ended ? (
        <p className="mt-2 text-xs text-stone-500">Đợt đã kết thúc, không thêm sản phẩm được nữa.</p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <ProductPicker
              mode="variation"
              label="Chọn biến thể sản phẩm cho đợt giờ vàng"
              value={pickedVariation}
              onChange={(v) => {
                setPickedVariation(v);
                setItem((cur) => ({ ...cur, variationId: v?.id ?? '' }));
              }}
              className="min-w-[14rem] flex-1"
            />
            <div className="w-28">
              <Field label="Giá flash (đ)">
                <input type="text" inputMode="numeric" placeholder="vd 59000" value={item.flashPrice} onChange={(e) => setItem({ ...item, flashPrice: e.target.value })} className={`${field} w-full`} />
              </Field>
            </div>
            <div className="w-32">
              <Field label="Số lượng bán">
                <input type="number" min={1} step={1} inputMode="numeric" placeholder="vd 20" value={item.quota} onChange={(e) => setItem({ ...item, quota: e.target.value })} className={`${field} w-full`} />
              </Field>
            </div>
            <div className="w-32">
              <Field label="Giới hạn mỗi khách">
                <input type="number" min={1} step={1} inputMode="numeric" placeholder="mặc định" value={item.perUserLimit} onChange={(e) => setItem({ ...item, perUserLimit: e.target.value })} className={`${field} w-full`} />
              </Field>
            </div>
            <button onClick={() => addItem.mutate()} disabled={!itemReady || addItem.isPending} className={BTN_PRIMARY}>
              Thêm SP
            </button>
          </div>
          <p className="mt-1 text-xs text-stone-500">Gõ tên sản phẩm (không cần dấu) hoặc SKU rồi chọn đúng biến thể.</p>
        </>
      )}
      {itemErr && <p className="mt-1 text-sm text-danger-fg">{itemErr}</p>}
      {rowErr && <p className="mt-1 text-sm text-danger-fg">{rowErr}</p>}
      {dialog}
    </div>
  );
}

// ── FAQ / câu trả lời nhanh (CSKH + nạp vào AI tư vấn) ──
function FaqTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-faqs'], queryFn: listFaqs });
  const [form, setForm] = useState({ category: '', question: '', answer: '', sortOrder: 0 });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      createFaq({
        category: form.category.trim() || undefined,
        question: form.question.trim(),
        answer: form.answer.trim(),
        sortOrder: Number(form.sortOrder) || 0,
      }),
    onSuccess: () => {
      setForm({ category: '', question: '', answer: '', sortOrder: 0 });
      setMsg({ ok: true, text: 'Đã thêm câu hỏi thường gặp!' });
      void qc.invalidateQueries({ queryKey: ['admin-faqs'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="space-y-4">
      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Thêm câu hỏi thường gặp</h2>
        <p className="mb-2 text-xs text-stone-500">Nội dung này cũng được nạp vào ngữ cảnh của AI tư vấn để trả lời nhất quán.</p>
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Nhóm">
              <input
                placeholder="Nhóm (vd Vận chuyển, Đổi trả)"
                maxLength={100}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className={`${field} w-56`}
              />
            </Field>
            <Field label="Thứ tự hiển thị">
              <input
                type="number"
                placeholder="Thứ tự hiển thị"
                value={form.sortOrder}
                onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
                className={`${field} w-32`}
              />
            </Field>
          </div>
          <Field label="Câu hỏi">
            <input
              placeholder="Câu hỏi"
              maxLength={500}
              value={form.question}
              onChange={(e) => setForm({ ...form, question: e.target.value })}
              className={`${INPUT_CLASS} ${TOUCH_H}`}
            />
          </Field>
          <Field label="Câu trả lời">
            <textarea
              placeholder="Câu trả lời"
              maxLength={4000}
              value={form.answer}
              onChange={(e) => setForm({ ...form, answer: e.target.value })}
              rows={3}
              className={INPUT_CLASS}
            />
          </Field>
          <button
            onClick={() => { setMsg(null); create.mutate(); }}
            disabled={!form.question.trim() || !form.answer.trim() || create.isPending}
            className={BTN_PRIMARY}
          >
            {create.isPending ? 'Đang thêm…' : 'Thêm câu hỏi'}
          </button>
        </div>
        {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</p>}
      </div>

      <div className="space-y-2">
        {q.isError && <LoadError message="Không tải được danh sách câu hỏi thường gặp." onRetry={() => q.refetch()} />}
        {q.data?.map((f) => <FaqRow key={f.id} faq={f} />)}
        {q.data?.length === 0 && <Empty>Chưa có câu hỏi thường gặp nào. Thêm câu đầu tiên ở trên.</Empty>}
      </div>
    </div>
  );
}

function FaqRow({ faq }: { faq: AdminFaq }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-faqs'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const onRowError = (e: unknown) => setRowErr(actionErrorText(e));
  const toggleActive = useMutation({
    mutationFn: () => updateFaq(faq.id, { isActive: !faq.isActive }),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const del = useMutation({
    mutationFn: () => deleteFaq(faq.id),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const [f, setF] = useState({ category: faq.category ?? '', question: faq.question, answer: faq.answer, sortOrder: faq.sortOrder });
  const save = useMutation({
    mutationFn: () =>
      updateFaq(faq.id, {
        category: f.category.trim() || undefined,
        question: f.question.trim(),
        answer: f.answer.trim(),
        sortOrder: Number(f.sortOrder) || 0,
      }),
    onSuccess: () => { setOpen(false); refresh(); },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {faq.category && <ToneBadge tone="neutral">{faq.category}</ToneBadge>}
            <ToneBadge tone={faq.isActive ? 'success' : 'neutral'}>{faq.isActive ? 'Đang hiện' : 'Đang ẩn'}</ToneBadge>
            <span className="text-xs text-stone-500">thứ tự {faq.sortOrder}</span>
          </div>
          <div className="mt-1 break-words font-medium text-stone-900">{faq.question}</div>
          <div className="mt-0.5 whitespace-pre-line break-words text-sm text-stone-600">{faq.answer}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} text-sm`}>{open ? 'Đóng' : 'Sửa'}</button>
          <button onClick={() => toggleActive.mutate()} disabled={toggleActive.isPending} className={`${BTN_LINK_MUTED} text-xs`}>
            {faq.isActive ? 'Ẩn' : 'Hiện'}
          </button>
          <button
            onClick={() => askDelete({ title: 'Xoá câu hỏi thường gặp', message: `Xoá câu hỏi "${faq.question}"? Câu trả lời này cũng không còn được nạp cho AI tư vấn. Không hoàn tác được.`, confirmLabel: 'Xoá câu hỏi' }, () => del.mutate())}
            disabled={del.isPending}
            className={`${BTN_LINK_DANGER} text-xs`}
          >Xoá</button>
        </div>
      </div>
      {rowErr && <p className="mt-1 text-xs text-danger-fg">{rowErr}</p>}

      {open && (
        <div className="mt-3 space-y-2 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Nhóm">
              <input placeholder="Nhóm" maxLength={100} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className={`${field} w-56`} />
            </Field>
            <Field label="Thứ tự hiển thị">
              <input type="number" placeholder="Thứ tự" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} className={`${field} w-32`} />
            </Field>
          </div>
          <Field label="Câu hỏi">
            <input placeholder="Câu hỏi" maxLength={500} value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} className={`${INPUT_CLASS} ${TOUCH_H}`} />
          </Field>
          <Field label="Câu trả lời">
            <textarea placeholder="Câu trả lời" maxLength={4000} value={f.answer} onChange={(e) => setF({ ...f, answer: e.target.value })} rows={3} className={INPUT_CLASS} />
          </Field>
          <button
            onClick={() => save.mutate()}
            disabled={!f.question.trim() || !f.answer.trim() || save.isPending}
            className={BTN_PRIMARY}
          >
            {save.isPending ? 'Đang lưu…' : 'Lưu'}
          </button>
          {save.isError && <p className="text-sm text-danger-fg">{actionErrorText(save.error)}</p>}
        </div>
      )}
      {dialog}
    </div>
  );
}

function parseKeywords(raw: string): string[] {
  return raw.split(',').map((k) => k.trim()).filter(Boolean);
}

function QuickReplyTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-quick-replies'], queryFn: listQuickReplies });
  const [form, setForm] = useState({ category: '', keywords: '', title: '', content: '', isGreeting: false });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      createQuickReply({
        category: form.category.trim() || undefined,
        keywords: parseKeywords(form.keywords),
        title: form.title.trim(),
        content: form.content.trim(),
        isGreeting: form.isGreeting,
      }),
    onSuccess: () => {
      setForm({ category: '', keywords: '', title: '', content: '', isGreeting: false });
      setMsg({ ok: true, text: 'Đã thêm mẫu tin nhanh!' });
      void qc.invalidateQueries({ queryKey: ['admin-quick-replies'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="space-y-4">
      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Thêm mẫu tin nhanh</h2>
        <p className="mb-2 text-xs text-stone-500">
          Dùng để tự trả lời khi khách nhắn vào Zalo của shop — so khớp từ khoá (cách nhau bằng dấu phẩy),
          hoặc bật &quot;Lời chào tự động&quot; để gửi cho tin nhắn đầu tiên của khách.
        </p>
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Nhóm">
              <input
                placeholder="Nhóm (vd Vận chuyển, Đổi trả)"
                maxLength={60}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className={`${field} w-56`}
              />
            </Field>
            <Field label="Tên nội bộ">
              <input
                placeholder="Tên nội bộ"
                maxLength={120}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className={`${field} w-56`}
              />
            </Field>
          </div>
          <Field label="Từ khoá kích hoạt">
            <input
              placeholder="Từ khoá kích hoạt, cách nhau bằng dấu phẩy (vd ship, phí vận chuyển)"
              value={form.keywords}
              onChange={(e) => setForm({ ...form, keywords: e.target.value })}
              disabled={form.isGreeting}
              className={`${INPUT_CLASS} ${TOUCH_H}`}
            />
          </Field>
          <Field label="Nội dung tin trả lời">
            <textarea
              placeholder="Nội dung tin trả lời"
              maxLength={2000}
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              rows={3}
              className={INPUT_CLASS}
            />
          </Field>
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-600 sm:min-h-0">
            <input
              type="checkbox"
              className="h-4 w-4 accent-forest-600"
              checked={form.isGreeting}
              onChange={(e) => setForm({ ...form, isGreeting: e.target.checked })}
            />
            Dùng làm lời chào tự động (tin nhắn đầu tiên của khách)
          </label>
          <button
            onClick={() => { setMsg(null); create.mutate(); }}
            disabled={!form.title.trim() || !form.content.trim() || create.isPending}
            className={BTN_PRIMARY}
          >
            {create.isPending ? 'Đang thêm…' : 'Thêm mẫu tin'}
          </button>
        </div>
        {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</p>}
      </div>

      <div className="space-y-2">
        {q.isError && <LoadError message="Không tải được danh sách mẫu tin nhanh." onRetry={() => q.refetch()} />}
        {q.data?.map((r) => <QuickReplyRow key={r.id} item={r} />)}
        {q.data?.length === 0 && <Empty>Chưa có mẫu tin nhanh nào. Thêm mẫu đầu tiên ở trên.</Empty>}
      </div>
    </div>
  );
}

function QuickReplyRow({ item }: { item: AdminQuickReply }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-quick-replies'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const onRowError = (e: unknown) => setRowErr(actionErrorText(e));
  const toggleActive = useMutation({
    mutationFn: () => updateQuickReply(item.id, { isActive: !item.isActive }),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const del = useMutation({
    mutationFn: () => deleteQuickReply(item.id),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const [f, setF] = useState({
    category: item.category ?? '',
    keywords: item.keywords.join(', '),
    title: item.title,
    content: item.content,
    isGreeting: item.isGreeting,
  });
  const save = useMutation({
    mutationFn: () =>
      updateQuickReply(item.id, {
        category: f.category.trim() || undefined,
        keywords: parseKeywords(f.keywords),
        title: f.title.trim(),
        content: f.content.trim(),
        isGreeting: f.isGreeting,
      }),
    onSuccess: () => { setOpen(false); refresh(); },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {item.category && <ToneBadge tone="neutral">{item.category}</ToneBadge>}
            {item.isGreeting && <ToneBadge tone="warning">Lời chào</ToneBadge>}
            <ToneBadge tone={item.isActive ? 'success' : 'neutral'}>{item.isActive ? 'Đang bật' : 'Đang tắt'}</ToneBadge>
          </div>
          <div className="mt-1 break-words font-medium text-stone-900">{item.title}</div>
          {item.keywords.length > 0 && (
            <div className="mt-0.5 break-words text-xs text-stone-500">Từ khoá: {item.keywords.join(', ')}</div>
          )}
          <div className="mt-0.5 whitespace-pre-line break-words text-sm text-stone-600">{item.content}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} text-sm`}>{open ? 'Đóng' : 'Sửa'}</button>
          <button onClick={() => toggleActive.mutate()} disabled={toggleActive.isPending} className={`${BTN_LINK_MUTED} text-xs`}>
            {item.isActive ? 'Tắt' : 'Bật'}
          </button>
          <button
            onClick={() => askDelete({ title: 'Xoá mẫu tin nhanh', message: `Xoá mẫu "${item.title}"? Nếu mẫu đang dùng cho tự động trả lời trên OA thì OA không còn gửi mẫu này. Không hoàn tác được.`, confirmLabel: 'Xoá mẫu' }, () => del.mutate())}
            disabled={del.isPending}
            className={`${BTN_LINK_DANGER} text-xs`}
          >Xoá</button>
        </div>
      </div>
      {rowErr && <p className="mt-1 text-xs text-danger-fg">{rowErr}</p>}

      {open && (
        <div className="mt-3 space-y-2 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Nhóm">
              <input placeholder="Nhóm" maxLength={60} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className={`${field} w-56`} />
            </Field>
            <Field label="Tên nội bộ">
              <input placeholder="Tên nội bộ" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={`${field} w-56`} />
            </Field>
          </div>
          <Field label="Từ khoá kích hoạt">
            <input
              placeholder="Từ khoá, cách nhau bằng dấu phẩy"
              value={f.keywords}
              onChange={(e) => setF({ ...f, keywords: e.target.value })}
              disabled={f.isGreeting}
              className={`${INPUT_CLASS} ${TOUCH_H}`}
            />
          </Field>
          <Field label="Nội dung tin trả lời">
            <textarea placeholder="Nội dung" maxLength={2000} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} rows={3} className={INPUT_CLASS} />
          </Field>
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-600 sm:min-h-0">
            <input type="checkbox" className="h-4 w-4 accent-forest-600" checked={f.isGreeting} onChange={(e) => setF({ ...f, isGreeting: e.target.checked })} />
            Dùng làm lời chào tự động
          </label>
          <button
            onClick={() => save.mutate()}
            disabled={!f.title.trim() || !f.content.trim() || save.isPending}
            className={BTN_PRIMARY}
          >
            {save.isPending ? 'Đang lưu…' : 'Lưu'}
          </button>
          {save.isError && <p className="text-sm text-danger-fg">{actionErrorText(save.error)}</p>}
        </div>
      )}
      {dialog}
    </div>
  );
}

// ── Content Kit CTV (bài mẫu/USP/FAQ/media per-sản phẩm) ──
// Emoji trong caption mẫu là nội dung CTV sẽ đăng, không phải biểu tượng giao diện: viết bằng mã escape để bánh cóc emoji chỉ bắt icon.
const CAPTION_PLACEHOLDER = 'Mình đang dùng sản phẩm này, ưng lắm! Mua qua {link} nhé {ten_ctv} \u{1F33F}';

function ContentKitTab() {
  const [pickedProduct, setPickedProduct] = useState<PickedItem | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['admin-content-kit', loadedId],
    queryFn: () => getContentKit(loadedId as string),
    enabled: !!loadedId,
  });

  return (
    <div className="space-y-4">
      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Soạn bộ nội dung theo sản phẩm</h2>
        <p className="mb-2 text-xs text-stone-500">
          Chọn sản phẩm bằng cách gõ tên (không cần dấu) hoặc SKU. Trong caption dùng{' '}
          <code>{'{ten_ctv}'}</code> và <code>{'{link}'}</code> — hệ thống sẽ tự chèn tên CTV + link giới thiệu khi CTV xem.
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <ProductPicker mode="product" label="Chọn sản phẩm cho bộ nội dung" value={pickedProduct} onChange={setPickedProduct} className="min-w-[14rem] flex-1" />
          <button
            onClick={() => pickedProduct && setLoadedId(pickedProduct.id)}
            disabled={!pickedProduct}
            className={BTN_PRIMARY}
          >
            Tải
          </button>
        </div>
      </div>

      {loadedId && q.isLoading && <ListSkeleton label="Đang tải bộ nội dung" rows={3} className="h-20" />}
      {loadedId && q.isError && <p className="text-sm text-danger-fg">{loadErrorText(q.error)}</p>}
      {loadedId && q.isSuccess && (
        <ContentKitEditor key={loadedId} productId={loadedId} initial={q.data} />
      )}
    </div>
  );
}

function ContentKitEditor({
  productId,
  initial,
}: {
  productId: string;
  initial: { captions: string[]; usps: string[]; faqs: ContentKitFaq[] | null; videoUrls: string[] } | null;
}) {
  const qc = useQueryClient();
  const uid = useId();
  const [captions, setCaptions] = useState((initial?.captions ?? []).join('\n'));
  const [usps, setUsps] = useState((initial?.usps ?? []).join('\n'));
  const [videoUrls, setVideoUrls] = useState((initial?.videoUrls ?? []).join('\n'));
  const [faqs, setFaqs] = useState<ContentKitFaq[]>(initial?.faqs ?? []);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const toLines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);

  const save = useMutation({
    mutationFn: () =>
      saveContentKit(productId, {
        captions: toLines(captions),
        usps: toLines(usps),
        videoUrls: toLines(videoUrls),
        faqs: faqs.filter((f) => f.q.trim() && f.a.trim()),
      }),
    onSuccess: () => {
      setMsg({ ok: true, text: 'Đã lưu bộ nội dung!' });
      void qc.invalidateQueries({ queryKey: ['admin-content-kit', productId] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });

  const setFaq = (i: number, patch: Partial<ContentKitFaq>) =>
    setFaqs((fs) => fs.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));
  const field = `${FIELD_CLASS} ${TOUCH_H} grow basis-40`;

  return (
    <div className={CARD_CLASS}>
      <div className="mb-2 break-all text-sm font-medium text-stone-900">Sản phẩm: {productId}</div>

      <label htmlFor={`${uid}-captions`} className="mb-1 block text-xs font-medium text-stone-600">Bài mẫu (mỗi dòng 1 caption)</label>
      <textarea
        id={`${uid}-captions`}
        value={captions}
        onChange={(e) => setCaptions(e.target.value)}
        rows={5}
        placeholder={CAPTION_PLACEHOLDER}
        className={`mb-3 ${INPUT_CLASS}`}
      />

      <label htmlFor={`${uid}-usps`} className="mb-1 block text-xs font-medium text-stone-600">USP / điểm bán hàng (mỗi dòng 1 ý)</label>
      <textarea
        id={`${uid}-usps`}
        value={usps}
        onChange={(e) => setUsps(e.target.value)}
        rows={3}
        placeholder={'Nguyên liệu tự nhiên'}
        className={`mb-3 ${INPUT_CLASS}`}
      />

      <label htmlFor={`${uid}-videos`} className="mb-1 block text-xs font-medium text-stone-600">Video URL (mỗi dòng 1 link)</label>
      <textarea
        id={`${uid}-videos`}
        value={videoUrls}
        onChange={(e) => setVideoUrls(e.target.value)}
        rows={2}
        placeholder={'https://...'}
        className={`mb-3 ${INPUT_CLASS}`}
      />

      <div className="mb-1 text-xs font-medium text-stone-600">FAQ (câu hỏi thường gặp)</div>
      <div className="space-y-1">
        {faqs.map((f, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <input
              placeholder="Câu hỏi"
              aria-label={`Câu hỏi ${i + 1}`}
              value={f.q}
              maxLength={300}
              onChange={(e) => setFaq(i, { q: e.target.value })}
              className={field}
            />
            <input
              placeholder="Câu trả lời"
              aria-label={`Câu trả lời ${i + 1}`}
              value={f.a}
              maxLength={2000}
              onChange={(e) => setFaq(i, { a: e.target.value })}
              className={field}
            />
            <button onClick={() => setFaqs((fs) => fs.filter((_, idx) => idx !== i))} className={`${BTN_LINK_DANGER} text-xs`}>
              Xoá
            </button>
          </div>
        ))}
      </div>
      <button
        onClick={() => setFaqs((fs) => [...fs, { q: '', a: '' }])}
        className={`${BTN_LINK} mt-1 text-sm`}
      >
        + Thêm FAQ
      </button>

      <div className="mt-3">
        <button
          onClick={() => { setMsg(null); save.mutate(); }}
          disabled={save.isPending}
          className={BTN_PRIMARY}
        >
          {save.isPending ? 'Đang lưu…' : 'Lưu bộ nội dung'}
        </button>
        {msg && <span className={`ml-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</span>}
      </div>
    </div>
  );
}

// ── CTV Academy (khoá học/bài học đào tạo CTV) ──
/** Mini App chỉ phát được file video trực tiếp; link khác (YouTube, Facebook...) khách Mini App không xem được nên báo trước khi lưu, không chặn. */
function VideoUrlNote({ url }: { url: string }) {
  const v = url.trim();
  if (!v || isDirectVideoUrl(v)) return null;
  return (
    <p role="status" className="mt-1 text-xs text-warning-fg">
      Mini App chỉ phát file .mp4/.webm/.m4v. Link này chỉ xem được trên web.
    </p>
  );
}

function AcademyTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-academy-courses'], queryFn: listAcademyCourses });
  const [form, setForm] = useState({ title: '', description: '', coverUrl: '', sortOrder: 0 });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      createAcademyCourse({
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        coverUrl: form.coverUrl.trim() || undefined,
        sortOrder: Number(form.sortOrder) || 0,
      }),
    onSuccess: () => {
      setForm({ title: '', description: '', coverUrl: '', sortOrder: 0 });
      setMsg({ ok: true, text: 'Đã tạo khoá học!' });
      void qc.invalidateQueries({ queryKey: ['admin-academy-courses'] });
    },
    onError: (e) => setMsg({ ok: false, text: actionErrorText(e) }),
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="space-y-4">
      <div className={CARD_CLASS}>
        <h2 className="mb-2 font-display text-sm font-semibold text-stone-900">Tạo khoá học mới</h2>
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="grow basis-full sm:basis-48">
              <Field label="Tiêu đề khoá học">
                <input
                  placeholder="Tiêu đề khoá học"
                  maxLength={200}
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className={`${field} w-full`}
                />
              </Field>
            </div>
            <Field label="Thứ tự">
              <input
                type="number"
                placeholder="Thứ tự"
                value={form.sortOrder}
                onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
                className={`${field} w-28`}
              />
            </Field>
          </div>
          <ImageUrlField label="Ảnh bìa" value={form.coverUrl} onChange={(v) => setForm({ ...form, coverUrl: v })} />
          <Field label="Mô tả">
            <textarea
              placeholder="Mô tả"
              value={form.description}
              maxLength={5000}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={2}
              className={INPUT_CLASS}
            />
          </Field>
          <button
            onClick={() => { setMsg(null); create.mutate(); }}
            disabled={!hasVisibleText(form.title) || create.isPending}
            className={BTN_PRIMARY}
          >
            {create.isPending ? 'Đang tạo…' : 'Tạo khoá học'}
          </button>
        </div>
        {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</p>}
      </div>

      <div className="space-y-3">
        {q.isError && <LoadError message="Không tải được danh sách khoá học." onRetry={() => q.refetch()} />}
        {q.data?.map((c) => <CourseRow key={c.id} course={c} />)}
        {q.data?.length === 0 && <Empty>Chưa có khoá học nào. Tạo khoá đầu tiên ở trên.</Empty>}
      </div>
    </div>
  );
}

function CourseRow({ course }: { course: AdminCourse }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-academy-courses'] });
  const [rowErr, setRowErr] = useState<string | null>(null);
  const onRowError = (e: unknown) => setRowErr(actionErrorText(e));
  const togglePublish = useMutation({
    mutationFn: () => updateAcademyCourse(course.id, { isPublished: !course.isPublished }),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const del = useMutation({
    mutationFn: () => deleteAcademyCourse(course.id),
    onSuccess: () => { setRowErr(null); refresh(); },
    onError: onRowError,
  });
  const [f, setF] = useState({
    title: course.title,
    description: course.description ?? '',
    coverUrl: course.coverUrl ?? '',
    sortOrder: course.sortOrder,
  });
  // Mô tả và ảnh bìa chỉ gửi khi admin đã đổi so với lúc mở (xoá trắng thì gửi ''): form giữ bản chụp lúc mount, nên gửi cả khi không đổi
  // sẽ ghi đè giá trị người khác vừa thêm. Lưu xong thì bản chụp là giá trị vừa lưu, để lần xoá kế tiếp vẫn được gửi.
  const baseline = useRef({ description: (course.description ?? '').trim(), coverUrl: (course.coverUrl ?? '').trim() });
  const save = useMutation({
    mutationFn: (v: { title: string; description: string; coverUrl: string; sortOrder: number }) =>
      updateAcademyCourse(course.id, {
        title: v.title,
        ...(v.description !== baseline.current.description ? { description: v.description } : {}),
        ...(v.coverUrl !== baseline.current.coverUrl ? { coverUrl: v.coverUrl } : {}),
        sortOrder: v.sortOrder,
      }),
    onSuccess: (_result, v) => {
      baseline.current = { description: v.description, coverUrl: v.coverUrl };
      refresh();
    },
  });

  const [lesson, setLesson] = useState<{
    title: string;
    contentType: AcademyLessonContentType;
    videoUrl: string;
    body: string;
    sortOrder: number;
  }>({ title: '', contentType: 'ARTICLE', videoUrl: '', body: '', sortOrder: 0 });
  const addLesson = useMutation({
    mutationFn: () =>
      addAcademyLesson(course.id, {
        title: lesson.title.trim(),
        contentType: lesson.contentType,
        videoUrl: lesson.contentType === 'VIDEO' ? lesson.videoUrl.trim() || undefined : undefined,
        body: lesson.contentType === 'ARTICLE' ? lesson.body.trim() || undefined : undefined,
        sortOrder: Number(lesson.sortOrder) || 0,
      }),
    onSuccess: () => {
      setLesson({ title: '', contentType: 'ARTICLE', videoUrl: '', body: '', sortOrder: 0 });
      refresh();
    },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;
  const input = `${INPUT_CLASS} ${TOUCH_H}`;

  return (
    <div className={CARD_CLASS}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
            {course.title}
            <ToneBadge tone={course.isPublished ? 'success' : 'neutral'}>{course.isPublished ? 'Đã đăng' : 'Nháp'}</ToneBadge>
          </div>
          <div className="text-xs text-stone-500">{course.lessons.length} bài học · thứ tự {course.sortOrder}</div>
        </div>
        <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} shrink-0 text-sm`}>{open ? 'Thu gọn' : 'Quản lý'}</button>
      </div>

      {open && (
        <div className="mt-3 space-y-4 border-t border-stone-200 pt-3">
          <div className="flex flex-wrap gap-2">
            <button onClick={() => togglePublish.mutate()} disabled={togglePublish.isPending} className={BTN_SECONDARY}>
              {course.isPublished ? 'Chuyển về nháp' : 'Đăng'}
            </button>
            <button
              onClick={() => askDelete({
                title: 'Xoá khoá học',
                message: `Xoá khoá học "${course.title}" cùng ${course.lessons.length} bài học? Tiến độ học của học viên trong khoá này cũng mất. Không hoàn tác được.`,
                confirmLabel: 'Xoá khoá học',
              }, () => del.mutate())}
              disabled={del.isPending}
              className={BTN_DANGER_OUTLINE}
            >
              Xoá khoá học
            </button>
          </div>
          {rowErr && <p className="text-xs text-danger-fg">{rowErr}</p>}

          <div className="rounded-card border border-stone-200 bg-stone-50 p-3">
            <div className="mb-2 font-display text-sm font-medium text-stone-900">Thông tin khoá học</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="Tiêu đề khoá học">
                <input placeholder="Tiêu đề" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={input} />
              </Field>
              <Field label="Thứ tự">
                <input type="number" placeholder="Thứ tự" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} className={input} />
              </Field>
              <div className="sm:col-span-2">
                <ImageUrlField label="Ảnh bìa" value={f.coverUrl} onChange={(v) => setF({ ...f, coverUrl: v })} />
              </div>
            </div>
            <div className="mt-2">
              <Field label="Mô tả">
                <textarea placeholder="Mô tả" value={f.description} maxLength={5000} onChange={(e) => setF({ ...f, description: e.target.value })} rows={2} className={INPUT_CLASS} />
              </Field>
            </div>
            <button
              onClick={() => save.mutate({ title: f.title.trim(), description: f.description.trim(), coverUrl: f.coverUrl.trim(), sortOrder: Number(f.sortOrder) || 0 })}
              disabled={!hasVisibleText(f.title) || save.isPending}
              className={`${BTN_PRIMARY} mt-2`}
            >
              {save.isPending ? 'Đang lưu…' : 'Lưu thông tin'}
            </button>
            {save.isSuccess && <span className="ml-2 inline-flex items-center gap-1 text-sm text-success-fg">Đã lưu <Check className="h-4 w-4" aria-hidden /></span>}
            {save.isError && <span className="ml-2 text-sm text-danger-fg">{actionErrorText(save.error)}</span>}
          </div>

          <div>
            <div className="mb-1 text-sm font-medium text-stone-900">Bài học ({course.lessons.length})</div>
            <div className="space-y-1">
              {course.lessons.map((l) => <LessonRow key={l.id} lesson={l} />)}
              {course.lessons.length === 0 && <p className="text-xs text-stone-500">Chưa có bài học nào.</p>}
            </div>

            <div className="mt-2 space-y-2 rounded-control border border-stone-200 p-2">
              <div className="flex flex-wrap items-end gap-2">
                <div className="grow basis-full sm:basis-40">
                  <Field label="Tiêu đề bài học">
                    <input
                      placeholder="Tiêu đề bài học"
                      maxLength={200}
                      value={lesson.title}
                      onChange={(e) => setLesson({ ...lesson, title: e.target.value })}
                      className={`${field} w-full`}
                    />
                  </Field>
                </div>
                <Field label="Loại bài học">
                  <select
                    aria-label="Loại bài học"
                    value={lesson.contentType}
                    onChange={(e) => setLesson({ ...lesson, contentType: e.target.value as AcademyLessonContentType })}
                    className={field}
                  >
                    <option value="ARTICLE">Bài viết</option>
                    <option value="VIDEO">Video</option>
                  </select>
                </Field>
                <Field label="Thứ tự">
                  <input
                    type="number"
                    placeholder="Thứ tự"
                    value={lesson.sortOrder}
                    onChange={(e) => setLesson({ ...lesson, sortOrder: Number(e.target.value) })}
                    className={`${field} w-24`}
                  />
                </Field>
              </div>
              {lesson.contentType === 'VIDEO' ? (
                <Field label="Link video">
                  <input
                    placeholder="Video URL"
                    value={lesson.videoUrl}
                    maxLength={500}
                    onChange={(e) => setLesson({ ...lesson, videoUrl: e.target.value })}
                    className={input}
                  />
                  <VideoUrlNote url={lesson.videoUrl} />
                </Field>
              ) : (
                <Field label="Nội dung bài viết">
                  <textarea
                    placeholder="Nội dung bài viết"
                    value={lesson.body}
                    maxLength={50000}
                    onChange={(e) => setLesson({ ...lesson, body: e.target.value })}
                    rows={3}
                    className={INPUT_CLASS}
                  />
                </Field>
              )}
              <button
                onClick={() => addLesson.mutate()}
                disabled={!hasVisibleText(lesson.title) || addLesson.isPending}
                className={BTN_PRIMARY}
              >
                Thêm bài học
              </button>
              {addLesson.isError && <p className="text-xs text-danger-fg">{actionErrorText(addLesson.error)}</p>}
            </div>
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}

function LessonRow({ lesson }: { lesson: AdminLesson }) {
  const { askDelete, dialog } = useDeleteConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-academy-courses'] });
  const del = useMutation({
    mutationFn: () => deleteAcademyLesson(lesson.id),
    onSuccess: refresh,
  });
  const [f, setF] = useState({
    title: lesson.title,
    contentType: lesson.contentType,
    videoUrl: lesson.videoUrl ?? '',
    body: lesson.body ?? '',
    sortOrder: lesson.sortOrder,
  });
  const save = useMutation({
    mutationFn: () =>
      updateAcademyLesson(lesson.id, {
        title: f.title.trim(),
        contentType: f.contentType,
        videoUrl: f.contentType === 'VIDEO' ? f.videoUrl.trim() : undefined,
        body: f.contentType === 'ARTICLE' ? f.body.trim() : undefined,
        sortOrder: Number(f.sortOrder) || 0,
      }),
    onSuccess: () => { setOpen(false); refresh(); },
  });
  const field = `${FIELD_CLASS} ${TOUCH_H}`;

  return (
    <div className="rounded-control border border-stone-200 px-2 py-1 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 break-words">
          [{lesson.contentType === 'VIDEO' ? 'Video' : 'Bài viết'}] {lesson.title} · thứ tự {lesson.sortOrder}
        </span>
        <div className="flex shrink-0 gap-1">
          <button onClick={() => setOpen((o) => !o)} className={`${BTN_LINK} text-xs`}>{open ? 'Đóng' : 'Sửa'}</button>
          <button
            onClick={() => askDelete({ title: 'Xoá bài học', message: `Xoá bài học "${lesson.title}"? Không hoàn tác được.`, confirmLabel: 'Xoá bài học' }, () => del.mutate())}
            disabled={del.isPending}
            className={`${BTN_LINK_DANGER} text-xs`}
          >Xoá</button>
        </div>
      </div>
      {del.isError && <p className="mt-1 text-xs text-danger-fg">{actionErrorText(del.error)}</p>}
      {open && (
        <div className="mt-2 space-y-2 border-t border-stone-200 pt-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="grow basis-full sm:basis-40">
              <Field label="Tiêu đề bài học">
                <input placeholder="Tiêu đề" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={`${field} w-full`} />
              </Field>
            </div>
            <Field label="Loại bài học">
              <select
                aria-label="Loại bài học"
                value={f.contentType}
                onChange={(e) => setF({ ...f, contentType: e.target.value as AcademyLessonContentType })}
                className={field}
              >
                <option value="ARTICLE">Bài viết</option>
                <option value="VIDEO">Video</option>
              </select>
            </Field>
            <Field label="Thứ tự">
              <input type="number" placeholder="Thứ tự" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} className={`${field} w-24`} />
            </Field>
          </div>
          {f.contentType === 'VIDEO' ? (
            <Field label="Link video">
              <input placeholder="Video URL" value={f.videoUrl} maxLength={500} onChange={(e) => setF({ ...f, videoUrl: e.target.value })} className={`${INPUT_CLASS} ${TOUCH_H}`} />
              <VideoUrlNote url={f.videoUrl} />
            </Field>
          ) : (
            <Field label="Nội dung bài viết">
              <textarea placeholder="Nội dung bài viết" value={f.body} maxLength={50000} onChange={(e) => setF({ ...f, body: e.target.value })} rows={3} className={INPUT_CLASS} />
            </Field>
          )}
          <button onClick={() => save.mutate()} disabled={!hasVisibleText(f.title) || save.isPending} className={BTN_PRIMARY}>
            {save.isPending ? 'Đang lưu…' : 'Lưu'}
          </button>
          {save.isError && <p className="text-xs text-danger-fg">{actionErrorText(save.error)}</p>}
        </div>
      )}
      {dialog}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-stone-600">{children}</main>;
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-card border border-stone-200 bg-stone-0 p-6 text-center text-sm text-stone-500">{children}</p>;
}
