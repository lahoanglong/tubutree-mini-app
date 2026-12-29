// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsersTab } from './users-tab';
import { writeSection } from '@/components/admin/section-hash';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';

const USER = { id: 'u1', fullName: 'Nguyễn An', phone: '0944444444', role: 'CUSTOMER', pointsBalance: 12, createdAt: '2026-09-01T00:00:00.000Z' };
const DELETION = {
  id: 'del-1',
  userId: 'u9',
  reason: 'Không dùng nữa',
  status: 'PENDING',
  adminNote: null,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  user: { id: 'u9', fullName: 'Lê Bình', phone: '0955555555', role: 'CUSTOMER', walletBalance: 0, pointsConvertedBalance: 0, cashbackPending: 0, createdAt: '2026-01-01T00:00:00.000Z' },
  blockers: [],
};
const side = (id: string, fullName: string) => ({
  id,
  fullName,
  email: null,
  phone: null,
  role: 'CUSTOMER',
  isBlocked: false,
  deleted: false,
  mergedIntoId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  orders: { count: 0, lastAt: null },
  points: { standard: 0, converted: 0, marketplace: 0, activeLots: 0, nextExpiry: null },
  walletBalance: 0,
  vouchers: { usable: 0, total: 0 },
  addresses: 0,
  ctvRevoked: false,
  ctv: { commissions: 0, commissionPending: 0, affiliateLinks: 0, storefront: false },
});
const CASE = { sourceId: 's1', targetId: 't1', attempts: 2, lastAt: '2026-10-01T00:00:00.000Z', source: side('s1', 'Mail An'), target: side('t1', 'Zalo An') };

let mounted: Rendered[] = [];
let calls: { url: string }[] = [];
function stub(over: { deletions?: { status?: number; body: unknown }; cases?: { status?: number; body: unknown } } = {}) {
  const m = mockFetch({
    '/admin/account-deletion-requests': over.deletions ?? { body: [DELETION, { ...DELETION, id: 'del-2' }] },
    '/admin/account-merge': over.cases ?? { body: [CASE] },
    '/admin/users': { body: { data: [USER], meta: { page: 1, limit: 20, total: 1 }, guestCount: 7 } },
  });
  calls = m.calls;
  vi.stubGlobal('fetch', vi.fn(m.fn));
}
const open = async (isAdmin = true, hash = '') => {
  window.history.replaceState(null, '', `/admin?tab=users${hash}`);
  const r = render(<UsersTab isAdmin={isAdmin} />);
  mounted.push(r);
  await flush();
  return r.container;
};
const tabs = (c: HTMLElement) => [...c.querySelectorAll('[role="tablist"][aria-label="Mục Người dùng"] [role="tab"]')];
const tab = (c: HTMLElement, name: string) => tabs(c).find((t) => t.textContent!.startsWith(name))!;
const openMenu = (c: HTMLElement) => {
  click(byText(c, 'button[aria-haspopup="menu"]', 'Thêm'));
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
};

beforeEach(() => stub());
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  window.history.replaceState(null, '', '/admin');
  vi.unstubAllGlobals();
});

describe('Người dùng: một hàng tab con', () => {
  it('chủ thấy ba tab kèm số chờ; mở sẵn Danh sách, hai khối kia không nằm trên danh sách', async () => {
    const c = await open();
    expect(tabs(c).map((t) => t.textContent)).toEqual(['Danh sách', 'Yêu cầu xoá2', 'Gộp tài khoản1']);
    expect(tab(c, 'Danh sách').getAttribute('aria-selected')).toBe('true');
    expect(c.textContent).toContain('Nguyễn An');
    expect(c.querySelector('#account-deletions')).toBeNull();
    expect(c.querySelector('article')).toBeNull();
  });

  it('bấm tab mở đúng khối và ghi dấu # lên URL; quay lại Danh sách thì chữ đang gõ còn nguyên', async () => {
    const c = await open();
    typeInto(c.querySelector('input[type="search"]'), '0944');
    click(tab(c, 'Yêu cầu xoá'));
    await flush();
    expect(window.location.hash).toBe('#account-deletions');
    expect(c.querySelector('#account-deletions')!.textContent).toContain('Lê Bình');
    click(tab(c, 'Gộp tài khoản'));
    await flush();
    expect(window.location.hash).toBe('#account-merge');
    expect(c.querySelector('article')!.textContent).toContain('Zalo An');
    click(tab(c, 'Danh sách'));
    await flush();
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?tab=users');
    expect(c.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('0944');
  });

  it('link có dấu # mở thẳng khối đó, và đổi được khi màn đang mở sẵn', async () => {
    const c = await open(true, '#account-deletions');
    expect(tab(c, 'Yêu cầu xoá').getAttribute('aria-selected')).toBe('true');
    act(() => writeSection('account-merge'));
    expect(tab(c, 'Gộp tài khoản').getAttribute('aria-selected')).toBe('true');
  });

  it('không báo thiếu quyền khi link không trỏ tới mục đó, hoặc quản trị viên mở link', async () => {
    expect((await open(false)).querySelector('[data-denied-section]')).toBeNull();
    expect((await open(true, '#account-deletions')).querySelector('[data-denied-section]')).toBeNull();
  });

  it('nhân viên CSKH không có tab Yêu cầu xoá, không gọi API đó, mở bằng link thì được báo thiếu quyền; vẫn thấy ca gộp nhưng không có nút gộp', async () => {
    const c = await open(false, '#account-deletions');
    expect(tabs(c).map((t) => t.textContent)).toEqual(['Danh sách', 'Gộp tài khoản1']);
    expect(tab(c, 'Danh sách').getAttribute('aria-selected')).toBe('true');
    expect(calls.some((x) => x.url.includes('account-deletion-requests'))).toBe(false);
    expect(c.querySelector('[data-denied-section]')?.textContent).toBe('Bạn chưa có quyền mở Yêu cầu xoá. Chỉ quản trị viên mở được.');
    expect(byText(c, 'button[aria-haspopup="menu"]', 'Thêm')).toBeNull();
    click(tab(c, 'Gộp tài khoản'));
    await flush();
    expect(c.querySelector('[data-denied-section]')).toBeNull();
    expect(c.textContent).toContain('Báo admin để gộp.');
    expect(byText(c, 'button', 'Xem trước gộp')).toBeNull();
  });

  it('nhân viên CSKH vẫn bật và tắt được khách vãng lai', async () => {
    const c = await open(false);
    typeInto(c.querySelector('input[type="search"]'), '0944444444');
    act(() => c.querySelector<HTMLFormElement>('form[role="search"]')!.requestSubmit());
    await flush();
    click(byText(c, 'button[aria-pressed="false"]', 'Khách vãng lai (7)'));
    await flush();
    expect(calls.at(-1)!.url).toMatch(/guests/);
    click(byText(c, 'button[aria-pressed="true"]', 'Khách vãng lai (7)'));
    await flush();
    expect(byText(c, 'button[aria-pressed="false"]', 'Khách vãng lai (7)')).not.toBeNull();
  });

  it('không có việc chờ thì tab không kèm số, khối Gộp nói rõ là trống', async () => {
    stub({ deletions: { body: [] }, cases: { body: [] } });
    const c = await open();
    expect(tabs(c).map((t) => t.textContent)).toEqual(['Danh sách', 'Yêu cầu xoá', 'Gộp tài khoản']);
    click(tab(c, 'Gộp tài khoản'));
    await flush();
    expect(c.textContent).toContain('Không có tài khoản nào cần gộp.');
  });

  it('không đếm được số chờ thì tab báo dấu "!" thay vì im lặng như không có việc', async () => {
    stub({ deletions: { status: 500, body: {} }, cases: { status: 500, body: {} } });
    const c = await open();
    expect(tabs(c).map((t) => t.textContent)).toEqual(['Danh sách', 'Yêu cầu xoá!', 'Gộp tài khoản!']);
  });
});

describe('Người dùng: nút "Thêm"', () => {
  it('gom cấp vai trò, xuất CSV và khách vãng lai; màn không còn khối gập', async () => {
    const c = await open();
    expect(c.querySelector('details')).toBeNull();
    expect(openMenu(c).map((i) => i.textContent)).toEqual(['Cấp vai trò theo SĐT', 'Xuất CSV người dùng', 'Hiện khách vãng lai (7)']);
  });

  it('"Cấp vai trò theo SĐT" mở ngăn bên; gõ dở mà đóng thì hỏi trước', async () => {
    const c = await open();
    click(openMenu(c)[0]!);
    await flush();
    const drawer = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(drawer.textContent).toContain('Cấp vai trò theo SĐT');
    typeInto(drawer.querySelector('input[placeholder^="SĐT"]'), '0955555555');
    click(drawer.querySelector('[aria-label="Đóng"]'));
    await flush();
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain('Bỏ thay đổi');
  });

  it('bật khách vãng lai thì có chip để tắt và lời giải thích; tắt thì cả hai biến mất', async () => {
    const c = await open();
    click(openMenu(c)[2]!);
    await flush();
    expect(calls.at(-1)!.url).toMatch(/guests/);
    const chip = byText(c, 'button[aria-pressed="true"]', 'Khách vãng lai (7)')!;
    expect(c.textContent).toContain('không tính vào số người dùng');
    click(chip);
    await flush();
    expect(byText(c, 'button[aria-pressed]', 'Khách vãng lai')).toBeNull();
    expect(c.textContent).not.toContain('không tính vào số người dùng');
  });
});
