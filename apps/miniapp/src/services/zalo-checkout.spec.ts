import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createOrder: vi.fn(),
  checkTransaction: vi.fn(),
  handlers: new Map<string, () => void>(),
  session: vi.fn(),
  sync: vi.fn(),
  bind: vi.fn(),
}));

vi.mock('zmp-sdk/apis', () => ({
  CheckoutSDK: { createOrder: mocks.createOrder, checkTransaction: mocks.checkTransaction },
  EventName: { PaymentDone: 'action.payment.done', OpenApp: 'OpenApp' },
  events: {
    on: (name: string, fn: () => void) => mocks.handlers.set(name, fn),
    off: (name: string) => mocks.handlers.delete(name),
  },
}));
vi.mock('./payment-api', () => ({ createZaloCheckoutSession: mocks.session, syncZaloCheckout: mocks.sync, bindZaloCheckout: mocks.bind }));

import { ZALO_NOT_CHOSEN, payWithZaloCheckout, syncUntilSettled } from './zalo-checkout';

const SESSION = { amount: 250000, desc: 'd', item: [{ id: 'T1' }], extradata: '{"t":"zc"}', mac: 'm' };

beforeEach(() => {
  vi.useFakeTimers();
  mocks.createOrder.mockReset().mockResolvedValue({ orderId: 'ZMP-1', messageToken: 't' });
  mocks.checkTransaction.mockReset().mockResolvedValue({ resultCode: 1 });
  mocks.session.mockReset().mockResolvedValue(SESSION);
  mocks.sync.mockReset();
  mocks.bind.mockReset().mockResolvedValue({ bound: true });
  mocks.handlers.clear();
});

// Vòng thử lại bind chạy nền: xả hết timer của ca vừa xong, kẻo nó gọi mocks.bind trong ca kế tiếp.
afterEach(async () => {
  await vi.runAllTimersAsync();
  vi.useRealTimers();
});

/** SDK đóng: phát PaymentDone sau khi createOrder đã trả mã đơn. */
const closeSdk = async () => {
  await vi.advanceTimersByTimeAsync(0);
  mocks.handlers.get('action.payment.done')?.();
};

describe('payWithZaloCheckout', () => {
  it('gửi đúng tham số máy chủ đã ký, rồi đồng bộ kết quả THÀNH CÔNG sau PaymentDone', async () => {
    mocks.sync.mockResolvedValue({ status: 'PAID' });
    const seen: string[] = [];
    const p = payWithZaloCheckout('T1', (id) => seen.push(id));
    await closeSdk();
    expect(await p).toEqual({ status: 'PAID' });
    expect(mocks.createOrder).toHaveBeenCalledWith({ amount: 250000, desc: 'd', item: [{ id: 'T1' }], extradata: '{"t":"zc"}', mac: 'm' });
    expect(mocks.sync).toHaveBeenCalledWith('T1', 'ZMP-1');
    expect(seen).toEqual(['ZMP-1']);
    expect(mocks.handlers.size).toBe(0);
  });

  it('kết quả THẤT BẠI của máy chủ được trả về nguyên văn, không tự coi là đã trả', async () => {
    mocks.sync.mockResolvedValue({ status: 'FAILED', message: 'Số dư không đủ' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    expect(await p).toEqual({ status: 'FAILED', message: 'Số dư không đủ' });
  });

  it('SDK báo -2 nhưng máy chủ thấy đã PAID (trả xong rồi quay lại): kết quả của máy chủ thắng', async () => {
    mocks.checkTransaction.mockResolvedValue({ resultCode: -2 });
    mocks.sync.mockResolvedValue({ status: 'PAID' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    expect(await p).toEqual({ status: 'PAID' });
    expect(mocks.sync).toHaveBeenCalledWith('T1', 'ZMP-1');
  });

  it('khách thoát SDK chưa chọn cách thanh toán (-2) và máy chủ không thấy giao dịch: thất bại có lời nhắn', async () => {
    mocks.checkTransaction.mockResolvedValue({ resultCode: -2 });
    mocks.sync.mockResolvedValue({ status: 'PENDING' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toEqual({ status: 'FAILED', message: ZALO_NOT_CHOSEN });
  });

  it('SDK báo -2 nhưng máy chủ đang giữ một khoản Zalo báo đã trả (held): giữ "đang xử lý", không mời trả lại', async () => {
    mocks.checkTransaction.mockResolvedValue({ resultCode: -2 });
    mocks.sync.mockResolvedValue({ status: 'PENDING', held: true });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toEqual({ status: 'PENDING', held: true });
  });

  it('gắn mã đơn Zalo lên máy chủ ngay sau createOrder (trước khi SDK đóng); bind lỗi không chặn luồng', async () => {
    mocks.bind.mockRejectedValue(new Error('net'));
    mocks.sync.mockResolvedValue({ status: 'PAID' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.bind).toHaveBeenCalledWith('T1', 'ZMP-1');
    expect(mocks.sync).not.toHaveBeenCalled();
    mocks.handlers.get('action.payment.done')?.();
    expect(await p).toEqual({ status: 'PAID' });
  });

  it('bind lỗi mạng: thử lại tới 3 lần, cách nhau, không chặn SDK', async () => {
    mocks.bind.mockRejectedValueOnce(new Error('net')).mockRejectedValueOnce(new Error('net')).mockResolvedValue({ bound: true });
    mocks.sync.mockResolvedValue({ status: 'PAID' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.bind).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(mocks.bind).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1500);
    expect(mocks.bind).toHaveBeenCalledTimes(3);
    mocks.handlers.get('action.payment.done')?.();
    expect(await p).toEqual({ status: 'PAID' });
  });

  it('createOrder không bao giờ trả: sau 60 giây ném lỗi, gỡ lắng nghe, không kẹt', async () => {
    mocks.createOrder.mockReturnValue(new Promise(() => undefined));
    const p = payWithZaloCheckout('T1', () => undefined);
    const caught = p.catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(((await caught) as Error).message).toContain('thử lại');
    expect(mocks.handlers.size).toBe(0);
    expect(mocks.bind).not.toHaveBeenCalled();
  });

  it('chỉ có sự kiện OpenApp (không PaymentDone) vẫn đồng bộ', async () => {
    mocks.sync.mockResolvedValue({ status: 'PAID' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    mocks.handlers.get('OpenApp')?.();
    expect(await p).toEqual({ status: 'PAID' });
    expect(mocks.handlers.size).toBe(0);
  });

  it('không có sự kiện nào: hẹn giờ 2 phút rồi tự đồng bộ, không treo', async () => {
    mocks.sync.mockResolvedValue({ status: 'PAID' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(await p).toEqual({ status: 'PAID' });
  });

  it('checkTransaction lỗi vẫn đồng bộ với máy chủ (máy chủ mới là nguồn kết quả)', async () => {
    mocks.checkTransaction.mockRejectedValue(new Error('sdk'));
    mocks.sync.mockResolvedValue({ status: 'PAID' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    expect((await p).status).toBe('PAID');
  });

  it('createOrder lỗi: ném lỗi và gỡ lắng nghe sự kiện', async () => {
    mocks.createOrder.mockRejectedValue(new Error('cancel'));
    await expect(payWithZaloCheckout('T1', () => undefined)).rejects.toThrow('cancel');
    expect(mocks.handlers.size).toBe(0);
  });
});

describe('syncUntilSettled', () => {
  it('đang xử lý thì hỏi lại tối đa 3 lần rồi trả PENDING', async () => {
    mocks.sync.mockResolvedValue({ status: 'PENDING' });
    const p = syncUntilSettled('T1', 'ZMP-1');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toEqual({ status: 'PENDING' });
    expect(mocks.sync).toHaveBeenCalledTimes(3);
  });

  it('có kết quả cuối ở lần hỏi sau thì dừng', async () => {
    mocks.sync.mockResolvedValueOnce({ status: 'PENDING' }).mockResolvedValueOnce({ status: 'FAILED', message: 'x' });
    const p = syncUntilSettled('T1', 'ZMP-1');
    await vi.advanceTimersByTimeAsync(4000);
    expect(await p).toEqual({ status: 'FAILED', message: 'x' });
    expect(mocks.sync).toHaveBeenCalledTimes(2);
  });
});
