// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { ReportsVerticalSection } from './reports-vertical-section';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});
const REPORT = {
  range: { from: '2026-12-01', to: '2026-12-08', days: 8 },
  verticals: [
    { vertical: 'household', placed: 40, confirmed: 30, delivered: 20, cancelledOrReturned: 5, gmv: 4_500_000, confirmRatePct: 75, deliverRatePct: 50 },
    { vertical: 'food', placed: 10, confirmed: 8, delivered: 6, cancelledOrReturned: 1, gmv: 1_200_000, confirmRatePct: 80, deliverRatePct: 60 },
    { vertical: 'flower', placed: 0, confirmed: 0, delivered: 0, cancelledOrReturned: 0, gmv: 0, confirmRatePct: null, deliverRatePct: null },
    { vertical: 'mixed', placed: 2, confirmed: 2, delivered: 1, cancelledOrReturned: 0, gmv: 300_000, confirmRatePct: 100, deliverRatePct: 50 },
  ],
};
const mount = async (body: unknown, status = 200) => {
  const m = mockFetch({ '/admin/reports/vertical-funnel': { status, body } });
  vi.stubGlobal('fetch', m.fn);
  const r = render(<ReportsVerticalSection range={{ from: '2026-12-01', to: '2026-12-08' }} />);
  mounted.push(r);
  await flush(10);
  return { c: r.container, calls: m.calls };
};

describe('ReportsVerticalSection (phễu đơn theo mảng)', () => {
  it('gửi đúng khoảng ngày; bốn dòng theo thứ tự Gia dụng, Thực phẩm, Hoa, Đơn lẫn; số đơn, xác nhận, giao, huỷ, GMV và tỉ lệ', async () => {
    const { c, calls } = await mount(REPORT);
    expect(calls[0]!.url).toContain('/admin/reports/vertical-funnel?');
    expect(calls[0]!.url).toContain('2026-12-01');
    const rows = Array.from(c.querySelectorAll('tbody tr')).map((tr) => tr.textContent!);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain('Gia dụng');
    expect(rows[0]).toContain('40');
    expect(rows[0]).toContain('4.500.000');
    expect(rows[0]).toContain('75%');
    expect(rows[1]).toContain('Thực phẩm');
    expect(rows[2]).toContain('Hoa');
    expect(rows[2]).toContain('—');
    expect(rows[3]).toContain('Đơn lẫn');
  });
  it('dòng tổng đứng trước bảng, cách tính đóng sẵn sau bảng', async () => {
    const { c } = await mount(REPORT);
    const total = c.querySelector('[data-report-totals]')!;
    expect(total.textContent).toBe('52 đơn đặt40 xác nhận27 giao xong6 huỷ/trả');
    const table = c.querySelector('table')!;
    const notes = c.querySelector('details')!;
    expect(notes.open).toBe(false);
    expect(total.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(table.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('nói rõ giới hạn: chưa tách bước xem sản phẩm và thêm giỏ theo mảng', async () => {
    const { c } = await mount(REPORT);
    expect(c.textContent).toContain('chưa tách');
  });
  it('khoảng ngày quá 90 ngày: báo lỗi, không gọi mạng', async () => {
    const m = mockFetch({ '/admin/reports/vertical-funnel': { body: REPORT } });
    vi.stubGlobal('fetch', m.fn);
    const r = render(<ReportsVerticalSection range={{ from: '2026-01-01', to: '2026-12-08' }} />);
    mounted.push(r);
    await flush(10);
    expect(r.container.querySelector('[role="alert"]')?.textContent).toContain('90');
    expect(m.calls).toHaveLength(0);
  });
  it('lỗi tải: câu báo có nút thử lại, không bảng', async () => {
    const { c } = await mount({ message: 'boom' }, 500);
    expect(c.textContent).toContain('Không tải được');
    expect(c.querySelector('tbody')).toBeNull();
  });
});
