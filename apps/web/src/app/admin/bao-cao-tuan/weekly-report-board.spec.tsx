// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { WeeklyGrowthDTO } from '@tubutree/shared-types';
import { WeeklyReportBoard } from './weekly-report-board';
import { rangeLabel, weeklySummary } from './weekly-summary';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { unnamedControls } from '@/test-utils/a11y';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const DATA: WeeklyGrowthDTO = {
  generatedAt: '2027-01-04T03:05:00.000Z',
  week: { from: '2026-12-28', to: '2027-01-03' },
  previousWeek: { from: '2026-12-21', to: '2026-12-27' },
  minSessions: 30,
  metrics: [
    { key: 'sessions', current: 1250, previous: 1000, changePct: 25 },
    { key: 'product_viewed', current: 500, previous: 625, changePct: -20 },
    { key: 'add_or_buy', current: 40, previous: 40, changePct: 0 },
    { key: 'checkout_started', current: 20, previous: 0, changePct: null },
    { key: 'orders', current: 12, previous: 10, changePct: 20 },
    { key: 'repeat_orders', current: 3, previous: 2, changePct: 50 },
  ],
  pendingOrders: 4,
  sources: [
    { key: 'google', sessions: 700, previousSessions: 500, orderSessions: 7, orderRatePct: 1 },
    { key: 'zalo_oa', sessions: 12, previousSessions: 0, orderSessions: 1, orderRatePct: null },
  ],
  unknownSourceSessions: 300,
  worstDrop: { from: 'product_viewed', to: 'add_or_buy', entered: 500, lost: 460, lostPct: 92 },
  articles: [{ id: 'a1', title: 'Giặt đồ sơ sinh', productTaps: 33, orders: 2 }],
  zeroResults: [
    { term: 'nước rửa chén quế', count: 9, people: 4 },
    { term: 'nguyễn thị lan 12 ngõ 34', count: 5, people: 1 },
  ],
  cancelReasons: [
    { key: 'OUT_OF_STOCK', orders: 3 },
    { key: 'CHANGED_MIND', orders: 1 },
    { key: 'UNKNOWN', orders: 1 },
  ],
};

const EMPTY: WeeklyGrowthDTO = {
  ...DATA,
  metrics: DATA.metrics.map((m) => ({ ...m, current: 0, previous: 0, changePct: null })),
  pendingOrders: 0,
  sources: [],
  unknownSourceSessions: 0,
  worstDrop: null,
  articles: [],
  zeroResults: [],
  cancelReasons: [],
};

const mount = async (body: unknown = DATA, status = 200) => {
  const api = mockFetch({ '/admin/growth/weekly': { status, body } });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<WeeklyReportBoard />);
  mounted.push(r);
  await flush();
  return r.container;
};
const button = (c: HTMLElement, text: string) => [...c.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;

describe('weeklySummary', () => {
  it('đủ số chính, nguồn, bước rơi, bài, cụm tìm; ghi rõ đơn chưa thu tiền', () => {
    expect(weeklySummary(DATA)).toBe(
      [
        'Tubu Tree tuần 28/12/2026 – 03/01/2027 (so với 21/12 – 27/12/2026)',
        'Phiên: 1.250 (+25%)',
        'Xem sản phẩm: 500 (-20%)',
        'Thêm giỏ: 40 (0%)',
        'Bắt đầu thanh toán: 20 (tuần trước 0)',
        'Đơn đã thu tiền: 12 (+20%), còn 4 đơn chưa thu tiền',
        'Đơn của khách mua lại: 3 (+50%)',
        '',
        'Rơi nhiều nhất: Xem trang sản phẩm → Bấm Thêm vào giỏ hoặc Mua ngay, mất 460 trên 500 phiên (92%)',
        '',
        'Nguồn: Google 700 phiên, Zalo OA 12 phiên, không rõ nguồn 300 phiên',
        'Bài được bấm sản phẩm nhiều: Giặt đồ sơ sinh (33 lượt, 2 đơn)',
        'Tìm không ra: nước rửa chén quế (9)',
        'Đơn huỷ: Hết hàng (3), Đổi ý, không muốn mua nữa (1), Không rõ (1)',
      ].join('\n'),
    );
  });

  it('dưới 30 phiên: ghi chưa đủ dữ liệu, không có dấu phần trăm nào', () => {
    const text = weeklySummary(EMPTY);
    expect(text).toContain('Chưa đủ dữ liệu');
    expect(text).not.toContain('%');
  });

  it('cụm chỉ một người tìm có thể là tên hoặc địa chỉ khách: không vào bản chép', () => {
    expect(weeklySummary(DATA)).not.toContain('nguyễn thị lan');
    expect(weeklySummary({ ...DATA, zeroResults: DATA.zeroResults.slice(1) })).not.toContain('Tìm không ra');
  });

  it('chỉ tuần trước thiếu phiên: nói rõ là không so với tuần trước, vì bước rơi của tuần này vẫn có phần trăm', () => {
    const d = { ...DATA, metrics: DATA.metrics.map((m) => (m.key === 'sessions' ? { ...m, previous: 10, changePct: null } : { ...m, changePct: null })) };
    const text = weeklySummary(d);
    expect(text).toContain('Chưa đủ dữ liệu để so phần trăm với tuần trước (dưới 30 phiên một tuần)');
    expect(text).toContain('(92%)');
  });

  it('khoảng ngày trong cùng năm chỉ ghi năm một lần', () => {
    expect(rangeLabel({ from: '2026-12-14', to: '2026-12-20' })).toBe('14/12 – 20/12/2026');
  });
});

describe('WeeklyReportBoard', () => {
  it('sáu số so tuần trước, nguồn, bước rơi, bài, cụm tìm; nguồn ít phiên không có phần trăm', async () => {
    const c = await mount();
    const text = c.textContent ?? '';
    for (const s of ['1.250', '+25%', '-20%', 'tuần trước 0', 'Còn 4 đơn chưa thu tiền', 'mất 460 trên 500 phiên (92%)', 'Google', 'Giặt đồ sơ sinh', 'nước rửa chén quế']) {
      expect(text).toContain(s);
    }
    const rows = [...c.querySelectorAll('section[aria-label="Khách từ đâu tới"] li')].map((li) => li.textContent ?? '');
    expect(rows[0]).toContain('(1%)');
    expect(rows[1]).toContain('Zalo OA');
    expect(rows[1]).toContain('chưa đủ dữ liệu');
    expect(rows[1]).not.toContain('%');
    expect(unnamedControls(c)).toEqual([]);
  });

  it('đơn huỷ đếm theo lý do, đơn không có mã ghi "Không rõ"; API cũ chưa trả thì trang vẫn hiện, không có khối này', async () => {
    const c = await mount();
    const rows = [...c.querySelectorAll('section[aria-label="Đơn huỷ theo lý do"] li')].map((li) => li.textContent);
    expect(rows).toEqual(['Hết hàng3 đơn', 'Đổi ý, không muốn mua nữa1 đơn', 'Không rõ1 đơn']);
    const older = await mount({ ...DATA, cancelReasons: undefined });
    expect(older.querySelector('section[aria-label="Đơn huỷ theo lý do"]')).toBeNull();
    expect(older.textContent).toContain('Khách tìm không ra');
  });

  it('nút chép đưa đúng bản tóm tắt vào clipboard và báo đã chép', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...window.navigator, clipboard: { writeText } });
    const c = await mount();
    click(button(c, 'Chép tóm tắt'));
    await flush();
    expect(writeText).toHaveBeenCalledWith(weeklySummary(DATA));
    expect(button(c, 'Đã chép')).toBeTruthy();
  });

  it('rời trang khi nút còn "Đã chép": hẹn giờ 2 giây được huỷ', async () => {
    vi.stubGlobal('navigator', { ...window.navigator, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const c = await mount();
    const set = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    click(button(c, 'Chép tóm tắt'));
    await flush();
    const at = set.mock.calls.findIndex((call) => call[1] === 2000);
    expect(at).toBeGreaterThanOrEqual(0);
    mounted.pop()!.unmount();
    expect(clear).toHaveBeenCalledWith(set.mock.results[at]!.value);
    set.mockRestore();
    clear.mockRestore();
  });

  it('trình duyệt chặn chép: không báo đã chép, hiện đoạn chữ để chép tay', async () => {
    vi.stubGlobal('navigator', { ...window.navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('chặn')) } });
    const c = await mount();
    click(button(c, 'Chép tóm tắt'));
    await flush();
    expect(c.textContent).not.toContain('Đã chép');
    expect(c.querySelector('pre')?.textContent).toBe(weeklySummary(DATA));
  });

  it('tuần trống: báo chưa đủ dữ liệu, không phần trăm nào trong số liệu', async () => {
    const c = await mount(EMPTY);
    expect(c.textContent).toContain('chưa đủ dữ liệu');
    expect(c.textContent).not.toContain('%');
  });

  it('số 0 cả hai tuần và khối trống gộp thành hai câu, không dựng thẻ rỗng; số 0 không bị nói là chưa có số', async () => {
    const c = await mount(EMPTY);
    expect(c.querySelectorAll('section')).toHaveLength(0);
    expect([...c.querySelectorAll('[data-weekly-empty] p')].map((p) => p.textContent)).toEqual([
      'Bằng 0 cả hai tuần: Phiên, Xem sản phẩm, Thêm giỏ, Bắt đầu thanh toán, Đơn đã thu tiền, Đơn của khách mua lại.',
      'Tuần này không có: bước rơi đủ dữ liệu để so, nguồn khách, lượt bấm sản phẩm từ bài viết, cụm tìm không ra, đơn bị huỷ.',
    ]);
    const full = await mount();
    expect(full.querySelector('[data-weekly-empty]')).toBeNull();
    expect(full.querySelectorAll('section')).toHaveLength(5);
  });

  it('chưa có đơn đã thu tiền nhưng còn đơn chờ thu: ô đơn vẫn hiện', async () => {
    const c = await mount({ ...EMPTY, pendingOrders: 2 });
    expect(c.textContent).toContain('Còn 2 đơn chưa thu tiền');
    expect(c.querySelector('[data-weekly-empty]')!.textContent).not.toContain('Đơn đã thu tiền');
  });

  it('API lỗi: báo lỗi có nút Thử lại', async () => {
    const c = await mount({ message: 'x' }, 500);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Thử lại');
  });
});
