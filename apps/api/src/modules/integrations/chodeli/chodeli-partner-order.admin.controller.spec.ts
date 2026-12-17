import { ChodeliPartnerOrderAdminController } from './chodeli-partner-order.admin.controller';

describe('ChodeliPartnerOrderAdminController', () => {
  it('liệt kê đơn ERP từ chối hoặc hết lượt, chỉ mã lỗi ngắn', async () => {
    const queue = { getFailed: jest.fn().mockResolvedValue([
      { id: 'TB1', data: { code: 'TB1' }, failedReason: 'chodeli_http_409_price_mismatch', attemptsMade: 1, finishedOn: Date.parse('2026-12-17T03:00:00Z') },
      { id: 'TB2', data: { code: 'TB2' }, failedReason: 'chodeli_timeout', attemptsMade: 8, finishedOn: undefined },
    ]) };
    const out = await new ChodeliPartnerOrderAdminController(queue as never).failedOrders();
    expect(queue.getFailed).toHaveBeenCalledWith(0, 99);
    expect(out.orders).toEqual([
      { externalRef: 'TB1', reason: '409_price_mismatch', attempts: 1, failedAt: '2026-12-17T03:00:00.000Z' },
      { externalRef: 'TB2', reason: 'timeout', attempts: 8, failedAt: null },
    ]);
  });

  const job = (state: string) => ({ getState: jest.fn().mockResolvedValue(state), retry: jest.fn().mockResolvedValue(undefined) });

  it('thử lại: job huỷ hỏng được ưu tiên hơn job tạo (cả hai cùng hỏng thì chỉ chạy lại job huỷ)', async () => {
    const cancel = job('failed');
    const create = job('failed');
    const queue = { getJob: jest.fn(async (id: string) => (id === 'cancel-TB1' ? cancel : id === 'TB1' ? create : null)) };
    await expect(new ChodeliPartnerOrderAdminController(queue as never).retry('TB1')).resolves.toEqual({ ok: true });
    expect(cancel.retry).toHaveBeenCalledWith('failed');
    expect(create.retry).not.toHaveBeenCalled();
  });

  it('thử lại: không có job huỷ hỏng thì chạy lại job tạo; không job nào hỏng thì 404 not_failed; mã sai định dạng bị từ chối', async () => {
    const create = job('failed');
    const queue = { getJob: jest.fn(async (id: string) => (id === 'TB1' ? create : id === 'cancel-TB1' ? job('completed') : null)) };
    const ctl = new ChodeliPartnerOrderAdminController(queue as never);
    await expect(ctl.retry('TB1')).resolves.toEqual({ ok: true });
    expect(create.retry).toHaveBeenCalledWith('failed');
    await expect(ctl.retry('TB9')).rejects.toThrow('not_failed');
    queue.getJob.mockClear();
    await expect(ctl.retry('../x y')).rejects.toThrow('not_failed');
    expect(queue.getJob).not.toHaveBeenCalled();
  });
});
