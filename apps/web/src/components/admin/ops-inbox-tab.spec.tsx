// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { INBOX_LABELS, InboxBadge, OpsInboxTab } from './ops-inbox-tab';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { launchWatchSample, launchWatchWithFraud } from '@/test-utils/fixtures/launch-watch';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const stubInbox = (items: { key: string; count: number }[]) => {
  const api = mockFetch({ '/admin/ops/inbox': { body: { generatedAt: '2026-10-14T03:00:00.000Z', items } } });
  vi.stubGlobal('fetch', vi.fn(api.fn));
};

/** Mở dòng so sánh (hôm qua, 7 ngày, giá trị đơn đặt) của bốn số trong ngày. */
const openCompare = (c: HTMLElement) => click(c.querySelector('button[aria-label="So với hôm qua và 7 ngày"]'));

describe('OpsInboxTab — thẻ dẫn sang Sức khoẻ hệ thống (QTUI-01)', () => {
  const health = (over: Record<string, unknown>) => ({ problems: [], cronJobs: [], ...over });
  const stub = (h: unknown, launchWatch: { status?: number; body: unknown } = { body: launchWatchSample() }) =>
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/ops/inbox': { body: { generatedAt: '2026-10-14T03:00:00.000Z', items: [] } }, '/admin/ops/health': { body: h }, '/admin/analytics/retention': { body: [] }, '/admin/analytics/launch-watch': launchWatch }).fn));
  const mount = async (onOpenHealth: (section?: string) => void, isAdmin = true) => {
    const r = render(<OpsInboxTab onOpen={vi.fn()} onOpenHealth={onOpenHealth} isAdmin={isAdmin} />);
    mounted.push(r);
    await flush();
    return r.container;
  };

  it('có việc nền lỗi → thẻ hiện số việc và bấm mở Sức khoẻ', async () => {
    stub(health({ cronJobs: [{ job: 'a', consecutiveFailures: 2 }] }));
    const open = vi.fn();
    const c = await mount(open);
    const card = c.querySelector<HTMLButtonElement>('[data-inbox-health]')!;
    expect(card.textContent).toContain('1 việc nền đang lỗi');
    click(card);
    expect(open.mock.calls).toEqual([[]]);
  });

  it('có ô đỏ chống gian lận trong 72 giờ → thêm một dòng riêng, bấm vào thẳng tab Gian lận', async () => {
    stub(health({ problems: [{ key: 'k', message: 'm' }] }), { body: launchWatchWithFraud() });
    const open = vi.fn();
    const c = await mount(open);
    expect(c.querySelector('[data-inbox-health]')!.textContent).toBe('Hệ thống cần xem: 1 sự cố vượt ngưỡng');
    const row = c.querySelector<HTMLButtonElement>('[data-inbox-fraud]')!;
    expect(row.textContent).toBe('Chống gian lận: 2 ô đỏ trong 72 giờ qua');
    click(row);
    expect(open.mock.calls).toEqual([['gian-lan']]);
  });

  it('ô đỏ chống gian lận vẫn hiện khi không đọc được sức khoẻ; không đọc được số chống gian lận thì nói ra', async () => {
    stub(null, { body: launchWatchWithFraud() });
    expect((await mount(vi.fn())).querySelector('[data-inbox-fraud]')).not.toBeNull();
    stub(health({}), { status: 500, body: { message: 'lỗi' } });
    const c = await mount(vi.fn());
    expect(c.querySelector('[data-inbox-fraud]')).toBeNull();
    expect(c.textContent).toContain('Không đọc được số chống gian lận.');
  });

  it('có sự cố vượt ngưỡng → thẻ hiện số sự cố', async () => {
    stub(health({ problems: [{ key: 'k', message: 'm' }] }));
    const c = await mount(vi.fn());
    expect(c.querySelector('[data-inbox-health]')!.textContent).toContain('1 sự cố vượt ngưỡng');
  });

  it('mọi thứ ổn, hoặc không phải ADMIN → không có thẻ', async () => {
    const any = '[data-inbox-health], [data-inbox-fraud]';
    stub(health({ cronJobs: [{ job: 'a', consecutiveFailures: 0 }] }));
    expect((await mount(vi.fn())).querySelector(any)).toBeNull();
    stub(health({ problems: [{ key: 'k', message: 'm' }] }), { body: launchWatchWithFraud() });
    expect((await mount(vi.fn(), false)).querySelector(any)).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes('launch-watch'))).toBe(false);
  });
});

describe('OpsInboxTab — việc với đối tác (R4-ADMIN-7)', () => {
  it('có thẻ riêng cho liên kết ký gửi chờ xác nhận, khoản chờ lập phiếu và phiếu chờ chuyển/thu; bấm thẻ mở đúng khoá', async () => {
    stubInbox([
      { key: 'consignmentPending', count: 1 },
      { key: 'merchantToSettle', count: 2 },
      { key: 'merchantPayoutsPending', count: 3 },
      { key: 'merchantOverdue', count: 0 },
    ]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const root = r.container;

    const card = (k: string) => root.querySelector<HTMLButtonElement>(`[data-inbox="${k}"]`)!;
    expect(card('consignmentPending').textContent).toContain('Liên kết ký gửi chờ xác nhận');
    expect(card('consignmentPending').textContent).toContain('1');
    expect(card('merchantToSettle').textContent).toContain('Gian hàng có khoản chờ lập phiếu');
    expect(card('merchantToSettle').textContent).toContain('2');
    expect(card('merchantPayoutsPending').textContent).toContain('Phiếu đối soát chờ chuyển / thu');
    expect(card('merchantPayoutsPending').textContent).toContain('3');

    click(card('consignmentPending'));
    click(card('merchantToSettle'));
    click(card('merchantPayoutsPending'));
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['consignmentPending', 'merchantToSettle', 'merchantPayoutsPending']);
  });

  it('API trả khoá web chưa biết (triển khai lệch phiên bản) thì bỏ qua, các thẻ còn lại vẫn hiện', async () => {
    stubInbox([
      { key: 'khoaMoiChuaCoNhan', count: 4 },
      { key: 'merchantToSettle', count: 1 },
    ]);
    const r = render(<OpsInboxTab onOpen={vi.fn()} />);
    mounted.push(r);
    await flush();
    expect(r.container.querySelector('[data-inbox="merchantToSettle"]')).not.toBeNull();
    expect(r.container.querySelector('[data-inbox="khoaMoiChuaCoNhan"]')).toBeNull();
    expect(r.container.textContent).not.toContain('Không tải được');
  });

  it('hộp việc có tám khoá đổi rác, không còn đổi vỏ chai, không có khoá cảnh báo (13.2, 5.5)', async () => {
    expect(Object.keys(INBOX_LABELS)).toEqual(
      expect.arrayContaining(['wasteToCount', 'wasteUnmatched', 'wasteBlockedPending', 'wastePointsPending', 'wastePerksPending', 'wasteTransitOverdue', 'wasteGiftOverdue', 'wasteOrderMismatch']),
    );
    expect(Object.keys(INBOX_LABELS)).not.toContain('refillPending');
    expect(Object.keys(INBOX_LABELS).filter((k) => /^alert|Alert/.test(k))).toEqual([]);
    stubInbox([
      { key: 'wasteToCount', count: 3 },
      { key: 'wasteGiftOverdue', count: 1 },
      { key: 'refillPending', count: 5 },
    ]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const root = r.container;
    const toCount = root.querySelector<HTMLButtonElement>('[data-inbox="wasteToCount"]')!;
    expect(toCount.textContent).toContain('Kiện đổi rác chờ đếm');
    expect(toCount.textContent).toContain('3');
    expect(root.querySelector('[data-inbox="refillPending"]')).toBeNull();
    click(root.querySelector<HTMLButtonElement>('[data-inbox="wasteGiftOverdue"]')!);
    expect(onOpen).toHaveBeenCalledWith('wasteGiftOverdue');
  });

  it('kế toán có thẻ thưởng đại lý đã duyệt chờ "Đã chi"; bấm thẻ mở đúng khoá', async () => {
    stubInbox([{ key: 'dealerClaimsToPay', count: 2 }]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();

    const card = r.container.querySelector<HTMLButtonElement>('[data-inbox="dealerClaimsToPay"]');
    expect(card?.textContent).toContain('Thưởng đại lý chờ chi');
    expect(card?.textContent).toContain('2');
    click(card!);
    expect(onOpen).toHaveBeenCalledWith('dealerClaimsToPay');
  });

  it('kế toán có thẻ rút tiền đã duyệt chờ "Đã chi"; bấm thẻ mở đúng khoá', async () => {
    stubInbox([{ key: 'payoutsToPay', count: 3 }]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();

    const card = r.container.querySelector<HTMLButtonElement>('[data-inbox="payoutsToPay"]')!;
    expect(card.textContent).toContain('Lệnh rút ngân hàng cũ chờ chi');
    expect(card.textContent).toContain('3');
    click(card);
    expect(onOpen).toHaveBeenCalledWith('payoutsToPay');
  });

  it('có hai thẻ Chat CSKH và cầu nối Zalo; bấm thẻ mở đúng khoá', async () => {
    stubInbox([
      { key: 'supportChatUnforwarded', count: 2 },
      { key: 'zaloBridgeDown', count: 1 },
    ]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const card = (k: string) => r.container.querySelector<HTMLButtonElement>(`[data-inbox="${k}"]`)!;
    expect(card('supportChatUnforwarded').textContent).toContain('Chat CSKH: tin chưa chuyển được vào Zalo');
    expect(card('supportChatUnforwarded').textContent).toContain('2');
    expect(card('zaloBridgeDown').textContent).toContain('Cầu nối Zalo mất kết nối');
    click(card('supportChatUnforwarded'));
    click(card('zaloBridgeDown'));
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['supportChatUnforwarded', 'zaloBridgeDown']);
  });

  it('mọi khoá của hộp việc có nhãn tiếng Việt có dấu và gợi ý', () => {
    for (const [key, l] of Object.entries(INBOX_LABELS)) {
      expect(l.title.length, key).toBeGreaterThan(5);
      expect(l.hint.length, key).toBeGreaterThan(5);
    }
  });
});

describe('OpsInboxTab — trang "Hôm nay" (R-13, R-74, R-75, R-144)', () => {
  const stub = (items: { key: string; count: number; hoursLeft?: number; oldestAt?: string; parts?: Record<string, number> }[], extra: Record<string, { status?: number; body: unknown }> = {}) => {
    const api = mockFetch({
      '/admin/ops/inbox': { body: { generatedAt: '2026-10-28T03:00:00.000Z', items } },
      ...extra,
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    return api;
  };

  it('có thẻ cho đơn chuyển khoản chờ tiền (kèm số giờ còn lại), gian hàng chờ duyệt, báo cáo cộng đồng, sản phẩm thiếu ảnh; bấm mở đúng khoá', async () => {
    stub([
      { key: 'bankTransferToConfirm', count: 1, hoursLeft: 7 },
      { key: 'storefrontsPending', count: 2 },
      { key: 'communityReports', count: 3 },
      { key: 'productsMissingImage', count: 4 },
      { key: 'productsUncategorized', count: 5 },
    ]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const card = (k: string) => r.container.querySelector<HTMLButtonElement>(`[data-inbox="${k}"]`)!;
    expect(r.container.textContent).not.toContain('Không còn việc nào đang chờ');
    expect(card('bankTransferToConfirm').textContent).toContain('Đơn chuyển khoản chờ xác nhận tiền');
    expect(card('bankTransferToConfirm').textContent).toContain('còn 7 giờ trước khi tự huỷ');
    expect(card('storefrontsPending').textContent).toContain('Gian hàng chờ duyệt');
    expect(card('communityReports').textContent).toContain('Báo cáo vi phạm cộng đồng');
    expect(card('productsMissingImage').textContent).toContain('Sản phẩm đang bán thiếu ảnh');
    expect(card('productsUncategorized').textContent).toContain('Sản phẩm đang bán chưa có danh mục');
    const keys = ['bankTransferToConfirm', 'storefrontsPending', 'communityReports', 'productsMissingImage', 'productsUncategorized'];
    for (const k of keys) click(card(k));
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(keys);
  });

  it('thẻ đơn đại lý trả trước chờ xác nhận tiền ghi số giờ còn lại và mở đúng khoá', async () => {
    stub([
      { key: 'dealerTransferToConfirm', count: 2, hoursLeft: 27 },
      { key: 'bankTransferToConfirm', count: 1, hoursLeft: 7 },
    ]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const card = r.container.querySelector<HTMLButtonElement>('[data-inbox="dealerTransferToConfirm"]')!;
    expect(card.textContent).toContain('Đơn đại lý trả trước chờ xác nhận tiền');
    expect(card.textContent).toContain('còn 27 giờ trước khi tự huỷ');
    click(card);
    expect(onOpen).toHaveBeenCalledWith('dealerTransferToConfirm');
    expect(INBOX_LABELS.dealerTransferToConfirm.title).toBe('Đơn đại lý trả trước chờ xác nhận tiền');
  });

  it('thẻ yêu cầu xoá tài khoản chờ xử lý nhắc hạn 3 ngày làm việc và mở đúng khoá', async () => {
    stub([{ key: 'accountDeletionPending', count: 2 }]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const card = r.container.querySelector<HTMLButtonElement>('[data-inbox="accountDeletionPending"]')!;
    expect(card.textContent).toContain('Yêu cầu xoá tài khoản chờ xử lý');
    expect(card.textContent).toContain('Đã hứa khách xử lý trong 3 ngày làm việc');
    click(card);
    expect(onOpen).toHaveBeenCalledWith('accountDeletionPending');
  });

  it('thẻ ca nhân viên chờ duyệt mở đúng khoá và cộng vào huy hiệu mục Nhân sự', async () => {
    stub([{ key: 'shiftsPending', count: 3 }]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const card = r.container.querySelector<HTMLButtonElement>('[data-inbox="shiftsPending"]')!;
    expect(card.textContent).toContain('Ca nhân viên chờ duyệt');
    expect(card.textContent).toContain('3');
    click(card);
    expect(onOpen).toHaveBeenCalledWith('shiftsPending');
    const badge = render(<InboxBadge tab="staffRoster" />);
    mounted.push(badge);
    await flush();
    expect(badge.container.querySelector('[data-inbox-badge="staffRoster"]')!.textContent).toContain('3');
  });

  it('thẻ đại lý báo đã chuyển khoản trả nợ mở đúng khoá và cộng vào huy hiệu mục Đại lý & công nợ', async () => {
    stub([{ key: 'dealerCreditReported', count: 2 }]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const card = r.container.querySelector<HTMLButtonElement>('[data-inbox="dealerCreditReported"]')!;
    expect(card.textContent).toContain('Đại lý báo đã chuyển khoản trả nợ');
    expect(card.textContent).toContain('Ghi nhận');
    click(card);
    expect(onOpen).toHaveBeenCalledWith('dealerCreditReported');
    const badge = render(<InboxBadge tab="dealerAccounts" />);
    mounted.push(badge);
    await flush();
    expect(badge.container.querySelector('[data-inbox-badge="dealerAccounts"]')!.textContent).toContain('2');
  });

  it('đơn chuyển khoản đã quá hạn ghi rõ sắp tự huỷ', async () => {
    stub([{ key: 'bankTransferToConfirm', count: 1, hoursLeft: 0 }]);
    const r = render(<OpsInboxTab onOpen={vi.fn()} />);
    mounted.push(r);
    await flush();
    expect(r.container.querySelector('[data-inbox="bankTransferToConfirm"]')!.textContent).toContain('đã quá hạn');
  });

  it('thẻ mở xếp theo giờ còn lại tăng dần, rồi việc chờ lâu nhất; mỗi thẻ ghi "Cũ nhất" (mốc tính từ lúc API trả số)', async () => {
    const ago = (h: number) => new Date(Date.parse('2026-10-28T03:00:00.000Z') - h * 3_600_000).toISOString();
    stub([
      { key: 'storefrontsPending', count: 1, oldestAt: ago(48 * 2) },
      { key: 'returnsPending', count: 2, oldestAt: ago(3) },
      { key: 'communityReports', count: 4 },
      { key: 'accountDeletionPending', count: 1, oldestAt: ago(24 * 5) },
      { key: 'bankTransferToConfirm', count: 1, hoursLeft: 20, oldestAt: ago(4) },
      { key: 'dealerTransferToConfirm', count: 1, hoursLeft: 7, oldestAt: ago(65) },
    ]);
    const r = render(<OpsInboxTab onOpen={vi.fn()} />);
    mounted.push(r);
    await flush();
    const order = Array.from(r.container.querySelectorAll('[data-inbox]')).map((e) => e.getAttribute('data-inbox'));
    expect(order).toEqual([
      'dealerTransferToConfirm',
      'bankTransferToConfirm',
      'accountDeletionPending',
      'storefrontsPending',
      'returnsPending',
      'communityReports',
    ]);
    const text = (k: string) => r.container.querySelector(`[data-inbox="${k}"]`)!.textContent;
    expect(text('accountDeletionPending')).toContain('Cũ nhất: 5 ngày');
    expect(text('storefrontsPending')).toContain('Cũ nhất: 4 ngày');
    expect(text('returnsPending')).toContain('Cũ nhất: 3 giờ');
    expect(text('dealerTransferToConfirm')).toContain('Cũ nhất: 2 ngày');
    expect(text('communityReports')).not.toContain('Cũ nhất');
  });

  it('thẻ "Đơn cần đóng gói" ghi số đơn quá 24 giờ, đứng trước việc mới hơn, mở đúng khoá và cộng vào huy hiệu Đơn hàng', async () => {
    const ago = (h: number) => new Date(Date.parse('2026-10-28T03:00:00.000Z') - h * 3_600_000).toISOString();
    stub([
      { key: 'returnsPending', count: 1, oldestAt: ago(20) },
      { key: 'ordersToPack', count: 5, oldestAt: ago(24 * 38), parts: { over24h: 4 } },
    ]);
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} />);
    mounted.push(r);
    await flush();
    const cards = [...r.container.querySelectorAll<HTMLButtonElement>('[data-inbox]')];
    expect(cards.map((c) => c.getAttribute('data-inbox'))).toEqual(['ordersToPack', 'returnsPending']);
    expect(cards[0]!.textContent).toContain('Đơn cần đóng gói');
    expect(cards[0]!.textContent).toContain('4 đơn quá 24 giờ');
    expect(cards[0]!.textContent).toContain('Cũ nhất: 38 ngày');
    click(cards[0]!);
    expect(onOpen).toHaveBeenCalledWith('ordersToPack');
    const badge = render(<InboxBadge tab="orders" />);
    mounted.push(badge);
    await flush();
    expect(badge.container.querySelector('[data-inbox-badge="orders"]')!.textContent).toContain('5');
  });

  it('thẻ "Đơn cần đóng gói" chưa có đơn nào quá 24 giờ thì không ghi dòng quá giờ', async () => {
    stub([{ key: 'ordersToPack', count: 1, oldestAt: '2026-10-28T01:00:00.000Z', parts: { over24h: 0 } }]);
    const r = render(<OpsInboxTab onOpen={vi.fn()} />);
    mounted.push(r);
    await flush();
    const text = r.container.querySelector('[data-inbox="ordersToPack"]')!.textContent;
    expect(text).toContain('Cũ nhất: 2 giờ');
    expect(text).not.toContain('quá 24 giờ');
  });

  it('việc vừa tạo dưới một giờ ghi "Cũ nhất: dưới 1 giờ"', async () => {
    stub([{ key: 'returnsPending', count: 1, oldestAt: '2026-10-28T02:30:00.000Z' }]);
    const r = render(<OpsInboxTab onOpen={vi.fn()} />);
    mounted.push(r);
    await flush();
    expect(r.container.querySelector('[data-inbox="returnsPending"]')!.textContent).toContain('Cũ nhất: dưới 1 giờ');
  });

  it('hàng đợi rỗng gom một dòng "N hàng đợi đang trống", bấm mới mở danh sách chip', async () => {
    stub([
      { key: 'merchantOverdue', count: 0 },
      { key: 'dealerClaims', count: 0 },
      { key: 'payouts', count: 0 },
    ]);
    const r = render(<OpsInboxTab onOpen={vi.fn()} />);
    mounted.push(r);
    await flush();
    const toggle = [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('hàng đợi đang trống'))!;
    expect(toggle.textContent).toContain('2 hàng đợi đang trống');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(r.container.querySelectorAll('li').length).toBe(0);
    click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(r.container.querySelectorAll('li').length).toBe(2);
    expect(r.container.textContent).not.toContain('· 0');
  });

  it('ADMIN thấy bốn số hôm nay (doanh thu, đơn, khách mới, khách mua lại 30 ngày); nhân viên không gọi API số bán', async () => {
    const api = stub([{ key: 'merchantOverdue', count: 1 }], {
      '/admin/dashboard/today': {
        body: { orders: { today: 5, yesterday: 3, week: 20 }, revenue: { today: 1500000, yesterday: 2000000, week: 9000000 }, gmv: { today: 2400000, yesterday: 2100000, week: 9800000 }, newUsers: { today: 2, yesterday: 2, week: 11 } },
      },
      '/admin/analytics/retention': {
        body: [{ date: '2026-10-27', newBuyers: 1, activeBuyers: 1, ordersCount: 1, ordersPerBuyerMtd: 1, dauProxyRefreshToken: 1, dauEventBased: null, ns1CohortSize: 10, ns1RepeatCount: 3 }],
      },
    });
    const admin = render(<OpsInboxTab onOpen={vi.fn()} isAdmin />);
    mounted.push(admin);
    await flush();
    const stat = (label: string) => admin.container.querySelector(`[role="group"][aria-label="${label}"]`)!.textContent ?? '';
    expect(stat('Đã thu từ đơn hôm nay')).toContain('1.500.000');
    expect(stat('Đã thu từ đơn hôm nay'), 'số so sánh gập lại để bốn số nằm một dòng').not.toContain('so với hôm qua');
    openCompare(admin.container);
    expect(stat('Đã thu từ đơn hôm nay')).toContain('so với hôm qua');
    expect(stat('Đã thu từ đơn hôm nay')).toContain('Giá trị đơn đặt 2.400.000');
    expect(admin.container.querySelector('[role="group"][aria-label="Doanh thu hôm nay"]')).toBeNull();
    expect(stat('Đơn hôm nay')).toContain('5');
    expect(stat('Đơn hôm nay')).toContain('+2 so với hôm qua');
    expect(stat('Khách mới hôm nay')).toContain('7 ngày: 11');
    expect(stat('Khách mua lại (30 ngày)')).toContain('30%');
    expect(stat('Khách mua lại (30 ngày)')).toContain('3/10');
    admin.unmount();
    mounted = [];
    api.calls.length = 0;
    const staff = render(<OpsInboxTab onOpen={vi.fn()} />);
    mounted.push(staff);
    await flush();
    expect(api.calls.some((c) => c.url.includes('/admin/dashboard/today'))).toBe(false);
    expect(staff.container.querySelector('[role="group"][aria-label="Đã thu từ đơn hôm nay"]')).toBeNull();
  });

  it('khách mới hôm nay ít hơn hôm qua: dòng "7 ngày" không tô đỏ như cảnh báo, và không tô xanh khi nhiều hơn', async () => {
    const today = (newUsers: { today: number; yesterday: number; week: number }) => ({
      '/admin/dashboard/today': { body: { orders: { today: 1, yesterday: 1, week: 1 }, revenue: { today: 0, yesterday: 0, week: 0 }, newUsers } },
      '/admin/analytics/retention': { body: [] },
    });
    for (const newUsers of [{ today: 0, yesterday: 3, week: 7 }, { today: 5, yesterday: 3, week: 7 }]) {
      stub([{ key: 'merchantOverdue', count: 1 }], today(newUsers));
      const r = render(<OpsInboxTab onOpen={vi.fn()} isAdmin />);
      mounted.push(r);
      await flush();
      openCompare(r.container);
      const line =[...r.container.querySelectorAll('[role="group"][aria-label="Khách mới hôm nay"] span')].find((e) => e.textContent === '7 ngày: 7 khách mới')!;
      expect(line.className).not.toContain('danger');
      expect(line.className).not.toContain('success');
      r.unmount();
      mounted = [];
    }
  });

  it('API cũ chưa trả giá trị đơn đặt thì chỉ bỏ dòng phụ, số đã thu vẫn hiện', async () => {
    stub([{ key: 'merchantOverdue', count: 1 }], {
      '/admin/dashboard/today': { body: { orders: { today: 1, yesterday: 1, week: 1 }, revenue: { today: 100000, yesterday: 0, week: 100000 }, newUsers: { today: 0, yesterday: 0, week: 0 } } },
      '/admin/analytics/retention': { body: [] },
    });
    const r = render(<OpsInboxTab onOpen={vi.fn()} isAdmin />);
    mounted.push(r);
    await flush();
    openCompare(r.container);
    const text = r.container.querySelector('[role="group"][aria-label="Đã thu từ đơn hôm nay"]')!.textContent ?? '';
    expect(text).toContain('100.000');
    expect(text).not.toContain('Giá trị đơn đặt');
  });

  it('ba số bán hàng bấm được và báo đúng số nào được bấm; số khách mua lại không bấm (E-56)', async () => {
    stub([{ key: 'merchantOverdue', count: 1 }], {
      '/admin/dashboard/today': { body: { orders: { today: 5, yesterday: 3, week: 20 }, revenue: { today: 100000, yesterday: 0, week: 100000 }, newUsers: { today: 2, yesterday: 2, week: 11 } } },
      '/admin/analytics/retention': { body: [] },
    });
    const onOpenStat = vi.fn();
    const r = render(<OpsInboxTab onOpen={vi.fn()} onOpenStat={onOpenStat} isAdmin />);
    mounted.push(r);
    await flush();
    const press = (label: string) => r.container.querySelector<HTMLButtonElement>(`[role="group"][aria-label="${label}"] button`);
    click(press('Đơn hôm nay')!);
    click(press('Đã thu từ đơn hôm nay')!);
    click(press('Khách mới hôm nay')!);
    expect(onOpenStat.mock.calls.map((c) => c[0])).toEqual(['orders', 'revenue', 'newUsers']);
    expect(press('Khách mua lại (30 ngày)')).toBeNull();
  });

  it('một số lỗi không kéo sập trang: số bán lỗi thì hiện thử lại, các thẻ việc vẫn hiện', async () => {
    stub([{ key: 'merchantOverdue', count: 1 }], { '/admin/dashboard/today': { status: 500, body: { message: 'lỗi' } }, '/admin/analytics/retention': { body: [] } });
    const r = render(<OpsInboxTab onOpen={vi.fn()} isAdmin />);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).toContain('Không tải được số bán hàng hôm nay');
    expect(r.container.querySelector('[data-inbox="merchantOverdue"]')).not.toBeNull();
  });

  it('huy hiệu menu cộng số việc theo mục đích; mục "inbox" hiện tổng; không có việc thì không hiện', async () => {
    stub([
      { key: 'communityPending', count: 2 },
      { key: 'communityReports', count: 3 },
      { key: 'bankTransferToConfirm', count: 1 },
      { key: 'payouts', count: 9 },
      { key: 'dealerClaims', count: 0 },
    ]);
    const r = render(
      <>
        <InboxBadge tab="community" />
        <InboxBadge tab="orders" />
        <InboxBadge tab="inbox" />
        <InboxBadge tab="dealerClaims" />
      </>,
    );
    mounted.push(r);
    await flush();
    const badges = [...r.container.querySelectorAll('[data-inbox-badge]')].map((b) => [b.getAttribute('data-inbox-badge'), b.textContent?.replace(/[^0-9]/g, '')]);
    expect(badges).toEqual([['community', '5'], ['orders', '1'], ['inbox', '6']]);
  });

  it('tổng ở mục "inbox" không cộng hàng đợi chất lượng danh mục (SP thiếu ảnh, chưa có danh mục); mục Sản phẩm hiện tổng hai số đó', async () => {
    stub([
      { key: 'bankTransferToConfirm', count: 1 },
      { key: 'storefrontsPending', count: 1 },
      { key: 'productsMissingImage', count: 44 },
      { key: 'productsUncategorized', count: 6 },
    ]);
    const r = render(
      <>
        <InboxBadge tab="inbox" />
        <InboxBadge tab="productCategories" />
      </>,
    );
    mounted.push(r);
    await flush();
    const badges = [...r.container.querySelectorAll('[data-inbox-badge]')].map((b) => [b.getAttribute('data-inbox-badge'), b.textContent?.replace(/[^0-9]/g, '')]);
    expect(badges).toEqual([['inbox', '2'], ['productCategories', '50']]);
  });

  it('enabled=false thì không gọi hộp việc (nhân viên không có quyền hộp việc khỏi nhận 403 mỗi phút)', async () => {
    stub([{ key: 'bankTransferToConfirm', count: 1 }]);
    const r = render(<InboxBadge tab="orders" enabled={false} />);
    mounted.push(r);
    await flush();
    expect(r.container.querySelector('[data-inbox-badge]')).toBeNull();
    expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.some((c) => String(c[0]).includes('/admin/ops/inbox'))).toBe(false);
  });
});

describe('OpsInboxTab: đơn đối tác đẩy lỗi, bài và bình luận Cẩm nang chờ duyệt', () => {
  const show = async (items: { key: string; count: number }[]) => {
    stubInbox(items);
    const onOpen = vi.fn();
    const r = render(
      <>
        <OpsInboxTab onOpen={onOpen} />
        <InboxBadge tab="guide" />
      </>,
    );
    mounted.push(r);
    await flush();
    return { c: r.container, onOpen };
  };

  it('bài và bình luận là link mở đúng danh sách đã lọc; đơn đối tác mở trong trang quản trị; menu Cẩm nang cộng hai số', async () => {
    const { c, onOpen } = await show([
      { key: 'partnerPushFailed', count: 1 },
      { key: 'articlesInReview', count: 2 },
      { key: 'articleCommentsPending', count: 3 },
    ]);
    expect(c.querySelector('[data-inbox="articlesInReview"]')?.getAttribute('href')).toBe('/admin/cam-nang?xem=bai-cho-duyet');
    expect(c.querySelector('[data-inbox="articleCommentsPending"]')?.getAttribute('href')).toBe('/admin/cam-nang?xem=binh-luan-cho-duyet');
    click(c.querySelector('[data-inbox="partnerPushFailed"]')!);
    expect(onOpen).toHaveBeenCalledWith('partnerPushFailed');
    expect(c.querySelector('[data-inbox-badge="guide"]')?.textContent).toContain('5');
  });

  it('0 việc thì ẩn cả ba thẻ, chỉ còn trong danh sách hàng đợi trống', async () => {
    const { c } = await show([
      { key: 'partnerPushFailed', count: 0 },
      { key: 'articlesInReview', count: 0 },
      { key: 'articleCommentsPending', count: 0 },
    ]);
    expect(c.querySelector('[data-inbox]')).toBeNull();
    const toggle = [...c.querySelectorAll('button')].find((b) => b.textContent?.includes('3 hàng đợi đang trống'))!;
    click(toggle);
    expect(c.querySelector('a[href="/admin/cam-nang?xem=bai-cho-duyet"]')?.textContent).toBe('Bài Cẩm nang chờ duyệt');
  });
});

describe('OpsInboxTab — khoản Pancake báo đã thanh toán chờ đối chiếu', () => {
  it('hai thẻ ra đúng nhãn và bấm mở đúng khoá', async () => {
    stubInbox([
      { key: 'paymentUnlinked', count: 2 },
      { key: 'paymentUnlinkedClosed', count: 1 },
    ]);
    expect(INBOX_LABELS.paymentUnlinked.title).toBe('Pancake báo đã thanh toán — chờ đối chiếu sao kê');
    expect(INBOX_LABELS.paymentUnlinked.hint).toContain('Khách chưa chuyển thì đơn tự huỷ sau 48 giờ và chuyển cho quản trị viên');
    expect(INBOX_LABELS.paymentUnlinkedClosed.title).toBe('Pancake báo đã thanh toán cho đơn đã huỷ/trả');
    const onOpen = vi.fn();
    const r = render(<OpsInboxTab onOpen={onOpen} onOpenHealth={vi.fn()} isAdmin />);
    mounted.push(r);
    await flush();
    const open = r.container.querySelector<HTMLElement>('[data-inbox="paymentUnlinked"]')!;
    const closed = r.container.querySelector<HTMLElement>('[data-inbox="paymentUnlinkedClosed"]')!;
    expect(open.textContent).toContain('Pancake báo đã thanh toán — chờ đối chiếu sao kê');
    expect(closed.textContent).toContain('Pancake báo đã thanh toán cho đơn đã huỷ/trả');
    click(open);
    click(closed);
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['paymentUnlinked', 'paymentUnlinkedClosed']);
  });
});

describe('OpsInboxTab — việc phải làm lên đầu', () => {
  const b = (count: number, amount: number) => ({ count, amount });
  const HOURLY = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, amount: 0 }));
  const all = (over: Record<string, { status?: number; body: unknown }> = {}) => {
    const api = mockFetch({
      '/admin/ops/inbox': { body: { generatedAt: '2026-12-26T03:00:00.000Z', items: [{ key: 'ordersToPack', count: 2 }] } },
      '/admin/ops/health': { body: { problems: [{ key: 'k', message: 'm' }], cronJobs: [] } },
      '/admin/dashboard/today': { body: { orders: { today: 1, yesterday: 1, week: 1 }, revenue: { today: 0, yesterday: 0, week: 0 }, newUsers: { today: 0, yesterday: 0, week: 0 } } },
      '/admin/analytics/retention': { body: [] },
      '/admin/analytics/launch-watch': { body: launchWatchSample() },
      '/admin/dashboard/command-center': {
        body: {
          generatedAt: '2026-12-26T03:00:00.000Z',
          ordersToday: { total: 0, paid: b(0, 0), bankTransferUnpaid: b(0, 0), cod: b(0, 0), merchantCod: b(0, 0), cancelled: b(0, 0), pilot: b(0, 0), other: b(0, 0) },
          lowStock: { threshold: 5, count: 0, outOfStock: 0, items: [] },
          ctvPayouts: { approvedAmount: 0, approvedCtvs: 0, holdingAmount: 0, pendingAmount: 0, withdrawingAmount: 0, autoWalletTransfer: true },
        },
      },
      '/admin/campaigns': { body: [{ id: 'c1', title: 'Giáng sinh xanh', status: 'live' }] },
      '/admin/dashboard/campaign-ops': {
        body: { generatedAt: '2026-12-26T03:00:00.000Z', hourly: HOURLY, hourlyTotal: { orders: 0, amount: 0 }, peakHour: null, combos: { total: 1, items: [] }, coupons: { monitored: 0, warnings: [] }, lowStockThreshold: 5 },
      },
      ...over,
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
  };
  const mount = async () => {
    const r = render(<OpsInboxTab onOpen={vi.fn()} onOpenHealth={vi.fn()} isAdmin />);
    mounted.push(r);
    await flush();
    return r.container;
  };

  it('thứ tự: sự cố hệ thống, việc đang chờ, điều phối, bốn số, đợt đang chạy; không còn "Lối vào nhanh"', async () => {
    all();
    const c = await mount();
    const marks = [...c.querySelectorAll('[data-inbox-health], [data-inbox], [data-command-center], [aria-label="Số bán hàng hôm nay"], [data-campaign-ops]')].map(
      (e) => ['data-inbox-health', 'data-inbox', 'data-command-center', 'data-campaign-ops'].find((a) => e.hasAttribute(a)) ?? 'so-ban-hang',
    );
    expect(marks).toEqual(['data-inbox-health', 'data-inbox', 'data-command-center', 'so-ban-hang', 'data-campaign-ops']);
    expect(c.querySelector('h2')!.textContent).toBe('Việc đang chờ (1)');
    expect(c.textContent).not.toContain('Lối vào nhanh');
  });

  it('không đọc được tình trạng hệ thống thì nói ra, không im như lúc bình thường', async () => {
    all({ '/admin/ops/health': { status: 500, body: { message: 'lỗi' } } });
    const c = await mount();
    expect(c.querySelector('[data-inbox-health]')).toBeNull();
    expect(c.textContent).toContain('Không đọc được tình trạng hệ thống.');
  });

  it('đang thử lại thì dòng lỗi còn nguyên, không trông như đã hết sự cố', async () => {
    all({ '/admin/ops/health': { status: 500, body: { message: 'lỗi' } }, '/admin/campaigns': { status: 500, body: { message: 'lỗi' } } });
    const c = await mount();
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    for (const text of ['Không đọc được tình trạng hệ thống.', 'Không đọc được đợt nào đang chạy.']) {
      const row = [...c.querySelectorAll('[role="alert"]')].find((e) => e.textContent!.includes(text))!;
      click(row.querySelector('button'));
      await flush();
      expect(c.textContent).toContain(text);
    }
  });

  it('các khối của trang ngang hàng với "Việc đang chờ" trong cây tiêu đề', async () => {
    all();
    const c = await mount();
    expect([...c.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Việc đang chờ (1)', 'Điều phối hôm nay', 'Vận hành đợt Giáng sinh xanh']);
  });
});
