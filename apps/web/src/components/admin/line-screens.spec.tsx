// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReturnsTab } from '@/app/admin/_tabs/returns-tab';
import { adminNavGroups, adminTabs, navItemOf, searchTarget, staffTabs } from '@/app/admin/admin-tabs';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, pickRowMenu, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import { CustomerRefundsTab } from './customer-refunds-tab';
import { ReviewsTab } from './reviews-tab';
import { SubscriptionsTab } from './subscriptions-tab';

let mounted: Rendered[] = [];
const mount = async (ui: Parameters<typeof render>[0], routes: Parameters<typeof mockFetch>[0]) => {
  const api = mockFetch(routes);
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(ui);
  mounted.push(r);
  await flush(6);
  return { c: r.container, calls: api.calls };
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

const NOW = '2026-12-26T03:00:00.000Z';
const page = (data: unknown[], total = data.length) => ({ body: { data, meta: { page: 1, limit: 20, total } } });
const user = { id: 'u1', fullName: 'Khách Mẫu', phone: '0900000001' };
const ret = (id: string, over: Record<string, unknown> = {}) => ({
  id, orderId: `o-${id}`, userId: 'u1', reason: 'Chai bị rò', reasonLabel: 'Hàng lỗi', images: [], status: 'REQUESTED', refundMethod: 'WALLET', adminNote: null, reviewedBy: null, reviewedAt: null, createdAt: NOW,
  items: [{ orderItemId: 'i1', quantity: 1, orderedQuantity: 2, productName: 'Nước rửa chén', variationName: 'Chai 500ml', refundAmount: null }],
  order: { id: `o-${id}`, code: `TB-${id}`, total: 250000, status: 'DELIVERED', paymentMethod: 'COD' }, user, ...over,
});
const refund = (id: string, over: Record<string, unknown> = {}) => ({
  id, orderId: `o-${id}`, orderCode: `TB-${id}`, amount: 250000, phone: '0900000001', recipientName: 'Khách Mẫu', customerUserId: null, kind: 'END_CUSTOMER', userId: null, bankName: null, bankAccountNo: null,
  bankAccountName: null, method: 'MANUAL_TRANSFER', status: 'PENDING', reason: 'CANCELLED', completedAt: null, completedBy: null, bankRef: null, adminNote: null, createdAt: NOW, ...over,
});
const sub = (id: string, over: Record<string, unknown> = {}) => ({
  id, status: 'ACTIVE', pausedReason: null, quantity: 2, intervalWeeks: 4, nextRunAt: NOW, lastOrderId: null, createdAt: NOW, user,
  variation: { id: 'v1', name: 'Chai 500ml', sku: 'MAU-500', product: { id: 'p1', name: 'Nước rửa chén' } }, ...over,
});
const review = (id: string, over: Record<string, unknown> = {}) => ({
  id, rating: 5, comment: 'Thơm nhẹ', images: [], videoUrl: null, isVisible: true, isVerified: true, createdAt: NOW, source: 'APP', shopReplyText: null, user,
  product: { id: 'p1', name: 'Nước rửa chén', slug: 'x' }, ...over,
});
const MRR = { generatedAt: NOW, totalMrr: 1250000, totalActive: 3, rows: [{ group: 'refill', active: 3, paused: 1, mrr: 1250000, new30d: 2, cancelled30d: 1 }] };
const FUNNEL = { '/admin/reports/review-funnel': { body: { enabled: false } } };

/** Câu dài hơn 8 chữ đang nằm trên màn (cùng cách đếm với công cụ đếm chữ của chủ). */
const longTexts = (c: HTMLElement) => {
  const out: string[] = [];
  const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    if (walk.currentNode.parentElement?.tagName === 'OPTION') continue;
    const t = walk.currentNode.textContent!.trim();
    if (t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length > 8) out.push(t);
  }
  return out;
};
const badges = (row: ParentNode) => [...row.querySelectorAll('span')].filter((s) => /(^| )bg-\S+/.test(s.className)).length;

describe('Đổi trả: thẻ gọn, đủ thông tin', () => {
  it('không câu giải thích; một nhãn màu, phần còn lại là chữ thường vẫn đọc được trên dòng', async () => {
    const merchant = { id: 'o-2', code: 'TB-2', total: 250000, status: 'DELIVERED', paymentMethod: 'COD', fulfiller: 'MERCHANT', fulfillerStorefront: { title: 'Gian Mẫu' } };
    const { c } = await mount(<ReturnsTab />, { '/admin/return-requests': page([ret('1'), ret('2', { fullReturn: true, order: merchant, refundMethod: 'BANK', bankName: 'NH Mẫu', bankAccountNo: '000111', bankAccountName: 'KHACH' })]) });
    expect(longTexts(c)).toEqual([]);
    const row = c.querySelector<HTMLElement>('[data-return-id="2"]')!;
    expect(badges(row)).toBe(1);
    for (const t of ['TB-2', 'Chờ duyệt', '10:00 26/12/2026', 'Khách Mẫu', '0900000001', 'Đơn 250.000đ', 'Trả cả đơn', 'Gian Mẫu tự giao', 'Nước rửa chén · Chai 500ml', 'Trả 1/2', 'Hàng lỗi. Chai bị rò', 'NH Mẫu 000111 (KHACH)'])
      expect(row.textContent).toContain(t);
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Duyệt hoàn tiền', 'Từ chối']);
  });
});

describe('Hoàn tiền khách: một hàng lọc, cảnh báo tiền rút ngắn', () => {
  it('trạng thái là ô chọn gửi status; mỗi khoản một nhãn màu, loại khoản và phương thức là chữ thường', async () => {
    const { c, calls } = await mount(<CustomerRefundsTab />, { '/admin/customer-refunds': page([refund('1', { kind: 'CANCEL', userId: 'u1', bankName: 'NH Mẫu', bankAccountNo: '000111', bankAccountName: 'KHACH' })]) });
    expect(longTexts(c)).toEqual([]);
    const row = c.querySelector<HTMLElement>('[data-refund-id="1"]')!;
    expect(badges(row)).toBe(1);
    for (const t of ['250.000đ', 'Chờ chuyển khoản', 'TB-1', 'Huỷ đơn', 'Chuyển khoản tay', 'NH Mẫu · 000111 · KHACH', '10:00 26/12/2026']) expect(row.textContent).toContain(t);
    selectValue(c.querySelector('select[aria-label="Lọc theo trạng thái"]'), 'COMPLETED');
    await flush(6);
    expect(calls.at(-1)!.url).toContain('status=COMPLETED');
    expect(c.querySelector('button[aria-expanded]')!.textContent).toBe('Đã chuyển1');
  });

  it('khoản có thể đã hoàn tay: ô số tiền ghi "Còn phải hoàn"; khoản COD thường ghi "Số tiền hoàn"', async () => {
    const held = { status: 'UNVERIFIED', kind: 'RETURN', reason: 'RETURNED', userId: 'u1' };
    const { c } = await mount(<CustomerRefundsTab />, { '/admin/customer-refunds': page([refund('3', { ...held, refKey: 'cod-return-unverified', handRefundPossible: true }), refund('4', { ...held, refKey: 'cod-return-unverified' })]) });
    const label = (id: string) => c.querySelector(`[data-refund-id="${id}"] label`)!.textContent;
    expect(label('3')).toContain('Còn phải hoàn');
    expect(label('4')).toContain('Số tiền hoàn');
  });

  it('khoản chờ đối soát vẫn nhắc đối chiếu; đơn CTV không có tài khoản thì hộp xác nhận nói đúng: khách không được báo', async () => {
    const { c } = await mount(<CustomerRefundsTab />, {
      '/admin/customer-refunds/2/verify': { body: refund('2', { kind: 'OVERPAYMENT' }) },
      '/admin/customer-refunds?': page([refund('2', { status: 'UNVERIFIED', kind: 'OVERPAYMENT' })]),
    });
    const row = c.querySelector<HTMLElement>('[data-refund-id="2"]')!;
    expect(row.textContent).toContain('Khách chưa thấy');
    expect(row.textContent).toContain('Đối chiếu sao kê trước khi xác nhận');
    click(byText(row, 'button', 'Xác nhận tiền dư'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('khách cuối không có tài khoản và không được báo');
    expect(confirmDialog()!.textContent).not.toContain('khách được báo để chọn');
    answerConfirm(true);
    await flush(6);
    expect(c.querySelector('[role="status"]')!.textContent).toContain('Đã xác nhận tiền trả dư 250.000đ');
    expect(c.querySelector('[role="status"]')!.textContent).toContain('không được báo');
    expect(c.querySelector('[role="status"]')!.textContent).not.toContain('Khách được báo');
  });
});

describe('Gói định kỳ: một dòng tiền, một hàng lọc', () => {
  const routes = { '/admin/subscriptions/mrr': { body: MRR }, '/admin/subscriptions?': page([sub('1'), sub('2', { status: 'PAUSED', pausedReason: 'insufficient_wallet' })]) };
  it('"Tiền định kỳ mỗi tháng" thay chữ MRR, bấm mở số theo nhóm và bỏ nhóm toàn 0', async () => {
    const { c } = await mount(<SubscriptionsTab />, routes);
    expect(c.textContent).not.toContain('MRR');
    expect(longTexts(c)).toEqual([]);
    const money = byText(c, 'button', /^Tiền định kỳ mỗi tháng/)!;
    expect(money.textContent).toContain('1.250.000đ · 3 gói đang chạy');
    expect(c.querySelector('[data-group]')).toBeNull();
    click(money);
    expect([...c.querySelectorAll('[data-group]')].map((x) => x.textContent)).toEqual(['Refill1.250.000đ3 đang chạy · 30 ngày: mới 2, huỷ 1']);
  });

  it('ô lý do đi cùng "Tạm dừng"; đổi sang trạng thái khác thì bỏ lý do', async () => {
    const { c, calls } = await mount(<SubscriptionsTab />, routes);
    const list = () => new URL(calls.filter((x) => !x.url.includes('/mrr')).at(-1)!.url, 'http://x').searchParams;
    expect(c.querySelector('select')).toBeNull();
    click(byText(c, '[role="tab"]', 'Tạm dừng'));
    await flush(6);
    selectValue(c.querySelector('select'), 'system');
    await flush(6);
    expect([list().get('status'), list().get('pausedReason')]).toEqual(['PAUSED', 'system']);
    click(byText(c, '[role="tab"]', 'Tất cả'));
    await flush(6);
    expect([list().get('status'), list().get('pausedReason')]).toEqual([null, null]);
  });

  it('tải số tiền lỗi: báo lỗi có nút thử lại, danh sách vẫn dùng được', async () => {
    const { c } = await mount(<SubscriptionsTab />, { ...routes, '/admin/subscriptions/mrr': { status: 500, body: { message: 'x' } } });
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Không tải được tiền định kỳ');
    expect(c.querySelectorAll('article')).toHaveLength(2);
  });
});

describe('Đánh giá: nhập từ sàn trong nút Thêm, việc hiếm trong "⋯"', () => {
  it('mỗi dòng một nhãn màu và nhiều nhất hai nút; "Đã mua hàng", điểm cộng là chữ thường', async () => {
    const { c } = await mount(<ReviewsTab />, { ...FUNNEL, '/admin/reviews': page([review('1', { photoRewardPoints: 200, shopReplyText: 'Cảm ơn' }), review('2', { isVisible: false })]) });
    expect(longTexts(c)).toEqual([]);
    const [shown, hidden] = [...c.querySelectorAll('article')];
    expect(badges(shown!)).toBe(1);
    expect(shown!.textContent).toContain('Đã mua hàng · Đã cộng +200 điểm');
    expect([...shown!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Sửa trả lời', '']);
    expect([...hidden!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Hiện lại']);
    pickRowMenu(shown!, 'Gỡ trả lời');
    await flush();
    expect(confirmDialog()!.textContent).toContain('Gỡ câu trả lời của shop');
  });

  it('nhiều ảnh: số trên ảnh khớp số trong menu, "Ẩn đánh giá" đứng đầu menu', async () => {
    const imgs = [1, 2, 3].map((n) => `https://cdn.example.com/${n}.jpg`);
    const { c } = await mount(<ReviewsTab />, { ...FUNNEL, '/admin/reviews': page([review('1', { images: imgs, imageKeys: imgs }), review('2', { images: imgs.slice(0, 1), imageKeys: imgs.slice(0, 1) })]) });
    const [many, one] = [...c.querySelectorAll('article')];
    expect([...many!.querySelectorAll('[data-image-no]')].map((x) => x.textContent)).toEqual(['1', '2', '3']);
    expect(one!.querySelector('[data-image-no]')).toBeNull();
    click(many!.querySelector('button[aria-haspopup="menu"]'));
    expect([...document.body.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual(['Ẩn đánh giá', 'Đưa lên Trang chủ', 'Gỡ ảnh 1', 'Gỡ ảnh 2', 'Gỡ ảnh 3']);
  });

  it('đang soạn trả lời thì menu không có "Gỡ trả lời" để khỏi mất chữ', async () => {
    const { c } = await mount(<ReviewsTab />, { ...FUNNEL, '/admin/reviews': page([review('1', { shopReplyText: 'Cảm ơn' })]) });
    click(byText(c, 'button', 'Sửa trả lời'));
    click(c.querySelector('article button[aria-haspopup="menu"]'));
    expect([...document.body.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual(['Ẩn đánh giá']);
  });

  it('ẩn đánh giá đang chờ duyệt: trong lúc chờ máy chủ có chữ "Đang lưu…"', async () => {
    const { c } = await mount(<ReviewsTab />, { ...FUNNEL, '/admin/reviews': page([review('1', { isVisible: false, awaitingApproval: true })]) });
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    pickRowMenu(c.querySelector('article')!, 'Ẩn đánh giá');
    await flush();
    answerConfirm(true);
    await flush();
    expect(c.querySelector('article')!.textContent).toContain('Đang lưu…');
  });

  it('nút Thêm mở ngăn nhập từ sàn; đã dán dữ liệu thì hỏi trước khi đóng', async () => {
    const { c } = await mount(<ReviewsTab />, { ...FUNNEL, '/admin/reviews': page([review('1')]) });
    expect(c.querySelector('[data-testid="external-review-import"]')).toBeNull();
    click(byText(c, 'button', 'Thêm'));
    await flush();
    const drawer = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    typeInto(drawer.querySelector('textarea')!, '[{}]');
    await flush();
    click(drawer.querySelector('button[aria-label="Đóng"]'));
    await flush();
    expect(document.body.querySelector('[data-testid="external-review-import"]')).not.toBeNull();
    expect(confirmDialog()).not.toBeNull();
  });
});

describe('Menu: đổi trả và hoàn tiền chung một mục', () => {
  const labels = (perms: string[] | null) => {
    const allowed = perms ? staffTabs(perms) : adminTabs('off');
    return adminNavGroups(allowed, !perms, perms ?? []).flatMap((g) => g.items.map((i) => i.label));
  };
  it('chủ và người có cả hai quyền thấy một mục; người có một quyền giữ tên cũ', () => {
    for (const p of [null, ['CSKH', 'KE_TOAN']]) {
      expect(labels(p)).toContain('Đổi trả và hoàn tiền');
      expect(labels(p)).not.toContain('Hoàn tiền khách');
      expect(labels(p)).not.toContain('Đổi / Trả');
    }
    expect(labels(['KHO'])).toContain('Đổi / Trả');
    const kho = adminNavGroups(staffTabs(['KHO']), false, ['KHO']).flatMap((g) => g.items).find((i) => i.k === 'returns')!;
    expect(kho.keywords, 'gõ "đổi trả" không có dấu gạch vẫn ra mục').toContain('đổi trả');
    expect(labels(['KE_TOAN'])).toContain('Hoàn tiền khách');
    expect(navItemOf('customerRefunds', new Set(['returns', 'customerRefunds']))).toBe('returns');
    expect(navItemOf('customerRefunds', new Set(['customerRefunds']))).toBe('customerRefunds');
  });

  it('gõ "hoàn tiền", "tiền dư" mở tab Hoàn tiền; gõ "đổi trả" mở tab Đổi trả', () => {
    const both = new Set(['returns', 'customerRefunds'] as const);
    expect(searchTarget('returns', 'hoàn tiền', both).tab).toBe('customerRefunds');
    expect(searchTarget('returns', 'tien du', both).tab).toBe('customerRefunds');
    expect(searchTarget('returns', 'COD', both).tab).toBe('customerRefunds');
    for (const q of ['đổi trả', 'đổi']) expect(searchTarget('returns', q, both).tab).toBe('returns');
    expect(searchTarget('returns', 'hoàn tiền', new Set(['returns'] as const)).tab).toBe('returns');
  });
});
