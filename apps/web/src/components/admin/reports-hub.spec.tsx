// @vitest-environment jsdom
import { act } from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { AdminNav } from './admin-nav';
import { TABS, adminNavGroups, adminTabs, fallbackTab, isReportTab, navItemOf, searchTarget, staffTabs, tabsOf, type ReportTab } from '@/app/admin/admin-tabs';
import { redirectLegacyReportLink } from '@/app/admin/admin-url-state';
import { click, flush, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { funnelBySourceSample, launchWatchSample, purchaseFunnelSample } from '@/test-utils/fixtures/launch-watch';
import { emptyNoelMetrics } from '@/test-utils/fixtures/noel-metrics';
import { ReportsHarness } from '@/test-utils/reports-harness';

const m = vi.hoisted(() => ({
  stats: vi.fn(),
  revenue: vi.fn(),
  sources: vi.fn(),
  vertical: vi.fn(),
  campaign: vi.fn(),
  zones: vi.fn(),
  retention: vi.fn(),
  advisor: vi.fn(),
  retentionDaily: vi.fn(),
  apiFetch: vi.fn(),
}));
vi.mock('@/lib/admin-client', async (orig) => ({ ...(await orig<typeof import('@/lib/admin-client')>()), getDashboardStats: m.stats, getRetentionDaily: m.retentionDaily }));
vi.mock('@/lib/admin-reports-client', async (orig) => ({ ...(await orig<typeof import('@/lib/admin-reports-client')>()), getRevenueReport: m.revenue, getSourceReport: m.sources, getVerticalFunnel: m.vertical }));
vi.mock('@/app/admin/campaign-readiness-api', () => ({ getCampaignReadiness: m.campaign }));
vi.mock('@/app/admin/zones-readiness-api', () => ({ getZonesReadiness: m.zones }));
vi.mock('@/app/admin/customer-retention-api', () => ({ getCustomerRetention: m.retention }));
vi.mock('@/app/admin/catalog-quality-api', async (orig) => ({ ...(await orig<typeof import('@/app/admin/catalog-quality-api')>()), getAdvisorStats: m.advisor }));
vi.mock('@/lib/client-api', async (orig) => ({ ...(await orig<typeof import('@/lib/client-api')>()), apiFetch: m.apiFetch }));

const STATS = {
  totalRevenue: 1_000_000, gmv: 1_200_000, codPendingValue: 100_000, dealerDebtOutstanding: 0, totalOrders: 12, pendingOrders: 1, shippingOrders: 2, deliveredOrders: 9, cancelledOrders: 0, returnedOrders: 0, returnRefundTotal: 0, pendingReturns: 0,
  totalUsers: 30, totalAffiliates: 2, guestUsers: 3, totalProducts: 40, plantedTreesCount: 5, recentOrders: [{ id: 'o1', code: 'TBCU1', total: 1000, status: 'CONFIRMED', paymentMethod: 'COD', createdAt: '2026-12-26T00:00:00Z', user: null }],
};
const AI_OK = { enabled: true, providerInUse: 'x', selectedProvider: null, model: null, keyConfigured: true, gatewayInUse: false };
const PRICE_OK = { thresholdVnd: 1000, scanned: 10, flagged: 0, lowPrice: 0, invalidDiscount: 0, customerFacing: 0, publicProductsLowBasePrice: 0 };
const CAMPAIGN_OK = { coupons: [{ code: 'MAU', status: 'expired', startAt: '2026-12-01T00:00:00Z', endAt: '2026-12-13T00:00:00Z', usedCount: 1, usageLimit: null }], combos: [{ title: 'Combo mẫu', pct: 10, status: 'active' }], priceAnomalies: PRICE_OK, ai: AI_OK };
const ZONES_OK = { ready: true, internalPreviewUserCount: 1, flags: { zonesEnabled: true, foodEnabled: true, flowerEnabled: true, internalPreviewEnabled: false }, lights: [{ key: 'a', label: 'Đèn mẫu', ok: true, detail: 'ổn' }] };
const GROWTH = {
  generatedAt: '2026-10-18T00:00:00Z', days: 30, sinceDay: '2026-09-19', funnel: { rows: [], sessions: { web: 0, miniapp: 0, total: 0 } }, repeat: { newBuyers: 0, newBuyersWithSecond: 0, buyers: 0, returningBuyers: 0 },
  games: { players: 0, buyers: 0, byGame: [] }, daily: [], referralFirstOrder: { rewarded: 0, blocked: { SELF: 0, PHONE: 0, ZALO: 0, ADDRESS: 0, IP: 0 } }, referralShares: { share: 0, copy: 0 }, remarketing: null,
};

const WEEKLY = {
  generatedAt: '2026-10-19T03:05:00.000Z', week: { from: '2026-10-12', to: '2026-10-18' }, previousWeek: { from: '2026-10-05', to: '2026-10-11' }, minSessions: 30,
  metrics: [{ key: 'sessions', current: 120, previous: 100, changePct: 20 }], pendingOrders: 0, sources: [], unknownSourceSessions: 0, worstDrop: null, articles: [], zeroResults: [], cancelReasons: [],
};
/** Đường dẫn API → số mẫu; đường khác trả mảng rỗng. */
const API: readonly (readonly [string, unknown])[] = [
  ['zone-funnel', { hcmOnly: true, rows: [] }],
  ['growth/overview', GROWTH],
  ['growth/weekly', WEEKLY],
  ['analytics/launch-watch', launchWatchSample()],
  ['analytics/purchase-funnel', purchaseFunnelSample()],
  ['analytics/funnel-by-source', funnelBySourceSample()],
  ['analytics/noel', emptyNoelMetrics()],
];
const apiSample = (path: string) => Promise.resolve(API.find(([part]) => path.includes(part))?.[1] ?? []);
const apiPaths = (part: string) => m.apiFetch.mock.calls.map((x) => x[0] as string).filter((u) => u.includes(part));

const OWNER = null;

let mounted: Rendered[] = [];
const onOpen = vi.fn();
const mount = async (perms: readonly string[] | null = OWNER, tab: ReportTab = 'reports', noel: 'on' | 'off' = 'off') => {
  const r = render(<ReportsHarness perms={perms} tab={tab} noel={noel} onOpen={onOpen} />);
  mounted.push(r);
  await flush();
  await flush();
  return r.container;
};
const tabs = (c: HTMLElement) => [...c.querySelectorAll('[role="tablist"][aria-label="Mục Báo cáo"] [role="tab"]')].map((b) => b.textContent);
const period = (c: HTMLElement) => c.querySelector<HTMLSelectElement>('select[aria-label="Kỳ xem"]')!;
const has = (c: HTMLElement, text: string) => (c.textContent ?? '').includes(text);
const button = (c: HTMLElement, text: string) => [...c.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-17T20:00:00Z'));
  m.stats.mockResolvedValue(STATS);
  m.revenue.mockResolvedValue({ range: { from: '2026-09-19', to: '2026-10-18', days: 30 }, basis: 'ngày đặt', totals: { orders: 0, cancelled: 0, paidOrders: 0, gross: 0, partialRefund: 0, revenue: 0, gmv: 0, newUsers: 0 }, byDay: [], byChannel: [], byPlatform: [] });
  m.sources.mockResolvedValue({ range: { from: '2026-09-19', to: '2026-10-18', days: 30 }, windowDays: 30, rows: [], bySource: [], totals: { newUsers: 0, firstOrderUsers: 0, secondOrderUsers: 0, revenue: 0 } });
  m.vertical.mockResolvedValue({ range: { from: '2026-09-19', to: '2026-10-18', days: 30 }, verticals: [] });
  m.campaign.mockResolvedValue(CAMPAIGN_OK);
  m.zones.mockResolvedValue(ZONES_OK);
  m.retention.mockResolvedValue({ generatedAt: '2026-10-18T00:00:00Z', days: 30, orders: { orders: 0, customers: 0, returningCustomers: 0, returningOrders: 0, returningOrdersWithVoucher: 0, newOrders: 0, newOrdersWithVoucher: 0, couponDiscountTotal: 0, truncated: false }, memberPricing: { enabled: false, cartsWithAutoCoupon: 0 }, refill: { remindersSent: 0, remindersReordered: 0, wasteCompleted: 0, wasteCompletedCustomers: 0, pointsAwarded: 0 }, topVouchers: [] });
  m.advisor.mockResolvedValue({ total: 0, ok: 0, fallback: 0, latencyP95Ms: null, latencySamples: 0, since: '2026-10-18T00:00:00Z', topSkus: [] });
  m.retentionDaily.mockResolvedValue([]);
  m.apiFetch.mockImplementation(apiSample);
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Báo cáo: một mục, hàng tab', () => {
  it('chủ thấy năm tab; tab Doanh thu mở sẵn, có dòng bốn số và link sang Đơn hàng, không gọi API của tab khác', async () => {
    const c = await mount();
    expect(tabs(c)).toEqual(['Doanh thu', 'Phễu mua', 'Khách quay lại', 'Nguồn khách', 'Tuần']);
    for (const part of ['launch-watch', 'purchase-funnel', 'growth/weekly', 'analytics/noel']) expect(apiPaths(part), part).toEqual([]);
    expect(c.querySelectorAll('[data-stat]')).toHaveLength(4);
    expect(c.querySelector('[data-kpi-revenue-breakdown]')).not.toBeNull();
    expect(has(c, 'TBCU1')).toBe(false);
    click(button(c, 'Đơn hàng mới nhất')!);
    expect(onOpen).toHaveBeenCalledWith('orders');
    expect(m.revenue).toHaveBeenCalled();
    expect(m.sources).not.toHaveBeenCalled();
    expect(m.retention).not.toHaveBeenCalled();
  });

  it('Phễu mua: phễu đơn theo mảng và phễu theo khu', async () => {
    const c = await mount(OWNER, 'reportFunnel');
    expect(has(c, 'Phễu đơn theo mảng')).toBe(true);
    expect(has(c, 'Phễu mua theo khu')).toBe(true);
    expect(m.revenue).not.toHaveBeenCalled();
  });

  it('Phễu mua có đủ ba phễu của màn 72 giờ cũ, cùng theo một kỳ; kỳ "72 giờ" nói rõ phần đếm theo ngày', async () => {
    const c = await mount(OWNER, 'reportFunnel');
    const table = (name: string) => c.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
    for (const name of ['Phễu mua', 'Phễu mua theo kênh', 'Phễu Đổi rác']) expect(table(name), name).not.toBeNull();
    expect(table('Phễu mua')!.textContent).toContain('900');
    expect(table('Phễu Đổi rác')!.textContent).toContain('1.234');
    expect(has(c, 'theo lịch')).toBe(false);
    expect([...period(c).options].find((o) => o.value === '72h')!.textContent).toBe('72 giờ');
    selectValue(period(c), '72h');
    await flush();
    expect(table('Phễu mua')!.textContent).toContain('Tổng số phiên: 20');
    expect(table('Phễu Đổi rác')!.textContent).toContain('3 yêu cầu');
    expect(apiPaths('funnel-by-source').at(-1)).toContain('window=h72');
    expect(has(c, 'Phễu đơn theo mảng đếm 3 ngày theo lịch, kể cả hôm nay.')).toBe(true);
  });

  it('Phễu mua: Làm mới tải lại mọi phễu đang hiện và ghi giờ cập nhật; bấm khi đang tải không gọi thêm', async () => {
    const c = await mount(OWNER, 'reportFunnel');
    expect(has(c, 'Cập nhật lúc 14:05')).toBe(true);
    const parts = ['launch-watch', 'purchase-funnel', 'funnel-by-source', 'zone-funnel', 'growth/overview'];
    const before = parts.map((p) => apiPaths(p).length);
    const vertical = m.vertical.mock.calls.length;
    click(button(c, 'Làm mới')!);
    click(button(c, 'Làm mới')!);
    await flush();
    expect(parts.map((p) => apiPaths(p).length)).toEqual(before.map((n) => n + 1));
    expect(m.vertical).toHaveBeenCalledTimes(vertical + 1);
  });

  it('Tuần: bảng tuần có nút Chép tóm tắt, không có ô Kỳ xem', async () => {
    const c = await mount(OWNER, 'reportWeekly');
    expect(button(c, 'Chép tóm tắt')).toBeDefined();
    expect(has(c, '12/10 – 18/10/2026')).toBe(true);
    expect(period(c)).toBeNull();
  });

  it('Theo mùa: chỉ có trong mùa Noel', async () => {
    const c = await mount(OWNER, 'noel', 'on');
    expect(tabs(c).at(-1)).toBe('Theo mùa');
    expect(has(c, 'Noel Xanh')).toBe(true);
    expect(period(c)).toBeNull();
    const off = await mount(OWNER, 'noel', 'off');
    expect(tabs(off)).not.toContain('Theo mùa');
    expect(has(off, 'Doanh thu theo ngày và kênh')).toBe(true);
    expect(apiPaths('analytics/noel')).toHaveLength(1);
  });

  it('Khách quay lại có "Khách đặt đơn thứ 2", không đổi theo kỳ', async () => {
    const c = await mount(OWNER, 'analytics');
    const card = () => c.querySelector('section[aria-label="Khách đặt đơn thứ 2 trong 14 ngày"]')!.textContent;
    const before = card();
    expect(before).toContain('3 / 8 khách');
    selectValue(period(c), '90');
    await flush();
    expect(card()).toBe(before);
  });

  it('Khách quay lại: mọi khối cũ của Giữ chân khách và thẻ Giữ chân ở Tổng quan', async () => {
    m.retentionDaily.mockResolvedValue([{ date: '2026-10-17', newBuyers: 1, activeBuyers: 2, ordersCount: 3, ordersPerBuyerMtd: 1, dauProxyRefreshToken: 4, ns1CohortSize: 1, ns1RepeatCount: 1 }]);
    const c = await mount(OWNER, 'analytics');
    expect(c.querySelector('[data-ns1]')).not.toBeNull();
    for (const t of ['Khách mới hôm qua', 'Khách quay lại theo tháng mua đầu', 'Phễu mua theo ngày', 'Khách cũ và voucher']) expect(has(c, t), t).toBe(true);
    click(button(c, 'Mở Mã giảm giá')!);
    expect(onOpen).toHaveBeenCalledWith('coupons');
  });

  it('Khách quay lại: thẻ "Khách lâu không mua nhận mã" kèm cảnh báo vượt trần', async () => {
    m.apiFetch.mockImplementation((path: string) => (path.includes('winback-preview') ? Promise.resolve({ enabled: true, cap: 500, eligible: 1200, blockedByCap: true, days: 60, amount: 50000 }) : apiSample(path)));
    const c = await mount(OWNER, 'analytics');
    expect(c.querySelector('[data-growth-winback]')!.textContent).toContain('trần 500 khách mỗi lượt');
    expect(c.querySelector('[data-growth-winback] [role="alert"]')!.textContent).toContain('KHÔNG cấp mã nào');
  });

  it('Nguồn khách: bảng nguồn và AI tư vấn khách', async () => {
    const c = await mount(OWNER, 'reportSources');
    expect(has(c, 'Nguồn khách theo tuần')).toBe(true);
    expect(has(c, 'AI tư vấn khách')).toBe(true);
  });

  it('để trang qua nửa đêm rồi đổi tab: "Hôm nay" là ngày mới', async () => {
    const c = await mount();
    selectValue(period(c), 'today');
    await flush();
    vi.setSystemTime(new Date('2026-10-18T20:00:00Z'));
    click(button(c, 'Phễu mua')!);
    await flush();
    expect(m.vertical).toHaveBeenLastCalledWith({ from: '2026-10-19', to: '2026-10-19' });
  });

  it('đổi kỳ ở Khách quay lại: tiêu đề giữ kỳ cũ tới khi có số mới', async () => {
    const c = await mount(OWNER, 'analytics');
    m.retention.mockReturnValue(new Promise(() => undefined));
    selectValue(period(c), '90');
    await flush();
    expect(m.retention).toHaveBeenLastCalledWith(90);
    expect(has(c, 'Giữ chân khách (30 ngày)')).toBe(true);
  });

  it('đổi tab giữ nguyên kỳ đã chọn', async () => {
    const c = await mount();
    selectValue(period(c), '7');
    click(button(c, 'Phễu mua')!);
    await flush();
    expect(period(c).value).toBe('7');
    expect(m.vertical).toHaveBeenLastCalledWith({ from: '2026-10-12', to: '2026-10-18' });
  });

  it('marketing: chỉ Phễu mua và Nguồn khách, không gọi API chỉ dành cho chủ', async () => {
    const c = await mount(['MARKETING']);
    expect(tabs(c)).toEqual(['Phễu mua', 'Nguồn khách']);
    expect(has(c, 'Phễu đơn theo mảng')).toBe(true);
    expect(has(c, 'Phễu mua theo khu')).toBe(false);
    for (const fn of [m.stats, m.campaign, m.zones, m.retention, m.retentionDaily, m.apiFetch, m.revenue]) expect(fn).not.toHaveBeenCalled();
    const s = await mount(['MARKETING'], 'reportSources');
    expect(has(s, 'AI tư vấn khách')).toBe(false);
    expect(m.advisor).not.toHaveBeenCalled();
  });

  it('kế toán: chỉ Doanh thu, không hàng tab, link tab khác vẫn về Doanh thu', async () => {
    const c = await mount(['KE_TOAN'], 'analytics');
    expect(tabs(c)).toEqual([]);
    expect(has(c, 'Doanh thu theo ngày và kênh')).toBe(true);
    expect(c.querySelectorAll('[data-stat]')).toHaveLength(0);
    for (const fn of [m.stats, m.campaign, m.zones, m.retention, m.retentionDaily]) expect(fn).not.toHaveBeenCalled();
  });

});

describe('Báo cáo: kỳ xem chọn một chỗ', () => {
  it('một ô chọn cạnh tiêu đề; ngày tự chọn hiện hai ô ngày', async () => {
    const c = await mount();
    expect(period(c).value).toBe('30');
    expect(c.querySelector('input[aria-label="Từ ngày"]')).toBeNull();
    selectValue(period(c), 'custom');
    expect(c.querySelector('input[aria-label="Từ ngày"]')).not.toBeNull();
  });

  it('Khách quay lại chỉ có 7, 30, 90 ngày và đổi kỳ gọi lại thẻ giữ chân', async () => {
    const c = await mount(OWNER, 'analytics');
    expect([...period(c).options].map((o) => o.value)).toEqual(['7', '30', '90']);
    selectValue(period(c), '90');
    await flush();
    expect(m.retention).toHaveBeenLastCalledWith(90);
  });

  it('Phễu mua: phễu chuyển đổi theo kỳ 7, 30 ngày ở đầu trang; kỳ khác nói rõ, không gọi', async () => {
    const c = await mount(OWNER, 'reportFunnel');
    const calls = () => m.apiFetch.mock.calls.map((x) => x[0] as string).filter((u) => u.includes('growth/overview'));
    expect(has(c, 'Phễu chuyển đổi và giữ chân')).toBe(true);
    expect(calls()).toEqual(['/admin/growth/overview?days=30']);
    selectValue(period(c), '7');
    await flush();
    expect(calls().at(-1)).toBe('/admin/growth/overview?days=7');
    selectValue(period(c), '90');
    await flush();
    expect(has(c, 'Phễu chuyển đổi và giữ chân')).toBe(false);
    expect(calls()).toHaveLength(2);
  });

  it('Phễu mua: các phễu theo kỳ 72 giờ, 7, 30 ngày; kỳ khác nói một câu, không hiện số của kỳ khác', async () => {
    const c = await mount(OWNER, 'reportFunnel');
    const zoneCalls = () => m.apiFetch.mock.calls.map((x) => x[0] as string).filter((u) => u.includes('zone-funnel'));
    expect(zoneCalls().at(-1)).toContain('window=d30');
    selectValue(period(c), '72h');
    await flush();
    expect(zoneCalls().at(-1)).toContain('window=h72');
    // Phễu chuyển đổi và giữ chân không có số 72 giờ: một câu thay cho thẻ rỗng.
    expect(c.querySelector('#growth-funnel-title')).toBeNull();
    expect(c.textContent).toContain('Phễu chuyển đổi và giữ chân chỉ có ở kỳ 7 và 30 ngày.');
    selectValue(period(c), '90');
    await flush();
    expect(c.textContent!.match(/Chọn 72 giờ, 7 ngày hoặc 30 ngày/g)).toHaveLength(1);
    for (const name of ['Phễu mua', 'Phễu mua theo kênh', 'Phễu Đổi rác']) expect(c.querySelector(`section[aria-label="${name}"]`), name).toBeNull();
    expect(zoneCalls()).toHaveLength(2);
  });
});

describe('Báo cáo: bảng sẵn sàng và lỗi tải', () => {
  it('đạt hết thì không hiện bảng sẵn sàng', async () => {
    const c = await mount();
    expect(c.querySelectorAll('[data-readiness-summary]')).toHaveLength(0);
    expect(has(c, 'Sẵn sàng')).toBe(false);
  });

  it('còn mục chưa đạt thì hiện một dòng ở đầu, mở ra đủ thẻ', async () => {
    m.zones.mockResolvedValue({ ...ZONES_OK, ready: false, lights: [{ key: 'a', label: 'Đèn mẫu', ok: false, detail: 'thiếu' }] });
    m.campaign.mockResolvedValue({ ...CAMPAIGN_OK, combos: [{ title: 'Combo mẫu', pct: 10, status: 'missing' }] });
    const c = await mount();
    const rows = [...c.querySelectorAll('[data-readiness-summary]')].map((e) => e.textContent);
    expect(rows).toEqual(['Đợt khuyến mãi và AI: 1 mục chưa đạt', 'Mở bán Thực phẩm và Hoa: 1 mục chưa đạt']);
    expect(has(c, 'Đèn mẫu')).toBe(true);
    const stat = c.querySelector('[data-stat]')!;
    expect(c.querySelector('[data-readiness-summary]')!.compareDocumentPosition(stat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ngày tự chọn sai không giấu khối không theo kỳ (bảng sẵn sàng, bốn số)', async () => {
    m.campaign.mockResolvedValue({ ...CAMPAIGN_OK, combos: [{ title: 'Combo mẫu', pct: 10, status: 'missing' }] });
    const c = await mount();
    selectValue(period(c), 'custom');
    typeInto(c.querySelector<HTMLInputElement>('input[aria-label="Đến ngày"]')!, '');
    await flush();
    for (const el of [c.querySelector('[data-readiness-summary]')!, c.querySelector('[data-stat]')!]) expect(el.closest('[hidden]')).toBeNull();
  });

  it('mã đã qua hạn mà chưa từng tạo thì không tính là còn thiếu', async () => {
    m.campaign.mockResolvedValue({ ...CAMPAIGN_OK, coupons: [{ code: 'CU', title: 't', status: 'missing', startAt: '2026-09-01T00:00:00.000Z', endAt: '2026-09-02T00:00:00.000Z', usedCount: null, usageLimit: null }], generatedAt: '2026-10-17T00:00:00.000Z' });
    const c = await mount();
    expect(c.querySelectorAll('[data-readiness-summary]')).toHaveLength(0);
  });

  it('Khách quay lại: số theo ngày chưa có thì thẻ theo kỳ vẫn hiện', async () => {
    m.retentionDaily.mockResolvedValue([]);
    const c = await mount(OWNER, 'analytics');
    expect(c.querySelector('h2#customer-retention-title')).not.toBeNull();
  });

  it('Khách quay lại: số 30 ngày đứng đầu, thẻ theo kỳ ghi rõ số ngày và đứng trên bảng dài', async () => {
    m.retentionDaily.mockResolvedValue([{ date: '2026-10-17', newBuyers: 1, activeBuyers: 2, ordersCount: 3, ordersPerBuyerMtd: 1, dauProxyRefreshToken: 4, ns1CohortSize: 1, ns1RepeatCount: 1 }]);
    const c = await mount(OWNER, 'analytics');
    selectValue(period(c), '90');
    await flush();
    const first = c.querySelector('h2#customer-retention-title')!;
    expect(first.textContent).toBe('Giữ chân khách (90 ngày)');
    expect(c.querySelector('[data-ns1]')!.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const t of ['Theo ngày, 30 ngày gần nhất', 'Phễu mua theo ngày']) {
      const other = [...c.querySelectorAll('h2, h3')].find((h) => h.textContent?.includes(t))!;
      expect(first.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING, t).toBeTruthy();
    }
  });

  it('khối không đọc được dữ liệu báo lỗi', async () => {
    for (const fn of [m.stats, m.campaign, m.zones]) fn.mockRejectedValue(new Error('x'));
    const c = await mount();
    for (const t of ['Không tải được các chỉ số tổng quan', 'Không tải được trạng thái chiến dịch', 'Không tải được điều kiện mở bán']) expect(has(c, t), t).toBe(true);
  });

  it('Khách quay lại: số theo ngày lỗi thì báo lỗi có nút thử lại', async () => {
    m.retentionDaily.mockRejectedValue(new Error('x'));
    const c = await mount(OWNER, 'analytics');
    expect(has(c, 'Không tải được số liệu giữ chân khách')).toBe(true);
    expect(button(c, 'Thử lại')).toBeDefined();
  });
});

describe('Menu và link cũ', () => {
  const allowed = adminTabs('off');
  const items = adminNavGroups(allowed, true).flatMap((g) => g.items.map((i) => i.label));

  it('ba mục số liệu còn một mục "Báo cáo"', () => {
    expect(items).toContain('Báo cáo');
    expect(items).not.toContain('Tổng quan chỉ số');
    expect(items).not.toContain('Giữ chân khách & chỉ số chính');
    expect(items).not.toContain('Trung tâm tăng trưởng');
    for (const old of ['Theo dõi 72h sau launch', 'Noel', 'Báo cáo tuần']) expect(items, old).not.toContain(old);
    expect(adminNavGroups(adminTabs('on'), true).flatMap((g) => g.items.map((i) => i.label))).toEqual(items);
    expect(searchTarget('reports', 'Trung tâm tăng trưởng', allowed)).toEqual({ tab: 'reportFunnel', section: null });
    expect(searchTarget('reports', 'khách lâu không mua', allowed)).toEqual({ tab: 'analytics', section: null });
  });

  it('tên mục cũ gõ ở ô Tìm mục mở đúng tab', () => {
    const open = (q: string) => searchTarget('reports', q, allowed);
    expect(open('giữ chân')).toEqual({ tab: 'analytics', section: null });
    expect(open('Giữ chân khách & chỉ số chính')).toEqual({ tab: 'analytics', section: null });
    expect(open('AI tư vấn')).toEqual({ tab: 'reportSources', section: null });
    expect(open('phễu mua')).toEqual({ tab: 'reportFunnel', section: null });
    expect(open('Tổng quan chỉ số')).toEqual({ tab: 'reports', section: null });
    expect(open('Báo cáo')).toEqual({ tab: 'reports', section: null });
    for (const q of ['Theo dõi 72h sau launch', 'phễu đổi rác', '72 giờ']) expect(open(q), q).toEqual({ tab: 'reportFunnel', section: null });
    expect(open('đơn thứ hai')).toEqual({ tab: 'analytics', section: null });
    for (const q of ['Báo cáo tuần', 'chép tóm tắt']) expect(open(q), q).toEqual({ tab: 'reportWeekly', section: null });
    expect(searchTarget('reports', 'giáng sinh', adminTabs('on'))).toEqual({ tab: 'noel', section: null });
    expect(searchTarget('opsHealth', 'gian lận', allowed)).toEqual({ tab: 'opsHealth', section: 'gian-lan' });
    expect(searchTarget('opsHealth', 'webhook bị từ chối', allowed)).toEqual({ tab: 'opsHealth', section: 'ket-noi' });
  });

  it('ngoài mùa Noel, gõ "noel" không đưa vào Báo cáo', () => {
    const report = adminNavGroups(allowed, true).flatMap((g) => g.items).find((i) => i.k === 'reports')!;
    expect(report.keywords).not.toContain('noel');
  });

  it.each([
    ['Khách quay lại', 'analytics'],
    ['thống kê AI tư vấn', 'reportSources'],
    ['Phễu mua', 'reportFunnel'],
    ['Nguồn khách', 'reportSources'],
  ])('gõ "%s" ở ô Tìm mục rồi Enter: mở tab %s', (text, tab) => {
    const onSearchSelect = vi.fn();
    const r = render(<AdminNav groups={adminNavGroups(allowed, true)} active="orders" onSelect={vi.fn()} onSearchSelect={onSearchSelect} />);
    mounted.push(r);
    const box = r.container.querySelector<HTMLInputElement>('input')!;
    typeInto(box, text);
    act(() => void box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(onSearchSelect).toHaveBeenCalledWith('reports', text);
    expect(searchTarget('reports', text, allowed)).toEqual({ tab, section: null });
  });

  it('các tab theo luật `under`: menu một mục, tab nào cũng sáng mục Báo cáo', () => {
    expect(TABS.filter((t) => t.under === 'reports').map((t) => t.k)).toEqual(['reportFunnel', 'analytics', 'reportSources', 'reportWeekly', 'noel']);
    for (const k of tabsOf('reports', adminTabs('on'))) expect(navItemOf(k, adminTabs('on'))).toBe('reports');
  });

  it.each([
    [['KE_TOAN'], ['reports']],
    [['MARKETING'], ['reportFunnel', 'reportSources']],
    [['MARKETING', 'KE_TOAN'], ['reports', 'reportFunnel', 'reportSources']],
    [['CSKH', 'KHO'], []],
  ])('quyền %j mở được %j và thấy tối đa một mục Báo cáo', (perms, tabKeys) => {
    const mine = staffTabs(perms);
    expect(TABS.map((t) => t.k).filter((k) => isReportTab(k) && mine.has(k))).toEqual(tabKeys);
    const labels = adminNavGroups(mine, false, perms).flatMap((g) => g.items.map((i) => i.label));
    expect(labels.filter((l) => l.startsWith('Báo cáo'))).toEqual(tabKeys.length > 0 ? ['Báo cáo'] : []);
  });

  it('link tab không có quyền rơi về tab Báo cáo mở được', () => {
    expect(fallbackTab('analytics', staffTabs(['KE_TOAN']))).toBe('reports');
    expect(fallbackTab('reports', staffTabs(['MARKETING']))).toBe('reportFunnel');
    expect(fallbackTab('noel', adminTabs('off'))).toBe('reports');
  });

  it('link màn 72 giờ cũ mở Phễu mua ở kỳ 72 giờ; link khác không đặt kỳ', () => {
    window.history.replaceState(null, '', '/admin?tab=launchWatch');
    expect(redirectLegacyReportLink()).toBe('72h');
    expect(window.location.search).toBe('?tab=reportFunnel');
    window.history.replaceState(null, '', '/admin?tab=growth');
    expect(redirectLegacyReportLink()).toBeNull();
  });

  it.each([
    ['?tab=dashboard', '?tab=reports'],
    ['?tab=growth', '?tab=reportFunnel'],
    ['?tab=analytics', '?tab=analytics'],
    ['?tab=orders', '?tab=orders'],
  ])('%s mở %s', (from, search) => {
    window.history.replaceState(null, '', `/admin${from}`);
    redirectLegacyReportLink();
    expect(window.location.search).toBe(search);
  });
});
