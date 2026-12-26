// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { PayoutAdminTab, PayoutRow } from './payout-admin-tab';
import { OpsInboxTab } from './ops-inbox-tab';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, remount, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { QueryClient } from '@tanstack/react-query';
import type { AdminPayout } from '@/lib/admin-client';

/** Ô nhập theo chữ nhãn hiện của Field (tên truy cập lấy từ nhãn, không còn aria-label riêng). */
const field = (root: ParentNode, label: string) =>
  Array.from(root.querySelectorAll('label'))
    .find((l) => l.querySelector('span')?.textContent === label)
    ?.querySelector('input') ?? null;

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

const payout = (over: Partial<AdminPayout> = {}): AdminPayout => ({
  id: 'p1',
  userId: 'u1',
  amount: 1_500_000,
  fee: 3_000,
  method: 'BANK',
  bankInfo: { bankName: 'VCB', accountNumber: '0123456789', accountName: 'NGUYEN A' },
  status: 'REQUESTED',
  requestedAt: '2026-10-01T00:00:00.000Z',
  reviewedBy: null,
  reviewedAt: null,
  rejectionReason: null,
  paidBy: null,
  paidAt: null,
  bankRef: null,
  adminNote: null,
  user: { id: 'u1', fullName: 'Nguyễn A', phone: '0900000001', referralCode: 'AAAA1111' },
  ...over,
});

const EMPTY_PIT = { month: '2026-10', rows: [], totals: { recipients: 0, withheldRecipients: 0, grossAmount: 0, taxWithheld: 0, netAmount: 0 } };
const LIST = {
  '/pit-report': { body: EMPTY_PIT },
  '/admin/payouts': { body: { data: [], meta: { page: 1, limit: 20, total: 0 } } },
};
/** Số lệnh còn chờ theo trạng thái; danh sách vẫn rỗng, chỉ để biết khối lệnh rút cũ có hiện không và mở ở hàng nào. */
const pending = (requested: number, approved: number) => {
  const total = (n: number) => ({ body: { data: [], meta: { page: 1, limit: 1, total: n } } });
  return { 'limit=1&status=REQUESTED': total(requested), 'limit=1&status=APPROVED': total(approved), ...LIST };
};
/** Các lượt tải danh sách (trang 20 dòng), bỏ hai lượt đếm. */
const listUrls = (api: ReturnType<typeof mockFetch>) => api.calls.map((c) => c.url).filter((u) => u.includes('/admin/payouts?') && u.includes('limit=20'));
const legacyShown = (c: HTMLElement) => byText(c, 'h3', 'Lệnh rút ngân hàng cũ') !== null;

describe('Màn gọn: kế toán thấy bảng thuế ngay', () => {
  const REPORT = {
    month: '2026-10',
    rows: [{ userId: 'u1', fullName: 'Nguyễn An', phone: '0901234567', taxId: null, payoutCount: 2, grossAmount: 5_500_000, taxWithheld: 550_000, netAmount: 4_950_000 }],
    totals: { recipients: 1, withheldRecipients: 1, grossAmount: 5_500_000, taxWithheld: 550_000, netAmount: 4_950_000 },
  };

  it('không còn lệnh chờ: khối lệnh rút cũ ẩn, không tải danh sách; trước bảng không có khối giải thích; không còn chữ viết tắt', async () => {
    const api = mockFetch({ ...LIST, '/pit-report': { body: REPORT } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    expect(legacyShown(container)).toBe(false);
    expect(listUrls(api)).toEqual([]);
    const table = container.querySelector('table')!;
    const note = byText(container, 'p', 'để kê khai thuế thu nhập cá nhân')!;
    expect(table.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent).not.toMatch(/TNCN|CTV/);
  });

  it('còn lệnh chờ: khối hiện, mở ở hàng đang có lệnh', async () => {
    const api = mockFetch(pending(0, 3));
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    expect(legacyShown(container)).toBe(true);
    expect(listUrls(api).at(-1)).toContain('status=APPROVED');
  });

  it('kế toán quay lại khi chủ vừa duyệt lệnh: mở ở hàng theo số đếm mới, không theo số cũ trong bộ nhớ đệm', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.stubGlobal('fetch', vi.fn(mockFetch(pending(1, 0)).fn));
    const r = render(<PayoutAdminTab canReview={false} />, client);
    mounted.push(r);
    await flush();
    expect(r.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Đang chờ duyệt');
    vi.stubGlobal('fetch', vi.fn(mockFetch(pending(0, 1)).fn));
    remount(r, <PayoutAdminTab canReview={false} />, client);
    await flush();
    expect(r.container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Đã duyệt, chờ chuyển khoản');
  });

  it('không đếm được lệnh chờ thì báo lỗi, không im lặng như đã hết lệnh', async () => {
    const api = mockFetch({ '/pit-report': { body: EMPTY_PIT }, '/admin/payouts': { status: 500, body: { message: 'x' } } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    expect(container.textContent).toContain('Không đọc được số lệnh rút ngân hàng cũ còn chờ.');
  });

  it('chi xong lệnh cuối cùng thì khối vẫn ở lại tới khi rời màn, để lời báo không biến mất', async () => {
    let left = 1;
    const page = (data: AdminPayout[]) => ({ body: { data, meta: { page: 1, limit: 20, total: data.length } } });
    const api = mockFetch({
      '/pit-report': { body: EMPTY_PIT },
      '/mark-paid': () => {
        left = 0;
        return { status: 502, body: { statusCode: 502, message: 'Bad Gateway' } };
      },
      '/admin/payouts': () => page(left ? [payout({ status: 'APPROVED' })] : []),
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab canReview={false} />);
    await flush();
    click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Đã chuyển khoản' && b.getAttribute('role') !== 'tab') ?? null);
    await flush();
    answerConfirm(true);
    await flush();
    await flush();
    expect(legacyShown(container)).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('trước khi chi lần nữa');
  });

  it('"Thêm" mở lịch sử chi hoa hồng: đủ năm bộ lọc, mặc định các lệnh đã chuyển', async () => {
    const api = mockFetch(LIST);
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    click(container.querySelector('button[aria-label="Thêm"]'));
    click([...document.body.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === 'Lịch sử chi hoa hồng') ?? null);
    await flush();
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelectorAll('[role="tab"]')).toHaveLength(5);
    expect(listUrls(api).at(-1)).toContain('status=PAID');
  });

  it('ngăn lịch sử chỉ để xem: lệnh chờ chi không có nút chuyển khoản, vì đóng ngăn là mất khoá và lời báo lỗi', async () => {
    const one = { body: { data: [payout({ status: 'APPROVED' })], meta: { page: 1, limit: 20, total: 1 } } };
    const none = { body: { data: [], meta: { page: 1, limit: 1, total: 0 } } };
    const api = mockFetch({ 'limit=1&': none, '/pit-report': { body: EMPTY_PIT }, '/admin/payouts': one });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    click(container.querySelector('button[aria-label="Thêm"]'));
    click(document.body.querySelector('[role="menuitem"]'));
    await flush();
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Cộng tác viên:');
    expect(dialog.querySelector('input')).toBeNull();
    expect([...dialog.querySelectorAll('button:not([role="tab"])')].map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Đóng']);
  });

  it('màn hẹp: mỗi người nhận một thẻ có đủ số tiền, không phải kéo ngang bảng', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const api = mockFetch({ ...LIST, '/pit-report': { body: REPORT } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    expect(container.querySelector('table')).toBeNull();
    const text = container.querySelector('[data-pit-row]')!.textContent!;
    for (const part of ['Nguyễn An', '0901234567', 'Thiếu MST/CCCD', '2 lần chi', '5.500.000', '550.000', '4.950.000']) expect(text).toContain(part);
  });
});

// C-122: từ chối lệnh rút (hoàn tiền cho CTV) và xác nhận đã chuyển khoản là thao tác tiền, hỏi bằng hộp thoại thống nhất.
describe('PayoutRow — hộp thoại xác nhận', () => {
  it('từ chối: thiếu lý do → báo tại chỗ, không mở hộp thoại; có lý do → hộp thoại tông đỏ, "Không từ chối" thì không gọi API', async () => {
    const api = mockFetch({ '/reject': { body: payout({ status: 'REJECTED' }) }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const native = vi.spyOn(window, 'confirm');
    const { container } = mount(<PayoutRow payout={payout()} />);

    click(byText(container, 'button', 'Từ chối'));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/lý do/i);

    typeInto(field(container, 'Ghi chú / lý do (bắt buộc khi từ chối)'), 'Sai số tài khoản');
    click(byText(container, 'button', 'Từ chối'));
    await flush();
    const d = confirmDialog()!;
    expect(d.textContent).toMatch(/1\.500\.000/);
    expect(d.textContent).toMatch(/HOÀN LẠI/);
    expect(d.querySelector('[data-confirm="accept"]')?.className).toContain('bg-danger-fg');
    answerConfirm(false);
    await flush();
    expect(api.calls).toHaveLength(0);

    click(byText(container, 'button', 'Từ chối'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(api.calls[0]!.url).toContain('/admin/payouts/p1/reject');
    expect(JSON.parse(String(api.calls[0]!.init?.body))).toEqual({ reason: 'Sai số tài khoản' });
    expect(native).not.toHaveBeenCalled();
  });

  it('"Đã chuyển khoản": hộp thoại nêu số tiền; đồng ý mới POST mark-paid', async () => {
    const api = mockFetch({ '/mark-paid': { body: payout({ status: 'PAID' }) }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} />);
    click(byText(container, 'button', 'Đã chuyển khoản'));
    await flush();
    expect(confirmDialog()?.textContent).toMatch(/1\.500\.000/);
    expect(api.calls).toHaveLength(0);
    answerConfirm(true);
    await flush();
    expect(api.calls[0]!.url).toContain('/admin/payouts/p1/mark-paid');
  });
});

describe('PayoutRow — ERR-03: lỗi khi chi tiền', () => {
  it('máy chủ trả 500 "Internal server error" → câu tiếng Việt, nhắc tải lại để xem lệnh đã sang "Đã chi" chưa', async () => {
    const api = mockFetch({ '/mark-paid': { status: 500, body: { statusCode: 500, message: 'Internal server error' } }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} />);
    click(byText(container, 'button', 'Đã chuyển khoản'));
    await flush();
    answerConfirm(true);
    await flush();
    const text = container.textContent ?? '';
    expect(text).not.toContain('Internal server error');
    expect(text).toContain('Máy chủ đang bận');
    expect(text).toContain('Tải lại danh sách để xem');
  });

  it('5xx mang lời tiếng Việt của máy chủ vẫn nhắc tải lại để xem lệnh đã sang "Đã chi" chưa', async () => {
    const api = mockFetch({ '/mark-paid': { status: 500, body: { statusCode: 500, message: 'Ngân hàng đối tác chưa phản hồi, chưa ghi nhận khoản chi.' } }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} />);
    click(byText(container, 'button', 'Đã chuyển khoản'));
    await flush();
    answerConfirm(true);
    await flush();
    const text = container.textContent ?? '';
    expect(text).toContain('Ngân hàng đối tác chưa phản hồi, chưa ghi nhận khoản chi.');
    expect(text).toContain('Tải lại danh sách để xem lệnh đã sang "Đã chi" chưa');
  });

  it('5xx câu chung "Lỗi cơ sở dữ liệu." hiện câu chung của web và vẫn nhắc tải lại để xem lệnh đã sang "Đã chi" chưa', async () => {
    const api = mockFetch({ '/mark-paid': { status: 500, body: { statusCode: 500, message: 'Lỗi cơ sở dữ liệu.' } }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} />);
    click(byText(container, 'button', 'Đã chuyển khoản'));
    await flush();
    answerConfirm(true);
    await flush();
    const text = container.textContent ?? '';
    expect(text).toContain('Máy chủ đang bận, thử lại nhé.');
    expect(text).toContain('Tải lại danh sách để xem lệnh đã sang "Đã chi" chưa');
  });

  it('duyệt gặp 5xx: nhắc tải lại chung, không nhắc chuyện "Đã chi"', async () => {
    const api = mockFetch({ '/approve': { status: 500, body: { statusCode: 500, message: 'Lỗi cơ sở dữ liệu.' } }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout()} />);
    click(byText(container, 'button', 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    const text = container.textContent ?? '';
    expect(text).toContain('Máy chủ đang bận, thử lại nhé.');
    expect(text).toContain('Tải lại danh sách để xem trạng thái hiện tại');
    expect(text).not.toContain('Đã chi');
  });

  it('lỗi 409 nghiệp vụ không thêm lời nhắc tải lại', async () => {
    const msg = 'Lệnh rút đã được Admin An xác nhận chuyển lúc 10:05 14/10/2026, mã GD FT-A.';
    const api = mockFetch({ '/mark-paid': { status: 409, body: { statusCode: 409, message: msg } }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} />);
    click(byText(container, 'button', 'Đã chuyển khoản'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).not.toContain('Tải lại');
  });

  it('lời nghiệp vụ tiếng Việt của máy chủ (409 đã có người xác nhận) vẫn hiện nguyên văn', async () => {
    const msg = 'Phiếu đã được Admin An xác nhận chuyển lúc 10:05 14/10/2026, mã GD FT-A.';
    const api = mockFetch({ '/mark-paid': { status: 409, body: { statusCode: 409, message: msg } }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} />);
    click(byText(container, 'button', 'Đã chuyển khoản'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(container.textContent).toContain(msg);
  });
});

// D7-01, D7-16: duyệt rút tiền không còn đường từ chối trên giao diện, nên "Duyệt" và "Đã chuyển khoản" phải hỏi lại, nêu rõ
// ai nhận, số tiền, ngân hàng, STK và dùng tông danger.
describe('PayoutRow — hỏi lại khi duyệt và khi chi (D7-01, D7-16)', () => {
  it('"Duyệt": hộp thoại danger nêu CTV, số tiền, ngân hàng, STK; Huỷ thì không gọi API; đồng ý gọi đúng một lần', async () => {
    const api = mockFetch({ '/approve': { body: payout({ status: 'APPROVED' }) }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout()} />);

    click(byText(container, 'button', 'Duyệt'));
    await flush();
    const d = confirmDialog()!;
    expect(d).not.toBeNull();
    const text = d.textContent ?? '';
    expect(text).toContain('Nguyễn A');
    expect(text).toContain('1.500.000');
    expect(text).toContain('VCB');
    expect(text).toContain('0123456789');
    expect(d.querySelector('[data-confirm="accept"]')?.className).toContain('bg-danger-fg');
    expect(api.calls).toHaveLength(0);
    answerConfirm(false);
    await flush();
    expect(api.calls).toHaveLength(0);

    click(byText(container, 'button', 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(api.calls.filter((c) => c.url.includes('/admin/payouts/p1/approve'))).toHaveLength(1);
  });

  it('"Đã chuyển khoản": hộp thoại danger nêu CTV, ngân hàng, STK và mã giao dịch đã gõ', async () => {
    const api = mockFetch({ '/mark-paid': { body: payout({ status: 'PAID' }) }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} />);
    typeInto(field(container, 'Mã giao dịch ngân hàng (tuỳ chọn)'), 'FT26100001');
    click(byText(container, 'button', 'Đã chuyển khoản'));
    await flush();
    const d = confirmDialog()!;
    const text = d.textContent ?? '';
    expect(text).toContain('Nguyễn A');
    expect(text).toContain('VCB');
    expect(text).toContain('0123456789');
    expect(text).toContain('FT26100001');
    expect(d.querySelector('[data-confirm="accept"]')?.className).toContain('bg-danger-fg');
    answerConfirm(false);
    await flush();
    expect(api.calls).toHaveLength(0);
  });
});

// Lệnh REQUESTED tăng số thực nhận khi lệnh khác bị từ chối (hoàn thuế giữ dư ngay trên lệnh): màn gửi kèm số đang hiện để
// máy chủ chặn duyệt/chi theo số cũ.
describe('PayoutRow — gửi expectedAmount là số đang hiện trên dòng', () => {
  it('"Duyệt" gửi expectedAmount = amount của dòng', async () => {
    const api = mockFetch({ '/approve': { body: payout({ status: 'APPROVED' }) }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ amount: 750_000 })} />);
    click(byText(container, 'button', 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    const call = api.calls.find((c) => c.url.includes('/admin/payouts/p1/approve'))!;
    expect(JSON.parse(String(call.init?.body))).toEqual({ expectedAmount: 750_000 });
  });

  it('"Đã chuyển khoản" gửi expectedAmount = amount của dòng', async () => {
    const api = mockFetch({ '/mark-paid': { body: payout({ status: 'PAID' }) }, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED', amount: 750_000 })} />);
    click(byText(container, 'button', 'Đã chuyển khoản'));
    await flush();
    answerConfirm(true);
    await flush();
    const call = api.calls.find((c) => c.url.includes('/admin/payouts/p1/mark-paid'))!;
    expect(JSON.parse(String(call.init?.body))).toEqual({ expectedAmount: 750_000 });
  });

  it('409 số thực nhận đã đổi: hiện lỗi của máy chủ và tải lại danh sách', async () => {
    const msg = 'Số thực nhận của lệnh đã đổi từ 750.000đ thành 1.000.000đ (thuế giữ dư vừa được hoàn), vui lòng tải lại trước khi duyệt.';
    const api = mockFetch({
      '/approve': { status: 409, body: { statusCode: 409, message: msg } },
      '/pit-report': { body: EMPTY_PIT },
      '/admin/payouts': { body: { data: [payout({ amount: 750_000 })], meta: { page: 1, limit: 20, total: 1 } } },
    });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    const listCalls = () => api.calls.filter((c) => c.url.includes('/admin/payouts?')).length;
    const before = listCalls();
    click(byText(container, 'button', 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('đã đổi từ 750.000đ thành 1.000.000đ');
    expect(listCalls()).toBeGreaterThan(before);
  });
});

// C-097 (Q-29): màn duyệt/chi tiền chỉ đổi giao diện sang DS v2; nút thao tác tiền chạm được ở 390px.
describe('PayoutRow / PayoutAdminTab — DS v2', () => {
  it('lệnh REQUESTED: "Duyệt" là nút chính forest, "Từ chối (hoàn tiền)" viền danger, cả hai cao 44px', () => {
    const { container } = mount(<PayoutRow payout={payout()} />);
    const approve = byText(container, 'button', 'Duyệt');
    const reject = byText(container, 'button', 'Từ chối (hoàn tiền)');
    expect(approve?.className).toContain('bg-forest-600');
    expect(approve?.className).toContain('min-h-[44px]');
    expect(reject?.className).toContain('border-danger-fg');
    expect(reject?.className).toContain('min-h-[44px]');
  });

  it('lệnh APPROVED: "Đã chuyển khoản" cao 44px, ô ghi chú/mã giao dịch chịu xuống dòng', () => {
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} />);
    expect(byText(container, 'button', 'Đã chuyển khoản')?.className).toContain('min-h-[44px]');
    expect(field(container, 'Mã giao dịch ngân hàng (tuỳ chọn)')?.closest('label')?.className).toContain('flex-1');
  });

  it('huy hiệu trạng thái và lý do từ chối theo token danger', () => {
    const { container } = mount(
      <PayoutRow payout={payout({ status: 'REJECTED', rejectionReason: 'Sai số tài khoản', reviewedAt: '2026-10-02T00:00:00.000Z' })} />,
    );
    expect(byText(container, 'span', 'Sai số tài khoản')?.className).toContain('text-danger-fg');
    expect(container.querySelector('span.bg-danger-bg')).not.toBeNull();
  });

  it('thanh lọc trạng thái: chip 44px, chip đang chọn nền forest, mặc định lọc REQUESTED', async () => {
    const api = mockFetch(pending(1, 0));
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    const tabs =Array.from(container.querySelectorAll('[role="tab"]')) as HTMLElement[];
    expect(tabs.length).toBeGreaterThan(1);
    for (const t of tabs) expect(t.className).toContain('min-h-[44px]');
    const selected = tabs.filter((t) => t.getAttribute('aria-selected') === 'true');
    expect(selected).toHaveLength(1);
    expect(selected[0]!.className).toContain('bg-forest-600');
    expect(listUrls(api)[0]).toContain('status=REQUESTED');
  });
});

// SELLER-11: lệnh rút hoa hồng hiện số khấu trừ và MST/CCCD; báo cáo khấu trừ theo tháng cho kế toán kê khai.
describe('Thuế trên lệnh rút và báo cáo tháng (SELLER-11)', () => {
  it('lệnh rút có khấu trừ: hoa hồng gốc, thuế đã khấu trừ và MST/CCCD người nhận', () => {
    const { container } = mount(
      <PayoutRow payout={payout({ amount: 2_250_000, grossAmount: 2_500_000, taxWithheld: 250_000, taxId: '079201001234' })} />,
    );
    expect(container.textContent).toContain('Hoa hồng 2.500.000');
    expect(container.textContent).toContain('khấu trừ thuế thu nhập cá nhân 250.000');
    expect(container.textContent).toContain('MST/CCCD 079201001234');
  });

  it('lệnh đã được hoàn thuế giữ dư (Q2b): hiện số đã khấu trừ và số đã hoàn vào Ví', () => {
    const { container } = mount(
      <PayoutRow payout={payout({ status: 'PAID', amount: 750_000, grossAmount: 1_000_000, taxWithheld: 250_000, taxRefunded: 250_000, taxId: '079201001234' })} />,
    );
    expect(container.textContent).toContain('khấu trừ thuế thu nhập cá nhân 250.000');
    expect(container.textContent).toContain('đã hoàn 250.000');
  });

  it('báo cáo tháng: gọi đúng tháng, bảng theo người nhận cuộn ngang, tổng tháng, người bị khấu trừ thiếu MST được tô cảnh báo', async () => {
    const report = {
      month: '2026-10',
      rows: [
        { userId: 'u1', fullName: 'Nguyễn An', phone: '0901234567', taxId: '079201001234', payoutCount: 2, grossAmount: 5_500_000, taxWithheld: 550_000, netAmount: 4_950_000 },
        { userId: 'u2', fullName: 'Trần Bình', phone: null, taxId: null, payoutCount: 1, grossAmount: 2_100_000, taxWithheld: 210_000, netAmount: 1_890_000 },
      ],
      totals: { recipients: 2, withheldRecipients: 2, grossAmount: 7_600_000, taxWithheld: 760_000, netAmount: 6_840_000 },
    };
    const api = mockFetch({ ...LIST, '/pit-report': { body: report } });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    expect(container.querySelector('input[type="month"]')).toBeNull();
    selectValue(container.querySelector('select[aria-label="Tháng báo cáo: năm"]'), '2026');
    selectValue(container.querySelector('select[aria-label="Tháng báo cáo: tháng"]'), '10');
    await flush();
    expect(api.calls.some((c) => c.url.includes('/admin/payouts/pit-report?month=2026-10'))).toBe(true);
    const region = container.querySelector('[aria-label="Báo cáo khấu trừ thuế thu nhập cá nhân theo người nhận"]')!;
    expect(region.className).toContain('overflow-x-auto');
    expect(region.textContent).toContain('Nguyễn An');
    expect(region.textContent).toContain('079201001234');
    expect(region.textContent).toContain('550.000');
    expect(byText(region as HTMLElement, 'span', 'Thiếu MST/CCCD')?.className).toContain('text-danger-fg');
    expect(container.textContent).toContain('Tổng tháng 10/2026: 2 người nhận · thu nhập 7.600.000');
    expect(container.textContent).toContain('thuế đã khấu trừ 760.000');
  });

  it('W13: bỏ trống ô tháng hoặc năm thì nói cần chọn đủ, không giữ số của tháng trước và không gọi API', async () => {
    const api = mockFetch({ ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const { container } = mount(<PayoutAdminTab />);
    await flush();
    selectValue(container.querySelector('select[aria-label="Tháng báo cáo: năm"]'), '2026');
    selectValue(container.querySelector('select[aria-label="Tháng báo cáo: tháng"]'), '10');
    await flush();
    expect(container.textContent).toContain('Tổng tháng 10/2026');
    const callsBefore = api.calls.filter((c) => c.url.includes('/pit-report')).length;
    selectValue(container.querySelector('select[aria-label="Tháng báo cáo: tháng"]'), '');
    await flush();
    expect(container.textContent).toContain('Chọn đủ tháng và năm để xem báo cáo.');
    expect(container.textContent).not.toContain('Tổng tháng');
    expect(api.calls.filter((c) => c.url.includes('/pit-report')).length).toBe(callsBefore);
  });

  it('W13: lệnh chuyển hoa hồng vào Ví Tubu mang nhãn "Chuyển vào Ví Tubu", lệnh ngân hàng cũ thì không', () => {
    const wallet = mount(<PayoutRow payout={payout({ status: 'PAID', method: 'WALLET_BALANCE', bankInfo: null, grossAmount: 2_500_000, amount: 2_250_000, taxWithheld: 250_000 })} />);
    expect(wallet.container.textContent).toContain('Chuyển vào Ví Tubu');
    const bank = mount(<PayoutRow payout={payout()} />);
    expect(bank.container.textContent).not.toContain('Chuyển vào Ví Tubu');
  });
});

// D1-05: kế toán chi lệnh đã duyệt; duyệt/từ chối là việc của ADMIN (API chặn 403, màn không hiện nút).
describe('PayoutAdminTab — nhân viên kế toán (canReview=false)', () => {
  it('lệnh REQUESTED: không có nút Duyệt/Từ chối, ghi rõ chờ quản trị viên duyệt', () => {
    const { container } = mount(<PayoutRow payout={payout()} canReview={false} />);
    expect(byText(container, 'button', 'Duyệt')).toBeNull();
    expect(byText(container, 'button', 'Từ chối')).toBeNull();
    expect(field(container, 'Ghi chú / lý do (bắt buộc khi từ chối)')).toBeNull();
    expect(container.textContent).toContain('Chờ quản trị viên duyệt');
  });

  it('lệnh APPROVED: vẫn bấm được "Đã chuyển khoản" kèm mã giao dịch', () => {
    const { container } = mount(<PayoutRow payout={payout({ status: 'APPROVED' })} canReview={false} />);
    expect(byText(container, 'button', 'Đã chuyển khoản')).not.toBeNull();
    expect(field(container, 'Mã giao dịch ngân hàng (tuỳ chọn)')).not.toBeNull();
  });

  it('mặc định lọc lệnh đã duyệt chờ chuyển khoản (APPROVED), không phải hàng chờ duyệt', async () => {
    const api = mockFetch(pending(2, 1));
    vi.stubGlobal('fetch', vi.fn(api.fn));
    mount(<PayoutAdminTab canReview={false} />);
    await flush();
    expect(listUrls(api)[0]).toContain('status=APPROVED');
  });
});

describe('PayoutAdminTab — tiêu đề khớp tên tab', () => {
  it('có hàng tab ở trên thì tiêu đề "Thuế" chỉ cho trình đọc màn hình; đứng một mình (kế toán) thì hiện', async () => {
    const api = mockFetch(LIST);
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const withTabs = mount(<PayoutAdminTab canReview />).container.querySelector('h2')!;
    const alone = mount(<PayoutAdminTab canReview={false} standalone />).container.querySelector('h2')!;
    await flush();
    expect([withTabs.textContent, alone.textContent]).toEqual(['Thuế', 'Thuế']);
    expect(withTabs.className).toBe('sr-only');
    expect(alone.className).not.toContain('sr-only');
  });
});

// Số trên thẻ trang chủ phải khớp số dòng khi bấm vào (quy ước ops-inbox.service). ADMIN thấy cả hai thẻ rút tiền nhưng tab
// mở mặc định ở hàng chờ duyệt, nên bấm thẻ "chờ chi" (đếm APPROVED) từng ra danh sách khác với số trên thẻ.
describe('PayoutAdminTab — mở từ thẻ ở Việc cần xử lý (ADMIN)', () => {
  const inbox = { '/admin/ops/inbox': { body: { generatedAt: '2026-10-14T03:00:00.000Z', items: [{ key: 'payouts', count: 2 }, { key: 'payoutsToPay', count: 5 }] } } };
  const listUrl = (api: ReturnType<typeof mockFetch>) => listUrls(api).at(-1)!;

  async function openFromCard(key: string) {
    const api = mockFetch({ ...inbox, ...LIST });
    vi.stubGlobal('fetch', vi.fn(api.fn));
    const inboxView = mount(<OpsInboxTab onOpen={() => undefined} />);
    await flush();
    click(inboxView.container.querySelector<HTMLButtonElement>(`[data-inbox="${key}"]`));
    mount(<PayoutAdminTab canReview />);
    await flush();
    return api;
  }

  it('thẻ "Lệnh rút ngân hàng cũ chờ chi" mở danh sách lọc APPROVED', async () => {
    expect(listUrl(await openFromCard('payoutsToPay'))).toContain('status=APPROVED');
  });

  it('thẻ "Lệnh rút ngân hàng cũ chờ duyệt" vẫn mở danh sách lọc REQUESTED, khối lệnh đứng trên bảng thuế', async () => {
    expect(listUrl(await openFromCard('payouts'))).toContain('status=REQUESTED');
    const tab = mounted.at(-1)!.container;
    const legacy = byText(tab, 'h3', 'Lệnh rút ngân hàng cũ')!;
    const month = tab.querySelector('[aria-label="Tháng báo cáo"]')!;
    expect(legacy.compareDocumentPosition(month) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('mở tab từ thanh menu (không qua thẻ) sau đó vẫn mặc định REQUESTED, không dính lần bấm thẻ trước', async () => {
    await openFromCard('payoutsToPay');
    const api = mockFetch(pending(2, 5));
    vi.stubGlobal('fetch', vi.fn(api.fn));
    mount(<PayoutAdminTab canReview />);
    await flush();
    expect(listUrl(api)).toContain('status=REQUESTED');
  });
});
