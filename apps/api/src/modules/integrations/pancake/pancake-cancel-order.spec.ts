import { cancelPancakeOrder } from './pancake-order.service';
import { PancakeApiError, PancakeCancelRefusedError } from './pancake-outbound';

function setup(opts: { current?: unknown; after?: unknown; update?: unknown; updateError?: unknown; getError?: unknown } = {}) {
  const reads = [opts.current === undefined ? { status: 0 } : opts.current, opts.after === undefined ? { status: 0 } : opts.after];
  const client = {
    getOrder: jest.fn(async () => {
      if (opts.getError) throw opts.getError;
      return reads.shift() ?? null;
    }),
    updateOrder: jest.fn(async () => {
      if (opts.updateError) throw opts.updateError;
      return opts.update === undefined ? { status: 6 } : opts.update;
    }),
  };
  return client;
}
const run = (client: ReturnType<typeof setup>, opts?: { timeoutMs?: number }) => cancelPancakeOrder(client as never, 'pk-1', opts);

describe('cancelPancakeOrder: huỷ đơn Pancake chỉ khi chưa bàn giao vận chuyển (D1)', () => {
  it('đơn không còn trên Pancake: NOT_FOUND, không gửi lệnh huỷ', async () => {
    const c = setup({ current: null });
    await expect(run(c)).resolves.toEqual({ kind: 'NOT_FOUND' });
    expect(c.updateOrder).not.toHaveBeenCalled();
  });

  it.each([2, 3, 16, 4, 15, 5, '2', ' 16 '])('trạng thái %p là đã bàn giao vận chuyển: HANDED_OVER, KHÔNG huỷ', async (status) => {
    const c = setup({ current: { status } });
    await expect(run(c)).resolves.toEqual({ kind: 'HANDED_OVER', status });
    expect(c.updateOrder).not.toHaveBeenCalled();
  });

  it.each([6, 7, '6'])('trạng thái %p đã huỷ/xoá: coi như xong (CANCELLED), không gửi lệnh lần hai', async (status) => {
    const c = setup({ current: { status } });
    await expect(run(c)).resolves.toEqual({ kind: 'CANCELLED', status });
    expect(c.updateOrder).not.toHaveBeenCalled();
  });

  it.each([0, 17, 11, 20, 1, 12])('trạng thái %p chưa bàn giao: gửi PUT status=6 và trả trạng thái Pancake báo về', async (status) => {
    const c = setup({ current: { status }, update: { status: 6 } });
    await expect(run(c)).resolves.toEqual({ kind: 'CANCELLED', status: 6 });
    expect(c.updateOrder).toHaveBeenCalledTimes(1);
    expect(c.updateOrder).toHaveBeenCalledWith('pk-1', { status: 6 }, {});
  });

  it('PUT trả về không kèm trạng thái (hoặc rỗng): vẫn ghi nhận đã huỷ với mã 6', async () => {
    await expect(run(setup({ update: {} }))).resolves.toEqual({ kind: 'CANCELLED', status: 6 });
    await expect(run(setup({ update: null }))).resolves.toEqual({ kind: 'CANCELLED', status: 6 });
  });

  it('mảng/boolean/chuỗi lạ ở trạng thái KHÔNG bị đọc thành "đã huỷ" hay "đã bàn giao": vẫn gửi lệnh huỷ', async () => {
    for (const status of [[6], true, 'đã huỷ', null, undefined, 6.5]) {
      const c = setup({ current: { status } });
      await expect(run(c)).resolves.toMatchObject({ kind: 'CANCELLED' });
      expect(c.updateOrder).toHaveBeenCalledTimes(1);
    }
  });

  it('truyền nguyên tuỳ chọn (hạn chờ) cho cả đọc lẫn ghi', async () => {
    const c = setup({ current: { status: 0 } });
    await run(c, { timeoutMs: 1234 });
    expect(c.getOrder).toHaveBeenCalledWith('pk-1', { timeoutMs: 1234 });
    expect(c.updateOrder).toHaveBeenCalledWith('pk-1', { status: 6 }, { timeoutMs: 1234 });
  });

  describe('Pancake từ chối lệnh huỷ', () => {
    it('lỗi 404 khi huỷ: đơn đã biến mất, NOT_FOUND, không đọc lại', async () => {
      const c = setup({ updateError: new PancakeApiError('không có đơn', false, true, 404) });
      await expect(run(c)).resolves.toEqual({ kind: 'NOT_FOUND' });
      expect(c.getOrder).toHaveBeenCalledTimes(1);
    });

    it('từ chối dứt khoát rồi đọc lại thấy đã bàn giao: HANDED_OVER (không báo huỷ tay vô ích)', async () => {
      const c = setup({ current: { status: 1 }, after: { status: 2 }, updateError: new PancakeApiError('đã gửi', false, false, 400) });
      await expect(run(c)).resolves.toEqual({ kind: 'HANDED_OVER', status: 2 });
    });

    it('từ chối dứt khoát rồi đọc lại thấy đã huỷ (kho huỷ cùng lúc): CANCELLED', async () => {
      const c = setup({ current: { status: 1 }, after: { status: 6 }, updateError: new PancakeApiError('đã huỷ', false, false, 400) });
      await expect(run(c)).resolves.toEqual({ kind: 'CANCELLED', status: 6 });
    });

    it('từ chối dứt khoát rồi đọc lại không còn đơn: NOT_FOUND', async () => {
      const c = setup({ current: { status: 1 }, after: null, updateError: new PancakeApiError('x', false, false, 400) });
      await expect(run(c)).resolves.toEqual({ kind: 'NOT_FOUND' });
    });

    it('từ chối dứt khoát mà đơn vẫn mở: ném PancakeCancelRefusedError kèm trạng thái đã biết chắc (người xử lý huỷ tay)', async () => {
      const c = setup({ current: { status: 1 }, after: { status: 17 }, updateError: new PancakeApiError('không cho huỷ', false, false, 422) });
      const err = await run(c).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(PancakeCancelRefusedError);
      expect((err as PancakeCancelRefusedError).pancakeStatus).toBe(17);
      expect((err as Error).message).toBe('không cho huỷ');
      expect(c.getOrder).toHaveBeenCalledTimes(2);
    });

    it('lần đọc lại không có trạng thái: pancakeStatus là null, vẫn ném', async () => {
      const c = setup({ current: { status: 1 }, after: {}, updateError: new PancakeApiError('x', false, false, 400) });
      const err = await run(c).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(PancakeCancelRefusedError);
      expect((err as PancakeCancelRefusedError).pancakeStatus).toBeNull();
    });

    it('lỗi tạm (mất kết nối, 5xx): ném lại nguyên lỗi để thử lại, KHÔNG đọc lại và không kết luận gì', async () => {
      const boom = new PancakeApiError('timeout', true);
      const c = setup({ current: { status: 1 }, updateError: boom });
      await expect(run(c)).rejects.toBe(boom);
      expect(c.getOrder).toHaveBeenCalledTimes(1);
    });

    it('lỗi không phải của Pancake (bug, mạng): ném lại nguyên lỗi', async () => {
      const boom = new Error('lỗi lạ');
      await expect(run(setup({ updateError: boom }))).rejects.toBe(boom);
    });
  });

  it('không đọc được trạng thái (Pancake lỗi): ném lỗi, không gửi lệnh huỷ mù', async () => {
    const boom = new PancakeApiError('503', true, false, 503);
    const c = setup({ getError: boom });
    await expect(run(c)).rejects.toBe(boom);
    expect(c.updateOrder).not.toHaveBeenCalled();
  });
});
