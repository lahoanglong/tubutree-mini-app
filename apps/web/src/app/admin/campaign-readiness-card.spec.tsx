// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { CampaignReadinessDto } from '@tubutree/shared-types';
import { CampaignReadinessCard } from './campaign-readiness-card';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});
const onOpen = vi.fn();
const mount = () => {
  const r = render(<CampaignReadinessCard onOpen={onOpen} />);
  mounted.push(r);
  return r;
};

const DATA: CampaignReadinessDto = {
  generatedAt: '2026-12-02T03:00:00.000Z',
  coupons: [
    { code: 'TUBU1212', title: 'Mừng 12.12: giảm 50.000đ đơn từ 499.000đ', status: 'inactive', startAt: '2026-12-09T17:00:00.000Z', endAt: '2026-12-12T16:59:59.000Z', usedCount: 0, usageLimit: 300 },
    { code: 'XANH1212', title: 'Mừng 12.12: giảm 12% đơn từ 299.000đ', status: 'missing', startAt: '2026-12-09T17:00:00.000Z', endAt: '2026-12-12T16:59:59.000Z', usedCount: null, usageLimit: null },
  ],
  combos: [
    { title: 'Combo Tết An Khang', pct: 10, status: 'active', startAt: '2026-12-01T00:00:00.000Z', endAt: '2027-02-05T16:45:00.000Z' },
    { title: 'Combo Tết Sum Vầy', pct: 5, status: 'inactive', startAt: '2026-12-01T00:00:00.000Z', endAt: '2027-02-05T16:45:00.000Z' },
    { title: 'Combo Tết Đủ Đầy', pct: 10, status: 'expired', startAt: '2026-12-01T00:00:00.000Z', endAt: '2026-12-01T16:45:00.000Z' },
  ],
  priceAnomalies: { thresholdVnd: 1000, scanned: 400, flagged: 7, lowPrice: 6, invalidDiscount: 1, customerFacing: 3, publicProductsLowBasePrice: 2 },
  ai: { enabled: true, selectedProvider: null, providerInUse: 'claude', providerOrder: ['claude'], model: 'claude-sonnet-5-5', keyConfigured: true, gatewayInUse: false, available: true },
};
const stub = (over: Partial<CampaignReadinessDto> = {}) => {
  const m = mockFetch({ '/admin/campaign-readiness': { body: { ...DATA, ...over } } });
  vi.stubGlobal('fetch', m.fn);
  return m;
};
const list = (r: Rendered, label: string) => Array.from(r.container.querySelectorAll(`ul[aria-label="${label}"] > li`)).map((li) => li.textContent ?? '');

describe('CampaignReadinessCard (W89-01)', () => {
  it('gọi đúng một lần GET /admin/campaign-readiness, tiêu đề thẻ, không có nút ghi nào ngoài ba lối vào tab', async () => {
    const m = stub();
    const r = mount();
    await flush(10);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]!.url).toContain('/admin/campaign-readiness');
    expect(r.container.querySelector('h2')!.textContent).toBe('Sẵn sàng chiến dịch và AI');
    expect(Array.from(r.container.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Mở Mã giảm giá', 'Mở Combo', 'Mở Kiểm tra sản phẩm']);
    expect(m.calls.every((c) => (c.init?.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('mã 12.12: tên mã, khung ngày giờ Việt Nam, lượt dùng và nhãn trạng thái', async () => {
    stub();
    const r = mount();
    await flush(10);
    expect(list(r, 'Mã mùa 12.12')).toEqual(['TUBU1212' + '10/12/2026 – 12/12/2026 · đã dùng 0/300' + 'Đang tắt', 'XANH1212' + '10/12/2026 – 12/12/2026' + 'Chưa tạo']);
  });

  it('combo Tết: mức giảm và nhãn trạng thái (đang bật / đang tắt / đã hết hạn)', async () => {
    stub();
    const r = mount();
    await flush(10);
    expect(list(r, 'Combo Tết')).toEqual(['Combo Tết An Khang' + 'Giảm 10% mỗi món' + 'Đang bật', 'Combo Tết Sum Vầy' + 'Giảm 5% mỗi món' + 'Đang tắt', 'Combo Tết Đủ Đầy' + 'Giảm 10% mỗi món' + 'Đã hết hạn']);
  });

  it('mã đã bật nhưng chưa tới giờ: nhãn "Đã bật, chờ tới giờ"', async () => {
    stub({ coupons: [{ ...DATA.coupons[0]!, status: 'scheduled' }] });
    const r = mount();
    await flush(10);
    expect(list(r, 'Mã mùa 12.12')[0]).toContain('Đã bật, chờ tới giờ');
  });

  it('giá lỗi: chỉ số đếm theo ngưỡng 1.000đ, không liệt kê dòng', async () => {
    stub();
    const r = mount();
    await flush(10);
    const t = r.container.querySelector('[role="status"]')!.textContent!;
    expect(t).toContain('7 lỗi');
    expect(t).toContain('7 phân loại giá lỗi: 6 giá từ 1.000đ trở xuống, 1 giảm giá sai');
    expect(t).toContain('3 nằm ở sản phẩm đang bán');
    expect(t).toContain('2 sản phẩm đang bán có giá dự phòng từ 1.000đ trở xuống');
    expect(r.container.querySelector('table')).toBeNull();
  });

  it('không có giá lỗi: nói sạch, không in "0 lỗi"', async () => {
    stub({ priceAnomalies: { ...DATA.priceAnomalies, flagged: 0, lowPrice: 0, invalidDiscount: 0, customerFacing: 0, publicProductsLowBasePrice: 0 } });
    const r = mount();
    await flush(10);
    const t = r.container.querySelector('[role="status"]')!.textContent!;
    expect(t).toContain('Sạch');
    expect(t).toContain('Không có phân loại nào giá từ 1.000đ trở xuống');
    expect(t).not.toContain('0 lỗi');
  });

  it('AI: provider, model, khoá, cách chọn và gateway', async () => {
    stub();
    const r = mount();
    await flush(10);
    const t = r.container.textContent!;
    expect(t).toContain('Sẵn sàng');
    expect(t).toContain('Đang dùng claude · model claude-sonnet-5-5 · tự chọn theo khoá có sẵn · khoá API đã có · không qua gateway Antigravity');
  });

  it('AI chọn cứng antigravity: nói rõ đi qua gateway', async () => {
    stub({ ai: { ...DATA.ai, selectedProvider: 'antigravity', providerInUse: 'antigravity', providerOrder: ['antigravity'], model: 'gemini-3.8-flash-high', gatewayInUse: true } });
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toContain('Đang dùng antigravity · model gemini-3.8-flash-high · chọn cứng trong cấu hình · khoá API đã có · đi qua gateway Antigravity');
  });

  it('AI chưa dùng được: chọn cứng thiếu khoá, hoặc chưa có khoá nào', async () => {
    stub({ ai: { ...DATA.ai, selectedProvider: 'gemini', providerInUse: null, providerOrder: [], model: null, keyConfigured: false, available: false } });
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toContain('Chưa dùng được');
    expect(r.container.textContent).toContain('Đã chọn gemini nhưng chưa đủ khoá nên không có AI trả lời.');
    r.unmount();
    mounted = [];

    stub({ ai: { ...DATA.ai, selectedProvider: null, providerInUse: null, providerOrder: [], model: null, keyConfigured: false, available: false } });
    const r2 = mount();
    await flush(10);
    expect(r2.container.textContent).toContain('Chưa có khoá AI nào nên không có AI trả lời.');
  });

  it('công tắc AI tắt: báo Đang tắt, không nói đang dùng provider', async () => {
    stub({ ai: { ...DATA.ai, enabled: false, available: false } });
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toContain('Công tắc AI tư vấn đang tắt: Mini App ẩn lối vào AI.');
    expect(r.container.textContent).not.toContain('Đang dùng claude');
  });

  it('ba nút dẫn tới đúng tab: Mã giảm giá, Combo, Kiểm tra sản phẩm', async () => {
    stub();
    const r = mount();
    await flush(10);
    onOpen.mockClear();
    click(byText(r.container, 'button', 'Mở Mã giảm giá')!);
    click(byText(r.container, 'button', 'Mở Combo')!);
    click(byText(r.container, 'button', 'Mở Kiểm tra sản phẩm')!);
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['coupons', 'bundles', 'catalogQuality']);
    for (const b of Array.from(r.container.querySelectorAll('button'))) expect(b.className).toMatch(/min-h-\[44px\]/);
  });

  it('đang tải: khung xương có aria-busy, chưa có trạng thái', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    const m = mockFetch({ '/admin/campaign-readiness': { body: DATA } });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      await gate;
      return m.fn(url, init);
    });
    const r = mount();
    await flush(2);
    expect(r.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(r.container.textContent).not.toContain('Đang bật');
    release();
    await flush(10);
    expect(r.container.textContent).toContain('Combo Tết An Khang');
  });

  it('lỗi: báo lỗi kèm Thử lại, thử lại thành công thì hiện trạng thái; không dựng nút dẫn tab khi lỗi', async () => {
    let fail = true;
    const m = mockFetch({ '/admin/campaign-readiness': () => (fail ? { status: 500, body: { message: 'x' } } : { body: DATA }) });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    const alert = r.container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Không tải được trạng thái chiến dịch');
    expect(byText(r.container, 'button', 'Mở Mã giảm giá')).toBeNull();
    fail = false;
    click(byText(alert, 'button', 'Thử lại')!);
    await flush(10);
    expect(r.container.querySelector('[role="alert"]')).toBeNull();
    expect(r.container.textContent).toContain('TUBU1212');
    expect(m.calls).toHaveLength(2);
  });
});
