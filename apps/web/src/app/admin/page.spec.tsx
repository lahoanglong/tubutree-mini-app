// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@/lib/query-client';
import AdminPage from './page';
import { searchTarget } from './admin-tabs';
import { vnTodayKey } from '@/lib/admin-reports';
import { isoToVnLocal } from '@/lib/admin-campaign-form';
import { scopeAdminSearchesToUser } from '@/lib/admin-url-filters';
import { answerConfirm, click, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { headingProblems, scrollRegionProblems, unlabeledFields, unnamedControls } from '@/test-utils/a11y';
import { ADMIN_CONFIG_ROWS } from '@/test-utils/fixtures/admin-config-rows';
import { EXTERNAL_FUNNEL, EXTERNAL_FUNNEL_PATH } from '@/test-utils/fixtures/external-funnel';
import { emptyNoelMetrics } from '@/test-utils/fixtures/noel-metrics';
import { preloadAdminTabs } from '@/test-utils/admin-tabs';

/** Tab tải lười (next/dynamic) hiện sau vài lượt chờ: đợi tới khi điều kiện đúng thay vì đoán số lượt flush. */
async function waitFor(cond: () => boolean, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (!cond() && Date.now() < end) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
}

// Các tab tải lười (next/dynamic) nạp lần đầu mất cả giây vì phải biên dịch: nạp sẵn để mỗi ca test chỉ chờ vài lượt flush như trước.
beforeAll(async () => {
  await Promise.all([
    preloadAdminTabs(),
    import('@/components/admin/dealer-claims-tab'),
    import('@/components/admin/dealer-accounts-tab'),
    import('@/components/admin/dealer-price-history-tab'),
    import('@/components/admin/commission-rates-tab'),
    import('@/components/admin/product-categories-tab'),
    import('@/components/admin/engagement-tab'),
    import('@/components/admin/external-orders-tab'),
    import('@/components/admin/external-claims-tab'),
    import('@/components/admin/support-chat-tab'),
    import('@/components/admin/payout-admin-tab'),
    import('@/components/admin/customer-refunds-tab'),
    import('@/components/admin/cashback-tab'),
    import('@/components/admin/pos-credits-tab'),
    import('@/components/admin/reviews-tab'),
    import('@/components/admin/subscriptions-tab'),
    import('@/components/admin/ops-health-tab'),
    import('@/components/admin/attendance-tab'),
    import('@/components/admin/staff-roster-tab'),
    import('@/components/admin/shift-approval-tab'),
    import('@/components/admin/payroll-admin-tab'),
    import('@/components/admin/storefronts-tab'),
    import('@/components/admin/merchant-products-tab'),
    import('@/components/admin/merchant-fulfilment-tab'),
    import('@/components/admin/campaigns-tab'),
    import('@/components/admin/bundles-tab'),
    import('@/components/admin/merch-shelves/merch-shelves-tab'),
    import('@/components/admin/notification-templates-tab'),
    import('@/components/admin/reports-tab'),
    import('./analytics-tab'),
  ]);
}, 60_000);

type FlashSaleMock = { id: string; title: string; startAt: string; endAt: string; isActive: boolean; items: unknown[] };

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'u-admin', role: 'ADMIN' } as { id?: string; role: string } | null, status: 'authenticated', initialized: true },
  recycling: 0,
  pancake: 0,
  listOrders: vi.fn(),
  resolvePancakeAttention: vi.fn(),
  claims: 0,
  payouts: 0,
  refundsPending: 0,
  returnsArgs: [] as unknown[][],
  wasteArgs: [] as unknown[][],
  dealerArgs: [] as unknown[][],
  dealerRevoked: false,
  statusCountsCalls: [] as unknown[][],
  statusCountsMode: 'ok' as 'ok' | 'fail' | 'pending',
  opsCountsCalls: [] as unknown[][],
  opsCountsMode: 'ok' as 'ok' | 'fail',
  orders: [] as unknown[],
  users: [
    { id: 'u1', fullName: 'Nguyễn An', phone: '0944444444', role: 'CUSTOMER', pointsBalance: 12, createdAt: '2026-09-01T00:00:00.000Z' },
  ] as unknown[],
  setUserRole: vi.fn(),
  reviewDealerApp: vi.fn(),
  listUsersArgs: [] as unknown[][],
  listUsersGate: null as Promise<void> | null,
  guestCount: 7,
  todayCalls: 0,
  blockUser: vi.fn(),
  unblockUser: vi.fn(),
  createCoupon: vi.fn(),
  config: [] as unknown[],
  configFails: false,
  getConfigCalls: 0,
  publicConfigFails: false,
  accessFails: false,
  brands: [] as unknown[],
  brandProducts: [] as unknown[],
  promotions: [] as unknown[],
  rewards: [] as unknown[],
  createBrand: vi.fn(),
  updateBrand: vi.fn(),
  verifyBrand: vi.fn(),
  detachBrandProducts: vi.fn(),
  createPromotion: vi.fn(),
  deletePromotion: vi.fn(),
  createDealerReward: vi.fn(),
  deleteDealerReward: vi.fn(),
  flashSales: [] as unknown[],
  flashSalePageCalls: [] as unknown[],
  flashSaleDetailCalls: [] as string[],
  productSearch: [] as unknown[],
  createFlashSale: vi.fn(),
  updateFlashSale: vi.fn(),
  addFlashSaleItem: vi.fn(),
  deleteFlashSaleItem: vi.fn(),
  deleteFlashSale: vi.fn(),
  faqs: [] as unknown[],
  createFaq: vi.fn(),
  updateFaq: vi.fn(),
  deleteFaq: vi.fn(),
  quickReplies: [] as unknown[],
  createQuickReply: vi.fn(),
  updateQuickReply: vi.fn(),
  deleteQuickReply: vi.fn(),
  kit: null as unknown,
  saveContentKit: vi.fn(),
  courses: [] as unknown[],
  createAcademyCourse: vi.fn(),
  updateAcademyCourse: vi.fn(),
  deleteAcademyCourse: vi.fn(),
  getPosCreditEnabled: vi.fn(),
  addAcademyLesson: vi.fn(),
  updateAcademyLesson: vi.fn(),
  deleteAcademyLesson: vi.fn(),
  inbox: vi.fn(),
  inboxExternal: null as Record<string, number> | null,
  inboxUncategorized: 0,
  inboxToPack: 0,
  inboxUnlinked: null as { open: number; closed: number } | null,
  access: { role: 'STAFF', staffPermissions: [] as string[] },
  refundsCalls: 0,
  refundsArgs: [] as unknown[][],
  downloadOrders: vi.fn(),
  downloadUsers: vi.fn(),
  userDetail: vi.fn(),
}));

vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth, useViewerRole: () => mocks.auth.user?.role }));
// Tab Noel đọc `seasonalTheme` của cấu hình công khai; giả theo dòng `theme.seasonal` của `mocks.config` để các ca đặt mùa ở một chỗ như cấu hình admin.
vi.mock('@/lib/use-public-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/use-public-config')>();
  const { useQuery } = await import('@tanstack/react-query');
  const seasonOf = () => (mocks.config as { key?: string; value?: unknown }[]).find((r) => r.key === 'theme.seasonal')?.value;
  return {
    ...actual,
    usePublicConfig: (_initial?: unknown, opts?: { enabled?: boolean }) => {
      const queryFn = async () => {
        if (mocks.publicConfigFails) throw new Error('API down');
        return { ...actual.PUBLIC_CONFIG_FALLBACK, seasonalTheme: seasonOf() };
      };
      const q = useQuery({ queryKey: ['public-config'], queryFn, enabled: opts?.enabled !== false });
      return { ...actual.resolvePublicConfig(q.data as never), isLoaded: q.data != null, isPending: q.isPending };
    },
  };
});
vi.mock('@/lib/admin-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-client')>();
  const order = (status: string, i: number) => ({
    id: `o${i}`,
    code: `TT${i}`,
    total: 100000 + i,
    status,
    paymentMethod: 'COD',
    createdAt: '2026-10-01T03:00:00.000Z',
    user: { fullName: 'Khách', phone: '0900000000' },
  });
  const STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED', 'CANCELLED', 'RETURNED'];
  return {
    ...actual,
    getDashboardStats: async () => ({
      totalRevenue: 1_000_000,
      gmv: 1_500_000,
      codPendingValue: 400_000,
      returnedOrders: 2,
      pendingReturns: 3,
      returnRefundTotal: 120_000,
      dealerDebtOutstanding: 2_500_000,
      totalOrders: 7,
      pendingOrders: 1,
      shippingOrders: 1,
      deliveredOrders: 1,
      cancelledOrders: 1,
      totalUsers: 10,
      totalAffiliates: 2,
      totalProducts: 5,
      plantedTreesCount: 3,
      recentOrders: STATUSES.map(order),
    }),
    countRecyclingAttention: async () => mocks.recycling,
    countPancakeAttention: async () => mocks.pancake,
    resolvePancakeAttention: (...args: unknown[]) => mocks.resolvePancakeAttention(...args),
    listDealerRewardClaims: async () => ({ data: [], meta: { total: mocks.claims, page: 1, limit: 1 } }),
    listPayouts: async () => ({ data: [], meta: { total: mocks.payouts, page: 1, limit: 1 } }),
    listCustomerRefunds: async (...args: unknown[]) => {
      mocks.refundsCalls += 1;
      mocks.refundsArgs.push(args);
      return { data: [], meta: { total: mocks.refundsPending, page: 1, limit: 1 } };
    },
    getOpsInbox: async () => {
      mocks.inbox();
      return {
        generatedAt: '2026-10-14T03:00:00.000Z',
        items: [
          { key: 'pancakeAttention', count: 2 },
          ...(mocks.payouts ? [{ key: 'payouts', count: mocks.payouts }] : []),
          { key: 'customerRefunds', count: 4 },
          { key: 'returnsPending', count: 1 },
          { key: 'returnsToReceive', count: 2 },
          { key: 'wasteToCount', count: 3 },
          { key: 'wasteUnmatched', count: 2 },
          { key: 'wasteBlockedPending', count: 1 },
          { key: 'wastePointsPending', count: 1 },
          { key: 'wastePerksPending', count: 1 },
          { key: 'wasteTransitOverdue', count: 1 },
          { key: 'wasteGiftOverdue', count: 1 },
          { key: 'wasteOrderMismatch', count: 0 },
          { key: 'communityPending', count: 3 },
          { key: 'communityUnanswered', count: 1 },
          { key: 'invoicePending', count: 2 },
          { key: 'payoutsToPay', count: 2 },
          { key: 'supportChatUnforwarded', count: 2 },
          { key: 'zaloBridgeDown', count: 1 },
          { key: 'bankTransferToConfirm', count: 1, hoursLeft: 6 },
          { key: 'dealerTransferToConfirm', count: 2, hoursLeft: 40 },
          { key: 'partnerTransferToConfirm', count: 3 },
          { key: 'storefrontsPending', count: 2 },
          { key: 'accountDeletionPending', count: 1 },
          { key: 'shiftsPending', count: 2 },
          { key: 'dealerCreditReported', count: 1 },
          { key: 'communityReports', count: 3 },
          { key: 'dealerApplications', count: 5 },
          { key: 'productsMissingImage', count: 4 },
          { key: 'partnerPushFailed', count: 1 },
          ...(mocks.inboxUnlinked ? [{ key: 'paymentUnlinked', count: mocks.inboxUnlinked.open }, { key: 'paymentUnlinkedClosed', count: mocks.inboxUnlinked.closed }] : []),
          ...(mocks.inboxUncategorized ? [{ key: 'productsUncategorized', count: mocks.inboxUncategorized }] : []),
          ...(mocks.inboxToPack ? [{ key: 'ordersToPack', count: mocks.inboxToPack, oldestAt: '2026-10-01T02:00:00.000Z', parts: { over24h: 4 } }] : []),
          ...(mocks.inboxExternal ? [{ key: 'externalPoints', count: Object.values(mocks.inboxExternal).reduce((a, b) => a + b, 0), parts: mocks.inboxExternal }] : []),
        ],
      };
    },
    getTodaySummary: async () => {
      mocks.todayCalls += 1;
      return { orders: { today: 5, yesterday: 3, week: 20 }, revenue: { today: 1500000, yesterday: 2000000, week: 9000000 }, newUsers: { today: 2, yesterday: 2, week: 11 } };
    },
    getRetentionDaily: async () => [],
    getOpsAccess: async () => {
      if (mocks.accessFails) throw new Error('boom');
      return mocks.access;
    },
    getOpsHealth: async () => ({
      generatedAt: '2026-10-14T03:00:00.000Z',
      thresholds: { unsyncedMinutes: 30, stuckOrders: 1, webhookFailed: 1, queueFailed1h: 5, repeatHours: 6, gomdonBacklogMinutes: 15 },
      pancake: {
        configured: true, lastPushOkAt: null, lastWebhookAt: null, lastWebhookProcessedAt: null, webhookFailed24h: 0, webhookFailedOpen: 0, webhookStuck: 0, failedEvents: [],
        unsynced: 0, stuck: 0, stuckOrders: [], attention: 0, attentionOrders: [], catalog: { lastOkAt: null, lastErrorAt: null, lastError: null, detail: null },
      },
      gomdon: {
        configured: false, connection: null, credentialsRejected: false, lastWebhookAt: null, webhookFailed24h: 0, webhookFailedOpen: 0, failedEvents: [],
        openAlerts: 0, alerts: [], attention: 0, backlog: 0, backlogOrders: [] },
      queues: { ok: true, items: [] },
      problems: [],
    }),
    listLiveAttendance: async () => [],
    getWasteOverview: () => new Promise(() => undefined),
    listWasteItems: async () => [],
    listWastePoints: async (...args: unknown[]) => (mocks.wasteArgs.push(['listWastePoints', ...args]), []),
    listWasteRequests: async (...args: unknown[]) => (mocks.wasteArgs.push(['listWasteRequests', ...args]), { rows: [], nextCursor: null }),
    listWasteUnmatched: async (...args: unknown[]) => (mocks.wasteArgs.push(['listWasteUnmatched', ...args]), []),
    listWasteGifts: async () => [],
    listGiftRedemptions: async (...args: unknown[]) => (mocks.wasteArgs.push(['listGiftRedemptions', ...args]), []),
    getWasteUserFlags: async (userId: string) => ({ userId, shipLockedAt: null, shipUnlockedAt: null, blockedAt: null, reason: null, setByUserId: null, updatedAt: null }),
    downloadOrdersCsv: async (...args: unknown[]) => {
      mocks.downloadOrders(...args);
      return { filename: 'don-hang-2026-10-14.csv', bytes: 10 };
    },
    downloadUsersCsv: async (...args: unknown[]) => {
      mocks.downloadUsers(...args);
      return { filename: 'nguoi-dung-2026-10-14.csv', bytes: 10 };
    },
    getUserDetail: async (id: string) => mocks.userDetail(id),
    getOrderOpsCounts: async (...args: unknown[]) => {
      mocks.opsCountsCalls.push(args);
      if (mocks.opsCountsMode === 'fail') throw new Error('500');
      return { guestWeb: 5, guestWebUnmerged: 2, bankTransferPending: 3, bankTransferOverdue: 1, overdueCancelled: 4, stuckOrders: 6, stuckDays: 3, ttlHours: 24 };
    },
    getOrderStatusCounts: async (...args: unknown[]) => {
      mocks.statusCountsCalls.push(args);
      if (mocks.statusCountsMode === 'fail') throw new Error('500');
      if (mocks.statusCountsMode === 'pending') return new Promise(() => undefined);
      return { all: 11, byStatus: { PENDING_PAYMENT: 4, DELIVERED: 7 } };
    },
    listOrders: async (...args: unknown[]) => {
      mocks.listOrders(...args);
      return { data: mocks.orders, meta: { total: 60, page: 1, limit: 20 } };
    },
    listDealerApps: async (...args: unknown[]) => (mocks.dealerArgs.push(args), {
      data: [
        {
          id: 'd1',
          businessName: 'Cửa hàng Xanh',
          ownerName: 'Lan',
          phone: '0911111111',
          address: '1 Lê Lợi',
          taxCode: null,
          hasCccdFront: true,
          hasCccdBack: false,
          hasStoreFront: false,
          applicantAffiliateRevoked: mocks.dealerRevoked,
          status: 'PENDING',
          createdAt: '2026-10-01T00:00:00.000Z',
        },
      ],
      meta: { total: 45, page: 1, limit: 20 },
    }),
    listReturnRequests: async (...args: unknown[]) => (mocks.returnsArgs.push(args), args[4] === 'Nguyễn' ? { data: [], meta: { total: 0, page: 1, limit: 20 } } : {
      data: ['REQUESTED', 'APPROVED', 'REJECTED'].map((status, i) => ({
        id: `r${i}`,
        orderId: `o${i}`,
        userId: 'u',
        reason: 'Hàng lỗi nhà sản xuất',
        images: [],
        status,
        refundMethod: 'ORIGINAL',
        adminNote: status === 'REQUESTED' ? null : 'Đã kiểm tra',
        reviewedBy: null,
        reviewedAt: status === 'REQUESTED' ? null : '2026-10-03T00:00:00.000Z',
        createdAt: `2026-10-0${i + 1}T00:00:00.000Z`,
        order: { id: `o${i}`, code: `TT20${i}`, total: 90000, status: 'DELIVERED', paymentMethod: 'COD' },
        user: { id: 'u', fullName: 'Mai', phone: '0933333333' },
      })),
      meta: { total: 3, page: 1, limit: 20 },
    }),
    listUsers: async (...args: unknown[]) => {
      mocks.listUsersArgs.push(args);
      if (mocks.listUsersGate) await mocks.listUsersGate;
      return { data: mocks.users, meta: { total: 45, page: 1, limit: 20 }, guestCount: mocks.guestCount };
    },
    setUserRole: (...args: unknown[]) => mocks.setUserRole(...args),
    reviewDealerApp: (...args: unknown[]) => mocks.reviewDealerApp(...args),
    blockUser: (...args: unknown[]) => mocks.blockUser(...args),
    unblockUser: (...args: unknown[]) => mocks.unblockUser(...args),
    createCoupon: (...args: unknown[]) => mocks.createCoupon(...args),
    listCoupons: async () => ({ data: [], meta: { total: 0, page: 1, limit: 20 } }),
    updateCoupon: vi.fn(),
    getConfig: async () => {
      mocks.getConfigCalls++;
      if (mocks.configFails) throw new Error('boom');
      return mocks.config;
    },
    listDealerTiers: async () => [{ id: 't1', name: 'Bạc', minOrderVolume: 0, creditLimit: 0, paymentTerms: null }],
    listBrands: async () => mocks.brands,
    listBrandProducts: async () => mocks.brandProducts,
    listPromotions: async () => mocks.promotions,
    listDealerRewards: async () => mocks.rewards,
    createBrand: (...args: unknown[]) => mocks.createBrand(...args),
    updateBrand: (...args: unknown[]) => mocks.updateBrand(...args),
    verifyBrand: (...args: unknown[]) => mocks.verifyBrand(...args),
    detachBrandProducts: (...args: unknown[]) => mocks.detachBrandProducts(...args),
    createPromotion: (...args: unknown[]) => mocks.createPromotion(...args),
    deletePromotion: (...args: unknown[]) => mocks.deletePromotion(...args),
    createDealerReward: (...args: unknown[]) => mocks.createDealerReward(...args),
    deleteDealerReward: (...args: unknown[]) => mocks.deleteDealerReward(...args),
    // Giả lập phân trang keyset của API: lọc theo hạn kết thúc, startAt tăng dần cho open và giảm dần cho còn lại, trang theo con trỏ là id dòng cuối.
    listFlashSalesPage: async (p: { status: 'open' | 'ended' | 'all'; cursor?: string; take?: number }) => {
      mocks.flashSalePageCalls.push(p);
      const now = Date.now();
      const rows = (mocks.flashSales as FlashSaleMock[])
        .filter((x) => p.status === 'all' || (new Date(x.endAt).getTime() < now) === (p.status === 'ended'))
        .sort((a, b) => (p.status === 'open' ? a.startAt.localeCompare(b.startAt) : b.startAt.localeCompare(a.startAt)));
      const from = p.cursor ? rows.findIndex((x) => x.id === p.cursor) + 1 : 0;
      const take = p.take ?? 20;
      const page = rows.slice(from, from + take);
      const more = from + take < rows.length;
      return {
        items: page.map(({ items, ...sale }) => ({ ...sale, itemCount: items.length })),
        nextCursor: more ? page[page.length - 1]!.id : null,
      };
    },
    getFlashSale: async (id: string) => {
      mocks.flashSaleDetailCalls.push(id);
      return (mocks.flashSales as FlashSaleMock[]).find((x) => x.id === id);
    },
    lookupVariations: async () => [],
    createFlashSale: (...args: unknown[]) => mocks.createFlashSale(...args),
    updateFlashSale: (...args: unknown[]) => mocks.updateFlashSale(...args),
    addFlashSaleItem: (...args: unknown[]) => mocks.addFlashSaleItem(...args),
    deleteFlashSaleItem: (...args: unknown[]) => mocks.deleteFlashSaleItem(...args),
    deleteFlashSale: (...args: unknown[]) => mocks.deleteFlashSale(...args),
    listFaqs: async () => mocks.faqs,
    createFaq: (...args: unknown[]) => mocks.createFaq(...args),
    updateFaq: (...args: unknown[]) => mocks.updateFaq(...args),
    deleteFaq: (...args: unknown[]) => mocks.deleteFaq(...args),
    listQuickReplies: async () => mocks.quickReplies,
    createQuickReply: (...args: unknown[]) => mocks.createQuickReply(...args),
    updateQuickReply: (...args: unknown[]) => mocks.updateQuickReply(...args),
    deleteQuickReply: (...args: unknown[]) => mocks.deleteQuickReply(...args),
    searchAdminProducts: async () => mocks.productSearch,
    getContentKit: async () => mocks.kit,
    saveContentKit: (...args: unknown[]) => mocks.saveContentKit(...args),
    listAcademyCourses: async () => mocks.courses,
    getPosCreditEnabled: () => mocks.getPosCreditEnabled(),
    createAcademyCourse: (...args: unknown[]) => mocks.createAcademyCourse(...args),
    updateAcademyCourse: (...args: unknown[]) => mocks.updateAcademyCourse(...args),
    deleteAcademyCourse: (...args: unknown[]) => mocks.deleteAcademyCourse(...args),
    addAcademyLesson: (...args: unknown[]) => mocks.addAcademyLesson(...args),
    updateAcademyLesson: (...args: unknown[]) => mocks.updateAcademyLesson(...args),
    deleteAcademyLesson: (...args: unknown[]) => mocks.deleteAcademyLesson(...args),
  };
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<AdminPage />);
  mounted.push(r);
  await flush();
  return r;
};

beforeEach(() => {
  mocks.auth = { user: { id: 'u-admin', role: 'ADMIN' }, status: 'authenticated', initialized: true };
  mocks.getPosCreditEnabled.mockReset().mockResolvedValue(true);
  mocks.recycling = 0;
  mocks.pancake = 0;
  mocks.listOrders.mockReset();
  mocks.resolvePancakeAttention.mockReset();
  mocks.claims = 0;
  mocks.payouts = 0;
  mocks.refundsPending = 0;
  mocks.returnsArgs = [];
  mocks.wasteArgs = [];
  mocks.dealerArgs = [];
  mocks.dealerRevoked = false;
  mocks.statusCountsCalls = [];
  mocks.statusCountsMode = 'ok';
  mocks.opsCountsCalls = [];
  mocks.opsCountsMode = 'ok';
  mocks.orders = [];
  mocks.users = [
    { id: 'u1', fullName: 'Nguyễn An', phone: '0944444444', role: 'CUSTOMER', pointsBalance: 12, createdAt: '2026-09-01T00:00:00.000Z' },
  ];
  mocks.setUserRole.mockReset();
  mocks.reviewDealerApp.mockReset();
  mocks.createCoupon.mockReset();
  mocks.config = [];
  mocks.publicConfigFails = false;
  mocks.configFails = false;
  mocks.getConfigCalls = 0;
  mocks.accessFails = false;
  mocks.brands = [];
  mocks.brandProducts = [];
  mocks.promotions = [];
  mocks.rewards = [];
  mocks.flashSales = [];
  mocks.flashSalePageCalls = [];
  mocks.flashSaleDetailCalls = [];
  mocks.productSearch = [{ id: 'p1', name: 'Dừa sáp', brand: 'Bến Tre', isActive: true, variations: [] }];
  mocks.faqs = [];
  mocks.quickReplies = [];
  mocks.kit = null;
  mocks.courses = [];
  for (const fn of [
    mocks.createAcademyCourse, mocks.updateAcademyCourse, mocks.deleteAcademyCourse,
    mocks.addAcademyLesson, mocks.updateAcademyLesson, mocks.deleteAcademyLesson,
    mocks.saveContentKit,
    mocks.createQuickReply, mocks.updateQuickReply, mocks.deleteQuickReply,
    mocks.createFaq, mocks.updateFaq, mocks.deleteFaq,
    mocks.createFlashSale, mocks.updateFlashSale, mocks.addFlashSaleItem, mocks.deleteFlashSaleItem, mocks.deleteFlashSale,
    mocks.createBrand, mocks.updateBrand, mocks.verifyBrand, mocks.detachBrandProducts,
    mocks.createPromotion, mocks.deletePromotion, mocks.createDealerReward, mocks.deleteDealerReward,
  ]) fn.mockReset();
  mocks.inbox.mockReset();
  mocks.inboxExternal = null;
  mocks.inboxUncategorized = 0;
  mocks.inboxToPack = 0;
  mocks.inboxUnlinked = null;
  mocks.todayCalls = 0;
  mocks.guestCount = 7;
  mocks.access = { role: 'STAFF', staffPermissions: [] };
  mocks.refundsCalls = 0;
  mocks.refundsArgs = [];
  mocks.downloadOrders.mockReset();
  mocks.downloadUsers.mockReset();
  mocks.userDetail.mockReset();
  window.history.replaceState(null, '', '/admin');
  window.sessionStorage.clear();
  // Như AuthProvider sau khi khôi phục phiên: kho tìm đã giữ thuộc về tài khoản đang xem.
  scopeAdminSearchesToUser('u-admin');
  // Mặc định menu chỉ mở nhóm đầu; các spec dưới đây cần thấy mọi mục nên mở sẵn mọi nhóm (gập/mở được thử ở admin-nav.spec).
  window.localStorage.setItem(
    'tubu_admin_nav_open',
    JSON.stringify(['Hay dùng', 'Tổng quan', 'Bán hàng', 'Khách hàng', 'Khuyến mãi và điểm', 'Đổi rác và game', 'Đại lý và đối tác', 'Nội dung', 'Nhân sự', 'Cài đặt']),
  );
});
afterEach(() => {
  window.localStorage.removeItem('tubu_admin_nav_open');
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
});

const answerDialog = async (accept: boolean, reason?: string) => {
  const dialog = document.body.querySelector('[role="alertdialog"]');
  expect(dialog).not.toBeNull();
  if (reason !== undefined) typeInto(dialog!.querySelector('textarea'), reason);
  act(() => (dialog!.querySelector(`[data-confirm="${accept ? 'accept' : 'cancel'}"]`) as HTMLElement).click());
  await flush();
};

const pickFromAddMenu = (container: HTMLElement, item: string) => {
  click(container.querySelector('button[aria-haspopup="menu"][aria-label="Thêm"]'));
  click([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent === item)!);
};
/** Ngăn cấp vai trò của tab Người dùng; lấy ngăn mở sau cùng vì có ca dựng trang nhiều lần. */
const openGrantDrawer = (container: HTMLElement) => {
  pickFromAddMenu(container, 'Cấp vai trò theo SĐT');
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1)!;
};

// C-097 (Q-25, Q-29): khung trang admin theo token DS v2, tối ưu máy tính nhưng dùng được ở 390px. Màu cụ thể
// do bánh cóc ds-palette-pc11.spec.ts giữ; ở đây khoá bố cục/vùng chạm và ánh xạ màu trạng thái đơn.
/** Nhãn các mục menu quản trị, bỏ huy hiệu số việc chờ, theo thứ tự menu. */
const navLabel = (b: Element) => {
  const copy = b.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[data-inbox-badge], [data-refunds-pending]').forEach((e) => e.remove());
  return copy.textContent ?? '';
};
/** Hàng đợi rỗng gom sau một nút "N hàng đợi đang trống": bấm mở ra. */
const openEmptyQueues = (c: HTMLElement) => {
  const toggle = [...c.querySelectorAll('button')].find((b) => /hàng đợi đang trống/.test(b.textContent ?? ''));
  if (toggle) act(() => toggle.click());
};
const navLabels = (c: HTMLElement) => [...c.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].map(navLabel);
/** Tab Đơn hàng: ô trạng thái (kiêm hàng đợi), ngăn "Lọc thêm", menu "Thêm" và dòng "Đang lọc". */
const orderStatusSelect = (c: HTMLElement) => c.querySelector<HTMLSelectElement>('select[aria-label="Lọc đơn theo trạng thái"]')!;
const orderPeriodSelect = (c: HTMLElement) => c.querySelector<HTMLSelectElement>('select[aria-label="Lọc đơn theo ngày đặt"]')!;
const selectedText = (el: HTMLSelectElement) => el.selectedOptions[0]?.textContent;
const moreFiltersButton = (c: HTMLElement) => [...c.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Lọc thêm'))!;
const openMoreFilters = async (c: HTMLElement) => {
  click(moreFiltersButton(c));
  await flush();
  return document.body.querySelector<HTMLElement>('[role="dialog"]')!;
};
const drawerSelect = (label: string) => document.body.querySelector<HTMLSelectElement>(`[role="dialog"] select[aria-label="${label}"]`)!;
const orderMenuItem = (c: HTMLElement, startsWith: string) => {
  const trigger = c.querySelector('button[aria-haspopup="menu"][aria-label="Thêm"]');
  if (!trigger) return null;
  if (trigger.getAttribute('aria-expanded') !== 'true') click(trigger);
  return [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith(startsWith)) ?? null;
};
const activeFilters = (c: HTMLElement) => [...c.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Đang lọc"] [data-active-filter]')];

describe('admin/page — khung, đăng nhập, thanh tab', () => {
  it('chưa đăng nhập: liên kết Đăng nhập dùng màu forest và vẫn trỏ /dang-nhap', async () => {
    mocks.auth = { user: null, status: 'unauthenticated', initialized: true };
    const { container } = await mount();
    const link = container.querySelector('a')!;
    expect(link.textContent).toBe('Đăng nhập');
    expect(link.getAttribute('href')).toBe('/dang-nhap');
    expect(link.className).toContain('text-forest-700');
  });

  it('W9: chưa có phiên đăng nhập thì không gọi thẻ thành viên (/me/loyalty/member-card trả 401 mỗi lần mở /admin)', async () => {
    mocks.auth = { user: null, status: 'unauthenticated', initialized: true };
    await mount();
    expect(mocks.getPosCreditEnabled).not.toHaveBeenCalled();
  });

  it('W9: nhân viên đã đăng nhập thì hỏi công tắc tích điểm tại quầy đúng một lần; quản trị viên không có nút đó nên không hỏi', async () => {
    const admin = await mount();
    expect(mocks.getPosCreditEnabled).not.toHaveBeenCalled();
    admin.unmount();
    mounted = [];
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    await mount();
    expect(mocks.getPosCreditEnabled).toHaveBeenCalledTimes(1);
  });

  it('không phải ADMIN: chỉ hiện thông báo không có quyền, không có thanh tab', async () => {
    mocks.auth = { user: { role: 'CUSTOMER' }, status: 'authenticated', initialized: true };
    const { container } = await mount();
    expect(container.textContent).toContain('Bạn không có quyền truy cập trang quản trị.');
    expect(container.querySelectorAll('button').length).toBe(0);
  });

  it('ADMINOPS-13: mục quản trị chia 9 nhóm (đủ 8 nhóm nghiệp vụ), mỗi mục cao 44px ở điện thoại, mục đang mở tô forest', async () => {
    const { container } = await mount();
    const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    expect(nav.className).toContain('lg:block');
    const groups = [...nav.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'));
    expect(groups).toEqual([
      'Hay dùng',
      'Tổng quan',
      'Bán hàng',
      'Khách hàng',
      'Khuyến mãi và điểm',
      'Đổi rác và game',
      'Đại lý và đối tác',
      'Nội dung',
      'Nhân sự',
      'Cài đặt',
    ]);
    const items = [...nav.querySelectorAll('button:not([aria-expanded])')];
    expect(items).toHaveLength(33);
    expect(items.map(navLabel)).toContain('Đổi trả và hoàn tiền');
    for (const merged of ['Đổi / Trả', 'Hoàn tiền khách']) expect(items.map(navLabel)).not.toContain(merged);
    expect(new Set(items.map(navLabel)).size, 'mỗi mục một chỗ').toBe(items.length);
    for (const b of items) expect(b.className).toContain('min-h-[44px]');
    const group = (label: string) =>
      [...nav.querySelector(`[role="group"][aria-label="${label}"]`)!.querySelectorAll('button:not([aria-expanded])')].map(navLabel);
    expect(group('Đại lý và đối tác')).toEqual(
      ['Đại lý', 'Quà doanh nghiệp', 'Hoa hồng', 'Đối tác'],
    );
    expect(group('Đại lý và đối tác').filter((l) => l.toLowerCase().includes('đại lý'))).toEqual(['Đại lý']);
    expect(group('Bán hàng')).toContain('Kiểm tra sản phẩm');
    expect(group('Bán hàng')).toContain('Xếp kệ');
    expect(group('Bán hàng')).not.toContain('Cặp Refill');
    expect(group('Hay dùng')).toEqual(['Hôm nay', 'Đơn hàng', 'Sản phẩm', 'Cấu hình']);
    expect(group('Khách hàng')).toContain('Người dùng');
    expect(group('Đại lý và đối tác')).toEqual(expect.arrayContaining(['Đại lý', 'Đối tác']));
    expect(group('Cài đặt')).toEqual(['Sức khoẻ hệ thống']);
    expect(group('Khuyến mãi và điểm')).toEqual(['Mã giảm giá', 'Giờ vàng', 'Tích điểm tại quầy', 'Tích điểm đơn sàn', 'Chiến dịch', 'Combo và mua kèm']);
    expect(group('Đổi rác và game')).toEqual(['Đổi rác', 'Nhiệm vụ']);
    expect(group('Tổng quan')).toEqual(['Báo cáo']);
    expect(group('Nhân sự')).toEqual(['Nhân sự']);
    expect(group('Khách hàng')).toContain('Cộng đồng');
    expect(group('Khách hàng')).toContain('Chat CSKH');
    expect(items.map(navLabel)).not.toContain('Đổi vỏ chai');
    const current = items.find((b) => b.getAttribute('aria-current') === 'page')!;
    expect(navLabel(current)).toBe('Hôm nay');
    expect(current.className).toContain('bg-forest-100');
    expect(items.filter((b) => b.className.includes('bg-forest-100'))).toHaveLength(1);
  });

  it('R70: ô "Tìm mục…" ra Cấu hình khi gõ cách gọi hằng ngày của chủ (bật tắt, tính năng, cờ, win-back, zalo, điểm xanh, cài đặt)', async () => {
    const { container } = await mount();
    const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    const search = nav.querySelector('input[type="search"]');
    for (const term of ['bật tắt', 'bat tat', 'tính năng', 'cờ', 'win-back', 'zalo', 'điểm xanh', 'cài đặt']) {
      typeInto(search, term);
      const found = [...nav.querySelectorAll('button:not([aria-expanded])')].map(navLabel);
      expect(found, term).toContain('Cấu hình');
    }
  });

  it('R70: từ khoá riêng của các mục cài đặt khác vẫn tìm ra mục đó (zns, shopee, phân quyền, pos)', async () => {
    const { container } = await mount();
    const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    const search = nav.querySelector('input[type="search"]');
    const labelsFor = (term: string) => {
      typeInto(search, term);
      return [...nav.querySelectorAll('button:not([aria-expanded])')].map(navLabel);
    };
    expect(labelsFor('zns')).toContain('Mẫu thông báo');
    expect(labelsFor('shopee')).toContain('Tích điểm đơn sàn');
    expect(labelsFor('phân quyền')).toContain('Nhân sự');
    expect(labelsFor('pos')).toContain('Tích điểm tại quầy');
    expect(labelsFor('cron')).toContain('Sức khoẻ hệ thống');
    expect(labelsFor('phễu')).toContain('Báo cáo');
    expect(labelsFor('trung tâm tăng trưởng')).toContain('Báo cáo');
    expect(labelsFor('banner')).toContain('Chiến dịch');
    for (const term of ['giao diện theo mùa', 'hộ chiếu xanh', 'miễn phí giao', 'trần điểm']) expect(labelsFor(term), term).toContain('Cấu hình');
  });

  it('R70: gõ "cài đặt", "cờ", "bật tắt" hay "tính năng" rồi Enter mở Cấu hình (mục khớp đầu tiên), không mở mục khác', async () => {
    for (const term of ['cài đặt', 'cờ', 'bật tắt', 'tính năng']) {
      window.history.replaceState(null, '', '/admin');
      const { container, unmount } = await mount();
      const search = container.querySelector('nav[aria-label="Mục quản trị"] input[type="search"]') as HTMLInputElement;
      typeInto(search, term);
      act(() => {
        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
      await flush();
      expect(window.location.search, term).toBe('?tab=config');
      unmount();
      mounted = mounted.filter((m) => m.container !== container);
    }
    // Bốn lần dựng cả trang admin: CI đo 4–5,4 s, sát trần mặc định 5 s; quá hạn thì trang chưa gỡ làm đỏ dây chuyền cả tệp.
  }, 20_000);

  it('R70: ADMIN có "Cấu hình" ngay trong nhóm "Hay dùng"; mở nó vào đúng tab config và chỉ một mục sáng', async () => {
    const { container } = await mount();
    const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    const quick = [...nav.querySelector('[role="group"][aria-label="Hay dùng"]')!.querySelectorAll('button:not([aria-expanded])')];
    const cfg = quick.find((b) => navLabel(b) === 'Cấu hình')!;
    expect(cfg).toBeTruthy();
    click(cfg);
    await flush();
    expect(window.location.search).toBe('?tab=config');
    const lit = [...nav.querySelectorAll('button[aria-current="page"]')];
    expect(lit).toHaveLength(1);
    expect(navLabel(lit[0]!)).toBe('Cấu hình');
  });

  it.each(['bat-tat-tinh-nang', 'thong-tin-cua-hang', 'luat-doi-tac', 'diem-xanh', 'cai-dat-ky-thuat'])('link cũ ?tab=config#%s mở đúng tab của Cấu hình, không vẽ tab khác', async (id) => {
    window.history.replaceState(null, '', `/admin?tab=config#${id}`);
    const { container } = await mount();
    expect([...container.querySelectorAll('[role="tabpanel"]')].map((p) => p.id)).toEqual([id]);
    expect(window.location.hash).toBe(`#${id}`);
  });

  it('link cũ ?tab=growth mở Báo cáo, tab Phễu mua; kế toán không có tab đó thì về Doanh thu', async () => {
    window.history.replaceState(null, '', '/admin?tab=growth');
    const { container, unmount } = await mount();
    const selected = (c: HTMLElement) => c.querySelector('[role="tablist"][aria-label="Mục Báo cáo"] [aria-selected="true"]')?.textContent;
    await waitFor(() => !!selected(container));
    expect(selected(container)).toBe('Phễu mua');
    expect(window.location.search).toBe('?tab=reportFunnel');
    unmount();
    mounted = mounted.filter((m) => m.container !== container);

    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KE_TOAN'] };
    window.history.replaceState(null, '', '/admin?tab=growth');
    await mount();
    await waitFor(() => window.location.search === '?tab=reports');
    expect(window.location.search).toBe('?tab=reports');
  });

  it('gõ tên khối cũ của Trung tâm tăng trưởng vào ô tìm rồi Enter: mở đúng tab của Cấu hình', async () => {
    const { container } = await mount();
    const search = container.querySelector<HTMLInputElement>('nav[aria-label="Mục quản trị"] input[type="search"]')!;
    typeInto(search, 'phễu');
    act(() => void search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    await flush();
    expect(window.location.search).toBe('?tab=reportFunnel');
    for (const [term, id] of [['miễn phí giao', 'diem-xanh'], ['trần điểm', 'diem-xanh'], ['hộ chiếu xanh', 'bat-tat-tinh-nang']] as const) {
      typeInto(search, term);
      act(() => void search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      await flush();
      expect(window.location.search + window.location.hash, term).toBe(`?tab=config#${id}`);
    }
  });

  it('tám lối của khối "Lối vào nhanh" cũ: gõ đúng tên cũ vào ô tìm rồi Enter vẫn tới đúng màn', async () => {
    const { container } = await mount();
    expect(container.querySelector('[data-quick-entry]')).toBeNull();
    const search = container.querySelector<HTMLInputElement>('nav[aria-label="Mục quản trị"] input[type="search"]')!;
    for (const [name, tab] of [
      ['Bật/tắt tính năng', 'config'],
      ['Điểm Xanh', 'config'],
      ['Tích điểm đơn sàn', 'externalClaims'],
      ['Tích điểm tại quầy', 'posCredits'],
      ['Mã giảm giá', 'coupons'],
      ['Nhân sự & quyền', 'staffRoster'],
      ['Mẫu thông báo', 'notificationTemplates'],
      ['Sức khoẻ hệ thống', 'opsHealth'],
      // "Cấu hình" đứng nhóm đầu và có các chữ này trong từ khoá: mục mang đúng tên vẫn phải được chọn trước.
      ['hoa hồng', 'commissionRates'],
      // Hai mục cũ nay là hai tab của mục "Hoa hồng": gõ tên cũ hay chữ riêng của tab nào thì mở đúng tab đó.
      // Xen kẽ hai tab: ô tìm không ra mục nào thì URL đứng yên, hai dòng liền nhau cùng tab sẽ xanh giả.
      ['Thuế TNCN hoa hồng', 'payouts'],
      ['Hoa hồng & giá sỉ', 'commissionRates'],
      ['Thuế hoa hồng', 'payouts'],
      ['giá sỉ', 'commissionRates'],
      ['thuế', 'payouts'],
      ['đối tác', 'merchantProducts'],
      ['thu nhập cá nhân', 'payouts'],
      // Tên cũ của bốn màn đã gộp vào mục "Đối tác".
      ['Duyệt SP đối tác', 'merchantProducts'],
      ['Gian hàng', 'storefronts'],
      ['Đơn đối tác & đối soát', 'merchantFulfilment'],
      ['Nhãn hàng', 'brands'],
      ['Đổi / Trả', 'returns'],
      ['Hoàn tiền khách', 'customerRefunds'],
      ['cod', 'customerRefunds'],
    ] as const) {
      typeInto(search, name);
      act(() => {
        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
      await flush();
      expect(window.location.search, name).toBe(`?tab=${tab}`);
    }
  }, 20_000);

  it('ô tìm mục: gõ tên một phần của Cấu hình thì mở đúng tab con, kể cả khi đang ở Cấu hình', async () => {
    const { container } = await mount();
    const search = container.querySelector<HTMLInputElement>('nav[aria-label="Mục quản trị"] input[type="search"]')!;
    for (const [name, section] of [
      ['Điểm Xanh', 'diem-xanh'],
      ['thong tin cua hang', 'thong-tin-cua-hang'],
      ['chính sách', 'chinh-sach'],
      ['luật đối tác', 'luat-doi-tac'],
      ['tham số json', 'cai-dat-ky-thuat'],
      ['Bật/tắt tính năng', 'bat-tat-tinh-nang'],
    ] as const) {
      typeInto(search, name);
      act(() => {
        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
      await flush();
      expect(window.location.search, name).toBe('?tab=config');
      expect([...container.querySelectorAll('[role="tabpanel"]:not([hidden])')].map((p) => p.id), name).toEqual([section]);
    }
  });

  describe('mục Nhân sự: một mục menu, một hàng bốn tab', () => {
    const staffTabsOf = (c: HTMLElement) => [...c.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Mục Nhân sự"] [role="tab"]')];
    const selected = (c: HTMLElement) => staffTabsOf(c).filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent);
    const lit = (c: HTMLElement) => [...c.querySelectorAll('nav[aria-label="Mục quản trị"] button[aria-current="page"]')].map(navLabel);

    it.each([
      ['staffRoster', 'Người'],
      ['shiftApproval', 'Duyệt ca2'],
      ['attendance', 'Đang trong ca'],
      ['payroll', 'Lương'],
    ])('link cũ ?tab=%s mở đúng tab "%s", menu sáng mục Nhân sự, URL giữ nguyên', async (tab, label) => {
      window.history.replaceState(null, '', `/admin?tab=${tab}`);
      const { container } = await mount();
      expect(staffTabsOf(container).map((t) => t.textContent)).toEqual(['Người', 'Duyệt ca2', 'Đang trong ca', 'Lương']);
      expect(selected(container)).toEqual([label]);
      expect(lit(container)).toEqual(['Nhân sự']);
      expect(window.location.search).toBe(`?tab=${tab}`);
    });

    it('bấm mục Nhân sự ra tab Người; bấm từng tab đổi màn và đổi URL; mục khác không có hàng tab này', async () => {
      const { container } = await mount();
      expect(staffTabsOf(container)).toHaveLength(0);
      click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].find((b) => navLabel(b) === 'Nhân sự')!);
      await flush();
      expect(window.location.search).toBe('?tab=staffRoster');
      for (const [i, tab] of [[1, 'shiftApproval'], [2, 'attendance'], [3, 'payroll'], [0, 'staffRoster']] as const) {
        click(staffTabsOf(container)[i]!);
        await flush();
        expect(window.location.search).toBe(`?tab=${tab}`);
        expect(staffTabsOf(container)[i]!.getAttribute('aria-selected')).toBe('true');
      }
    });

    it('số ca chờ duyệt hiện ở mục Nhân sự trong menu', async () => {
      const { container } = await mount();
      expect(container.querySelector('nav[aria-label="Mục quản trị"] [data-inbox-badge="staffRoster"]')!.textContent).toContain('2');
    });

    it('gõ tên mục cũ vào ô tìm rồi Enter: tới đúng tab, kể cả không dấu', async () => {
      const { container } = await mount();
      const search = container.querySelector<HTMLInputElement>('nav[aria-label="Mục quản trị"] input[type="search"]')!;
      for (const [name, tab] of [
        ['Lương', 'payroll'],
        ['luong', 'payroll'],
        ['Duyệt ca', 'shiftApproval'],
        ['duyet ca', 'shiftApproval'],
        ['Chấm công', 'attendance'],
        ['cham cong', 'attendance'],
        ['đang trong ca', 'attendance'],
        ['Nhân sự', 'staffRoster'],
        ['nhân viên', 'staffRoster'],
      ] as const) {
        typeInto(search, name);
        act(() => {
          search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        });
        await flush();
        expect(window.location.search, name).toBe(`?tab=${tab}`);
      }
    }, 20_000);
  });

  it('tab Đổi rác luôn hiện với ADMIN dù waste.enabled tắt (spec 11.7, 16.2)', async () => {
    mocks.config = [{ key: 'waste.enabled', value: 'false', description: 'Bật đổi rác', category: 'waste' }];
    window.history.replaceState(null, '', '/admin?tab=waste');
    const { container } = await mount();
    await waitFor(() => [...container.querySelectorAll('h2')].some((h) => h.textContent === 'Đổi rác lấy quà'));
    const btn = [...container.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].find((b) => navLabel(b) === 'Đổi rác')!;
    expect(btn.getAttribute('aria-current')).toBe('page');
    expect([...container.querySelectorAll('h2')].some((h) => h.textContent === 'Đổi rác lấy quà')).toBe(true);
  });

  it('trang chủ mặc định là "Hôm nay"; bấm một mục ghi ?tab= lên URL, link cũ ?tab=orders&pancake=attention vẫn mở đúng chỗ', async () => {
    const { container } = await mount();
    expect(container.querySelector('h2')!.textContent).toMatch(/^Việc đang chờ/);
    expect(mocks.inbox).toHaveBeenCalled();
    click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].find((b) => navLabel(b) === 'Báo cáo')!);
    await flush();
    expect(window.location.search).toBe('?tab=reports');
    // Báo cáo tải lười: trên máy CI chậm, một nhịp flush chưa đủ để next/dynamic dựng xong tab.
    await waitFor(() => container.textContent!.includes('Doanh thu đã thu'));
    expect(container.textContent).toContain('Doanh thu đã thu');
  });

  it('điện thoại: nút "Đổi mục" mở ngăn kéo liệt kê đủ nhóm, chọn mục thì đóng ngăn kéo và mở mục đó', async () => {
    const { container } = await mount();
    const opener = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Đổi mục'))!;
    expect(opener.className).toContain('min-h-[44px]');
    expect(opener.textContent).toContain('Hay dùng · Hôm nay');
    click(opener);
    await flush();
    const drawer = document.body.querySelector('[role="dialog"]')!;
    expect(drawer.querySelectorAll('[role="group"]')).toHaveLength(10);
    click([...drawer.querySelectorAll('button')].find((b) => navLabel(b) === 'Đổi rác')!);
    await flush();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(window.location.search).toBe('?tab=waste');
  });

  const refundSubTab = (c: HTMLElement) =>
    [...c.querySelectorAll('[role="tablist"][aria-label="Đổi trả và hoàn tiền"] [role="tab"]')].find((b) => b.textContent?.startsWith('Hoàn tiền khách'))!;
  const mergedNavItem = (c: HTMLElement) =>
    [...c.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].find((b) => navLabel(b) === 'Đổi trả và hoàn tiền')!;

  it('Hoàn tiền khách (Q-01) là tab con của mục "Đổi trả và hoàn tiền": bấm vào mở màn hoàn tiền và ghi tab lên URL', async () => {
    const { container } = await mount();
    click(mergedNavItem(container));
    await flush();
    expect(window.location.search).toBe('?tab=returns');
    const tab = refundSubTab(container);
    expect(tab).toBeDefined();
    click(tab);
    await flush();
    expect(window.location.search).toBe('?tab=customerRefunds');
    expect(container.textContent).toContain('Không còn khoản hoàn nào cần xử lý');
  });

  it('mở thẳng /admin?tab=customerRefunds vào đúng tab Hoàn tiền khách', async () => {
    window.history.replaceState(null, '', '/admin?tab=customerRefunds');
    const { container } = await mount();
    expect(container.textContent).toContain('Chờ chuyển khoản');
    expect(container.textContent).toContain('Không còn khoản hoàn nào cần xử lý');
  });

  it('quản trị viên: mục gộp cộng việc đổi trả (3) và khoản hoàn (5), tab con ghi số riêng; 0 khoản hoàn thì tab con không ghi số', async () => {
    mocks.refundsPending = 5;
    const busy = await mount();
    const merged = mergedNavItem(busy.container).querySelector('span[data-inbox-badge="returns"]')!;
    expect(merged.textContent).toBe(', 8 việc đang chờ');
    expect(merged.className).toContain('bg-warning-bg');
    click(mergedNavItem(busy.container));
    await flush();
    expect(refundSubTab(busy.container).textContent).toBe('Hoàn tiền khách5');
    busy.unmount();
    mounted = mounted.filter((m) => m !== busy);
    window.history.replaceState(null, '', '/admin?tab=returns');
    mocks.refundsPending = 0;
    const idle = await mount();
    expect(refundSubTab(idle.container).textContent).toBe('Hoàn tiền khách');
  });

  it('người chỉ có mục Hoàn tiền khách: huy hiệu số khoản hoàn cần xử lý (Đang mở, cùng tập với thẻ trang chủ) cạnh nhãn tab, tông cảnh báo; 0 khoản thì không hiện', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KE_TOAN'] };
    mocks.refundsPending = 3;
    const withBadge = await mount();
    const tab = [...withBadge.container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Hoàn tiền khách'))!;
    const badge = tab.querySelector('span[data-refunds-pending]')!;
    expect(badge.textContent).toContain('3');
    expect(badge.textContent).toContain('khoản hoàn cần xử lý');
    expect(badge.className).toContain('bg-warning-bg');
    expect(badge.className).toContain('text-warning-fg');
    withBadge.unmount();
    mounted = mounted.filter((m) => m !== withBadge);

    mocks.refundsPending = 0;
    const none = await mount();
    const tab0 = [...none.container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Hoàn tiền khách'))!;
    expect(tab0.querySelector('span[data-refunds-pending]')).toBeNull();
    expect(tab0.textContent).toBe('Hoàn tiền khách');
  });

  it('vào trang lần đầu (menu chưa nhớ gì, nhóm Bán hàng gập): số khoản hoàn cần xử lý vẫn hiện ở tên nhóm', async () => {
    window.localStorage.removeItem('tubu_admin_nav_open');
    mocks.refundsPending = 3;
    const { container } = await mount();
    const head = container.querySelector('nav[aria-label="Mục quản trị"] [role="group"][aria-label="Bán hàng"] button[aria-expanded]')!;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    // 3 khoản hoàn cộng 3 việc đổi trả trong hộp việc.
    expect(head.querySelector('span[data-inbox-badge="returns"]')?.textContent).toContain('6');
  });

  it('quản trị viên: tên trang chỉ còn cho trình đọc màn hình, không còn hàng riêng trên nội dung', async () => {
    const { container } = await mount();
    expect(container.querySelector('h1')!.textContent).toBe('Quản trị Tubu Tree');
    expect(container.querySelector('h1')!.className).toBe('sr-only');
    expect(container.querySelector('a[href="/admin/pos"]')).toBeNull();
  });

  it('nhân viên: liên kết Màn thu ngân vẫn trỏ /admin/pos và cao 44px ở điện thoại', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    const { container } = await mount();
    const pos = [...container.querySelectorAll('a')].find((a) => a.getAttribute('href') === '/admin/pos')!;
    expect(pos.textContent).toContain('Màn thu ngân');
    expect(pos.className).toContain('min-h-[44px]');
  });

  it('nhân viên ở tab Đổi rác: Màn thu ngân nằm chung hàng tab, không chiếm một hàng riêng trên danh sách yêu cầu', async () => {
    window.history.replaceState(null, '', '/admin?tab=waste');
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    const { container } = await mount();
    const pos = container.querySelectorAll('a[href="/admin/pos"]');
    expect(pos).toHaveLength(1);
    expect(pos[0]!.parentElement!.querySelector('[aria-label="Mục đổi rác"]')).not.toBeNull();
  });

  it.each([
    { nhom: 'KHO', staffPermissions: ['KHO'], goi: true },
    { nhom: 'không nhóm', staffPermissions: [], goi: false },
  ])('tab Đổi rác, nhân viên $nhom: gọi hộp việc = $goi (API trả 403 cho nhân viên không nhóm)', async ({ staffPermissions, goi }) => {
    window.history.replaceState(null, '', '/admin?tab=waste');
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions };
    mocks.inbox.mockClear();
    const { container } = await mount();
    expect(container.querySelector('[data-waste-tab="staff"]')).not.toBeNull();
    expect(mocks.inbox.mock.calls.length > 0).toBe(goi);
  });
});

describe('admin/page — Báo cáo nhận các khối của Tổng quan cũ', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin?tab=reports');
  });

  it('thẻ "Giữ chân khách" nằm ở tab Khách quay lại, chỉ GET theo kỳ 30 ngày, và nút "Mở Mã giảm giá" mở tab Mã giảm giá', async () => {
    window.history.replaceState(null, '', '/admin?tab=analytics');
    const api = mockFetch({
      '/admin/customer-retention': {
        body: {
          generatedAt: '2026-12-08T03:00:00.000Z',
          days: 30,
          orders: { orders: 4, customers: 3, returningCustomers: 1, returningOrders: 2, returningOrdersWithVoucher: 1, newOrders: 2, newOrdersWithVoucher: 0, couponDiscountTotal: 20000, truncated: false },
          memberPricing: { enabled: false, cartsWithAutoCoupon: 0 },
          refill: { remindersSent: 0, remindersReordered: 0, wasteCompleted: 0, wasteCompletedCustomers: 0, pointsAwarded: 0 },
          topVouchers: [{ code: 'TUBU1212', title: null, uses: 2 }],
        },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    await waitFor(() => (container.textContent ?? '').includes('TUBU1212'));
    expect(container.textContent).toContain('Giữ chân khách');
    const calls = api.calls.filter((c) => c.url.includes('/admin/customer-retention'));
    expect(calls[0]!.url).toContain('days=30');
    expect(calls.every((c) => (c.init?.method ?? 'GET') === 'GET')).toBe(true);
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Mở Mã giảm giá')!);
    await flush();
    expect(window.location.search).toContain('tab=coupons');
  });

  it('R22 — bảng mở bán Thực phẩm và Hoa đứng ở tab Doanh thu, hiện năm đèn, chỉ GET', async () => {
    const api = mockFetch({
      '/admin/zones-readiness': {
        body: {
          generatedAt: '2026-12-09T20:00:00.000Z',
          lights: [
            { key: 'wards', label: 'Danh sách phường loại trừ', ok: false, detail: 'Chưa có mã phường loại hợp lệ.' },
            { key: 'storefronts', label: 'Gian hàng Thực phẩm và Hoa', ok: true, detail: 'ok' },
            { key: 'owners', label: 'Gian hàng có chủ vào được Cổng người bán', ok: true, detail: 'ok' },
            { key: 'skus', label: 'Ít nhất 10 SKU mỗi khu', ok: true, detail: 'ok' },
            { key: 'checkout', label: 'Checkout đóng an toàn', ok: true, detail: 'ok' },
          ],
          ready: false,
          flags: { zonesEnabled: false, foodEnabled: false, flowerEnabled: false, hcmOnlyEnabled: true },
          excludedWardCount: 0,
          storefronts: [],
        },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    await waitFor(() => (container.textContent ?? '').includes('Danh sách phường loại trừ'));
    expect(container.textContent).toContain('Mở bán Thực phẩm và Hoa');
    expect(container.querySelectorAll('[data-zone-light]')).toHaveLength(5);
    expect(container.textContent).toContain('Còn 1 điều kiện chưa đạt');
    expect(api.calls.filter((c) => c.url.includes('/admin/zones-readiness')).every((c) => (c.init?.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('W89-01 — bảng đợt khuyến mãi và AI đứng ở tab Doanh thu, chỉ GET, và nút "Mở Combo" mở tab Combo', async () => {
    const api = mockFetch({
      '/admin/campaign-readiness': {
        body: {
          generatedAt: '2026-12-02T03:00:00.000Z',
          coupons: [{ code: 'TUBU1212', title: 't', status: 'inactive', startAt: '2026-12-09T17:00:00.000Z', endAt: '2026-12-12T16:59:59.000Z', usedCount: 0, usageLimit: 300 }],
          combos: [{ title: 'Combo Tết An Khang', pct: 10, status: 'inactive', startAt: '2026-12-01T00:00:00.000Z', endAt: '2027-02-05T16:45:00.000Z' }],
          priceAnomalies: { thresholdVnd: 1000, scanned: 10, flagged: 0, lowPrice: 0, invalidDiscount: 0, customerFacing: 0, publicProductsLowBasePrice: 0 },
          ai: { enabled: true, selectedProvider: null, providerInUse: 'claude', providerOrder: ['claude'], model: 'claude-sonnet-5-5', keyConfigured: true, gatewayInUse: false, available: true },
        },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    await waitFor(() => (container.textContent ?? '').includes('TUBU1212'));
    expect(container.textContent).toContain('Đợt khuyến mãi và AI');
    expect(container.textContent).toContain('Đang dùng claude · model claude-sonnet-5-5');
    expect(api.calls.filter((c) => c.url.includes('/admin/campaign-readiness')).every((c) => (c.init?.method ?? 'GET') === 'GET')).toBe(true);
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Mở Combo')!);
    await flush();
    expect(window.location.search).toBe('?tab=bundles');
  });

  it('thẻ Sản phẩm nói "góp quỹ trồng cây", không hứa cây thật hay nêu PanNature (C-010, Q-16)', async () => {
    const { container } = await mount();
    await waitFor(() => container.querySelector('[data-stat="Sản phẩm"]') !== null);
    const text = container.textContent ?? '';
    expect(container.querySelector('[data-stat="Sản phẩm"]')!.textContent).toContain('3 cây góp quỹ trồng cây');
    expect(text).not.toMatch(/cây thật|PanNature|Rừng Xanh/);
  });

  it('Báo cáo không lặp dải cảnh báo đã có ở "Việc đang chờ"', async () => {
    mocks.recycling = 2;
    mocks.claims = 3;
    mocks.payouts = 4;
    mocks.pancake = 3;
    const { container } = await mount();
    await waitFor(() => (container.textContent ?? '').includes('Doanh thu đã thu'));
    expect([...container.querySelectorAll('button')].filter((b) => /Xử lý ngay|Xem →/.test(b.textContent ?? ''))).toEqual([]);
  });

  it('thẻ lệnh rút cũ ở "Việc đang chờ" mở tab Thuế với khối lệnh rút đứng trên bảng thuế, không phải cuộn tìm', async () => {
    mocks.payouts = 4;
    window.history.replaceState(null, '', '/admin');
    const { container } = await mount();
    act(() => container.querySelector<HTMLButtonElement>('[data-inbox="payouts"]')!.click());
    await flush();
    expect(window.location.search).toBe('?tab=payouts');
    const legacy = [...container.querySelectorAll('h3')].find((h) => h.textContent === 'Lệnh rút ngân hàng cũ')!;
    const month = container.querySelector('section[aria-label="Thuế thu nhập cá nhân theo tháng"]')!;
    expect(legacy.compareDocumentPosition(month) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('admin/page — tab Đơn hàng', () => {
  const openOrders = async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    return mount();
  };

  it('T05: trước đơn chỉ có ô tìm, trạng thái, kỳ, "Lọc thêm" và "Thêm"; không còn ô số, chip hay ô gian hàng', async () => {
    const { container } = await openOrders();
    const list = container.querySelector('[role="region"][aria-label="Danh sách đơn hàng"]')!;
    const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    const before = [...container.querySelectorAll('main button, main input, main select')].filter(
      (e) => !nav.contains(e) && !e.textContent?.includes('Đổi mục') && e.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(before.map((e) => e.getAttribute('aria-label') ?? e.textContent)).toEqual([
      'Tìm đơn theo mã đơn, mã vận đơn, mã Pancake, SĐT, tên khách hoặc tên người nhận',
      'Tìm kiếm',
      'Lọc đơn theo trạng thái',
      'Lọc đơn theo ngày đặt',
      'Lọc thêm',
      'Thêm',
    ]);
    expect(container.querySelector('[data-order-ops]')).toBeNull();
    expect(activeFilters(container)).toHaveLength(0);
    for (const e of before) expect(e.className).toContain('min-h-[44px]');
  });

  it('T05: ngăn "Lọc thêm" giữ đủ bộ lọc cũ, mỗi chiều một ô; ô thu gom và Pancake có số việc cần xử lý', async () => {
    mocks.pancake = 3;
    const { container } = await openOrders();
    const drawer = await openMoreFilters(container);
    expect([...drawer.querySelectorAll('select, input')].map((e) => e.getAttribute('aria-label'))).toEqual([
      'Lọc đơn theo Pancake',
      'Lọc đơn theo thu gom',
      'Lọc đơn yêu cầu hoá đơn VAT',
      'Lọc đơn khách vãng lai',
      'Lọc đơn theo loại đơn',
      'Lọc đơn theo tình trạng thanh toán',
      'Lọc đơn theo nền tảng đặt',
      'Thứ tự sắp xếp theo ngày đặt',
      'Lọc đơn theo CTV giới thiệu',
      'Lọc đơn theo gian hàng (tên hoặc mã ngắn của gian hàng)',
    ]);
    const texts = (label: string) => [...drawerSelect(label).options].map((o) => o.textContent);
    expect(texts('Lọc đơn theo Pancake')).toEqual(['Mọi đơn', 'Cần xử lý Pancake (3)', 'Chưa lên Pancake']);
    expect(texts('Lọc đơn theo thu gom')).toEqual(['Mọi đơn', 'Có thu gom', expect.stringContaining('Cần xử lý thu gom')]);
    expect(texts('Lọc đơn khách vãng lai')).toEqual(['Mọi khách', 'Khách vãng lai (5, 2 chưa gộp Zalo)']);
  });

  it('T05: không hiện số 0 ở ô trạng thái; hàng đợi nằm chung ô với trạng thái', async () => {
    const { container } = await openOrders();
    const texts = [...orderStatusSelect(container).options].map((o) => o.textContent);
    expect(texts).toEqual([
      'Mọi đơn (11)', 'Chờ thanh toán (4)', 'Đã xác nhận', 'Đã đóng gói', 'Đang vận chuyển', 'Đã giao hàng (7)', 'Đã huỷ', 'Đã trả hàng',
      'Cần đóng gói', 'Chờ chuyển khoản (3, 1 quá hạn)', 'Đơn hoa chờ tiền (3)', 'Đại lý chờ tiền (2)', 'Quá 3 ngày chưa xử lý (6)', 'Tự huỷ quá hạn chuyển khoản 24h (4)',
    ]);
  });

  it('T05: đang ở hàng đợi thì số theo trạng thái không bị bó trong hàng đợi, và chọn một trạng thái thì rời hàng đợi', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&status=CONFIRMED&queue=to_pack');
    const { container } = await mount();
    expect(mocks.statusCountsCalls.at(-1)![0]).not.toHaveProperty('queue');
    selectValue(orderStatusSelect(container), 'DELIVERED');
    await flush();
    expect(window.location.search).toBe('?tab=orders&status=DELIVERED');
    expect(mocks.listOrders.mock.lastCall![9]).toEqual({});
  });

  it('T05: đơn treo vẫn lọc tiếp được theo đã xác nhận hoặc đã đóng gói', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&queue=stuck');
    const { container } = await mount();
    selectValue(orderStatusSelect(container), 'queue:stuck:PACKED');
    await flush();
    expect(window.location.search).toBe('?tab=orders&status=PACKED&queue=stuck');
    expect(selectedText(orderStatusSelect(container))).toBe('Quá 3 ngày, đã đóng gói');
    selectValue(orderStatusSelect(container), 'queue:stuck');
    await flush();
    expect(window.location.search).toBe('?tab=orders&queue=stuck');
  });

  it('T05: dòng "Đang lọc" gỡ được từng mục và gỡ hết một lần', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&status=CONFIRMED&queue=to_pack&recycling=attention&pancake=unsynced&invoice=issued&guest=web');
    const { container } = await mount();
    expect(activeFilters(container).map((b) => b.textContent)).toEqual([
      'Đơn cần đóng gói, cũ nhất trước', 'Khách vãng lai', 'Chưa lên Pancake', 'Cần xử lý thu gom', 'Hoá đơn đã xuất',
    ]);
    expect(moreFiltersButton(container).textContent).toBe('Lọc thêm (4)');
    click(activeFilters(container).find((b) => b.textContent === 'Chưa lên Pancake')!);
    await flush();
    expect(window.location.search).not.toContain('pancake');
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Xoá hết')!);
    await flush();
    expect(window.location.search).toBe('?tab=orders');
    expect(activeFilters(container)).toHaveLength(0);
  });

  it('T05: "Xoá lọc" trong ngăn và "Xoá hết" giữ trạng thái, hàng đợi, ngày và chữ tìm trên link (F5 ra đúng danh sách đang xem)', async () => {
    const press = async (text: string) => {
      click([...document.body.querySelectorAll('button')].find((b) => b.textContent === text)!);
      await flush();
    };
    for (const link of ['?tab=orders&status=CONFIRMED&from=2026-10-01&to=2026-10-14', '?tab=orders&status=CONFIRMED&queue=to_pack']) {
      window.history.replaceState(null, '', `/admin${link}`);
      const { container, unmount } = await mount();
      const opened = window.location.search;
      await openMoreFilters(container);
      selectValue(drawerSelect('Lọc đơn theo loại đơn'), 'ctv');
      await flush();
      await press('Xoá lọc');
      expect(mocks.listOrders.mock.lastCall![9]?.kind).toBeUndefined();
      expect(window.location.search).toBe(opened);
      unmount();
      mounted = mounted.filter((m) => m.container !== container);
    }

    window.history.replaceState(null, '', '/admin?tab=orders&status=CONFIRMED');
    const { container } = await mount();
    await openMoreFilters(container);
    selectValue(drawerSelect('Lọc đơn theo loại đơn'), 'ctv');
    await flush();
    selectValue(drawerSelect('Lọc đơn theo tình trạng thanh toán'), 'PAID');
    await flush();
    await press('Xoá hết');
    expect(activeFilters(container)).toHaveLength(0);
    expect(window.location.search).toBe('?tab=orders&status=CONFIRMED');
  });

  it('T05: số lấy từ hộp việc đếm toàn hệ thống nên ẩn khi đang lọc ngày hay lọc thêm', async () => {
    const flowerText = (c: HTMLElement) => [...orderStatusSelect(c).options].find((o) => o.value === 'queue:partner_transfer_to_confirm')!.textContent;
    const { container } = await openOrders();
    expect(flowerText(container)).toBe('Đơn hoa chờ tiền (3)');
    selectValue(orderPeriodSelect(container), 'today');
    await flush();
    expect(flowerText(container)).toBe('Đơn hoa chờ tiền');
    selectValue(orderPeriodSelect(container), '');
    await flush();
    expect(flowerText(container)).toBe('Đơn hoa chờ tiền (3)');
    await openMoreFilters(container);
    selectValue(drawerSelect('Lọc đơn theo loại đơn'), 'ctv');
    await flush();
    expect(flowerText(container)).toBe('Đơn hoa chờ tiền');
  });

  it('T05: thứ tự không sót lại: gỡ "chưa gắn đúng đơn" trong hàng đợi giữ thứ tự hàng đợi, rời hàng đợi về mặc định; "Xoá hết" bỏ cả "Cũ nhất trước"', async () => {
    const extraArg = () => mocks.listOrders.mock.lastCall![9];
    const clear = async (c: HTMLElement, id: string) => {
      click(activeFilters(c).find((b) => b.dataset.activeFilter === id)!);
      await flush();
    };
    window.history.replaceState(null, '', '/admin?tab=orders&paymentUnlinked=open');
    const first = await mount();
    selectValue(orderStatusSelect(first.container), 'queue:bank_transfer_to_confirm');
    await flush();
    await clear(first.container, 'paymentUnlinked');
    expect(extraArg()).toEqual({ queue: 'bank_transfer_to_confirm', order: 'asc' });
    await clear(first.container, 'queue');
    expect(activeFilters(first.container)).toHaveLength(0);
    first.unmount();
    mounted = mounted.filter((m) => m.container !== first.container);

    const { container } = await openOrders();
    await openMoreFilters(container);
    selectValue(drawerSelect('Thứ tự sắp xếp theo ngày đặt'), 'asc');
    await flush();
    selectValue(drawerSelect('Lọc đơn khách vãng lai'), 'web');
    await flush();
    selectValue(orderStatusSelect(container), 'queue:to_pack');
    await flush();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Xoá hết')!);
    await flush();
    expect(activeFilters(container)).toHaveLength(0);
  });

  it('T05: gỡ một mục "Đang lọc" thì tiêu điểm về nút "Lọc thêm", số đơn được đọc lên', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&pancake=unsynced');
    const { container } = await mount();
    const tag = activeFilters(container)[0]!;
    tag.focus();
    click(tag);
    await flush();
    expect(document.activeElement).toBe(moreFiltersButton(container));
    expect(container.querySelector('[data-order-total][aria-live="polite"]')!.textContent).toMatch(/^\d+ đơn$/);
  });

  it('ô nhập co được để thanh lọc không tràn ngang ở 390px', async () => {
    const { container } = await openOrders();
    expect(container.querySelector('input[type="text"]')!.className).toContain('min-w-0');
    expect(orderStatusSelect(container).className).toContain('min-w-0');
  });

  it('R-70: số trên chip chỉ hiện khi đã có dữ liệu; đang tải hoặc lỗi thì không in "(0)" (không đọc nhầm thành hết đơn)', async () => {
    for (const mode of ['pending', 'fail'] as const) {
      mocks.statusCountsMode = mode;
      window.history.replaceState(null, '', '/admin?tab=orders');
      const { container } = await mount();
      const chips = [...container.querySelectorAll('select[aria-label="Lọc đơn theo trạng thái"] option:not([value^="queue:"])')].map((b) => b.textContent);
      expect(chips.length).toBeGreaterThan(1);
      for (const t of chips) expect(t).not.toMatch(/\(\d+\)/);
    }
  });

  it('R-149: đổi qua lại Đơn ↔ Đại lý 3 vòng chỉ gọi danh sách mỗi tab một lần (staleTime 30 giây)', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<QueryClientProvider client={createQueryClient()}><AdminPage /></QueryClientProvider>));
    mounted.push({ container, root, unmount: () => { act(() => root.unmount()); container.remove(); } });
    await flush();
    const goto = async (label: string) => {
      const btn = [...container.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].find((b) => navLabel(b) === label)!;
      click(btn);
      await flush();
    };
    for (let i = 0; i < 3; i++) {
      await goto('Đại lý');
      await goto('Đơn hàng');
    }
    expect(mocks.listOrders).toHaveBeenCalledTimes(1);
    expect(mocks.dealerArgs).toHaveLength(1);
  });

  it('thanh phân trang xuống dòng được và nút Trước/Sau giữ nhãn', async () => {
    const { container } = await openOrders();
    const prev = [...container.querySelectorAll('button')].find((b) => b.textContent === '← Trang trước');
    // listOrders mock trả data rỗng nên bảng hiện thông báo rỗng; phân trang vẫn hiện vì meta.total=60.
    expect(prev).toBeDefined();
    expect(prev!.parentElement!.parentElement!.className).toContain('flex-wrap');
    expect(prev!.className).toContain('min-h-[44px]');
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Trang sau →')).toBe(true);
  });
});

describe('admin/page — hàng đơn hàng', () => {
  it('nút Xem & Sửa cao 44px ở điện thoại, mở rộng thì hiện sản phẩm + huy hiệu đặt trước theo token và đổi nhãn Đóng', async () => {
    mocks.orders = [
      {
        id: 'o1',
        code: 'TT100',
        status: 'CONFIRMED',
        type: 'DEALER',
        dealerOnCredit: true,
        total: 250000,
        paymentMethod: 'BANK_TRANSFER',
        paymentStatus: 'UNPAID',
        note: 'Giao giờ hành chính',
        createdAt: '2026-10-02T03:00:00.000Z',
        user: { fullName: 'Đại lý A', phone: '0922222222' },
        items: [{ id: 'i1', productName: 'Hạt chia', variationName: '500g', unitPrice: 50000, quantity: 5, total: 250000, backorderedQty: 2 }],
      },
    ];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    const toggle = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!;
    expect(toggle.className).toContain('min-h-[44px]');
    expect(container.textContent).toContain('Đại lý · công nợ');
    const dealerNote = [...container.querySelectorAll('div')].find((d) => d.textContent?.startsWith('Đại lý ·'))!;
    expect(dealerNote.className).toContain('text-warning-fg');
    act(() => toggle.click());
    await flush();
    expect(toggle.textContent).toBe('Đóng');
    expect(toggle.querySelector('svg')).not.toBeNull();
    const pill = [...container.querySelectorAll('span')].find((x) => x.textContent === 'Đặt trước 2')!;
    expect(pill.className).toContain('bg-warning-bg');
    expect(container.textContent).toContain('Ghi chú từ khách: Giao giờ hành chính');
  });
});

describe('admin/page — món trong đơn có phân loại trùng tên', () => {
  it('chi tiết đơn ghi tên món một lần, phân loại thật vẫn hiện', async () => {
    mocks.orders = [
      {
        id: 'o1', code: 'TT101', status: 'CONFIRMED', total: 100000, paymentMethod: 'COD', paymentStatus: 'UNPAID',
        createdAt: '2026-10-02T03:00:00.000Z', user: { fullName: 'Khách B', phone: '0900000002' },
        items: [
          { id: 'i1', productName: 'Hạt chia', variationName: 'hạt  chia', unitPrice: 50000, quantity: 1, total: 50000 },
          { id: 'i2', productName: 'Mật ong', variationName: '500ml', unitPrice: 50000, quantity: 1, total: 50000 },
        ],
      },
    ];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!.click());
    await flush();
    const names = [...container.querySelectorAll('span.font-medium.text-stone-800')].map((s) => s.parentElement!.textContent);
    expect(names).toEqual(['Hạt chia', 'Mật ong (500ml)']);
  });
});

describe('admin/page — bảng Đơn hàng: tiêu đề dính, cả hàng bấm được', () => {
  const dealerOrder = {
    id: 'o1',
    code: 'TT100',
    status: 'CONFIRMED',
    total: 250000,
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    createdAt: '2026-10-02T03:00:00.000Z',
    user: { fullName: 'Khách A', phone: '0922222222' },
    items: [{ id: 'i1', productName: 'Hạt chia', variationName: '500g', unitPrice: 50000, quantity: 5, total: 250000 }],
  };
  const openWithOrder = async () => {
    mocks.orders = [dealerOrder];
    window.history.replaceState(null, '', '/admin?tab=orders');
    return mount();
  };
  const toggleOf = (c: HTMLElement) => [...c.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa' || b.textContent === 'Đóng')!;

  it('khung bảng có trần chiều cao; tiêu đề dính trên cùng, cột Mã đơn dính trái', async () => {
    const { container } = await openWithOrder();
    const region = container.querySelector('[role="region"][aria-label="Danh sách đơn hàng"]')!;
    expect(region.className).toContain('max-h-[70vh]');
    expect(region.className).toContain('overflow-auto');
    const heads = [...region.querySelectorAll('th')];
    for (const h of heads) expect(h.className).toContain('sticky');
    expect(heads[0]!.className).toContain('left-0');
    expect(heads[0]!.textContent).toBe('Mã đơn');
    expect(region.querySelector('tbody td')!.className).toContain('sticky');
  });

  it('cột Thanh toán có bề rộng tối thiểu, chữ không bị bóp thành 4 đến 6 dòng', async () => {
    const { container } = await openWithOrder();
    const region = container.querySelector('[role="region"][aria-label="Danh sách đơn hàng"]')!;
    const col = [...region.querySelectorAll('th')].findIndex((h) => h.textContent === 'Thanh toán');
    expect(region.querySelectorAll('tbody tr:first-child td')[col]!.className).toContain('min-w-[7rem]');
  });

  it('bấm vào ô bất kỳ của hàng mở chi tiết, bấm lần nữa thu lại; nút Xem & Sửa chỉ đổi một lần (không nổi bọt)', async () => {
    const { container } = await openWithOrder();
    const row = container.querySelector<HTMLElement>('tbody tr')!;
    expect(row.className).toContain('cursor-pointer');
    expect(toggleOf(container).textContent).toBe('Xem & Sửa');
    act(() => (row.querySelectorAll('td')[1] as HTMLElement).click());
    await flush();
    expect(toggleOf(container).textContent).toBe('Đóng');
    expect(container.textContent).toContain('Hạt chia');
    act(() => (row.querySelectorAll('td')[1] as HTMLElement).click());
    await flush();
    expect(toggleOf(container).textContent).toBe('Xem & Sửa');
    act(() => toggleOf(container).click());
    await flush();
    expect(toggleOf(container).textContent).toBe('Đóng');
    act(() => toggleOf(container).click());
    await flush();
    expect(toggleOf(container).textContent).toBe('Xem & Sửa');
  });

  it('đang bôi đen chữ thì bấm hàng không mở chi tiết', async () => {
    const { container } = await openWithOrder();
    const spy = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'Khách A' } as Selection);
    try {
      act(() => (container.querySelector('tbody tr td:nth-child(2)') as HTMLElement).click());
      await flush();
      expect(toggleOf(container).textContent).toBe('Xem & Sửa');
    } finally {
      spy.mockRestore();
    }
  });

  it('mở chi tiết thì cuộn hàng chi tiết vào tầm nhìn của khung (block nearest)', async () => {
    const scrollIntoView = vi.fn();
    // Gán trên Element.prototype (nơi các ca khác gán spy) và dọn bằng delete: để lại `undefined` ở đây sẽ che spy của ca sau.
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const had = Object.prototype.hasOwnProperty.call(proto, 'scrollIntoView');
    const before = proto.scrollIntoView;
    proto.scrollIntoView = scrollIntoView;
    try {
      const { container } = await openWithOrder();
      act(() => toggleOf(container).click());
      await flush();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    } finally {
      if (had) proto.scrollIntoView = before;
      else delete proto.scrollIntoView;
    }
  });

  it('phân trang chung: ô số trang nhảy tới trang cuối và gọi lại listOrders đúng trang', async () => {
    const { container } = await openWithOrder();
    const input = container.querySelector<HTMLInputElement>('input[aria-label^="Số trang"]')!;
    typeInto(input, '3');
    act(() => void input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await flush();
    expect(mocks.listOrders.mock.calls.at(-1)![0]).toBe(3);
  });
});

describe('admin/page — hàng đợi "Cần xử lý Pancake"', () => {
  const flagged = {
    id: 'o9',
    code: 'TUBU9',
    status: 'CANCELLED',
    total: 300000,
    paymentMethod: 'BANK_TRANSFER',
    paymentStatus: 'PAID',
    createdAt: '2026-10-02T03:00:00.000Z',
    user: { fullName: 'Khách B', phone: '0933333333' },
    pancakeAttention: 'Pancake ghi nhận đã nhận tiền chuyển khoản nhưng đơn đã huỷ/trả — CẦN HOÀN TIỀN THỦ CÔNG cho khách.',
    pancakeAttentionAt: '2026-10-03T03:00:00.000Z',
  };

  it('thẻ "Cần xử lý Pancake" ở "Việc đang chờ" mở tab Đơn hàng đã lọc pancake=attention', async () => {
    mocks.pancake = 3;
    const { container } = await mount();
    act(() => container.querySelector<HTMLButtonElement>('[data-inbox="pancakeAttention"]')!.click());
    await flush();
    expect(window.location.search).toBe('?tab=orders&pancake=attention');
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, 'attention', undefined, undefined, {});
    const chip = activeFilters(container)[0]!;
    expect(chip.textContent).toBe('Cần xử lý Pancake');
    expect(moreFiltersButton(container).textContent).toBe('Lọc thêm (1)');
    act(() => chip.click());
    await flush();
    expect(window.location.search).toBe('?tab=orders');
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, undefined, undefined, undefined, {});
  });

  it('F5 sang tài khoản B: chuỗi tìm của A không hiện ở ô và không gọi API', async () => {
    window.sessionStorage.setItem('tubu-admin-search:orders', 'Nguyễn Thị Hoa');
    window.sessionStorage.setItem('tubu-admin-search-owner', 'u-a');
    mocks.auth = { user: { id: 'u-b', role: 'ADMIN' }, status: 'authenticated', initialized: true };
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    const box = container.querySelector<HTMLInputElement>('input[type="search"]');
    expect(box?.value ?? '').toBe('');
    expect(JSON.stringify(mocks.listOrders.mock.calls)).not.toContain('Hoa');
  });

  it('đơn bị gắn cờ: huy hiệu ở dòng, chi tiết hiện lý do; "Đã xử lý" qua hộp xác nhận rồi gửi ghi chú', async () => {
    mocks.orders = [flagged];
    mocks.resolvePancakeAttention.mockResolvedValue({ ok: true, message: 'Đơn TUBU9 đã rời hàng đợi cần xử lý Pancake.' });
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    expect(container.textContent).toContain('Pancake: cần xử lý');
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!.click());
    await flush();
    const panel = container.querySelector('section[aria-label="Cần xử lý Pancake"]')!;
    expect(panel.textContent).toContain('CẦN HOÀN TIỀN THỦ CÔNG');
    typeInto(panel.querySelector('input'), '  đã hoàn tay cho khách ');
    act(() => [...panel.querySelectorAll('button')].find((b) => b.textContent === 'Đã xử lý')!.click());
    await flush();
    expect(mocks.resolvePancakeAttention).not.toHaveBeenCalled();
    const dialog = document.body.querySelector('[role="dialog"], [role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Đơn TUBU9 sẽ rời hàng đợi');
    act(() => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Đã xử lý')!.click());
    await flush();
    expect(mocks.resolvePancakeAttention).toHaveBeenCalledWith('o9', '  đã hoàn tay cho khách ');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('đã rời hàng đợi');
  });
});

describe('admin/page — lời nhắc khoản Pancake báo đã thanh toán chờ đối chiếu ở chi tiết đơn', () => {
  const unlinked = (over: Record<string, unknown> = {}) => ({
    id: 'o7',
    code: 'TUBU7',
    status: 'CANCELLED',
    total: 300000,
    paymentMethod: 'BANK_TRANSFER',
    paymentStatus: 'UNPAID',
    createdAt: '2026-10-02T03:00:00.000Z',
    user: { fullName: 'Khách C', phone: '0933333333' },
    paymentUnlinkedAt: '2026-11-04T01:00:00.000Z',
    ...over,
  });
  const openDetail = async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const r = await mount();
    act(() => [...r.container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!.click());
    await flush();
    return r.container;
  };

  it('ADMIN: đơn đã huỷ có lời nhắc dành cho quản trị viên và nút "Đã đối chiếu"', async () => {
    mocks.orders = [unlinked()];
    const container = await openDetail();
    const panel = container.querySelector('section[aria-label="Pancake báo đã thanh toán, chờ đối chiếu"]')!;
    expect(panel.textContent).toContain('Pancake báo đã thanh toán cho đơn đã huỷ/trả. Quản trị viên đối chiếu sao kê');
    expect([...panel.querySelectorAll('button')].some((b) => b.textContent === 'Đã đối chiếu')).toBe(true);
  });

  it('Kế toán: đơn còn mở thấy lời nhắc "Đã nhận tiền" nhưng KHÔNG có nút "Đã đối chiếu"', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KE_TOAN'] };
    mocks.orders = [unlinked({ status: 'CONFIRMED' })];
    const container = await openDetail();
    const panel = container.querySelector('section[aria-label="Pancake báo đã thanh toán, chờ đối chiếu"]')!;
    expect(panel.textContent).toContain('khách đã chuyển thì bấm "Đã nhận tiền"');
    expect([...panel.querySelectorAll('button')].some((b) => b.textContent === 'Đã đối chiếu')).toBe(false);
  });

  it('đơn đã PAID dù còn cờ cũ: không hiện lời nhắc', async () => {
    mocks.orders = [unlinked({ paymentStatus: 'PAID' })];
    const container = await openDetail();
    expect(container.querySelector('section[aria-label="Pancake báo đã thanh toán, chờ đối chiếu"]')).toBeNull();
  });
});

describe('admin/page — tab Đại lý', () => {
  const openDealers = async () => {
    window.history.replaceState(null, '', '/admin?tab=dealers');
    return mount();
  };

  it('hồ sơ chờ duyệt: Duyệt (tô forest) bị khoá tới khi chọn bậc, Từ chối viền danger, cả hai cao 44px', async () => {
    const { container } = await openDealers();
    const approve = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Duyệt')!;
    const reject = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Từ chối')!;
    expect(approve.disabled).toBe(true);
    expect(approve.title).toBe('Cần chọn bậc đại lý để duyệt');
    expect(approve.className).toContain('bg-forest-600');
    expect(approve.className).toContain('min-h-[44px]');
    expect(reject.disabled).toBe(false);
    expect(reject.className).toContain('border-danger-fg');
    expect(reject.className).toContain('min-h-[44px]');
  });

  it('Từ chối hồ sơ: bấm nút chỉ mở hộp nhập lý do, không gọi API; lý do bắt buộc và là lý do admin gõ (D15-03)', async () => {
    const { container } = await openDealers();
    mocks.reviewDealerApp.mockResolvedValue({});
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Từ chối')!);
    await flush();
    expect(mocks.reviewDealerApp).not.toHaveBeenCalled();
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!.disabled).toBe(true);
    await answerDialog(true, 'Ảnh CCCD bị mờ, nộp lại');
    expect(mocks.reviewDealerApp).toHaveBeenCalledTimes(1);
    expect(mocks.reviewDealerApp).toHaveBeenCalledWith('d1', false, undefined, 'Ảnh CCCD bị mờ, nộp lại');
  });

  it('R-148: duyệt hoặc từ chối xong thì hỏi lại hộp việc để số Chờ duyệt không cũ; lỗi cũng vậy (hồ sơ có thể đã bị người khác xử lý)', async () => {
    const { container } = await openDealers();
    mocks.reviewDealerApp.mockResolvedValue({});
    const before = mocks.inbox.mock.calls.length;
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Từ chối')!);
    await flush();
    await answerDialog(true, 'Ảnh mờ');
    expect(mocks.inbox.mock.calls.length).toBeGreaterThan(before);
  });

  it('Từ chối hồ sơ: huỷ hộp lý do thì không gọi API', async () => {
    const { container } = await openDealers();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Từ chối')!);
    await flush();
    await answerDialog(false, 'Lý do dở dang');
    expect(mocks.reviewDealerApp).not.toHaveBeenCalled();
  });

  it('còn trang chưa tải: thông báo cảnh báo theo token và nút Tải thêm cao 44px', async () => {
    const { container } = await openDealers();
    const notice = [...container.querySelectorAll('p')].find((p) => p.textContent?.includes('mới hơn chưa tải'))!;
    expect(notice.textContent).toContain('Còn 44 hồ sơ mới hơn chưa tải');
    expect(notice.className).toContain('bg-warning-bg');
    const more = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tải thêm')!;
    expect(more.className).toContain('min-h-[44px]');
  });

  it('R5-ADMIN-2: bộ lọc và hàng hồ sơ ghi trạng thái bằng tiếng Việt, không in mã PENDING/APPROVED/REJECTED', async () => {
    const { container } = await openDealers();
    const group = container.querySelector('[role="group"][aria-label="Lọc hồ sơ đại lý theo trạng thái"]')!;
    expect(container.querySelector('select[aria-label="Lọc hồ sơ đại lý theo trạng thái"]')).toBeNull();
    // R-148: số chờ lấy từ khoá hộp việc dealerApplications, nằm trên tab Hồ sơ nên chip không lặp lại.
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Chờ duyệt', 'Đã duyệt', 'Đã từ chối', 'Tất cả trạng thái']);
    expect(container.querySelector('[data-dealer-tabs] [role="tab"][aria-selected="true"]')!.textContent).toBe('Hồ sơ5');
    const card = [...container.querySelectorAll('div')].find((d) => d.textContent?.startsWith('Cửa hàng Xanh') && d.className.includes('rounded-card'))!;
    expect(card.textContent).toContain('Chờ duyệt');
    expect(container.textContent).not.toMatch(/PENDING|APPROVED|REJECTED/);
  });

  it('R5-ADMIN-2: đổi bộ lọc vẫn gửi giá trị API (APPROVED), chữ hiển thị chỉ là nhãn', async () => {
    const { container } = await openDealers();
    const group = container.querySelector('[role="group"][aria-label="Lọc hồ sơ đại lý theo trạng thái"]')!;
    const chip = [...group.querySelectorAll('button')].find((x) => x.textContent === 'Đã duyệt')!;
    click(chip);
    await flush();
    expect(mocks.dealerArgs.at(-1)![0]).toBe('APPROVED');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
  });

  it('thẻ hồ sơ: tên/địa chỉ dài ngắt dòng, ảnh CCCD chỉ là nút xem (không có img nhận URL từ danh sách)', async () => {
    const { container } = await openDealers();
    const card = [...container.querySelectorAll('div')].find((d) => d.textContent?.startsWith('Cửa hàng Xanh') && d.className.includes('rounded-card'))!;
    expect(card.querySelector('span.break-words')!.textContent).toBe('Cửa hàng Xanh');
    expect(card.querySelector('img')).toBeNull();
    click([...card.querySelectorAll('button')].find((b) => b.textContent === 'Xem giấy tờ')!);
    await flush();
    expect(card.textContent).toContain('CCCD trước');
    expect(card.textContent).not.toContain('CCCD sau');
  });
});

describe('admin/page — tab Đổi / Trả', () => {
  const openReturns = async () => {
    window.history.replaceState(null, '', '/admin?tab=returns');
    return mount();
  };
  const badge = (root: HTMLElement, text: string) => [...root.querySelectorAll('span')].find((x) => x.textContent?.trim() === text)!;

  it('F5 giữ trạng thái và ô tìm của tab Đổi / Trả; đổi bộ lọc thì link đổi theo', async () => {
    window.history.replaceState(null, '', '/admin?tab=returns&status=all&q=TB7K4M');
    const { container } = await mount();
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Lọc yêu cầu đổi/trả theo trạng thái"]')!;
    expect(select.value).toBe('');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Tìm yêu cầu đổi/trả theo mã đơn hoặc SĐT khách"]')!.value).toBe('TB7K4M');
    selectValue(select, 'REJECTED');
    await flush();
    expect(window.location.search).toBe('?tab=returns&status=REJECTED&q=TB7K4M');
  });

  it.each([['tên khách', 'Nguyễn Thị Hoa'], ['SĐT một phần', '09123456'], ['SĐT có ngoặc', '(+84) 912 345 678'], ['SĐT dính chữ', 'sdt0912345678']])(
    'ô tìm Đổi / Trả là %s: không lên URL, nhưng mở lại tab vẫn còn trong ô',
    async (_label, typedText) => {
      const first = await openReturns();
      const box = first.container.querySelector<HTMLInputElement>('input[aria-label="Tìm yêu cầu đổi/trả theo mã đơn hoặc SĐT khách"]')!;
      typeInto(box, typedText);
      // Ô tìm đợi 300 ms (debounce) rồi mới lưu và gọi API.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 400));
      });
      await flush();
      expect(window.location.search).toBe('?tab=returns');
      first.unmount();
      mounted = mounted.filter((m) => m !== first);
      const second = await mount();
      expect(second.container.querySelector<HTMLInputElement>('input[aria-label="Tìm yêu cầu đổi/trả theo mã đơn hoặc SĐT khách"]')!.value).toBe(typedText);
    },
  );

  it('huy hiệu trạng thái yêu cầu theo token: chờ = cảnh báo, đã duyệt = thành công, từ chối = nguy hiểm', async () => {
    const { container } = await openReturns();
    expect(badge(container, 'Chờ duyệt').className).toContain('bg-warning-bg');
    expect(badge(container, 'Đã duyệt (Hoàn tiền)').className).toContain('bg-success-bg');
    expect(badge(container, 'Đã từ chối').className).toContain('bg-danger-bg');
  });

  it('yêu cầu chờ duyệt: Duyệt hoàn tiền tô forest, Từ chối viền danger, ô ghi chú và cả hai nút cao 44px', async () => {
    const { container } = await openReturns();
    const approve = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Duyệt hoàn tiền')!;
    const reject = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Từ chối')!;
    expect(approve.className).toContain('bg-forest-600');
    expect(approve.className).toContain('min-h-[44px]');
    expect(reject.className).toContain('border-danger-fg');
    expect(reject.className).toContain('min-h-[44px]');
    const note = container.querySelector('input[placeholder^="Ghi chú hoặc lý do"]')!;
    expect(note.className).toContain('min-h-[44px]');
    expect(note.className).toContain('border-stone-450');
  });

  it('dòng tiêu đề và huy hiệu xuống dòng được ở 390px; yêu cầu đã xử lý hiện ghi chú admin', async () => {
    const { container } = await openReturns();
    const head = badge(container, 'Chờ duyệt').parentElement!;
    expect(head.className).toContain('flex-wrap');
    expect(container.textContent).toContain('Ghi chú admin: Đã kiểm tra');
  });
});

describe('admin/page — tab Người dùng', () => {
  const openUsers = async () => {
    window.history.replaceState(null, '', '/admin?tab=users');
    return mount();
  };

  it('bảng người dùng: ô dữ liệu có đệm ngang như ô tiêu đề, bảng cuộn trong khung riêng (ngang, và dọc để tiêu đề dính)', async () => {
    const { container } = await openUsers();
    const table = container.querySelector('table')!;
    expect(table.parentElement!.className).toContain('overflow-auto');
    expect(table.parentElement!.className).toContain('max-h-[70vh]');
    const cells = [...table.querySelectorAll('tbody td')];
    expect(cells.map((c) => c.textContent)).toEqual(['Nguyễn An', '0944444444', 'Khách hàng', '12', '01/09/2026', 'Đang hoạt động', 'Khoá']);
    for (const c of cells) expect(c.className).toContain('px-3');
  });

  it('đang tải lần đầu: hiện khung xương bảng chứ không dựng bảng rỗng; tải xong mới có bảng', async () => {
    let release!: () => void;
    mocks.listUsersGate = new Promise<void>((r) => { release = r; });
    let container!: HTMLElement;
    try {
      ({ container } = await openUsers());
      expect(container.querySelector('[role="status"][aria-busy="true"][aria-label="Đang tải danh sách người dùng"]')).not.toBeNull();
      expect(container.querySelector('table')).toBeNull();
      expect(container.textContent).not.toContain('Chưa có người dùng nào.');
    } finally {
      mocks.listUsersGate = null;
      release();
    }
    await flush();
    expect(container.querySelector('[aria-label="Đang tải danh sách người dùng"]')).toBeNull();
    expect(container.querySelector('table')).not.toBeNull();
  });

  it('phân trang chung: ô số trang nhảy thẳng tới trang 3 (kẹp ở trang cuối), gọi listUsers đúng trang', async () => {
    mocks.listUsersArgs = [];
    const { container } = await openUsers();
    const input = container.querySelector<HTMLInputElement>('input[aria-label^="Số trang"]')!;
    expect(input.value).toBe('1');
    typeInto(input, '9');
    act(() => void input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await flush();
    expect(mocks.listUsersArgs.at(-1)![0]).toBe(3);
    expect(container.querySelector<HTMLInputElement>('input[aria-label^="Số trang"]')!.value).toBe('3');
  });

  // ADMINOPS-11: trước đây không tìm được người dùng (listUsers chỉ gửi page) và không có cách khoá tài khoản gian lận.
  it('ô tìm kiếm gửi từ khoá lên API và quay về trang 1; Xoá lọc bỏ từ khoá', async () => {
    mocks.listUsersArgs = [];
    const { container } = await openUsers();
    const input = container.querySelector('input[type="search"]:not([aria-label="Tìm mục quản trị"])') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBe('Tìm theo SĐT, tên hoặc mã người dùng');
    typeInto(input, ' 0944 ');
    act(() => (container.querySelector('form[role="search"]') as HTMLFormElement).requestSubmit());
    await flush();
    expect(mocks.listUsersArgs.at(-1)).toEqual([1, '0944', false]);
    const clear = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Xoá lọc')!;
    act(() => clear.click());
    await flush();
    expect(mocks.listUsersArgs.at(-1)).toEqual([1, undefined, false]);
  });

  describe('L1-06: CSKH phải tìm mới thấy khách', () => {
    const asCskh = () => {
      mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
      mocks.access = { role: 'STAFF', staffPermissions: ['CSKH'] };
    };
    const search = async (container: HTMLElement, text: string) => {
      typeInto(container.querySelector('input[type="search"]:not([aria-label="Tìm mục quản trị"])'), text);
      act(() => (container.querySelector('form[role="search"]') as HTMLFormElement).requestSubmit());
      await flush();
    };

    it('CSKH mở tab: chưa gọi API, hiện gợi ý; gõ thiếu thì báo lý do và vẫn không gọi', async () => {
      asCskh();
      mocks.listUsersArgs = [];
      const { container } = await openUsers();
      expect(mocks.listUsersArgs).toEqual([]);
      expect(container.textContent).toContain('Nhập số điện thoại đủ 10 số, mã khách hàng, hoặc ít nhất 3 ký tự của tên để tìm khách.');
      await search(container, 'An');
      expect(mocks.listUsersArgs).toEqual([]);
      await search(container, '0944');
      expect(mocks.listUsersArgs).toEqual([]);
      expect(container.textContent).toContain('đủ 10 số');
    });

    it('CSKH gõ SĐT đủ 10 số thì mới gọi API', async () => {
      asCskh();
      mocks.listUsersArgs = [];
      const { container } = await openUsers();
      await search(container, '0944444444');
      expect(mocks.listUsersArgs.at(-1)).toEqual([1, '0944444444', false]);
    });

    it('ADMIN vẫn thấy danh sách ngay khi mở, không có gợi ý bắt buộc', async () => {
      mocks.listUsersArgs = [];
      const { container } = await openUsers();
      expect(mocks.listUsersArgs.at(-1)).toEqual([1, undefined, false]);
      expect(container.textContent).not.toContain('để tìm khách.');
    });
  });

  it('W9: lý do khoá chỉ có ký tự vô hình giữ nút Khoá tài khoản khoá', async () => {
    const { container } = await openUsers();
    act(() => (container.querySelector('button[aria-label="Khoá Nguyễn An"]') as HTMLButtonElement).click());
    await flush();
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    const accept = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Khoá tài khoản')!;
    for (const junk of ['\u200b\u200b\u200b', '\ufeff\u2060\u200b']) {
      typeInto(dialog.querySelector('textarea'), junk);
      expect(accept.disabled, JSON.stringify(junk)).toBe(true);
    }
    typeInto(dialog.querySelector('textarea'), 'Bom hàng COD');
    expect(accept.disabled).toBe(false);
    await answerDialog(false);
  });

  it('khoá người dùng: bắt buộc nhập lý do trong hộp thoại, gửi đúng id + lý do, báo thành công', async () => {
    mocks.blockUser.mockReset().mockResolvedValue({ id: 'u1', isBlocked: true, blockedAt: null, blockedReason: 'Bom hàng COD', revokedSessions: 2 });
    const { container } = await openUsers();
    const btn = container.querySelector('button[aria-label="Khoá Nguyễn An"]') as HTMLButtonElement;
    act(() => btn.click());
    await flush();
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Khoá Nguyễn An (0944444444)?');
    const accept = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Khoá tài khoản')!;
    expect(accept.disabled).toBe(true);
    typeInto(dialog.querySelector('textarea'), 'Bom hàng COD');
    expect(accept.disabled).toBe(false);
    act(() => accept.click());
    await flush();
    expect(mocks.blockUser).toHaveBeenCalledWith('u1', 'Bom hàng COD');
    const ok = container.querySelector('p[role="status"]')!;
    expect(ok.textContent).toContain('Đã khoá Nguyễn An');
    expect(ok.className).toContain('text-success-fg');
  });

  it('người dùng đã khoá: hiện nhãn Đã khoá + lý do, nút Mở khoá qua hộp xác nhận', async () => {
    mocks.users = [
      { id: 'u3', fullName: 'Trần Cường', phone: '0966666666', role: 'CUSTOMER', pointsBalance: 0, createdAt: '2026-09-03T00:00:00.000Z', isBlocked: true, blockedReason: 'Farm voucher' },
    ];
    mocks.unblockUser.mockReset().mockResolvedValue({ id: 'u3', isBlocked: false, blockedAt: null, blockedReason: null });
    const { container } = await openUsers();
    const status = container.querySelectorAll('table tbody td')[5]!;
    expect(status.textContent).toContain('Đã khoá');
    expect(status.textContent).toContain('Lý do: Farm voucher');
    act(() => (container.querySelector('button[aria-label="Mở khoá Trần Cường"]') as HTMLButtonElement).click());
    await flush();
    await answerDialog(true, 'Đã xác minh với khách');
    expect(mocks.unblockUser).toHaveBeenCalledWith('u3', 'Đã xác minh với khách');
  });

  it('F6 — mở khoá xong danh sách người dùng chỉ tải lại một lần (không còn refetch thừa ngoài lần làm cũ chung)', async () => {
    mocks.users = [
      { id: 'u3', fullName: 'Trần Cường', phone: '0966666666', role: 'CUSTOMER', pointsBalance: 0, createdAt: '2026-09-03T00:00:00.000Z', isBlocked: true, blockedReason: 'Farm voucher' },
    ];
    mocks.unblockUser.mockReset().mockResolvedValue({ id: 'u3', isBlocked: false, blockedAt: null, blockedReason: null });
    window.history.replaceState(null, '', '/admin?tab=users');
    const r = render(<AdminPage />, createQueryClient());
    mounted.push(r);
    await flush();
    const { container } = r;
    const before = mocks.listUsersArgs.length;
    act(() => (container.querySelector('button[aria-label="Mở khoá Trần Cường"]') as HTMLButtonElement).click());
    await flush();
    await answerDialog(true, 'Đã xác minh với khách');
    expect(mocks.listUsersArgs.length - before).toBe(1);
  });

  it('khoá thất bại (vd tự khoá mình) → báo lỗi màu danger, không nuốt lỗi', async () => {
    mocks.blockUser.mockReset().mockRejectedValue(new Error('Không thể tự khoá tài khoản của chính mình.'));
    const { container } = await openUsers();
    act(() => (container.querySelector('button[aria-label^="Khoá "]') as HTMLButtonElement).click());
    await flush();
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    typeInto(dialog.querySelector('textarea'), 'thử');
    act(() => ([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Khoá tài khoản') as HTMLButtonElement).click());
    await flush();
    const bad = container.querySelector('p[role="status"]')!;
    expect(bad.textContent).toBe('Không thể tự khoá tài khoản của chính mình.');
    expect(bad.className).toContain('text-danger-fg');
  });

  it('PD-3: khách có điểm quy đổi → ô Điểm là tổng hai lô kèm phần không hết hạn, để nhân viên xử lý khiếu nại quy đổi', async () => {
    mocks.users = [
      { id: 'u2', fullName: 'Lê Bình', phone: '0955555555', role: 'CUSTOMER', pointsBalance: 5, pointsConvertedBalance: 30, createdAt: '2026-09-02T00:00:00.000Z' },
    ];
    const { container } = await openUsers();
    const pointsCell = container.querySelectorAll('table tbody td')[3]!;
    expect(pointsCell.textContent).toContain('35');
    expect(pointsCell.textContent).toContain('trong đó 30 điểm không hết hạn');
  });

  it('mục Xuất CSV người dùng nằm trong nút Thêm, cao 44px', async () => {
    const { container } = await openUsers();
    const add = container.querySelector('button[aria-haspopup="menu"][aria-label="Thêm"]')!;
    expect(add.className).toContain('min-h-[44px]');
    click(add);
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === 'Xuất CSV người dùng')!;
    expect(item.disabled).toBe(false);
    expect(item.className).toContain('min-h-[44px]');
  });

  it('phân trang: Tổng số, nhãn Trang trước/sau giữ nguyên, nút cao 44px, thanh xuống dòng được', async () => {
    const { container } = await openUsers();
    const next = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Trang sau →')!;
    const prev = [...container.querySelectorAll('button')].find((b) => b.textContent === '← Trang trước')!;
    expect(prev.disabled).toBe(true);
    expect(next.className).toContain('min-h-[44px]');
    expect(next.parentElement!.parentElement!.className).toContain('flex-wrap');
    expect(container.textContent).toContain('Tổng số: 45 người dùng');
  });

  it('form cấp quyền: khoá khi chưa có SĐT hoặc chưa chọn vai trò; thành công báo màu success, lỗi báo màu danger', async () => {
    const container = openGrantDrawer((await openUsers()).container);
    const grant =[...container.querySelectorAll('button')].find((b) => b.textContent === 'Cấp quyền')!;
    expect(grant.disabled).toBe(true);
    expect(grant.className).toContain('bg-forest-600');
    expect(grant.className).toContain('min-h-[44px]');
    const phone = container.querySelector('input[placeholder^="SĐT"]') as HTMLInputElement;
    expect(phone.className).toContain('border-stone-450');
    typeInto(phone, '0955555555');
    expect(grant.disabled).toBe(true);
    const roleSelect = container.querySelector('select[class*="min-h-[44px]"]') as HTMLSelectElement;
    selectValue(roleSelect, 'CUSTOMER');
    expect(grant.disabled).toBe(false);

    mocks.setUserRole.mockResolvedValueOnce({ id: 'u9', phone: '0955555555', previousRole: 'CUSTOMER', role: 'CUSTOMER' });
    act(() => grant.click());
    await flush();
    await answerDialog(true, 'Nhân viên mới');
    const ok = [...container.querySelectorAll('p')].find((p) => p.textContent?.startsWith('Đã đổi'))!;
    expect(ok.className).toContain('text-success-fg');

    typeInto(phone, '0966666666');
    selectValue(roleSelect, 'CUSTOMER');
    mocks.setUserRole.mockRejectedValueOnce(new Error('Không tìm thấy SĐT'));
    act(() => grant.click());
    await flush();
    await answerDialog(true, 'Nhân viên mới');
    const bad = [...container.querySelectorAll('p')].find((p) => p.textContent === 'Không tìm thấy SĐT')!;
    expect(bad.className).toContain('text-danger-fg');
    expect(mocks.setUserRole).toHaveBeenCalledTimes(2);
  });

  it('W9-02: nút Cấp quyền khoá khi SĐT chỉ có ký tự vô hình hoặc không có chữ số, dù đã chọn vai trò', async () => {
    const container = openGrantDrawer((await openUsers()).container);
    const grant =[...container.querySelectorAll('button')].find((b) => b.textContent === 'Cấp quyền')!;
    const phone = container.querySelector('input[placeholder^="SĐT"]') as HTMLInputElement;
    selectValue(container.querySelector('select[class*="min-h-[44px]"]'), 'CUSTOMER');
    for (const junk of ['\u200b\u200b\u200b', '\ufeff\u2060', 'abc', '   ']) {
      typeInto(phone, junk);
      expect(grant.disabled, JSON.stringify(junk)).toBe(true);
    }
    for (const junk of ['12', '0912345678 Lan']) {
      typeInto(phone, junk);
      expect(grant.disabled, JSON.stringify(junk)).toBe(true);
    }
    // Ký tự vô hình giữa số (dán từ Zalo/Word): API bỏ chúng rồi mới chuẩn hoá, nên nút phải mở.
    typeInto(phone, '0912\u2060345678');
    expect(grant.disabled).toBe(false);
    typeInto(phone, '0955555555');
    expect(grant.disabled).toBe(false);
  });

  it('D15-02: không có vai trò mặc định, mọi lần đổi vai trò đều hỏi xác nhận kèm hậu quả hạ quyền', async () => {
    const container = openGrantDrawer((await openUsers()).container);
    const roleSelect =container.querySelector('select[class*="min-h-[44px]"]') as HTMLSelectElement;
    expect([...roleSelect.options].map((o) => o.value)).toEqual(['', 'CUSTOMER', 'AFFILIATE', 'DEALER', 'STAFF', 'ADMIN']);
    expect(roleSelect.value).toBe('');
    typeInto(container.querySelector('input[placeholder^="SĐT"]'), '0955555555');
    selectValue(roleSelect, 'CUSTOMER');
    const grant = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Cấp quyền')!;
    act(() => grant.click());
    await flush();
    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(mocks.setUserRole).not.toHaveBeenCalled();
    expect(dialog?.textContent).toContain('0955555555');
    expect(dialog?.textContent).toContain('Khách hàng');
    expect(dialog?.textContent).toContain('mất toàn bộ nhóm việc');
    expect(dialog?.textContent).toContain('tắt quyền đối tác');
    await answerDialog(false);
    expect(mocks.setUserRole).not.toHaveBeenCalled();

    act(() => grant.click());
    await flush();
    mocks.setUserRole.mockResolvedValueOnce({ id: 'u9', phone: '0955555555', previousRole: 'STAFF', role: 'CUSTOMER' });
    await answerDialog(true, 'Khách rút khỏi chương trình');
    expect(mocks.setUserRole).toHaveBeenCalledWith('0955555555', 'CUSTOMER', 'Khách rút khỏi chương trình', undefined);
  });

  it('Q24: hạ về Khách hàng nói rõ chỉ là tạm ngừng, người này tự đăng ký CTV lại được; đích khác không nói câu này', async () => {
    const container = openGrantDrawer((await openUsers()).container);
    const roleSelect =container.querySelector('select[class*="min-h-[44px]"]') as HTMLSelectElement;
    typeInto(container.querySelector('input[placeholder^="SĐT"]'), '0955555555');
    selectValue(roleSelect, 'CUSTOMER');
    const grant = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Cấp quyền')!;
    act(() => grant.click());
    await flush();
    expect(document.body.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'Nếu tài khoản đang là CTV: hạ vai trò chỉ tạm ngừng, người này có thể tự đăng ký CTV lại.',
    );
    await answerDialog(false);

    selectValue(roleSelect, 'STAFF');
    act(() => grant.click());
    await flush();
    expect(document.body.querySelector('[role="alertdialog"]')?.textContent).not.toContain('tự đăng ký CTV lại');
    await answerDialog(false);
  });

  it('D15-02: lời cảnh báo bám đúng vai trò đích (khớp admin.service: nhóm việc chỉ mất khi đích khác STAFF, cờ đối tác chỉ tắt khi đích là CUSTOMER/AFFILIATE)', async () => {
    const container = openGrantDrawer((await openUsers()).container);
    const roleSelect =container.querySelector('select[class*="min-h-[44px]"]') as HTMLSelectElement;
    typeInto(container.querySelector('input[placeholder^="SĐT"]'), '0955555555');
    const grant = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Cấp quyền')!;
    const dialogText = async (role: string) => {
      selectValue(roleSelect, role);
      if (role === 'DEALER') {
        await flush();
        const tier = container.querySelector('select[aria-label="Bậc đại lý"]') as HTMLSelectElement;
        selectValue(tier, 't1');
      }
      act(() => grant.click());
      await flush();
      const text = document.body.querySelector('[role="alertdialog"]')?.textContent ?? '';
      await answerDialog(false);
      return text;
    };

    const asDealer = await dialogText('DEALER');
    expect(asDealer).toContain('Đại lý');
    expect(asDealer).not.toContain('tắt quyền đối tác');
    expect(asDealer).not.toContain('MERCHANT');

    const asStaff = await dialogText('STAFF');
    expect(asStaff).toContain('Nhân viên');
    expect(asStaff).not.toContain('mất toàn bộ nhóm việc');
    expect(asStaff).not.toContain('tắt quyền đối tác');

    for (const role of ['CUSTOMER', 'AFFILIATE']) {
      const text = await dialogText(role);
      expect(text).toContain('mất toàn bộ nhóm việc');
      expect(text).toContain('tắt quyền đối tác');
      expect(text).toContain('MERCHANT');
      expect(text).toContain('nhân viên hoặc admin');
    }
    expect(mocks.setUserRole).not.toHaveBeenCalled();
  });

  it('D15-02: đổi vai trò xong thì ô vai trò và bậc về trống, lần sau lại phải chọn có chủ đích', async () => {
    const container = openGrantDrawer((await openUsers()).container);
    const roleSelect =container.querySelector('select[class*="min-h-[44px]"]') as HTMLSelectElement;
    typeInto(container.querySelector('input[placeholder^="SĐT"]'), '0955555555');
    selectValue(roleSelect, 'CUSTOMER');
    mocks.setUserRole.mockResolvedValueOnce({ id: 'u9', phone: '0955555555', previousRole: 'STAFF', role: 'CUSTOMER' });
    const grant = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Cấp quyền')!;
    act(() => grant.click());
    await flush();
    await answerDialog(true, 'Khách rút khỏi chương trình');
    expect(roleSelect.value).toBe('');
    expect(grant.disabled).toBe(true);
  });

  it('cấp quyền ADMIN vẫn phải qua hộp xác nhận: chưa xác nhận thì không gọi API', async () => {
    const container = openGrantDrawer((await openUsers()).container);
    const roleSelect =container.querySelector('select[class*="min-h-[44px]"]') as HTMLSelectElement;
    selectValue(roleSelect, 'ADMIN');
    typeInto(container.querySelector('input[placeholder^="SĐT"]'), '0977777777');
    const grant = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Cấp quyền')!;
    act(() => grant.click());
    await flush();
    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain('Cấp quyền ADMIN (toàn quyền quản trị) cho SĐT 0977777777?');
    expect(mocks.setUserRole).not.toHaveBeenCalled();
    await answerDialog(false);
    expect(mocks.setUserRole).not.toHaveBeenCalled();
  });
});

describe('admin/page — tab Cấu hình', () => {
  const openConfig = async () => {
    window.history.replaceState(null, '', '/admin?tab=config#cai-dat-ky-thuat');
    return mount();
  };

  it('khối "Tất cả tham số" dùng tiêu đề Fraunces, chữ phụ stone-500 và liệt kê từng khoá cấu hình', async () => {
    mocks.config = [{ key: 'shipping.freeThreshold', value: 500000, description: 'Ngưỡng miễn phí vận chuyển', category: 'shipping' }];
    const { container } = await openConfig();
    const h3 = [...container.querySelectorAll('h2')].find((h) => h.textContent === 'Tất cả tham số (JSON)')!;
    expect(h3.className).toContain('font-display');
    expect(h3.nextElementSibling!.className).toContain('text-stone-500');
    expect(container.textContent).toContain('shipping.freeThreshold');
  });

  it('lỗi tải cấu hình báo bằng màu danger và không dựng các thẻ cấu hình', async () => {
    mocks.configFails = true;
    const { container } = await openConfig();
    const err = [...container.querySelectorAll('[role="alert"]')].find((p) => p.textContent?.startsWith('Không tải được danh sách cấu hình.'))!;
    expect(err.className).toContain('text-danger-fg');
    expect(container.querySelector('h2')).toBeNull();
  });

  describe('key của danh sách tham số (cảnh báo React "two children with the same key")', () => {
    const duplicateKeyWarnings = (spy: ReturnType<typeof vi.spyOn>) =>
      spy.mock.calls.filter((c) => /same key/i.test(String(c[0]))).map((c) => String(c[0]));

    it('107 dòng cấu hình đúng hình dạng API thật dựng xong mà không có console.error nào', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        mocks.config = ADMIN_CONFIG_ROWS;
        const { container } = await openConfig();
        expect(new Set(ADMIN_CONFIG_ROWS.map((r) => r.key)).size).toBe(ADMIN_CONFIG_ROWS.length);
        expect(container.textContent).toContain(ADMIN_CONFIG_ROWS[ADMIN_CONFIG_ROWS.length - 1]!.key);
        expect(spy.mock.calls.map((c) => String(c[0]))).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });

    it('bắt được cảnh báo khi API trả hai dòng trùng key và trùng giá trị (kiểm chứng bộ bắt console.error)', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const dup = ADMIN_CONFIG_ROWS[0]!;
        mocks.config = [dup, ...ADMIN_CONFIG_ROWS.slice(0, 3)];
        await openConfig();
        expect(duplicateKeyWarnings(spy)).not.toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });
  });
});

describe('admin/page — tab Voucher', () => {
  /** Mở tab rồi bấm "Tạo mã": `container` là ngăn tạo mã, `page` là cả màn. */
  const openCoupons = async () => {
    window.history.replaceState(null, '', '/admin?tab=coupons');
    const { container: page } = await mount();
    click(btn(page, 'Tạo mã'));
    await flush();
    return { page, container: drawer()! };
  };

  it('R-71: mở tab ra là danh sách mã đã tạo, form tạo mã và thẻ in tặng mã nằm sau nút', async () => {
    window.history.replaceState(null, '', '/admin?tab=coupons');
    const { container } = await mount();
    expect(container.querySelector('section[aria-label="Mã đã tạo"]')).not.toBeNull();
    expect(btn(container, 'Tạo mã')).toBeTruthy();
    expect(container.querySelector('button[aria-label="Thẻ in tặng mã"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="coupon-create-form"]')).toBeNull();
    expect(container.textContent).not.toContain('Thẻ in tặng mã (mã ẩn)');
  });

  it('ô nhập cao 44px ở điện thoại với viền đủ tương phản, co được trong hàng flex để không tràn ngang', async () => {
    const { container } = await openCoupons();
    const inputs = [...container.querySelector('[data-testid="coupon-create-form"]')!.querySelectorAll('input:not([aria-hidden]), select')];
    expect(inputs).toHaveLength(9);
    for (const el of inputs) {
      expect(el.className).toContain('min-h-[44px]');
      expect(el.className).toContain('border-stone-450');
      expect(el.className).toContain('min-w-0');
    }
  });

  it('W9: mã chỉ có ký tự vô hình giữ nút Tạo mã giảm giá khoá', async () => {
    const { container } = await openCoupons();
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!;
    for (const junk of ['\u200b\u200b\u200b', '\ufeff\u2060\u200b']) {
      typeInto(container.querySelector('input[placeholder^="Mã"]'), junk);
      expect(create.disabled, JSON.stringify(junk)).toBe(true);
    }
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'WELCOME30');
    expect(create.disabled).toBe(false);
  });

  it('P-T1-513: ô tiền của mã giảm giá đọc dấu chấm VN là ngăn nhóm ("59.000" = 59000, không phải 59)', async () => {
    const { container } = await openCoupons();
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!;
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'GIAM50K');
    selectValue(container.querySelector('select[aria-label="Loại mã giảm giá"]') as HTMLSelectElement, 'AMOUNT');
    typeInto(container.querySelector('input[placeholder="Giá trị"]'), '50.000');
    typeInto(container.querySelector('input[placeholder="Đơn tối thiểu (đ)"]'), '59.000');
    typeInto(container.querySelector('input[placeholder="Giảm tối đa (đ)"]'), '1.000.000');
    mocks.createCoupon.mockResolvedValueOnce({});
    act(() => create.click());
    await flush();
    expect(mocks.createCoupon).toHaveBeenCalledWith(expect.objectContaining({ value: 50000, minOrder: 59000, maxDiscount: 1000000 }));
  });

  it('P-T1-513: số tiền có phần thập phân ("59.5") không được gửi thành 59 hay 59,5', async () => {
    const { container } = await openCoupons();
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!;
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'GIAM50K');
    typeInto(container.querySelector('input[placeholder="Đơn tối thiểu (đ)"]'), '59.5');
    mocks.createCoupon.mockResolvedValueOnce({});
    act(() => create.click());
    await flush();
    expect(mocks.createCoupon).not.toHaveBeenCalled();
    expect(create.disabled).toBe(true);
    expect(container.textContent).toContain('Nhập số tiền hợp lệ');
  });

  it('C-T-MONEY-INPUT-2: % giảm ngoài 1..100 hoặc không nguyên khoá nút kèm câu riêng; Giá trị trống khoá, Freeship không cần giá trị', async () => {
    const { container } = await openCoupons();
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!;
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'GIAM30');
    const value = container.querySelector('input[placeholder="Giá trị"]');
    for (const bad of ['150', '0', '12.5']) {
      typeInto(value, bad);
      expect(create.disabled, bad).toBe(true);
      expect(container.textContent, bad).toContain('Nhập % nguyên từ 1 đến 100.');
    }
    typeInto(value, '');
    expect(create.disabled).toBe(true);
    expect(container.textContent).not.toContain('Nhập % nguyên từ 1 đến 100.');
    typeInto(value, '30');
    expect(create.disabled).toBe(false);
    selectValue(container.querySelector('select[aria-label="Loại mã giảm giá"]') as HTMLSelectElement, 'FREESHIP');
    typeInto(value, '');
    expect(create.disabled).toBe(false);
    mocks.createCoupon.mockResolvedValueOnce({});
    act(() => create.click());
    await flush();
    expect(mocks.createCoupon).toHaveBeenCalledWith(expect.objectContaining({ type: 'FREESHIP', value: 0 }));
  });

  it('Tạo voucher khoá tới khi có mã, gửi đúng dữ liệu; thành công báo success, lỗi báo danger', async () => {
    const { container, page } = await openCoupons();
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!;
    expect(create.disabled).toBe(true);
    expect(create.className).toContain('bg-forest-600');
    expect(create.className).toContain('min-h-[44px]');
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'WELCOME30');
    expect(create.disabled).toBe(false);

    mocks.createCoupon.mockResolvedValueOnce({});
    act(() => create.click());
    await flush();
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'WELCOME30', type: 'PERCENT', value: 10, perUserLimit: 1, scope: 'PUBLIC' }),
    );
    expect(drawer(), 'tạo xong thì ngăn đóng').toBeNull();
    const ok = [...page.querySelectorAll('p')].find((p) => p.textContent === 'Đã tạo mã giảm giá!')!;
    expect(ok.className).toContain('text-success-fg');

    click(btn(page, 'Tạo mã'));
    await flush();
    const again = drawer()!;
    typeInto(again.querySelector('input[placeholder^="Mã"]'), 'WELCOME30');
    mocks.createCoupon.mockRejectedValueOnce(new Error('Mã đã tồn tại'));
    click(btn(again, 'Tạo mã giảm giá'));
    await flush();
    const bad = [...again.querySelectorAll('p')].find((p) => p.textContent === 'Mã đã tồn tại')!;
    expect(bad.className).toContain('text-danger-fg');
  });

  it('Tạo voucher khoá khi ô ngày đang gõ dở, không tạo mã với ngày cũ hay hạn mặc định', async () => {
    const { container } = await openCoupons();
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'HETHAN');
    const end = container.querySelector<HTMLInputElement>('input[aria-label="Mã giảm giá hết hạn ngày"]')!;
    typeInto(end, '31/12/2028');
    await flush();
    typeInto(end, '15/12/202');
    await flush();
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!;
    expect(create.disabled).toBe(true);
    act(() => create.click());
    await flush();
    expect(mocks.createCoupon).not.toHaveBeenCalled();
    typeInto(end, '15/12/2028');
    await flush();
    expect(create.disabled).toBe(false);
  });

  it('Tạo voucher khoá khi Hết hạn sớm hơn Bắt đầu, mở lại khi sửa đúng thứ tự', async () => {
    const { container } = await openCoupons();
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'NGUOC');
    typeInto(container.querySelector('input[aria-label="Mã giảm giá bắt đầu từ ngày"]'), '20/11/2028');
    typeInto(container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]'), '10/11/2028');
    await flush();
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!;
    expect(create.disabled).toBe(true);
    act(() => create.click());
    await flush();
    expect(mocks.createCoupon).not.toHaveBeenCalled();
    typeInto(container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]'), '25/11/2028');
    await flush();
    expect(create.disabled).toBe(false);
  });

  it('Tạo voucher gửi mốc đầu/cuối ngày theo giờ VN, không theo múi giờ máy admin', async () => {
    const { container } = await openCoupons();
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'GIOVN');
    typeInto(container.querySelector('input[aria-label="Mã giảm giá bắt đầu từ ngày"]'), '01/11/2028');
    typeInto(container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]'), '30/11/2028');
    await flush();
    mocks.createCoupon.mockResolvedValueOnce({});
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!.click());
    await flush();
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      expect.objectContaining({ startAt: '2028-10-31T17:00:00.000Z', endAt: '2028-11-30T16:59:59.000Z' }),
    );
  });

  it('ADMINOPS-7: ô Mã tự đổi chữ HOA và bỏ khoảng trắng (khách luôn gửi mã dạng HOA)', async () => {
    const { container } = await openCoupons();
    const codeInput = container.querySelector<HTMLInputElement>('input[placeholder^="Mã"]')!;
    typeInto(codeInput, ' summer 10 ');
    expect(codeInput.value).toBe('SUMMER10');
    mocks.createCoupon.mockResolvedValueOnce({});
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá')!.click());
    await flush();
    expect(mocks.createCoupon).toHaveBeenCalledWith(expect.objectContaining({ code: 'SUMMER10' }));
  });
});

const btn = (root: ParentNode, label: RegExp | string) =>
  [...root.querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''),
  ) as HTMLButtonElement;
/** Ngăn bên đang mở (vẽ thẳng vào body, ngoài container của màn). */
const drawer = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const para = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('p, span')].find((p) => p.textContent === text) as HTMLElement;
/** Bấm nút Thêm ở đầu tab danh sách; form nằm trong ngăn bên, vẽ qua portal nên không ở trong container. */
const openCreateDrawer = (container: HTMLElement, action: string) => {
  click(btn(container, action));
  return document.querySelector<HTMLElement>('[role="dialog"]')!;
};

describe('admin/page — tab Nhãn hàng', () => {
  const BRAND = {
    id: 'b1',
    slug: 'dua-ben-tre',
    name: 'Dừa Bến Tre',
    tagline: 'Ngọt thanh',
    logoUrl: null,
    coverUrl: null,
    story: null,
    origin: 'Bến Tre',
    certifications: [{ code: 'ORG', label: 'Hữu cơ', proofUrl: 'https://p.test/x', verified: true }],
    isVerified: true,
    isPublished: false,
    followerCount: 5,
  };
  const openBrands = async () => {
    window.history.replaceState(null, '', '/admin?tab=brands');
    return mount();
  };
  const openRow = async (container: HTMLElement) => {
    click(btn(container, 'Quản lý'));
    await flush();
  };

  it('form tạo nhãn: ô nhập/nút cao 44px, khoá tới khi có tên, gửi đúng dữ liệu', async () => {
    const { container } = await openBrands();
    const drawer = openCreateDrawer(container, 'Thêm nhãn');
    const create = btn(drawer, 'Thêm nhãn');
    expect(create.disabled).toBe(true);
    expect(create.className).toContain('bg-forest-600');
    expect(create.className).toContain('min-h-[44px]');
    const name = drawer.querySelector('input[placeholder^="Tên nhãn"]')!;
    const tagline = drawer.querySelector('input[placeholder="Tagline"]')!;
    for (const el of [name, tagline]) {
      expect(el.className).toContain('min-h-[44px]');
      expect(el.className).toContain('border-stone-450');
    }
    typeInto(name, '  Dừa Bến Tre ');
    expect(create.disabled).toBe(false);
    mocks.createBrand.mockResolvedValueOnce({});
    click(create);
    await flush();
    expect(mocks.createBrand).toHaveBeenCalledWith({ name: 'Dừa Bến Tre', tagline: undefined });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('Đã thêm nhãn Dừa Bến Tre.');
  });

  it('mở Quản lý nhãn: chữ nhìn thấy bằng tiếng Việt, không còn "verified", "Proof URL", "(publish)"', async () => {
    mocks.brands = [{ ...BRAND, isPublished: false }];
    const { container } = await openBrands();
    await openRow(container);
    expect(btn(container, 'Đăng')).toBeTruthy();
    expect(container.querySelector('input[placeholder="Link minh chứng"]')).not.toBeNull();
    expect([...container.querySelectorAll('label')].some((l) => l.textContent?.trim() === 'Đã xác minh')).toBe(true);
    expect(container.textContent).not.toMatch(/\bverified\b|Proof URL|\(publish\)/);
  });

  it('hàng nhãn: số người theo dõi từ 1.000 trở lên có dấu chấm ngăn nghìn', async () => {
    mocks.brands = [{ ...BRAND, followerCount: 1234 }];
    const { container } = await openBrands();
    expect(container.textContent).toContain('/dua-ben-tre · 1.234 theo dõi');
  });

  it('hàng nhãn: Chính hãng có biểu tượng thay dấu chữ và tông success, Nháp tông trung tính', async () => {
    mocks.brands = [BRAND];
    const { container } = await openBrands();
    const verified = [...container.querySelectorAll('span')].find((e) => e.textContent?.includes('Chính hãng'))!;
    expect(verified.querySelector('svg')).not.toBeNull();
    expect(verified.textContent).not.toContain('✓');
    expect(verified.className).toContain('text-success-fg');
    const draft = para(container, 'Nháp');
    expect(draft.className).toContain('bg-stone-100');
    expect(container.textContent).toContain('/dua-ben-tre · 5 theo dõi');
    const manage = btn(container, 'Quản lý');
    expect(manage.className).toContain('min-h-[44px]');
    expect(manage.className).toContain('text-forest-700');
  });

  it('mở Quản lý: nút nghiệp vụ gọi đúng API, gán chủ nhãn khoá tới khi chọn người', async () => {
    mocks.brands = [BRAND];
    mocks.brandProducts = [{ id: 'p1', name: 'Dừa sáp', slug: 'dua-sap', thumbnail: null, brand: 'Dừa Bến Tre', isActive: true }];
    const { container } = await openBrands();
    await openRow(container);
    expect(btn(container, 'Thu gọn')).toBeTruthy();

    const publish = btn(container, 'Đăng');
    expect(publish.className).toContain('min-h-[44px]');
    mocks.updateBrand.mockResolvedValue({});
    click(publish);
    await flush();
    expect(mocks.updateBrand).toHaveBeenCalledWith('b1', { isPublished: true });

    const verify = btn(container, /Bỏ chính hãng/);
    mocks.verifyBrand.mockResolvedValue({});
    click(verify);
    await flush();
    expect(mocks.verifyBrand).toHaveBeenCalledWith('b1', false);

    const link = btn(container, 'Gán SP theo tên nhãn');
    expect(link.className).toContain('border-stone-450');
    expect(link.className).toContain('min-h-[44px]');

    const assign = btn(container, 'Gán chủ nhãn');
    expect(assign.disabled).toBe(true);
    expect(assign.className).toContain('min-h-[44px]');
    expect(assign.className).toContain('border-stone-450');

    const detach = btn(container, 'Gỡ');
    expect(detach.className).toContain('text-danger-fg');
    expect(detach.className).toContain('min-h-[44px]');
    mocks.detachBrandProducts.mockResolvedValue({});
    click(detach);
    await flush();
    expect(mocks.detachBrandProducts).not.toHaveBeenCalled();
    await answerDialog(true);
    expect(mocks.detachBrandProducts).toHaveBeenCalledWith('b1', ['p1']);
  });

  it('nút Cấp chính hãng dùng biểu tượng, nhãn nút khi chưa xác minh vẫn đọc là "Cấp chính hãng"', async () => {
    mocks.brands = [{ ...BRAND, isVerified: false }];
    const { container } = await openBrands();
    await openRow(container);
    const grant = btn(container, /^Cấp\s+chính hãng$/);
    expect(grant.querySelector('svg')).not.toBeNull();
    expect(grant.textContent).not.toContain('✓');
    mocks.verifyBrand.mockResolvedValue({});
    click(grant);
    await flush();
    expect(mocks.verifyBrand).toHaveBeenCalledWith('b1', true);
  });

  it('khuyến mãi: thêm khoá tới khi có tiêu đề, xoá gọi đúng API, ô nhập cao 44px', async () => {
    mocks.brands = [BRAND];
    mocks.promotions = [{ id: 'pm1', title: 'MUA 2 TẶNG 1', subtitle: 'Hè', startAt: '', endAt: '', isActive: true }];
    const { container } = await openBrands();
    await openRow(container);
    expect(container.textContent).toContain('MUA 2 TẶNG 1 · Hè');
    const add = btn(container, 'Thêm KM');
    expect(add.disabled).toBe(true);
    expect(add.className).toContain('bg-forest-600');
    const title = container.querySelector('input[placeholder^="Tiêu đề (MUA"]')!;
    expect(title.className).toContain('min-h-[44px]');
    const dates = container.querySelectorAll('input[placeholder="dd/mm/yyyy"]');
    expect(dates.length).toBeGreaterThan(0);
    for (const d of dates) expect(d.className).toContain('min-h-[44px]');
    typeInto(title, 'Freeship');
    expect(add.disabled).toBe(false);
    mocks.createPromotion.mockResolvedValue({});
    click(add);
    await flush();
    expect(mocks.createPromotion).toHaveBeenCalledWith('b1', expect.objectContaining({ title: 'Freeship', subtitle: undefined }));

    const row = [...container.querySelectorAll('span')].find((e) => e.textContent === 'MUA 2 TẶNG 1 · Hè')!.parentElement!;
    const del = btn(row, 'Xoá');
    expect(del.className).toContain('text-danger-fg');
    mocks.deletePromotion.mockResolvedValue({});
    click(del);
    await flush();
    expect(mocks.deletePromotion).not.toHaveBeenCalled();
    await answerDialog(true);
    expect(mocks.deletePromotion).toHaveBeenCalledWith('pm1');
  });

  it('thông tin nhãn: lưu gửi đúng dữ liệu, thông báo thành công dùng biểu tượng + success, lỗi báo danger', async () => {
    mocks.brands = [BRAND];
    const { container } = await openBrands();
    await openRow(container);
    const panel = btn(container, 'Lưu thông tin').parentElement!.parentElement!;
    expect(panel.className).toContain('bg-stone-50');
    const tagline = panel.querySelector('input[placeholder="Tagline"]') as HTMLInputElement;
    expect(tagline.className).toContain('min-h-[44px]');
    typeInto(tagline, 'Ngọt đậm');
    mocks.updateBrand.mockResolvedValueOnce({});
    click(btn(container, 'Lưu thông tin'));
    await flush();
    expect(mocks.updateBrand).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({
        tagline: 'Ngọt đậm',
        certifications: [{ code: 'ORG', label: 'Hữu cơ', proofUrl: 'https://p.test/x', verified: true }],
      }),
    );
    const ok = [...container.querySelectorAll('span')].find((e) => e.textContent?.startsWith('Đã lưu'))!;
    expect(ok.className).toContain('text-success-fg');
    expect(ok.querySelector('svg')).not.toBeNull();
    expect(ok.textContent).not.toContain('✓');

    mocks.updateBrand.mockRejectedValueOnce(new Error('Slug trùng'));
    click(btn(container, 'Lưu thông tin'));
    await flush();
    expect(para(container, 'Slug trùng').className).toContain('text-danger-fg');
  });

  it('chứng nhận: dòng nhập cao 44px, Xoá/Thêm chứng nhận là nút chữ 44px', async () => {
    mocks.brands = [BRAND];
    const { container } = await openBrands();
    await openRow(container);
    const code = container.querySelector('input[placeholder="Mã (ORG)"]')!;
    expect(code.className).toContain('min-h-[44px]');
    const add = btn(container, '+ Thêm chứng nhận');
    expect(add.className).toContain('text-forest-700');
    expect(add.className).toContain('min-h-[44px]');
    const checkbox = container.querySelector('input[type="checkbox"]')!;
    expect(checkbox.className).toContain('accent-forest-600');
    expect(checkbox.closest('label')!.className).toContain('min-h-[44px]');
  });

  it('chương trình đại lý: tiêu đề dùng biểu tượng thay emoji, thêm/xoá gọi đúng API', async () => {
    mocks.rewards = [
      { id: 'r1', brandId: null, type: 'TOUR', title: 'Tour Phú Quốc', description: null, threshold: 50_000_000, period: 'QUARTER', isActive: true },
    ];
    const { container } = await openBrands();
    const section = container.querySelector<HTMLElement>('section[aria-label="Thưởng doanh số đại lý"]')!;
    expect(section.querySelector('h3 svg')).not.toBeNull();
    expect(section.textContent).toContain('Tour · Tour Phú Quốc · mốc 50.000.000');
    expect(section.textContent).toContain('/quý · toàn shop');
    expect(section.querySelector('input, select')).toBeNull();

    const del = btn(section, 'Xoá');
    expect(del.className).toContain('text-danger-fg');
    mocks.deleteDealerReward.mockResolvedValue({});
    click(del);
    await flush();
    expect(mocks.deleteDealerReward).not.toHaveBeenCalled();
    await answerDialog(true);
    expect(mocks.deleteDealerReward).toHaveBeenCalledWith('r1');

    const drawer = openCreateDrawer(section, 'Thêm thưởng');
    const add = btn(drawer, 'Thêm thưởng');
    expect(add.disabled).toBe(true);
    expect(add.className).toContain('bg-forest-600');
    for (const el of drawer.querySelectorAll('input, select')) expect(el.className).toContain('min-h-[44px]');
    typeInto(drawer.querySelector('input[placeholder^="Tiêu đề"]'), 'Tour Đà Lạt');
    mocks.createDealerReward.mockResolvedValue({});
    click(add);
    await flush();
    expect(mocks.createDealerReward).toHaveBeenCalledWith({
      type: 'TOUR',
      title: 'Tour Đà Lạt',
      description: undefined,
      threshold: 50_000_000,
      period: 'QUARTER',
    });
  });

  it('C-T-MONEY-INPUT-2: mốc doanh số trống khoá nút Thêm', async () => {
    mocks.rewards = [];
    const { container } = await openBrands();
    const drawer = openCreateDrawer(container, 'Thêm thưởng');
    typeInto(drawer.querySelector('input[placeholder^="Tiêu đề"]'), 'Quà quý');
    typeInto(drawer.querySelector('input[placeholder="Mốc doanh số"]'), '');
    expect(btn(drawer, 'Thêm thưởng').disabled).toBe(true);
    typeInto(drawer.querySelector('input[placeholder="Mốc doanh số"]'), '1.000.000');
    expect(btn(drawer, 'Thêm thưởng').disabled).toBe(false);
  });

  it('P-T1-513: mốc doanh số gõ "30.000.000" gửi 30000000', async () => {
    mocks.rewards = [];
    const { container } = await openBrands();
    const drawer = openCreateDrawer(container, 'Thêm thưởng');
    typeInto(drawer.querySelector('input[placeholder^="Tiêu đề"]'), 'Quà quý');
    typeInto(drawer.querySelector('input[placeholder="Mốc doanh số"]'), '30.000.000');
    mocks.createDealerReward.mockResolvedValue({});
    click(btn(drawer, 'Thêm thưởng'));
    await flush();
    expect(mocks.createDealerReward).toHaveBeenCalledWith(expect.objectContaining({ threshold: 30_000_000 }));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const again = openCreateDrawer(container, 'Thêm thưởng');
    typeInto(again.querySelector('input[placeholder^="Tiêu đề"]'), 'Quà năm');
    typeInto(again.querySelector('input[placeholder="Mốc doanh số"]'), '30.5');
    expect(btn(again, 'Thêm thưởng').disabled).toBe(true);
  });
});

/** Ô "ngày giờ" của giờ vàng: ô ngày gõ dd/mm/yyyy cùng hai ô chọn giờ, phút. `value` dạng yyyy-mm-ddTHH:mm. */
const setDateTime = (root: ParentNode, label: string, value: string) => {
  const [d, t] = value.split('T') as [string, string];
  const [y, m, day] = d.split('-') as [string, string, string];
  const [hh, mm] = t.split(':') as [string, string];
  typeInto(root.querySelector(`input[aria-label="${label}: ngày"]`), `${day}${m}${y}`);
  selectValue(root.querySelector(`select[aria-label="${label}: giờ"]`), hh);
  selectValue(root.querySelector(`select[aria-label="${label}: phút"]`), mm);
};
const readDateTime = (root: ParentNode, label: string) => {
  const [day, m, y] = (root.querySelector<HTMLInputElement>(`input[aria-label="${label}: ngày"]`)!.value).split('/');
  const hh = root.querySelector<HTMLSelectElement>(`select[aria-label="${label}: giờ"]`)!.value;
  const mm = root.querySelector<HTMLSelectElement>(`select[aria-label="${label}: phút"]`)!.value;
  return `${y}-${m}-${day}T${hh}:${mm}`;
};
const labelledInput = (root: ParentNode, label: string) =>
  [...root.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))?.querySelector('input') as HTMLInputElement;

/** Bấm "Sửa" của một đợt giờ vàng (mặc định đợt đầu danh sách), trả về ngăn sửa đã tải xong sản phẩm. */
async function openSaleDrawer(page: HTMLElement, title = '') {
  const row = [...page.querySelectorAll('[data-flash-sale-row]')].find((x) => x.textContent?.includes(title))!;
  click(btn(row, 'Sửa'));
  await flush();
  return drawer()!;
}
async function openSaleCreate(page: HTMLElement) {
  click(btn(page, 'Tạo đợt'));
  await flush();
  return drawer()!;
}
async function closeDrawer() {
  click(drawer()!.querySelector('button[aria-label="Đóng"]'));
  await flush();
}

describe('admin/page — tab Flash Sale', () => {
  const SALE = {
    id: 's1',
    title: 'Flash Sale cuối tuần',
    startAt: new Date(Date.now() - 864e5).toISOString(),
    endAt: new Date(Date.now() + 864e5).toISOString(),
    isActive: true,
    items: [{ id: 'i1', variationId: 'v1', flashPrice: 99000, quota: 20, soldCount: 3, perUserLimit: 2 }],
  };
  const openSales = async () => {
    window.history.replaceState(null, '', '/admin?tab=flashSales');
    return mount();
  };

  it('W9: tên đợt chỉ có ký tự vô hình giữ nút Tạo đợt khoá dù đã đủ hai mốc giờ', async () => {
    const container = await openSaleCreate((await openSales()).container);
    const create = btn(container, 'Tạo đợt giờ vàng');
    setDateTime(container, 'Giờ vàng bắt đầu lúc', '2026-10-20T08:00');
    setDateTime(container, 'Giờ vàng kết thúc lúc', '2026-10-21T08:00');
    for (const junk of ['\u200b\u200b\u200b', '\ufeff\u2060']) {
      typeInto(labelledInput(container, 'Tên đợt'), junk);
      expect(create.disabled, JSON.stringify(junk)).toBe(true);
    }
    typeInto(labelledInput(container, 'Tên đợt'), 'Đợt mới');
    expect(create.disabled).toBe(false);
  });

  it('W13: giờ kết thúc không sau giờ bắt đầu thì báo ngay trên form tạo đợt, giữ nút Tạo đợt khoá và không gửi gì', async () => {
    const container = await openSaleCreate((await openSales()).container);
    const create = btn(container, 'Tạo đợt giờ vàng');
    const alertText = () => container.querySelector('[aria-live="polite"]')?.textContent ?? '';
    typeInto(labelledInput(container, 'Tên đợt'), 'Đợt mới');
    setDateTime(container, 'Giờ vàng bắt đầu lúc', '2026-10-20T08:00');
    setDateTime(container, 'Giờ vàng kết thúc lúc', '2026-10-20T08:00');
    expect(alertText()).toContain('Giờ kết thúc phải sau giờ bắt đầu');
    expect(container.querySelector('[aria-live="polite"]')?.getAttribute('role'), 'câu báo hiện khi vừa gõ ngày chưa chọn giờ: không bật như cảnh báo khẩn').toBeNull();
    expect(create.disabled).toBe(true);
    setDateTime(container, 'Giờ vàng kết thúc lúc', '2026-10-19T23:45');
    expect(alertText()).toContain('Giờ kết thúc phải sau giờ bắt đầu');
    expect(create.disabled).toBe(true);
    click(create);
    await flush();
    expect(mocks.createFlashSale).not.toHaveBeenCalled();
    setDateTime(container, 'Giờ vàng kết thúc lúc', '2026-10-20T09:00');
    expect(alertText()).toBe('');
    expect(create.disabled).toBe(false);
  });

  it('W13: ô sửa đợt cũng báo và khoá nút Lưu thay đổi khi giờ kết thúc không sau giờ bắt đầu', async () => {
    mocks.flashSales = [{ ...SALE, startAt: new Date(Date.now() + 2 * 864e5).toISOString(), endAt: new Date(Date.now() + 3 * 864e5).toISOString() }];
    const container = await openSaleDrawer((await openSales()).container);
    const save = btn(container, 'Lưu thay đổi');
    const alertText = () => container.querySelector('[aria-live="polite"]')?.textContent ?? '';
    typeInto(labelledInput(container, 'Tên đợt (sửa)'), 'Đợt đã đổi tên');
    expect(save.disabled).toBe(false);
    expect(alertText()).toBe('');
    const start = readDateTime(container, 'Giờ vàng bắt đầu lúc (sửa)');
    setDateTime(container, 'Giờ vàng kết thúc lúc (sửa)', start);
    expect(alertText()).toContain('Giờ kết thúc phải sau giờ bắt đầu');
    expect(save.disabled).toBe(true);
  });

  it('form tạo đợt: ô nhập/nút 44px, khoá tới khi đủ tên + 2 mốc giờ, gửi mốc giờ ISO; báo success/danger', async () => {
    const { container: page } = await openSales();
    const container = await openSaleCreate(page);
    const inputs = [...container.querySelectorAll('input:not([type="date"])')];
    const selects = [...container.querySelectorAll('select')].filter((el) => el.getAttribute('aria-label')?.startsWith('Giờ vàng'));
    expect(inputs).toHaveLength(3);
    expect(selects).toHaveLength(4);
    for (const el of [...inputs, ...selects]) {
      expect(el.className).toContain('min-h-[44px]');
      expect(el.className).toContain('border-stone-450');
    }
    expect(labelledInput(container, 'Tên đợt')).toBe(inputs[0]);
    expect(labelledInput(container, 'Bắt đầu lúc')).toBe(inputs[1]);
    expect(labelledInput(container, 'Kết thúc lúc')).toBe(inputs[2]);
    const create = btn(container, 'Tạo đợt giờ vàng');
    expect(create.className).toContain('bg-forest-600');
    expect(create.disabled).toBe(true);
    typeInto(inputs[0]!, 'Đợt mới');
    setDateTime(container, 'Giờ vàng bắt đầu lúc', '2026-10-20T08:00');
    expect(create.disabled).toBe(true);
    setDateTime(container, 'Giờ vàng kết thúc lúc', '2026-10-21T08:00');
    expect(create.disabled).toBe(false);

    mocks.createFlashSale.mockResolvedValueOnce({});
    click(create);
    await flush();
    expect(mocks.createFlashSale).toHaveBeenCalledWith({
      title: 'Đợt mới',
      startAt: '2026-10-20T01:00:00.000Z',
      endAt: '2026-10-21T01:00:00.000Z',
    });
    expect(drawer(), 'tạo xong thì ngăn đóng').toBeNull();
    expect(para(page, 'Đã tạo đợt giờ vàng!').className).toContain('text-success-fg');

    const again = await openSaleCreate(page);
    typeInto(labelledInput(again, 'Tên đợt'), 'Đợt hai');
    setDateTime(again, 'Giờ vàng bắt đầu lúc', '2026-10-20T08:00');
    setDateTime(again, 'Giờ vàng kết thúc lúc', '2026-10-21T08:00');
    mocks.createFlashSale.mockRejectedValueOnce(new Error('Trùng khung giờ'));
    click(btn(again, 'Tạo đợt giờ vàng'));
    await flush();
    expect(para(again, 'Trùng khung giờ').className).toContain('text-danger-fg');
  });

  it('hàng đợt: huy hiệu bật/tắt theo tông success/trung tính, nút Tắt gọi đúng API, cao 44px', async () => {
    mocks.flashSales = [SALE, { ...SALE, id: 's2', title: 'Đợt tạm tắt', isActive: false, items: [] }];
    const { container } = await openSales();
    const on = para(container, 'Đang chạy');
    expect(on.className).toContain('bg-success-bg');
    click(btn(container, 'Tất cả'));
    await flush();
    const off = para(container, 'Đang tắt');
    expect(off.className).toContain('bg-warning-bg');
    const toggle = btn(await openSaleDrawer(container, SALE.title), 'Tắt');
    expect(toggle.className).toContain('min-h-[44px]');
    expect(toggle.className).toContain('border-stone-450');
    mocks.updateFlashSale.mockResolvedValue({});
    click(toggle);
    await flush();
    await answerDialog(true);
    expect(mocks.updateFlashSale).toHaveBeenCalledWith('s1', { isActive: false });
    await closeDrawer();
    expect(container.textContent).toContain('0 sản phẩm');
    const off2 = await openSaleDrawer(container, 'Đợt tạm tắt');
    expect(btn(off2, 'Bật')).toBeTruthy();
    expect(off2.textContent).toContain('Sản phẩm trong đợt (0)');
    expect(off2.textContent).toContain('Chưa có sản phẩm nào trong đợt này.');
  });

  it('tab Giờ vàng có nút tạo khung mặc định và ô Thứ tự cho từng món (Q14), nút Lưu khoá khi chưa đổi', async () => {
    mocks.flashSales = [SALE];
    const { container: page } = await openSales();
    expect(btn(await openSaleCreate(page), 'Tạo khung giờ 2 ngày tới').disabled).toBe(false);
    await closeDrawer();
    const container = await openSaleDrawer(page);
    const order = container.querySelector<HTMLInputElement>('input[aria-label^="Thứ tự của"]');
    expect(order?.value).toBe('0');
    expect(order?.className).toContain('min-h-[44px]');
    expect((container.querySelector('button[aria-label^="Lưu thứ tự của"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('sản phẩm trong đợt: dòng ngắt chữ được, Xoá là nút chữ danger 44px, thêm SP khoá tới khi chọn biến thể', async () => {
    mocks.flashSales = [SALE];
    const container = await openSaleDrawer((await openSales()).container);
    expect(container.textContent).toContain('đã bán 3/20 · giới hạn 2/khách');
    const del = btn(container, 'Xoá');
    expect(del.className).toContain('text-danger-fg');
    expect(del.className).toContain('min-h-[44px]');
    mocks.deleteFlashSaleItem.mockResolvedValue({});
    click(del);
    await flush();
    expect(mocks.deleteFlashSaleItem).not.toHaveBeenCalled();
    await answerDialog(true);
    expect(mocks.deleteFlashSaleItem).toHaveBeenCalledWith('i1');

    const add = btn(container, 'Thêm SP');
    expect(add.disabled).toBe(true);
    expect(add.className).toContain('bg-forest-600');
    for (const label of ['Giá flash (đ)', 'Số lượng bán', 'Giới hạn mỗi khách']) {
      const el = labelledInput(container, label);
      expect(el.className).toContain('min-h-[44px]');
      expect(el.className).toContain('min-w-0');
    }
    const hint = para(container, 'Gõ tên sản phẩm (không cần dấu) hoặc SKU rồi chọn đúng biến thể.');
    expect(hint.className).toContain('text-stone-500');
  });
});

describe('admin/page — tab Flash Sale: giờ Việt Nam khi tạo và sửa (QTUI-05)', () => {
  // Máy admin ở UTC-5: mã tính theo giờ máy sẽ lưu 08:00 thành 13:00Z, nên test đỏ cả khi máy chạy test đã ở giờ VN.
  const realTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  });
  // Nút "Sửa đợt" chỉ có khi đợt chưa bắt đầu: ghim đồng hồ trước 20/10/2026 để đợt cố định 20/12 và đợt mới 20/10 luôn ở tương lai.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-15T03:00:00.000Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it('tạo đợt: 08:00 trong ô là 08:00 giờ Việt Nam (01:00Z) dù máy admin đặt múi giờ nào; ô sửa đọc lại đúng giờ VN', async () => {
    const startAt = '2026-12-20T01:00:00.000Z';
    mocks.flashSales = [{ id: 'z1', title: 'Đợt VN', startAt, endAt: '2026-12-21T01:00:00.000Z', isActive: true, items: [] }];
    window.history.replaceState(null, '', '/admin?tab=flashSales');
    const { container: page } = await mount();
    const create = await openSaleCreate(page);
    setDateTime(create, 'Giờ vàng bắt đầu lúc', '2026-10-20T08:00');
    setDateTime(create, 'Giờ vàng kết thúc lúc', '2026-10-21T08:00');
    typeInto(labelledInput(create, 'Tên đợt'), 'Đợt mới');
    mocks.createFlashSale.mockResolvedValueOnce({});
    click(btn(create, 'Tạo đợt giờ vàng'));
    await flush();
    expect(mocks.createFlashSale).toHaveBeenCalledWith({ title: 'Đợt mới', startAt: '2026-10-20T01:00:00.000Z', endAt: '2026-10-21T01:00:00.000Z' });
    const edit = await openSaleDrawer(page);
    expect(readDateTime(edit, 'Giờ vàng bắt đầu lúc (sửa)')).toBe('2026-12-20T08:00');
    expect(readDateTime(edit, 'Giờ vàng kết thúc lúc (sửa)')).toBe('2026-12-21T08:00');
  });
});

describe('admin/page — tab Flash Sale: trạng thái theo thời gian (QTUI-04)', () => {
  const mk = (id: string, title: string, startOffsetH: number, endOffsetH: number, over: Record<string, unknown> = {}) => ({
    id,
    title,
    startAt: new Date(Date.now() + startOffsetH * 3600e3).toISOString(),
    endAt: new Date(Date.now() + endOffsetH * 3600e3).toISOString(),
    isActive: true,
    items: [],
    ...over,
  });
  const openSales = async () => {
    window.history.replaceState(null, '', '/admin?tab=flashSales');
    return mount();
  };

  it('nhãn theo giờ; mặc định ẩn đợt đã kết thúc, chip "Đã kết thúc" mới hiện, đợt đã kết thúc không còn form thêm món', async () => {
    mocks.flashSales = [
      mk('a', 'Đợt chạy', -1, 1),
      mk('b', 'Đợt sắp', 5, 8),
      mk('c', 'Đợt tắt', 2, 4, { isActive: false }),
      mk('d', 'Đợt xong', -30, -24),
    ];
    const { container } = await openSales();
    const text = () => container.textContent ?? '';
    expect(text()).toContain('Đợt chạy');
    expect(text()).toContain('Đợt sắp');
    expect(text()).toContain('Đợt tắt');
    expect(text()).not.toContain('Đợt xong');
    expect(para(container, 'Đang chạy')).toBeTruthy();
    expect(para(container, 'Sắp chạy')).toBeTruthy();
    expect(para(container, 'Đang tắt')).toBeTruthy();
    expect(container.querySelectorAll('button[aria-pressed="true"]')[0]?.textContent).toBe('Chưa kết thúc');
    for (const title of ['Đợt chạy', 'Đợt sắp', 'Đợt tắt']) {
      expect(btn(await openSaleDrawer(container, title), 'Thêm SP'), title).toBeTruthy();
      await closeDrawer();
    }

    click(btn(container, 'Đã kết thúc'));
    await flush();
    expect(text()).toContain('Đợt xong');
    expect(text()).not.toContain('Đợt chạy');
    expect(para(container, 'Đã kết thúc').className).toContain('bg-stone-100');
    const ended = await openSaleDrawer(container, 'Đợt xong');
    expect(ended.textContent).toContain('Đợt đã kết thúc, không thêm sản phẩm được nữa.');
    expect(btn(ended, 'Thêm SP')).toBeFalsy();
  });

  it('nhiều đợt: API trả 20 đợt đầu, "Tải thêm" gửi con trỏ của trang trước; không tải item cho tới khi mở đợt (L4-06)', async () => {
    mocks.flashSales = Array.from({ length: 25 }, (_, i) => mk(`s${i}`, `Đợt số ${i}`, 10 + i, 12 + i));
    const { container } = await openSales();
    expect(container.querySelectorAll('[data-flash-sale-row]')).toHaveLength(20);
    expect(mocks.flashSalePageCalls).toEqual([{ status: 'open', cursor: undefined, take: 20 }]);
    expect(mocks.flashSaleDetailCalls).toEqual([]);
    click(btn(container, 'Tải thêm'));
    await flush();
    expect(container.querySelectorAll('[data-flash-sale-row]')).toHaveLength(25);
    expect(mocks.flashSalePageCalls[1]).toMatchObject({ status: 'open', cursor: 's19' });
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Tải thêm')).toBe(false);
  });

  it('chip trạng thái gửi status lên API, mở một đợt mới tải item của đợt đó', async () => {
    mocks.flashSales = [mk('a', 'Đợt chạy', -1, 1, { items: [{ id: 'i1', variationId: 'v1', flashPrice: 1000, quota: 5, soldCount: 0, perUserLimit: 1 }] }), mk('d', 'Đợt xong', -30, -24)];
    const { container } = await openSales();
    click(btn(container, 'Đã kết thúc'));
    await flush();
    click(btn(container, 'Tất cả'));
    await flush();
    expect(mocks.flashSalePageCalls.map((c) => (c as { status: string }).status)).toEqual(['open', 'ended', 'all']);
    expect(mocks.flashSaleDetailCalls).toEqual([]);
    const edit = await openSaleDrawer(container, 'Đợt chạy');
    expect(mocks.flashSaleDetailCalls).toEqual(['a']);
    expect(edit.textContent).toContain('đã bán 0/5');
  });
});

describe('admin/page — tab Flash Sale: nhập liệu rõ ràng, sửa và xoá đợt (R2-ENGAGE-13)', () => {
  const upcoming = (over: Record<string, unknown> = {}) => ({
    id: 's9',
    title: 'Đợt sắp tới',
    startAt: new Date(Date.now() + 3 * 864e5).toISOString(),
    endAt: new Date(Date.now() + 4 * 864e5).toISOString(),
    isActive: true,
    items: [],
    ...over,
  });
  const openSales = async () => {
    window.history.replaceState(null, '', '/admin?tab=flashSales');
    return mount();
  };
  const localInput = isoToVnLocal;
  /** `container` là ngăn sửa của đợt đầu danh sách. */
  const openSalesWithItems = async () => ({ container: await openSaleDrawer((await openSales()).container) });
  const pickVariation = async (container: HTMLElement) => {
    mocks.productSearch = [
      { id: 'p1', name: 'Nước rửa chén', brand: 'Tubu', isActive: true, variations: [{ id: 'v1', name: 'Chai 500ml', sku: 'NRC-500', price: 80_000, stock: 50, isActive: true }] },
    ];
    typeInto(container.querySelector('input[type="search"]:not([aria-label="Tìm mục quản trị"])'), 'nuoc');
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    await flush();
    click(container.querySelector('[role="option"]'));
  };

  it('ô thêm sản phẩm có nhãn Giá flash / Số lượng bán / Giới hạn mỗi khách và bắt đầu RỖNG, không phải 0', async () => {
    mocks.flashSales = [upcoming()];
    const { container } = await openSalesWithItems();
    for (const label of ['Giá flash (đ)', 'Số lượng bán', 'Giới hạn mỗi khách']) {
      const el = labelledInput(container, label);
      expect(el, label).toBeTruthy();
      expect(el.value).toBe('');
    }
  });

  it('Thêm SP khoá tới khi chọn biến thể và nhập giá flash + quota > 0; gửi đúng số, giới hạn bỏ trống = mặc định', async () => {
    mocks.flashSales = [upcoming()];
    const { container } = await openSalesWithItems();
    const add = btn(container, 'Thêm SP');
    await pickVariation(container);
    expect(add.disabled).toBe(true);
    typeInto(labelledInput(container, 'Giá flash (đ)'), '59000');
    expect(add.disabled).toBe(true);
    typeInto(labelledInput(container, 'Số lượng bán'), '20');
    expect(add.disabled).toBe(false);
    mocks.addFlashSaleItem.mockResolvedValue({});
    click(add);
    await flush();
    expect(mocks.addFlashSaleItem).toHaveBeenCalledWith('s9', { variationId: 'v1', flashPrice: 59000, quota: 20, perUserLimit: undefined });
    expect(labelledInput(container, 'Giá flash (đ)').value).toBe('');
    expect(labelledInput(container, 'Số lượng bán').value).toBe('');
  });

  it('P-T1-513: giá flash gõ "59.000" gửi 59000 (không phải 59)', async () => {
    mocks.flashSales = [upcoming()];
    const { container } = await openSalesWithItems();
    const add = btn(container, 'Thêm SP');
    await pickVariation(container);
    typeInto(labelledInput(container, 'Giá flash (đ)'), '59.000');
    typeInto(labelledInput(container, 'Số lượng bán'), '20');
    mocks.addFlashSaleItem.mockResolvedValue({});
    click(add);
    await flush();
    expect(mocks.addFlashSaleItem).toHaveBeenCalledWith('s9', { variationId: 'v1', flashPrice: 59000, quota: 20, perUserLimit: undefined });
  });

  it('P-T1-513: giá flash "59.5" khoá nút Thêm SP (không gửi giá lệch)', async () => {
    mocks.flashSales = [upcoming()];
    const { container } = await openSalesWithItems();
    const add = btn(container, 'Thêm SP');
    await pickVariation(container);
    typeInto(labelledInput(container, 'Giá flash (đ)'), '59.5');
    typeInto(labelledInput(container, 'Số lượng bán'), '20');
    expect(add.disabled).toBe(true);
  });

  it('Sửa đợt: điền sẵn tên + giờ, chỉ gửi trường đã đổi (sửa tên không đụng tới giờ)', async () => {
    const sale = upcoming();
    mocks.flashSales = [sale];
    const { container } = await openSalesWithItems();
    const title = labelledInput(container, 'Tên đợt (sửa)');
    expect(title.value).toBe('Đợt sắp tới');
    expect(readDateTime(container, 'Giờ vàng bắt đầu lúc (sửa)')).toBe(localInput(sale.startAt));
    expect(readDateTime(container, 'Giờ vàng kết thúc lúc (sửa)')).toBe(localInput(sale.endAt));
    expect(btn(container, 'Lưu thay đổi').disabled).toBe(true);
    typeInto(title, 'Đợt sắp tới (đã sửa)');
    mocks.updateFlashSale.mockResolvedValue({});
    click(btn(container, 'Lưu thay đổi'));
    await flush();
    expect(mocks.updateFlashSale).toHaveBeenCalledWith('s9', { title: 'Đợt sắp tới (đã sửa)' });
  });

  it('Sửa đợt: đổi giờ bắt đầu gửi mốc ISO; mở lại rồi đóng ngăn không gọi API', async () => {
    mocks.flashSales = [upcoming({ endAt: '2031-06-01T00:00:00.000Z' })];
    const { container: page } = await openSales();
    const container = await openSaleDrawer(page);
    setDateTime(container, 'Giờ vàng bắt đầu lúc (sửa)', '2031-01-02T08:30');
    mocks.updateFlashSale.mockResolvedValue({});
    click(btn(container, 'Lưu thay đổi'));
    await flush();
    expect(mocks.updateFlashSale).toHaveBeenCalledWith('s9', { startAt: '2031-01-02T01:30:00.000Z' });

    await closeDrawer();
    expect(drawer(), 'đã lưu nên đóng không hỏi').toBeNull();
    await openSaleDrawer(page);
    await closeDrawer();
    expect(drawer()).toBeNull();
    expect(mocks.updateFlashSale).toHaveBeenCalledTimes(1);
  });

  it('Sửa đợt đang chạy: khoá ô giờ bắt đầu (API từ chối), vẫn sửa được tên và giờ kết thúc (R3-UI-5)', async () => {
    mocks.flashSales = [upcoming({ id: 's1', title: 'Đợt đang chạy', startAt: new Date(Date.now() - 3600e3).toISOString() })];
    const { container } = await openSalesWithItems();
    expect(labelledInput(container, 'Bắt đầu lúc (sửa)').disabled).toBe(true);
    expect(container.textContent).toContain('Đợt đã bắt đầu: không đổi được giờ bắt đầu');
    expect(labelledInput(container, 'Kết thúc lúc (sửa)').disabled).toBe(false);
    typeInto(labelledInput(container, 'Tên đợt (sửa)'), 'Đợt đang chạy (đổi tên)');
    mocks.updateFlashSale.mockResolvedValue({});
    click(btn(container, 'Lưu thay đổi'));
    await flush();
    expect(mocks.updateFlashSale).toHaveBeenCalledWith('s1', { title: 'Đợt đang chạy (đổi tên)' });
  });

  it('Sửa đợt chưa bắt đầu: ô giờ bắt đầu mở, không có lời nhắc khoá', async () => {
    mocks.flashSales = [upcoming()];
    const { container } = await openSalesWithItems();
    expect(labelledInput(container, 'Bắt đầu lúc (sửa)').disabled).toBe(false);
    expect(container.textContent).not.toContain('không đổi được giờ bắt đầu');
  });

  it('Xoá đợt: chỉ có với đợt CHƯA bắt đầu, hỏi xác nhận rồi mới gọi API', async () => {
    mocks.flashSales = [upcoming(), upcoming({ id: 's1', title: 'Đợt đang chạy', startAt: new Date(Date.now() - 3600e3).toISOString() })];
    const { container } = await openSales();
    expect(btn(await openSaleDrawer(container, 'Đợt đang chạy'), 'Xoá đợt')).toBeFalsy();
    await closeDrawer();
    mocks.deleteFlashSale.mockResolvedValue({ ok: true });
    click(btn(await openSaleDrawer(container, 'Đợt sắp tới'), 'Xoá đợt'));
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Đợt sắp tới');
    expect(mocks.deleteFlashSale).not.toHaveBeenCalled();
    act(() => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Xoá đợt')!.click());
    await flush();
    expect(mocks.deleteFlashSale).toHaveBeenCalledWith('s9');
  });

  it('Xoá đợt: bấm Giữ lại ở hộp xác nhận thì không xoá', async () => {
    mocks.flashSales = [upcoming()];
    const { container } = await openSalesWithItems();
    click(btn(container, 'Xoá đợt'));
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    act(() => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Giữ lại')!.click());
    await flush();
    expect(mocks.deleteFlashSale).not.toHaveBeenCalled();
  });
});

describe('admin/page — tab Câu hỏi thường gặp', () => {
  const FAQ = { id: 'f1', category: 'Vận chuyển', question: 'Ship bao lâu?', answer: '2-3 ngày', sortOrder: 2, isActive: true };
  const openFaqs = async () => {
    window.history.replaceState(null, '', '/admin?tab=faqs');
    const opened = await mount();
    // Tab tải lười: máy CI chậm cần hơn một nhịp flush.
    await waitFor(() => opened.container.querySelector('h2') !== null);
    return opened;
  };

  it('form thêm: tiêu đề font-display, ghi chú stone-500, ô nhập 44px, khoá tới khi có câu hỏi + trả lời, gửi đúng dữ liệu', async () => {
    const { container } = await openFaqs();
    expect(container.querySelector('h2')!.className).toContain('font-display');
    const form = openCreateDrawer(container, 'Thêm câu hỏi');
    expect(para(form, 'Nội dung này cũng được nạp vào ngữ cảnh của AI tư vấn để trả lời nhất quán.').className).toContain('text-stone-500');
    const fields = [...form.querySelectorAll('input')];
    expect(fields).toHaveLength(3);
    for (const el of fields) {
      expect(el.className).toContain('min-h-[44px]');
      expect(el.className).toContain('border-stone-450');
    }
    const add = btn(form, 'Thêm câu hỏi');
    expect(add.className).toContain('bg-forest-600');
    expect(add.disabled).toBe(true);
    typeInto(form.querySelector('input[placeholder="Câu hỏi"]'), ' Đổi trả thế nào? ');
    expect(add.disabled).toBe(true);
    typeInto(form.querySelector('textarea'), '7 ngày');
    expect(add.disabled).toBe(false);
    mocks.createFaq.mockResolvedValueOnce({});
    click(add);
    await flush();
    expect(mocks.createFaq).toHaveBeenCalledWith({ category: undefined, question: 'Đổi trả thế nào?', answer: '7 ngày', sortOrder: 0 });
    expect(para(container, 'Đã thêm câu hỏi thường gặp!').className).toContain('text-success-fg');

    const again = openCreateDrawer(container, 'Thêm câu hỏi');
    typeInto(again.querySelector('input[placeholder="Câu hỏi"]'), 'Q');
    typeInto(again.querySelector('textarea'), 'A');
    mocks.createFaq.mockRejectedValueOnce(new Error('Trùng câu hỏi'));
    click(btn(again, 'Thêm câu hỏi'));
    await flush();
    expect(para(again, 'Trùng câu hỏi').className).toContain('text-danger-fg');
  });

  it('hàng câu hỏi: chip nhóm trung tính, huy hiệu hiện/ẩn theo tông, ba nút chữ 44px gọi đúng API', async () => {
    mocks.faqs = [FAQ];
    const { container } = await openFaqs();
    const chip = para(container, 'Vận chuyển');
    expect(chip.className).toContain('bg-stone-100');
    expect(para(container, 'Đang hiện').className).toContain('bg-success-bg');
    expect(para(container, 'thứ tự 2').className).toContain('text-stone-500');

    const edit = btn(container, 'Sửa');
    const hide = btn(container, 'Ẩn');
    const del = btn(container, 'Xoá');
    for (const b of [edit, hide, del]) expect(b.className).toContain('min-h-[44px]');
    expect(edit.className).toContain('text-forest-700');
    expect(hide.className).toContain('text-stone-600');
    expect(del.className).toContain('text-danger-fg');

    mocks.updateFaq.mockResolvedValue({});
    click(hide);
    await flush();
    expect(mocks.updateFaq).toHaveBeenCalledWith('f1', { isActive: false });
    mocks.deleteFaq.mockResolvedValue({ ok: true });
    click(del);
    await flush();
    expect(mocks.deleteFaq).not.toHaveBeenCalled();
    await answerDialog(true);
    expect(mocks.deleteFaq).toHaveBeenCalledWith('f1');
  });

  it('form sửa: mở bằng Sửa, ô nhập 44px, Lưu gửi đúng dữ liệu, lỗi báo danger', async () => {
    mocks.faqs = [FAQ];
    const { container } = await openFaqs();
    click(btn(container, 'Sửa'));
    expect(btn(container, 'Đóng')).toBeTruthy();
    const q = container.querySelector('input[value="Ship bao lâu?"]') as HTMLInputElement;
    expect(q.className).toContain('min-h-[44px]');
    expect(container.querySelector('textarea')!.className).toContain('border-stone-450');
    typeInto(q, 'Ship mấy ngày?');
    const save = btn(container, 'Lưu');
    expect(save.className).toContain('bg-forest-600');
    mocks.updateFaq.mockRejectedValueOnce(new Error('Lỗi lưu'));
    click(save);
    await flush();
    expect(mocks.updateFaq).toHaveBeenCalledWith('f1', { category: 'Vận chuyển', question: 'Ship mấy ngày?', answer: '2-3 ngày', sortOrder: 2 });
    expect(para(container, 'Lỗi lưu').className).toContain('text-danger-fg');
  });
});

describe('admin/page — tab CSKH mẫu tin nhanh', () => {
  const QR = {
    id: 'q1',
    category: 'Vận chuyển',
    keywords: ['ship', 'phí vận chuyển'],
    title: 'Hỏi phí ship',
    content: 'Phí ship 25k',
    isGreeting: true,
    isActive: false,
  };
  const openQuick = async () => {
    window.history.replaceState(null, '', '/admin?tab=quickReplies');
    return mount();
  };

  it('form thêm: ô nhập/nút 44px, từ khoá khoá khi bật lời chào, công tắc cao 44px, gửi đúng dữ liệu', async () => {
    const { container } = await openQuick();
    expect(container.querySelector('h2')!.className).toContain('font-display');
    const form = openCreateDrawer(container, 'Thêm mẫu tin');
    const hint = [...form.querySelectorAll('p')].find((p) => p.textContent?.startsWith('Dùng để tự trả lời'))!;
    expect(hint.className).toContain('text-stone-500');
    const inputs = [...form.querySelectorAll('input:not([type="checkbox"])')];
    expect(inputs).toHaveLength(3);
    for (const el of inputs) {
      expect(el.className).toContain('min-h-[44px]');
      expect(el.className).toContain('border-stone-450');
    }
    const add = btn(form, 'Thêm mẫu tin');
    expect(add.className).toContain('bg-forest-600');
    expect(add.disabled).toBe(true);
    const checkbox = form.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox.className).toContain('accent-forest-600');
    expect(checkbox.closest('label')!.className).toContain('min-h-[44px]');
    click(checkbox);
    expect((form.querySelector('input[placeholder^="Từ khoá kích hoạt"]') as HTMLInputElement).disabled).toBe(true);
    click(checkbox);

    typeInto(form.querySelector('input[placeholder="Tên nội bộ"]'), 'Phí ship');
    typeInto(form.querySelector('textarea'), 'Phí ship 25k');
    expect(add.disabled).toBe(false);
    typeInto(form.querySelector('input[placeholder^="Từ khoá kích hoạt"]'), 'ship, , phí vận chuyển');
    mocks.createQuickReply.mockResolvedValueOnce({});
    click(add);
    await flush();
    expect(mocks.createQuickReply).toHaveBeenCalledWith({
      category: undefined,
      keywords: ['ship', 'phí vận chuyển'],
      title: 'Phí ship',
      content: 'Phí ship 25k',
      isGreeting: false,
    });
    expect(para(container, 'Đã thêm mẫu tin nhanh!').className).toContain('text-success-fg');
  });

  it('hàng mẫu tin: chip nhóm/Lời chào/trạng thái theo tông, nút chữ 44px gọi đúng API', async () => {
    mocks.quickReplies = [QR];
    const { container } = await openQuick();
    expect(para(container, 'Vận chuyển').className).toContain('bg-stone-100');
    expect(para(container, 'Lời chào').className).toContain('bg-warning-bg');
    expect(para(container, 'Đang tắt').className).toContain('bg-stone-100');
    expect(container.textContent).toContain('Từ khoá: ship, phí vận chuyển');

    const edit = btn(container, 'Sửa');
    const on = btn(container, 'Bật');
    const del = btn(container, 'Xoá');
    for (const b of [edit, on, del]) expect(b.className).toContain('min-h-[44px]');
    expect(on.className).toContain('text-stone-600');
    expect(del.className).toContain('text-danger-fg');

    mocks.updateQuickReply.mockResolvedValue({});
    click(on);
    await flush();
    expect(mocks.updateQuickReply).toHaveBeenCalledWith('q1', { isActive: true });
    mocks.deleteQuickReply.mockResolvedValue({});
    click(del);
    await flush();
    expect(mocks.deleteQuickReply).not.toHaveBeenCalled();
    await answerDialog(true);
    expect(mocks.deleteQuickReply).toHaveBeenCalledWith('q1');
  });

  it('form sửa: ô nhập 44px, từ khoá khoá khi là lời chào, Lưu gửi đúng dữ liệu, lỗi báo danger', async () => {
    mocks.quickReplies = [QR];
    const { container } = await openQuick();
    click(btn(container, 'Sửa'));
    const kw = container.querySelector('input[placeholder="Từ khoá, cách nhau bằng dấu phẩy"]') as HTMLInputElement;
    expect(kw.disabled).toBe(true);
    expect(kw.className).toContain('min-h-[44px]');
    expect(container.querySelector('textarea')!.className).toContain('border-stone-450');
    const save = btn(container, 'Lưu');
    expect(save.className).toContain('bg-forest-600');
    mocks.updateQuickReply.mockRejectedValueOnce(new Error('Trùng từ khoá'));
    click(save);
    await flush();
    expect(mocks.updateQuickReply).toHaveBeenCalledWith('q1', {
      category: 'Vận chuyển',
      keywords: ['ship', 'phí vận chuyển'],
      title: 'Hỏi phí ship',
      content: 'Phí ship 25k',
      isGreeting: true,
    });
    expect(para(container, 'Trùng từ khoá').className).toContain('text-danger-fg');
  });
});

describe('admin/page — tab Content Kit CTV', () => {
  const openKit = async () => {
    window.history.replaceState(null, '', '/admin?tab=contentKit');
    return mount();
  };
  const pickAndLoad = async (container: HTMLElement) => {
    typeInto(container.querySelector('input[type="search"]:not([aria-label="Tìm mục quản trị"])'), 'dừa');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 320));
    });
    await flush();
    click(container.querySelector('button[role="option"]'));
    click(btn(container, 'Tải'));
    await flush();
  };

  it('thẻ chọn sản phẩm: tiêu đề font-display, ghi chú stone-500 vẫn có {ten_ctv}/{link}, nút Tải khoá tới khi chọn', async () => {
    const { container } = await openKit();
    expect(container.querySelector('h2')!.className).toContain('font-display');
    const hint = container.querySelector('p')!;
    expect(hint.className).toContain('text-stone-500');
    expect([...hint.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['{ten_ctv}', '{link}']);
    const load = btn(container, 'Tải');
    expect(load.disabled).toBe(true);
    expect(load.className).toContain('bg-forest-600');
    expect(load.className).toContain('min-h-[44px]');
  });

  it('trình soạn: ô nhập viền đủ tương phản, placeholder mẫu giữ nguyên (kể cả 🌿), Lưu gửi đúng dữ liệu', async () => {
    mocks.kit = {
      id: 'k1',
      productId: 'p1',
      captions: ['Caption 1'],
      usps: ['USP 1', 'USP 2'],
      faqs: [{ q: 'Bảo quản?', a: 'Nơi khô ráo' }],
      videoUrls: [],
      updatedAt: '',
    };
    const { container } = await openKit();
    await pickAndLoad(container);
    expect(container.textContent).toContain('Sản phẩm: p1');
    const areas = [...container.querySelectorAll('textarea')];
    expect(areas).toHaveLength(3);
    for (const a of areas) expect(a.className).toContain('border-stone-450');
    expect(areas[0]!.placeholder).toBe('Mình đang dùng sản phẩm này, ưng lắm! Mua qua {link} nhé {ten_ctv} \u{1F33F}');

    const faqInputs = container.querySelectorAll('input[placeholder="Câu hỏi"], input[placeholder="Câu trả lời"]');
    expect(faqInputs).toHaveLength(2);
    for (const el of faqInputs) expect(el.className).toContain('min-h-[44px]');
    const del = btn(container, 'Xoá');
    expect(del.className).toContain('text-danger-fg');
    expect(del.className).toContain('min-h-[44px]');
    const add = btn(container, '+ Thêm FAQ');
    expect(add.className).toContain('text-forest-700');

    typeInto(areas[2]!, 'https://v.test/1\n\n https://v.test/2 ');
    const save = btn(container, 'Lưu bộ nội dung');
    expect(save.className).toContain('bg-forest-600');
    mocks.saveContentKit.mockResolvedValueOnce({});
    click(save);
    await flush();
    expect(mocks.saveContentKit).toHaveBeenCalledWith('p1', {
      captions: ['Caption 1'],
      usps: ['USP 1', 'USP 2'],
      videoUrls: ['https://v.test/1', 'https://v.test/2'],
      faqs: [{ q: 'Bảo quản?', a: 'Nơi khô ráo' }],
    });
    expect(para(container, 'Đã lưu bộ nội dung!').className).toContain('text-success-fg');

    mocks.saveContentKit.mockRejectedValueOnce(new Error('Quá dài'));
    click(save);
    await flush();
    expect(para(container, 'Quá dài').className).toContain('text-danger-fg');
  });
});

describe('admin/page — tab Academy', () => {
  const COURSE = {
    id: 'c1',
    title: 'Bán hàng 101',
    description: 'Khoá nhập môn',
    coverUrl: null,
    sortOrder: 1,
    isPublished: false,
    lessons: [
      { id: 'l1', courseId: 'c1', title: 'Giới thiệu', contentType: 'VIDEO', videoUrl: 'https://v.test/1', body: null, sortOrder: 1 },
    ],
  };
  const openAcademy = async () => {
    window.history.replaceState(null, '', '/admin?tab=academy');
    return mount();
  };
  const openCourse = async (container: HTMLElement) => {
    click(btn(container, 'Quản lý'));
    await flush();
  };

  it('form tạo khoá: tiêu đề font-display, ô nhập/nút 44px, khoá tới khi có tiêu đề, gửi đúng dữ liệu', async () => {
    const { container } = await openAcademy();
    expect(container.querySelector('h2')!.className).toContain('font-display');
    const form = openCreateDrawer(container, 'Tạo khoá học');
    const inputs = [...form.querySelectorAll('input:not([type=file])')];
    expect(inputs).toHaveLength(3);
    expect(form.querySelector('input[type=file]')).not.toBeNull();
    for (const el of inputs) {
      expect(el.className).toContain('min-h-[44px]');
      expect(el.className).toContain('border-stone-450');
    }
    const create = btn(form, 'Tạo khoá học');
    expect(create.className).toContain('bg-forest-600');
    expect(create.disabled).toBe(true);
    typeInto(form.querySelector('input[placeholder="Tiêu đề khoá học"]'), ' Khoá mới ');
    expect(create.disabled).toBe(false);
    mocks.createAcademyCourse.mockResolvedValueOnce({});
    click(create);
    await flush();
    expect(mocks.createAcademyCourse).toHaveBeenCalledWith({ title: 'Khoá mới', description: undefined, coverUrl: undefined, sortOrder: 0 });
    expect(para(container, 'Đã tạo khoá học!').className).toContain('text-success-fg');

    const again = openCreateDrawer(container, 'Tạo khoá học');
    typeInto(again.querySelector('input[placeholder="Tiêu đề khoá học"]'), 'Lỗi');
    mocks.createAcademyCourse.mockRejectedValueOnce(new Error('Trùng tên khoá'));
    click(btn(again, 'Tạo khoá học'));
    await flush();
    expect(para(again, 'Trùng tên khoá').className).toContain('text-danger-fg');
  });

  it('W9: tiêu đề khoá và tiêu đề bài chỉ có ký tự vô hình giữ nút Tạo khoá học, Lưu thông tin, Thêm bài học khoá', async () => {
    mocks.courses = [COURSE];
    const { container } = await openAcademy();
    const form = openCreateDrawer(container, 'Tạo khoá học');
    const create = btn(form, 'Tạo khoá học');
    for (const junk of ['\u200b\u200b\u200b', '\ufeff\u2060']) {
      typeInto(form.querySelector('input[placeholder="Tiêu đề khoá học"]'), junk);
      expect(create.disabled, `tạo ${JSON.stringify(junk)}`).toBe(true);
    }
    await openCourse(container);
    const save = btn(container, 'Lưu thông tin');
    const add = btn(container, 'Thêm bài học');
    for (const junk of ['\u200b\u200b\u200b', '\ufeff\u2060']) {
      typeInto(save.parentElement!.querySelector('input[placeholder="Tiêu đề"]'), junk);
      expect(save.disabled, `lưu ${JSON.stringify(junk)}`).toBe(true);
      typeInto(container.querySelector('input[placeholder="Tiêu đề bài học"]'), junk);
      expect(add.disabled, `bài ${JSON.stringify(junk)}`).toBe(true);
    }
    typeInto(save.parentElement!.querySelector('input[placeholder="Tiêu đề"]'), 'Khoá đổi tên');
    typeInto(container.querySelector('input[placeholder="Tiêu đề bài học"]'), 'Bài mới');
    expect(save.disabled).toBe(false);
    expect(add.disabled).toBe(false);
  });

  it('hàng khoá học: huy hiệu Đã đăng/Nháp theo tông, nút Quản lý 44px, Đăng/Xoá khoá gọi đúng API', async () => {
    mocks.courses = [COURSE];
    const { container } = await openAcademy();
    expect(para(container, 'Nháp').className).toContain('bg-stone-100');
    expect(container.textContent).toContain('1 bài học · thứ tự 1');
    const manage = btn(container, 'Quản lý');
    expect(manage.className).toContain('min-h-[44px]');
    expect(manage.className).toContain('text-forest-700');
    await openCourse(container);
    expect(btn(container, 'Thu gọn')).toBeTruthy();

    const publish = btn(container, 'Đăng');
    expect(publish.className).toContain('border-stone-450');
    mocks.updateAcademyCourse.mockResolvedValue({});
    click(publish);
    await flush();
    expect(mocks.updateAcademyCourse).toHaveBeenCalledWith('c1', { isPublished: true });

    const del = btn(container, 'Xoá khoá học');
    expect(del.className).toContain('border-danger-fg');
    expect(del.className).toContain('text-danger-fg');
    expect(del.className).toContain('min-h-[44px]');
    mocks.deleteAcademyCourse.mockResolvedValue({ ok: true });
    click(del);
    await flush();
    expect(mocks.deleteAcademyCourse).not.toHaveBeenCalled();
    await answerDialog(true);
    expect(mocks.deleteAcademyCourse).toHaveBeenCalledWith('c1');
  });

  it('D15-04: Xoá khoá học nêu hậu quả mất bài học; Huỷ thì không xoá', async () => {
    mocks.courses = [COURSE];
    const { container } = await openAcademy();
    await openCourse(container);
    click(btn(container, 'Xoá khoá học'));
    await flush();
    expect(document.body.querySelector('[role="alertdialog"]')?.textContent).toContain('bài học');
    await answerDialog(false);
    expect(mocks.deleteAcademyCourse).not.toHaveBeenCalled();
  });

  it('thông tin khoá: khung stone-50, lưu gửi đúng dữ liệu, thông báo đã lưu có biểu tượng + success', async () => {
    mocks.courses = [{ ...COURSE, isPublished: true }];
    const { container } = await openAcademy();
    expect(para(container, 'Đã đăng').className).toContain('bg-success-bg');
    await openCourse(container);
    const save = btn(container, 'Lưu thông tin');
    expect(save.className).toContain('bg-forest-600');
    expect(save.parentElement!.className).toContain('bg-stone-50');
    typeInto(save.parentElement!.querySelector('input[type=url]'), 'https://c.test/x.png');
    mocks.updateAcademyCourse.mockResolvedValue({});
    click(save);
    await flush();
    expect(mocks.updateAcademyCourse).toHaveBeenCalledWith('c1', {
      title: 'Bán hàng 101',
      coverUrl: 'https://c.test/x.png',
      sortOrder: 1,
    });
    const ok = [...container.querySelectorAll('span')].find((e) => e.textContent?.startsWith('Đã lưu'))!;
    expect(ok.className).toContain('text-success-fg');
    expect(ok.querySelector('svg')).not.toBeNull();
    expect(ok.textContent).not.toContain('✓');
  });

  it('W9-03: xoá trắng Mô tả và Ảnh bìa rồi Lưu gửi chuỗi rỗng (không bỏ khoá khỏi body, nếu không giá trị cũ ở lại)', async () => {
    mocks.courses = [{ ...COURSE, coverUrl: 'https://c.test/cu.png' }];
    const { container } = await openAcademy();
    await openCourse(container);
    const save = btn(container, 'Lưu thông tin');
    const panel = save.parentElement!;
    typeInto(panel.querySelector('textarea'), '');
    typeInto(panel.querySelector('input[type=url]'), '');
    mocks.updateAcademyCourse.mockResolvedValue({});
    click(save);
    await flush();
    expect(mocks.updateAcademyCourse).toHaveBeenCalledWith('c1', { title: 'Bán hàng 101', description: '', coverUrl: '', sortOrder: 1 });
  });

  it('chỉ sửa tiêu đề: body không mang description/coverUrl, để mô tả người khác vừa thêm không bị ghi đè', async () => {
    mocks.courses = [{ ...COURSE, description: null }];
    const { container } = await openAcademy();
    await openCourse(container);
    const save = btn(container, 'Lưu thông tin');
    typeInto(save.parentElement!.querySelector('input[placeholder="Tiêu đề"]'), 'Bán hàng 102');
    mocks.updateAcademyCourse.mockResolvedValue({});
    click(save);
    await flush();
    expect(mocks.updateAcademyCourse).toHaveBeenCalledTimes(1);
    expect(mocks.updateAcademyCourse).toHaveBeenCalledWith('c1', { title: 'Bán hàng 102', sortOrder: 1 });
  });

  it('xoá mô tả có sẵn: body có description rỗng, và sau khi lưu xong, gõ rồi xoá lại vẫn được gửi', async () => {
    mocks.courses = [COURSE];
    const { container } = await openAcademy();
    await openCourse(container);
    const save = btn(container, 'Lưu thông tin');
    const description = save.parentElement!.querySelector('textarea');
    mocks.updateAcademyCourse.mockResolvedValue({});
    typeInto(description, '');
    click(save);
    await flush();
    expect(mocks.updateAcademyCourse).toHaveBeenLastCalledWith('c1', { title: 'Bán hàng 101', description: '', sortOrder: 1 });
    typeInto(description, 'Mô tả mới');
    click(save);
    await flush();
    expect(mocks.updateAcademyCourse).toHaveBeenLastCalledWith('c1', { title: 'Bán hàng 101', description: 'Mô tả mới', sortOrder: 1 });
    typeInto(description, '');
    click(save);
    await flush();
    expect(mocks.updateAcademyCourse).toHaveBeenLastCalledWith('c1', { title: 'Bán hàng 101', description: '', sortOrder: 1 });
  });

  it('thêm bài học: ô nhập 44px, khoá tới khi có tiêu đề, gửi đúng dữ liệu theo loại nội dung', async () => {
    mocks.courses = [COURSE];
    const { container } = await openAcademy();
    await openCourse(container);
    const add = btn(container, 'Thêm bài học');
    expect(add.disabled).toBe(true);
    expect(add.className).toContain('bg-forest-600');
    const title = container.querySelector('input[placeholder="Tiêu đề bài học"]')!;
    expect(title.className).toContain('min-h-[44px]');
    typeInto(title, 'Bài 2');
    typeInto(container.querySelector('textarea[placeholder="Nội dung bài viết"]'), ' Nội dung ');
    expect(add.disabled).toBe(false);
    mocks.addAcademyLesson.mockResolvedValue({});
    click(add);
    await flush();
    expect(mocks.addAcademyLesson).toHaveBeenCalledWith('c1', {
      title: 'Bài 2',
      contentType: 'ARTICLE',
      videoUrl: undefined,
      body: 'Nội dung',
      sortOrder: 0,
    });
  });

  it('dòng bài học: nút chữ 44px, Xoá/Sửa gọi đúng API, form sửa ô nhập 44px', async () => {
    mocks.courses = [COURSE];
    const { container } = await openAcademy();
    await openCourse(container);
    expect(container.textContent).toContain('[Video] Giới thiệu · thứ tự 1');
    const edit = btn(container, 'Sửa');
    const del = btn(container, 'Xoá');
    expect(edit.className).toContain('min-h-[44px]');
    expect(edit.className).toContain('text-forest-700');
    expect(del.className).toContain('text-danger-fg');

    click(edit);
    const url = container.querySelector('input[placeholder="Video URL"][value="https://v.test/1"]') as HTMLInputElement;
    expect(url.className).toContain('min-h-[44px]');
    const save = btn(container, 'Lưu');
    expect(save.className).toContain('bg-forest-600');
    typeInto(container.querySelector('input[placeholder="Tiêu đề"][value="Giới thiệu"]'), 'Giới thiệu mới');
    mocks.updateAcademyLesson.mockResolvedValue({});
    click(save);
    await flush();
    expect(mocks.updateAcademyLesson).toHaveBeenCalledWith('l1', {
      title: 'Giới thiệu mới',
      contentType: 'VIDEO',
      videoUrl: 'https://v.test/1',
      body: undefined,
      sortOrder: 1,
    });

    mocks.deleteAcademyLesson.mockResolvedValue({ ok: true });
    click(btn(container, 'Xoá'));
    await flush();
    expect(mocks.deleteAcademyLesson).not.toHaveBeenCalled();
    await answerDialog(true);
    expect(mocks.deleteAcademyLesson).toHaveBeenCalledWith('l1');
  });
});

// PF-4 (axe select-name/label): mọi select và ô ngày giờ phải có tên truy cập; ô chữ chỉ có placeholder thì axe cho qua.
describe('admin/page — nhãn truy cập của ô nhập (axe select-name, label)', () => {
  const TABS_WITH_FIELDS = [
    'dealers', 'orders', 'returns', 'users', 'coupons', 'brands', 'flashSales', 'faqs', 'quickReplies', 'contentKit', 'academy', 'config',
  ];
  it.each(TABS_WITH_FIELDS)('tab %s: không có select/ô ngày thiếu nhãn', async (tab) => {
    window.history.replaceState(null, '', `/admin?tab=${tab}`);
    const { container } = await mount();
    await flush();
    expect(unlabeledFields(container)).toEqual([]);
  });

  it('tab Academy: select loại bài học của form thêm bài và form sửa bài có nhãn', async () => {
    mocks.courses = [
      {
        id: 'c1',
        title: 'Bán hàng cơ bản',
        description: null,
        level: 'BEGINNER',
        sortOrder: 1,
        isActive: true,
        lessons: [{ id: 'l1', title: 'Giới thiệu', contentType: 'VIDEO', videoUrl: 'https://v.test/1', body: null, sortOrder: 1 }],
      },
    ];
    window.history.replaceState(null, '', '/admin?tab=academy');
    const { container } = await mount();
    click(btn(container, /Quản lý|Sửa/));
    await flush();
    click(btn(container, 'Sửa'));
    await flush();
    expect(container.querySelectorAll('select').length).toBeGreaterThan(0);
    expect(unlabeledFields(container)).toEqual([]);
  });
});

// PF-4 (axe target-size, WCAG 2.5.8): nút chữ xếp dọc trong hàng FAQ/mẫu tin nhanh chỉ cách nhau 4px; ở màn máy tính
// cao tối thiểu 24px thì mới đạt, nên lớp `sm:min-h-0` không được để chiều cao rơi về chiều cao dòng chữ.
describe('admin/page — vùng chạm tối thiểu 24px ở màn máy tính (axe target-size)', () => {
  it('hàng câu hỏi thường gặp: ba nút chữ xếp dọc có sm:min-h-6', async () => {
    mocks.faqs = [{ id: 'f1', category: 'Vận chuyển', question: 'Ship bao lâu?', answer: '2-3 ngày', sortOrder: 2, isActive: true }];
    window.history.replaceState(null, '', '/admin?tab=faqs');
    const { container } = await mount();
    for (const label of ['Sửa', 'Ẩn', 'Xoá']) {
      const b = [...container.querySelectorAll('button')].find((x) => x.textContent === label)!;
      expect(b, label).toBeDefined();
      expect(b.className, label).toContain('sm:min-h-6');
      expect(b.className, label).not.toContain('sm:min-h-0');
    }
  });

  it('hàng mẫu tin nhanh: các nút chữ có sm:min-h-6', async () => {
    mocks.quickReplies = [
      { id: 'q1', category: null, title: 'Chào khách', content: 'Xin chào', keywords: ['chào'], isGreeting: false, sortOrder: 1, isActive: true },
    ];
    window.history.replaceState(null, '', '/admin?tab=quickReplies');
    const { container } = await mount();
    const row = [...container.querySelectorAll('button')].filter((x) => ['Sửa', 'Tắt', 'Xoá'].includes(x.textContent ?? ''));
    expect(row.map((x) => x.textContent)).toEqual(['Sửa', 'Tắt', 'Xoá']);
    for (const b of row) expect(b.className).toContain('sm:min-h-6');
  });
});

// PF-4 (axe scrollable-region-focusable): khung cuộn ngang bọc bảng không có phần tử focus được bên trong thì bàn phím
// không cuộn tới phần bị che; khung phải tự nhận tab.
describe('admin/page — khung cuộn bảng focus được bằng bàn phím', () => {
  it('tab Người dùng: khung bọc bảng có tabindex=0, role=region, aria-label', async () => {
    window.history.replaceState(null, '', '/admin?tab=users');
    const users = await mount();
    expect(users.container.querySelector('table')).not.toBeNull();
    expect(scrollRegionProblems(users.container)).toEqual([]);
  });

  it('tab Đơn hàng: bảng đơn có khung cuộn focus được', async () => {
    mocks.orders = [
      { id: 'o1', code: 'TT1', total: 100000, status: 'CONFIRMED', paymentMethod: 'COD', createdAt: '2026-10-01T03:00:00.000Z', user: { fullName: 'Khách', phone: '0900000000' }, items: [] },
    ];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    expect(container.querySelector('table')).not.toBeNull();
    expect(scrollRegionProblems(container)).toEqual([]);
  });
});

// PG-3 (axe heading-order): tiêu đề form của các tab sau h1 "Quản trị Tubu Tree" phải là h2, không nhảy h1 -> h3.
describe('admin/page — thứ bậc heading của các tab', () => {
  it.each(['config', 'flashSales', 'faqs', 'quickReplies', 'contentKit', 'academy', 'users', 'orders', 'inbox', 'opsHealth', 'waste', 'attendance', 'staffRoster', 'shiftApproval', 'payroll', 'supportChat'])(
    'tab %s: không nhảy cấp heading',
    async (tab) => {
      window.history.replaceState(null, '', `/admin?tab=${tab}`);
      const { container } = await mount();
      await flush();
      expect(headingProblems(container)).toEqual([]);
    },
  );
});

describe('admin/page — KPI doanh thu (ADMINOPS-14)', () => {
  it('thẻ doanh thu là tiền đã thu, tách giá trị đơn còn hiệu lực và COD chưa thu; thẻ đơn hiện đơn trả + tiền đã hoàn', async () => {
    window.history.replaceState(null, '', '/admin?tab=dashboard');
    const { container } = await mount();
    await waitFor(() => (container.textContent ?? '').includes('Doanh thu đã thu'));
    const text = container.textContent ?? '';
    expect(text).toContain('Đã thanh toán hoặc COD Tubu đã thu; trừ đơn huỷ/trả, tiền hoàn, đơn ghi công nợ và COD gian hàng tự giao');
    const dl = container.querySelector('[data-kpi-revenue-breakdown]')!;
    expect(dl.textContent).toContain('Giá trị đơn đã xác nhận, đang giao và đã giao 1.500.000');
    expect(dl.textContent).toContain('COD chưa thu 400.000');
    expect(dl.textContent).toContain('Công nợ đại lý chưa thu 2.500.000');
    expect(text).toContain('2 đã trả hàng');
    const refunds = [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Đã hoàn khi trả hàng'))!;
    expect(refunds.textContent).toContain('120.000');
    expect(refunds.textContent).toContain('3 yêu cầu chờ duyệt');
    click(refunds);
    await flush();
    expect(window.location.search).toBe('?tab=returns');
  });
});

describe('admin/page — nhân viên theo nhóm việc (ADMINOPS-10)', () => {
  const navItems = (c: HTMLElement) => navLabels(c);

  it('nhân viên KHO chỉ thấy mục của mình, không gọi API chỉ dành cho ADMIN', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    const { container } = await mount();
    expect(navItems(container)).toEqual(['Hôm nay', 'Đơn hàng', 'Đổi / Trả', 'Đổi rác']);
    expect(mocks.refundsCalls).toBe(0);
    expect(mocks.inbox).toHaveBeenCalled();
  });

  it('nhân viên không có nhóm việc: chỉ còn Đổi rác; link tới mục không được phép rơi về mục đầu tiên', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: [] };
    window.history.replaceState(null, '', '/admin?tab=config');
    const { container } = await mount();
    expect(navItems(container)).toEqual(['Đổi rác']);
    expect(container.textContent).toContain('Đổi rác lấy quà');
    expect(container.textContent).not.toContain('Tất cả tham số');
  });

  it.each(['staffRoster', 'shiftApproval', 'attendance', 'payroll'])('nhân viên đủ mọi nhóm việc không có mục Nhân sự, link ?tab=%s không mở được và không vẽ hàng tab: chỉ ADMIN', async (tab) => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'] };
    window.history.replaceState(null, '', `/admin?tab=${tab}`);
    const { container } = await mount();
    const items = navItems(container);
    for (const k of ['Nhân sự', 'Duyệt ca', 'Lương', 'Đang trong ca']) expect(items).not.toContain(k);
    expect(container.querySelector('[role="tablist"][aria-label="Mục Nhân sự"]')).toBeNull();
    expect(container.textContent).not.toContain('Xuất CSV');
    expect(container.textContent).not.toContain('Thêm người');
    expect(window.location.search).not.toContain(tab);
  });

  it('nhân viên đủ mọi nhóm việc không thấy Kiểm tra sản phẩm (API kiểm tra, soạn, duyệt, thống kê AI chỉ ADMIN): link ?tab=catalogQuality rơi về mục đầu và không gọi gì', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'] };
    window.history.replaceState(null, '', '/admin?tab=catalogQuality');
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    expect(navItems(container)).not.toContain('Kiểm tra sản phẩm');
    expect(container.textContent).not.toContain('Kiểm tra giá, tồn kho và nội dung');
    expect(api.calls.some((c) => c.url.includes('/admin/catalog-quality') || c.url.includes('/admin/ai-advisor'))).toBe(false);
  });

  it('ADMIN mở link cũ ?tab=launchWatch: vào Phễu mua ở kỳ 72 giờ, gọi đúng API chỉ-ADMIN một lần và vẽ phễu', async () => {
    window.history.replaceState(null, '', '/admin?tab=launchWatch');
    const zero = { funnel: { rows: [], confirmedRequests: 0, confirmedUsers: 0 }, fraud: { unverifiedPhone: { totalRequests: 0, requests: 0, users: 0, pointsAwarded: 0 }, zeroGift: { attached: 0, accounts: 0, maxPerAccount: 0, ordersOverOne: 0, ordersBelowMin: 0, countedSince: '2026-11-16T08:17:00.000Z' }, freeShipRecycle: { orders: 0, users: 0, totalOrders: 0, shareOfOrdersPct: null, withConfirmedWaste: 0 } } };
    const api = mockFetch({
      '/admin/analytics/launch-watch': {
        body: { generatedAt: '2026-11-16T07:05:00.000Z', windows: { h72: zero, d7: zero, d30: zero }, secondOrder: { windowDays: 14, matured: { customers: 0, withSecond: 0 }, pending: { customers: 0, withSecond: 0 } } },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    await waitFor(() => container.textContent?.includes('Phễu Đổi rác') ?? false);
    expect(window.location.search).toBe('?tab=reportFunnel');
    expect(container.querySelector<HTMLSelectElement>('select[aria-label="Kỳ xem"]')!.value).toBe('72h');
    expect(api.calls.filter((c) => c.url.includes('/admin/analytics/launch-watch'))).toHaveLength(1);
  });

  it('nhân viên đủ mọi nhóm việc mở link ?tab=launchWatch: Phễu mua chỉ có phễu theo mảng, không gọi API chỉ ADMIN', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'] };
    window.history.replaceState(null, '', '/admin?tab=launchWatch');
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    await waitFor(() => container.textContent?.includes('Phễu đơn theo mảng') ?? false);
    expect(container.textContent).not.toContain('Phễu Đổi rác');
    expect(api.calls.some((c) => c.url.includes('/admin/analytics/'))).toBe(false);
  });

  describe('Báo cáo: Theo mùa (chỉ ADMIN, chỉ khi theme.seasonal = christmas)', () => {
    const reportTabs = (c: HTMLElement) => [...c.querySelectorAll('[role="tablist"][aria-label="Mục Báo cáo"] [role="tab"]')].map((t) => t.textContent);
    const SEASON_ROW = (value: unknown) => ({ key: 'theme.seasonal', value, description: 'Giao diện mùa', category: 'theme' });
    const noelApi = () => mockFetch({ '/admin/analytics/noel': { body: emptyNoelMetrics() } });
    const noelCalls = (calls: { url: string }[]) => calls.filter((c) => c.url.includes('/admin/analytics/noel'));

    it('mùa Noel đang bật: ?tab=noel mở tab Theo mùa trong Báo cáo và gọi API đúng một lần', async () => {
      mocks.config = [SEASON_ROW('christmas')];
      window.history.replaceState(null, '', '/admin?tab=noel');
      const api = noelApi();
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = await mount();
      await waitFor(() => container.textContent?.includes('Noel Xanh') ?? false);
      expect(container.querySelector('h2')?.textContent).toBe('Noel Xanh');
      expect(navItems(container)).not.toContain('Noel');
      expect(reportTabs(container)).toEqual(['Doanh thu', 'Phễu mua', 'Khách quay lại', 'Nguồn khách', 'Tuần', 'Theo mùa']);
      expect(noelCalls(api.calls)).toHaveLength(1);
      expect(window.location.search).toBe('?tab=noel');
      // Biết mùa từ cấu hình công khai: không tải cả bảng cấu hình admin chỉ để dựng menu.
      expect(mocks.getConfigCalls).toBe(0);
    });

    it('chưa bật mùa Noel (không có dòng cấu hình, hoặc mùa khác): không có tab Theo mùa, ?tab=noel về Báo cáo kèm câu nói vì sao', async () => {
      for (const rows of [[], [SEASON_ROW('')], [SEASON_ROW('tet')]]) {
        mocks.config = rows;
        window.history.replaceState(null, '', '/admin?tab=noel');
        const api = noelApi();
        vi.stubGlobal('fetch', vi.fn(api.fn));
        const r = await mount();
        await flush();
        expect(reportTabs(r.container)).toEqual(['Doanh thu', 'Phễu mua', 'Khách quay lại', 'Nguồn khách', 'Tuần']);
        expect(r.container.textContent).not.toContain('Noel Xanh');
        expect(noelCalls(api.calls)).toHaveLength(0);
        expect(window.location.search).toBe('?tab=reports');
        expect(r.container.querySelector('[data-denied-tab]')?.textContent).toContain('Mùa Noel đang tắt nên chưa mở được Theo mùa.');
        r.unmount();
        mounted = [];
      }
    });

    it('không đọc được cấu hình: nói là chưa đọc được, không khẳng định mùa đang tắt, giữ link để tải lại', async () => {
      mocks.publicConfigFails = true;
      mocks.config = [SEASON_ROW('christmas')];
      window.history.replaceState(null, '', '/admin?tab=noel');
      const api = noelApi();
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = await mount();
      await waitFor(() => container.querySelector('[data-denied-tab]') !== null);
      const notice = container.querySelector('[data-denied-tab]')!.textContent;
      expect(notice).toContain('Chưa đọc được cài đặt mùa');
      expect(notice).not.toContain('đang tắt');
      expect(noelCalls(api.calls)).toHaveLength(0);
      expect(window.location.search).toBe('?tab=noel');
    });

    it('đang tải cấu hình: tab Theo mùa chưa hiện, chưa gọi API Noel', async () => {
      mocks.config = [SEASON_ROW('christmas')];
      window.history.replaceState(null, '', '/admin?tab=noel');
      const api = noelApi();
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const r = render(<AdminPage />);
      mounted.push(r);
      expect(reportTabs(r.container)).not.toContain('Theo mùa');
      expect(noelCalls(api.calls)).toHaveLength(0);
      await waitFor(() => reportTabs(r.container).includes('Theo mùa'));
      expect(window.location.search).toBe('?tab=noel');
    });

    it('nhân viên đủ mọi nhóm việc không thấy Theo mùa và Tuần dù mùa đang bật; ?tab=noel về Báo cáo và không gọi API Noel', async () => {
      mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
      mocks.access = { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'] };
      mocks.config = [SEASON_ROW('christmas')];
      window.history.replaceState(null, '', '/admin?tab=noel');
      const api = noelApi();
      vi.stubGlobal('fetch', vi.fn(api.fn));
      const { container } = await mount();
      await flush();
      expect(reportTabs(container)).toEqual(['Doanh thu', 'Phễu mua', 'Nguồn khách']);
      expect(container.textContent).not.toContain('Noel Xanh');
      expect(noelCalls(api.calls)).toHaveLength(0);
    });
  });

  it('Chat CSKH: chỉ nhân viên CSKH và ADMIN thấy; KHO thì không và URL ?tab=supportChat rơi về tab đầu được phép', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    window.history.replaceState(null, '', '/admin?tab=supportChat');
    const kho = await mount();
    expect(navItems(kho.container)).not.toContain('Chat CSKH');
    expect(kho.container.querySelector('#conv-h')).toBeNull();
    kho.unmount();
    mounted = [];

    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH'] };
    window.history.replaceState(null, '', '/admin?tab=supportChat');
    const cskh = await mount();
    expect(navItems(cskh.container)).toContain('Chat CSKH');
    expect(cskh.container.querySelector('#conv-h')).not.toBeNull();
    expect(cskh.container.querySelector('#bridge-h')).toBeNull();
    expect([...cskh.container.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Đăng nhập Zalo');
  });

  it('Việc cần xử lý: thẻ Chat CSKH mở tab Chat; thẻ cầu nối Zalo đưa ADMIN tới Cấu hình, mục Nối Zalo', async () => {
    for (const [key, url] of [['supportChatUnforwarded', '?tab=supportChat'], ['zaloBridgeDown', '?tab=config#noi-zalo']]) {
      window.history.replaceState(null, '', '/admin');
      const { container, unmount } = await mount();
      click(container.querySelector(`[data-inbox="${key}"]`));
      await flush();
      expect(window.location.search + window.location.hash).toBe(url);
      unmount();
      mounted = [];
    }
  });

  it('thẻ cầu nối Zalo với nhân viên CSKH (không vào được Cấu hình) mở tab Chat', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH'] };
    window.history.replaceState(null, '', '/admin');
    const { container } = await mount();
    click(container.querySelector('[data-inbox="zaloBridgeDown"]'));
    await flush();
    expect(window.location.search + window.location.hash).toBe('?tab=supportChat');
  });

  it('CSKH ở tab Người dùng: xem chi tiết được, không có nút khoá, cấp quyền hay xuất CSV', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH'] };
    window.history.replaceState(null, '', '/admin?tab=users');
    const { container } = await mount();
    expect(navItems(container)).toContain('Người dùng');
    expect(navItems(container)).toContain('CSKH mẫu tin nhanh');
    // CSKH phải tìm mới thấy khách (L1-06): gõ đủ SĐT rồi mới có danh sách.
    typeInto(container.querySelector('input[type="search"]:not([aria-label="Tìm mục quản trị"])'), '0944444444');
    act(() => (container.querySelector('form[role="search"]') as HTMLFormElement).requestSubmit());
    await flush();
    const labels = [...container.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).not.toContain('Khoá');
    expect(labels).not.toContain('Cấp quyền');
    expect(labels.some((l) => l?.includes('Xuất CSV'))).toBe(false);
    expect(container.textContent).toContain('Đang hoạt động');
    expect(container.querySelector('button[aria-label="Xem chi tiết Nguyễn An"]')).not.toBeNull();
  });

  it('menu "Thêm" ở tab Đơn hàng theo quyền: KHO chỉ in phiếu, KE_TOAN chỉ xuất tệp, CSKH không có menu, ADMIN có cả hai', async () => {
    const menuOf = async (role: 'STAFF' | 'ADMIN', perms: string[]) => {
      mocks.auth = { user: { role }, status: 'authenticated', initialized: true };
      mocks.access = { role, staffPermissions: perms };
      window.history.replaceState(null, '', '/admin?tab=orders');
      const r = await mount();
      const print = orderMenuItem(r.container, 'In phiếu soạn');
      const file = orderMenuItem(r.container, 'Xuất tệp');
      const has = { print: print?.textContent ?? null, file: file?.textContent ?? null };
      r.unmount();
      mounted = [];
      return has;
    };
    expect(await menuOf('STAFF', ['KHO'])).toEqual({ print: 'In phiếu soạn (60 đơn)', file: null });
    expect(await menuOf('STAFF', ['KE_TOAN'])).toEqual({ print: null, file: 'Xuất tệp (mở bằng Excel)' });
    expect(await menuOf('STAFF', ['CSKH'])).toEqual({ print: null, file: null });
    expect(await menuOf('ADMIN', [])).toEqual({ print: 'In phiếu soạn (60 đơn)', file: 'Xuất tệp (mở bằng Excel)' });
  });

  it('CSKH mở chi tiết đơn: không có thao tác kho (đẩy lại Pancake) mà API chỉ mở cho KHO; KHO thì có', async () => {
    const failed = {
      id: 'o9',
      code: 'TB9',
      status: 'CONFIRMED',
      total: 100000,
      paymentMethod: 'COD',
      paymentStatus: 'PENDING',
      fulfiller: 'TUBU',
      pancakePushStatus: 'FAILED',
      pancakePushAttempts: 3,
      pancakeSyncError: 'HTTP 500',
      createdAt: '2026-10-14T01:00:00.000Z',
      items: [],
      allowedTransitions: ['PACKED'],
    };
    const openDetail = async (perms: string[]) => {
      mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
      mocks.access = { role: 'STAFF', staffPermissions: perms };
      mocks.orders = [failed];
      window.history.replaceState(null, '', '/admin?tab=orders');
      const { container } = await mount();
      act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!.click());
      await flush();
      const labels = [...container.querySelectorAll('button')].map((b) => b.textContent ?? '');
      return labels;
    };
    const cskh = await openDetail(['CSKH']);
    expect(cskh.some((l) => l.includes('Đẩy lại Pancake'))).toBe(false);
    expect(cskh).toContain('Đã đóng gói');
    const kho = await openDetail(['KHO']);
    expect(kho.some((l) => l.includes('Đẩy lại Pancake'))).toBe(true);
  });

  it('nhân viên mở đơn chuyển khoản chưa trả: không có nút "Đã nhận tiền" (API chỉ cho ADMIN); ADMIN thì có', async () => {
    const unpaid = {
      id: 'o10',
      code: 'TB10',
      status: 'PENDING_PAYMENT',
      total: 250000,
      paymentMethod: 'BANK_TRANSFER',
      paymentStatus: 'UNPAID',
      fulfiller: 'TUBU',
      createdAt: '2026-10-14T01:00:00.000Z',
      items: [],
      allowedTransitions: ['CANCELLED'],
      canConfirmPayment: true,
    };
    const openDetail = async (role: 'STAFF' | 'ADMIN', perms: string[]) => {
      mocks.auth = { user: { role }, status: 'authenticated', initialized: true };
      mocks.access = { role, staffPermissions: perms };
      mocks.orders = [unpaid];
      window.history.replaceState(null, '', '/admin?tab=orders');
      const { container } = await mount();
      act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!.click());
      await flush();
      return container;
    };
    for (const perms of [['CSKH'], ['KHO'], ['CSKH', 'KHO']]) {
      const c = await openDetail('STAFF', perms);
      expect([...c.querySelectorAll('button')].some((b) => b.textContent === 'Đã nhận tiền')).toBe(false);
      expect(c.querySelector('section[aria-label="Xác nhận đã nhận tiền"]')).toBeNull();
    }
    const admin = await openDetail('ADMIN', []);
    expect([...admin.querySelectorAll('button')].some((b) => b.textContent === 'Đã nhận tiền')).toBe(true);
  });
});

// D1-05: marketing và kế toán là nhân viên (STAFF) có nhóm việc riêng, không cấp ADMIN. Mục ẩn chỉ là giao diện; API tự chặn.
describe('admin/page — nhóm việc MARKETING và KE_TOAN (D1-05)', () => {
  const navItems = (c: HTMLElement) => navLabels(c);
  const asStaff = (perms: string[]) => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: perms };
  };

  it('MARKETING: voucher, flash sale, chiến dịch, nội dung, cộng đồng, báo cáo — không có đơn hàng, tiền, người dùng, cấu hình', async () => {
    asStaff(['MARKETING']);
    const { container } = await mount();
    expect(navItems(container)).toEqual([
      'Hôm nay',
      'Báo cáo',
      'Xếp kệ',
      'Cặp Refill',
      'Cộng đồng',
      'Mã giảm giá',
      'Giờ vàng',
      'Chiến dịch',
      'Combo và mua kèm',
      'Đổi rác',
      'Câu hỏi thường gặp',
      'Bộ nội dung CTV',
      'Học viện CTV',
      'Mẫu thông báo',
    ]);
    expect(mocks.refundsCalls).toBe(0);
  });

  it('KE_TOAN (B18): đơn hàng, báo cáo, đối soát, hoàn tiền khách và sàn ngoài, thưởng và công nợ đại lý, rút tiền — không có voucher, người dùng, cấu hình, hoa hồng', async () => {
    asStaff(['KE_TOAN']);
    const { container } = await mount();
    expect(navItems(container)).toEqual([
      'Hôm nay',
      'Đơn hàng',
      'Báo cáo',
      'Hoàn tiền khách',
      'Tích điểm đơn sàn',
      'Đổi rác',
      'Đại lý',
      'Hoa hồng',
      'Đối tác',
    ]);
    expect(mocks.refundsCalls).toBeGreaterThan(0);
  });

  it.each([
    [['MARKETING'], 'reports', 'reportFunnel', ['Phễu mua', 'Nguồn khách']],
    [['MARKETING'], 'dashboard', 'reportFunnel', ['Phễu mua', 'Nguồn khách']],
    [['KE_TOAN'], 'analytics', 'reports', []],
  ])('Báo cáo, nhóm %j mở link ?tab=%s: vào %s, URL sửa theo, hàng tab đúng quyền', async (perms, from, to, tabNames) => {
    window.history.replaceState(null, '', `/admin?tab=${from}`);
    asStaff(perms);
    const { container } = await mount();
    await waitFor(() => window.location.search === `?tab=${to}`);
    expect(window.location.search).toBe(`?tab=${to}`);
    expect([...container.querySelectorAll('[role="tablist"][aria-label="Mục Báo cáo"] [role="tab"]')].map((t) => t.textContent)).toEqual(tabNames);
    expect(navLabel(container.querySelector('nav[aria-label="Mục quản trị"] button[aria-current="page"]')!)).toBe('Báo cáo');
  });

  it('KE_TOAN: mục Đại lý mở Công nợ, có tab Thưởng; link Hồ sơ và Lịch sử giá sang Công nợ, URL sửa theo, không gọi API chỉ dành cho ADMIN', async () => {
    const api = mockFetch({
      '/admin/dealer-credit-reports': { body: [] },
      '/admin/dealers/accounts': { body: { data: [], meta: { page: 1, limit: 20, total: 0 }, month: '2026-10', summary: { totalDebt: 0, debtors: 0 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    asStaff(['KE_TOAN']);
    try {
      for (const from of ['dealers', 'dealerPrices']) {
        window.history.replaceState(null, '', `/admin?tab=${from}`);
        const { container } = await mount();
        expect(window.location.search, from).toBe('?tab=dealerAccounts');
        const row = [...container.querySelectorAll('[data-dealer-tabs] [role="tab"]')];
        expect(row.map((t) => t.textContent!.replace(/\d+\+?$/, ''))).toEqual(['Công nợ', 'Thưởng']);
        expect(container.querySelector('[data-dealer-accounts]')).not.toBeNull();
      }
      expect(api.calls.filter((c) => /dealer-applications|dealer-tiers|dealer-price/.test(c.url))).toEqual([]);
      expect(mocks.dealerArgs).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe('mục "Hoa hồng" gộp Mức hoa hồng và Thuế', () => {
    const strip = (c: HTMLElement) => c.querySelector('[role="tablist"][aria-label="Mục Hoa hồng"]');
    const current = (c: HTMLElement) => c.querySelector('nav[aria-label="Mục quản trị"] button[aria-current="page"]')?.textContent;
    const menuButton = (c: HTMLElement) => [...c.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === 'Hoa hồng')!;
    const clicked = (c: HTMLElement, label: string) => act(() => [...strip(c)!.querySelectorAll('button')].find((b) => b.textContent === label)!.click());

    it('ADMIN: bấm mục mở Mức hoa hồng; đổi tab thì URL theo khoá cũ, mục menu vẫn sáng, tiêu điểm còn ở hàng tab', async () => {
      const { container } = await mount();
      act(() => (menuButton(container) as HTMLElement).click());
      await flush();
      expect(window.location.search).toBe('?tab=commissionRates');
      expect([...strip(container)!.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['Mức hoa hồng', 'Thuế']);
      const row = strip(container);
      const first = row!.querySelector<HTMLElement>('[role="tab"]')!;
      act(() => first.focus());
      act(() => void first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
      clicked(container, 'Thuế');
      await flush();
      expect(document.activeElement?.textContent).toBe('Thuế');
      expect(window.location.search).toBe('?tab=payouts');
      expect(current(container)).toBe('Hoa hồng');
      expect(strip(container)).toBe(row);
      expect(strip(container)!.querySelector('[aria-selected="true"]')!.textContent).toBe('Thuế');
    });

    it('ADMIN: link cũ ?tab=payouts mở thẳng tab Thuế', async () => {
      window.history.replaceState(null, '', '/admin?tab=payouts');
      const { container } = await mount();
      expect(strip(container)!.querySelector('[aria-selected="true"]')!.textContent).toBe('Thuế');
      expect(current(container)).toBe('Hoa hồng');
    });

    it('KE_TOAN: bấm mục vào thẳng Thuế, không có hàng tab, không lộ lối sang Mức hoa hồng', async () => {
      asStaff(['KE_TOAN']);
      const { container } = await mount();
      act(() => (menuButton(container) as HTMLElement).click());
      await flush();
      expect(window.location.search).toBe('?tab=payouts');
      expect(strip(container)).toBeNull();
      expect(container.textContent).not.toContain('Mức hoa hồng');
      expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toContain('Thuế');
    });

    it('KE_TOAN mở link ?tab=commissionRates của chủ gửi: sang tab Thuế, URL sửa theo, không gọi API mức hoa hồng', async () => {
      asStaff(['KE_TOAN']);
      const api = mockFetch({});
      vi.stubGlobal('fetch', vi.fn(api.fn));
      try {
        window.history.replaceState(null, '', '/admin?tab=commissionRates');
        await mount();
        await flush();
        expect(window.location.search).toBe('?tab=payouts');
        expect(api.calls.some((c) => c.url.includes('/admin/commission-rates'))).toBe(false);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('MARKETING không có quyền cả hai: không thấy mục, link cũ rơi về mục đầu', async () => {
      asStaff(['MARKETING']);
      window.history.replaceState(null, '', '/admin?tab=commissionRates');
      const { container } = await mount();
      await flush();
      expect(navItems(container)).not.toContain('Hoa hồng');
      expect(window.location.search).toBe('');
    });
  });

  it('tab Chiến dịch: ADMIN và nhân viên MARKETING mở được bằng ?tab=campaigns (tải danh sách /admin/campaigns); nhân viên CSKH thì không thấy mục và URL rơi về tab đầu', async () => {
    const api = mockFetch({ '/admin/campaigns': { body: [] } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    try {
      window.history.replaceState(null, '', '/admin?tab=campaigns');
      asStaff(['MARKETING']);
      const marketing = await mount();
      expect(navItems(marketing.container)).toContain('Chiến dịch');
      expect(marketing.container.textContent).toContain('Chưa có chiến dịch nào');
      expect(api.calls.some((c) => c.url.includes('/admin/campaigns'))).toBe(true);
      marketing.unmount();
      mounted = [];

      window.history.replaceState(null, '', '/admin?tab=campaigns');
      asStaff(['CSKH']);
      const cskh = await mount();
      expect(navItems(cskh.container)).not.toContain('Chiến dịch');
      expect(cskh.container.textContent).not.toContain('Chưa có chiến dịch nào');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('tab Combo và mua kèm: ADMIN và nhân viên MARKETING mở được bằng ?tab=bundles (tải /admin/bundles), đứng ngay sau Chiến dịch; nhân viên CSKH thì không thấy mục', async () => {
    const api = mockFetch({ '/admin/bundles': { body: [] } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    try {
      window.history.replaceState(null, '', '/admin?tab=bundles');
      asStaff(['MARKETING']);
      const marketing = await mount();
      const items = navItems(marketing.container);
      expect(items).toContain('Combo và mua kèm');
      expect(items.indexOf('Combo và mua kèm')).toBe(items.indexOf('Chiến dịch') + 1);
      expect(marketing.container.textContent).toContain('Chưa có combo hay mua kèm nào');
      expect(api.calls.some((c) => c.url.includes('/admin/bundles'))).toBe(true);
      marketing.unmount();
      mounted = [];

      window.history.replaceState(null, '', '/admin?tab=bundles');
      asStaff(['CSKH']);
      const cskh = await mount();
      expect(navItems(cskh.container)).not.toContain('Combo và mua kèm');
      expect(cskh.container.textContent).not.toContain('Chưa có combo hay mua kèm nào');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('tab Xếp kệ: nhân viên MARKETING mở được bằng ?tab=merchShelves (tải kệ Trang chủ từ /admin/merch-shelves); nhân viên CSKH thì không thấy mục', async () => {
    const api = mockFetch({
      '/admin/merch-shelves/shelf': { body: { key: 'home_featured', label: 'Trang chủ: Gợi ý hôm nay', version: 'v0', maxPins: 12, status: { enabled: false, curated: false }, pins: [] } },
      '/admin/merch-shelves/empty-entrances': { body: { checkedAt: '2026-11-18T00:00:00.000Z', entrances: [] } },
      '/admin/merch-shelves': { body: { status: { enabled: false, curated: false }, shelves: [] } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    try {
      window.history.replaceState(null, '', '/admin?tab=merchShelves');
      asStaff(['MARKETING']);
      const marketing = await mount();
      expect(navItems(marketing.container)).toContain('Xếp kệ');
      expect(marketing.container.textContent).toContain('Kệ chưa ghim món nào');
      expect(api.calls.some((c) => c.url.includes('/admin/merch-shelves/shelf?key=home_featured'))).toBe(true);
      marketing.unmount();
      mounted = [];
      const merchCalls = () => api.calls.filter((c) => c.url.includes('/admin/merch-shelves')).length;
      const before = merchCalls();

      window.history.replaceState(null, '', '/admin?tab=merchShelves');
      asStaff(['CSKH']);
      const cskh = await mount();
      expect(navItems(cskh.container)).not.toContain('Xếp kệ');
      expect(cskh.container.textContent).not.toContain('Kệ chưa ghim món nào');
      expect(merchCalls()).toBe(before);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ô tìm Hoàn tiền khách: KE_TOAN riêng bị che SĐT nên đòi đủ 10 số; KE_TOAN kiêm CSKH thấy đủ SĐT nên không đòi (cùng luật máy chủ)', async () => {
    const placeholder = (c: HTMLElement) => (c.querySelector('input[aria-label="Tìm khoản hoàn theo mã đơn hoặc SĐT khách"]') as HTMLInputElement).placeholder;
    window.history.replaceState(null, '', '/admin?tab=customerRefunds');
    asStaff(['KE_TOAN']);
    const masked = await mount();
    expect(placeholder(masked.container)).toBe('Mã đơn, đủ 10 số SĐT');
    masked.unmount();
    asStaff(['KE_TOAN', 'CSKH']);
    const full = await mount();
    expect(placeholder(full.container)).toBe('Mã đơn, SĐT');
  });

  it('ô tìm mục của nhân viên KE_TOAN: mục không có quyền không bao giờ hiện, gõ tên mục đó ra "Không có mục nào khớp"', async () => {
    asStaff(['KE_TOAN']);
    const { container } = await mount();
    const box = container.querySelector<HTMLInputElement>('nav[aria-label="Mục quản trị"] input[aria-label="Tìm mục quản trị"]')!;
    typeInto(box, 'cấu hình');
    expect(container.querySelector('nav[aria-label="Mục quản trị"]')!.textContent).toContain('Không có mục nào khớp');
    typeInto(box, 'lương');
    expect(navItems(container)).toEqual([]);
    typeInto(box, 'hoàn tiền');
    expect(navItems(container)).toEqual(['Hoàn tiền khách']);
  });

  it('KE_TOAN ở tab Đơn hàng: có Xuất CSV và nút "Đã nhận tiền", KHÔNG có nút trạng thái nào (huỷ, đóng gói…) hay thao tác kho', async () => {
    const unpaid = {
      id: 'o11',
      code: 'TB11',
      status: 'PENDING_PAYMENT',
      total: 250000,
      paymentMethod: 'BANK_TRANSFER',
      paymentStatus: 'UNPAID',
      fulfiller: 'TUBU',
      createdAt: '2026-10-14T01:00:00.000Z',
      items: [],
      allowedTransitions: [],
      canConfirmPayment: true,
    };
    asStaff(['KE_TOAN']);
    mocks.orders = [unpaid];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!.click());
    await flush();
    const labels = [...container.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(orderMenuItem(container, 'Xuất tệp')).not.toBeNull();
    expect(labels).toContain('Đã nhận tiền');
    for (const bad of ['Huỷ đơn', 'Đã đóng gói', 'Giao vận', 'Đã giao hàng', 'Xác nhận']) expect(labels).not.toContain(bad);
    expect(labels.some((l) => l.includes('Đẩy lại Pancake'))).toBe(false);
  });

  it('KE_TOAN mở link ?tab=config hay ?tab=coupons: rơi về mục đầu, không hiện cấu hình', async () => {
    asStaff(['KE_TOAN']);
    for (const tab of ['config', 'coupons', 'users']) {
      window.history.replaceState(null, '', `/admin?tab=${tab}`);
      const r = await mount();
      expect(r.container.textContent).not.toContain('Tất cả tham số');
      expect(r.container.querySelector('nav[aria-label="Mục quản trị"] button[aria-current="page"]')!.textContent).toContain('Hôm nay');
      r.unmount();
      mounted = [];
    }
  });
});

describe('admin/page — Việc cần xử lý (ADMINOPS-13)', () => {
  it('thẻ có việc hiện số và mở đúng hàng đợi; mục đang trống gom thành chip', async () => {
    const { container } = await mount();
    const card = container.querySelector('[data-inbox="pancakeAttention"]')!;
    expect(card.textContent).toContain('2');
    expect(card.textContent).toContain('Cần xử lý Pancake');
    expect(container.querySelector('[data-inbox="returnsPending"]')!.textContent).toContain('Yêu cầu đổi / trả chờ duyệt');
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Thu kèm đơn lệch với đơn')).toBe(false);
    openEmptyQueues(container);
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Thu kèm đơn lệch với đơn')).toBe(true);
    click(card);
    await flush();
    expect(window.location.search).toBe('?tab=orders&pancake=attention');
  });

  it.each([
    ['wasteToCount', 'Kiện đổi rác chờ đếm', 'requests', 'Kho cần đếm', 'listWasteRequests', { filter: 'TO_COUNT' }],
    ['wasteUnmatched', 'Kiện không rõ chủ', 'requests', 'Hàng không rõ chủ', 'listWasteUnmatched', undefined],
    ['wasteBlockedPending', 'Yêu cầu đổi rác của khách bị khoá', 'requests', 'Chờ vì khách bị khoá', 'listWasteRequests', { filter: 'CUSTOMER_BLOCKED' }],
    ['wastePointsPending', 'Điểm nhận chờ duyệt', 'points', 'Chờ duyệt', 'listWastePoints', { status: 'PENDING' }],
    ['wastePerksPending', 'Ưu đãi riêng chờ duyệt', 'points', 'Ưu đãi chờ duyệt', 'listWastePoints', { perkPending: true }],
    ['wasteTransitOverdue', 'Kiện gửi kho quá hạn xem lại', 'requests', 'Gửi kho quá hạn xem lại', 'listWasteRequests', { filter: 'TRANSIT_OVERDUE' }],
    ['wasteGiftOverdue', 'Quà quá hạn nhận', 'gifts', 'Quá hạn nhận', 'listGiftRedemptions', { status: 'READY', overdue: true }],
    ['wasteOrderMismatch', 'Thu kèm đơn lệch với đơn', 'requests', 'Mâu thuẫn với đơn', 'listWasteRequests', { filter: 'ORDER_MISMATCH' }],
  ] as const)('thẻ việc %s mở đúng hàng đợi, số trên thẻ khớp số dòng (13.2, D3)', async (key, title, section, chip, fn, query) => {
    const { container } = await mount();
    openEmptyQueues(container);
    const target =
      container.querySelector<HTMLElement>(`[data-inbox="${key}"]`) ??
      [...container.querySelectorAll('button')].find((b) => b.textContent === title)!;
    click(target);
    await flush();
    expect(window.location.search).toBe('?tab=waste');
    expect(container.querySelector('[data-waste-section]')!.getAttribute('data-waste-section')).toBe(section);
    const pressed = [...container.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent ?? '');
    const picked = [...container.querySelectorAll<HTMLSelectElement>('[data-waste-section] select[aria-label="Trạng thái"]')].map((s) => s.selectedOptions[0]?.textContent ?? '');
    expect([...pressed, ...picked].some((t) => t.includes(chip))).toBe(true);
    expect(mocks.wasteArgs.some((a) => a[0] === fn && (query === undefined || JSON.stringify(a[1]) === JSON.stringify(query)))).toBe(true);
  });

  // R4-ADMIN-3: thẻ đếm chờ đối soát + chờ chuyển khoản + đang chuyển khoản; bấm vào trước đây mở bộ lọc chỉ "Chờ chuyển khoản".
  it('thẻ Hoàn tiền khách nêu đủ ba loại việc, bấm vào mở hàng đợi lọc "Đang mở" (cùng tập với số trên thẻ và huy hiệu tab)', async () => {
    const { container } = await mount();
    const card = container.querySelector('[data-inbox="customerRefunds"]')!;
    expect(card.textContent).toContain('4');
    expect(card.textContent).toContain('Chờ đối soát, chờ chuyển khoản hoặc đang chuyển khoản');
    const badgeCalls = mocks.refundsArgs.filter((a) => a[2] === 1);
    expect(badgeCalls.length).toBeGreaterThan(0);
    for (const a of badgeCalls) expect(a[0]).toBe('OPEN');
    mocks.refundsArgs = [];
    click(card);
    await flush();
    expect(window.location.search).toBe('?tab=customerRefunds');
    expect(mocks.refundsArgs.some((a) => a[0] === 'OPEN' && a[2] === 20)).toBe(true);
    const selected = container.querySelector<HTMLSelectElement>('select[aria-label="Lọc theo trạng thái"]')!;
    expect(selected.value).toBe('OPEN');
    expect(selected.selectedOptions[0]!.textContent).toBe('Đang mở');
  });
});

describe('admin/page — thẻ "Hàng trả chờ nhận về kho" mở đúng danh sách (R2-ADMINOPS-4)', () => {
  const returnsFilter = (c: HTMLElement) =>
    c.querySelector<HTMLSelectElement>('select[aria-label="Lọc yêu cầu đổi/trả theo trạng thái"]')!;

  it('bấm thẻ → tab Đổi/Trả lọc "Chờ nhận hàng về", không phải danh sách chờ duyệt', async () => {
    const { container } = await mount();
    click(container.querySelector('[data-inbox="returnsToReceive"]')!);
    await flush();
    expect(returnsFilter(container).value).toBe('TO_RECEIVE');
    expect(returnsFilter(container).selectedOptions[0]!.textContent).toBe('Chờ nhận hàng về');
    expect(mocks.returnsArgs.at(-1)).toEqual(['TO_RECEIVE', 1, undefined, 'asc', undefined]);
  });

  it('mở từ thẻ "chờ nhận về" rồi F5: link mang status=TO_RECEIVE nên mở lại đúng bộ lọc đó', async () => {
    const first = await mount();
    click(first.container.querySelector('[data-inbox="returnsToReceive"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=returns&status=TO_RECEIVE');
    first.unmount();
    mounted = mounted.filter((m) => m !== first);
    const again = await mount();
    await flush();
    expect(returnsFilter(again.container).value).toBe('TO_RECEIVE');
  });

  it('thẻ "chờ duyệt" vẫn mở danh sách REQUESTED', async () => {
    const { container } = await mount();
    click(container.querySelector('[data-inbox="returnsPending"]')!);
    await flush();
    expect(returnsFilter(container).value).toBe('REQUESTED');
    expect(mocks.returnsArgs.at(-1)).toEqual(['REQUESTED', 1, undefined, 'asc', undefined]);
  });

  it('nhân viên chỉ có nhóm KHO mở tab Đổi/Trả: mặc định danh sách chờ nhận hàng về', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    window.history.replaceState(null, '', '/admin?tab=returns');
    const { container } = await mount();
    expect(returnsFilter(container).value).toBe('TO_RECEIVE');
    expect(mocks.returnsArgs.every((a) => a[0] === 'TO_RECEIVE')).toBe(true);
  });
});

describe('admin/page — Đơn hàng: xuất CSV đầy đủ, lọc ngày, gian hàng tự giao, chi tiết trên điện thoại', () => {
  const merchantOrder = {
    id: 'o5',
    code: 'TF5',
    status: 'CONFIRMED',
    total: 230000,
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    fulfiller: 'MERCHANT',
    fulfillerStorefront: { title: 'Mật ong Linh' },
    createdAt: '2026-10-02T03:00:00.000Z',
    user: { fullName: 'Khách C', phone: '0933333333' },
    items: [{ id: 'i1', productName: 'Mật ong rừng', variationName: '500ml', unitPrice: 230000, quantity: 1, total: 230000 }],
  };

  it('Xuất CSV gửi đủ bộ lọc kể cả khoảng ngày (ADMINOPS-12), báo đã tải mọi đơn khớp lọc', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&pancake=unsynced');
    const { container } = await mount();
    expect(container.querySelector('input[aria-label="Từ ngày"]')).toBeNull();
    selectValue(orderPeriodSelect(container), 'custom');
    const from = container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]')!;
    expect(from.placeholder).toBe('dd/mm/yyyy');
    typeInto(from, '01102026');
    typeInto(container.querySelector('input[aria-label="Đến ngày"]'), '14102026');
    await flush();
    expect(from.value).toBe('01/10/2026');
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, 'unsynced', '2026-10-01', '2026-10-14', {});
    click(orderMenuItem(container, 'Xuất tệp'));
    await flush();
    expect(mocks.downloadOrders).toHaveBeenCalledWith({
      status: undefined,
      search: undefined,
      recycling: undefined,
      invoice: undefined,
      pancake: 'unsynced',
      from: '2026-10-01',
      to: '2026-10-14',
    });
    expect(container.textContent).toContain('mọi đơn khớp bộ lọc, không chỉ trang đang xem');
  });

  it('khung giờ trong ngày (tubu-w127): ô giờ chỉ hiện khi có ngày, gửi YYYY-MM-DDTHH:mm xuống danh sách và CSV, đổi ngày nhanh thì xoá giờ', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    selectValue(orderPeriodSelect(container), 'custom');
    expect(container.querySelector('input[aria-label="Từ giờ"]')).toBeNull();
    typeInto(container.querySelector('input[aria-label="Từ ngày"]'), '12122026');
    typeInto(container.querySelector('input[aria-label="Đến ngày"]'), '12122026');
    await flush();
    typeInto(container.querySelector('input[aria-label="Từ giờ"]'), '20:00');
    typeInto(container.querySelector('input[aria-label="Đến giờ"]'), '22:30');
    await flush();
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, undefined, '2026-12-12T20:00', '2026-12-12T22:30', {});
    click(orderMenuItem(container, 'Xuất tệp'));
    await flush();
    expect(mocks.downloadOrders).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-12-12T20:00', to: '2026-12-12T22:30' }));
    // Giờ bắt đầu sau giờ kết thúc trong cùng ngày: báo lỗi, khoá xuất.
    typeInto(container.querySelector('input[aria-label="Từ giờ"]'), '23:00');
    await flush();
    expect(container.textContent).toContain('Ngày bắt đầu phải trước ngày kết thúc.');
    // Chọn lại "Mọi ngày" xoá luôn giờ.
    selectValue(orderPeriodSelect(container), '');
    await flush();
    expect(container.querySelector('input[aria-label="Từ ngày"]')).toBeNull();
    expect(container.querySelector('input[aria-label="Từ giờ"]')).toBeNull();
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, undefined, undefined, undefined, {});
  });

  it('bộ lọc loại đơn / thanh toán / thứ tự gửi xuống danh sách và file CSV (CSV không nhận thứ tự)', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    await openMoreFilters(container);
    selectValue(drawerSelect('Lọc đơn theo loại đơn'), 'dealer');
    selectValue(drawerSelect('Lọc đơn theo tình trạng thanh toán'), 'UNPAID');
    selectValue(drawerSelect('Thứ tự sắp xếp theo ngày đặt'), 'asc');
    await flush();
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, undefined, undefined, undefined, {
      kind: 'dealer',
      payment: 'UNPAID',
      order: 'asc',
    });
    expect(activeFilters(container).map((b) => b.textContent)).toEqual(['Đơn đại lý', 'Chưa thanh toán', 'Cũ nhất trước']);
    click(orderMenuItem(container, 'Xuất tệp'));
    await flush();
    const sent = mocks.downloadOrders.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(sent).toMatchObject({ kind: 'dealer', payment: 'UNPAID' });
    expect(sent).not.toHaveProperty('order');
  });

  it('đổi bộ lọc mới đưa danh sách về trang 1', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    mocks.orders = Array.from({ length: 3 }, (_, i) => ({ ...merchantOrder, id: `o${i}`, code: `TF${i}` }));
    const { container } = await mount();
    await openMoreFilters(container);
    selectValue(drawerSelect('Lọc đơn theo nền tảng đặt'), 'web');
    await flush();
    expect(mocks.listOrders.mock.calls.at(-1)![0]).toBe(1);
    expect(mocks.listOrders.mock.calls.at(-1)![9]).toEqual({ platform: 'web' });
  });

  it('khoảng ngày ngược: báo lỗi, không gọi API với khoảng đó, khoá nút xuất', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    selectValue(orderPeriodSelect(container), 'custom');
    typeInto(container.querySelector('input[aria-label="Từ ngày"]'), '14102026');
    typeInto(container.querySelector('input[aria-label="Đến ngày"]'), '01102026');
    await flush();
    expect(container.textContent).toContain('Ngày bắt đầu phải trước ngày kết thúc.');
    expect(mocks.listOrders).not.toHaveBeenCalledWith(1, undefined, undefined, undefined, 20, undefined, undefined, '2026-10-14', '2026-10-01', {});
    expect(orderMenuItem(container, 'Xuất tệp')!.disabled).toBe(true);
    expect(orderMenuItem(container, 'In phiếu soạn')!.disabled).toBe(true);
  });

  it('đơn gian hàng tự giao có huy hiệu "Gian hàng tự giao" ở danh sách', async () => {
    mocks.orders = [merchantOrder];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    const badge = [...container.querySelectorAll('span')].find((x) => x.textContent === 'Gian hàng tự giao')!;
    expect(badge.getAttribute('title')).toBe('Mật ong Linh');
    expect(badge.className).toContain('bg-info-bg');
  });

  it('390px: bấm vào dòng mở ngăn kéo chi tiết đơn thay vì mở rộng trong bảng cuộn ngang', async () => {
    const mm = vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('max-width'),
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    window.matchMedia = mm as unknown as typeof window.matchMedia;
    try {
      mocks.orders = [merchantOrder];
      window.history.replaceState(null, '', '/admin?tab=orders');
      const { container } = await mount();
      // R-70: điện thoại không dùng bảng cuộn ngang (cắt mất cột Tổng tiền) mà mỗi đơn một thẻ.
      expect(container.querySelector('table')).toBeNull();
      const cards = container.querySelectorAll('[data-orders-cards] > li');
      expect(cards).toHaveLength(1);
      expect(cards[0]!.textContent).toContain('TF5');
      expect(cards[0]!.textContent).toContain('Đã xác nhận');
      act(() => (cards[0]!.querySelector('button') as HTMLElement).click());
      await flush();
      const dialog = document.body.querySelector('[role="dialog"]')!;
      expect(dialog.textContent).toContain('Đơn TF5');
      expect(dialog.textContent).toContain('Sản phẩm trong đơn');
      expect(dialog.textContent).toContain('Mật ong rừng');
      act(() => (dialog.querySelector('button[aria-label="Đóng"]') as HTMLButtonElement).click());
      await flush();
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });
});

describe('admin/page — chi tiết người dùng (ADMINOPS-11)', () => {
  const DETAIL = {
    user: {
      id: 'u1',
      fullName: 'Nguyễn An',
      phone: '0944444444',
      email: null,
      role: 'STAFF',
      staffPermissions: ['CSKH'],
      referralCode: 'AN1',
      pointsBalance: 12,
      pointsConvertedBalance: 0,
      walletBalance: 50000,
      isBlocked: false,
      blockedAt: null,
      blockedReason: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      tier: null,
    },
    orders: {
      items: [{ id: 'o1', code: 'TT1', status: 'DELIVERED', paymentMethod: 'COD', paymentStatus: 'PAID', total: 120000, createdAt: '2026-10-01T00:00:00.000Z', fulfiller: 'TUBU' }],
      total: 1,
    },
    wallet: [{ id: 'w1', delta: 50000, balanceAfter: 50000, type: 'REFUND', refType: null, refId: null, reason: 'Hoàn đơn TT0', createdAt: '2026-10-02T00:00:00.000Z' }],
    points: [{ id: 'p1', delta: 12, reason: 'ORDER_DELIVERED:TT1', refType: null, refId: null, lot: 'STANDARD', expiresAt: null, createdAt: '2026-10-02T00:00:00.000Z' }],
    roleHistory: [{ id: 'e1', kind: 'ROLE', fromValue: 'CUSTOMER', toValue: 'STAFF', reason: null, actorId: 'a1', actorName: 'Chủ shop', createdAt: '2026-10-03T00:00:00.000Z' }],
    blockHistory: [{ id: 'e2', kind: 'BLOCK', fromValue: null, toValue: null, reason: 'bom hàng', actorId: 'a1', actorName: 'Chủ shop', createdAt: '2026-10-04T00:00:00.000Z' }],
    grants: [],
  };

  it('bấm tên mở ngăn kéo: đơn, sổ ví, Điểm Xanh, lịch sử vai trò và khoá; ADMIN thấy ô nhóm việc của nhân viên', async () => {
    mocks.userDetail.mockResolvedValue(DETAIL);
    window.history.replaceState(null, '', '/admin?tab=users');
    const { container } = await mount();
    click(container.querySelector('button[aria-label="Xem chi tiết Nguyễn An"]'));
    await flush();
    expect(mocks.userDetail).toHaveBeenCalledWith('u1');
    const dialog = document.body.querySelector('[role="dialog"]')!;
    const text = dialog.textContent ?? '';
    expect(text).toContain('TT1');
    expect(text).toContain('Hoàn đơn TT0');
    expect(text).toContain('Tích điểm từ đơn hàng · TT1');
    expect(text).toContain('Vai trò Khách hàng → Nhân viên');
    expect(text).toContain('Khoá tài khoản');
    expect(text).toContain('bom hàng');
    const boxes = [...dialog.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    // CSKH, Kho, Marketing, Kế toán (D1-05).
    expect(boxes.map((b) => b.checked)).toEqual([true, false, false, false]);
  });

  it('Xuất CSV người dùng tải mọi người khớp tìm kiếm qua API', async () => {
    window.history.replaceState(null, '', '/admin?tab=users');
    const { container } = await mount();
    pickFromAddMenu(container, 'Xuất CSV người dùng');
    await flush();
    expect(mocks.downloadUsers).toHaveBeenCalledWith(undefined, false);
    expect(container.textContent).toContain('mọi người dùng khớp tìm kiếm');
  });
});

// R4-ADMIN-1 / R4-ADMIN-2: đơn huỷ chọn nhận về ngân hàng lật REFUNDED ngay, tiền còn ở hàng đợi chuyển khoản tay. Danh sách,
// chi tiết và ngăn kéo 390px phải nói "Đang hoàn tiền" như khách thấy, kèm khoản hoàn và nơi nhận.
describe('admin/page — trạng thái hoàn tiền thật của đơn', () => {
  const refundOrder = (code: string, refundStatus: 'PENDING' | 'PROCESSING' | 'COMPLETED') => ({
    id: `id-${code}`,
    code,
    status: 'CANCELLED',
    type: 'RETAIL',
    total: 178000,
    paymentMethod: 'BANK_TRANSFER',
    paymentStatus: 'REFUNDED',
    createdAt: '2026-10-14T13:52:00.000Z',
    user: { fullName: 'Khách Hoàn', phone: '0933333333' },
    items: [],
    customerRefunds: [
      {
        id: `r-${code}`,
        kind: 'CANCEL',
        method: 'MANUAL_TRANSFER',
        status: refundStatus,
        amount: 178000,
        createdAt: '2026-10-14T13:53:00.000Z',
        completedAt: refundStatus === 'COMPLETED' ? '2026-10-14T15:00:00.000Z' : null,
      },
    ],
  });

  it('cột Thanh toán: "Đang hoàn tiền" (tông cảnh báo) khi khoản chuyển khoản Chờ/Đang chuyển, "Đã hoàn tiền" khi đã chuyển', async () => {
    mocks.orders = [refundOrder('TUBU1', 'PENDING'), refundOrder('TUBU2', 'PROCESSING'), refundOrder('TUBU3', 'COMPLETED')];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    const rows = [...container.querySelectorAll('tbody tr')];
    const cell = (i: number) => rows[i]!.querySelector('td.md\\:table-cell [data-payment-short]')!;
    expect(cell(0).textContent).toBe('Đang hoàn tiền');
    expect(cell(0).className).toContain('text-warning-fg');
    expect(cell(1).textContent).toBe('Đang hoàn tiền');
    expect(cell(2).textContent).toBe('Đã hoàn tiền');
    expect(cell(2).className).not.toContain('text-warning-fg');
  });

  it('mở chi tiết: dòng Thanh toán + khoản hoàn (loại, số tiền, trạng thái, nơi nhận), không lộ tài khoản ngân hàng', async () => {
    mocks.orders = [refundOrder('TUBU1', 'PENDING')];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!);
    await flush();
    const box = container.querySelector('[data-order-payment]')!;
    expect(box.textContent).toContain('Thanh toán:');
    expect(box.querySelector('[data-payment-status]')!.textContent).toBe('Đang hoàn tiền');
    const refund = box.querySelector('[data-order-refund="PENDING"]')!;
    expect(refund.textContent).toContain('Khoản hoàn (Huỷ đơn)');
    expect(refund.textContent).toContain('178.000');
    expect(refund.textContent).toContain('Chờ chuyển khoản');
    expect(refund.textContent).toContain('về tài khoản ngân hàng');
    expect(box.textContent).toContain('Hoàn tiền khách');
  });

  it('390px: dòng đơn hiện tình trạng thanh toán dưới mã đơn, ngăn kéo có dòng Thanh toán và khoản hoàn; ô tìm có nhãn và gợi ý ngắn', async () => {
    const mm = vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('max-width'),
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    window.matchMedia = mm as unknown as typeof window.matchMedia;
    try {
      mocks.orders = [refundOrder('TUBU2', 'PROCESSING')];
      window.history.replaceState(null, '', '/admin?tab=orders');
      const { container } = await mount();
      const narrowBlock = container.querySelector('[data-orders-cards] > li')!;
      expect(narrowBlock.querySelector('[data-payment-short]')!.textContent).toBe('Đang hoàn tiền');
      const search = container.querySelector('form input[type="text"]') as HTMLInputElement;
      expect(search.getAttribute('aria-label')).toContain('tên người nhận');
      expect(search.placeholder.length).toBeLessThanOrEqual(20);

      act(() => (container.querySelector('[data-orders-cards] > li button') as HTMLElement).click());
      await flush();
      const dialog = document.body.querySelector('[role="dialog"]')!;
      expect(dialog.querySelector('[data-payment-status]')!.textContent).toBe('Đang hoàn tiền');
      expect(dialog.querySelector('[data-order-refund="PROCESSING"]')!.textContent).toContain('Đang chuyển khoản');
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it('cột Khách hàng hiện người nhận khi khác tên tài khoản, để kết quả tìm theo tên người nhận đọc được', async () => {
    mocks.orders = [
      { ...refundOrder('TUBU1', 'PENDING'), shippingAddress: { recipient: 'Nguyễn Thị Mẹ Chồng', phone: '0911222333' } },
      { ...refundOrder('TUBU2', 'PENDING'), shippingAddress: { recipient: ' Khách Hoàn ', phone: '0933333333' } },
      { ...refundOrder('TUBU3', 'PENDING'), shippingAddress: null },
    ];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows[0]!.querySelector('[data-order-recipient]')!.textContent).toBe('Nhận: Nguyễn Thị Mẹ Chồng · 0911222333');
    expect(rows[1]!.querySelector('[data-order-recipient]')).toBeNull();
    expect(rows[2]!.querySelector('[data-order-recipient]')).toBeNull();
  });

  it('đơn chờ đóng gói hiện ghi chú của khách ngay ở dòng, đơn đã đi thì không', async () => {
    mocks.orders = [
      { ...refundOrder('TUBU1', 'PENDING'), status: 'CONFIRMED', note: 'không giao' },
      { ...refundOrder('TUBU2', 'PENDING'), status: 'CONFIRMED', note: null },
      { ...refundOrder('TUBU3', 'PENDING'), status: 'DELIVERED', note: 'giao giờ hành chính' },
      { ...refundOrder('TUBU4', 'PENDING'), status: 'CONFIRMED', note: 'Đơn đặt định kỳ (Subscribe & Save)' },
    ];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows[0]!.querySelector('[data-order-note]')!.textContent).toBe('Khách ghi: không giao');
    expect(rows[1]!.querySelector('[data-order-note]')).toBeNull();
    expect(rows[2]!.querySelector('[data-order-note]')).toBeNull();
    expect(rows[3]!.querySelector('[data-order-note]')).toBeNull();
  });
});

describe('admin/page — Cộng đồng và hoá đơn VAT trên "Việc cần xử lý" (launch review D1-08, D1-17)', () => {
  it('thẻ lệnh rút cũ đã duyệt chờ "Đã chi" mở tab Thuế của mục Hoa hồng', async () => {
    const { container } = await mount();
    const card = container.querySelector('[data-inbox="payoutsToPay"]')!;
    expect(card.textContent).toContain('Lệnh rút ngân hàng cũ chờ chi');
    expect(card.textContent).toContain('2');

    click(card);
    await flush();

    expect(window.location.search).toBe('?tab=payouts');
  });

  const stubFeed = () => {
    const api = mockFetch({
      '/feed/admin/reports': { body: [{ id: 'r1', reporterId: 'u9', targetType: 'POST', targetId: 'a2', reason: 'Quảng cáo', status: 'OPEN', createdAt: '2026-10-27T03:00:00.000Z', target: { kind: 'POST', author: 'Quân', title: null, excerpt: 'Mua hàng giá rẻ', alreadyHandled: false, postId: 'a2' } }] },
      '/feed/admin/pending': { body: [{ id: 'p1', kind: 'SHOWCASE', title: 'Ban công', body: 'Khoe vườn', images: [], author: 'Lan', category: null, createdAt: '2026-10-17T03:00:00.000Z' }] },
      '/feed/admin/unanswered': { body: [{ id: 'q1', title: 'Cây khô lá', excerpt: 'Khô lá', createdAt: '2026-10-15T03:00:00.000Z', author: 'Bình', category: null, waitingHours: 52 }] },
      '/feed/admin/published': { body: { items: [], nextCursor: null } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    return api;
  };
  afterEach(() => vi.unstubAllGlobals());

  const navItems = (c: HTMLElement) => navLabels(c);
  const activeChip = (c: HTMLElement) => c.querySelector('[role="group"][aria-label="Mục kiểm duyệt cộng đồng"] [aria-pressed="true"]')!.textContent;

  it('thẻ bài chờ duyệt mở tab Cộng đồng ở danh sách chờ duyệt', async () => {
    stubFeed();
    const { container } = await mount();
    const card = container.querySelector('[data-inbox="communityPending"]')!;
    expect(card.textContent).toContain('3');
    expect(card.textContent).toContain('Bài cộng đồng chờ duyệt');

    click(card);
    await waitFor(() => (container.textContent ?? '').includes('Ban công'));

    expect(window.location.search).toBe('?tab=community');
    expect(activeChip(container)).toBe('Chờ duyệt');
    expect(container.textContent).toContain('Ban công');
  });

  it('thẻ báo cáo vi phạm mở thẳng danh sách "Báo cáo vi phạm" (R-75)', async () => {
    stubFeed();
    const { container } = await mount();

    click(container.querySelector('[data-inbox="communityReports"]')!);
    await waitFor(() => (container.textContent ?? '').includes('Mua hàng giá rẻ'));

    expect(window.location.search).toBe('?tab=community');
    expect(activeChip(container)).toContain('Báo cáo');
    expect(container.textContent).toContain('Mua hàng giá rẻ');
  });

  it('thẻ câu hỏi chưa ai trả lời mở thẳng danh sách "Chưa trả lời"', async () => {
    stubFeed();
    const { container } = await mount();

    click(container.querySelector('[data-inbox="communityUnanswered"]')!);
    await flush();

    expect(window.location.search).toBe('?tab=community');
    expect(activeChip(container)).toBe('Chưa trả lời');
    expect(container.textContent).toContain('Cây khô lá');
  });

  it('thẻ hoá đơn VAT chờ xuất mở tab Đơn hàng với bộ lọc "VAT chờ xuất" đã chọn', async () => {
    const { container } = await mount();
    const card = container.querySelector('[data-inbox="invoicePending"]')!;
    expect(card.textContent).toContain('Hoá đơn VAT chờ xuất');

    click(card);
    await flush();

    expect(window.location.search).toBe('?tab=orders&invoice=pending');
    expect(mocks.listOrders.mock.lastCall![5]).toBe('pending');
    expect(activeFilters(container).map((b) => b.textContent)).toEqual(['Hoá đơn chờ xuất']);
    await openMoreFilters(container);
    expect(selectedText(drawerSelect('Lọc đơn yêu cầu hoá đơn VAT'))).toContain('Hoá đơn chờ xuất');
  });

  it('mục Đơn ngoài app: ADMIN và CSKH mở được từ link ?tab=externalOrders (ADMIN có nút xem payload), KHO thì không', async () => {
    const api = mockFetch({
      '/admin/external-orders/sources': { body: { sources: [], truncated: false } },
      '/admin/external-orders/stalls': { body: { openDays: 3, returningDays: 10, open: 0, returning: 0, shops: [] } },
      '/admin/external-orders?': {
        body: {
          data: [{ id: 'x1', pancakeOrderId: '910001', source: 'MARKETPLACE', channel: 'shopee', sourceKey: '-3|a|-3', trackingCode: 'SPXVN0123456789', trackingCodes: [], marketplaceOrderSn: null, phone: null, goodsValue: 1000, pancakeStatus: 3, status: 'DELIVERED', pancakeUpdatedAt: null, deliveredAt: null, firstSeenAt: '2026-10-13T08:31:00.000Z' }],
          meta: { page: 1, limit: 20, total: 1 },
        },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    window.history.replaceState(null, '', '/admin?tab=externalOrders');
    const admin = await mount();
    expect(navItems(admin.container)).toContain('Đơn ngoài app');
    expect(admin.container.querySelector('h2')!.textContent).toBe('Đơn ngoài app');
    expect([...admin.container.querySelectorAll('button')].some((b) => b.textContent === 'Xem dữ liệu gốc Pancake')).toBe(true);
    admin.unmount();
    mounted = [];

    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH'] };
    window.history.replaceState(null, '', '/admin?tab=externalOrders');
    const cskh = await mount();
    expect(navItems(cskh.container)).toContain('Đơn ngoài app');
    expect(cskh.container.querySelector('h2')!.textContent).toBe('Đơn ngoài app');
    expect([...cskh.container.querySelectorAll('button')].some((b) => b.textContent === 'Xem dữ liệu gốc Pancake')).toBe(false);
    cskh.unmount();
    mounted = [];

    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    window.history.replaceState(null, '', '/admin?tab=externalOrders');
    const kho = await mount();
    expect(navItems(kho.container)).not.toContain('Đơn ngoài app');
    expect(kho.container.textContent).not.toContain('Nguồn đã thấy');
  });

  it('mục Tích điểm đơn sàn: ADMIN, CSKH và KE_TOAN (chỉ xem) mở được; KHO thì không; khoá hộp việc externalPoints mở đúng tab', async () => {
    const api = mockFetch({
      [EXTERNAL_FUNNEL_PATH]: { body: EXTERNAL_FUNNEL },
      '/admin/external-claims/attempts?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
      '/admin/external-claims?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    window.history.replaceState(null, '', '/admin?tab=externalClaims');
    const admin = await mount();
    expect(navItems(admin.container)).toContain('Tích điểm đơn sàn');
    expect(admin.container.querySelector('h2')!.textContent).toBe('Tích điểm đơn sàn');
    expect(admin.container.querySelector('[data-external-stats] summary')?.textContent).toBe('Số liệu tích điểm đơn sàn');
    expect(admin.container.querySelector('[data-external-setup] summary')?.textContent).toBe('Cài đặt và thẻ in mã QR');
    admin.unmount();
    mounted = [];

    for (const perms of [['CSKH'], ['KE_TOAN']]) {
      mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
      mocks.access = { role: 'STAFF', staffPermissions: perms };
      window.history.replaceState(null, '', '/admin?tab=externalClaims');
      const r = await mount();
      expect(navItems(r.container)).toContain('Tích điểm đơn sàn');
      expect(r.container.querySelector('h2')!.textContent).toBe('Tích điểm đơn sàn');
      expect(r.container.querySelector('[data-external-stats]')).not.toBeNull();
      expect(r.container.querySelector('[data-external-setup]')).toBeNull();
      r.unmount();
      mounted = [];
    }

    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    window.history.replaceState(null, '', '/admin?tab=externalClaims');
    const kho = await mount();
    expect(navItems(kho.container)).not.toContain('Tích điểm đơn sàn');
  });

  it('nút Ghim/Bỏ ghim chỉ hiện cho ADMIN: CSKH vào tab Cộng đồng không thấy nút ghim (API chỉ cho ADMIN ghim)', async () => {
    const api = mockFetch({
      '/feed/admin/pending': { body: [] },
      '/feed/admin/unanswered': { body: [] },
      '/feed/admin/published': {
        body: { items: [{ id: 'a2', kind: 'MANUAL', title: null, excerpt: 'Chia sẻ nhỏ.', author: 'Quân', category: null, createdAt: '2026-10-16T04:00:00.000Z', isPinned: false, likeCount: 0, commentCount: 0 }], nextCursor: null },
      },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const published = (c: HTMLElement) => [...c.querySelectorAll('button')].find((b) => b.textContent === 'Đã đăng')!;
    const rowButtons = (c: HTMLElement) => [...c.querySelectorAll('[data-post="a2"] button')].map((b) => b.textContent);

    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH'] };
    window.history.replaceState(null, '', '/admin?tab=community');
    const cskh = await mount();
    click(published(cskh.container));
    await flush();
    expect(rowButtons(cskh.container)).toEqual(['Ẩn']);
    cskh.unmount();
    mounted = [];

    mocks.auth = { user: { id: 'u-admin', role: 'ADMIN' }, status: 'authenticated', initialized: true };
    window.history.replaceState(null, '', '/admin?tab=community');
    const admin = await mount();
    click(published(admin.container));
    await flush();
    expect(rowButtons(admin.container)).toEqual(['Ghim', 'Ẩn']);
  });

  it('CSKH có mục Cộng đồng và vào được từ link ?tab=community; KHO thì không (link rơi về mục đầu)', async () => {
    stubFeed();
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH'] };
    window.history.replaceState(null, '', '/admin?tab=community');
    const cskh = await mount();
    expect(navItems(cskh.container)).toContain('Cộng đồng');
    expect(cskh.container.querySelector('h2')!.textContent).toBe('Cộng đồng');
    cskh.unmount();
    mounted = [];

    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    window.history.replaceState(null, '', '/admin?tab=community');
    const kho = await mount();
    expect(navItems(kho.container)).not.toContain('Cộng đồng');
    expect(kho.container.querySelector('[aria-label="Mục kiểm duyệt cộng đồng"]')).toBeNull();
  });
});

// UAT 2026-10-20 gói ui-admin-2 (D7-08/12/13/19/22/23/25, D8-10, P3 GrantRoleForm và DealerRow).
describe('admin/page — UAT ui-admin-2', () => {
  const typeText = (el: Element | null, v: string) => typeInto(el, v);
  const labelOf = (root: ParentNode, text: string) =>
    [...root.querySelectorAll('label')].find((l) => (l.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(text));
  const configSection = (c: HTMLElement) => [...c.querySelectorAll('h2')].find((h) => h.textContent === 'Tất cả tham số (JSON)')!.parentElement!;
  const keysShown = (c: HTMLElement) =>
    [...configSection(c).querySelectorAll('span.break-all')].filter((s) => !s.closest('[hidden]')).map((s) => s.textContent);

  describe('D7-08: tab Cấu hình có ô tìm và nhóm theo tiền tố khoá', () => {
    const ROWS = [
      { key: 'affiliate.commission_rate', value: 0.08, description: 'Tỷ lệ hoa hồng', category: 'affiliate' },
      { key: 'affiliate.hold_days', value: 10, description: 'Số ngày giữ hoa hồng', category: 'affiliate' },
      { key: 'loyalty.earn_rate', value: 0.02, description: 'Tỷ lệ cộng điểm', category: 'loyalty' },
      { key: 'shipping.flat_fee', value: 19000, description: 'Phí giao đồng giá', category: 'shipping' },
      { key: 'standalone_flag', value: true, description: 'Cờ lẻ', category: 'misc' },
    ];
    const open = async () => {
      mocks.config = ROWS;
      window.history.replaceState(null, '', '/admin?tab=config#cai-dat-ky-thuat');
      const r = await mount();
      for (const b of configSection(r.container).querySelectorAll('h3 button')) click(b);
      return r;
    };

    it('ô "Tìm khoá cấu hình": gõ "affiliate" thì chỉ còn các khoá affiliate.*', async () => {
      const { container } = await open();
      expect(keysShown(container)).toHaveLength(5);
      const search = container.querySelector('input[aria-label="Tìm khoá cấu hình"]');
      expect(search).not.toBeNull();
      typeText(search, 'affiliate');
      await flush();
      expect(keysShown(container)).toEqual(['affiliate.commission_rate', 'affiliate.hold_days']);
    });

    it('tìm theo mô tả, không phân biệt hoa thường và dấu; không khớp thì báo rõ', async () => {
      const { container } = await open();
      const search = container.querySelector('input[aria-label="Tìm khoá cấu hình"]');
      typeText(search, 'PHI GIAO');
      await flush();
      expect(keysShown(container)).toEqual(['shipping.flat_fee']);
      typeText(search, 'không-có-khoá-này');
      await flush();
      expect(keysShown(container)).toEqual([]);
      expect(configSection(container).textContent).toContain('Không có khoá nào khớp');
    });

    it('chữ Đ hoa trong mô tả vẫn khớp khi gõ không dấu: "diem xanh" ra khoá có "Trần Điểm Xanh"', async () => {
      mocks.config = [
        ...ROWS,
        { key: 'loyalty.monthly_cap', value: 100, description: 'Trần Điểm Xanh mỗi tháng', category: 'loyalty' },
        { key: 'order.min_total', value: 1, description: 'Đơn tối thiểu', category: 'order' },
      ];
      window.history.replaceState(null, '', '/admin?tab=config#cai-dat-ky-thuat');
      const { container } = await mount();
      const search = container.querySelector('input[aria-label="Tìm khoá cấu hình"]');
      typeText(search, 'diem xanh');
      await flush();
      expect(keysShown(container)).toEqual(['loyalty.monthly_cap']);
      typeText(search, 'Điểm Xanh');
      await flush();
      expect(keysShown(container)).toEqual(['loyalty.monthly_cap']);
      typeText(search, 'don toi');
      await flush();
      expect(keysShown(container)).toEqual(['order.min_total']);
    });

    it('giá trị đang sửa dở chưa Lưu không mất khi lọc rồi xoá ô tìm', async () => {
      const { container } = await open();
      const field = () => container.querySelector<HTMLInputElement>('input[aria-label="affiliate.commission_rate"]');
      typeText(field(), '0.5');
      await flush();
      const search = container.querySelector('input[aria-label="Tìm khoá cấu hình"]');
      typeText(search, 'loyalty');
      await flush();
      expect(keysShown(container)).toEqual(['loyalty.earn_rate']);
      typeText(search, '');
      await flush();
      expect(field()?.value).toBe('0.5');
    });

    it('chia nhóm theo tiền tố: mỗi nhóm một tiêu đề h3 kèm số khoá, khoá không có tiền tố vào "Khác"', async () => {
      const { container } = await open();
      const heads = [...configSection(container).querySelectorAll('h3')].map((h) => h.textContent);
      expect(heads).toEqual(['affiliate (2)', 'loyalty (1)', 'shipping (1)', 'Khác (1)']);
    });
  });

  describe('D7-12: nhãn tiếng Việt thay mã thô', () => {
    it('thông báo đổi vai trò dùng nhãn vai trò, không in STAFF → CUSTOMER', async () => {
      window.history.replaceState(null, '', '/admin?tab=users');
      const container = openGrantDrawer((await mount()).container);
      typeText(container.querySelector('input[placeholder^="SĐT"]'), '0955555555');
      selectValue(container.querySelector('select[aria-label="Vai trò cần cấp"]'), 'CUSTOMER');
      mocks.setUserRole.mockResolvedValueOnce({ id: 'u9', phone: '0955555555', previousRole: 'STAFF', role: 'CUSTOMER' });
      click(btn(container, 'Cấp quyền'));
      await flush();
      await answerDialog(true, 'Khách rút khỏi chương trình');
      const msg = para(container, 'Đã đổi 0955555555: Nhân viên → Khách hàng');
      expect(msg).toBeDefined();
      expect(container.textContent).not.toMatch(/STAFF|CUSTOMER/);
    });

    it('danh sách chương trình thưởng đại lý in Tour/Quà/Khác, không in [TOUR]', async () => {
      mocks.rewards = [
        { id: 'r1', type: 'TOUR', title: 'Tour Phú Quốc', description: null, threshold: 50000000, period: 'QUARTER', brandId: null },
        { id: 'r2', type: 'GIFT', title: 'Bộ ly', description: null, threshold: 10000000, period: 'YEAR', brandId: null },
        { id: 'r3', type: 'OTHER', title: 'Voucher', description: null, threshold: 5000000, period: 'YEAR', brandId: null },
      ];
      window.history.replaceState(null, '', '/admin?tab=brands');
      const { container } = await mount();
      expect(container.textContent).toContain('Tour · Tour Phú Quốc');
      expect(container.textContent).toContain('Quà · Bộ ly');
      expect(container.textContent).toContain('Khác · Voucher');
      expect(container.textContent).not.toMatch(/\[(TOUR|GIFT|OTHER)\]/);
    });
  });

  describe('D7-13: tắt flash sale đang bật phải hỏi lại', () => {
    const SALE = {
      id: 's1', title: 'Flash Sale cuối tuần', startAt: '2026-10-17T01:00:00.000Z', endAt: '2099-10-18T16:00:00.000Z', isActive: true,
      items: [{ id: 'i1', variationId: 'v1', flashPrice: 99000, quota: 20, soldCount: 3, perUserLimit: 2 }],
    };
    it('bấm "Tắt": mở hộp xác nhận, Giữ lại thì không gọi API, Xác nhận thì mới tắt', async () => {
      mocks.flashSales = [SALE];
      window.history.replaceState(null, '', '/admin?tab=flashSales');
      const container = await openSaleDrawer((await mount()).container);
      mocks.updateFlashSale.mockResolvedValue({});
      click(btn(container, 'Tắt'));
      await flush();
      expect(document.body.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(mocks.updateFlashSale).not.toHaveBeenCalled();
      await answerDialog(false);
      expect(mocks.updateFlashSale).not.toHaveBeenCalled();
      click(btn(container, 'Tắt'));
      await flush();
      await answerDialog(true);
      expect(mocks.updateFlashSale).toHaveBeenCalledWith('s1', { isActive: false });
    });

    it('đợt đang tắt: bấm "Bật" chạy ngay, không hỏi', async () => {
      mocks.flashSales = [{ ...SALE, isActive: false }];
      window.history.replaceState(null, '', '/admin?tab=flashSales');
      const container = await openSaleDrawer((await mount()).container);
      mocks.updateFlashSale.mockResolvedValue({});
      click(btn(container, 'Bật'));
      await flush();
      expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
      expect(mocks.updateFlashSale).toHaveBeenCalledWith('s1', { isActive: true });
    });
  });

  describe('D7-22: tab không có quyền thì URL đổi về tab thật', () => {
    const asStaff = (perms: string[]) => {
      mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
      mocks.access = { role: 'STAFF', staffPermissions: perms };
    };
    it('KE_TOAN mở ?tab=users: tab sáng là Hôm nay và URL không còn ?tab=users', async () => {
      asStaff(['KE_TOAN']);
      window.history.replaceState(null, '', '/admin?tab=users');
      const { container } = await mount();
      await flush();
      expect(container.querySelector('nav[aria-label="Mục quản trị"] button[aria-current="page"]')!.textContent).toContain('Hôm nay');
      expect(window.location.search).toBe('');
    });
    it('nói rõ thiếu quyền gì; đổi mục hay bấm đóng thì tắt; mở thẳng /admin và link được phép thì không báo', async () => {
      const note = (c: HTMLElement) => c.querySelector('[data-denied-tab]');
      asStaff(['KE_TOAN']);
      window.history.replaceState(null, '', '/admin?tab=users');
      const { container: users } = await mount();
      await flush();
      expect(note(users)?.textContent).toContain('Bạn chưa có quyền mở Người dùng. Cần nhóm Chăm sóc khách.');
      expect(note(users)!.querySelector('[role="status"]')).not.toBeNull();
      click([...users.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].find((b) => navLabel(b) === 'Đơn hàng')!);
      await flush();
      expect(note(users)).toBeNull();

      window.history.replaceState(null, '', '/admin?tab=config');
      const { container: config } = await mount();
      await flush();
      expect(note(config)!.textContent).toContain('Bạn chưa có quyền mở Cấu hình. Chỉ quản trị viên mở được.');
      click(note(config)!.querySelector('button[aria-label="Đóng thông báo"]')!);
      expect(note(config)).toBeNull();

      for (const [perms, url] of [[[], '/admin'], [['CSKH'], '/admin?tab=users']] as [string[], string][]) {
        asStaff(perms);
        window.history.replaceState(null, '', url);
        const { container } = await mount();
        await flush();
        expect(note(container), url).toBeNull();
      }
    });
    it('nhân viên chưa có nhóm việc: ?tab=users đổi thành ?tab=waste (tab đầu được phép)', async () => {
      asStaff([]);
      window.history.replaceState(null, '', '/admin?tab=users');
      await mount();
      await flush();
      expect(window.location.search).toBe('?tab=waste');
    });
    // Khi getOpsAccess lỗi trang chỉ hiện "Không tải được quyền của bạn", không dựng tab nào: sửa URL lúc đó chỉ làm mất link hợp lệ.
    it('getOpsAccess lỗi: trang báo lỗi quyền và giữ nguyên URL, không đè ?tab= của link có thể hợp lệ', async () => {
      asStaff(['KE_TOAN']);
      mocks.accessFails = true;
      window.history.replaceState(null, '', '/admin?tab=payouts');
      const { container } = await mount();
      await flush();
      expect(container.textContent).toContain('Không tải được quyền của bạn');
      expect(window.location.search).toBe('?tab=payouts');
    });
    it('tab được phép giữ nguyên URL và bộ lọc kèm theo', async () => {
      asStaff(['CSKH']);
      window.history.replaceState(null, '', '/admin?tab=orders&pancake=attention');
      await mount();
      await flush();
      expect(window.location.search).toBe('?tab=orders&pancake=attention');
    });
  });

  describe('D7-23: tên tab đúng chức năng', () => {
    it('thuế và lệnh rút cũ nằm trong mục "Hoa hồng", không "Rút tiền CTV"; "Nhiệm vụ & quà đổi điểm" đổi thành "Nhiệm vụ"', async () => {
      const { container } = await mount();
      const items = [...container.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].map((b) => b.textContent);
      expect(items).toContain('Hoa hồng');
      expect(items.filter((i) => /thuế/i.test(i ?? ''))).toEqual([]);
      expect(items).not.toContain('Yêu cầu rút tiền');
      expect(items).not.toContain('Rút tiền CTV');
      expect(items).toContain('Nhiệm vụ');
      expect(items).not.toContain('Duyệt yêu cầu rút tiền');
      expect(items).not.toContain('Nhiệm vụ & quà đổi điểm');
    });
  });

  describe('D7-19: lỗi tải có nút Thử lại', () => {
    it('tab Cấu hình lỗi: hiện nút "Thử lại", bấm thì tải lại và dựng danh sách', async () => {
      mocks.configFails = true;
      window.history.replaceState(null, '', '/admin?tab=config#cai-dat-ky-thuat');
      const { container } = await mount();
      const retry = btn(container, 'Thử lại');
      expect(retry).toBeDefined();
      mocks.configFails = false;
      mocks.config = [{ key: 'shipping.flat_fee', value: 19000, description: 'Phí', category: 'shipping' }];
      click(retry);
      await flush();
      expect(container.textContent).toContain('shipping.flat_fee');
      // Thẻ Gomdon trong tab Cấu hình tự gọi API thật (không giả trong spec này) nên có nút Thử lại riêng; chỉ lỗi của danh sách cấu hình phải hết.
      expect(container.textContent).not.toContain('Không tải được danh sách cấu hình.');
    });
  });

  describe('P3 GrantRoleForm: tra vai trò hiện tại của SĐT trước khi nêu hậu quả', () => {
    const grant = async (phone: string, role: string) => {
      window.history.replaceState(null, '', '/admin?tab=users');
      const container = openGrantDrawer((await mount()).container);
      typeText(container.querySelector('input[placeholder^="SĐT"]'), phone);
      selectValue(container.querySelector('select[aria-label="Vai trò cần cấp"]'), role);
      click(btn(container, 'Cấp quyền'));
      await flush();
      return (document.body.querySelector('[role="alertdialog"]')?.textContent ?? '');
    };
    it('SĐT là ADMIN đổi sang STAFF: hộp nói rõ "Quản trị → Nhân viên" và mất toàn quyền quản trị', async () => {
      mocks.users = [{ id: 'u7', fullName: 'Sếp', phone: '0966666666', role: 'ADMIN', pointsBalance: 0, createdAt: '2026-09-01T00:00:00.000Z' }];
      const text = await grant('0966666666', 'STAFF');
      expect(text).toContain('Hiện là Quản trị → đổi sang Nhân viên');
      expect(text).toContain('mất toàn quyền quản trị');
      expect(mocks.listUsersArgs.at(-1)).toEqual([1, '0966666666']);
      await answerDialog(false);
    });
    it('khoá ô SĐT trong lúc tra vai trò để hộp xác nhận và lệnh đổi cùng một số', async () => {
      window.history.replaceState(null, '', '/admin?tab=users');
      const container = openGrantDrawer((await mount()).container);
      const phoneInput =() => container.querySelector<HTMLInputElement>('input[placeholder^="SĐT"]')!;
      typeText(phoneInput(), '0966666666');
      selectValue(container.querySelector('select[aria-label="Vai trò cần cấp"]'), 'STAFF');
      let release!: () => void;
      mocks.listUsersGate = new Promise<void>((r) => { release = r; });
      try {
        click(btn(container, 'Cấp quyền'));
        await flush();
        expect(phoneInput().disabled).toBe(true);
        expect(container.querySelector<HTMLSelectElement>('select[aria-label="Vai trò cần cấp"]')!.disabled).toBe(true);
      } finally {
        mocks.listUsersGate = null;
        release();
      }
      await flush();
      await answerDialog(false);
      expect(phoneInput().disabled).toBe(false);
    });
    it('SĐT hiện là CUSTOMER đổi sang DEALER: không nhắc mất nhóm việc hay quyền quản trị', async () => {
      mocks.users = [{ id: 'u8', fullName: 'An', phone: '0977777777', role: 'CUSTOMER', pointsBalance: 0, createdAt: '2026-09-01T00:00:00.000Z' }];
      window.history.replaceState(null, '', '/admin?tab=users');
      const container = openGrantDrawer((await mount()).container);
      typeText(container.querySelector('input[placeholder^="SĐT"]'), '0977777777');
      selectValue(container.querySelector('select[aria-label="Vai trò cần cấp"]'), 'DEALER');
      await flush();
      selectValue(container.querySelector('select[aria-label="Bậc đại lý"]'), 't1');
      click(btn(container, 'Cấp quyền'));
      await flush();
      const text = document.body.querySelector('[role="alertdialog"]')?.textContent ?? '';
      expect(text).toContain('Hiện là Khách hàng → đổi sang Đại lý');
      expect(text).not.toContain('mất toàn bộ nhóm việc');
      expect(text).not.toContain('mất toàn quyền quản trị');
      await answerDialog(false);
    });
    // Server (admin-order-filter.searchPhone) đổi 912345678 và 840912345678 về 0912345678 trước khi tìm người cần đổi vai trò.
    it.each(['912345678', '840912345678', '+84 912 345 678', '0912.345.678'])('SĐT gõ "%s" khớp người có SĐT 0912345678 như server', async (typed) => {
      mocks.users = [{ id: 'u9', fullName: 'Bình', phone: '0912345678', role: 'STAFF', pointsBalance: 0, createdAt: '2026-09-01T00:00:00.000Z' }];
      const text = await grant(typed, 'CUSTOMER');
      expect(text).toContain('Hiện là Nhân viên → đổi sang Khách hàng');
      await answerDialog(false);
    });
    it('Q24: câu "chỉ tạm ngừng" chỉ hiện khi người đó đang là CTV; nhân viên, đại lý, khách hạ về Khách hàng không có câu này', async () => {
      mocks.users = [{ id: 'u5', fullName: 'Lan', phone: '0955555555', role: 'AFFILIATE', pointsBalance: 0, createdAt: '2026-09-01T00:00:00.000Z' }];
      expect(await grant('0955555555', 'CUSTOMER')).toContain('Hạ vai trò chỉ tạm ngừng: người này có thể tự đăng ký CTV lại.');
      await answerDialog(false);
      for (const role of ['STAFF', 'DEALER', 'CUSTOMER']) {
        mocks.users = [{ id: 'u6', fullName: 'Bình', phone: '0955555555', role, pointsBalance: 0, createdAt: '2026-09-01T00:00:00.000Z' }];
        const text = await grant('0955555555', 'CUSTOMER');
        expect(text).not.toContain('tạm ngừng');
        expect(text).not.toContain('tự đăng ký CTV lại');
        await answerDialog(false);
      }
    });
    it('không tra được SĐT: giữ câu điều kiện, gồm cả "Nếu tài khoản đang là Quản trị"', async () => {
      const text = await grant('0955555555', 'CUSTOMER');
      expect(text).not.toContain('Hiện là');
      expect(text).toContain('Nếu tài khoản đang là Quản trị: mất toàn quyền quản trị');
      expect(text).toContain('mất toàn bộ nhóm việc');
      await answerDialog(false);
    });
  });

  describe('A2: hồ sơ đại lý của người từng bị thu hồi quyền CTV', () => {
    const WARNING = 'Người này từng bị thu hồi quyền CTV. Duyệt hồ sơ không mở lại quyền rút hoa hồng.';
    it('có dấu thu hồi thì hiện câu cảnh báo', async () => {
      mocks.dealerRevoked = true;
      window.history.replaceState(null, '', '/admin?tab=dealers');
      const { container } = await mount();
      expect(container.textContent).toContain(WARNING);
    });
    it('không có dấu thì không hiện', async () => {
      window.history.replaceState(null, '', '/admin?tab=dealers');
      const { container } = await mount();
      expect(container.textContent).not.toContain('từng bị thu hồi quyền CTV');
    });
  });

  describe('P3 DealerRow: lý do từ chối không mất khi API báo lỗi', () => {
    it('API trả lỗi thì hộp mở lại với lý do đã gõ và dòng lỗi; gửi lại được', async () => {
      window.history.replaceState(null, '', '/admin?tab=dealers');
      const { container } = await mount();
      mocks.reviewDealerApp.mockRejectedValueOnce(new Error('Đơn đã được xử lý.'));
      click(btn(container, 'Từ chối'));
      await flush();
      await answerDialog(true, 'Ảnh CCCD bị mờ');
      const dialog = document.body.querySelector('[role="alertdialog"]')!;
      expect(dialog).not.toBeNull();
      expect(dialog.querySelector('textarea')!.value).toBe('Ảnh CCCD bị mờ');
      expect(dialog.querySelector('[data-input-error]')!.textContent).toBe('Đơn đã được xử lý.');
      mocks.reviewDealerApp.mockResolvedValueOnce({});
      await answerDialog(true);
      expect(mocks.reviewDealerApp).toHaveBeenCalledTimes(2);
      expect(mocks.reviewDealerApp).toHaveBeenLastCalledWith('d1', false, undefined, 'Ảnh CCCD bị mờ');
    });
  });

  describe('chi tiết đơn ghi đủ tiền cho mọi nhóm xem được đơn', () => {
    const openMoney = async (perms: string[]) => {
      mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
      mocks.access = { role: 'STAFF', staffPermissions: perms };
      mocks.orders = [
        {
          id: 'o1', code: 'TT1', type: 'RETAIL', status: 'SHIPPING', paymentMethod: 'COD', createdAt: '2026-10-01T03:00:00.000Z', user: { fullName: 'Khách', phone: '0900000000' },
          subtotal: 200_000, discount: 50_000, couponCode: 'XANH10', couponDiscount: 20_000, comboDiscount: 0, tierDiscount: 0, pointsDiscount: 30_000, pointsUsed: 30_000, shippingFee: 25_000, total: 175_000,
        },
      ];
      window.history.replaceState(null, '', '/admin?tab=orders');
      const { container } = await mount();
      click(btn(container, 'Xem & Sửa'));
      await flush();
      return container;
    };
    it.each([['CSKH'], ['KHO']])('%s: mã giảm, Điểm Xanh đã dùng, phí giao, tổng tiền trong một khối', async (perm) => {
      const c = await openMoney([perm]);
      const money = c.querySelector('section[aria-label="Tiền của đơn"]');
      expect(money?.textContent).toContain('Tiền hàng200.000đMã giảm giá (XANH10)-20.000đĐiểm Xanh (30.000 điểm)-30.000đPhí giao hàng25.000đTổng tiền175.000đ');
      expect(c.querySelector('section[aria-label="Hoá đơn bán hàng"]')).toBeNull();
    });
    it('KE_TOAN: vẫn là khối hoá đơn, thêm mã giảm và số điểm, không có khối tiền thứ hai', async () => {
      const c = await openMoney(['KE_TOAN']);
      const invoice = c.querySelector('section[aria-label="Hoá đơn bán hàng"]')!;
      expect(invoice.textContent).toContain('Mã giảm giá (XANH10)');
      expect(invoice.textContent).toContain('30.000 điểm');
      expect(c.querySelector('section[aria-label="Tiền của đơn"]')).toBeNull();
    });
  });

  describe('D7-26: bảng đơn hàng không bẻ dòng cột trạng thái và nút', () => {
    it('tiêu đề "Trạng thái", "Chi tiết / Cập nhật", huy hiệu trạng thái và nút "Xem & Sửa" có whitespace-nowrap', async () => {
      mocks.orders = [
        { id: 'o1', code: 'TT1', total: 100000, status: 'SHIPPING', paymentMethod: 'COD', createdAt: '2026-10-01T03:00:00.000Z', user: { fullName: 'Khách', phone: '0900000000' } },
      ];
      window.history.replaceState(null, '', '/admin?tab=orders');
      const { container } = await mount();
      const th = (t: string) => [...container.querySelectorAll('th')].find((x) => x.textContent === t)!;
      expect(th('Trạng thái').className).toContain('whitespace-nowrap');
      expect(th('Chi tiết / Cập nhật').className).toContain('whitespace-nowrap');
      expect(btn(container, 'Xem & Sửa').className).toContain('whitespace-nowrap');
      const badges = [...container.querySelectorAll('tbody span')].filter((x) => x.textContent === 'Đang vận chuyển');
      expect(badges.length).toBeGreaterThan(0);
      for (const b of badges) expect(b.className).toContain('whitespace-nowrap');
    });
  });

  describe('D7-25 / D8-10: ô nhập có nhãn nhìn thấy', () => {
    it('voucher: mỗi ô số có nhãn "Đơn tối thiểu (đ)", "Giảm tối đa (đ)", "Tổng lượt dùng", "Lượt / khách", "Giá trị"', async () => {
      window.history.replaceState(null, '', '/admin?tab=coupons');
      const { container } = await mount();
      click(btn(container, 'Tạo mã'));
      await flush();
      const form = drawer()!.querySelector('[data-testid="coupon-create-form"]')!;
      for (const t of ['Mã giảm giá', 'Giá trị', 'Đơn tối thiểu (đ)', 'Giảm tối đa (đ)', 'Tổng lượt dùng', 'Lượt / khách', 'Bắt đầu từ ngày', 'Hết hạn ngày']) {
        const l = labelOf(form, t);
        expect(l, t).toBeDefined();
        expect(l!.querySelector('input'), t).not.toBeNull();
      }
    });

    it('Nhãn hàng: logo và ảnh bìa có nút tải lên và ô link, không còn "Cover URL", mọi ô thông tin nhãn có nhãn nhìn thấy', async () => {
      mocks.brands = [{
        id: 'b1', slug: 'dua', name: 'Dừa', tagline: null, logoUrl: null, coverUrl: null, story: null, origin: null,
        certifications: [], isVerified: false, isPublished: true, followerCount: 0,
      }];
      window.history.replaceState(null, '', '/admin?tab=brands');
      const { container } = await mount();
      click(btn(container, 'Quản lý'));
      await flush();
      expect(container.querySelector('[placeholder="Cover URL"]')).toBeNull();
      expect(container.querySelectorAll('input[type=file]')).toHaveLength(2);
      for (const t of ['Tagline', 'Nguồn gốc', 'Câu chuyện thương hiệu']) {
        expect(labelOf(container, t), t).toBeDefined();
      }
    });

    it('FAQ: "Thứ tự hiển thị" có nhãn nhìn thấy dù ô đang mang giá trị 0', async () => {
      window.history.replaceState(null, '', '/admin?tab=faqs');
      const { container } = await mount();
      const l = labelOf(openCreateDrawer(container, 'Thêm câu hỏi'), 'Thứ tự hiển thị');
      expect(l).toBeDefined();
      expect((l!.querySelector('input') as HTMLInputElement).value).toBe('0');
    });

    it('form cấp quyền: ô SĐT có nhãn nhìn thấy, placeholder ngắn không bị cắt', async () => {
      window.history.replaceState(null, '', '/admin?tab=users');
      const container = openGrantDrawer((await mount()).container);
      const l = labelOf(container, 'SĐT cần cấp quyền');
      expect(l).toBeDefined();
      expect(l!.querySelector('input')!.getAttribute('placeholder')!.length).toBeLessThanOrEqual(24);
    });

    it('Content Kit đã tải và đợt Flash Sale đang mở sửa: mọi ô có tên truy cập thật', async () => {
      mocks.kit = { id: 'k1', productId: 'p1', captions: ['Caption 1'], usps: ['USP 1'], faqs: [{ q: 'Bảo quản?', a: 'Nơi khô ráo' }], videoUrls: [], updatedAt: '' };
      window.history.replaceState(null, '', '/admin?tab=contentKit');
      const kit = await mount();
      typeInto(kit.container.querySelector('input[type="search"]:not([aria-label="Tìm mục quản trị"])'), 'dừa');
      await act(async () => {
        await new Promise((r) => setTimeout(r, 320));
      });
      await flush();
      click(kit.container.querySelector('button[role="option"]'));
      click(btn(kit.container, 'Tải'));
      await flush();
      expect(kit.container.querySelectorAll('textarea').length).toBeGreaterThan(0);
      expect(unnamedControls(kit.container).filter((d) => /^<(input|select|textarea)/.test(d))).toEqual([]);
      kit.unmount();
      mounted = [];

      mocks.flashSales = [{
        id: 's1', title: 'Flash', startAt: '2026-10-17T01:00:00.000Z', endAt: '2099-10-18T16:00:00.000Z', isActive: false,
        items: [{ id: 'i1', variationId: 'v1', flashPrice: 99000, quota: 20, soldCount: 3, perUserLimit: 2 }],
      }];
      window.history.replaceState(null, '', '/admin?tab=flashSales');
      const sale = await mount();
      expect(unnamedControls(await openSaleDrawer(sale.container)).filter((d) => /^<(input|select|textarea)/.test(d))).toEqual([]);
    });

    const FIELD_TABS = ['dealers', 'orders', 'returns', 'reports', 'users', 'coupons', 'brands', 'flashSales', 'faqs', 'quickReplies', 'contentKit', 'academy', 'config'];
    it.each(FIELD_TABS)('tab %s: mọi ô nhập/chọn có tên truy cập thật (placeholder không tính)', async (tab) => {
      mocks.brands = [{
        id: 'b1', slug: 'dua', name: 'Dừa', tagline: null, logoUrl: null, coverUrl: null, story: null, origin: null,
        certifications: [{ code: 'ORG', label: 'Hữu cơ', proofUrl: null, verified: false }], isVerified: false, isPublished: true, followerCount: 0,
      }];
      mocks.faqs = [{ id: 'f1', category: 'Vận chuyển', question: 'Ship bao lâu?', answer: '2-3 ngày', sortOrder: 2, isActive: true }];
      mocks.quickReplies = [{ id: 'q1', category: null, title: 'Chào', content: 'Xin chào', keywords: ['chào'], isGreeting: false, sortOrder: 1, isActive: true }];
      mocks.courses = [{
        id: 'c1', title: 'Bán hàng', description: null, level: 'BEGINNER', sortOrder: 1, isActive: true,
        lessons: [{ id: 'l1', title: 'Giới thiệu', contentType: 'VIDEO', videoUrl: 'https://v.test/1', body: null, sortOrder: 1 }],
      }];
      window.history.replaceState(null, '', `/admin?tab=${tab}`);
      const { container } = await mount();
      for (const label of ['Quản lý', 'Sửa', 'Tạo mã', 'Tạo đợt']) for (const b of [...container.querySelectorAll('button')].filter((x) => x.textContent === label)) { click(b); await flush(); }
      if (tab === 'coupons' || tab === 'flashSales') expect(drawer(), 'ngăn tạo phải mở để được soát').not.toBeNull();
      const unnamed = unnamedControls(document.body).filter((d) => /^<(input|select|textarea)/.test(d));
      expect(unnamed).toEqual([]);
    });
  });
});

describe('admin/page: Hôm nay, đơn chuyển khoản, người dùng thật (R-13, R-68, R-70, R-74)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ADMIN thấy số bán hàng hôm nay trên trang đầu; nhân viên không gọi API số bán', async () => {
    const admin = await mount();
    expect(admin.container.querySelector('[role="group"][aria-label="Đã thu từ đơn hôm nay"]')!.textContent).toContain('1.500.000');
    expect(mocks.todayCalls).toBe(1);
    admin.unmount();
    mounted = [];
    mocks.todayCalls = 0;
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KE_TOAN'] };
    const staff = await mount();
    expect(staff.container.querySelector('[role="group"][aria-label="Đã thu từ đơn hôm nay"]')).toBeNull();
    expect(mocks.todayCalls).toBe(0);
  });

  it('menu có nhóm "Hay dùng" đầu tiên, mục có số việc chờ; nhân viên chỉ thấy mục mình được phép', async () => {
    const { container } = await mount();
    const groups = [...container.querySelectorAll('nav[aria-label="Mục quản trị"] [role="group"]')].map((g) => g.getAttribute('aria-label'));
    expect(groups[0]).toBe('Hay dùng');
    const quick = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    const badge =(label: string) => [...quick.querySelectorAll('button')].find((b) => navLabel(b) === label)!.querySelector('[data-inbox-badge]')?.textContent;
    expect(badge('Cộng đồng')).toContain('7');
    expect(badge('Đối tác')).toContain('2');
    expect(badge('Sản phẩm')).toContain('4');
    expect(badge('Đơn hàng')).toContain('10');
    expect(badge('Hôm nay')).toBeDefined();
  });

  it('thẻ đơn chuyển khoản chờ xác nhận tiền mở tab Đơn hàng đúng hàng đợi (đơn lẻ chuyển khoản chưa trả), cũ nhất trước', async () => {
    const { container } = await mount();
    const card = container.querySelector('[data-inbox="bankTransferToConfirm"]')!;
    expect(card.textContent).toContain('còn 6 giờ trước khi tự huỷ');
    click(card);
    await flush();
    expect(window.location.search).toBe('?tab=orders&status=PENDING_PAYMENT&queue=bank_transfer_to_confirm');
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, 'PENDING_PAYMENT', undefined, undefined, 20, undefined, undefined, undefined, undefined, { queue: 'bank_transfer_to_confirm', order: 'asc' });
  });

  it.each([
    ['paymentUnlinked', 'open', 'Pancake báo đã thanh toán — chờ đối chiếu sao kê', 'còn mở'],
    ['paymentUnlinkedClosed', 'closed', 'Pancake báo đã thanh toán cho đơn đã huỷ/trả', 'đã huỷ/trả'],
  ] as const)('thẻ %s ra đúng nhãn và mở tab Đơn hàng với bộ lọc paymentUnlinked=%s, cũ nhất trước', async (key, filter, label, hint) => {
    mocks.inboxUnlinked = { open: 2, closed: 1 };
    const { container } = await mount();
    const card = container.querySelector(`[data-inbox="${key}"]`)!;
    expect(card.textContent).toContain(label);
    click(card);
    await flush();
    expect(window.location.search).toBe(`?tab=orders&paymentUnlinked=${filter}`);
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, undefined, undefined, undefined, { paymentUnlinked: filter, order: 'asc' });
    expect(activeFilters(container).map((b) => b.textContent)).toEqual([`Đơn ${hint} mà Pancake báo đã thanh toán, chưa gắn đúng đơn, cũ nhất trước`]);
    click(activeFilters(container)[0]!);
    await flush();
    expect(window.location.search).toBe('?tab=orders');
    expect(mocks.listOrders.mock.lastCall![9]).toEqual({});
  });

  it('thẻ đơn hoa chờ xác nhận tiền mở tab Đơn hàng đúng hàng đợi, gấp nhất trước', async () => {
    const { container } = await mount();
    click(container.querySelector('[data-inbox="partnerTransferToConfirm"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=orders&status=PENDING_PAYMENT&queue=partner_transfer_to_confirm');
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, 'PENDING_PAYMENT', undefined, undefined, 20, undefined, undefined, undefined, undefined, { queue: 'partner_transfer_to_confirm', order: 'asc' });
    expect(selectedText(orderStatusSelect(container))).toBe('Đơn hoa chờ tiền (3)');
    expect(container.textContent).toContain('Đơn hoa chuyển khoản trước chưa nhận tiền, sắp hết hạn trước');
  });

  it('thẻ đơn đại lý trả trước chờ tiền mở tab Đơn hàng đúng hàng đợi đại lý, cũ nhất trước', async () => {
    const { container } = await mount();
    const card = container.querySelector('[data-inbox="dealerTransferToConfirm"]')!;
    expect(card.textContent).toContain('còn 40 giờ trước khi tự huỷ');
    click(card);
    await flush();
    expect(window.location.search).toBe('?tab=orders&status=PENDING_PAYMENT&queue=dealer_transfer_to_confirm');
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, 'PENDING_PAYMENT', undefined, undefined, 20, undefined, undefined, undefined, undefined, { queue: 'dealer_transfer_to_confirm', order: 'asc' });
    expect(activeFilters(container).map((b) => b.textContent)).toEqual(['Đơn đại lý trả trước chưa nhận tiền, cũ nhất trước']);
  });

  it('thẻ "Đơn cần đóng gói" mở tab Đơn hàng đúng hàng đợi, cũ nhất trước; ô trạng thái đang chọn "Cần đóng gói" và bỏ được', async () => {
    mocks.inboxToPack = 5;
    const { container } = await mount();
    click(container.querySelector('[data-inbox="ordersToPack"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=orders&status=CONFIRMED&queue=to_pack');
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, 'CONFIRMED', undefined, undefined, 20, undefined, undefined, undefined, undefined, { queue: 'to_pack', order: 'asc' });
    expect(selectedText(orderStatusSelect(container))).toBe('Cần đóng gói (5)');
    const chip = activeFilters(container)[0]!;
    expect(chip.textContent).toBe('Đơn cần đóng gói, cũ nhất trước');
    click(chip);
    await flush();
    expect(window.location.search).toBe('?tab=orders');
  });

  it('390px: vào hàng đợi đóng gói từ thẻ Hôm nay thì có dòng giải thích và nút bỏ lọc, không nhắc chuyển khoản', async () => {
    mocks.inboxToPack = 5;
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    try {
      const { container } = await mount();
      click(container.querySelector('[data-inbox="ordersToPack"]')!);
      await flush();
      expect(activeFilters(container).map((b) => b.textContent)).toEqual(['Đơn cần đóng gói, cũ nhất trước']);
      click(activeFilters(container)[0]!);
      await flush();
      expect(activeFilters(container)).toHaveLength(0);
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it('390px: vào hàng đợi chuyển khoản từ thẻ Hôm nay thì ngoài ngăn kéo vẫn có dòng giải thích và nút xem tất cả', async () => {
    const mm = vi.fn().mockImplementation((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    window.matchMedia = mm as unknown as typeof window.matchMedia;
    try {
      const { container } = await mount();
      click(container.querySelector('[data-inbox="bankTransferToConfirm"]')!);
      await flush();
      expect(activeFilters(container).map((b) => b.textContent)).toEqual(['Đơn lẻ chuyển khoản chưa nhận tiền, cũ nhất trước']);
      click(activeFilters(container)[0]!);
      await flush();
      expect(activeFilters(container)).toHaveLength(0);
      expect(mocks.listOrders.mock.lastCall![1]).toBeUndefined();
      expect(mocks.listOrders.mock.lastCall![9]).toEqual({});
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });

  it('số "Đơn hôm nay" mở tab Đơn hàng lọc đúng ngày hôm nay; "Khách mới hôm nay" mở tab Người dùng (E-56)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T12:00:00+07:00'), shouldAdvanceTime: true });
    const today = vnTodayKey();
    const { container } = await mount();
    const stat = (label: string) => container.querySelector<HTMLButtonElement>(`[role="group"][aria-label="${label}"] button`)!;
    click(stat('Đơn hôm nay'));
    await flush();
    expect(window.location.search).toBe(`?tab=orders&from=${today}&to=${today}`);
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, undefined, today, today, {});
    expect(selectedText(orderPeriodSelect(container))).toBe('Hôm nay');
    selectValue(orderPeriodSelect(container), 'custom');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]')!.value).toBe(`${today.slice(8)}/${today.slice(5, 7)}/${today.slice(0, 4)}`);
    click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === 'Hôm nay')!);
    await flush();
    click(stat('Khách mới hôm nay'));
    await flush();
    expect(window.location.search).toBe('?tab=users');
  });

  it('xem "Đơn hôm nay" xong mở hàng đợi Pancake: bộ lọc ngày không dính sang, danh sách đủ đơn như số trên nút', async () => {
    mocks.pancake = 3;
    const { container } = await mount();
    const nav = (label: string) => click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === label)!);
    click(container.querySelector<HTMLButtonElement>('[role="group"][aria-label="Đơn hôm nay"] button')!);
    await flush();
    nav('Hôm nay');
    await flush();
    click(container.querySelector('[data-inbox="pancakeAttention"]')!);
    await flush();
    expect(mocks.listOrders).toHaveBeenLastCalledWith(1, undefined, undefined, undefined, 20, undefined, 'attention', undefined, undefined, {});
    expect(window.location.search).toBe('?tab=orders&pancake=attention');
  });

  it('số "Đã thu từ đơn hôm nay" mở tab Báo cáo ở mốc Hôm nay (E-56)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T12:00:00+07:00'), shouldAdvanceTime: true });
    const today = vnTodayKey();
    const api = mockFetch({
      '/admin/reports/revenue': { body: { range: { from: today, to: today, days: 1 }, basis: 'ngày đặt đơn, giờ Việt Nam', totals: { orders: 0, cancelled: 0, paidOrders: 0, gross: 0, partialRefund: 0, revenue: 0, gmv: 0, newUsers: 0 }, byDay: [], byChannel: [], byPlatform: [] } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector<HTMLButtonElement>('[role="group"][aria-label="Đã thu từ đơn hôm nay"] button')!);
    await flush();
    expect(window.location.search).toBe('?tab=reports');
    await waitFor(() => container.querySelector('select[aria-label="Kỳ xem"]') !== null);
    expect(container.querySelector<HTMLSelectElement>('select[aria-label="Kỳ xem"]')!.value).toBe('today');
    expect(api.calls.some((c) => c.url.includes('/admin/reports/revenue') && c.url.includes(`from=${today}`) && c.url.includes(`to=${today}`))).toBe(true);
  });

  it('mục "Kiểm tra sản phẩm" nằm trong thanh điều hướng của quản trị viên và mở khối kiểm tra, chưa gọi lần kiểm cho tới khi bấm kiểm tra', async () => {
    window.history.replaceState(null, '', '/admin?tab=catalogQuality');
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    await waitFor(() => (container.textContent ?? '').includes('Kiểm tra giá, tồn kho và nội dung'));
    expect([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].some((b) => navLabel(b) === 'Kiểm tra sản phẩm')).toBe(true);
    expect(container.textContent).toContain('Kiểm tra ngay');
    expect(api.calls.some((c) => c.url.includes('/admin/catalog-quality/audit') || c.url.includes('/products'))).toBe(false);
  });

  describe('Sản phẩm và Kiểm tra sản phẩm: bốn mục menu cũ còn hai', () => {
    const productApi = () => {
      const api = mockFetch({
        '/admin/product-categories/products': { body: { items: [], total: 0, nextCursor: null } },
        '/admin/pancake/categories': { body: [] },
        '/admin/categories': { body: { items: [], limits: { maxRoots: 8, maxChildren: 8 } } },
        '/admin/refill-pairs': { body: { enabled: true, maxRatio: 3, rows: [], overrides: [], block: [], choices: { bottles: [], refills: [] } } },
        '/admin/catalog-wp-images': { body: { items: [] } },
      });
      vi.stubGlobal('fetch', vi.fn(api.fn));
      return api;
    };
    const tabs = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('main [role="tab"]')];
    const selected = (c: HTMLElement) => tabs(c).find((t) => t.getAttribute('aria-selected') === 'true')?.textContent;
    const current = (c: HTMLElement) => navLabel(c.querySelector('nav[aria-label="Mục quản trị"] [aria-current="page"]')!);
    const here = () => `${window.location.search}${window.location.hash}`;

    it.each([
      ['?tab=productCategories', 'Món', 'Sản phẩm'],
      ['?tab=productCategories#danh-muc', 'Danh mục', 'Sản phẩm'],
      ['?tab=refillPairs', 'Cặp Refill', 'Sản phẩm'],
      ['?tab=catalogQuality', 'Lỗi dữ liệu', 'Kiểm tra sản phẩm'],
      ['?tab=catalogQuality#thieu-anh', 'Thiếu ảnh', 'Kiểm tra sản phẩm'],
      ['?tab=catalogQuality#gia', 'Giá', 'Kiểm tra sản phẩm'],
      ['?tab=catalogQuality#danh-muc', 'Danh mục', 'Kiểm tra sản phẩm'],
    ])('link %s mở tab "%s", menu sáng mục "%s"', async (url, tab, item) => {
      productApi();
      window.history.replaceState(null, '', `/admin${url}`);
      const { container } = await mount();
      await waitFor(() => tabs(container).length > 0);
      expect(selected(container)).toBe(tab);
      expect(current(container)).toBe(item);
      expect(tabs(container).map((t) => t.textContent)).toEqual(item === 'Sản phẩm' ? ['Món', 'Danh mục', 'Cặp Refill'] : ['Lỗi dữ liệu', 'Thiếu ảnh', 'Giá', 'Danh mục']);
      expect(here()).toBe(url);
    });

    it('bấm qua lại các tab đổi URL theo; bấm lại mục menu thì về tab đầu', async () => {
      productApi();
      window.history.replaceState(null, '', '/admin?tab=productCategories');
      const { container } = await mount();
      const go = async (name: string) => {
        click(tabs(container).find((t) => t.textContent === name)!);
        await flush();
      };
      await go('Danh mục');
      expect(here()).toBe('?tab=productCategories#danh-muc');
      await go('Cặp Refill');
      expect(here()).toBe('?tab=refillPairs');
      await go('Danh mục');
      expect(here()).toBe('?tab=productCategories#danh-muc');
      expect(selected(container)).toBe('Danh mục');
      click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === 'Sản phẩm')!);
      await flush();
      expect(here()).toBe('?tab=productCategories');
      expect(selected(container)).toBe('Món');
    });

    it('menu của quản trị viên không còn mục Cặp Refill và Bổ sung ảnh hàng loạt; gõ tên cũ ở ô tìm rồi Enter vẫn tới đúng tab', async () => {
      productApi();
      const { container } = await mount();
      const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
      expect(nav.textContent).not.toContain('Cặp Refill');
      expect(nav.textContent).not.toContain('Bổ sung ảnh hàng loạt');
      const search = nav.querySelector<HTMLInputElement>('input[type="search"]')!;
      for (const [name, url] of [
        ['Cặp Refill', '?tab=refillPairs'],
        ['cây danh mục', '?tab=productCategories#danh-muc'],
        ['Sản phẩm', '?tab=productCategories'],
        ['Bổ sung ảnh hàng loạt', '?tab=catalogQuality#thieu-anh'],
        ['bảng giá', '?tab=catalogQuality#gia'],
        ['gán danh mục hàng loạt', '?tab=catalogQuality#danh-muc'],
        ['Kiểm tra catalog', '?tab=catalogQuality'],
      ] as const) {
        typeInto(search, name);
        act(() => {
          search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        });
        await flush();
        expect(here(), name).toBe(url);
      }
    }, 20_000);

    it('chữ gõ nằm ngay trong tên mục thì mở tab đầu của mục, không nhảy sang tab con có từ khoá trùng', () => {
      expect(searchTarget('catalogQuality', 'sản phẩm')).toEqual({ tab: 'catalogQuality', section: null });
      expect(searchTarget('catalogQuality', 'thiếu ảnh')).toEqual({ tab: 'catalogQuality', section: 'thieu-anh' });
      expect(searchTarget('config', 'cấu hình')).toEqual({ tab: 'config', section: null });
    });

    it('nhân viên MARKETING: menu có Cặp Refill, vào thẳng tab đó, không thấy tab Món và Danh mục, không gọi API sản phẩm', async () => {
      mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
      mocks.access = { role: 'STAFF', staffPermissions: ['MARKETING'] };
      const api = productApi();
      window.history.replaceState(null, '', '/admin?tab=refillPairs');
      const { container } = await mount();
      await waitFor(() => [...container.querySelectorAll('h2')].some((h) => h.textContent === 'Cặp Refill'));
      expect(current(container)).toBe('Cặp Refill');
      expect(tabs(container)).toEqual([]);
      expect(api.calls.some((c) => c.url.includes('/admin/product-categories'))).toBe(false);
    });

    it('nhân viên đủ mọi nhóm việc mở link của quản trị viên: rơi về mục đầu, URL không giữ tab con, không gọi API ảnh', async () => {
      mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
      mocks.access = { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'] };
      const api = productApi();
      window.history.replaceState(null, '', '/admin?tab=catalogQuality#thieu-anh');
      const { container } = await mount();
      expect(current(container)).toBe('Hôm nay');
      expect(here()).toBe('');
      expect(api.calls.some((c) => c.url.includes('/admin/catalog-wp-images'))).toBe(false);
    });

    it('từ thẻ thiếu ảnh ở Hôm nay: "Thêm ảnh hàng loạt" sang tab Thiếu ảnh; quay lại Sản phẩm từ menu thì không còn lọc', async () => {
      const api = productApi();
      const { container } = await mount();
      click(container.querySelector('[data-inbox="productsMissingImage"]')!);
      await flush();
      expect(container.querySelector('button[aria-label="Bỏ lọc: Đang bán, thiếu ảnh"]')).not.toBeNull();
      click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Thêm ảnh hàng loạt')!);
      await flush();
      expect(here()).toBe('?tab=catalogQuality#thieu-anh');
      await waitFor(() => selected(container) === 'Thiếu ảnh');
      click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === 'Sản phẩm')!);
      await flush();
      expect(api.calls.filter((c) => c.url.includes('/admin/product-categories/products')).at(-1)!.url).not.toContain('missingImage=1');
    });
  });

  it('gõ tên cũ "Link rút gọn", "Link bán hàng" vào ô tìm vẫn ra mục "Link"; gõ "xem trước tin nhắc" rồi Enter mở Mẫu thông báo đúng tab Xem trước, gõ "zns" thì mở tab Mẫu tin', async () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/notification-templates': { body: [] }, '/admin/notifications/reminder-previews': { body: [] } }).fn));
    const { container } = await mount();
    const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    const search = nav.querySelector<HTMLInputElement>('input[type="search"]')!;
    const enter = async (term: string) => {
      typeInto(search, term);
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await flush(6);
    };
    for (const term of ['Link rút gọn', 'link bán hàng']) {
      typeInto(search, term);
      expect([...nav.querySelectorAll('a[data-nav-item]')].map((a) => a.getAttribute('href'))).toEqual(['/admin/link-ban-hang']);
    }
    await enter('xem trước tin nhắc');
    expect(window.location.search + window.location.hash).toBe('?tab=notificationTemplates#xem-truoc');
    const view = () => container.querySelector('[role="group"][aria-label="Mục mẫu thông báo"] [aria-pressed="true"]')?.textContent;
    expect(view()).toBe('Xem trước');
    await enter('Đơn hàng');
    await enter('zns');
    expect(window.location.search + window.location.hash).toBe('?tab=notificationTemplates');
    expect(view()).toBe('Mẫu tin');
    await enter('xem trước');
    expect(window.location.search + window.location.hash).toBe('?tab=notificationTemplates#xem-truoc');
    await enter('báo giá');
    expect(window.location.search + window.location.hash).toBe('?tab=b2bInquiries');
  });

  it('quản trị viên có lối vào năm trang riêng "Sự thật xanh", "Từ khoá tìm kiếm", "Cẩm nang", "Sự kiện quay quà" và "Link" cuối nhóm Nội dung: liên kết đúng trang, đủ 44px, bấm không đổi tab', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    const group = container.querySelector('nav[aria-label="Mục quản trị"] [role="group"][aria-label="Nội dung"]')!;
    const rows = [...group.querySelectorAll('li')].map((li) => navLabel(li));
    expect(rows.slice(-6)).toEqual(['Mẫu thông báo', 'Sự thật xanh', 'Từ khoá tìm kiếm', 'Cẩm nang', 'Sự kiện quay quà', 'Link']);
    expect(rows.filter((r) => /quay|khuyến mãi/i.test(r))).toEqual(['Sự kiện quay quà']);
    for (const [key, href] of [
      ['ecoFacts', '/admin/su-that-xanh'],
      ['searchTerms', '/admin/tu-khoa-tim'],
      ['guide', '/admin/cam-nang'],
      ['eventWheel', '/admin/su-kien-quay-qua'],
      ['sellerLinks', '/admin/link-ban-hang'],
    ] as const) {
      const a = group.querySelector<HTMLAnchorElement>(`a[data-nav-item="${key}"]`)!;
      expect(a.getAttribute('href')).toBe(href);
      expect(a.className).toContain('min-h-[44px]');
      a.addEventListener('click', (e) => e.preventDefault());
      click(a);
      await flush();
      expect(window.location.search).toBe('?tab=orders');
    }
  });

  it('Báo cáo tuần không còn mục menu riêng; nhân viên mở ?tab=reportWeekly về tab của mình, không gọi API tuần', async () => {
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    expect(container.querySelector('a[href="/admin/bao-cao-tuan"]')).toBeNull();

    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['MARKETING'] };
    window.history.replaceState(null, '', '/admin?tab=reportWeekly');
    await mount();
    await flush();
    expect(window.location.search).toBe('?tab=reportFunnel');
    expect(api.calls.some((c) => c.url.includes('/admin/growth/weekly'))).toBe(false);
  });

  it('quản trị viên và nhân viên CSKH có lối vào "Khách tới lúc mua lại"; nhân viên nhóm khác thì không', async () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({}).fn));
    const link = (c: HTMLElement) => c.querySelectorAll('nav[aria-label="Mục quản trị"] a[href="/admin/goi-mua-lai"]');
    expect(link((await mount()).container)).toHaveLength(1);

    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH'] };
    expect(link((await mount()).container)).toHaveLength(1);
    mocks.access = { role: 'STAFF', staffPermissions: ['KHO', 'MARKETING', 'KE_TOAN'] };
    expect(link((await mount()).container)).toHaveLength(0);
  });

  it('nhân viên (kể cả đủ mọi nhóm việc) không thấy lối vào "Sự thật xanh" và "Từ khoá tìm kiếm": API admin/eco-facts, admin/search-synonyms chỉ nhận ADMIN', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'] };
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    expect(nav.querySelector('a[href="/admin/su-that-xanh"]')).toBeNull();
    expect(nav.querySelector('a[href="/admin/tu-khoa-tim"]')).toBeNull();
    expect(nav.textContent).not.toContain('Sự thật xanh');
    expect(nav.textContent).not.toContain('Từ khoá tìm kiếm');
  });

  it('nhân viên nhóm MARKETING có lối vào "Cẩm nang" (API admin/articles mở cho MARKETING để soạn và gửi duyệt); CSKH, KHO, KE_TOAN thì không', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['MARKETING'] };
    vi.stubGlobal('fetch', vi.fn(mockFetch({}).fn));
    let r = await mount();
    const link = r.container.querySelector<HTMLAnchorElement>('nav[aria-label="Mục quản trị"] a[data-nav-item="guide"]');
    expect(link?.getAttribute('href')).toBe('/admin/cam-nang');
    r.unmount();
    mounted = mounted.filter((m) => m !== r);
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'KE_TOAN'] };
    r = await mount();
    expect(r.container.querySelector('nav[aria-label="Mục quản trị"] a[href="/admin/cam-nang"]')).toBeNull();
  });

  it('quản trị viên có lối vào "Bảng kiểm Giờ G" ngay dưới "Sức khoẻ hệ thống" trong nhóm Cài đặt: liên kết /admin/gio-g, đủ 44px, bấm không đổi tab', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    const group = container.querySelector('nav[aria-label="Mục quản trị"] [role="group"][aria-label="Cài đặt"]')!;
    const rows = [...group.querySelectorAll('li')].map((li) => navLabel(li));
    expect(rows.slice(-2)).toEqual(['Sức khoẻ hệ thống', 'Bảng kiểm Giờ G']);
    expect(rows).not.toContain('Theo dõi 12.12');
    const a = group.querySelector<HTMLAnchorElement>('a[data-nav-item="goLive"]')!;
    expect(a.getAttribute('href')).toBe('/admin/gio-g');
    expect(a.className).toContain('min-h-[44px]');
    a.addEventListener('click', (e) => e.preventDefault());
    click(a);
    await flush();
    expect(window.location.search).toBe('?tab=orders');
  });

  it('nhân viên (kể cả đủ mọi nhóm việc) không thấy lối vào "Bảng kiểm Giờ G": API admin/golive chỉ nhận ADMIN', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['CSKH', 'KHO', 'MARKETING', 'KE_TOAN'] };
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    const nav = container.querySelector('nav[aria-label="Mục quản trị"]')!;
    expect(nav.querySelector('a[href="/admin/gio-g"]')).toBeNull();
    expect(nav.textContent).not.toContain('Bảng kiểm Giờ G');
  });

  it('mọi trang con /admin/<thư mục>/page.tsx đều có lối vào từ menu quản trị (không còn trang mồ côi)', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const dir = path.resolve(__dirname);
    const pages = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'page.tsx')))
      // Trang chỉ chuyển hướng là đường dẫn cũ của màn đã gộp, không cần mục menu.
      .filter((d) => !fs.readFileSync(path.join(dir, d.name, 'page.tsx'), 'utf8').startsWith("import { redirect } from 'next/navigation';"))
      .map((d) => `/admin/${d.name}`);
    expect(pages.length).toBeGreaterThan(0);
    // Màn thu ngân không có mục menu riêng: quản trị viên mở nó từ tab "Tích điểm tại quầy".
    window.history.replaceState(null, '', '/admin?tab=posCredits');
    const api = mockFetch({});
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    const links = new Set([...container.querySelectorAll<HTMLAnchorElement>('a[href^="/admin/"]')].map((a) => a.getAttribute('href')));
    expect(pages.filter((p) => !links.has(p))).toEqual([]);
  });

  it('Báo cáo thay bảng đơn mới nhất bằng một lối sang tab Đơn hàng', async () => {
    window.history.replaceState(null, '', '/admin?tab=reports');
    const { container } = await mount();
    const find = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Đơn hàng mới nhất'));
    await waitFor(() => !!find());
    click(find()!);
    await flush();
    expect(window.location.search).toBe('?tab=orders');
  });

  it('thẻ Tích điểm đơn sàn mở tab và bật chip của phần có việc đầu tiên (hoàn một phần), không mặc định "Chờ duyệt" rỗng', async () => {
    mocks.inboxExternal = { review: 0, partial: 2, closed: 1, stale: 0, attempts: 0 };
    const api = mockFetch({
      '/admin/external-claims/attempts?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
      '/admin/external-claims?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="externalPoints"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=externalClaims');
    const list = api.calls.filter((c) => c.url.includes('/admin/external-claims?')).at(-1)!.url;
    expect(list).toContain('attention=partial_refund');
    expect(list).not.toContain('state=');
    expect(container.querySelector<HTMLSelectElement>('select[aria-label="Lọc yêu cầu"]')!.value).toBe('a:partial_refund');
  });

  it('thẻ Tích điểm đơn sàn có việc chờ duyệt thì mở chip "Chờ duyệt" như cũ', async () => {
    mocks.inboxExternal = { review: 3, partial: 2 };
    const api = mockFetch({
      '/admin/external-claims/attempts?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
      '/admin/external-claims?': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="externalPoints"]')!);
    await flush();
    expect(api.calls.filter((c) => c.url.includes('/admin/external-claims?')).at(-1)!.url).toContain('state=REVIEW');
    expect(container.querySelector<HTMLSelectElement>('select[aria-label="Lọc yêu cầu"]')!.value).toBe('s:REVIEW');
  });

  it('thẻ đơn đối tác đẩy lỗi mở Sức khoẻ hệ thống, danh sách đơn ERP lên đầu màn; mở lại từ menu thì về chỗ cũ', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const api = mockFetch({ '/admin/partner-b2c/failed-orders': { body: { orders: [] } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="partnerPushFailed"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=opsHealth');
    const cards = () => [...container.querySelectorAll('section[aria-label="Đơn ERP bị từ chối"]')];
    const first = () => container.querySelector('section[aria-label]')?.getAttribute('aria-label');
    expect(cards()).toHaveLength(1);
    expect(first()).toBe('Đơn ERP bị từ chối');
    expect(scroll).toHaveBeenCalled();
    click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button:not([aria-expanded])')].find((b) => navLabel(b) === 'Sức khoẻ hệ thống')!);
    await flush();
    expect(cards()).toHaveLength(0);
    expect(container.querySelector('[data-health-tabs] [role="tab"][aria-selected="true"]')?.textContent).toBe('Cần xem');
  });

  it('thẻ yêu cầu xoá tài khoản mở tab Người dùng ở mục Yêu cầu xoá', async () => {
    const api = mockFetch({ '/admin/account-deletion-requests': { body: [] } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="accountDeletionPending"]')!);
    await flush();
    expect(window.location.search + window.location.hash).toBe('?tab=users#account-deletions');
    expect(container.querySelector('#account-deletions')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
  });

  it('vào Người dùng từ thanh menu (không qua thẻ): mở ở Danh sách, chưa dựng khối yêu cầu xoá', async () => {
    const api = mockFetch({ '/admin/account-deletion-requests': { body: [] } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    window.history.replaceState(null, '', '/admin?tab=users');
    const { container } = await mount();
    await flush();
    expect(container.querySelector('table')).not.toBeNull();
    expect(container.querySelector('#account-deletions')).toBeNull();
  });

  it('mở mục Yêu cầu xoá từ thẻ xong, lần sau vào Người dùng từ số "Khách mới hôm nay" thì về Danh sách', async () => {
    const api = mockFetch({ '/admin/account-deletion-requests': { body: [] } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="accountDeletionPending"]')!);
    await flush();

    click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === 'Hôm nay')!);
    await flush();
    click(container.querySelector<HTMLButtonElement>('[role="group"][aria-label="Khách mới hôm nay"] button')!);
    await flush();
    expect(window.location.search + window.location.hash).toBe('?tab=users');
    expect(container.querySelector('table')).not.toBeNull();
  });

  it('bấm "Đã thu" mở Báo cáo ở mốc Hôm nay, nhưng lần sau vào Báo cáo từ thanh tab thì lại là 30 ngày mặc định', async () => {
    const api = mockFetch({
      '/admin/reports/revenue': { body: { range: { from: '2026-10-01', to: '2026-10-28', days: 28 }, basis: 'ngày đặt đơn, giờ Việt Nam', totals: { orders: 0, cancelled: 0, paidOrders: 0, gross: 0, partialRefund: 0, revenue: 0, gmv: 0, newUsers: 0 }, byDay: [], byChannel: [], byPlatform: [] } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    const period = () => container.querySelector<HTMLSelectElement>('select[aria-label="Kỳ xem"]')?.value;
    click(container.querySelector<HTMLButtonElement>('[role="group"][aria-label="Đã thu từ đơn hôm nay"] button')!);
    await waitFor(() => period() !== undefined);
    expect(period()).toBe('today');

    click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === 'Hôm nay')!);
    await flush();
    click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === 'Báo cáo')!);
    await flush();
    await waitFor(() => period() !== undefined);
    expect(period()).toBe('30');
  });

  it('thẻ ca nhân viên chờ duyệt mở tab Duyệt ca', async () => {
    const api = mockFetch({ '/admin/shifts': { body: [] }, '/admin/shift-templates': { body: [] } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="shiftsPending"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=shiftApproval');
  });

  it('thẻ đại lý báo đã chuyển khoản mở mục Đại lý, tab Công nợ', async () => {
    const api = mockFetch({
      '/admin/dealer-credit-reports': { body: [] },
      '/admin/dealers/accounts': { body: { data: [], meta: { page: 1, limit: 20, total: 0 }, month: '2026-10', summary: { totalDebt: 0, debtors: 0 } } },
      '/admin/dealer-tiers/manage': { body: { tiers: [], maxDiscountPct: 45, dealersWithoutTier: 0 } },
      '/admin/dealer-tiers/history': { body: [] },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="dealerCreditReported"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=dealerAccounts');
    expect(api.calls.some((c) => c.url.includes('/admin/dealer-credit-reports'))).toBe(true);
  });

  it('thẻ gian hàng chờ duyệt và sản phẩm thiếu ảnh mở đúng tab', async () => {
    const api = mockFetch({ '/admin/storefronts': { body: { data: [], meta: { total: 0, page: 1, limit: 20 } } }, '/admin/product-categories/products': { body: { items: [], total: 0, nextCursor: null } }, '/admin/pancake/categories': { body: [] }, '/admin/categories': { body: { items: [], limits: { maxRoots: 8, maxChildren: 8 } } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="storefrontsPending"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=storefronts');
    expect([...container.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent)).toContain('Chờ duyệt (2)');
    expect(api.calls.some((c) => c.url.includes('status=PENDING_APPROVAL'))).toBe(true);
    click([...container.querySelectorAll('nav[aria-label="Mục quản trị"] button')].find((b) => navLabel(b) === 'Hôm nay')!);
    await flush();
    click(container.querySelector('[data-inbox="productsMissingImage"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=productCategories');
    expect(api.calls.filter((c) => c.url.includes('/admin/product-categories/products')).at(-1)!.url).toContain('missingImage=1');
  });

  it('thẻ "Sản phẩm đang bán chưa có danh mục" mở tab Sản phẩm với chip chưa có danh mục (đang bán) bật sẵn', async () => {
    mocks.inboxUncategorized = 3;
    const api = mockFetch({
      '/admin/product-categories/products': { body: { items: [], total: 0, nextCursor: null } },
      '/admin/pancake/categories': { body: [] },
      '/admin/categories': { body: { items: [], limits: { maxRoots: 8, maxChildren: 8 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = await mount();
    click(container.querySelector('[data-inbox="productsUncategorized"]')!);
    await flush();
    expect(window.location.search).toBe('?tab=productCategories');
    expect(container.querySelector('button[aria-label="Bỏ lọc: Đang bán, chưa có danh mục"]')).not.toBeNull();
    click(container.querySelector('button[aria-controls="product-filters"]')!);
    await flush();
    const chip =[...container.querySelectorAll('button[aria-pressed="true"]')].find((b) => b.textContent?.startsWith('Đang bán, chưa có danh mục'));
    expect(chip?.textContent).toBe('Đang bán, chưa có danh mục (3)');
    const last = api.calls.filter((c) => c.url.includes('/admin/product-categories/products')).at(-1)!.url;
    expect(last).toContain('uncategorized=1');
    expect(last).toContain('onSale=1');
    expect(last).not.toContain('missingImage=1');
    // ADMIN mở được thẻ Cặp Refill nên thẻ Sản phẩm vẫn hỏi bảng cặp cho chip "Chưa ghép Refill" (tubu-w10-01).
    expect(api.calls.some((c) => c.url.includes('/admin/refill-pairs'))).toBe(true);
  });

  it('tab Người dùng: mặc định chỉ tài khoản thật, chọn "Hiện khách vãng lai (n)" thì gửi guests', async () => {
    window.history.replaceState(null, '', '/admin?tab=users');
    mocks.listUsersArgs = [];
    const { container } = await mount();
    expect(mocks.listUsersArgs.at(-1)).toEqual([1, undefined, false]);
    pickFromAddMenu(container, 'Hiện khách vãng lai (7)');
    await flush();
    expect(mocks.listUsersArgs.at(-1)).toEqual([1, undefined, true]);
    click([...container.querySelectorAll('button[aria-pressed="true"]')].find((b) => b.textContent === 'Khách vãng lai (7)')!);
    await flush();
    expect(container.querySelector('button[aria-pressed="true"]')).toBeNull();
    mocks.guestCount = 0;
  });

  it('tab Người dùng: bật chip khách vãng lai thì file CSV tải cùng tập với danh sách (guests)', async () => {
    window.history.replaceState(null, '', '/admin?tab=users');
    const { container } = await mount();
    pickFromAddMenu(container, 'Hiện khách vãng lai (7)');
    await flush();
    pickFromAddMenu(container, 'Xuất CSV người dùng');
    await flush();
    expect(mocks.downloadUsers).toHaveBeenLastCalledWith(undefined, true);
    mocks.guestCount = 0;
  });

  it('Tổng quan: số người dùng ghi chú khách vãng lai không tính vào', async () => {
    window.history.replaceState(null, '', '/admin?tab=dashboard');
    const { container } = await mount();
    await waitFor(() => container.querySelector('[data-stat="Người dùng"]') !== null);
    expect(container.querySelector('[data-stat="Người dùng"]')!.textContent).toContain('cộng tác viên (CTV)');
  });

  it('390px: trước danh sách đơn chỉ có ô tìm, trạng thái, kỳ và nút "Lọc thêm (n)"; bộ lọc còn lại nằm trong ngăn kéo', async () => {
    const mm = vi.fn().mockImplementation((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    window.matchMedia = mm as unknown as typeof window.matchMedia;
    try {
      window.history.replaceState(null, '', '/admin?tab=orders&pancake=attention');
      const { container } = await mount();
      expect(container.querySelector('input[aria-label="Từ ngày"]')).toBeNull();
      expect(container.querySelector('select[aria-label="Lọc đơn theo loại đơn"]')).toBeNull();
      // R-70: số theo trạng thái lấy từ GET /admin/orders/status-counts cùng bộ lọc (trừ trạng thái).
      expect(mocks.statusCountsCalls.at(-1)![0]).toEqual(expect.objectContaining({ pancake: 'attention' }));
      expect(mocks.statusCountsCalls.at(-1)![0]).not.toHaveProperty('status');
      selectValue(orderStatusSelect(container), 'PENDING_PAYMENT');
      await flush();
      expect(mocks.listOrders.mock.lastCall![1]).toBe('PENDING_PAYMENT');
      expect(selectedText(orderStatusSelect(container))).toBe('Chờ thanh toán (4)');
      expect(moreFiltersButton(container).textContent).toBe('Lọc thêm (1)');
      await openMoreFilters(container);
      expect(drawerSelect('Lọc đơn theo loại đơn')).not.toBeNull();
      expect(selectedText(drawerSelect('Lọc đơn theo Pancake'))).toContain('Cần xử lý Pancake');
      selectValue(orderPeriodSelect(container), 'today');
      await flush();
      expect(mocks.listOrders.mock.lastCall![7]).toBe(mocks.listOrders.mock.lastCall![8]);
      expect(mocks.listOrders.mock.lastCall![7]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });
});

describe('admin/page — 390px: Gomdon và hoá đơn nằm trong ngăn kéo "Lọc thêm (n)" (R-189)', () => {
  it('thu gom, hoá đơn tính vào (n) và bật/tắt được trong ngăn kéo; chờ chuyển khoản nằm ở ô trạng thái, không tính vào (n)', async () => {
    const mm = vi.fn().mockImplementation((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    window.matchMedia = mm as unknown as typeof window.matchMedia;
    try {
      window.history.replaceState(null, '', '/admin?tab=orders&recycling=attention&invoice=pending&queue=bank_transfer_to_confirm');
      const { container } = await mount();
      expect(selectedText(orderStatusSelect(container))).toBe('Chờ chuyển khoản (3, 1 quá hạn)');
      expect(moreFiltersButton(container).textContent).toBe('Lọc thêm (2)');
      const drawer = await openMoreFilters(container);
      expect(selectedText(drawerSelect('Lọc đơn theo thu gom'))).toContain('Cần xử lý thu gom');
      expect(selectedText(drawerSelect('Lọc đơn yêu cầu hoá đơn VAT'))).toContain('Hoá đơn chờ xuất');
      // Một lối vào cho một việc: chờ chuyển khoản chỉ ở ô trạng thái, ngăn kéo không lặp lại.
      expect([...drawer.querySelectorAll('option')].some((o) => o.textContent?.includes('Chờ chuyển khoản'))).toBe(false);
      selectValue(drawerSelect('Lọc đơn theo thu gom'), '');
      await flush();
      expect(moreFiltersButton(container).textContent).toBe('Lọc thêm (1)');
      click([...drawer.querySelectorAll('button')].find((b) => b.textContent === 'Xoá lọc')!);
      await flush();
      expect(moreFiltersButton(container).textContent).toBe('Lọc thêm');
      expect(selectedText(orderStatusSelect(container))).toBe('Chờ chuyển khoản (3, 1 quá hạn)');
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });
});

// Đơn hàng: F5 giữ bộ lọc, hồ sơ khách ↔ đơn của khách, xác nhận tiền không làm mất mạch làm việc.
describe('admin/page — đơn hàng: bộ lọc theo link, hồ sơ khách, xác nhận tiền', () => {
  const orderOf = (code: string, over: Record<string, unknown> = {}) => ({
    id: `id-${code}`,
    code,
    status: 'PENDING_PAYMENT',
    type: 'RETAIL',
    total: 250000,
    paymentMethod: 'BANK_TRANSFER',
    paymentStatus: 'UNPAID',
    fulfiller: 'TUBU',
    createdAt: '2026-10-14T01:00:00.000Z',
    user: { id: 'u1', fullName: 'Nguyễn An', phone: '0944444444' },
    items: [],
    allowedTransitions: ['CANCELLED'],
    canConfirmPayment: true,
    ...over,
  });
  const PROFILE = {
    user: {
      id: 'u1', fullName: 'Nguyễn An', phone: '0944444444', email: null, role: 'CUSTOMER', staffPermissions: [], referralCode: 'AN1',
      pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0, isBlocked: false, blockedAt: null, blockedReason: null,
      createdAt: '2026-09-01T00:00:00.000Z', tier: null,
    },
    orders: { items: [{ id: 'o1', code: 'TT1', status: 'DELIVERED', paymentMethod: 'COD', paymentStatus: 'PAID', total: 120000, createdAt: '2026-10-01T00:00:00.000Z', fulfiller: 'TUBU' }], total: 3 },
    wallet: [], points: [], roleHistory: [], blockHistory: [], grants: [],
  };
  const lastArgs = () => mocks.listOrders.mock.lastCall!;
  const optionText = (c: HTMLElement, value: string) => [...orderStatusSelect(c).options].find((o) => o.value === value)?.textContent;
  const narrowScreen = () => {
    const mm = vi.fn().mockImplementation((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    window.matchMedia = mm as unknown as typeof window.matchMedia;
  };
  afterEach(() => {
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it('link có status và invoice mở đúng bộ lọc và F5 giữ nguyên; giá trị lạ bị bỏ khỏi link', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&status=CONFIRMED&invoice=pending');
    await mount();
    expect(lastArgs()[1]).toBe('CONFIRMED');
    expect(lastArgs()[5]).toBe('pending');
    expect(window.location.search).toBe('?tab=orders&status=CONFIRMED&invoice=pending');

    document.body.innerHTML = '';
    window.history.replaceState(null, '', '/admin?tab=orders&status=HACK&invoice=zzz&queue=nope');
    await mount();
    expect(lastArgs()[1]).toBeUndefined();
    expect(lastArgs()[5]).toBeUndefined();
    expect(window.location.search).toBe('?tab=orders');
  });

  it('F5 và link giữ ô tìm và khoảng ngày: ?q=&from=&to= mở đúng bộ lọc, link theo kịp, ngày sai định dạng bị bỏ', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&q=TB7K4M&from=2026-12-12&to=2026-12-13');
    await mount();
    expect(lastArgs()[2]).toBe('TB7K4M');
    expect(lastArgs()[7]).toBe('2026-12-12');
    expect(lastArgs()[8]).toBe('2026-12-13');
    expect(window.location.search).toBe('?tab=orders&q=TB7K4M&from=2026-12-12&to=2026-12-13');

    document.body.innerHTML = '';
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/admin?tab=orders&from=hom-nay&to=12/12');
    await mount();
    expect(lastArgs()[7]).toBeUndefined();
    expect(lastArgs()[8]).toBeUndefined();
    expect(window.location.search).toBe('?tab=orders');
  });

  it.each([['tên khách', 'Nguyễn Thị Hoa'], ['SĐT đầy đủ', '0912345678'], ['SĐT có ngoặc', '(+84) 912 345 678'], ['SĐT một phần', '09123456']])(
    'ô tìm đơn là %s: không lên URL nhưng F5 vẫn mở đúng chuỗi đã gõ',
    async (_label, typedText) => {
      window.history.replaceState(null, '', '/admin?tab=orders');
      const first = await mount();
      const box = first.container.querySelector<HTMLInputElement>('input[aria-label^="Tìm đơn theo mã đơn"]')!;
      typeInto(box, typedText);
      act(() => box.closest('form')!.requestSubmit());
      await flush();
      expect(lastArgs()[2]).toBe(typedText);
      expect(window.location.search).toBe('?tab=orders');
      first.unmount();
      mounted = mounted.filter((m) => m !== first);
      await mount();
      expect(lastArgs()[2]).toBe(typedText);
    },
  );

  it('hàng đợi chuyển khoản vào bằng link: ô trạng thái chọn "Chờ chuyển khoản" kèm số quá hạn, đổi hàng đợi và bỏ được, link theo kịp', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&status=PENDING_PAYMENT&queue=bank_transfer_to_confirm');
    const { container } = await mount();
    expect(lastArgs()[9]).toEqual({ queue: 'bank_transfer_to_confirm', order: 'asc' });
    expect(selectedText(orderStatusSelect(container))).toBe('Chờ chuyển khoản (3, 1 quá hạn)');

    selectValue(orderStatusSelect(container), 'queue:dealer_transfer_to_confirm');
    await flush();
    expect(lastArgs()[9]).toEqual({ queue: 'dealer_transfer_to_confirm', order: 'asc' });
    expect(selectedText(orderStatusSelect(container))).toBe('Đại lý chờ tiền (2)');
    expect(window.location.search).toBe('?tab=orders&status=PENDING_PAYMENT&queue=dealer_transfer_to_confirm');

    selectValue(orderStatusSelect(container), '');
    await flush();
    expect(lastArgs()[9]).toEqual({});
    expect(lastArgs()[1]).toBeUndefined();
    expect(window.location.search).toBe('?tab=orders');
  });

  it('"Đơn hoa chờ tiền": chọn thì lọc đúng hàng đợi kèm trạng thái chờ thanh toán, link theo kịp', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    selectValue(orderStatusSelect(container), 'queue:partner_transfer_to_confirm');
    await flush();
    expect(lastArgs()[1]).toBe('PENDING_PAYMENT');
    expect(lastArgs()[9]).toEqual({ queue: 'partner_transfer_to_confirm', order: 'asc' });
    expect(window.location.search).toBe('?tab=orders&status=PENDING_PAYMENT&queue=partner_transfer_to_confirm');
  });

  it('QTDON-06: bật rồi tắt hàng đợi trả trạng thái và thứ tự về giá trị trước khi bật', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&status=CONFIRMED');
    const { container } = await mount();
    expect(lastArgs()[1]).toBe('CONFIRMED');
    selectValue(orderStatusSelect(container), 'queue:bank_transfer_to_confirm');
    await flush();
    expect(lastArgs()[1]).toBe('PENDING_PAYMENT');
    expect(lastArgs()[9]).toEqual({ queue: 'bank_transfer_to_confirm', order: 'asc' });
    click(activeFilters(container)[0]!);
    await flush();
    expect(lastArgs()[1]).toBe('CONFIRMED');
    expect(lastArgs()[9]).toEqual({});
  });

  it('w7-03: số hàng đợi đọc từ GET orders/ops-counts cùng bộ lọc kể cả trạng thái (số vãng lai đếm theo nó); lỗi thì chỉ có nhãn, không in 0', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&status=CONFIRMED&invoice=pending');
    const { container } = await mount();
    expect(optionText(container, 'queue:bank_transfer_overdue_cancelled')).toBe('Tự huỷ quá hạn chuyển khoản 24h (4)');
    expect(mocks.opsCountsCalls.at(-1)![0]).toEqual(expect.objectContaining({ invoice: 'pending', status: 'CONFIRMED' }));

    document.body.innerHTML = '';
    mocks.opsCountsMode = 'fail';
    const again = await mount();
    expect(optionText(again.container, 'queue:bank_transfer_overdue_cancelled')).toBe('Tự huỷ quá hạn chuyển khoản 24h');
    await openMoreFilters(again.container);
    expect([...drawerSelect('Lọc đơn khách vãng lai').options].map((o) => o.textContent)).toEqual(['Mọi khách', 'Khách vãng lai']);
  });

  it('w7-03: "Tự huỷ quá hạn chuyển khoản" lọc đơn hệ thống tự huỷ (Đã huỷ, mới nhất trước), F5 giữ; bỏ lọc trả về trạng thái trước', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    selectValue(orderStatusSelect(container), 'queue:bank_transfer_overdue_cancelled');
    await flush();
    expect(lastArgs()[1]).toBe('CANCELLED');
    expect(lastArgs()[9]).toEqual({ queue: 'bank_transfer_overdue_cancelled', order: 'desc' });
    expect(activeFilters(container)[0]!.textContent).toBe('Đơn chuyển khoản hệ thống tự huỷ vì quá hạn, mới nhất trước');
    expect(window.location.search).toBe('?tab=orders&status=CANCELLED&queue=bank_transfer_overdue_cancelled');

    document.body.innerHTML = '';
    const again = await mount();
    expect(lastArgs()[1]).toBe('CANCELLED');
    expect(lastArgs()[9]).toEqual({ queue: 'bank_transfer_overdue_cancelled', order: 'desc' });
    click(activeFilters(again.container)[0]!);
    await flush();
    expect(lastArgs()[1]).toBeUndefined();
    expect(lastArgs()[9]).toEqual({});
    expect(window.location.search).toBe('?tab=orders');
  });

  it('Y75: "Quá 3 ngày chưa xử lý" lọc đơn treo ở mọi trạng thái, cũ nhất trước, F5 giữ; bỏ lọc trả về trạng thái trước', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders&status=DELIVERED');
    const { container } = await mount();
    selectValue(orderStatusSelect(container), 'queue:stuck');
    await flush();
    expect(lastArgs()[1]).toBeUndefined();
    expect(lastArgs()[9]).toEqual({ queue: 'stuck', order: 'asc' });
    expect(window.location.search).toBe('?tab=orders&queue=stuck');
    click(activeFilters(container)[0]!);
    await flush();
    expect(lastArgs()[1]).toBe('DELIVERED');
    expect(lastArgs()[9]).toEqual({});

    document.body.innerHTML = '';
    window.history.replaceState(null, '', '/admin?tab=orders&queue=stuck');
    const again = await mount();
    expect(lastArgs()[9]).toEqual({ queue: 'stuck', order: 'asc' });
    expect(selectedText(orderStatusSelect(again.container))).toBe('Quá 3 ngày chưa xử lý (6)');
  });

  it('w7-03: "Khách vãng lai" thêm guest=web, ghép được với chờ chuyển khoản, link giữ; số hàng đợi gửi kèm guest', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    await openMoreFilters(container);
    selectValue(drawerSelect('Lọc đơn khách vãng lai'), 'web');
    await flush();
    expect(lastArgs()[9]).toEqual({ guest: 'web' });
    expect(window.location.search).toBe('?tab=orders&guest=web');
    expect(mocks.opsCountsCalls.at(-1)![0]).toEqual(expect.objectContaining({ guest: 'web' }));
    selectValue(orderStatusSelect(container), 'queue:bank_transfer_to_confirm');
    await flush();
    expect(lastArgs()[9]).toEqual({ guest: 'web', queue: 'bank_transfer_to_confirm', order: 'asc' });
    expect(window.location.search).toBe('?tab=orders&status=PENDING_PAYMENT&queue=bank_transfer_to_confirm&guest=web');

    click([...document.querySelectorAll('[role="dialog"] button')].find((b) => /^Xem .*đơn$/.test(b.textContent ?? ''))!);
    await flush();
    document.body.innerHTML = '';
    const again = await mount();
    expect(lastArgs()[9]).toEqual({ queue: 'bank_transfer_to_confirm', order: 'asc', guest: 'web' });
    click(activeFilters(again.container).find((b) => b.textContent === 'Khách vãng lai')!);
    await flush();
    expect(lastArgs()[9]).toEqual({ queue: 'bank_transfer_to_confirm', order: 'asc' });
  });

  it('w7-03: dòng đơn hiện badge nguồn khách, SĐT vãng lai, hạn/quá hạn CK, lý do huỷ và lúc nhả kho (bảng lẫn thẻ 390px)', async () => {
    mocks.orders = [
      orderOf('TBG1', { user: { id: 'g1', fullName: null, phone: null }, guestPhone: '0977000111', guestSource: 'guest', paymentDeadline: '2020-01-01T01:00:00.000Z' }),
      orderOf('TBG2', { guestPhone: '0977000222', guestSource: 'merged', paymentDeadline: '2099-01-01T01:00:00.000Z' }),
      orderOf('TBG3', {
        status: 'CANCELLED',
        allowedTransitions: [],
        canConfirmPayment: false,
        cancellation: { at: '2026-11-19T02:05:00.000Z', note: 'Tự động hủy do quá hạn chuyển khoản 24h', actorType: 'SYSTEM', overdue: true },
      }),
      orderOf('TBG4', { status: 'CANCELLED', allowedTransitions: [], canConfirmPayment: false, cancellation: { at: '2026-11-19T02:05:00.000Z', note: null, actorType: 'CUSTOMER', overdue: false } }),
    ];
    window.history.replaceState(null, '', '/admin?tab=orders');
    for (const narrow of [false, true]) {
      document.body.innerHTML = '';
      if (narrow) narrowScreen();
      const { container } = await mount();
      const text = (code: string) =>
        [...container.querySelectorAll(narrow ? '[data-orders-cards] li' : 'tbody tr')].find((r) => r.textContent?.includes(code))!.textContent!;
      expect(text('TBG1')).toContain('Vãng lai');
      expect(text('TBG1')).toContain('0977000111');
      expect(text('TBG1')).toContain('Quá hạn CK từ 08:00 01/01');
      expect(text('TBG2')).toContain('Đã gộp Zalo');
      expect(text('TBG2')).toContain('Hạn CK 08:00 01/01');
      expect(text('TBG3')).toContain('Tự huỷ quá hạn CK · nhả kho 09:05 19/11');
      expect(text('TBG3')).toContain('Tự động hủy do quá hạn chuyển khoản 24h');
      expect(text('TBG4')).toContain('Khách huỷ · nhả kho 09:05 19/11');
      expect(text('TBG4')).not.toContain('Vãng lai');
    }
  });

  it('w8-01: số tin MSS đã nhắc chuyển khoản hiện cạnh quá hạn CK (đơn chờ tiền) và cạnh lý do tự huỷ; MSS chưa báo hay đơn đã trả thì không hiện', async () => {
    const reminded = { paymentRemindersSent: 2, paymentLastRemindedAt: '2026-11-19T13:02:00.000Z' };
    mocks.orders = [
      orderOf('TBR1', { status: 'PENDING_PAYMENT', paymentDeadline: '2020-01-01T01:00:00.000Z', ...reminded }),
      orderOf('TBR2', {
        status: 'CANCELLED',
        allowedTransitions: [],
        canConfirmPayment: false,
        cancellation: { at: '2026-11-19T02:05:00.000Z', note: 'Tự động hủy do quá hạn chuyển khoản 24h', actorType: 'SYSTEM', overdue: true },
        ...reminded,
      }),
      orderOf('TBR3', { status: 'PENDING_PAYMENT', paymentDeadline: '2020-01-01T01:00:00.000Z' }),
      orderOf('TBR4', { status: 'CONFIRMED', paymentStatus: 'PAID', paymentDeadline: null, ...reminded }),
      orderOf('TBR5', { status: 'PENDING_PAYMENT', paymentDeadline: '2020-01-01T01:00:00.000Z', paymentRemindersSent: 0, paymentLastRemindedAt: null }),
    ];
    window.history.replaceState(null, '', '/admin?tab=orders');
    for (const narrow of [false, true]) {
      document.body.innerHTML = '';
      if (narrow) narrowScreen();
      const { container } = await mount();
      const rowOf = (code: string) => [...container.querySelectorAll(narrow ? '[data-orders-cards] li' : 'tbody tr')].find((r) => r.textContent?.includes(code))!;
      const lines = (code: string) => [...rowOf(code).querySelectorAll('[data-payment-reminders]')].map((e) => e.textContent);
      // Bảng có bản sao md:hidden trong ô mã đơn (jsdom không ẩn theo CSS): mỗi bản một dòng, cùng nội dung.
      expect(new Set(lines('TBR1'))).toEqual(new Set(['Đã nhắc chuyển khoản 2 lần · gần nhất 20:02 19/11/2026']));
      expect(rowOf('TBR1').textContent).toContain('Quá hạn CK từ 08:00 01/01');
      expect(new Set(lines('TBR2'))).toEqual(new Set(['Đã nhắc chuyển khoản 2 lần · gần nhất 20:02 19/11/2026']));
      expect(lines('TBR3')).toEqual([]);
      expect(lines('TBR4')).toEqual([]);
      expect(new Set(lines('TBR5'))).toEqual(new Set(['Chưa gửi tin nhắc chuyển khoản']));
    }
  });

  it('chi tiết đơn có tên và SĐT khách kèm nút "Xem hồ sơ"; mã đơn trong hồ sơ mở đúng đơn đó', async () => {
    mocks.orders = [orderOf('TB10')];
    mocks.userDetail.mockResolvedValue(PROFILE);
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!);
    await flush();
    const line = container.querySelector('[data-order-customer]')!;
    expect(line.textContent).toContain('Khách: Nguyễn An · 0944444444');
    click([...line.querySelectorAll('button')].find((b) => b.textContent === 'Xem hồ sơ')!);
    await flush();
    expect(mocks.userDetail).toHaveBeenCalledWith('u1');
    const dialog = document.body.querySelector('[role="dialog"]')!;
    click([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'TT1')!);
    await flush();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(lastArgs()[2]).toBe('TT1');
  });

  it('nhân viên không có nhóm CSKH không thấy nút "Xem hồ sơ" (API hồ sơ chỉ mở cho ADMIN và CSKH)', async () => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: ['KHO'] };
    mocks.orders = [orderOf('TB10')];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!);
    await flush();
    expect(container.querySelector('[data-order-customer]')!.textContent).toContain('Nguyễn An');
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Xem hồ sơ')).toBe(false);
  });

  it('"Xem tất cả N đơn" trong hồ sơ ở tab Người dùng mở tab Đơn hàng lọc theo khách, có nhãn tên khách', async () => {
    mocks.userDetail.mockResolvedValue(PROFILE);
    window.history.replaceState(null, '', '/admin?tab=users');
    const { container } = await mount();
    click(container.querySelector('button[aria-label="Xem chi tiết Nguyễn An"]'));
    await flush();
    click([...document.body.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Xem tất cả 3 đơn')!);
    await flush();
    expect(window.location.search).toBe('?tab=orders');
    expect(lastArgs()[9]).toEqual({ userId: 'u1', order: 'desc' });
    expect(activeFilters(container).map((b) => b.textContent)).toEqual(['Đơn của Nguyễn An']);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it('xác nhận tiền xong: danh sách giữ câu "Đã ghi nhận đơn … Còn N đơn chờ." thay cho khối biến mất cùng đơn', async () => {
    const api = mockFetch({ '/confirm-payment': { body: { ok: true, alreadyPaid: false, message: 'Đã xác nhận nhận tiền đơn TB10.', order: {} } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    mocks.orders = [orderOf('TB10'), orderOf('TB11')];
    window.history.replaceState(null, '', '/admin?tab=orders&status=PENDING_PAYMENT&queue=bank_transfer_to_confirm');
    const { container } = await mount();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!);
    await flush();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Đã nhận tiền')!);
    await flush();
    answerConfirm(true);
    await flush();
    expect(api.calls.some((c) => c.url.includes('/admin/orders/id-TB10/confirm-payment'))).toBe(true);
    const note = [...container.querySelectorAll('[role="status"]')].find((e) => e.textContent?.includes('Đã ghi nhận đơn TB10'))!;
    expect(note.textContent).toContain('Còn 59 đơn chờ.');
    click([...note.querySelectorAll('button')].find((b) => b.textContent === 'Ẩn')!);
    expect(container.textContent).not.toContain('Đã ghi nhận đơn TB10');
  });

  it('390px: xác nhận tiền một đơn trong hàng đợi thì ngăn kéo mở luôn đơn kế tiếp thay vì đóng', async () => {
    narrowScreen();
    const api = mockFetch({ '/confirm-payment': { body: { ok: true, alreadyPaid: false, message: 'Đã xác nhận nhận tiền đơn TB10.', order: {} } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    mocks.orders = [orderOf('TB10'), orderOf('TB11')];
    window.history.replaceState(null, '', '/admin?tab=orders&status=PENDING_PAYMENT&queue=bank_transfer_to_confirm');
    const { container } = await mount();
    act(() => (container.querySelector('[data-orders-cards] > li button') as HTMLElement).click());
    await flush();
    let dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Đơn TB10');
    click([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Đã nhận tiền')!);
    await flush();
    answerConfirm(true);
    await flush();
    dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Đơn TB11');
    expect(dialog.textContent).not.toContain('Đã xác nhận nhận tiền đơn TB10');
    expect(dialog.textContent).toContain('Đã ghi nhận đơn TB10');
    expect(dialog.textContent).toContain('Còn 59 đơn chờ.');
    expect(container.textContent).toContain('Đã ghi nhận đơn TB10');
  });

  it('390px, Y75: xác nhận tiền ở bộ lọc đơn treo không đếm lùi "Còn N đơn chờ" và không nhảy đơn, vì đơn vẫn còn treo; "Bỏ lọc" trả về trạng thái trước', async () => {
    narrowScreen();
    const api = mockFetch({ '/confirm-payment': { body: { ok: true, alreadyPaid: false, message: 'Đã xác nhận nhận tiền đơn TB10.', order: {} } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    mocks.orders = [orderOf('TB10'), orderOf('TB11')];
    window.history.replaceState(null, '', '/admin?tab=orders&status=DELIVERED');
    const { container } = await mount();
    selectValue(orderStatusSelect(container), 'queue:stuck');
    await flush();
    act(() => (container.querySelector('[data-orders-cards] > li button') as HTMLElement).click());
    await flush();
    click([...document.body.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Đã nhận tiền')!);
    await flush();
    answerConfirm(true);
    await flush();
    expect(container.textContent).toContain('Đã ghi nhận đơn TB10');
    expect(container.textContent).not.toContain('đơn chờ.');
    expect(document.body.querySelector('[role="dialog"]')?.textContent ?? '').not.toContain('Đơn TB11');
    click(activeFilters(container)[0]!);
    await flush();
    expect(lastArgs()[1]).toBe('DELIVERED');
    expect(lastArgs()[9]).toEqual({});
  });

  it('390px: đơn chưa có id (nhận diện bằng mã đơn) vẫn được chuyển sang đơn kế tiếp khi ngăn kéo còn mở đúng đơn vừa xác nhận', async () => {
    narrowScreen();
    const api = mockFetch({ '/confirm-payment': { body: { ok: true, alreadyPaid: false, message: 'Đã xác nhận nhận tiền đơn TB10.', order: {} } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    mocks.orders = [orderOf('TB10', { id: '' }), orderOf('TB11', { id: '' })];
    window.history.replaceState(null, '', '/admin?tab=orders&status=PENDING_PAYMENT&queue=bank_transfer_to_confirm');
    const { container } = await mount();
    act(() => (container.querySelector('[data-orders-cards] > li button') as HTMLElement).click());
    await flush();
    let dialog = document.body.querySelector('[role="dialog"]')!;
    click([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Đã nhận tiền')!);
    await flush();
    answerConfirm(true);
    await flush();
    dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Đơn TB11');
  });

  // Wave 101B: ngăn kéo đóng được lúc lệnh xác nhận tiền còn bay; lệnh xong muộn không được thay ngăn kéo của đơn khác đang mở bằng "đơn kế tiếp".
  describe('390px: lệnh xác nhận tiền xong muộn sau khi khách đã rời đơn', () => {
    const setup = async () => {
      narrowScreen();
      const api = mockFetch({ '/confirm-payment': { body: { ok: true, alreadyPaid: false, message: 'Đã xác nhận nhận tiền đơn TB10.', order: {} } } });
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const sent: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('/confirm-payment')) {
          sent.push(url);
          await gate;
        }
        return api.fn(url, init);
      }));
      mocks.orders = [orderOf('TB10'), orderOf('TB11'), orderOf('TB12')];
      window.history.replaceState(null, '', '/admin?tab=orders&status=PENDING_PAYMENT&queue=bank_transfer_to_confirm');
      const { container } = await mount();
      const cards = () => [...container.querySelectorAll<HTMLElement>('[data-orders-cards] > li button')];
      act(() => cards()[0]!.click());
      await flush();
      const dlg = () => document.body.querySelector('[role="dialog"]');
      click([...dlg()!.querySelectorAll('button')].find((b) => b.textContent === 'Đã nhận tiền')!);
      await flush();
      answerConfirm(true);
      await flush();
      expect(sent.some((u) => u.includes('/admin/orders/id-TB10/confirm-payment'))).toBe(true);
      click(dlg()!.querySelector('button[aria-label="Đóng"]'));
      await flush();
      expect(dlg()).toBeNull();
      return { container, cards, dlg, release };
    };

    it('mở đơn khác rồi lệnh cũ xong: ngăn kéo vẫn là đơn khác, không bị thay bằng đơn kế tiếp của đơn cũ', async () => {
      const { cards, dlg, release } = await setup();
      act(() => cards()[2]!.click());
      await flush();
      expect(dlg()!.textContent).toContain('Đơn TB12');
      await act(async () => release());
      await flush(6);
      expect(dlg()).not.toBeNull();
      expect(dlg()!.textContent).toContain('Đơn TB12');
      expect(dlg()!.textContent).not.toContain('Đang mở đơn kế tiếp');
    });

    it('không mở gì: lệnh cũ xong thì ngăn kéo vẫn đóng, danh sách giữ câu báo', async () => {
      const { container, dlg, release } = await setup();
      await act(async () => release());
      await flush(6);
      expect(dlg()).toBeNull();
      expect(container.textContent).toContain('Đã ghi nhận đơn TB10');
    });
  });

  it('máy chủ báo alreadyPaid (người khác xác nhận trước): dòng báo hiện đúng câu của máy chủ, không nói như chính mình vừa ghi nhận', async () => {
    const already = 'Đơn TB10 đã được ghi nhận thanh toán trước đó.';
    const api = mockFetch({ '/confirm-payment': { body: { ok: true, alreadyPaid: true, message: already, order: {} } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    mocks.orders = [orderOf('TB10'), orderOf('TB11')];
    window.history.replaceState(null, '', '/admin?tab=orders&status=PENDING_PAYMENT&queue=bank_transfer_to_confirm');
    const { container } = await mount();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Xem & Sửa')!);
    await flush();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Đã nhận tiền')!);
    await flush();
    answerConfirm(true);
    await flush();
    const note = [...container.querySelectorAll('[role="status"]')].find((e) => e.textContent?.includes('Còn 59 đơn chờ.'))!;
    expect(note.textContent).toContain(already);
    expect(note.textContent).not.toContain('Đã ghi nhận đơn TB10.');
  });
});

describe('admin/page — ô ngày giờ và ghi chú link video', () => {
  it('mã giảm giá: ngày hết hạn trước ngày bắt đầu báo lỗi và khoá nút; cùng ngày thì cho tạo', async () => {
    window.history.replaceState(null, '', '/admin?tab=coupons');
    click(btn((await mount()).container, 'Tạo mã'));
    await flush();
    const container = drawer()!;
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'WELCOME30');
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá') as HTMLButtonElement;
    typeInto(container.querySelector('input[aria-label="Mã giảm giá bắt đầu từ ngày"]'), '20102027');
    typeInto(container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]'), '10102027');
    expect(container.textContent).toContain('Ngày hết hạn không được sớm hơn ngày bắt đầu. Hãy chọn lại');
    expect(create.disabled).toBe(true);
    // Rời ô xong vẫn chỉ MỘT câu giải thích, không thêm câu chung "ngoài khoảng cho phép".
    act(() => container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await flush();
    expect(container.textContent).not.toContain('Ngày nằm ngoài khoảng cho phép.');
    expect(container.textContent).toContain('Ngày hết hạn không được sớm hơn ngày bắt đầu.');
    typeInto(container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]'), '20102027');
    expect(container.textContent).not.toContain('Ngày hết hạn không được sớm hơn ngày bắt đầu.');
    expect(create.disabled).toBe(false);
  });

  it('mã giảm giá: Bắt đầu để trống mà Hết hạn đã qua thì khoá nút và báo ngày hết hạn đã qua; hôm nay thì cho tạo', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T12:00:00+07:00'), shouldAdvanceTime: true });
    window.history.replaceState(null, '', '/admin?tab=coupons');
    click(btn((await mount()).container, 'Tạo mã'));
    await flush();
    const container = drawer()!;
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'WELCOME30');
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá') as HTMLButtonElement;
    typeInto(container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]'), '01012020');
    expect(container.textContent).toContain('Ngày hết hạn đã qua. Chọn ngày hết hạn từ hôm nay trở đi.');
    expect(create.disabled).toBe(true);
    const [y, m, d] = vnTodayKey().split('-');
    typeInto(container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]'), `${d}${m}${y}`);
    expect(container.textContent).not.toContain('Ngày hết hạn đã qua.');
    expect(create.disabled).toBe(false);
  });

  it('mã giảm giá: Bắt đầu đã qua và Hết hạn cũng đã qua (sau Bắt đầu) thì vẫn khoá nút và báo ngày hết hạn đã qua', async () => {
    window.history.replaceState(null, '', '/admin?tab=coupons');
    click(btn((await mount()).container, 'Tạo mã'));
    await flush();
    const container = drawer()!;
    typeInto(container.querySelector('input[placeholder^="Mã"]'), 'WELCOME30');
    const create = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tạo mã giảm giá') as HTMLButtonElement;
    typeInto(container.querySelector('input[aria-label="Mã giảm giá bắt đầu từ ngày"]'), '01012019');
    typeInto(container.querySelector('input[aria-label="Mã giảm giá hết hạn ngày"]'), '01012020');
    expect(container.textContent).toContain('Ngày hết hạn đã qua. Chọn ngày hết hạn từ hôm nay trở đi.');
    expect(create.disabled).toBe(true);
  });

  it('giờ vàng: chọn giờ kiểu 24 giờ, 20:00 gửi đúng mốc ISO (không còn AM/PM)', async () => {
    window.history.replaceState(null, '', '/admin?tab=flashSales');
    const container = await openSaleCreate((await mount()).container);
    const hours =[...container.querySelectorAll<HTMLSelectElement>('select[aria-label="Giờ vàng bắt đầu lúc: giờ"] option')].map((o) => o.value);
    expect(hours).toHaveLength(24);
    expect(hours[20]).toBe('20');
    typeInto(labelledInput(container, 'Tên đợt'), 'Đợt tối');
    setDateTime(container, 'Giờ vàng bắt đầu lúc', '2026-10-20T20:00');
    setDateTime(container, 'Giờ vàng kết thúc lúc', '2026-10-20T23:45');
    mocks.createFlashSale.mockResolvedValueOnce({});
    click(btn(container, 'Tạo đợt giờ vàng'));
    await flush();
    expect(mocks.createFlashSale).toHaveBeenCalledWith({
      title: 'Đợt tối',
      startAt: '2026-10-20T13:00:00.000Z',
      endAt: '2026-10-20T16:45:00.000Z',
    });
  });

  it('Học viện: link video không phải file .mp4/.webm/.m4v được báo trước khi lưu, file trực tiếp thì không báo', async () => {
    mocks.courses = [{ id: 'c1', title: 'Bán hàng 101', description: null, coverUrl: null, sortOrder: 1, isPublished: false, lessons: [] }];
    window.history.replaceState(null, '', '/admin?tab=academy');
    const { container } = await mount();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Quản lý')!);
    await flush();
    selectValue(container.querySelector('select[aria-label="Loại bài học"]'), 'VIDEO');
    const url = container.querySelector('input[placeholder="Video URL"]');
    typeInto(url, 'https://youtu.be/abc');
    expect(container.textContent).toContain('Mini App chỉ phát file .mp4/.webm/.m4v');
    typeInto(url, 'https://cdn.tubutree.vn/bai-1.mp4');
    expect(container.textContent).not.toContain('Mini App chỉ phát file');
  });

  it('tab Đổi/Trả: ô tìm theo mã đơn hoặc SĐT gửi `q` đã cắt khoảng trắng lên API', async () => {
    window.history.replaceState(null, '', '/admin?tab=returns');
    const { container } = await mount();
    typeInto(container.querySelector('input[aria-label="Tìm yêu cầu đổi/trả theo mã đơn hoặc SĐT khách"]'), '  0944444444 ');
    await waitFor(() => mocks.returnsArgs.some((a) => a[4] === '0944444444'));
    expect(mocks.returnsArgs.at(-1)![4]).toBe('0944444444');
  });

  it('tab Đổi/Trả: tìm tên không ra gì thì câu rỗng nói rõ nguyên nhân hay gặp, không chỉ "không khớp"', async () => {
    window.history.replaceState(null, '', '/admin?tab=returns');
    const { container } = await mount();
    typeInto(container.querySelector('input[aria-label="Tìm yêu cầu đổi/trả theo mã đơn hoặc SĐT khách"]'), 'Nguyễn');
    await waitFor(() => container.textContent?.includes('Không có yêu cầu đổi/trả nào khớp "Nguyễn".') === true);
    expect(container.textContent).toContain('Nếu tên quá phổ biến, gõ họ tên đầy đủ hơn.');
  });
});

describe('admin/page — đối soát tồn Pancake và đổi trạng thái hàng loạt (w14-03)', () => {
  const order = { id: 'o1', code: 'TT100', status: 'CONFIRMED', total: 250000, paymentMethod: 'COD', paymentStatus: 'UNPAID', createdAt: '2026-10-02T03:00:00.000Z', user: { fullName: 'Khách A', phone: '0922222222' }, items: [] };
  const asStaff = (perms: string[]) => {
    mocks.auth = { user: { role: 'STAFF' }, status: 'authenticated', initialized: true };
    mocks.access = { role: 'STAFF', staffPermissions: perms };
  };

  it('quản trị viên có lối vào "Đối soát tồn Pancake" ngay dưới "Đổi trả và hoàn tiền" trong nhóm Bán hàng: liên kết /admin/doi-soat-kho, đủ 44px', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    vi.stubGlobal('fetch', vi.fn(mockFetch({}).fn));
    const { container } = await mount();
    const group = container.querySelector('nav[aria-label="Mục quản trị"] [role="group"][aria-label="Bán hàng"]')!;
    const rows = [...group.querySelectorAll('li')].map((li) => navLabel(li));
    const at = rows.indexOf('Đổi trả và hoàn tiền');
    expect(rows.slice(at, at + 2)).toEqual(['Đổi trả và hoàn tiền', 'Đối soát tồn Pancake']);
    const a = group.querySelector<HTMLAnchorElement>('a[data-nav-item="stockReconcile"]')!;
    expect(a.getAttribute('href')).toBe('/admin/doi-soat-kho');
    expect(a.className).toContain('min-h-[44px]');
  });

  it('nhân viên KHO cũng có lối vào (API mở cho KHO); CSKH, MARKETING, KE_TOAN thì không', async () => {
    asStaff(['KHO']);
    vi.stubGlobal('fetch', vi.fn(mockFetch({}).fn));
    let r = await mount();
    expect(r.container.querySelector('nav[aria-label="Mục quản trị"] a[href="/admin/doi-soat-kho"]')).not.toBeNull();
    r.unmount();
    mounted = mounted.filter((m) => m !== r);
    asStaff(['CSKH', 'MARKETING', 'KE_TOAN']);
    r = await mount();
    expect(r.container.querySelector('nav[aria-label="Mục quản trị"] a[href="/admin/doi-soat-kho"]')).toBeNull();
    expect(r.container.querySelector('nav[aria-label="Mục quản trị"]')!.textContent).not.toContain('Đối soát tồn Pancake');
  });

  it('"Kế hoạch nhập hàng" nằm ngay dưới "Đối soát tồn Pancake", mở thẳng tab nhập hàng; nhân viên KHO thấy, nhóm khác thì không', async () => {
    window.history.replaceState(null, '', '/admin?tab=orders');
    vi.stubGlobal('fetch', vi.fn(mockFetch({}).fn));
    let r = await mount();
    const group = r.container.querySelector('nav[aria-label="Mục quản trị"] [role="group"][aria-label="Bán hàng"]')!;
    const rows = [...group.querySelectorAll('li')].map((li) => navLabel(li));
    expect(rows.slice(rows.indexOf('Đối soát tồn Pancake'), rows.indexOf('Đối soát tồn Pancake') + 2)).toEqual(['Đối soát tồn Pancake', 'Kế hoạch nhập hàng']);
    const a = group.querySelector<HTMLAnchorElement>('a[data-nav-item="restockPlan"]')!;
    expect(a.getAttribute('href')).toBe('/admin/doi-soat-kho?tab=nhap-hang');
    expect(a.className).toContain('min-h-[44px]');
    r.unmount();
    mounted = mounted.filter((m) => m !== r);
    asStaff(['KHO']);
    r = await mount();
    expect(r.container.querySelector('nav[aria-label="Mục quản trị"] a[data-nav-item="restockPlan"]')).not.toBeNull();
    r.unmount();
    mounted = mounted.filter((m) => m !== r);
    asStaff(['CSKH', 'MARKETING', 'KE_TOAN']);
    r = await mount();
    expect(r.container.querySelector('nav[aria-label="Mục quản trị"] a[data-nav-item="restockPlan"]')).toBeNull();
  });

  it('bảng Đơn hàng: ô chọn ở cột Mã đơn, bấm ô không mở chi tiết, thanh dưới hiện số đã chọn và cả hai đích với ADMIN', async () => {
    mocks.orders = [order];
    window.history.replaceState(null, '', '/admin?tab=orders');
    const { container } = await mount();
    const boxEl = container.querySelector<HTMLInputElement>('tbody tr td input[aria-label="Chọn đơn TT100"]')!;
    expect(boxEl).not.toBeNull();
    act(() => boxEl.click());
    await flush();
    expect(container.textContent).not.toContain('Hạt chia');
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Đóng')).toBe(false);
    const bar = container.querySelector('[data-bulk-bar]')!;
    expect(bar.textContent).toContain('Đã chọn 1/50 đơn');
    expect([...bar.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Sang «Đã đóng gói»', 'Sang «Đã huỷ»']);
    expect(unlabeledFields(container)).toEqual([]);
  });

  it('theo nhóm việc: KHO chỉ đóng gói, CSKH chỉ huỷ, KE_TOAN không có ô chọn', async () => {
    const open = async (perms: string[]) => {
      asStaff(perms);
      mocks.orders = [order];
      window.history.replaceState(null, '', '/admin?tab=orders');
      const r = await mount();
      const boxEl = r.container.querySelector<HTMLInputElement>('input[aria-label="Chọn đơn TT100"]');
      if (boxEl) act(() => boxEl.click());
      await flush();
      const text = r.container.querySelector('[data-bulk-bar]')?.textContent ?? null;
      r.unmount();
      mounted = mounted.filter((m) => m !== r);
      return { hasBox: !!boxEl, text };
    };
    const kho = await open(['KHO']);
    expect(kho.hasBox).toBe(true);
    expect(kho.text).toContain('Xem trước: sang «Đã đóng gói»');
    const cskh = await open(['CSKH']);
    expect(cskh.text).toContain('Xem trước: sang «Đã huỷ»');
    const ketoan = await open(['KE_TOAN']);
    expect(ketoan).toEqual({ hasBox: false, text: null });
  });
});
