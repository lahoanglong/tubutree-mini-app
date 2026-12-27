// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { RECYCLE_FUNNEL_STEPS, type LaunchWatchDTO } from '@tubutree/shared-types';
import { FraudSection, RecycleFunnel, SecondOrderCard, WebhookRejectNotices } from './launch-watch-blocks';
import { PurchaseFunnelBlock } from './purchase-funnel-block';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { launchWatchSample, launchWatchWithFraud, purchaseFunnelSample, recycleRows, webhookReject } from '@/test-utils/fixtures/launch-watch';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const mount = async (ui: Parameters<typeof render>[0], body: LaunchWatchDTO | null = launchWatchSample(), status = 200) => {
  const api = mockFetch({
    '/admin/analytics/launch-watch': { status, body: body ?? { message: 'x' } },
    '/admin/analytics/purchase-funnel': { body: purchaseFunnelSample() },
  });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(ui);
  mounted.push(r);
  await flush();
  return { c: r.container, api };
};

const group = (c: HTMLElement, name: string) => c.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`)!;
const cells = (tr: Element) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent);
const row = (c: HTMLElement, label: string) => Array.from(c.querySelectorAll('tbody tr')).find((tr) => tr.querySelector('th')?.textContent === label)!;
const chip = (c: HTMLElement, label: string) =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Khoảng thời gian"] button')).find((b) => b.textContent === label)!;

const EMPTY: LaunchWatchDTO = {
  ...launchWatchSample(),
  windows: Object.fromEntries(
    (['h72', 'd7', 'd30'] as const).map((w) => [
      w,
      {
        funnel: { rows: recycleRows(), confirmedRequests: 0, confirmedUsers: 0 },
        fraud: {
          unverifiedPhone: { totalRequests: 0, requests: 0, users: 0, pointsAwarded: 0 },
          zeroGift: { attached: 0, accounts: 0, maxPerAccount: 0, ordersOverOne: 0, ordersBelowMin: 0, countedSince: '2026-11-16T08:17:00.000Z' },
          freeShipRecycle: { orders: 0, users: 0, totalOrders: 0, shareOfOrdersPct: null, withConfirmedWaste: 0 },
        },
      },
    ]),
  ) as LaunchWatchDTO['windows'],
  secondOrder: { windowDays: 14, matured: { customers: 0, withSecond: 0 }, pending: { customers: 0, withSecond: 0 } },
};

describe('Phễu Đổi rác', () => {
  it('mỗi bước một hàng (nhãn tiếng Việt, Web, Mini App, Tổng, % so với bước vào) và dòng kho đã nhận rác thật', async () => {
    const { c } = await mount(<RecycleFunnel win="h72" />);
    expect(c.querySelectorAll('tbody tr')).toHaveLength(RECYCLE_FUNNEL_STEPS.length);
    expect(Array.from(c.querySelectorAll('thead th')).map((th) => th.textContent)).toEqual(['Bước', 'Web', 'Mini App', 'Tổng', 'So với bước vào']);
    expect(cells(row(c, 'Vào màn Đổi rác'))).toEqual(['6', '5', '8', '100%']);
    expect(cells(row(c, 'Đã gửi yêu cầu'))).toEqual(['2', '2', '3', '37,5%']);
    expect(cells(row(c, 'Từ chối vị trí'))).toEqual(['0', '0', '0', '0%']);
    expect(c.textContent).toContain('Kho đã nhận rác thật: 3 yêu cầu · 2 khách');
    expect(c.querySelector('table')?.parentElement?.className).toContain('overflow-x-auto');
    expect(c.querySelector('table')?.className).toContain('tabular-nums');
  });

  it('theo đúng kỳ nơi gọi chọn', async () => {
    const { c } = await mount(<RecycleFunnel win="d30" />);
    expect(cells(row(c, 'Vào màn Đổi rác'))).toEqual(['600', '500', '1.234', '100%']);
  });

  it('chưa có số: mọi số là 0, tỉ lệ "—", có câu giải thích', async () => {
    const { c } = await mount(<RecycleFunnel win="h72" />, EMPTY);
    expect(cells(row(c, 'Vào màn Đổi rác'))).toEqual(['0', '0', '0', '—']);
    expect(c.textContent).toContain('Chưa có khách nào đi qua phễu');
    expect(c.textContent).toContain('Kho đã nhận rác thật: 0 yêu cầu · 0 khách');
    expect(c.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('đang tải có khung xương; lỗi thì báo và tải lại được', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/analytics/launch-watch': () => (++n === 1 ? { status: 500, body: { message: 'x' } } : { body: launchWatchSample() }) }).fn));
    const r = render(<RecycleFunnel win="h72" />);
    mounted.push(r);
    expect(r.container.querySelector('[data-skeleton]')).not.toBeNull();
    await flush();
    expect(r.container.querySelector('[role="alert"]')?.textContent).toContain('Không tải được phễu Đổi rác.');
    click(Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent === 'Thử lại')!);
    await flush();
    expect(r.container.querySelector('table')).not.toBeNull();
  });
});

describe('Phễu mua', () => {
  it('5 bước theo nhãn tiếng Việt, đổi theo kỳ', async () => {
    const { c } = await mount(<PurchaseFunnelBlock win="h72" />);
    expect(Array.from(c.querySelectorAll('tbody tr')).map((tr) => [tr.querySelector('th')?.textContent, ...cells(tr)])).toEqual([
      ['Xem trang sản phẩm', '5', '4', '9', '100%'],
      ['Bấm Thêm vào giỏ hoặc Mua ngay', '4', '3', '7', '77,8%'],
      ['Vào thanh toán', '3', '2', '5', '55,6%'],
      ['Bấm Đặt hàng', '2', '1', '3', '33,3%'],
      ['Đặt đơn thành công', '1', '0', '1', '11,1%'],
    ]);
    expect(c.textContent).toContain('Tổng số phiên: 20 (web 12 · Mini App 8)');
    const month = await mount(<PurchaseFunnelBlock win="d30" />);
    expect(cells(row(month.c, 'Xem trang sản phẩm'))).toEqual(['500', '400', '900', '100%']);
  });
});

describe('Chống gian lận', () => {
  it('ba kỳ (mặc định 72 giờ), ba nhóm nhãn và giá trị; đúng kỳ vọng thì không có ô cảnh báo', async () => {
    const { c } = await mount(<FraudSection />);
    const chips = Array.from(c.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Khoảng thời gian"] button'));
    expect(chips.map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['72 giờ', 'true'],
      ['7 ngày', 'false'],
      ['30 ngày', 'false'],
    ]);
    expect(chips.every((b) => b.className.includes('min-h-[44px]'))).toBe(true);
    const phone = group(c, 'SĐT chưa xác thực');
    expect(phone.textContent).toContain('Yêu cầu từ SĐT chưa xác thực4 / 10');
    expect(phone.textContent).toContain('Tỉ lệ trên mọi yêu cầu40%');
    expect(phone.textContent).toContain('Số khách2');
    expect(phone.textContent).toContain('Điểm Xanh đã cộng (kho đã xác nhận)35');
    expect(phone.textContent).not.toContain('Kỳ vọng');
    const gift = group(c, 'Quà 0đ gắn đơn');
    expect(gift.textContent).toContain('Chỉ đếm đơn tạo từ');
    expect(gift.textContent).toContain('15:17');
    expect(gift.textContent).toContain('Đơn trước luật W179 đi theo luật cũ');
    expect(gift.textContent).toContain('Quà đã gắn vào đơn3');
    expect(gift.textContent).toContain('Nhiều nhất một tài khoản2');
    const ship = group(c, 'Đơn miễn ship kèm rác');
    expect(ship.textContent).toContain('Đơn mua có thu rác3 / 5');
    expect(ship.textContent).toContain('Tỉ lệ trên mọi đơn60%');
    expect(ship.textContent).toContain('Đơn có rác kho đã xác nhận2');
    expect(c.querySelectorAll('[data-level="red"], [data-level="amber"], [role="alert"]')).toHaveLength(0);
    expect(c.textContent ?? '').not.toMatch(/@|\b0\d{9}\b|userId|cm[a-z0-9]{20,}/);
  });

  it('đổi kỳ chỉ chọn lại số đã tải, không gọi API lại', async () => {
    const { c, api } = await mount(<FraudSection />);
    click(chip(c, '7 ngày'));
    await flush();
    expect(api.calls).toHaveLength(1);
    expect(chip(c, '7 ngày').getAttribute('aria-pressed')).toBe('true');
    expect(group(c, 'Đơn miễn ship kèm rác').textContent).toContain('10 / 40');
  });

  it('vi phạm luật: dòng ĐỎ kèm câu giải thích; 3 quà một tài khoản: dòng VÀNG; SĐT chưa xác thực không bao giờ báo động', async () => {
    const { c } = await mount(<FraudSection />, launchWatchWithFraud());
    const red = Array.from(c.querySelectorAll<HTMLElement>('[data-level="red"]'));
    expect(red.map((r) => r.querySelector('dt')?.textContent?.replace('Kỳ vọng 0', ''))).toEqual(['Đơn mang hơn 1 quà', 'Đơn dưới mức tối thiểu']);
    expect(red.every((r) => r.className.includes('bg-danger-bg') && r.className.includes('text-danger-fg'))).toBe(true);
    const amber = Array.from(c.querySelectorAll<HTMLElement>('[data-level="amber"]'));
    expect(amber.map((a) => a.querySelector('dt')?.textContent)).toEqual(['Nhiều nhất một tài khoản']);
    expect(amber[0]!.className).toContain('bg-warning-bg');
    const alerts = Array.from(c.querySelectorAll('[role="alert"]')).map((a) => a.textContent);
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toContain('1 đơn mang hơn 1 quà 0đ');
    expect(alerts[1]).toContain('2 đơn gắn quà 0đ');
    expect(alerts[1]).toContain('99.000đ');
    expect(group(c, 'SĐT chưa xác thực').querySelector('[data-level="red"], [data-level="amber"], [role="alert"]')).toBeNull();
    expect(Array.from(c.querySelectorAll('[role="status"]')).some((s) => s.textContent?.includes('3 quà 0đ'))).toBe(true);
  });

  it('vi phạm chỉ ở 30 ngày thì chuyển sang 30 ngày mới thấy', async () => {
    const { c } = await mount(<FraudSection />, launchWatchWithFraud('d30'));
    expect(c.querySelectorAll('[data-level="red"]')).toHaveLength(0);
    click(chip(c, '30 ngày'));
    await flush();
    expect(c.querySelectorAll('[data-level="red"]')).toHaveLength(2);
  });

  it('chưa có số: tỉ lệ "—", không lỗi chia 0; API lỗi: báo lỗi có nút thử lại', async () => {
    const { c } = await mount(<FraudSection />, EMPTY);
    expect(group(c, 'Đơn miễn ship kèm rác').textContent).toContain('Tỉ lệ trên mọi đơn—');
    expect(group(c, 'SĐT chưa xác thực').textContent).toContain('Yêu cầu từ SĐT chưa xác thực0 / 0');
    expect(c.textContent).not.toMatch(/NaN|Infinity/);
    const bad = await mount(<FraudSection />, null, 500);
    expect(bad.c.querySelector('[role="alert"]')?.textContent).toContain('Không tải được số chống gian lận.');
  });
});

describe('Khách đặt đơn thứ hai', () => {
  it('tỉ lệ nhóm đủ 14 ngày kèm số khách, nhóm đang chạy ghi rõ "Đang chạy"', async () => {
    const { c } = await mount(<SecondOrderCard />);
    expect(c.querySelector('section')?.getAttribute('aria-label')).toBe('Khách đặt đơn thứ 2 trong 14 ngày');
    expect(group(c, 'Nhóm đã đủ 14 ngày').textContent).toContain('37,5%');
    expect(group(c, 'Nhóm đã đủ 14 ngày').textContent).toContain('3 / 8 khách');
    expect(group(c, 'Nhóm đang chạy').textContent).toContain('Đang chạy');
    expect(group(c, 'Nhóm đang chạy').textContent).toContain('2 / 5');
  });

  it('chưa ai đủ 14 ngày: "—" và câu giải thích; API lỗi: báo lỗi', async () => {
    const { c } = await mount(<SecondOrderCard />, EMPTY);
    expect(group(c, 'Nhóm đã đủ 14 ngày').textContent).toContain('—');
    expect(c.textContent).toContain('Chưa có khách nào đủ 14 ngày');
    const bad = await mount(<SecondOrderCard />, null, 500);
    expect(bad.c.querySelector('[role="alert"]')?.textContent).toContain('Không tải được tỉ lệ khách đặt đơn thứ 2.');
  });
});

describe('Cảnh báo webhook bị từ chối 401 (W184)', () => {
  const withRejects = (...sources: ReturnType<typeof webhookReject>[]) => launchWatchSample({ webhookRejects: { thresholdPerHour: 10, sources } });

  it('Pancake vượt ngưỡng: khối ĐỎ có số lần trong 1 giờ và 24 giờ, gợi ý kiểm token; chỉ là chữ', async () => {
    const { c } = await mount(<WebhookRejectNotices />, withRejects(webhookReject('pancake', 52, 1234, true), webhookReject('gomdon')));
    const alerts = c.querySelectorAll('section[aria-label="Cảnh báo webhook"] [role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.className).toContain('text-danger-fg');
    expect(alerts[0]!.className).toContain('bg-danger-bg');
    for (const t of ['Webhook Pancake đang bị từ chối', '52 lần trong 1 giờ qua (24 giờ: 1.234)', 'x-webhook-token', 'PANCAKE_WEBHOOK_SECRET']) expect(alerts[0]!.textContent).toContain(t);
    expect(c.querySelectorAll('button, a, input')).toHaveLength(0);
  });

  it('cả hai nguồn vượt ngưỡng: Pancake trước Gomdon; Gomdon gợi ý khoá HMAC; không lộ bí mật', async () => {
    const { c } = await mount(<WebhookRejectNotices />, withRejects(webhookReject('pancake', 50, 600, true), webhookReject('gomdon', 30, 90, true)));
    expect(Array.from(c.querySelectorAll('strong')).map((s) => s.textContent)).toEqual(['Webhook Pancake đang bị từ chối', 'Webhook Gomdon đang bị từ chối']);
    expect(c.querySelectorAll('[role="alert"]')[1]!.textContent).toContain('khoá HMAC');
    expect(c.textContent).not.toMatch(/Bearer|sk_|secret=|token=/i);
  });

  it('dưới ngưỡng, hoặc API cũ chưa trả webhookRejects: không hiện gì', async () => {
    const calm = await mount(<WebhookRejectNotices />, withRejects(webhookReject('pancake', 9, 100), webhookReject('gomdon', 1, 1)));
    expect(calm.c.textContent).toBe('');
    const old: Partial<LaunchWatchDTO> = launchWatchSample();
    delete old.webhookRejects;
    expect((await mount(<WebhookRejectNotices />, old as LaunchWatchDTO)).c.textContent).toBe('');
  });

  it('không đọc được số thì báo, không im', async () => {
    const { c } = await mount(<WebhookRejectNotices />, null, 500);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Không tải được số lần webhook bị từ chối.');
  });
});
