// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { ReportsTab, reportSectionsFor } from './reports-tab';
import { click, flush, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  getRevenueReport: vi.fn(),
  getSourceReport: vi.fn(),
  getVerticalFunnel: vi.fn(),
  downloadOrderItemsCsv: vi.fn(),
  downloadOrdersCsv: vi.fn(),
  downloadPitCsv: vi.fn(),
  downloadPayoutsCsv: vi.fn(),
  downloadRefundsCsv: vi.fn(),
  downloadPaymentDiscountsCsv: vi.fn(),
  downloadAccountingCsv: vi.fn(),
  downloadCtvLinksCsv: vi.fn(),
}));
vi.mock('@/lib/admin-reports-client', async (orig) => ({ ...(await orig<typeof import('@/lib/admin-reports-client')>()), getRevenueReport: mocks.getRevenueReport, getSourceReport: mocks.getSourceReport, getVerticalFunnel: mocks.getVerticalFunnel, downloadOrderItemsCsv: mocks.downloadOrderItemsCsv, downloadPitCsv: mocks.downloadPitCsv, downloadPayoutsCsv: mocks.downloadPayoutsCsv, downloadRefundsCsv: mocks.downloadRefundsCsv, downloadPaymentDiscountsCsv: mocks.downloadPaymentDiscountsCsv, downloadAccountingCsv: mocks.downloadAccountingCsv, downloadCtvLinksCsv: mocks.downloadCtvLinksCsv }));
vi.mock('@/lib/admin-client', async (orig) => ({ ...(await orig<typeof import('@/lib/admin-client')>()), downloadOrdersCsv: mocks.downloadOrdersCsv }));

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};

const pick = (c: HTMLElement, key: string) => selectValue(c.querySelector<HTMLSelectElement>('select[aria-label="Kỳ xem"]')!, key);
const filters = (c: HTMLElement) => c.querySelectorAll<HTMLSelectElement>('select:not([aria-label="Kỳ xem"])');
/** Tab "Nguồn khách" nằm sau dấu #. */
const openSources = () => window.history.replaceState(null, '', '/admin?tab=reports#nguon-khach');

const cell = (over: Record<string, unknown>) => ({ orders: 0, cancelled: 0, paidOrders: 0, gross: 0, partialRefund: 0, revenue: 0, gmv: 0, ...over });
const REPORT = {
  range: { from: '2026-09-19', to: '2026-10-18', days: 30 },
  basis: 'ngày đặt đơn, giờ Việt Nam',
  totals: { ...cell({ orders: 6, cancelled: 1, paidOrders: 4, gross: 480_000, partialRefund: 30_000, revenue: 450_000, gmv: 500_000 }), newUsers: 9 },
  byDay: [
    { ...cell({ orders: 4, revenue: 300_000 }), day: '2026-10-17', channel: 'checkout', label: 'Giỏ hàng' },
    { ...cell({ orders: 2, revenue: 150_000 }), day: '2026-10-18', channel: 'storefront', label: 'Gian hàng (khách tự mua)' },
  ],
  byChannel: [
    { ...cell({ revenue: 300_000 }), key: 'checkout', label: 'Giỏ hàng' },
    { ...cell({ revenue: 150_000 }), key: 'storefront', label: 'Gian hàng (khách tự mua)' },
  ],
  byPlatform: [],
};

const SOURCES = {
  range: { from: '2026-09-19', to: '2026-10-18', days: 30 },
  windowDays: 30,
  rows: [
    { week: '2026-10-12', source: 'shopee', label: 'Shopee', newUsers: 20, firstOrderUsers: 5, secondOrderUsers: 0, revenue: 500_000, firstWindowClosed: false, secondWindowClosed: false },
    { week: '2026-09-21', source: 'card-2610', label: 'Thẻ hộp hàng 2610', newUsers: 10, firstOrderUsers: 4, secondOrderUsers: 1, revenue: 400_000, firstWindowClosed: true, secondWindowClosed: false },
  ],
  bySource: [
    { source: 'shopee', label: 'Shopee', newUsers: 20, firstOrderUsers: 5, secondOrderUsers: 0, revenue: 500_000 },
    { source: 'card-2610', label: 'Thẻ hộp hàng 2610', newUsers: 10, firstOrderUsers: 4, secondOrderUsers: 1, revenue: 400_000 },
  ],
  totals: { newUsers: 30, firstOrderUsers: 9, secondOrderUsers: 1, revenue: 900_000 },
};

beforeEach(() => {
  window.history.replaceState(null, '', '/admin?tab=reports');
  mocks.getSourceReport.mockResolvedValue(SOURCES);
  mocks.getVerticalFunnel.mockResolvedValue({ range: { from: '2026-09-19', to: '2026-10-18', days: 30 }, verticals: [] });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-17T20:00:00Z'));
  mocks.getRevenueReport.mockResolvedValue(REPORT);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('ReportsTab (D1-04: báo cáo theo khoảng ngày)', () => {
  it('mặc định 30 ngày gần nhất theo giờ VN và gọi API với đúng khoảng đó', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    pick(container, 'custom');
    const from = container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]')!;
    const to = container.querySelector<HTMLInputElement>('input[aria-label="Đến ngày"]')!;
    expect([from.value, to.value]).toEqual(['19/09/2026', '18/10/2026']);
    expect(mocks.getRevenueReport).toHaveBeenCalledWith({ from: '2026-09-19', to: '2026-10-18' });
  });

  it('KPI và bảng ngày × kênh, cộng cuối bảng bằng tổng KPI', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    expect(container.querySelector('[data-kpi="Doanh thu (đã thu)"]')?.textContent).toContain('450.000');
    expect(container.querySelector('[data-kpi="Đơn huỷ / trả"]')?.textContent).toContain('1');
    expect(container.querySelector('[data-kpi="Khách mới"]')?.textContent).toContain('9');
    const rows = Array.from(container.querySelectorAll('tr[data-day]'));
    expect(rows.map((r) => r.getAttribute('data-day'))).toEqual(['2026-10-18', '2026-10-17']);
    expect(container.querySelector('tr[data-total]')?.textContent).toContain('450.000');
    expect(container.querySelector('thead')?.textContent).toContain('Gian hàng (khách tự mua)');
  });

  it('đổi khoảng ngày thì tải lại; khoảng quá 366 ngày báo lỗi và không gọi API', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    pick(container, 'custom');
    const from = container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]')!;
    typeInto(from, '01102026');
    await flush();
    expect(mocks.getRevenueReport).toHaveBeenLastCalledWith({ from: '2026-10-01', to: '2026-10-18' });
    mocks.getRevenueReport.mockClear();
    typeInto(from, '01012024');
    await flush();
    expect(container.textContent).toContain('tối đa 366 ngày');
    expect(mocks.getRevenueReport).not.toHaveBeenCalled();
  });

  it('W13: Từ ngày sau Đến ngày hoặc thiếu ngày thì báo đúng một câu ở đầu tab, không báo lặp ở từng phần hay ở từng ô ngày, và không gọi API', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    mocks.getRevenueReport.mockClear();
    mocks.getSourceReport.mockClear();
    pick(container, 'custom');
    const from = container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]')!;
    const to = container.querySelector<HTMLInputElement>('input[aria-label="Đến ngày"]')!;
    const alerts = () => [...container.querySelectorAll('[role="alert"]')].filter((a) => !a.closest('[hidden]')).map((a) => a.textContent?.trim());
    typeInto(from, '20102026');
    typeInto(to, '18102026');
    await flush();
    expect(alerts()).toEqual(['Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.']);
    expect(container.querySelector('[data-kpi]:not([hidden] *)')).toBeNull();
    expect(mocks.getRevenueReport).not.toHaveBeenCalled();
    expect(mocks.getSourceReport).not.toHaveBeenCalled();
    typeInto(to, '');
    await flush();
    expect(alerts()).toEqual(['Chọn đủ ngày bắt đầu và ngày kết thúc.']);
    typeInto(to, '25102026');
    await flush();
    expect(alerts()).toEqual([]);
    expect(mocks.getRevenueReport).toHaveBeenLastCalledWith({ from: '2026-10-20', to: '2026-10-25' });
  });

  it('W13: làm khoảng ngày sai rồi sửa lại thì bộ lọc ở phần Tài chính còn giữ nguyên', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    selectValue(filters(container)[0]!, 'PAID');
    selectValue(filters(container)[1]!, 'OPEN');
    pick(container, 'custom');
    const to = container.querySelector<HTMLInputElement>('input[aria-label="Đến ngày"]')!;
    typeInto(to, '01092026');
    await flush();
    typeInto(to, '18102026');
    await flush();
    expect([filters(container)[0]!.value, filters(container)[1]!.value]).toEqual(['PAID', 'OPEN']);
  });

  it('chọn nhanh 7 ngày', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    pick(container, '7');
    await flush();
    expect(mocks.getRevenueReport).toHaveBeenLastCalledWith({ from: '2026-10-12', to: '2026-10-18' });
  });

  it('xuất CSV đơn và CSV dòng hàng theo khoảng ngày đang chọn; lỗi hiện thông báo', async () => {
    mocks.downloadOrdersCsv.mockResolvedValue({ filename: 'don-hang.csv', bytes: 10 });
    mocks.downloadOrderItemsCsv.mockRejectedValue(new Error('Hết phiên'));
    const { container } = mount(<ReportsTab />);
    await flush();
    const btn = (t: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === t)!;
    click(btn('Xuất CSV đơn hàng'));
    await flush();
    expect(mocks.downloadOrdersCsv).toHaveBeenCalledWith({ from: '2026-09-19', to: '2026-10-18' });
    expect(container.textContent).toContain('Đã tải don-hang.csv');
    click(btn('Xuất CSV theo dòng hàng'));
    await flush();
    expect(mocks.downloadOrderItemsCsv).toHaveBeenCalledWith({ from: '2026-09-19', to: '2026-10-18' });
    expect(container.textContent).toContain('Hết phiên');
  });

  it('không có đơn trong khoảng: nói rõ thay vì bảng trống', async () => {
    mocks.getRevenueReport.mockResolvedValue({ ...REPORT, byDay: [], byChannel: [], totals: { ...REPORT.totals, orders: 0, revenue: 0 } });
    const { container } = mount(<ReportsTab />);
    await flush();
    expect(container.textContent).toContain('Không có đơn nào trong khoảng ngày này');
  });

  it('chuyển sang "Khách mới theo đợt thẻ": gọi báo cáo theo chiến dịch, cột đổi tên', async () => {
    openSources();
    const { container } = mount(<ReportsTab sections={['sources']} />);
    await flush();
    const chip = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Khách mới theo đợt thẻ')!;
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    click(chip);
    await flush();
    expect(mocks.getSourceReport).toHaveBeenLastCalledWith({ from: '2026-09-19', to: '2026-10-18' }, 'campaign');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('Chiến dịch');
  });

  it('bảng nguồn × tuần: khách mới, đơn đầu, đơn 2, doanh thu; tuần chưa đóng kỳ ghi "đang tăng"', async () => {
    openSources();
    const { container } = mount(<ReportsTab />);
    await flush();
    expect(mocks.getSourceReport).toHaveBeenCalledWith({ from: '2026-09-19', to: '2026-10-18' }, 'source');
    const total = container.querySelector('tr[data-source-total]')?.textContent ?? '';
    expect(total).toContain('30');
    expect(total).toContain('900.000');
    const shopee = container.querySelector('tr[data-source-row="2026-10-12|shopee"]')?.textContent ?? '';
    expect(shopee).toContain('Tuần 12/10/2026');
    expect(shopee).toContain('Shopee');
    expect(shopee).toContain('5 (25%)');
    expect(shopee).toContain('đang tăng');
    const card = container.querySelector('tr[data-source-row="2026-09-21|card-2610"]')?.textContent ?? '';
    expect(card).toContain('4 (40%)');
    expect(card).toContain('1 (25% của có đơn đầu)');
    expect(container.querySelector('tr[data-source-row="2026-09-21|card-2610"]')?.querySelectorAll('td')[4]?.textContent).toContain('đang tăng');
    expect(container.querySelector('tr[data-source-row="2026-09-21|card-2610"]')?.querySelectorAll('td')[3]?.textContent).not.toContain('đang tăng');
  });

  it('chưa có khách nào lên đơn đầu: ô đơn 2 chỉ ghi số, không ghi "(— của có đơn đầu)" vì không có gốc để chia', async () => {
    openSources();
    const empty = { week: '2026-10-12', source: 'unknown', label: 'Không rõ', newUsers: 2, firstOrderUsers: 0, secondOrderUsers: 0, revenue: 0, firstWindowClosed: true, secondWindowClosed: true };
    mocks.getSourceReport.mockResolvedValue({ ...SOURCES, rows: [empty], bySource: [{ source: 'unknown', label: 'Không rõ', newUsers: 2, firstOrderUsers: 0, secondOrderUsers: 0, revenue: 0 }] });
    const { container } = mount(<ReportsTab />);
    await flush();
    const row = container.querySelector('tr[data-source-row="2026-10-12|unknown"]')!;
    const cells = Array.from(row.querySelectorAll('td')).map((td) => td.textContent?.replace(/\s+/g, ' ').trim());
    expect(cells[3]).toBe('0 (0%)');
    expect(cells[4]).toBe('0');
    expect(container.textContent).not.toContain('(—');
  });

  it('chữ "Từ ngày" và "Đến ngày" xếp cùng hàng với ô ngày, có khoảng cách và căn giữa', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    pick(container, 'custom');
    for (const name of ['Từ ngày', 'Đến ngày']) {
      const input = container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
      const label = input.closest('label')!;
      expect(label.className).toMatch(/\bflex\b/);
      expect(label.className).toMatch(/\bitems-center\b/);
      expect(label.className).toMatch(/\bgap-/);
      expect(input.className).not.toMatch(/\bmt-1\b/);
    }
  });

  it('khoảng quá 180 ngày: báo cáo nguồn báo lỗi và không gọi API (báo cáo doanh thu vẫn chạy tới 366 ngày)', async () => {
    openSources();
    const { container } = mount(<ReportsTab />);
    await flush();
    mocks.getSourceReport.mockClear();
    pick(container, 'custom');
    typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]'), '01012026');
    await flush();
    expect(container.textContent).toContain('tối đa 180 ngày');
    expect(mocks.getSourceReport).not.toHaveBeenCalled();
    click([...container.querySelectorAll('[role="tab"]')].find((b) => b.textContent === 'Doanh thu')!);
    await flush();
    expect(mocks.getRevenueReport).toHaveBeenLastCalledWith({ from: '2026-01-01', to: '2026-10-18' });
  });

  it('không có khách mới: nói rõ', async () => {
    openSources();
    mocks.getSourceReport.mockResolvedValue({ ...SOURCES, rows: [], bySource: [], totals: { newUsers: 0, firstOrderUsers: 0, secondOrderUsers: 0, revenue: 0 } });
    const { container } = mount(<ReportsTab />);
    await flush();
    expect(container.textContent).toContain('Không có khách mới nào trong khoảng ngày này');
  });

  it('chọn nhanh "Hôm nay" và "Hôm qua" theo ngày giờ VN (E-56)', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    pick(container, 'today');
    await flush();
    expect(mocks.getRevenueReport).toHaveBeenLastCalledWith({ from: '2026-10-18', to: '2026-10-18' });
    pick(container, 'yesterday');
    await flush();
    expect(mocks.getRevenueReport).toHaveBeenLastCalledWith({ from: '2026-10-17', to: '2026-10-17' });
  });

  it('mở từ số "Đã thu" của trang Hôm nay: initialPreset=today gọi báo cáo đúng ngày hôm nay ngay lần đầu', async () => {
    mount(<ReportsTab initialPreset="today" />);
    await flush();
    expect(mocks.getRevenueReport).toHaveBeenCalledTimes(1);
    expect(mocks.getRevenueReport).toHaveBeenCalledWith({ from: '2026-10-18', to: '2026-10-18' });
  });

  it('chọn nhanh "Tháng trước" cho kỳ kê khai thuế', async () => {
    const { container } = mount(<ReportsTab />);
    await flush();
    pick(container, 'lastMonth');
    await flush();
    expect(mocks.getRevenueReport).toHaveBeenLastCalledWith({ from: '2026-09-01', to: '2026-09-30' });
  });

  describe('xuất file cho kế toán (D1-14)', () => {
    const btn = (container: HTMLElement, t: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === t)!;

    it('mỗi nút gọi đúng file với khoảng ngày đang chọn và bộ lọc trạng thái', async () => {
      mocks.downloadPitCsv.mockResolvedValue({ filename: 'thue.csv', bytes: 1 });
      mocks.downloadPayoutsCsv.mockResolvedValue({ filename: 'rut.csv', bytes: 1 });
      mocks.downloadRefundsCsv.mockResolvedValue({ filename: 'hoan.csv', bytes: 1 });
      const { container } = mount(<ReportsTab />);
      await flush();
      const range = { from: '2026-09-19', to: '2026-10-18' };
      click(btn(container, 'Xuất CSV thuế TNCN'));
      await flush();
      expect(mocks.downloadPitCsv).toHaveBeenCalledWith(range);
      expect(container.textContent).toContain('Đã tải thue.csv');

      click(btn(container, 'Xuất CSV lệnh chuyển hoa hồng'));
      await flush();
      expect(mocks.downloadPayoutsCsv).toHaveBeenLastCalledWith(range, undefined);
      const selects = filters(container);
      selectValue(selects[0]!, 'PAID');
      click(btn(container, 'Xuất CSV lệnh chuyển hoa hồng'));
      await flush();
      expect(mocks.downloadPayoutsCsv).toHaveBeenLastCalledWith(range, 'PAID');

      selectValue(selects[1]!, 'OPEN');
      click(btn(container, 'Xuất CSV hoàn tiền'));
      await flush();
      expect(mocks.downloadRefundsCsv).toHaveBeenCalledWith(range, 'OPEN');
    });

    it('nút chiết khấu thanh toán (TK 635) gọi file riêng với khoảng ngày đang chọn, tách khỏi file hoàn tiền', async () => {
      mocks.downloadPaymentDiscountsCsv.mockResolvedValue({ filename: 'ck-tt.csv', bytes: 1 });
      const { container } = mount(<ReportsTab />);
      await flush();
      expect(container.textContent).toContain('Chiết khấu thanh toán (TK 635)');
      expect(container.textContent).toContain('Nợ TK 635 Chi phí tài chính, Có TK 131');
      click(btn(container, 'Xuất CSV chiết khấu thanh toán'));
      await flush();
      expect(mocks.downloadPaymentDiscountsCsv).toHaveBeenCalledWith({ from: '2026-09-19', to: '2026-10-18' });
      expect(mocks.downloadRefundsCsv).not.toHaveBeenCalled();
      expect(container.textContent).toContain('Đã tải ck-tt.csv');
    });

    it('nút đối soát kế toán tải file theo đơn với khoảng ngày đang chọn; khoảng ngày sai thì khoá nút', async () => {
      mocks.downloadAccountingCsv.mockResolvedValue({ filename: 'doi-soat-ke-toan.csv', bytes: 1 });
      const { container } = mount(<ReportsTab />);
      await flush();
      expect(container.textContent).toContain('Đối soát doanh thu và hoàn tiền');
      expect(container.textContent).toContain('Không có SĐT hay tên khách.');
      click(btn(container, 'Xuất CSV đối soát kế toán'));
      await flush();
      expect(mocks.downloadAccountingCsv).toHaveBeenCalledWith({ from: '2026-09-19', to: '2026-10-18' });
      expect(container.textContent).toContain('Đã tải doi-soat-ke-toan.csv');
      pick(container, 'custom');
      typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]'), '01012024');
      await flush();
      expect(btn(container, 'Xuất CSV đối soát kế toán').disabled).toBe(true);
    });

    it('hoa hồng CTV theo link: một bấm tải file lũy kế, không gửi khoảng ngày; khoảng ngày sai không khoá nút này', async () => {
      mocks.downloadCtvLinksCsv.mockResolvedValue({ filename: 'hoa-hong-ctv-theo-link-2026-10-18.csv', bytes: 1 });
      const { container } = mount(<ReportsTab />);
      await flush();
      expect(container.textContent).toContain('Hoa hồng CTV theo link');
      expect(container.textContent).toContain('không theo khoảng ngày ở trên');
      click(btn(container, 'Xuất CSV hoa hồng theo link'));
      await flush();
      expect(mocks.downloadCtvLinksCsv).toHaveBeenCalledTimes(1);
      expect(mocks.downloadCtvLinksCsv.mock.calls[0]).toEqual([]);
      expect(container.textContent).toContain('Đã tải hoa-hong-ctv-theo-link-2026-10-18.csv');
      pick(container, 'custom');
      typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]'), '01012024');
      await flush();
      expect(btn(container, 'Xuất CSV thuế TNCN').disabled).toBe(true);
      expect(btn(container, 'Xuất CSV hoa hồng theo link').disabled).toBe(false);
    });

    it('câu chỉ sang tab thuế dùng đúng tên mục trên thanh bên ("Hoa hồng") và tên tab ("Thuế")', async () => {
      const { container } = mount(<ReportsTab />);
      await flush();
      expect(container.textContent).toContain('mục Hoa hồng, tab Thuế');
      expect(container.textContent).not.toContain('Duyệt yêu cầu rút tiền');
    });

    it('lỗi tải (hết phiên, không đủ quyền) hiện thông báo; khoảng ngày sai thì khoá nút', async () => {
      mocks.downloadPitCsv.mockRejectedValue(new Error('Bạn không có quyền.'));
      const { container } = mount(<ReportsTab />);
      await flush();
      click(btn(container, 'Xuất CSV thuế TNCN'));
      await flush();
      expect(container.textContent).toContain('Bạn không có quyền.');
      pick(container, 'custom');
      typeInto(container.querySelector<HTMLInputElement>('input[aria-label="Từ ngày"]'), '01012024');
      await flush();
      expect(btn(container, 'Xuất CSV thuế TNCN').disabled).toBe(true);
      expect(btn(container, 'Xuất CSV hoàn tiền').disabled).toBe(true);
    });
  });
});

// D1-05: nhân viên chỉ thấy (và chỉ gọi API của) phần báo cáo thuộc nhóm việc của mình.
describe('ReportsTab — phần theo nhóm việc', () => {
  it('marketing (chỉ "sources"): bảng nguồn khách, không gọi báo cáo doanh thu, không có nút xuất file tài chính', async () => {
    openSources();
    const { container } = mount(<ReportsTab sections={['sources']} />);
    await flush();
    expect(mocks.getSourceReport).toHaveBeenCalled();
    expect(mocks.getRevenueReport).not.toHaveBeenCalled();
    const labels = Array.from(container.querySelectorAll('button')).map((b) => b.textContent ?? '');
    expect(labels.some((l) => l.includes('Xuất CSV'))).toBe(false);
  });

  it('kế toán ("revenue" + "finance"): doanh thu và file xuất, không gọi báo cáo nguồn', async () => {
    const { container } = mount(<ReportsTab sections={['revenue', 'finance']} />);
    await flush();
    expect(mocks.getRevenueReport).toHaveBeenCalled();
    expect(mocks.getSourceReport).not.toHaveBeenCalled();
    const labels = Array.from(container.querySelectorAll('button')).map((b) => b.textContent ?? '');
    expect(labels).toEqual(expect.arrayContaining(['Xuất CSV đơn hàng', 'Xuất CSV thuế TNCN']));
  });
});

describe('reportSectionsFor — khớp @AllowStaff của AdminReportsController', () => {
  it('ADMIN thấy hết; KE_TOAN doanh thu + file tài chính; MARKETING nguồn khách; CSKH/KHO không phần nào', () => {
    expect(reportSectionsFor(true, [])).toEqual(['revenue', 'sources', 'finance']);
    expect(reportSectionsFor(false, ['KE_TOAN'])).toEqual(['revenue', 'finance']);
    expect(reportSectionsFor(false, ['MARKETING'])).toEqual(['sources']);
    expect(reportSectionsFor(false, ['MARKETING', 'KE_TOAN'])).toEqual(['revenue', 'sources', 'finance']);
    expect(reportSectionsFor(false, ['CSKH', 'KHO'])).toEqual([]);
  });
});
