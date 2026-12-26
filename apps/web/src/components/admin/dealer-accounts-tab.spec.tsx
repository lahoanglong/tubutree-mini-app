// @vitest-environment jsdom
import { act } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { DealerAccountsTab } from './dealer-accounts-tab';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import type { DealerAccountRow, DealerAccountsPage, DealerTiersView } from '@/lib/dealer-accounts-client';

/** `<dl>` hợp lệ: con trực tiếp chỉ là `<div>` gói `dt`/`dd` (axe `definition-list`). */
const dlProblems = (root: ParentNode) =>
  [...root.querySelectorAll('dl')].flatMap((dl) =>
    [...dl.children]
      .filter((c) => !(c.tagName === 'DIV' && c.querySelector('dt') && c.querySelector('dd') && [...c.children].every((k) => k.tagName === 'DT' || k.tagName === 'DD')))
      .map((c) => c.outerHTML.slice(0, 90)),
  );

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const row = (over: Partial<DealerAccountRow> = {}): DealerAccountRow => ({
  userId: 'u1',
  fullName: 'Đại lý Hoa',
  phone: '0911222333',
  tier: { id: 'DEALER_2', name: 'Đại lý Cấp 2' },
  creditLimit: 5_000_000,
  debt: 4_000_000,
  overLimit: false,
  monthSales: 13_500_000,
  monthPending: 3_000_000,
  monthOrders: 5,
  ...over,
});
const ROWS = [
  row({ userId: 'u-over', fullName: 'Đại lý Quá Hạn', debt: 6_000_000, overLimit: true, monthSales: 0, monthPending: 0, monthOrders: 0 }),
  row(),
  row({ userId: 'u-clean', fullName: 'Đại lý Sạch', phone: null, tier: null, creditLimit: 0, debt: 0 }),
];
const page = (data: DealerAccountRow[], total = data.length, pageNo = 1): DealerAccountsPage => ({
  data,
  meta: { page: pageNo, limit: 20, total },
  month: '2026-10',
  summary: { totalDebt: 10_000_000, debtors: 2 },
});
const TIERS: DealerTiersView = {
  tiers: [
    { id: 'DEALER_2', name: 'Đại lý Cấp 2', minOrderVolume: 30_000_000, discountPct: 30, creditLimit: 5_000_000, paymentTerms: 'NET 15', dealerCount: 2 },
  ],
  maxDiscountPct: 45,
  dealersWithoutTier: 1,
};

const REPORT = {
  id: 'rp1', userId: 'u1', amount: 1_500_000, note: 'CK VCB 9h', status: 'REPORTED' as const, createdAt: '2026-10-28T02:00:00.000Z',
  resolvedBy: null, resolvedAt: null, resolveNote: null, dealer: { id: 'u1', fullName: 'Đại lý Hoa', phone: '0911222333' },
};

function stub(
  accounts: DealerAccountsPage | ((url: string) => DealerAccountsPage) = page(ROWS),
  reports: unknown[] = [],
  payment: unknown = { balance: 2_000_000, entries: [] },
  dismiss: unknown = { ok: true, alreadyProcessed: false },
) {
  const rest = mockFetch({
    '/admin/dealer-credit-reports/rp1/dismiss': { body: dismiss },
    '/admin/dealer-credit-reports': { body: reports },
    '/admin/ops/inbox': { body: { generatedAt: '2026-10-28T03:00:00.000Z', items: [] } },
    '/admin/dealer-tiers/manage': { body: TIERS },
    '/admin/dealer-tiers/history': { body: [] },
    '/credit-ledger': { body: { balance: 4_000_000, entries: [] } },
    '/credit-payment': { body: payment },
  });
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (!url.includes('/admin/dealers/accounts')) return rest.fn(url, init);
    const body = typeof accounts === 'function' ? accounts(url) : accounts;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  vi.stubGlobal('fetch', vi.fn(fn));
  return { calls };
}
const accountCalls = (api: ReturnType<typeof stub>) => api.calls.filter((c) => c.url.includes('/admin/dealers/accounts'));

describe('DealerAccountsTab — hai loại chiết khấu trong tháng', () => {
  it('hai thẻ riêng: CK thương mại (trên hoá đơn) và CK thanh toán (chi phí tài chính TK 635), mỗi thẻ một số', async () => {
    stub({ ...page(ROWS), monthDiscounts: { trade: 1_200_000, payment: 350_000 } });
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const block = container.querySelector<HTMLElement>('[data-dealer-discount-summary]')!;
    expect(block.getAttribute('aria-label')).toBe('Chiết khấu trong tháng');
    expect(block.querySelector('[data-trade-discount]')!.textContent).toBe('1.200.000đ');
    expect(block.querySelector('[data-payment-discount]')!.textContent).toBe('350.000đ');
    const labels = Array.from(block.querySelectorAll('dt')).map((d) => d.textContent ?? '');
    expect(labels[0]).toContain('CK thương mại (trên hoá đơn)');
    expect(labels[1]).toContain('CK thanh toán (chi phí tài chính TK 635)');
    expect(Array.from(block.querySelectorAll('div')).map((d) => d.title)).toEqual([
      'Giảm thẳng trên hoá đơn, đơn giá hàng không đổi.',
      'Hoá đơn vẫn đủ 100%, phần này xoá nợ lúc thu tiền.',
    ]);
    expect(dlProblems(container)).toEqual([]);
  });

  it('tháng chưa có chiết khấu → hai thẻ hiện 0đ, không ẩn', async () => {
    stub({ ...page(ROWS), monthDiscounts: { trade: 0, payment: 0 } });
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    expect(container.querySelector('[data-trade-discount]')!.textContent).toBe('0đ');
    expect(container.querySelector('[data-payment-discount]')!.textContent).toBe('0đ');
  });

  it('API cũ không trả monthDiscounts → không hiện khối, danh sách vẫn dùng được', async () => {
    stub(page(ROWS));
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    expect(container.querySelector('[data-dealer-discount-summary]')).toBeNull();
    expect(container.textContent).toContain('Đại lý Hoa');
  });
});

describe('DealerAccountsTab — đại lý báo đã chuyển khoản (E-25)', () => {
  it('có báo cáo: khối "Đại lý báo đã chuyển (n)" nêu đại lý, số tiền, ghi chú; không có báo cáo thì không hiện khối', async () => {
    const none = mount(<DealerAccountsTab />);
    stub();
    await flush();
    expect(none.container.querySelector('[data-dealer-credit-reports]')).toBeNull();
    none.unmount();
    mounted = [];

    stub(page(ROWS), [REPORT, { ...REPORT, id: 'rp2', userId: 'u-over', amount: 200_000, note: null, dealer: { id: 'u-over', fullName: null, phone: '0900111222' } }]);
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const block = container.querySelector<HTMLElement>('[data-dealer-credit-reports]')!;
    expect(block.querySelector('h2')!.textContent).toBe('Đại lý báo đã chuyển (2)');
    const rows = block.querySelectorAll('[data-dealer-credit-report]');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Đại lý Hoa');
    expect(rows[0]!.textContent).toContain('1.500.000');
    expect(rows[0]!.textContent).toContain('CK VCB 9h');
    expect(rows[1]!.textContent).toContain('0900111222');
  });

  it('"Ghi nhận" mở khối công nợ với số tiền điền sẵn; xác nhận gửi kèm reportId qua đúng luồng ghi nhận cũ, rồi tải lại danh sách báo cáo', async () => {
    const api = stub(page(ROWS), [REPORT]);
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const block = container.querySelector<HTMLElement>('[data-dealer-credit-reports]')!;
    click(byText(block, 'button', 'Ghi nhận'));
    await flush();
    const amount = block.querySelector<HTMLInputElement>('input[aria-label="Số tiền đã nhận (đ)"]')!;
    expect(amount.value).toBe('1500000');
    click(byText(block, 'button', 'Xác nhận đã nhận, giảm nợ'));
    await flush();
    answerConfirm(true);
    await flush();

    const post = api.calls.find((c) => c.url.includes('/admin/dealers/u1/credit-payment'))!;
    expect(post.init?.method).toBe('POST');
    expect(JSON.parse(String(post.init?.body))).toEqual({ amount: 1_500_000, reportId: 'rp1' });
    expect(api.calls.filter((c) => c.url.includes('/admin/dealer-credit-reports') && !c.url.includes('dismiss')).length).toBeGreaterThanOrEqual(2);
  });

  it('kế toán sửa số tiền theo sao kê: thông báo nêu số đã ghi nhận (không phải số đại lý báo) và dư nợ còn lại', async () => {
    const api = stub(page(ROWS), [REPORT], { balance: 2_500_000, entries: [], reportClosed: true });
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const block = container.querySelector<HTMLElement>('[data-dealer-credit-reports]')!;
    click(byText(block, 'button', 'Ghi nhận'));
    await flush();
    typeInto(block.querySelector('input[aria-label="Số tiền đã nhận (đ)"]'), '1000000');
    click(byText(block, 'button', 'Xác nhận đã nhận, giảm nợ'));
    await flush();
    answerConfirm(true);
    await flush();

    const post = api.calls.find((c) => c.url.includes('/admin/dealers/u1/credit-payment'))!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ amount: 1_000_000, reportId: 'rp1' });
    const flash = container.querySelector<HTMLElement>('[data-dealer-credit-reports] [role="status"]')!;
    expect(flash.textContent).toContain('1.000.000');
    expect(flash.textContent).not.toContain('1.500.000');
    expect(flash.textContent).toContain('Báo cáo đã đóng');
    expect(flash.textContent).toContain('Dư nợ còn lại 2.500.000');
  });

  it('mã GD đã ghi từ lần khác (API trả reportClosed: false): thông báo nói báo cáo vẫn mở và cách đóng, không nói "Báo cáo đã đóng"', async () => {
    stub(page(ROWS), [REPORT], { balance: 4_000_000, entries: [], reportClosed: false });
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const block = container.querySelector<HTMLElement>('[data-dealer-credit-reports]')!;
    click(byText(block, 'button', 'Ghi nhận'));
    await flush();
    typeInto(Array.from(block.querySelectorAll('label')).find((l) => l.querySelector('span')?.textContent === 'Mã giao dịch (tuỳ chọn)')?.querySelector('input') ?? null, 'FT777');
    click(byText(block, 'button', 'Xác nhận đã nhận, giảm nợ'));
    await flush();
    answerConfirm(true);
    await flush();

    const flash = container.querySelector<HTMLElement>('[data-dealer-credit-reports] [role="status"]')!;
    expect(flash.textContent).toContain('đã được ghi nhận trước đó');
    expect(flash.textContent).toContain('vẫn mở');
    expect(flash.textContent).toContain('Không thấy tiền');
    expect(flash.textContent).not.toContain('Báo cáo đã đóng');
    expect(block.querySelectorAll('[data-dealer-credit-report]')).toHaveLength(1);
  });

  it('khoá cũ được máy chủ phát lại (replayed, báo cáo vẫn mở): nói khoản đã ghi ở lần bấm trước, KHÔNG đẩy kế toán đóng báo cáo bằng "Không thấy tiền"', async () => {
    stub(page(ROWS), [REPORT], { balance: 4_000_000, entries: [], reportClosed: false, replayed: true });
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const block = container.querySelector<HTMLElement>('[data-dealer-credit-reports]')!;
    click(byText(block, 'button', 'Ghi nhận'));
    await flush();
    click(byText(block, 'button', 'Xác nhận đã nhận, giảm nợ'));
    await flush();
    answerConfirm(true);
    await flush();

    const flash = container.querySelector<HTMLElement>('[data-dealer-credit-reports] [role="status"]')!;
    expect(flash.textContent).toContain('đã được ghi ở lần bấm trước');
    expect(flash.textContent).toContain('vẫn mở');
    expect(flash.textContent).toContain('chưa vội đóng bằng "Không thấy tiền"');
    expect(flash.textContent).not.toContain('đóng bằng "Không thấy tiền" kèm lý do');
    expect(flash.textContent).not.toContain('Báo cáo đã đóng');
  });

  it('báo cáo đã được kế toán khác ghi nhận (API trả alreadyRecorded): không nói vừa ghi số mình nhập, nói sổ công nợ lần này không đổi', async () => {
    stub(page(ROWS), [REPORT], { balance: 2_000_000, entries: [], reportClosed: true, alreadyRecorded: true });
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const block = container.querySelector<HTMLElement>('[data-dealer-credit-reports]')!;
    click(byText(block, 'button', 'Ghi nhận'));
    await flush();
    typeInto(block.querySelector('input[aria-label="Số tiền đã nhận (đ)"]'), '1000000');
    click(byText(block, 'button', 'Xác nhận đã nhận, giảm nợ'));
    await flush();
    answerConfirm(true);
    await flush();

    const flash = container.querySelector<HTMLElement>('[data-dealer-credit-reports] [role="status"]')!;
    expect(flash.textContent).toContain('đã được ghi nhận trước đó');
    expect(flash.textContent).toContain('sổ công nợ lần này không đổi');
    expect(flash.textContent).toContain('Dư nợ hiện tại 2.000.000');
    expect(flash.textContent).not.toContain('Đã ghi nhận 1.000.000');
  });

  it('"Không thấy tiền" mà báo cáo đã được người khác xử lý (alreadyProcessed): báo đã xử lý trước đó, không nói đã đóng vì không thấy tiền', async () => {
    stub(page(ROWS), [REPORT], undefined, { ok: true, alreadyProcessed: true });
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    click(byText(container, 'button', 'Không thấy tiền'));
    await flush();
    typeInto(confirmDialog()!.querySelector('input, textarea'), 'Chưa thấy trên sao kê');
    await flush();
    answerConfirm(true);
    await flush();

    const flash = container.querySelector<HTMLElement>('[data-dealer-credit-reports] [role="status"]')!;
    expect(flash.textContent).toContain('đã được xử lý trước đó');
    expect(flash.textContent).toContain('sổ công nợ không đổi');
    expect(flash.textContent).not.toContain('không thấy tiền');
  });

  it('"Không thấy tiền" bắt buộc nhập lý do rồi mới gửi POST dismiss; huỷ hộp thoại thì không gửi gì', async () => {
    const api = stub(page(ROWS), [REPORT]);
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const dismissCalls = () => api.calls.filter((c) => c.url.includes('/dismiss'));

    click(byText(container, 'button', 'Không thấy tiền'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(dismissCalls()).toHaveLength(0);

    click(byText(container, 'button', 'Không thấy tiền'));
    await flush();
    const accept = confirmDialog()!.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!;
    expect(accept.disabled).toBe(true);
    typeInto(confirmDialog()!.querySelector('input, textarea'), 'Chưa thấy trên sao kê');
    await flush();
    answerConfirm(true);
    await flush();
    expect(dismissCalls()).toHaveLength(1);
    expect(dismissCalls()[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(dismissCalls()[0]!.init?.body))).toEqual({ reason: 'Chưa thấy trên sao kê' });
    expect(container.textContent).toContain('không thấy tiền. Sổ công nợ không đổi');
  });
});

describe('DealerAccountsTab — danh sách đại lý đã duyệt (D1-06)', () => {
  it('hiện bậc, dư nợ / hạn mức, doanh số tháng, tổng nợ; đại lý vượt hạn mức có nhãn', async () => {
    const api = stub();
    const { container } = mount(<DealerAccountsTab />);
    expect(container.textContent).toContain('Đang tải danh sách đại lý…');
    await flush();
    expect(accountCalls(api)[0]!.url).toContain('page=1');
    const rows = container.querySelectorAll<HTMLElement>('[data-dealer-account]');
    expect(rows).toHaveLength(3);
    const over = rows[0]!.textContent!;
    expect(over).toContain('Đại lý Quá Hạn');
    expect(over).toContain('6.000.000');
    expect(over).toContain('Vượt hạn mức');
    const ok = rows[1]!.textContent!;
    expect(ok).toContain('0911222333');
    expect(ok).toContain('Đại lý Cấp 2');
    expect(ok).toContain('4.000.000');
    expect(ok).toContain('5.000.000');
    expect(ok).toContain('13.500.000');
    expect(ok).toContain('chờ chốt 3.000.000');
    expect(ok).not.toContain('Vượt hạn mức');
    expect(rows[2]!.textContent).toContain('Chưa gán bậc');
    const t = container.textContent!;
    expect(t).toContain('2 đại lý còn nợ');
    expect(t).toContain('10.000.000');
    expect(t).toContain('10/2026');
  });

  it('KE_TOAN (isAdmin=false): vẫn ghi nhận được tiền trả nợ nhưng không gọi API bậc đại lý, không có lọc bậc và phần sửa bậc (chỉ ADMIN)', async () => {
    const api = stub();
    const { container } = mount(<DealerAccountsTab isAdmin={false} />);
    await flush();
    expect(container.querySelectorAll('[data-dealer-account]')).toHaveLength(3);
    expect(api.calls.some((c) => c.url.includes('/admin/dealer-tiers'))).toBe(false);
    expect(container.querySelector('select[aria-label="Lọc đại lý theo bậc"]')).toBeNull();
    expect(byText(container, 'button', 'Ghi nhận thanh toán')).not.toBeNull();
  });

  it('nút "Ghi nhận thanh toán" mở sổ công nợ của đúng đại lý và dùng API ghi nhận tiền sẵn có; ghi xong thì tải lại danh sách', async () => {
    const api = stub();
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const target = container.querySelectorAll<HTMLElement>('[data-dealer-account]')[1]!;
    click(byText(target, 'button', 'Ghi nhận thanh toán'));
    await flush();
    expect(api.calls.some((c) => c.url.includes('/admin/dealers/u1/credit-ledger'))).toBe(true);
    typeInto(target.querySelector('input[aria-label="Số tiền đã nhận (đ)"]'), '2000000');
    click(byText(target, 'button', 'Xác nhận đã nhận, giảm nợ'));
    await flush();
    answerConfirm(true);
    await flush();
    const post = api.calls.find((c) => c.init?.method === 'POST');
    expect(post?.url).toContain('/admin/dealers/u1/credit-payment');
    expect(JSON.parse(String(post?.init?.body))).toEqual({ amount: 2_000_000 });
    expect(accountCalls(api).length).toBeGreaterThanOrEqual(2);
  });

  it('đại lý hết nợ: nút ghi nhận khoá kèm lý do; bấm lần nữa đóng sổ', async () => {
    stub();
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const clean = container.querySelectorAll<HTMLElement>('[data-dealer-account]')[2]!;
    const btn = byText(clean, 'button', 'Ghi nhận thanh toán') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toMatch(/không còn nợ/i);
    const owing = container.querySelectorAll<HTMLElement>('[data-dealer-account]')[1]!;
    const open = byText(owing, 'button', 'Ghi nhận thanh toán')!;
    click(open);
    await flush();
    expect(owing.querySelector('input[aria-label="Số tiền đã nhận (đ)"]')).not.toBeNull();
    expect(open.getAttribute('aria-expanded')).toBe('true');
    click(open);
    expect(owing.querySelector('input[aria-label="Số tiền đã nhận (đ)"]')).toBeNull();
  });

  it('bộ lọc: tìm theo tên/SĐT, theo bậc, chỉ còn nợ → gửi đúng tham số và về trang 1', async () => {
    const api = stub();
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    typeInto(container.querySelector('input[aria-label="Tìm đại lý theo tên hoặc SĐT"]'), 'Hoa');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    await flush();
    expect(accountCalls(api).at(-1)!.url).toContain('search=Hoa');
    selectValue(container.querySelector('select[aria-label="Lọc đại lý theo bậc"]'), 'DEALER_2');
    await flush();
    expect(accountCalls(api).at(-1)!.url).toContain('tierId=DEALER_2');
    click(byText(container, 'button', 'Còn nợ'));
    await flush();
    const last = accountCalls(api).at(-1)!.url;
    expect(last).toContain('debtOnly=1');
    expect(last).toContain('page=1');
  });

  it('phân trang: tổng > 20 hiện "Trang 1/2", bấm Sau tải trang 2; trang đầu khoá nút Trước', async () => {
    const api = stub((url) => (url.includes('page=2') ? page([row({ userId: 'u21', fullName: 'Đại lý 21' })], 21, 2) : page(ROWS, 21)));
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    expect(container.textContent).toContain('Trang 1/2');
    expect((byText(container, 'button', 'Trước') as HTMLButtonElement).disabled).toBe(true);
    click(byText(container, 'button', 'Sau'));
    await flush();
    expect(accountCalls(api).at(-1)!.url).toContain('page=2');
    expect(container.textContent).toContain('Đại lý 21');
  });

  it('chưa có đại lý nào: hiện EmptyState hướng dẫn; có lọc mà không khớp: nói rõ do bộ lọc', async () => {
    stub(page([], 0));
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    expect(container.querySelector('[data-dealer-accounts-empty]')?.textContent).toContain('Chưa có đại lý nào được duyệt');
    typeInto(container.querySelector('input[aria-label="Tìm đại lý theo tên hoặc SĐT"]'), 'zzz');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    await flush();
    expect(container.querySelector('[data-dealer-accounts-empty]')?.textContent).toContain('Không có đại lý khớp bộ lọc');
  });

  it('lỗi tải: báo lỗi và có nút Thử lại gọi lại API', async () => {
    let fail = true;
    const api = mockFetch({
      '/admin/dealers/accounts': () => (fail ? { status: 500, body: { message: 'boom' } } : { body: page(ROWS) }),
      '/admin/dealer-credit-reports': { body: [] },
      '/admin/dealer-tiers/manage': { body: TIERS },
      '/admin/dealer-tiers/history': { body: [] },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Không tải được danh sách đại lý');
    fail = false;
    click(byText(container, 'button', 'Thử lại'));
    await flush();
    expect(container.querySelectorAll('[data-dealer-account]')).toHaveLength(3);
  });

  it('vùng chạm ≥ 44px trên điện thoại cho nút, ô nhập, ô chọn của danh sách', async () => {
    stub();
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    const list = container.querySelector('[data-dealer-account-list]')!;
    list.parentElement!.querySelectorAll('button, select, input').forEach((el) => {
      if ((el as HTMLInputElement).type === 'checkbox') return;
      expect(el.className).toContain('min-h-[44px]');
    });
  });

  it('D7-17: dư nợ và doanh số là cặp dt/dd gói trong div, phần chú thích nằm trong dd', async () => {
    stub();
    const { container } = mount(<DealerAccountsTab />);
    await flush();
    expect(container.querySelector('[data-dealer-account] dl')).not.toBeNull();
    expect(dlProblems(container)).toEqual([]);
  });
});
