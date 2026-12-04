// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CampaignWatchBoard, paymentLine, PAYMENT_FAIL_WARN_PCT } from './campaign-watch-board';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { unlabeledFields, unnamedControls } from '@/test-utils/a11y';
import type { CampaignWatchReport } from '@/lib/admin-reports-client';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, amount: 0 }));
hourly[9] = { hour: 9, orders: 3, amount: 600_000 };
hourly[11] = { hour: 11, orders: 8, amount: 1_900_000 };

const ON: Extract<CampaignWatchReport, { enabled: true }> = {
  enabled: true,
  generatedAt: '2026-12-12T03:05:00.000Z', // 10:05 giờ VN
  hourly,
  hourlyTotal: { orders: 11, amount: 2_500_000 },
  peakHour: 11,
  paymentFailure: {
    lastHour: { attempts: 30, failed: 6, failedPct: 20 },
    today: { attempts: 5, failed: 1, failedPct: 20 },
    minSample: 10,
  },
  topProducts: [{ name: 'Nước rửa chén 1L', quantity: 40, orders: 25 }],
  lowStock: { threshold: 5, count: 7, outOfStock: 1, items: [{ sku: 'ND-1', productName: 'Nước lau sàn', variationName: '1L', stock: 0 }] },
  clientErrors: { windowMinutes: 5, total: 4, routes: [{ route: '/gio-hang', count: 3 }, { route: '(không rõ đường dẫn)', count: 1 }] },
  serverErrors: {
    windowMinutes: 5,
    since: '2026-12-12T02:00:00.000Z',
    partial: false,
    total: 4,
    byStatus: [{ status: 500, count: 3 }, { status: 503, count: 1 }],
    routes: [{ route: 'POST /api/orders', count: 4, statuses: [{ status: 500, count: 3 }, { status: 503, count: 1 }] }],
  },
};

const mount = async (body: unknown, status = 200) => {
  const api = mockFetch({ '/admin/dashboard/campaign-watch': { status, body } });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<CampaignWatchBoard />);
  mounted.push(r);
  await flush();
  return r.container;
};

describe('paymentLine', () => {
  const w = (attempts: number, failed: number, failedPct: number | null) => ({ attempts, failed, failedPct });
  it('không có lượt: nói chưa có, không tô đỏ', () => {
    expect(paymentLine(w(0, 0, null), 10)).toEqual({ text: 'chưa có lượt thanh toán cổng', high: false });
  });
  it('ít lượt hơn ngưỡng mẫu: chỉ nêu số đếm, không nêu % và không tô đỏ dù tỉ lệ cao', () => {
    const r = paymentLine(w(5, 3, 60), 10);
    expect(r.high).toBe(false);
    expect(r.text).toContain('3 lỗi / 5 đơn');
    expect(r.text).not.toContain('60%');
  });
  it(`đủ mẫu: nêu %, tô đỏ từ ${PAYMENT_FAIL_WARN_PCT}% trở lên`, () => {
    expect(paymentLine(w(30, 6, 20), 10)).toEqual({ text: '6 lỗi / 30 đơn (20%)', high: true });
    expect(paymentLine(w(100, 9, 9), 10)).toEqual({ text: '9 lỗi / 100 đơn (9%)', high: false });
    expect(paymentLine(w(100, 10, 10), 10).high).toBe(true);
  });
});

describe('CampaignWatchBoard', () => {
  it('cờ tắt: chỉ một câu hướng dẫn bật, không có số liệu', async () => {
    const c = await mount({ enabled: false });
    expect(c.textContent).toContain('chưa bật');
    expect(c.querySelector('[data-campaign-watch]')).toBeNull();
  });

  it('lỗi tải: báo lỗi, không sập', async () => {
    const c = await mount({ message: 'x' }, 500);
    expect(c.textContent).toContain('Không tải được số liệu theo dõi 12.12');
    expect(c.querySelector('[data-campaign-watch]')).toBeNull();
  });

  it('lỗi máy chủ 5xx: hiện tổng, mã, route; tổng tô đỏ', async () => {
    const c = await mount(ON);
    const sec = c.querySelector('section[aria-labelledby="cw-server-errors"]')!;
    expect(sec.textContent).toContain('Lỗi máy chủ (5xx) 5 phút qua');
    expect(sec.textContent).toContain('4 phản hồi lỗi (500×3 · 503×1)');
    expect(sec.textContent).toContain('POST /api/orders');
    expect(sec.querySelector('.text-danger-fg')?.textContent).toBe('4');
    expect(sec.textContent).not.toContain('chưa đủ');
  });

  it('lỗi máy chủ: mới khởi động thì nói mới đếm từ giờ nào', async () => {
    const c = await mount({ ...ON, serverErrors: { ...ON.serverErrors!, partial: true } });
    expect(c.textContent).toContain('Mới đếm từ 09:00 12/12/2026, chưa đủ 5 phút.');
  });

  it('lỗi máy chủ: không có lỗi thì báo không có', async () => {
    const c = await mount({ ...ON, serverErrors: { ...ON.serverErrors!, total: 0, byStatus: [], routes: [] } });
    expect(c.textContent).toContain('Không có phản hồi lỗi 5xx nào.');
  });

  it('API cũ không có serverErrors: không hiện mục, không sập', async () => {
    const { serverErrors: _omit, ...old } = ON;
    const c = await mount(old);
    expect(c.querySelector('section[aria-labelledby="cw-server-errors"]')).toBeNull();
    expect(c.querySelectorAll('section')).toHaveLength(5);
  });

  it('cờ bật: đủ 6 phần với số liệu đúng', async () => {
    const c = await mount(ON);
    const text = c.textContent ?? '';
    expect(c.querySelectorAll('section')).toHaveLength(6);
    expect(text).toContain('Cập nhật lúc 10:05 12/12/2026');
    expect(text).toContain('11 đơn');
    expect(text).toContain('cao điểm 11h');
    expect(text).toContain('1 giờ qua: 6 lỗi / 30 đơn (20%)');
    expect(text).toContain('Cả ngày: 1 lỗi / 5 đơn (ít lượt, chưa đủ để tính %)');
    expect(text).toContain('1. Nước rửa chén 1L');
    expect(text).toContain('7 phân loại còn từ 5 trở xuống');
    expect(text).toContain('hết hàng');
    expect(text).toContain('Lỗi khách gặp 5 phút qua');
    expect(text).toContain('/gio-hang');
  });

  it('thanh toán lỗi cao (đủ mẫu) tô đỏ; ít mẫu thì không', async () => {
    const c = await mount(ON);
    const lines = [...c.querySelectorAll('section[aria-labelledby="cw-pay"] p')];
    expect(lines[0]!.className).toContain('text-danger-fg');
    expect(lines[1]!.className).not.toContain('text-danger-fg');
  });

  it('lỗi khách gặp: nói rõ KHÔNG phải lỗi 5xx của máy chủ', async () => {
    const c = await mount(ON);
    expect(c.textContent).toContain('KHÔNG phải số lỗi 5xx của máy chủ');
  });

  it('trang chỉ đọc: không có nút hay ô nhập nào', async () => {
    const c = await mount(ON);
    expect(c.querySelectorAll('button, input, select, textarea')).toHaveLength(0);
    expect(unnamedControls(c)).toEqual([]);
    expect(unlabeledFields(c)).toEqual([]);
  });

  it('chỉ gọi đúng một điểm cuối bằng GET, không gửi gì lên', async () => {
    const api = mockFetch({ '/admin/dashboard/campaign-watch': { status: 200, body: ON } });
    const fn = vi.fn(api.fn);
    vi.stubGlobal('fetch', fn);
    const r = render(<CampaignWatchBoard />);
    mounted.push(r);
    await flush();
    const calls = fn.mock.calls as unknown as [RequestInfo | URL, RequestInit | undefined][];
    expect(calls.length).toBeGreaterThanOrEqual(1);
    for (const [url, init] of calls) {
      expect(String(url)).toContain('/admin/dashboard/campaign-watch');
      expect((init?.method ?? 'GET').toUpperCase()).toBe('GET');
    }
  });
});
