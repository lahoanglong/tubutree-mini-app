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

import { ZALO_OPEN_FAILED, payWithZaloCheckout, syncUntilSettled } from './zalo-checkout';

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
  it('gửi đúng tham số máy chủ đã ký, rồi đồng bộ kết quả CONFIRMED sau PaymentDone', async () => {
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const seen: string[] = [];
    const p = payWithZaloCheckout('T1', (id) => seen.push(id));
    await closeSdk();
    expect(await p).toEqual({ status: 'CONFIRMED' });
    expect(mocks.session).toHaveBeenCalledWith('T1');
    expect(mocks.createOrder).toHaveBeenCalledWith({ amount: 250000, desc: 'd', item: [{ id: 'T1' }], extradata: '{"t":"zc"}', mac: 'm' });
    expect(mocks.sync).toHaveBeenCalledWith('T1', 'ZMP-1');
    expect(seen).toEqual(['ZMP-1']);
    expect(mocks.handlers.size).toBe(0);
  });

  it('máy chủ chọn cách trả (method) thì gửi nguyên cho SDK', async () => {
    mocks.session.mockResolvedValue({ ...SESSION, method: '{"id":"COD"}' });
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    await p;
    expect(mocks.createOrder.mock.calls[0]![0]).toMatchObject({ method: '{"id":"COD"}' });
  });

  it('kết quả THẤT BẠI của máy chủ được trả về nguyên văn, không tự coi là đã xác nhận', async () => {
    mocks.sync.mockResolvedValue({ status: 'FAILED', message: 'Zalo từ chối' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    expect(await p).toEqual({ status: 'FAILED', message: 'Zalo từ chối' });
  });

  it('máy chủ vẫn PENDING sau 3 lần hỏi và SDK không báo thoát: trả PENDING', async () => {
    mocks.sync.mockResolvedValue({ status: 'PENDING' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toEqual({ status: 'PENDING' });
    expect(mocks.sync).toHaveBeenCalledTimes(3);
  });

  it('SDK báo -2 nhưng máy chủ thấy đã CONFIRMED (xác nhận xong rồi quay lại): kết quả của máy chủ thắng', async () => {
    mocks.checkTransaction.mockResolvedValue({ resultCode: -2 });
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    expect(await p).toEqual({ status: 'CONFIRMED' });
  });

  it('khách thoát SDK chưa chọn cách trả (-2) và máy chủ không thấy giao dịch: EXITED, mở lại được', async () => {
    mocks.checkTransaction.mockResolvedValueOnce({ resultCode: -2 }).mockResolvedValue({ resultCode: 1 });
    mocks.sync.mockResolvedValue({ status: 'PENDING' });
    const first = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await first).toEqual({ status: 'EXITED' });
    expect(mocks.handlers.size).toBe(0);

    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const again = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    expect(await again).toEqual({ status: 'CONFIRMED' });
    expect(mocks.createOrder).toHaveBeenCalledTimes(2);
  });

  it('SDK báo -2 nhưng máy chủ đang giữ đơn (held): giữ PENDING, không mời xác nhận lại', async () => {
    mocks.checkTransaction.mockResolvedValue({ resultCode: -2 });
    mocks.sync.mockResolvedValue({ status: 'PENDING', held: true });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toEqual({ status: 'PENDING', held: true });
  });

  it('gắn mã đơn Zalo lên máy chủ ngay sau createOrder (trước khi SDK đóng); bind lỗi không chặn luồng', async () => {
    mocks.bind.mockRejectedValue(new Error('net'));
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.bind).toHaveBeenCalledWith('T1', 'ZMP-1');
    expect(mocks.sync).not.toHaveBeenCalled();
    mocks.handlers.get('action.payment.done')?.();
    expect(await p).toEqual({ status: 'CONFIRMED' });
  });

  it('bind lỗi mạng: thử lại tới 3 lần, cách nhau, không chặn SDK', async () => {
    mocks.bind.mockRejectedValueOnce(new Error('net')).mockRejectedValueOnce(new Error('net')).mockResolvedValue({ bound: true });
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.bind).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(mocks.bind).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1500);
    expect(mocks.bind).toHaveBeenCalledTimes(3);
    mocks.handlers.get('action.payment.done')?.();
    expect(await p).toEqual({ status: 'CONFIRMED' });
  });

  it('createOrder không bao giờ trả: sau 60 giây ném lỗi, gỡ lắng nghe, không kẹt', async () => {
    mocks.createOrder.mockReturnValue(new Promise(() => undefined));
    const caught = payWithZaloCheckout('T1', () => undefined).catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(((await caught) as Error).message).toBe(ZALO_OPEN_FAILED);
    expect(mocks.handlers.size).toBe(0);
    expect(mocks.bind).not.toHaveBeenCalled();
  });

  it('checkTransaction không bao giờ trả: sau 8 giây bỏ qua và hỏi máy chủ', async () => {
    mocks.checkTransaction.mockReturnValue(new Promise(() => undefined));
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    await vi.advanceTimersByTimeAsync(7999);
    expect(mocks.sync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ status: 'CONFIRMED' });
  });

  it('chỉ có sự kiện OpenApp (không PaymentDone) vẫn đồng bộ', async () => {
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    mocks.handlers.get('OpenApp')?.();
    expect(await p).toEqual({ status: 'CONFIRMED' });
    expect(mocks.handlers.size).toBe(0);
  });

  it('không có sự kiện nào: hẹn giờ 2 phút rồi tự đồng bộ, không treo', async () => {
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(await p).toEqual({ status: 'CONFIRMED' });
  });

  it('checkTransaction lỗi vẫn đồng bộ với máy chủ (máy chủ mới là nguồn kết quả)', async () => {
    mocks.checkTransaction.mockRejectedValue(new Error('sdk'));
    mocks.sync.mockResolvedValue({ status: 'CONFIRMED' });
    const p = payWithZaloCheckout('T1', () => undefined);
    await closeSdk();
    expect((await p).status).toBe('CONFIRMED');
  });

  it('createOrder lỗi: ném lỗi và gỡ lắng nghe sự kiện', async () => {
    mocks.createOrder.mockRejectedValue(new Error('cancel'));
    await expect(payWithZaloCheckout('T1', () => undefined)).rejects.toThrow('cancel');
    expect(mocks.handlers.size).toBe(0);
  });

  it('máy chủ từ chối mở phiên (đơn đã đi tiếp): ném lỗi, không mở SDK', async () => {
    mocks.session.mockRejectedValue(new Error('400'));
    await expect(payWithZaloCheckout('T1', () => undefined)).rejects.toThrow('400');
    expect(mocks.createOrder).not.toHaveBeenCalled();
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

  it('lỗi mạng giữa các lần hỏi được bỏ qua', async () => {
    mocks.sync.mockRejectedValueOnce(new Error('net')).mockResolvedValue({ status: 'CONFIRMED' });
    const p = syncUntilSettled('T1', 'ZMP-1');
    await vi.advanceTimersByTimeAsync(4000);
    expect(await p).toEqual({ status: 'CONFIRMED' });
  });

  it('một lần hỏi được (PENDING) rồi mất mạng: giữ PENDING, không ném', async () => {
    mocks.sync.mockResolvedValueOnce({ status: 'PENDING' }).mockRejectedValue(new Error('net'));
    const p = syncUntilSettled('T1', 'ZMP-1');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toEqual({ status: 'PENDING' });
  });

  it('cả 3 lần đều lỗi mạng: ném lỗi', async () => {
    mocks.sync.mockRejectedValue(new Error('net'));
    const caught = syncUntilSettled('T1', 'ZMP-1').catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(((await caught) as Error).message).toBe('net');
    expect(mocks.sync).toHaveBeenCalledTimes(3);
  });
});
