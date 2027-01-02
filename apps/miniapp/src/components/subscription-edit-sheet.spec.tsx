import { useState } from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  openSnackbar: vi.fn(), updateSubscription: vi.fn(), getAddresses: vi.fn(), getWallet: vi.fn(), onClose: vi.fn(),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/subscriptions-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  updateSubscription: mocks.updateSubscription,
}));
vi.mock('../services/shop-api', () => ({ getAddresses: mocks.getAddresses }));
vi.mock('../services/account-api', () => ({ getWallet: mocks.getWallet }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import { getErrorMessage, getLoadErrorMessage } from '../services/api';
import { HttpError } from '../services/http';
import { LOCK_REFRESH_WAIT_MS } from '../utils/settle-within';
import { SubscriptionEditSheet, subscriptionPatch } from './subscription-edit-sheet';

const SUB = {
  id: 's1', quantity: 2, intervalWeeks: 4, status: 'ACTIVE' as const, nextRunAt: '2026-11-07T03:00:00.000Z',
  addressId: 'a1', paymentMethod: 'COD' as const, lastOrderId: 'o1', lastOrderAt: '2026-10-10T03:00:00.000Z',
  productName: 'Nước xả vải Tubu', variationName: 'Hương sả', thumbnail: null, slug: 'nxv', unitPrice: 80000, effectiveDiscountPct: 0.14,
};

function renderSheet(sub = SUB, qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  return render(<QueryClientProvider client={qc}><SubscriptionEditSheet sub={sub} onClose={mocks.onClose} /></QueryClientProvider>);
}

const ADDR = (id: string, street: string) => ({
  id, recipient: 'Lan', phone: '0900000000', province: 'HCM', district: 'Q.1', ward: 'P.1', street, isDefault: id === 'a1',
});
const ADDRS = [ADDR('a1', '1 Lê Lợi'), ADDR('a2', '9 Hai Bà Trưng')];
// `code` là mã lỗi nghiệp vụ API gắn vào body: 409 trùng gói cùng địa chỉ mang SUBSCRIPTION_DUPLICATE (khách tự đổi địa chỉ được nên sheet ở lại), 409 không mã là gói vừa đổi (sheet đóng).
const serverError = (message: string, status = 409, code?: string) =>
  new HttpError(message, undefined, { status, data: { message, ...(code ? { code } : {}) } } as never);
const DUPLICATE = 'SUBSCRIPTION_DUPLICATE';
const DUPLICATE_MESSAGE = 'Bạn đã có gói giao định kỳ "Nước xả vải Tubu" tới địa chỉ này, hãy sửa gói đó hoặc chọn địa chỉ khác.';

describe('SubscriptionEditSheet: phân loại đặt bằng tên món', () => {
  it('mô tả sheet chỉ ghi tên một lần', async () => {
    mocks.getAddresses.mockResolvedValue([]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
    renderSheet({ ...SUB, productName: 'Hoa ly trắng', variationName: 'Hoa ly trắng' });
    await screen.findByRole('group', { name: 'Chu kỳ giao' });
    expect(screen.getByText('Hoa ly trắng')).toBeInTheDocument();
  });
});

describe('SubscriptionEditSheet: đổi chu kỳ giao (Q22)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-20T05:00:00.000Z') });
    mocks.getAddresses.mockResolvedValue([]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
  });
  afterEach(() => vi.useRealTimers());

  it('có đúng 4 lựa chọn 4/6/8/10 tuần, chu kỳ hiện tại được chọn sẵn', async () => {
    renderSheet();
    const group = await screen.findByRole('group', { name: 'Chu kỳ giao' });
    const options = within(group).getAllByRole('button');
    expect(options.map((o) => o.textContent)).toEqual(['4 tuần', '6 tuần', '8 tuần', '10 tuần']);
    expect(within(group).getByRole('button', { name: '4 tuần' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('chọn 6 tuần → hiện ngày giao kế mới (đơn gần nhất + 6 tuần) trước khi lưu, rồi PATCH chỉ có intervalWeeks', async () => {
    mocks.updateSubscription.mockResolvedValue({ ...SUB, intervalWeeks: 6 });
    renderSheet();
    const save = await screen.findByRole('button', { name: 'Lưu thay đổi' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '6 tuần' }));
    expect(screen.getByText('Lần giao kế tiếp: 21/11/2026')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { intervalWeeks: 6 }));
  });

  it('chọn lại đúng chu kỳ cũ → hết thay đổi, nút lưu tắt, không hiện ngày mới', async () => {
    renderSheet();
    fireEvent.click(await screen.findByRole('button', { name: '8 tuần' }));
    fireEvent.click(screen.getByRole('button', { name: '4 tuần' }));
    expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();
    expect(screen.queryByText(/Lần giao kế tiếp/)).toBeNull();
  });

  it('gói tạm dừng: hiện ngày giao kế như gói đang chạy và nói rõ ngày chỉ đổi khi ngày đó đã qua lúc bật lại', async () => {
    renderSheet({ ...SUB, status: 'PAUSED' as never });
    fireEvent.click(await screen.findByRole('button', { name: '10 tuần' }));
    expect(screen.getByText('Lần giao kế tiếp: 19/12/2026')).toBeInTheDocument();
    expect(
      screen.getByText('Đang tạm dừng: nếu ngày này đã qua khi bật lại, kỳ giao tính từ ngày bật lại.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/được tính lại khi bạn bật lại gói/)).toBeNull();
  });

  it('subscriptionPatch: gửi intervalWeeks chỉ khi đổi, cùng các trường khác', () => {
    const next = { quantity: 2, addressId: 'a1', paymentMethod: 'COD' as const, intervalWeeks: 4 };
    expect(subscriptionPatch(SUB, next)).toEqual({});
    expect(subscriptionPatch(SUB, { ...next, intervalWeeks: 8 })).toEqual({ intervalWeeks: 8 });
    expect(subscriptionPatch(SUB, { ...next, quantity: 3, intervalWeeks: 8 })).toEqual({ quantity: 3, intervalWeeks: 8 });
  });
});

describe('SubscriptionEditSheet: lỗi tải địa chỉ có lối Thử lại (W61A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
  });

  it('tải địa chỉ lỗi: vùng role=alert ghi lời lỗi + nút Thử lại, không vẽ nhóm địa chỉ trống; bấm Thử lại tải lại và hiện danh sách', async () => {
    const err = serverError('Máy chủ đang bận', 500);
    mocks.getAddresses.mockRejectedValueOnce(err).mockResolvedValue(ADDRS);
    renderSheet();
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(getLoadErrorMessage(err))).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Giao tới' })).toBeNull();
    expect(screen.queryAllByRole('radio', { name: /Lê Lợi/ })).toHaveLength(0);

    fireEvent.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /1 Lê Lợi/ })).toHaveAttribute('aria-checked', 'true');
    expect(mocks.getAddresses).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('bấm Thử lại: vùng lỗi và nút đứng yên (giữ focus, giữ chữ lỗi cũ), nút báo bận, bấm thêm không gửi lượt tải thứ ba, không có nhóm địa chỉ trống', async () => {
    let release!: (v: unknown) => void;
    const first = serverError('Máy chủ đang bận', 500);
    mocks.getAddresses.mockRejectedValueOnce(first).mockReturnValueOnce(new Promise((r) => { release = r; }));
    renderSheet();
    const alert = await screen.findByRole('alert');
    const retry = within(alert).getByRole('button', { name: 'Thử lại' });
    expect(retry).not.toHaveAttribute('aria-busy');
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(retry).toHaveAttribute('aria-busy', 'true'));
    expect(screen.getByRole('alert')).toBe(alert);
    expect(alert).toHaveTextContent(getLoadErrorMessage(first));
    expect(retry).toHaveFocus();
    expect(screen.queryByRole('radiogroup', { name: 'Giao tới' })).toBeNull();
    fireEvent.click(retry);
    expect(mocks.getAddresses).toHaveBeenCalledTimes(2);

    release(ADDRS);
    expect(await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Thử lại mà vẫn lỗi: vùng lỗi không chớp mất (cùng một phần tử), nút hết bận, chữ lỗi mới; Thử lại lần hai hiện danh sách', async () => {
    let fail!: (e: unknown) => void;
    mocks.getAddresses
      .mockRejectedValueOnce(serverError('Máy chủ đang bận', 500))
      .mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValue(ADDRS);
    renderSheet();
    const alert = await screen.findByRole('alert');
    const retry = within(alert).getByRole('button', { name: 'Thử lại' });
    fireEvent.click(retry);
    await waitFor(() => expect(retry).toHaveAttribute('aria-busy', 'true'));

    fail(serverError('Máy chủ vẫn bận', 504));
    await waitFor(() => expect(retry).not.toHaveAttribute('aria-busy'));
    expect(screen.getByRole('alert')).toBe(alert);
    expect(within(alert).getByRole('button', { name: 'Thử lại' })).toBe(retry);
    expect(screen.queryByRole('radiogroup', { name: 'Giao tới' })).toBeNull();

    fireEvent.click(retry);
    expect(await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ })).toBeInTheDocument();
    expect(mocks.getAddresses).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tải địa chỉ quá hạn: nói "tải chậm" (lời của màn tải), không nói "chưa rõ đã xong chưa" (lời của nút bấm)', async () => {
    const timeout = new HttpError('timeout of 15000ms exceeded', 'ECONNABORTED');
    mocks.getAddresses.mockRejectedValue(timeout);
    renderSheet();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Tải chậm quá, thử lại nhé.');
    expect(alert).toHaveTextContent(getLoadErrorMessage(timeout));
    expect(alert).not.toHaveTextContent(getErrorMessage(timeout));
  });

  it('đã có danh sách trong bộ nhớ mà lần làm mới nền lỗi: vẫn hiện danh sách, không phủ bằng vùng lỗi', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    qc.setQueryData(['addresses'], ADDRS);
    mocks.getAddresses.mockRejectedValue(serverError('Máy chủ đang bận', 500));
    renderSheet(SUB, qc);
    await waitFor(() => expect(qc.getQueryState(['addresses'])?.status).toBe('error'));
    expect(screen.getByRole('radio', { name: /9 Hai Bà Trưng/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SubscriptionEditSheet: khoá khi đang lưu và báo lỗi lưu (W61A)', () => {
  const group = () => screen.getByRole('group', { name: 'Chu kỳ giao' });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAddresses.mockResolvedValue(ADDRS);
    mocks.getWallet.mockResolvedValue({ walletBalance: 50000 });
  });

  async function startSave() {
    renderSheet();
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  }

  it('đang lưu: nút lưu báo bận; số lượng, chu kỳ, địa chỉ đều khoá và bấm không đổi lựa chọn', async () => {
    mocks.updateSubscription.mockReturnValue(new Promise(() => {}));
    await startSave();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toHaveAttribute('aria-busy', 'true'));

    const chips = within(group()).getAllByRole('button');
    expect(chips).toHaveLength(4);
    chips.forEach((c) => expect(c).toBeDisabled());
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(ADDRS.length);
    radios.forEach((r) => expect(r).toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByRole('button', { name: 'Tăng số lượng' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Giảm số lượng' })).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(within(group()).getByRole('button', { name: '6 tuần' }));
    fireEvent.click(screen.getByRole('radio', { name: /9 Hai Bà Trưng/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    expect(within(group()).getByRole('button', { name: '4 tuần' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group()).getByRole('button', { name: '6 tuần' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('radio', { name: /9 Hai Bà Trưng/ })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('đang lưu: nút Đóng ẩn đi và phím Escape không đóng sheet giữa lúc PATCH đang bay; lưu xong mới đóng một lần', async () => {
    let finish!: () => void;
    mocks.updateSubscription.mockReturnValue(new Promise((r) => { finish = () => r({ ...SUB, quantity: 3 }); }));
    await startSave();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toHaveAttribute('aria-busy', 'true'));
    expect(screen.queryByRole('button', { name: 'Đóng' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(mocks.onClose).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(mocks.onClose).toHaveBeenCalledTimes(1));
  });

  it('chưa lưu: nút Đóng và Escape vẫn đóng sheet như cũ', async () => {
    renderSheet();
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(mocks.onClose).toHaveBeenCalledTimes(2);
  });

  it('lưu lỗi: footer hiện role=alert với lời máy chủ ngay trên nút lưu, snackbar vẫn báo, điều khiển mở lại, sheet không đóng', async () => {
    const err = serverError('Bạn đã có gói định kỳ cho sản phẩm này tại địa chỉ đó.', 409, DUPLICATE);
    mocks.updateSubscription.mockRejectedValue(err);
    await startSave();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(getErrorMessage(err));
    expect(alert).toHaveTextContent('Bạn đã có gói định kỳ cho sản phẩm này tại địa chỉ đó.');
    expect(alert.nextElementSibling).toBe(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: getErrorMessage(err), type: 'error' });
    expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).not.toHaveAttribute('aria-busy');
    within(group()).getAllByRole('button').forEach((c) => expect(c).toBeEnabled());
    screen.getAllByRole('radio').forEach((r) => expect(r).not.toHaveAttribute('aria-disabled', 'true'));
    expect(mocks.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
  });

  it('chưa lưu lần nào: không có role=alert nào ở footer', async () => {
    renderSheet();
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// Mini App nộp Zalo chỉ nhận COD: tấm Sửa không được là chỗ chọn Ví hay chuyển khoản; đổi cách trả làm trên website.
describe('SubscriptionEditSheet: cách trả chỉ để xem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAddresses.mockResolvedValue(ADDRS);
    mocks.getWallet.mockResolvedValue({ walletBalance: 50000 });
    mocks.updateSubscription.mockResolvedValue({ ...SUB, quantity: 3 });
  });
  const LABELS = { COD: 'Thanh toán khi nhận hàng (COD)', WALLET: 'Ví Tubu', BANK_TRANSFER: 'Chuyển khoản ngân hàng' } as const;

  it.each(Object.keys(LABELS) as (keyof typeof LABELS)[])('gói %s: hiện đúng một cách đang dùng, không có ô chọn, không tải số dư Ví; Lưu không gửi cách trả', async (method) => {
    renderSheet({ ...SUB, paymentMethod: method } as unknown as typeof SUB);
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    expect(screen.getByText('Thanh toán mỗi kỳ')).toBeInTheDocument();
    expect(Object.values(LABELS).filter((label) => screen.queryByText(new RegExp(`^${label.replace(/[()]/g, '\\$&')}`)))).toEqual([LABELS[method]]);
    expect(screen.queryByRole('radiogroup', { name: 'Thanh toán mỗi kỳ' })).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(ADDRS.length);
    expect(mocks.getWallet).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { quantity: 3 }));
  });
});

describe('SubscriptionEditSheet: số đều (tabular-nums) cho ngày giao kế tiếp và số điện thoại (W61A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-20T05:00:00.000Z') });
    mocks.getAddresses.mockResolvedValue(ADDRS);
    mocks.getWallet.mockResolvedValue({ walletBalance: 120000 });
  });
  afterEach(() => vi.useRealTimers());

  it('dòng ngày giao kế tiếp và tiêu đề địa chỉ đều dùng số đều', async () => {
    renderSheet();
    fireEvent.click(await screen.findByRole('button', { name: '6 tuần' }));
    expect(screen.getByText('Lần giao kế tiếp: 21/11/2026').style.fontVariantNumeric).toBe('tabular-nums');
    const titles = await screen.findAllByText('Lan · 0900000000');
    expect(titles).toHaveLength(2);
    titles.forEach((t) => expect(t.style.fontVariantNumeric).toBe('tabular-nums'));
  });
});

describe('SubscriptionEditSheet: Lưu khoá đồng bộ chạm đúp (W78A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAddresses.mockResolvedValue(ADDRS);
    mocks.getWallet.mockResolvedValue({ walletBalance: 50000 });
  });

  async function openDirty() {
    renderSheet();
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    return screen.getByRole('button', { name: 'Lưu thay đổi' });
  }
  const deferred = () => {
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  it('chạm đúp "Lưu thay đổi" trong cùng một khung hình chỉ PATCH một lần; xong báo thành công và đóng sheet một lần', async () => {
    const d = deferred();
    mocks.updateSubscription.mockReturnValue(d.promise);
    const save = await openDirty();
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(1);
    expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { quantity: 3 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toHaveAttribute('aria-busy', 'true'));
    await act(async () => d.resolve({ ...SUB, quantity: 3 }));
    await waitFor(() => expect(mocks.onClose).toHaveBeenCalledTimes(1));
    expect(mocks.openSnackbar.mock.calls.filter(([o]) => (o as { type: string }).type === 'success')).toHaveLength(1);
  });

  it('lưu lỗi thì nhả khoá, bấm lại gọi lần hai và đóng sheet khi lần hai xong', async () => {
    const d = deferred();
    mocks.updateSubscription.mockReturnValueOnce(d.promise);
    const save = await openDirty();
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toHaveAttribute('aria-busy', 'true'));
    await act(async () => d.reject(serverError('Máy chủ bận', 500)));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).not.toHaveAttribute('aria-busy'));
    expect(mocks.onClose).not.toHaveBeenCalled();
    mocks.updateSubscription.mockResolvedValueOnce({ ...SUB, quantity: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mocks.onClose).toHaveBeenCalledTimes(1));
  });
});

describe('SubscriptionEditSheet: lưu bị từ chối vì gói đã đổi thì tải lại danh sách gói (W98A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAddresses.mockResolvedValue(ADDRS);
    mocks.getWallet.mockResolvedValue({ walletBalance: 50000 });
  });

  async function saveWith(err: unknown) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    mocks.updateSubscription.mockRejectedValue(err);
    renderSheet(SUB, qc);
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).not.toHaveAttribute('aria-busy'));
    return invalidate;
  }

  it.each([
    [400, 'Gói định kỳ đã huỷ, không sửa được nữa.', undefined, false],
    [404, 'Không tìm thấy lịch đặt định kỳ.', undefined, true],
    [409, DUPLICATE_MESSAGE, DUPLICATE, false],
  ])('%i: báo lời máy chủ và làm mới danh sách gói (gói đã huỷ ở máy khác thì biến mất, gói trùng hiện ra); sheet đóng chỉ khi gói không còn', async (status, message, code, closes) => {
    const invalidate = await saveWith(serverError(message, status, code));
    expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: message, type: 'error' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['subscriptions'] });
    expect(mocks.onClose).toHaveBeenCalledTimes(closes ? 1 : 0);
  });

  it.each([
    ['máy chủ lỗi 500', serverError('Internal server error', 500)],
    ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
  ])('%s: chỉ báo lỗi, không làm mới danh sách gói', async (_name, err) => {
    const invalidate = await saveWith(err);
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['subscriptions'] });
  });
});

describe('SubscriptionEditSheet: Lưu bị từ chối vì gói đã đổi thì giữ khoá tới khi danh sách gói về, lỗi tạm nhả ngay (W110A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateSubscription.mockReset();
    mocks.getAddresses.mockResolvedValue(ADDRS);
    mocks.getWallet.mockResolvedValue({ walletBalance: 50000 });
  });
  afterEach(() => vi.useRealTimers());

  const deferred = () => {
    let resolve!: (v?: unknown) => void;
    const promise = new Promise<void>((res) => {
      resolve = res as () => void;
    });
    return { promise, resolve };
  };
  const saveBtn = () => screen.getByRole('button', { name: 'Lưu thay đổi' });
  const errorToasts = () => mocks.openSnackbar.mock.calls.filter(([o]) => (o as { type: string }).type === 'error').map(([o]) => o);
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

  /** Dựng sheet kèm QueryClient để soi và điều khiển lệnh tải lại danh sách gói. */
  function renderLive(refresh: (key: readonly unknown[]) => Promise<void> | undefined) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidated: unknown[][] = [];
    vi.spyOn(qc, 'invalidateQueries').mockImplementation(((filters: { queryKey: readonly unknown[] }) => {
      invalidated.push([...filters.queryKey]);
      return refresh(filters.queryKey) ?? Promise.resolve();
    }) as never);
    renderSheet(SUB, qc);
    return { invalidated };
  }
  const subsRefreshes = (invalidated: unknown[][]) => invalidated.filter((k) => k[0] === 'subscriptions');
  async function openDirty() {
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
  }

  it.each([
    [409, 'Lịch giao vừa thay đổi, hãy tải lại rồi thử lại.', undefined, true],
    [400, 'Gói định kỳ đã huỷ, không sửa được nữa.', undefined, false],
    [404, 'Không tìm thấy lịch đặt định kỳ.', undefined, true],
    [409, DUPLICATE_MESSAGE, DUPLICATE, false],
  ])('bị từ chối %i (%s): báo lỗi một lần, tải lại danh sách gói, nút Lưu bận và bấm lại không gọi API tới khi danh sách về, sau đó bấm lại gọi lần hai', async (status, message, code, closes) => {
    const refresh = deferred();
    mocks.updateSubscription.mockRejectedValueOnce(serverError(message, status, code));
    const { invalidated } = renderLive(() => refresh.promise);
    await openDirty();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(errorToasts()).toEqual([{ text: message, type: 'error' }]));
    await waitFor(() => expect(subsRefreshes(invalidated)).toEqual([['subscriptions']]));
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(saveBtn());
    await settle();
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(1);
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');
    expect(errorToasts()).toHaveLength(1);

    await act(async () => refresh.resolve());
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    // Gói không còn hoặc vừa đổi: cha được báo đóng sau khi danh sách về (onClose giả không gỡ sheet khỏi cây nên đếm lại từ đây để phần dưới vẫn đếm đúng lần đóng khi lưu xong); lỗi ở lựa chọn (400, trùng gói) giữ sheet.
    expect(mocks.onClose).toHaveBeenCalledTimes(closes ? 1 : 0);
    mocks.onClose.mockClear();
    mocks.updateSubscription.mockResolvedValueOnce({ ...SUB, quantity: 3 });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mocks.onClose).toHaveBeenCalledTimes(1));
    expect(errorToasts()).toHaveLength(1);
  });

  it.each([
    ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
    ['máy chủ lỗi 503', serverError('Service Unavailable', 503)],
    ['hết phiên 401', serverError('Unauthorized', 401)],
  ])('%s: không phải lỗi dữ liệu cũ nên không tải lại danh sách gói và nhả khoá ngay, bấm lại gọi lần hai', async (_name, err) => {
    // Lệnh tải lại (nếu có bị gọi nhầm) treo mãi: khoá sẽ không nhả trong hạn waitFor 1 giây, test rớt.
    const { invalidated } = renderLive(() => new Promise<void>(() => undefined));
    mocks.updateSubscription.mockRejectedValueOnce(err);
    await openDirty();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    expect(subsRefreshes(invalidated)).toEqual([]);

    mocks.updateSubscription.mockResolvedValueOnce({ ...SUB, quantity: 3 });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
  });

  it('danh sách tải lại treo mãi: nút Lưu còn khoá ở LOCK_REFRESH_WAIT_MS - 1 ms và nhả đúng ở LOCK_REFRESH_WAIT_MS', async () => {
    const { invalidated } = renderLive(() => new Promise<void>(() => undefined));
    mocks.updateSubscription.mockRejectedValueOnce(serverError('Lịch giao vừa thay đổi, hãy tải lại rồi thử lại.', 409));
    await openDirty();
    vi.useFakeTimers();
    const flush = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
        for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0);
      });
    };
    fireEvent.click(saveBtn());
    await flush(0);
    expect(subsRefreshes(invalidated)).toEqual([['subscriptions']]);
    expect(errorToasts()).toHaveLength(1);
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');

    await flush(LOCK_REFRESH_WAIT_MS - 1);
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(saveBtn());
    await flush(0);
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(1);

    // Đủ 4 giây: khoá nhả. Thêm 1 ms cho thông báo của react-query tới React (hẹn setTimeout(0), đồng hồ giả tính là 1 ms khi hẹn lúc đang tua).
    await flush(1);
    await flush(1);
    expect(saveBtn()).not.toHaveAttribute('aria-busy');
    mocks.updateSubscription.mockResolvedValueOnce({ ...SUB, quantity: 3 });
    fireEvent.click(saveBtn());
    await flush(0);
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(2);
  });
});

// W114A: sheet sửa gói có ô chọn (số lượng, chu kỳ, địa chỉ) nên chỉ báo đóng (onClose) khi gói không còn hoặc vừa đổi (404, 409 không mã), SAU khi danh sách gói + địa chỉ mới về (nút Lưu báo bận tới lúc đó); 400/422 và 409 trùng gói (SUBSCRIPTION_DUPLICATE) là lỗi ở lựa chọn, giữ sheet để khách đổi địa chỉ. Mất mạng, quá hạn, 5xx, 401: sheet ở lại, nhả khoá ngay.
describe('SubscriptionEditSheet: đóng khi gói không còn hoặc vừa đổi, sau khi dữ liệu mới về (W114A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateSubscription.mockReset();
    mocks.getAddresses.mockResolvedValue(ADDRS);
    mocks.getWallet.mockResolvedValue({ walletBalance: 50000 });
  });
  afterEach(() => vi.useRealTimers());

  const deferred = () => {
    let resolve!: (v?: unknown) => void;
    const promise = new Promise<void>((res) => {
      resolve = res as () => void;
    });
    return { promise, resolve };
  };
  const saveBtn = () => screen.getByRole('button', { name: 'Lưu thay đổi' });
  const errorToasts = () => mocks.openSnackbar.mock.calls.filter(([o]) => (o as { type: string }).type === 'error').map(([o]) => o);
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const sv = (message: string, status: number, code?: string) => serverError(message, status, code);

  function renderLive(refresh: (key: readonly unknown[]) => Promise<void> | undefined) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidated: unknown[][] = [];
    vi.spyOn(qc, 'invalidateQueries').mockImplementation(((filters: { queryKey: readonly unknown[] }) => {
      invalidated.push([...filters.queryKey]);
      return refresh(filters.queryKey) ?? Promise.resolve();
    }) as never);
    renderSheet(SUB, qc);
    return { invalidated };
  }
  async function openDirty() {
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
  }

  it.each([
    [404, 'Không tìm thấy lịch đặt định kỳ.'],
    [409, 'Lịch giao vừa thay đổi, hãy tải lại rồi thử lại.'],
  ])('bị từ chối %i: báo lỗi một lần, tải lại gói và địa chỉ, nút bận tới khi CẢ HAI về, rồi mới báo đóng và nhả khoá', async (status, message) => {
    const subs = deferred();
    const addrs = deferred();
    mocks.updateSubscription.mockRejectedValueOnce(sv(message, status)).mockResolvedValue({ ...SUB, quantity: 3 });
    const { invalidated } = renderLive((key) => (key[0] === 'subscriptions' ? subs.promise : key[0] === 'addresses' ? addrs.promise : undefined));
    await openDirty();
    await act(async () => {
      fireEvent.click(saveBtn());
      fireEvent.click(saveBtn());
      fireEvent.click(saveBtn());
    });
    await waitFor(() => expect(errorToasts()).toEqual([{ text: message, type: 'error' }]));
    await waitFor(() => expect(invalidated).toEqual(expect.arrayContaining([['subscriptions'], ['addresses']])));
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(1);
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');

    // Gói về trước, địa chỉ chưa về: chưa đóng, còn khoá.
    await act(async () => subs.resolve());
    await settle();
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(saveBtn());
    await settle();
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(1);

    await act(async () => addrs.resolve());
    await waitFor(() => expect(mocks.onClose).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    expect(errorToasts()).toHaveLength(1);
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
  });

  it('bị từ chối 400 (địa chỉ không còn): tải lại gói và địa chỉ, giữ khoá tới khi về nhưng KHÔNG báo đóng, sửa lựa chọn rồi lưu lại được', async () => {
    const subs = deferred();
    mocks.updateSubscription.mockRejectedValueOnce(sv('Địa chỉ không hợp lệ.', 400)).mockResolvedValue({ ...SUB, quantity: 3 });
    const { invalidated } = renderLive((key) => (key[0] === 'subscriptions' ? subs.promise : undefined));
    await openDirty();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(errorToasts()).toEqual([{ text: 'Địa chỉ không hợp lệ.', type: 'error' }]));
    await waitFor(() => expect(invalidated).toEqual(expect.arrayContaining([['subscriptions'], ['addresses']])));
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');
    await act(async () => subs.resolve());
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    await settle();
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Địa chỉ không hợp lệ.');
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
  });

  it('bị từ chối 409 trùng gói (SUBSCRIPTION_DUPLICATE): giữ khoá tới khi gói và địa chỉ về rồi nhả, sheet KHÔNG đóng và còn nguyên lựa chọn, đổi địa chỉ rồi lưu lại được', async () => {
    const subs = deferred();
    const addrs = deferred();
    mocks.updateSubscription.mockRejectedValueOnce(sv(DUPLICATE_MESSAGE, 409, DUPLICATE)).mockResolvedValue({ ...SUB, quantity: 3, intervalWeeks: 6 });
    const { invalidated } = renderLive((key) => (key[0] === 'subscriptions' ? subs.promise : key[0] === 'addresses' ? addrs.promise : undefined));
    await openDirty();
    fireEvent.click(screen.getByRole('button', { name: '6 tuần' }));
    fireEvent.click(screen.getByRole('radio', { name: /9 Hai Bà Trưng/ }));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(errorToasts()).toEqual([{ text: DUPLICATE_MESSAGE, type: 'error' }]));
    await waitFor(() => expect(invalidated).toEqual(expect.arrayContaining([['subscriptions'], ['addresses']])));
    expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { quantity: 3, intervalWeeks: 6, addressId: 'a2' });
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');

    await act(async () => subs.resolve());
    await settle();
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(saveBtn());
    await settle();
    expect(mocks.updateSubscription).toHaveBeenCalledTimes(1);

    await act(async () => addrs.resolve());
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    await settle();
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(DUPLICATE_MESSAGE);
    expect(screen.getByRole('button', { name: '6 tuần' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('radio', { name: /9 Hai Bà Trưng/ })).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('radio', { name: /1 Lê Lợi/ }));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
    expect(mocks.updateSubscription).toHaveBeenLastCalledWith('s1', { quantity: 3, intervalWeeks: 6 });
    await waitFor(() => expect(mocks.onClose).toHaveBeenCalledTimes(1));
    expect(errorToasts()).toHaveLength(1);
  });

  it('bị từ chối 422: sheet ở lại kèm lỗi tại chỗ, không tải lại, khoá nhả ngay', async () => {
    mocks.updateSubscription.mockRejectedValueOnce(sv('Số lượng không hợp lệ', 422)).mockResolvedValue({ ...SUB, quantity: 3 });
    // Mọi lệnh tải lại treo mãi: nếu khoá còn đợi chúng thì nút không bao giờ sáng lại.
    const { invalidated } = renderLive(() => new Promise<void>(() => undefined));
    await openDirty();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(errorToasts()).toEqual([{ text: 'Số lượng không hợp lệ', type: 'error' }]));
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    await settle();
    expect(invalidated).toEqual([]);
    expect(mocks.onClose).not.toHaveBeenCalled();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
  });

  it.each([
    ['mất mạng', new HttpError('Network Error', 'ERR_NETWORK')],
    ['hết thời gian (ECONNABORTED)', new HttpError('timeout of 15000ms exceeded', 'ECONNABORTED')],
    ['máy chủ lỗi 503', serverError('Service Unavailable', 503)],
    ['hết phiên 401', serverError('Unauthorized', 401)],
  ])('%s: sheet ở lại, không tải lại, nhả khoá ngay, bấm lại gọi lần hai', async (_label, err) => {
    mocks.updateSubscription.mockRejectedValueOnce(err).mockResolvedValue({ ...SUB, quantity: 3 });
    const { invalidated } = renderLive(() => new Promise<void>(() => undefined));
    await openDirty();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    await settle();
    expect(invalidated).toEqual([]);
    expect(mocks.onClose).not.toHaveBeenCalled();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
  });

  it('dữ liệu tải lại treo mãi: chưa báo đóng ở LOCK_REFRESH_WAIT_MS - 500, hết hạn thì báo đóng một lần và nhả khoá', async () => {
    mocks.updateSubscription.mockRejectedValueOnce(sv('Lịch giao vừa thay đổi, hãy tải lại rồi thử lại.', 409)).mockResolvedValue({ ...SUB, quantity: 3 });
    renderLive(() => new Promise<void>(() => undefined));
    await openDirty();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCK_REFRESH_WAIT_MS - 500);
    });
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(saveBtn()).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    await waitFor(() => expect(mocks.onClose).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    vi.useRealTimers();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
  });
});

// W117A: danh sách gói tải lại trong lúc sheet còn mở (máy chủ từ chối rồi tải lại, nơi khác đổi gói): lựa chọn khách CHƯA chạm đổi theo gói mới, lựa chọn ĐÃ đổi giữ nguyên. Trước đây lựa chọn chưa chạm giữ giá trị cũ, `dirty` so với gói mới nên Lưu gửi giá trị cũ đè lên gói mới.
describe('SubscriptionEditSheet: bám gói mới về, lựa chọn khách đã đổi giữ nguyên (W117A)', () => {
  const D2 = { ...SUB, intervalWeeks: 8, addressId: 'a2', paymentMethod: 'BANK_TRANSFER' as const };
  const saveBtn = () => screen.getByRole('button', { name: 'Lưu thay đổi' });
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const group = () => screen.getByRole('group', { name: 'Chu kỳ giao' });
  const weeksChip = (label: string) => within(group()).getByRole('button', { name: label });
  const addressRadio = (re: RegExp) => screen.getByRole('radio', { name: re });

  /** Cha thật (SubscriptionsPanel): gói đọc từ query sống `subscriptions`, sheet gắn `key` theo mã gói và gỡ khi đóng; "server" là danh sách máy chủ trả ở lượt tải kế tiếp. */
  const server: { current: typeof SUB | typeof D2 } = { current: SUB };
  function Host() {
    const [open, setOpen] = useState(true);
    const q = useQuery({ queryKey: ['subscriptions'], queryFn: () => Promise.resolve([server.current]) });
    const sub = q.data?.find((s) => s.id === 's1');
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Khách mở lại sheet</button>
        {open && sub && <SubscriptionEditSheet key={sub.id} sub={sub} onClose={() => { mocks.onClose(); setOpen(false); }} />}
      </>
    );
  }
  async function renderHost() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={qc}><Host /></QueryClientProvider>);
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    return qc;
  }
  const reload = (qc: QueryClient) => act(async () => { await qc.invalidateQueries({ queryKey: ['subscriptions'] }); });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateSubscription.mockReset();
    mocks.updateSubscription.mockResolvedValue({ ...SUB, quantity: 3 });
    mocks.getAddresses.mockResolvedValue(ADDRS);
    mocks.getWallet.mockResolvedValue({ walletBalance: 50000 });
    server.current = SUB;
  });

  it('gói mới về lúc sheet đang mở: chu kỳ, địa chỉ, cách trả chưa chạm đổi theo, số lượng khách đã tăng giữ nguyên', async () => {
    const qc = await renderHost();
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    expect(weeksChip('4 tuần')).toHaveAttribute('aria-pressed', 'true');
    server.current = D2;
    await reload(qc);
    await waitFor(() => expect(weeksChip('8 tuần')).toHaveAttribute('aria-pressed', 'true'));
    expect(weeksChip('4 tuần')).toHaveAttribute('aria-pressed', 'false');
    expect(addressRadio(/9 Hai Bà Trưng/)).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Chuyển khoản ngân hàng')).toBeInTheDocument();
    expect(screen.queryByText('Thanh toán khi nhận hàng (COD)')).toBeNull();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('Lưu sau khi gói mới về chỉ gửi thứ khách đổi: chu kỳ, địa chỉ, cách trả chưa chạm theo gói mới nên không bị gửi lại giá trị cũ', async () => {
    const qc = await renderHost();
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    server.current = D2;
    await reload(qc);
    await waitFor(() => expect(weeksChip('8 tuần')).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(1));
    expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { quantity: 3 });
  });

  it('chu kỳ khách đã chọn giữ nguyên khi gói mới về (kèm chu kỳ khác), nút Lưu vẫn bật và gửi đúng lựa chọn đó', async () => {
    const qc = await renderHost();
    fireEvent.click(weeksChip('6 tuần'));
    server.current = D2;
    await reload(qc);
    await waitFor(() => expect(addressRadio(/9 Hai Bà Trưng/)).toHaveAttribute('aria-checked', 'true'));
    expect(weeksChip('6 tuần')).toHaveAttribute('aria-pressed', 'true');
    expect(saveBtn()).toBeEnabled();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(1));
    expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { intervalWeeks: 6 });
  });

  it('khách chọn đúng giá trị của gói mới thì hết thay đổi (dirty so với gói sống): nút Lưu tắt', async () => {
    const qc = await renderHost();
    fireEvent.click(weeksChip('8 tuần'));
    expect(saveBtn()).toBeEnabled();
    server.current = D2;
    await reload(qc);
    await waitFor(() => expect(addressRadio(/9 Hai Bà Trưng/)).toHaveAttribute('aria-checked', 'true'));
    expect(weeksChip('8 tuần')).toHaveAttribute('aria-pressed', 'true');
    expect(saveBtn()).toBeDisabled();
  });

  it('bị từ chối 409 trùng gói giữ sheet mở: danh sách gói tải lại về bản mới, lựa chọn chưa chạm đổi theo, số lượng đã tăng giữ nguyên, Lưu lại không đè bản mới', async () => {
    mocks.updateSubscription.mockRejectedValueOnce(serverError(DUPLICATE_MESSAGE, 409, DUPLICATE)).mockResolvedValue({ ...D2, quantity: 3 });
    await renderHost();
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    server.current = D2;
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.openSnackbar).toHaveBeenCalledWith({ text: DUPLICATE_MESSAGE, type: 'error' }));
    await waitFor(() => expect(weeksChip('8 tuần')).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(saveBtn()).not.toHaveAttribute('aria-busy'));
    await settle();
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(addressRadio(/9 Hai Bà Trưng/)).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(saveBtn()).toBeEnabled();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledTimes(2));
    expect(mocks.updateSubscription).toHaveBeenLastCalledWith('s1', { quantity: 3 });
    await waitFor(() => expect(mocks.onClose).toHaveBeenCalledTimes(1));
  });

  it('đóng rồi mở lại: nạp lại từ gói hiện tại, bỏ lựa chọn đã đổi của lần trước', async () => {
    const qc = await renderHost();
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(weeksChip('10 tuần'));
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Chu kỳ giao' })).toBeNull());
    server.current = { ...D2, quantity: 5 };
    await reload(qc);
    fireEvent.click(screen.getByRole('button', { name: 'Khách mở lại sheet' }));
    await screen.findByRole('radio', { name: /9 Hai Bà Trưng/ });
    expect(weeksChip('8 tuần')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(addressRadio(/9 Hai Bà Trưng/)).toHaveAttribute('aria-checked', 'true');
    expect(saveBtn()).toBeDisabled();
  });
});

describe('SubscriptionEditSheet: dời ngày giao kỳ tới (+7 / +14 / chọn ngày)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-20T05:00:00.000Z') });
    mocks.getAddresses.mockResolvedValue([]);
    mocks.getWallet.mockResolvedValue({ walletBalance: 0 });
  });
  afterEach(() => vi.useRealTimers());
  const dateInput = () => document.querySelector('input[type="date"]') as HTMLInputElement | null;

  it('+7 ngày tính từ ngày hẹn (07/11), báo ngày mới rồi PATCH chỉ có nextRunDate + ngày đang hiện; chạm lại thì bỏ chọn', async () => {
    mocks.updateSubscription.mockResolvedValue({ ...SUB, nextRunAt: '2026-11-13T17:00:00.000Z' });
    renderSheet();
    const group = await screen.findByTestId('subscription-reschedule');
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['+7 ngày', '+14 ngày', 'Chọn ngày']);
    const plus7 = within(group).getByRole('button', { name: '+7 ngày' });
    fireEvent.click(plus7);
    expect(screen.getByText('Kỳ tới giao ngày 14/11/2026')).toBeInTheDocument();
    fireEvent.click(plus7);
    expect(screen.queryByText(/Kỳ tới giao ngày/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();
    fireEvent.click(within(group).getByRole('button', { name: '+14 ngày' }));
    expect(screen.getByText('Kỳ tới giao ngày 21/11/2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { nextRunDate: '2026-11-21', expectedNextRunAt: '2026-11-07T03:00:00.000Z' }));
  });

  it('gói sống đổi "Lần kế" lúc sheet đang mở (danh sách tải lại qua 03:00): +7 và expectedNextRunAt vẫn theo ngày lúc mở sheet', async () => {
    mocks.updateSubscription.mockResolvedValue(SUB);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const view = (sub: typeof SUB) => <QueryClientProvider client={qc}><SubscriptionEditSheet sub={sub} onClose={mocks.onClose} /></QueryClientProvider>;
    const { rerender } = render(view(SUB));
    await screen.findByTestId('subscription-reschedule');
    rerender(view({ ...SUB, nextRunAt: '2026-12-05T03:00:00.000Z', lastOrderAt: '2026-11-07T03:00:00.000Z' }));
    fireEvent.click(within(screen.getByTestId('subscription-reschedule')).getByRole('button', { name: '+7 ngày' }));
    expect(screen.getByText('Kỳ tới giao ngày 14/11/2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { nextRunDate: '2026-11-14', expectedNextRunAt: '2026-11-07T03:00:00.000Z' }));
  });

  it('"Chọn ngày" mở ô ngày giới hạn từ mai tới 90 ngày kèm câu gợi ý; ngày ngoài khoảng không vào PATCH, không gửi', async () => {
    mocks.updateSubscription.mockResolvedValue(SUB);
    renderSheet();
    fireEvent.click(within(await screen.findByTestId('subscription-reschedule')).getByRole('button', { name: 'Chọn ngày' }));
    const input = dateInput()!;
    expect(input).not.toBeNull();
    expect(input.min).toBe('2026-10-21');
    expect(input.max).toBe('2027-01-18');
    expect(screen.getByText('Chọn một ngày từ mai tới 90 ngày tới.')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '2027-03-01' } });
    expect(screen.getByText('Chọn một ngày từ mai tới 90 ngày tới.')).toBeInTheDocument();
    expect(screen.queryByText(/Kỳ tới giao ngày/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();
    fireEvent.change(input, { target: { value: '2026-12-01' } });
    expect(screen.getByText('Kỳ tới giao ngày 01/12/2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { nextRunDate: '2026-12-01', expectedNextRunAt: '2026-11-07T03:00:00.000Z' }));
  });

  it('đổi chu kỳ rồi dời: +7 tính từ ngày mới của chu kỳ, dòng "Lần giao kế tiếp" nhường cho ngày đã chọn', async () => {
    mocks.updateSubscription.mockResolvedValue(SUB);
    renderSheet();
    fireEvent.click(await screen.findByRole('button', { name: '6 tuần' }));
    expect(screen.getByText('Lần giao kế tiếp: 21/11/2026')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('subscription-reschedule')).getByRole('button', { name: '+7 ngày' }));
    expect(screen.queryByText(/Lần giao kế tiếp/)).toBeNull();
    expect(screen.getByText('Kỳ tới giao ngày 28/11/2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { intervalWeeks: 6, nextRunDate: '2026-11-28', expectedNextRunAt: '2026-11-07T03:00:00.000Z' }));
  });

  it('chọn +7 rồi đổi chu kỳ: bước đã chọn bị bỏ, PATCH chỉ có intervalWeeks', async () => {
    mocks.updateSubscription.mockResolvedValue(SUB);
    renderSheet();
    fireEvent.click(within(await screen.findByTestId('subscription-reschedule')).getByRole('button', { name: '+7 ngày' }));
    fireEvent.click(screen.getByRole('button', { name: '8 tuần' }));
    expect(screen.queryByText(/Kỳ tới giao ngày/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(mocks.updateSubscription).toHaveBeenCalledWith('s1', { intervalWeeks: 8 }));
  });

  it('subscriptionPatch: nextRunDate chỉ gửi khi trong khoảng API nhận', () => {
    const now = new Date('2026-10-20T05:00:00.000Z');
    const next = { quantity: 2, addressId: 'a1', paymentMethod: 'COD' as const, intervalWeeks: 4 };
    expect(subscriptionPatch(SUB, { ...next, nextRunDate: '2026-11-14' }, now)).toEqual({ nextRunDate: '2026-11-14', expectedNextRunAt: '2026-11-07T03:00:00.000Z' });
    expect(subscriptionPatch(SUB, { ...next, nextRunDate: '2026-10-20' }, now)).toEqual({});
    expect(subscriptionPatch(SUB, { ...next, nextRunDate: '2027-01-19' }, now)).toEqual({});
    expect(subscriptionPatch(SUB, { ...next, nextRunDate: null }, now)).toEqual({});
  });
});
