// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, confirmDialog, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { unnamedControls } from '@/test-utils/a11y';
import { ApiError } from '@/lib/client-api';
import type { AccountMergePreview, AccountMergeSide, ZaloConflictCase } from '@/lib/admin-client';

const mocks = vi.hoisted(() => ({ list: vi.fn(), preview: vi.fn(), merge: vi.fn() }));
vi.mock('@/lib/admin-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-client')>()),
  listAccountMergeCases: mocks.list,
  previewAccountMerge: mocks.preview,
  mergeAccounts: mocks.merge,
}));

import { AccountMergePanel } from './account-merge-panel';

let mounted: Rendered[] = [];
const mount = (isAdmin: boolean) => {
  const r = render(<AccountMergePanel isAdmin={isAdmin} />);
  mounted.push(r);
  return r;
};
beforeEach(() => {
  mocks.list.mockReset();
  mocks.preview.mockReset();
  mocks.merge.mockReset();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

const side = (over: Partial<AccountMergeSide> = {}): AccountMergeSide => ({
  id: 's1',
  fullName: 'Lan Email',
  phone: null,
  email: 'lan@example.com',
  login: 'EMAIL',
  role: 'CUSTOMER',
  ctvRevoked: false,
  isBlocked: false,
  deleted: false,
  mergedIntoId: null,
  createdAt: '2026-11-20T03:00:00.000Z',
  orders: { count: 3, lastAt: '2026-11-28T03:00:00.000Z' },
  points: { standard: 1200, converted: 340, marketplace: 56, activeLots: 4, nextExpiry: '2027-01-15T03:00:00.000Z' },
  walletBalance: 150000,
  vouchers: { usable: 2, total: 5 },
  addresses: 2,
  ctv: { commissions: 7, commissionPending: 90000, affiliateLinks: 3, storefront: true },
  ...over,
});

const CASE: ZaloConflictCase = {
  sourceId: 's1',
  targetId: 't1',
  firstAt: '2026-11-29T03:00:00.000Z',
  lastAt: '2026-11-30T03:00:00.000Z',
  attempts: 4,
  source: side(),
  target: side({
    id: 't1',
    fullName: 'Lan Zalo',
    phone: '0912345678',
    email: null,
    login: 'ZALO',
    role: 'AFFILIATE',
    ctvRevoked: true,
    orders: { count: 9, lastAt: null },
    points: { standard: 10, converted: 20, marketplace: 30, activeLots: 1, nextExpiry: null },
    walletBalance: 0,
    vouchers: { usable: 0, total: 1 },
    addresses: 1,
    ctv: { commissions: 0, commissionPending: 0, affiliateLinks: 0, storefront: false },
  }),
};

const BAL = { pointsBalance: 1, pointsConvertedBalance: 2, pointsMarketplaceBalance: 3, walletBalance: 4000, cashbackPending: 500 };
const PLAN = '0123456789abcdef0123456789abcdef';

const READY: AccountMergePreview = {
  status: 'READY',
  sourceId: 's1',
  targetId: 't1',
  blockers: [],
  planHash: PLAN,
  tables: [
    { table: 'orders', label: 'Đơn hàng', moved: ['o1', 'o2', 'o3'], folded: [], stayed: [], stayedChanged: [], targetChanged: [], targetRemoved: [], created: [], inPlan: true },
    { table: 'cart_items', label: 'Món trong giỏ', moved: ['c1'], folded: ['c2', 'c3'], stayed: ['c9'], stayedChanged: [], targetChanged: ['c4'], targetRemoved: [], created: ['w1', 'w2'], inPlan: true },
  ],
  kept: [
    { table: 'refresh_tokens', label: 'Phiên đăng nhập', count: 2 },
    { table: 'audit', label: 'Nhật ký', count: null },
  ],
  balances: {
    before: { source: BAL, target: { ...BAL, walletBalance: 1000 } },
    after: { source: { ...BAL, walletBalance: 0 }, target: { ...BAL, walletBalance: 5000 } },
  },
  profileFilled: ['fullName', 'dob'],
  sourceCleared: ['phone'],
};

const BLOCKED: AccountMergePreview = {
  ...READY,
  status: 'BLOCKED',
  planHash: null,
  tables: [],
  balances: null,
  blockers: [
    { code: 'PENDING_PAYOUT', message: 'Tài khoản Email còn lệnh rút tiền đang chờ.' },
    { code: 'OPEN_ORDER', message: 'Tài khoản Email còn đơn đang giao.' },
  ],
};

async function open(isAdmin = true, cases: ZaloConflictCase[] = [CASE]) {
  mocks.list.mockResolvedValue(cases);
  const r = mount(isAdmin);
  await flush();
  return r.container;
}

const btn = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text) ?? null;

async function previewReady(root: HTMLElement) {
  mocks.preview.mockResolvedValue(READY);
  click(btn(root, 'Xem trước gộp'));
  await flush();
}

describe('AccountMergePanel: danh sách ca', () => {
  it('danh sách rỗng: nói rõ không có ca nào', async () => {
    const root = await open(true, []);
    expect(root.textContent).toContain('Không có tài khoản nào cần gộp.');
    expect(root.querySelector('article')).toBeNull();
  });

  it('đang tải: khung xương, chưa nói là không có ca nào', () => {
    mocks.list.mockReturnValue(new Promise(() => undefined));
    const r = mount(true);
    expect(r.container.querySelector('[role="status"][aria-busy="true"]')).not.toBeNull();
    expect(r.container.textContent).not.toContain('Không có tài khoản nào cần gộp.');
  });

  it('lỗi tải: một dòng lỗi kèm nút Thử lại', async () => {
    mocks.list.mockRejectedValue(new ApiError('Hệ thống đang bận, bạn thử lại sau ít giây nhé.', 503));
    const r = mount(true);
    await flush();
    expect(r.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(btn(r.container, 'Thử lại')).not.toBeNull();
  });

  it('một ca: hiện cả hai bên với đơn, điểm, ví, voucher, địa chỉ, CTV', async () => {
    const root = await open();
    const text = root.textContent ?? '';
    expect(text).toContain('Zalo khách muốn gắn đã thuộc tài khoản khác.');
    expect(text).toContain('Khách bấm gắn Zalo 4 lần');
    expect(text).toContain('Tài khoản Email (sẽ gộp đi)');
    expect(text).toContain('Tài khoản Zalo (giữ lại)');
    const [email, zalo] = Array.from(root.querySelectorAll('article > div > div')).map((d) => d.textContent ?? '');
    expect(email).toContain('Lan Email');
    expect(email).toContain('lan@example.com');
    expect(email).toContain('Đơn hàng: 3 (gần nhất 28/11/2026)');
    expect(email).toContain('Điểm Xanh: 1.200 · 340 quy từ xu cũ · 56 đơn sàn');
    expect(email).toContain('Lô điểm còn hạn: 4 (hạn gần nhất 15/01/2027)');
    expect(email).toContain('Ví: 150.000đ');
    expect(email).toContain('Voucher: 2 dùng được / 5');
    expect(email).toContain('Địa chỉ: 2');
    expect(email).toContain('hoa hồng 7 khoản (chờ 90.000đ) · 3 link · có gian hàng');
    expect(zalo).toContain('Lan Zalo');
    expect(zalo).toContain('0912345678');
    expect(zalo).toContain('Đơn hàng: 9');
    expect(zalo).toContain('CTV · đã thu hồi');
    expect(zalo).toContain('không có gian hàng');
    expect(unnamedControls(root)).toEqual([]);
  });

  it('CSKH (không phải admin): đọc được, không có nút Xem trước gộp / Gộp, có dòng báo admin', async () => {
    const root = await open(false);
    expect(root.textContent).toContain('Lan Zalo');
    expect(root.textContent).toContain('Báo admin để gộp');
    expect(btn(root, 'Xem trước gộp')).toBeNull();
    expect(btn(root, 'Gộp')).toBeNull();
    expect(root.querySelectorAll('button')).toHaveLength(0);
  });

  it('admin: không có dòng báo admin, chưa có nút Gộp trước khi xem trước', async () => {
    const root = await open();
    expect(root.textContent).not.toContain('Báo admin để gộp');
    expect(btn(root, 'Xem trước gộp')).not.toBeNull();
    expect(btn(root, 'Gộp')).toBeNull();
  });
});

describe('AccountMergePanel: xem trước', () => {
  it.each([
    [{ claims: 2, points: 150_000 }, true],
    [{ claims: 0, points: 0 }, false],
  ])('điểm đơn sàn bị bớt vì vượt trần tháng %j: báo trước khi gộp = %s', async (scanPointsCut, shown) => {
    const root = await open();
    mocks.preview.mockResolvedValue({ ...READY, scanPointsCut });
    click(btn(root, 'Xem trước gộp'));
    await flush();
    expect((root.textContent ?? '').includes('vượt trần tháng: 2 mã chưa cộng bớt 150.000 điểm và chuyển chờ duyệt.')).toBe(shown);
    expect((root.textContent ?? '').includes('vượt trần tháng')).toBe(shown);
  });

  it('READY: bảng đếm theo bảng, số dư trước → sau, phần ở lại, hồ sơ điền thêm, mã xem trước và nút Gộp', async () => {
    const root = await open();
    await previewReady(root);
    expect(mocks.preview).toHaveBeenCalledTimes(1);
    expect(mocks.preview).toHaveBeenCalledWith('s1', 't1');
    const rows = Array.from(root.querySelectorAll('details'));
    expect(rows).toHaveLength(2);
    expect(rows[0]!.querySelector('summary')!.textContent).toBe('Đơn hàngchuyển 3gộp vào dòng có sẵn 0ở lại 0đích đổi 0tạo mới 0');
    expect(rows[1]!.querySelector('summary')!.textContent).toBe('Món trong giỏchuyển 1gộp vào dòng có sẵn 2ở lại 1đích đổi 1tạo mới 2');
    expect(rows[1]!.textContent).toContain('c2\nc3');
    const text = root.textContent ?? '';
    expect(text).toContain('Ví: 4.000đ → 0đ');
    expect(text).toContain('Ví: 1.000đ → 5.000đ');
    expect(text).toContain('Hoàn tiền chờ: 500đ → 500đ');
    expect(text).toContain('Phiên đăng nhập: 2');
    expect(text).toContain('Nhật ký: không đếm');
    expect(text).toContain('Hồ sơ Zalo được điền thêm từ tài khoản Email: tên, ngày sinh.');
    expect(text).toContain('Tài khoản Email bị bỏ (không sang tài khoản Zalo vì nó đã có): số điện thoại.');
    expect(text).toContain('Mã xem trước: 01234567');
    expect(text).not.toContain(PLAN);
    expect(btn(root, 'Gộp')).not.toBeNull();
    expect(unnamedControls(root)).toEqual([]);
  });

  it('BLOCKED: liệt kê lý do chặn, không có nút Gộp', async () => {
    const root = await open();
    mocks.preview.mockResolvedValue(BLOCKED);
    click(btn(root, 'Xem trước gộp'));
    await flush();
    expect(root.textContent).toContain('Tài khoản Email còn lệnh rút tiền đang chờ.');
    expect(root.textContent).toContain('Tài khoản Email còn đơn đang giao.');
    expect(btn(root, 'Gộp')).toBeNull();
  });

  it('ALREADY_MERGED: báo đã gộp và tải lại danh sách', async () => {
    const root = await open();
    mocks.preview.mockResolvedValue({ ...READY, status: 'ALREADY_MERGED', planHash: null, tables: [], balances: null });
    click(btn(root, 'Xem trước gộp'));
    await flush();
    expect(root.textContent).toContain('đã được gộp rồi');
    expect(btn(root, 'Gộp')).toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it('lỗi khi xem trước: hiện lời lỗi, không có nút Gộp', async () => {
    const root = await open();
    mocks.preview.mockRejectedValue(new ApiError('Hệ thống đang bận, bạn thử lại sau ít giây nhé.', 503));
    click(btn(root, 'Xem trước gộp'));
    await flush();
    expect(root.querySelector('article [role="alert"]')).not.toBeNull();
    expect(btn(root, 'Gộp')).toBeNull();
  });

  it('bấm Xem trước gộp hai lần sát nhau: chỉ gọi API một lần', async () => {
    const root = await open();
    mocks.preview.mockResolvedValue(READY);
    const b = btn(root, 'Xem trước gộp');
    click(b);
    click(b);
    await flush();
    expect(mocks.preview).toHaveBeenCalledTimes(1);
  });
});

describe('AccountMergePanel: gộp', () => {
  const dialogInput = () => confirmDialog()!.querySelector('textarea');
  const accept = () => confirmDialog()!.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!;

  it('gõ "ok": nút xác nhận vẫn khoá; gõ "gộp": mở và gọi mergeAccounts đúng một lần kể cả bấm đôi', async () => {
    const root = await open();
    await previewReady(root);
    mocks.merge.mockResolvedValue({ status: 'MERGED', sourceId: 's1', targetId: 't1', planHash: PLAN, moved: 12 });

    const gop = btn(root, 'Gộp');
    click(gop);
    click(gop);
    await flush();
    expect(confirmDialog()).not.toBeNull();
    expect(confirmDialog()!.textContent).toContain('Không hoàn tác được');
    expect(confirmDialog()!.textContent).toContain('Không gửi tin nào cho khách');
    expect(mocks.merge).not.toHaveBeenCalled();

    typeInto(dialogInput(), 'ok');
    expect(accept().disabled).toBe(true);
    expect(confirmDialog()!.querySelector('[data-input-error]')).not.toBeNull();

    typeInto(dialogInput(), 'gộp');
    expect(accept().disabled).toBe(false);
    const acceptBtn = accept();
    click(acceptBtn);
    click(acceptBtn);
    await flush();

    expect(mocks.merge).toHaveBeenCalledTimes(1);
    expect(mocks.merge).toHaveBeenCalledWith({ sourceId: 's1', targetId: 't1', planHash: PLAN, confirm: 'gộp' });
  });

  it('thành công: lời báo, bỏ bản xem trước, tải lại danh sách ca và danh sách người dùng', async () => {
    const root = await open();
    await previewReady(root);
    mocks.merge.mockResolvedValue({ status: 'MERGED', sourceId: 's1', targetId: 't1', planHash: PLAN, moved: 12 });
    mocks.list.mockResolvedValue([]);
    click(btn(root, 'Gộp'));
    await flush();
    typeInto(dialogInput(), 'GOP');
    click(accept());
    await flush(8);
    expect(mocks.list).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain('Đã gộp tài khoản Email vào tài khoản Zalo "Lan Zalo". Đã chuyển 12 dòng dữ liệu.');
    expect(root.querySelector('article')).toBeNull();
  });

  it('huỷ hộp xác nhận: không gọi mergeAccounts và nút Gộp bấm lại được', async () => {
    const root = await open();
    await previewReady(root);
    click(btn(root, 'Gộp'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(mocks.merge).not.toHaveBeenCalled();
    click(btn(root, 'Gộp'));
    await flush();
    expect(confirmDialog()).not.toBeNull();
  });

  it.each([
    ['ACCOUNT_MERGE_PLAN_CHANGED', 'Dữ liệu của hai tài khoản đã đổi từ lúc xem trước. Bấm "Xem trước gộp" lại rồi gộp.'],
    ['ACCOUNT_MERGE_BLOCKED', 'Tài khoản Email đang là CTV hoặc người bán. Cần xử lý tay.'],
  ])('409 %s: bỏ bản xem trước (mất nút Gộp) và hiện lời của máy chủ', async (code, message) => {
    const root = await open();
    await previewReady(root);
    mocks.merge.mockRejectedValue(new ApiError(message, 409, code));
    click(btn(root, 'Gộp'));
    await flush();
    typeInto(dialogInput(), 'gop');
    click(accept());
    await flush();
    expect(root.querySelector('article [role="alert"]')!.textContent).toBe(message);
    expect(btn(root, 'Gộp')).toBeNull();
    expect(root.querySelector('details')).toBeNull();
    expect(btn(root, 'Xem trước gộp')).not.toBeNull();
  });

  it('lỗi khác (503 bận): hiện lời lỗi và giữ bản xem trước để thử lại', async () => {
    const root = await open();
    await previewReady(root);
    mocks.merge.mockRejectedValue(new ApiError('Hệ thống đang bận, bạn thử lại sau ít giây nhé.', 503));
    click(btn(root, 'Gộp'));
    await flush();
    typeInto(dialogInput(), 'gộp');
    click(accept());
    await flush();
    expect(root.querySelector('article [role="alert"]')).not.toBeNull();
    expect(btn(root, 'Gộp')).not.toBeNull();
    expect(byText(root, 'summary', 'Đơn hàng')).not.toBeNull();
  });
});
