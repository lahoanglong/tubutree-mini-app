// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ageText, CampaignOpsCard, hourlySummary, visibleHours } from './campaign-ops-card';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import type { CampaignOpsSummary } from '@/lib/admin-client';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, amount: 0 }));
hourly[9] = { hour: 9, orders: 3, amount: 600_000 };
hourly[11] = { hour: 11, orders: 8, amount: 1_900_000 };
hourly[12] = { hour: 12, orders: 2, amount: 300_000 };

const SUMMARY: CampaignOpsSummary = {
  generatedAt: '2026-12-12T03:00:00.000Z',
  hourly,
  hourlyTotal: { orders: 13, amount: 2_800_000 },
  peakHour: 11,
  combos: {
    total: 3,
    items: [
      { id: 'b1', title: 'Combo Tết Sum Vầy', isActive: false, endAt: '2027-02-05T16:45:00.000Z', sellable: 3, lowItems: [{ sku: 'ND-1', productName: 'Nước rửa chén', variationName: '500ml', stock: 3 }, { sku: 'LB-1', productName: 'Lau bàn', variationName: null, stock: 0 }] },
      { id: 'b2', title: 'Combo Tết An Khang', isActive: true, endAt: '2027-02-05T16:45:00.000Z', sellable: 40, lowItems: [] },
    ],
  },
  coupons: {
    monitored: 6,
    warnings: [
      { code: 'XANH1212', used: 500, limit: 500, remaining: 0, pctUsed: 100, endAt: '2026-12-12T16:59:59.000Z', level: 'out' },
      { code: 'TUBU1212', used: 285, limit: 300, remaining: 15, pctUsed: 95, endAt: '2026-12-12T16:59:59.000Z', level: 'critical' },
    ],
  },
  stuckOrders: {
    thresholdMinutes: 120,
    total: 12,
    items: [
      { code: 'TB0101', total: 250_000, paymentMethod: 'COD', ageMinutes: 410 },
      { code: 'TB0102', total: 90_000, paymentMethod: 'BANK_TRANSFER', ageMinutes: 125 },
    ],
  },
  lowStockThreshold: 5,
};

const LIVE = [{ id: 'c0', title: 'Tết xanh', status: 'scheduled' }, { id: 'c1', title: 'Giáng sinh xanh', status: 'live' }];
const stub = (body: unknown, status = 200, campaigns: { status?: number; body: unknown } = { body: LIVE }) => {
  const api = mockFetch({ '/admin/dashboard/campaign-ops': { status, body }, '/admin/campaigns': campaigns });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  return api;
};
const mount = async () => {
  const r = render(<CampaignOpsCard />);
  mounted.push(r);
  await flush();
  return r.container;
};
const group = (c: HTMLElement, label: string) => c.querySelector(`[role="group"][aria-label="${label}"]`)!;

describe('hourlySummary / visibleHours', () => {
  it('tóm tắt có tổng đơn, tiền, giờ cao điểm; chưa có đơn thì nói thẳng', () => {
    expect(hourlySummary(SUMMARY)).toBe('13 đơn · 2.800.000đ · cao điểm 11h (8 đơn)');
    expect(hourlySummary({ hourlyTotal: { orders: 0, amount: 0 }, peakHour: null, hourly })).toBe('Chưa có đơn hợp lệ hôm nay.');
  });
  it('chỉ giữ khoảng giờ từ đơn đầu tới đơn cuối', () => {
    const v = visibleHours(hourly);
    expect(v[0]!.hour).toBe(9);
    expect(v[v.length - 1]!.hour).toBe(12);
    expect(v).toHaveLength(4);
    expect(visibleHours(hourly.map((h) => ({ ...h, orders: 0 })))).toEqual([]);
  });
});

describe('CampaignOpsCard: chỉ hiện khi có đợt đang chạy', () => {
  it.each(['ended', 'scheduled', 'off'])('chỉ có chiến dịch "%s": không hiện thẻ, không gọi số liệu vận hành dù hôm nay có đơn', async (status) => {
    const api = stub(SUMMARY, 200, { body: [{ id: 'c1', title: '12.12', status }] });
    const c = await mount();
    expect(c.textContent).toBe('');
    expect(api.calls.some((x) => x.url.includes('/admin/dashboard/campaign-ops'))).toBe(false);
  });

  it('không đọc được danh sách chiến dịch: báo lỗi, không im', async () => {
    stub(SUMMARY, 200, { status: 500, body: { message: 'x' } });
    expect((await mount()).textContent).toContain('Không đọc được đợt nào đang chạy.');
  });
});

describe('CampaignOpsCard (thẻ vận hành của đợt đang chạy)', () => {
  it('bốn dòng tóm tắt, mặc định đóng; không có nút hành động nào ngoài các dòng mở/đóng', async () => {
    stub(SUMMARY);
    const c = await mount();
    expect(c.querySelector('h2')!.textContent).toBe('Vận hành đợt Giáng sinh xanh');
    expect(group(c, 'Đơn theo giờ').textContent).toContain('13 đơn');
    expect(group(c, 'Tồn kho combo').textContent).toContain('3 combo còn hạn');
    expect(group(c, 'Tồn kho combo').textContent).toContain('1 có món còn từ 5 trở xuống');
    expect(group(c, 'Mã giảm giá sắp hết lượt').textContent).toContain('2 mã đã dùng từ 80% lượt');
    expect(c.querySelectorAll('ul')).toHaveLength(0);
    const buttons = [...c.querySelectorAll('button')];
    expect(buttons).toHaveLength(4);
    buttons.forEach((b) => expect(b.hasAttribute('aria-expanded')).toBe(true));
  });

  it('mở đơn theo giờ: liệt kê giờ có đơn, kèm ghi chú loại đơn nào không tính', async () => {
    stub(SUMMARY);
    const c = await mount();
    click(group(c, 'Đơn theo giờ').querySelector('button')!);
    await flush();
    const items = [...group(c, 'Đơn theo giờ').querySelectorAll('li')].map((li) => li.textContent);
    expect(items[0]).toContain('09h');
    expect(items[0]).toContain('3 đơn');
    expect(items.some((t) => t!.includes('11h') && t!.includes('8 đơn') && t!.includes('1.900.000'))).toBe(true);
    expect(items[items.length - 1]).toContain('Không tính đơn thử, huỷ');
  });

  it('mở combo: số bộ bán được, "đang tắt", món sắp hết (hết hàng tô đỏ)', async () => {
    stub(SUMMARY);
    const c = await mount();
    click(group(c, 'Tồn kho combo').querySelector('button')!);
    await flush();
    const t = group(c, 'Tồn kho combo').textContent!;
    expect(t).toContain('Combo Tết Sum Vầy');
    expect(t).toContain('(đang tắt)');
    expect(t).toContain('bán được 3 bộ');
    expect(t).toContain('Nước rửa chén · 500ml');
    expect(t).toContain('còn 3');
    expect(t).toContain('hết hàng');
    expect(t).toContain('bán được 40 bộ');
  });

  it('mở mã giảm giá: lượt đã dùng / tối đa và mức cảnh báo', async () => {
    stub(SUMMARY);
    const c = await mount();
    click(group(c, 'Mã giảm giá sắp hết lượt').querySelector('button')!);
    await flush();
    const t = group(c, 'Mã giảm giá sắp hết lượt').textContent!;
    expect(t).toContain('XANH1212');
    expect(t).toContain('500/500 lượt · hết lượt');
    expect(t).toContain('285/300 lượt · gần hết lượt');
  });

  it('mã dài 33 ký tự hiện đủ, không cắt bằng dấu ba chấm', async () => {
    const code = 'TUBUTETANKHANGSUMVAY2027DAILYVIPX';
    stub({ ...SUMMARY, coupons: { monitored: 1, warnings: [{ ...SUMMARY.coupons.warnings[0]!, code }] } });
    const c = await mount();
    click(group(c, 'Mã giảm giá sắp hết lượt').querySelector('button')!);
    await flush();
    const el = Array.from(group(c, 'Mã giảm giá sắp hết lượt').querySelectorAll('span')).find((s) => s.textContent === code)!;
    expect(el.className).not.toMatch(/truncate|line-clamp/);
    expect(el.className).toContain('break-all');
  });

  it('trống: nói rõ không có combo, không có mã gần hết (kèm số mã đang theo dõi)', async () => {
    stub({ ...SUMMARY, hourlyTotal: { orders: 0, amount: 0 }, peakHour: null, combos: { total: 0, items: [] }, coupons: { monitored: 4, warnings: [] }, stuckOrders: { thresholdMinutes: 120, total: 0, items: [] } });
    const c = await mount();
    expect(group(c, 'Đơn theo giờ').textContent).toContain('Chưa có đơn hợp lệ hôm nay.');
    expect(group(c, 'Tồn kho combo').textContent).toContain('Chưa có combo còn hạn.');
    expect(group(c, 'Mã giảm giá sắp hết lượt').textContent).toContain('Không mã nào dùng quá 80% lượt (4 mã có giới hạn lượt).');
    expect(c.querySelectorAll('button')).toHaveLength(1);
  });

  it('hết chiến dịch (không đơn, không combo, không mã có giới hạn, không đơn kẹt): thẻ biến mất khỏi trang Hôm nay, không để khung trống', async () => {
    stub({ ...SUMMARY, hourlyTotal: { orders: 0, amount: 0 }, peakHour: null, hourly: hourly.map((h) => ({ ...h, orders: 0, amount: 0 })), combos: { total: 0, items: [] }, coupons: { monitored: 0, warnings: [] }, stuckOrders: { thresholdMinutes: 120, total: 0, items: [] } });
    const c = await mount();
    expect(c.querySelector('[data-campaign-ops]')).toBeNull();
    expect(c.textContent).toBe('');
    stub({ ...SUMMARY, hourlyTotal: { orders: 0, amount: 0 }, combos: { total: 0, items: [] }, coupons: { monitored: 0, warnings: [] }, stuckOrders: undefined });
    mounted.forEach((m) => m.unmount());
    mounted = [];
    expect((await mount()).querySelector('[data-campaign-ops]')).toBeNull();
  });

  it('lỗi tải: chỉ thẻ này báo lỗi, có nút thử lại', async () => {
    stub({ message: 'x' }, 500);
    const c = await mount();
    expect(c.textContent).toContain('Không tải được thẻ vận hành của đợt đang chạy.');
  });
});

describe('đơn chờ xử lý quá hạn', () => {
  it('ageText: phút, giờ tròn, giờ + phút', () => {
    expect(ageText(45)).toBe('45 phút');
    expect(ageText(120)).toBe('2 giờ');
    expect(ageText(410)).toBe('6 giờ 50 phút');
    expect(ageText(-3)).toBe('0 phút');
  });

  it('dòng tóm tắt nêu số đơn và ngưỡng; bấm mới mở danh sách cũ nhất, kèm "và N đơn khác"', async () => {
    stub(SUMMARY);
    const c = await mount();
    const g = group(c, 'Đơn chờ xử lý quá hạn');
    expect(g.textContent).toContain('12 đơn chờ đóng gói quá 2 giờ');
    expect(g.textContent).not.toContain('TB0101');
    click(g.querySelector('button')!);
    await flush();
    expect(g.textContent).toContain('TB0101');
    expect(g.textContent).toContain('6 giờ 50 phút · 250.000đ');
    expect(g.textContent).toContain('và 10 đơn khác');
  });

  it('không có đơn quá hạn: một câu, không nút', async () => {
    stub({ ...SUMMARY, stuckOrders: { thresholdMinutes: 120, total: 0, items: [] } });
    const c = await mount();
    const g = group(c, 'Đơn chờ xử lý quá hạn');
    expect(g.textContent).toContain('Không có đơn nào chờ đóng gói quá 2 giờ');
    expect(g.querySelector('button')).toBeNull();
  });

  it('API bản cũ không trả stuckOrders: bỏ phần này, không nói "không có đơn"', async () => {
    const { stuckOrders: _drop, ...old } = SUMMARY;
    stub(old);
    const c = await mount();
    expect(c.querySelector('[role="group"][aria-label="Đơn chờ xử lý quá hạn"]')).toBeNull();
    expect(c.textContent).toContain('Vận hành đợt Giáng sinh xanh');
  });
});
